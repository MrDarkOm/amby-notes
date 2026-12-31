import type { SettingsWindowGeometry } from "./settings/settings-window-geometry"
//! Domain layer over the tiered storage (`@/lib/storage`): defines what config
//! lives where and migrates pre-tier `localStorage` data on first read.
//!
//!   Global  ({local_data_dir}/Amby/)
//!     workspaces.json  — recent vaults + last opened
//!     settings.json    — panelScope, default theme, global layout
//!   Per-vault ({vault}/.amby/)
//!     workspace.json   — workspace theme, custom presets, workspace layout
//!     session.json     — open tabs/view-modes/content-widths/database labels/locked

import { normalizeWhatsNewPrefs, type WhatsNewPrefs } from "./whats-new/releases"
import {
  globalFileMissing,
  readGlobalRaw,
  compareWriteGlobalRaw,
  loadGlobalJSON,
  loadVaultJSON,
  writeVaultSession,
  saveGlobalJSON,
  settingsRepository,
  vaultFileMissing,
} from "@/lib/storage"
import { errorType, logger } from "@/lib/logger"
import { settingsJson, settingsMember } from "@/lib/storage/settings-json"
import {
  EMPTY_THEME_LIBRARY,
  migrateThemeLibrary,
  readThemeLibrary,
  type ThemeLibraryV2,
} from "./theme-library-migration"
import { FONT_SIZE, FONT_SIZE_OF_SCALE } from "@/themes/preferences"
import type { VaultRecord } from "./workspace-picker"
import { useVaultStore } from "./use-vault-store"
import type { ActivityButton, PanelId, Side } from "./panel-registry"
import type { Preset } from "./presets"
import type { AiConfig, AiFamily } from "@/lib/ai"
import { findProvider, type AiModel, type AiSettings } from "./ai/providers"
import {
  NO_AI_CONNECTIONS,
  projectAiConnections,
  readAiConnections,
  serializeAiSettings,
} from "./ai/connections"
export { AI_PROVIDERS, findProvider, type AiModel, type AiSettings } from "./ai/providers"
import i18n, { isLanguageCode, type LanguageCode } from "@/lib/i18n"
import { isThemeId, migrateThemeId, type ThemeDefinition } from "@/lib/themes"
import {
  DEFAULT_SHORTCUTS,
  normalizePluginShortcuts,
  normalizeShortcutBindings,
  type ShortcutBindings,
} from "./keyboard-shortcuts"
import {
  applyProfileToWorkspace,
  installBundledPlugin,
  PRESET_MIGRATION_VERSION,
  readWorkspaceModuleConfig,
  toCanonicalModuleId,
  toShortModuleId,
  STANDARD_CATALOG_REVISION,
  type WorkspaceProfileState,
} from "@/lib/modules"
import { isPackagedPluginInstall } from "@/lib/modules/package-manager/controls"
import { findModule } from "./modules"
import { WEB_SEARCH_ENGINES, type WebSearchEngine } from "./web-tab/web-tab"
import { sanitizeViewPositions, type ViewPosition } from "./editor/view-position"
import type { DebugConfig } from "@/lib/debug/types"
import {
  createOwnPreset,
  DEFAULT_STARTER_ID,
  findStarter,
  STARTER_IDS,
  type StarterId,
} from "./starter-presets"

const WORKSPACES_FILE = "workspaces.json"
export const SETTINGS_FILE = "settings.json"
/**
 * The AI connections live in a file of their own. A build that predates it keeps reading and
 * rewriting the `ai` section of settings.json in its older shape; this file is out of its reach.
 */
export const AI_CONNECTIONS_FILE = "ai-connections.json"
export const WORKSPACE_FILE = "workspace.json"
export const SESSION_FILE = "session.json"

export const SETTINGS_SCHEMA_VERSION = 1
export const WORKSPACE_SCHEMA_VERSION = 1
export const SESSION_SCHEMA_VERSION = 1
export const WORKSPACES_SCHEMA_VERSION = 1

export const SETTINGS_SAVE_ERROR_EVENT = "amby:settings-save-error"
export const AI_SETTINGS_CHANGED_EVENT = "amby:ai-settings-changed"

/** The code our own errors carry as their message ("settingsChanged"); `undefined` for any other text. */
function ownErrorCode(error: unknown): string | undefined {
  const message = error instanceof Error ? error.message : ""
  return /^[A-Za-z]{3,40}$/.test(message) ? message : undefined
}

/** Another window saved the settings first (the file changed under the one this change was built on). */
export function isSettingsChangedError(error: unknown): boolean {
  return ownErrorCode(error) === "settingsChanged"
}

function emitSettingsSaveError(fileName: string, error: unknown): void {
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, "")
  logger.error("settings.save_failed", {
    file: safeName,
    errorType: errorType(error),
    // Our own error codes ("settingsChanged", "unsupportedAiVersion"); never free text.
    code: ownErrorCode(error),
  })
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(SETTINGS_SAVE_ERROR_EVENT, {
        detail: {
          file: safeName,
          // The text for the person, chosen here from the dictionary.
          text: i18n.t("errors.settingsSaveError"),
        },
      }),
    )
  }
}

// Several controls can update separate settings fields during the same event
// (for example, importing a theme selects it and adds it to the library).
// Serialize read-modify-write cycles so one asynchronous save cannot erase the
// other field from settings.json.
let settingsWriteChain: Promise<void> = Promise.resolve()
let workspaceConfigWriteChain: Promise<void> = Promise.resolve()
let sessionWriteChain: Promise<void> = Promise.resolve()

export type PanelScope = "global" | "workspace"

/** The activity-bar arrangement that the panelScope toggle routes global ⟷ vault. */
export interface LayoutConfig {
  activePresetId: string | null
  /** Explicit module selection for the active layout. Falls back to its preset for older settings. */
  activeModules: string[] | null
  buttons: ActivityButton[] | null
  activeBySide: Record<Side, PanelId | null> | null
}

const EMPTY_LAYOUT: LayoutConfig = {
  activePresetId: null,
  activeModules: null,
  buttons: null,
  activeBySide: null,
}

function readLS(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function parseLS<T>(key: string, guard: (v: unknown) => v is T): T | null {
  const raw = readLS(key)
  if (!raw) return null
  try {
    const v = JSON.parse(raw)
    return guard(v) ? v : null
  } catch {
    return null
  }
}

const isRecord = (v: unknown): v is Record<string, string> =>
  !!v && typeof v === "object" && !Array.isArray(v)

// ── Global: workspaces.json ─────────────────────────────────────────────────

export interface WorkspacesFile {
  schemaVersion: number
  recent: VaultRecord[]
  lastOpened: string | null
}

export async function loadWorkspaces(): Promise<WorkspacesFile> {
  if (await globalFileMissing(WORKSPACES_FILE)) {
    const recent = parseLS<VaultRecord[]>("amby:vaults", Array.isArray) ?? []
    const lastOpened = readLS("amby:vault")
    const file: WorkspacesFile = {
      schemaVersion: WORKSPACES_SCHEMA_VERSION,
      recent,
      lastOpened,
    }
    if (recent.length || lastOpened) await saveGlobalJSON(WORKSPACES_FILE, file)
    return file
  }
  const d = await loadGlobalJSON<Partial<WorkspacesFile>>(WORKSPACES_FILE, {
    schemaVersion: WORKSPACES_SCHEMA_VERSION,
    recent: [],
    lastOpened: null,
  })
  return {
    schemaVersion:
      typeof d.schemaVersion === "number" ? d.schemaVersion : WORKSPACES_SCHEMA_VERSION,
    recent: Array.isArray(d.recent) ? d.recent : [],
    lastOpened: typeof d.lastOpened === "string" ? d.lastOpened : null,
  }
}

export async function saveWorkspaces(file: WorkspacesFile): Promise<void> {
  try {
    await saveGlobalJSON(WORKSPACES_FILE, {
      ...file,
      schemaVersion: WORKSPACES_SCHEMA_VERSION,
    })
  } catch (err) {
    emitSettingsSaveError(WORKSPACES_FILE, err)
    throw err
  }
}

// ── Global: settings.json ───────────────────────────────────────────────────

/** Moving a model entry to another provider starts from that provider's own model and
 *  endpoint: a name or URL left over from the previous provider would be rejected there. */
export function changeProvider(model: AiModel, providerId: string): AiModel {
  const provider = findProvider(providerId)
  if (!provider || model.provider === providerId) return model
  const codex = providerId === "codex" || providerId === "claude-code"
  return {
    ...model,
    provider: providerId,
    model: codex ? "" : provider.defaultModel,
    baseUrl: "",
    supportsTools: undefined,
    apiVersion: provider.azure ? model.apiVersion : "",
  }
}

/** Agent mode: the conversation goes to the user's own Codex, not to an endpoint. */
export function isCodexModel(model: AiModel): boolean {
  return model.provider === "codex"
}

/** Agent mode through Claude Code: same boundary as Codex, a different account and CLI. */
export function isClaudeCodeModel(model: AiModel): boolean {
  return model.provider === "claude-code"
}

/** Either signed-in command-line agent: no endpoint, no key, consent before any turn. */
export function isCliAgentModel(model: AiModel): boolean {
  return isCodexModel(model) || isClaudeCodeModel(model)
}

/** One hint for the settings screen, from what the backend found on this machine. */
export function codexStatusKey(status: {
  installed: boolean
  supported: boolean
  signedIn: boolean
}): "missing" | "unsupported" | "signedOut" | "ready" {
  if (!status.installed) return "missing"
  if (!status.supported) return "unsupported"
  return status.signedIn ? "ready" : "signedOut"
}

/** Classify only addresses known to stay on a local network as local. */
export function isLocalAiModel(model: AiModel): boolean {
  if (isCliAgentModel(model)) return false
  const provider = findProvider(model.provider)
  const address = model.baseUrl.trim() || provider?.defaultBaseUrl || ""
  if (!address) return provider?.kind === "local"
  try {
    const host = new URL(address).hostname.toLowerCase().replace(/^\[|\]$/g, "")
    if (host === "localhost" || host.endsWith(".localhost")) return true
    if (host === "::1" || /^(?:fc|fd)[0-9a-f]*:/i.test(host)) return true
    const parts = host.split(".").map(Number)
    if (
      parts.length !== 4 ||
      parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
    )
      return false
    return (
      parts[0] === 127 ||
      parts[0] === 10 ||
      (parts[0] === 192 && parts[1] === 168) ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
    )
  } catch {
    return false
  }
}

export function modelSupportsTools(model: AiModel): boolean {
  return model.supportsTools !== false
}

/**
 * No connections until the connections file exists. It still carries `connectionSettings`: that is
 * what the settings screen edits, and only those are saved, so without it nothing could be added.
 */
export const DEFAULT_AI: AiSettings = projectAiConnections(NO_AI_CONNECTIONS)

// ── App preferences (the user-facing Settings screen) ───────────────────────

/** Editor view modes — kept as a local union to avoid importing the heavy
 *  document-editor module just for its type. Mirrors DocumentViewMode. */
export type ViewModePref = "source" | "live" | "read"
/** `system`, a bundled id, or an imported portable theme id. */
export type ThemePref = string
export type AccentId = "violet" | "sky" | "teal" | "emerald" | "amber" | "rose"
type FontScale = "sm" | "md" | "lg"
export type FontFamily = "system" | "sans" | "serif" | "mono"
export type Density = "comfortable" | "compact"
export type Language = LanguageCode
export type ContentWidth = "normal" | "wide" | "full"

export const ACCENTS: AccentId[] = ["violet", "sky", "teal", "emerald", "amber", "rose"]

/** Which notes show their first-level headings as page tabs: none, every note, or only notes
 *  whose frontmatter sets `amby-pages: true`. */
export type NotePagesPref = "off" | "always" | "flagged"

interface EditorPrefs {
  defaultViewMode: ViewModePref
  contentWidth: ContentWidth
  /** Default width of database pages; a page's own choice overrides it. */
  databaseContentWidth: ContentWidth
  autosaveMs: number
  showAreaControls?: boolean
  notePages: NotePagesPref
}

import type { UpdateChannelPref } from "@/lib/app-updater"
export type { UpdateChannelPref }

/** К4: `archive` is «Переносить в архив»; the former value `vault` is read as `archive`. */
import type { DeleteModePref } from "@/lib/modules/host/panel-types"
export type { DeleteModePref } from "@/lib/modules/host/panel-types"

export const DELETE_MODES: DeleteModePref[] = ["system", "archive", "permanent"]

interface FilePrefs {
  /** Where deleting a file sends it. `permanent` always asks for confirmation. */
  deleteMode: DeleteModePref
  /** A click on a folder row expands or collapses it instead of opening its card. */
  folderClickToggles: boolean
}

/** The welcome wizard of the first launch and what it chose. */
interface OnboardingPrefs {
  /** The wizard was finished or skipped; it is not shown again. */
  completed: boolean
  /** The set of modules a new vault starts from. */
  starter: StarterId
  /** The wizard connected a sync account: the next opened vault shows sync settings once. */
  syncOfferPending: boolean
}

interface StartupPrefs {
  reopenLastVault: boolean
  restoreSession: boolean
  /** What the phone shows at launch: the note that was open, or the vault's file list. */
  mobileStartView: MobileStartView
}

type MobileStartView = "last-note" | "file-list"

interface UpdatePrefs {
  /**
   * Check the selected release channel at launch. The desktop app installs what it finds; the Android
   * app only says that it is there.
   */
  autoUpdate: boolean
  /** Release channel used for manual and automatic update checks. */
  channel: UpdateChannelPref
  /** Android only: an update may be downloaded over a metered network. */
  mobileData: boolean
}

export type LogLevelPref = DebugConfig["logLevel"]
type DebugPrefs = DebugConfig

const DEFAULT_DEBUG_PREFS: DebugPrefs = {
  enabled: false,
  logLevel: "info",
  logToFile: false,
}

export interface DockPreferences {
  leftPinned: boolean
  rightPinned: boolean
  /** Off removes the right dock, its panel and its toggle; its buttons join the left dock. */
  rightEnabled: boolean
}

export const PANEL_WIDTH_MIN = 250
export const PANEL_WIDTH_MAX = 520
export const DEFAULT_PANEL_WIDTH = 300

export interface WindowPreferences {
  width: number
  height: number
  leftPanelWidth: number
  rightPanelWidth: number
  maximized: boolean
}

/** Everything the Settings screen controls. Lives in the global settings.json
 *  so it is shared across vaults. */
export interface AppPreferences {
  theme: ThemePref
  accent: AccentId
  glassEffects: boolean
  /** Look of the glass while `glassEffects` is on. */
  glassStyle: GlassStyle
  /** Kept in step with `fontSize` for older builds; `fontSize` is what applies. */
  fontScale: FontScale
  /** Interface font size in percent (see `FONT_SIZE`). */
  fontSize: number
  fontFamily: FontFamily
  rainbowTree: boolean
  treeGuides: boolean
  /** The workspace at the foot of the left panel is a flat row under a line, not a framed button. */
  pinWorkspace: boolean
  /** The file tree follows the open file: its folders open and it is scrolled to. */
  autoRevealFile: boolean
  /** Bookmarks are listed in a block above the file tree (needs the favorites module). */
  favoritesInTree: boolean
  /** Bookmarks also get a tab of their own on the dock (needs the favorites module). */
  favoritesPanel: boolean
  /** Debug: show the system (webview) context menu where Amby has no menu of its own. */
  systemContextMenu: boolean
  devtools: boolean
  /** Global switch for unsigned third-party community plugins (Obsidian restricted mode). */
  thirdPartyPluginsEnabled: boolean
  pluginAutoUpdate: boolean
  /** The engine of "Search in browser" in the search window. */
  webSearchEngine: WebSearchEngine
  /** Safe mode: every plugin stays installed but none runs. */
  pluginSafeMode: boolean
  pluginDeveloperMode: boolean
  density: Density
  tooltipDelayMs: number
  language: Language
  editor: EditorPrefs
  startup: StartupPrefs
  onboarding: OnboardingPrefs
  whatsNew: WhatsNewPrefs
  files: FilePrefs
  updates: UpdatePrefs
  debug: DebugPrefs
  docks: DockPreferences
  window: WindowPreferences
  shortcuts: ShortcutBindings
  /** Shortcuts chosen for plugin commands, by `<pluginId>:<commandId>`. */
  pluginShortcuts: Record<string, string>
  /** What plugins keep on this computer (`api.settings`, scope `device`), by plugin ID. */
  pluginSettings: Record<string, unknown>
}

export const GLASS_STYLES = ["liquid", "frosted", "clear"] as const
export type GlassStyle = (typeof GLASS_STYLES)[number]

export const DEFAULT_PREFS: AppPreferences = {
  theme: "dark",
  accent: "rose",
  // Glass is opt-in (owner, 2026-12-10): Settings → Appearance → Glass.
  glassEffects: false,
  glassStyle: "liquid",
  fontScale: "md",
  fontSize: FONT_SIZE.default,
  fontFamily: "system",
  rainbowTree: false,
  treeGuides: true,
  pinWorkspace: false,
  autoRevealFile: false,
  favoritesInTree: true,
  favoritesPanel: false,
  systemContextMenu: false,
  devtools: false,
  thirdPartyPluginsEnabled: false,
  webSearchEngine: "google",
  pluginAutoUpdate: false,
  pluginSafeMode: false,
  pluginDeveloperMode: false,
  density: "comfortable",
  tooltipDelayMs: 1000,
  language: "ru",
  editor: {
    defaultViewMode: "live",
    contentWidth: "normal",
    databaseContentWidth: "full",
    autosaveMs: 500,
    showAreaControls: true,
    notePages: "flagged",
  },
  startup: { reopenLastVault: true, restoreSession: true, mobileStartView: "last-note" },
  // A fresh install starts here; settings saved by an older build are read as finished.
  onboarding: {
    completed: false,
    starter: DEFAULT_STARTER_ID,
    syncOfferPending: false,
  },
  // A new installation has nothing to be told about; saved settings without it are an older build's.
  whatsNew: { seenVersion: null, previousVersion: null },
  files: { deleteMode: "system", folderClickToggles: false },
  updates: { autoUpdate: true, channel: "stable", mobileData: false },
  debug: { ...DEFAULT_DEBUG_PREFS },
  docks: { leftPinned: true, rightPinned: true, rightEnabled: true },
  window: {
    width: 1280,
    height: 800,
    leftPanelWidth: DEFAULT_PANEL_WIDTH,
    rightPanelWidth: DEFAULT_PANEL_WIDTH,
    maximized: false,
  },
  shortcuts: { ...DEFAULT_SHORTCUTS },
  pluginShortcuts: {},
  pluginSettings: {},
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback
}

function boundedNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(Math.max(min, Math.min(max, value)))
    : fallback
}

function systemLanguages(): readonly string[] {
  const nav = typeof navigator === "undefined" ? undefined : navigator
  return nav?.languages?.length ? nav.languages : nav?.language ? [nav.language] : []
}

export function systemLanguage(preferred: readonly string[] = systemLanguages()): Language {
  for (const tag of preferred) {
    const [base, ...subtags] = tag.toLowerCase().split(/[-_]/u)
    if (base === "zh") {
      if (subtags.some((part) => ["hant", "tw", "hk", "mo"].includes(part))) continue
      return "zh-CN"
    }
    if (base === "pt") return "pt-BR"
    if (isLanguageCode(base)) return base
  }
  return "en"
}

export function normalizeAppPreferences(
  raw: unknown,
  legacyTheme: string | null = null,
): AppPreferences {
  const d = (raw ?? {}) as Partial<AppPreferences>
  const ed = (d.editor ?? {}) as Partial<EditorPrefs>
  const su = (d.startup ?? {}) as Partial<StartupPrefs>
  const ob = (d.onboarding ?? {}) as Partial<OnboardingPrefs>
  const up = (d.updates ?? {}) as Partial<UpdatePrefs>
  const fi = (d.files ?? {}) as Partial<FilePrefs>
  const dbg = (d.debug ?? {}) as Partial<DebugPrefs>
  const dk = (d.docks ?? {}) as Partial<DockPreferences>
  const wi = (d.window ?? {}) as Partial<WindowPreferences>
  const storedTheme = d.theme ?? legacyTheme
  const migratedTheme = typeof storedTheme === "string" ? migrateThemeId(storedTheme) : storedTheme
  const autosaveMs =
    typeof ed.autosaveMs === "number" && ed.autosaveMs >= 200 && ed.autosaveMs <= 10000
      ? ed.autosaveMs
      : DEFAULT_PREFS.editor.autosaveMs
  const legacyTooltipDelay = Number(readLS("amby:tooltip-delay-ms"))
  const tooltipDelayMs =
    typeof d.tooltipDelayMs === "number" && d.tooltipDelayMs >= -1
      ? d.tooltipDelayMs
      : Number.isFinite(legacyTooltipDelay) && legacyTooltipDelay >= -1
        ? legacyTooltipDelay
        : DEFAULT_PREFS.tooltipDelayMs
  const fontScale = oneOf<FontScale>(d.fontScale, ["sm", "md", "lg"], DEFAULT_PREFS.fontScale)
  return {
    // Migrate pre-prefs `defaultTheme` if no explicit theme was stored yet.
    theme: isThemeId(migratedTheme) ? migratedTheme : "dark",
    accent: oneOf<AccentId>(d.accent, ACCENTS, DEFAULT_PREFS.accent),
    glassEffects: typeof d.glassEffects === "boolean" ? d.glassEffects : false,
    glassStyle: oneOf<GlassStyle>(d.glassStyle, [...GLASS_STYLES], DEFAULT_PREFS.glassStyle),
    fontScale,
    // Settings saved before the percent slider keep the size their three-step value stood for.
    fontSize: boundedNumber(
      d.fontSize,
      FONT_SIZE.min,
      FONT_SIZE.max,
      FONT_SIZE_OF_SCALE[fontScale],
    ),
    fontFamily: oneOf<FontFamily>(
      d.fontFamily,
      ["system", "sans", "serif", "mono"],
      DEFAULT_PREFS.fontFamily,
    ),
    rainbowTree: typeof d.rainbowTree === "boolean" ? d.rainbowTree : false,
    treeGuides: typeof d.treeGuides === "boolean" ? d.treeGuides : true,
    pinWorkspace: d.pinWorkspace === true,
    autoRevealFile: typeof d.autoRevealFile === "boolean" ? d.autoRevealFile : false,
    favoritesInTree: typeof d.favoritesInTree === "boolean" ? d.favoritesInTree : true,
    favoritesPanel: typeof d.favoritesPanel === "boolean" ? d.favoritesPanel : false,
    systemContextMenu: typeof d.systemContextMenu === "boolean" ? d.systemContextMenu : false,
    devtools: d.devtools === true,
    thirdPartyPluginsEnabled: d.thirdPartyPluginsEnabled === true,
    webSearchEngine: oneOf<WebSearchEngine>(
      d.webSearchEngine,
      WEB_SEARCH_ENGINES.map((engine) => engine.id),
      DEFAULT_PREFS.webSearchEngine,
    ),
    pluginAutoUpdate: d.pluginAutoUpdate === true,
    pluginSafeMode: d.pluginSafeMode === true,
    pluginDeveloperMode: d.pluginDeveloperMode === true,
    density: oneOf<Density>(d.density, ["comfortable", "compact"], DEFAULT_PREFS.density),
    tooltipDelayMs,
    language: isLanguageCode(d.language)
      ? d.language
      : d.language === undefined
        ? systemLanguage()
        : DEFAULT_PREFS.language,
    editor: {
      defaultViewMode: oneOf<ViewModePref>(ed.defaultViewMode, ["source", "live", "read"], "live"),
      contentWidth: oneOf<ContentWidth>(ed.contentWidth, ["normal", "wide", "full"], "normal"),
      databaseContentWidth: oneOf<ContentWidth>(
        ed.databaseContentWidth,
        ["normal", "wide", "full"],
        "full",
      ),
      autosaveMs,
      showAreaControls: typeof ed.showAreaControls === "boolean" ? ed.showAreaControls : true,
      notePages: oneOf<NotePagesPref>(
        ed.notePages,
        ["off", "always", "flagged"],
        DEFAULT_PREFS.editor.notePages,
      ),
    },
    startup: {
      reopenLastVault: typeof su.reopenLastVault === "boolean" ? su.reopenLastVault : true,
      restoreSession: typeof su.restoreSession === "boolean" ? su.restoreSession : true,
      mobileStartView: oneOf<MobileStartView>(
        su.mobileStartView,
        ["last-note", "file-list"],
        "last-note",
      ),
    },
    onboarding: {
      // Saved settings without the field come from a build before the wizard: not a first launch.
      completed: typeof ob.completed === "boolean" ? ob.completed : true,
      starter: oneOf<StarterId>(ob.starter, STARTER_IDS, DEFAULT_STARTER_ID),
      syncOfferPending: ob.syncOfferPending === true,
    },
    whatsNew: normalizeWhatsNewPrefs(d.whatsNew),
    files: {
      deleteMode: oneOf<DeleteModePref>(
        // К4: the old «Корзина хранилища» (`vault`) is read as «Переносить в архив».
        (fi.deleteMode as string | undefined) === "vault" ? "archive" : fi.deleteMode,
        DELETE_MODES,
        DEFAULT_PREFS.files.deleteMode,
      ),
      folderClickToggles:
        typeof fi.folderClickToggles === "boolean" ? fi.folderClickToggles : false,
    },
    updates: {
      mobileData: up.mobileData === true,
      autoUpdate: typeof up.autoUpdate === "boolean" ? up.autoUpdate : true,
      channel: oneOf<UpdateChannelPref>(up.channel, ["stable", "beta", "dev"], "stable"),
    },
    debug: {
      enabled: typeof dbg.enabled === "boolean" ? dbg.enabled : DEFAULT_DEBUG_PREFS.enabled,
      logLevel: oneOf<LogLevelPref>(
        dbg.logLevel,
        ["debug", "info", "warn", "error"],
        DEFAULT_DEBUG_PREFS.logLevel,
      ),
      logToFile: typeof dbg.logToFile === "boolean" ? dbg.logToFile : DEFAULT_DEBUG_PREFS.logToFile,
    },
    docks: {
      leftPinned: typeof dk.leftPinned === "boolean" ? dk.leftPinned : true,
      rightPinned: typeof dk.rightPinned === "boolean" ? dk.rightPinned : true,
      rightEnabled: typeof dk.rightEnabled === "boolean" ? dk.rightEnabled : true,
    },
    window: {
      width: boundedNumber(wi.width, 640, 8192, DEFAULT_PREFS.window.width),
      height: boundedNumber(wi.height, 420, 8192, DEFAULT_PREFS.window.height),
      leftPanelWidth: boundedNumber(
        wi.leftPanelWidth,
        PANEL_WIDTH_MIN,
        PANEL_WIDTH_MAX,
        DEFAULT_PREFS.window.leftPanelWidth,
      ),
      rightPanelWidth: boundedNumber(
        wi.rightPanelWidth,
        PANEL_WIDTH_MIN,
        PANEL_WIDTH_MAX,
        DEFAULT_PREFS.window.rightPanelWidth,
      ),
      maximized: typeof wi.maximized === "boolean" ? wi.maximized : false,
    },
    shortcuts: normalizeShortcutBindings(d.shortcuts),
    pluginShortcuts: normalizePluginShortcuts(d.pluginShortcuts),
    pluginSettings: isRecord(d.pluginSettings) ? d.pluginSettings : {},
  }
}

export interface GlobalSettings {
  /** App-wide restore rectangle for the in-app Settings window. */
  settingsWindowGeometry?: SettingsWindowGeometry
  /** Manual opt-in beside prefs. Settings saves preserve its original JSON value. */
  readonly devChannel?: true
  schemaVersion: number
  panelScope: PanelScope
  defaultTheme: string | null
  /** Used when panelScope === "global". */
  layout: LayoutConfig
  /** Retained for backwards-compatible settings reads; released modules do not depend on it. */
  experimental: ExperimentalSettings
  ai: AiSettings
  prefs: AppPreferences
  /** Globally installed format-2 themes. Undefined when a later library version owns the key. */
  themeLibrary?: ThemeLibraryV2
}

export interface ExperimentalSettings {
  /** Legacy field retained so older settings remain readable and writable. */
  databasesV1: boolean
}

export const DEFAULT_EXPERIMENTAL: ExperimentalSettings = {
  databasesV1: false,
}

function normalizeExperimental(raw: unknown): ExperimentalSettings {
  const d = (raw ?? {}) as Partial<ExperimentalSettings>
  return {
    databasesV1: d.databasesV1 === true,
  }
}

/** The connections file, or null before it exists. A damaged file is an error, never defaults. */
async function readConnectionsFile(): Promise<unknown | null> {
  const raw = await readGlobalRaw(AI_CONNECTIONS_FILE)
  if (raw === null) return null
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ""))
  } catch {
    throw new Error("corruptAiConnections")
  }
}

export function loadSettings(): Promise<GlobalSettings> {
  const next = settingsWriteChain.then(readSettings, readSettings)
  settingsWriteChain = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

async function readSettings(): Promise<GlobalSettings> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const raw = await readGlobalRaw(SETTINGS_FILE)
    if (raw === null) {
      const defaults = await initialSettings()
      if (defaults.prefs.onboarding.completed) {
        const { ai: _ai, ...toSave } = defaults
        void _ai
        if (!(await compareWriteGlobalRaw(SETTINGS_FILE, null, settingsJson(toSave, null))))
          continue
      }
      return defaults
    }

    let data: unknown
    try {
      data = JSON.parse(raw.replace(/^\uFEFF/, ""))
    } catch {
      await settingsRepository.backupCorruptSettings(SETTINGS_FILE, raw, { scope: "global" })
    }
    if (!isPlainRecord(data)) return normalizeGlobalSettings({}, EMPTY_THEME_LIBRARY)
    const { themes, ...settings } = data
    const library = readThemeLibrary(settings.themeLibrary)
    if (library || Object.prototype.hasOwnProperty.call(settings, "themeLibrary"))
      return normalizeGlobalSettings(settings, library)

    const migrated = await migrateThemeLibrary(SETTINGS_FILE, raw, themes)
    if (migrated) return normalizeGlobalSettings(settings, migrated)
  }
  throw new Error("settingsChanged")
}

async function initialSettings(): Promise<GlobalSettings> {
  const layout: LayoutConfig = {
    activePresetId: readLS("amby:active-preset:v1"),
    activeModules: null,
    buttons: parseLS<ActivityButton[]>("amby:panel-buttons:v1", Array.isArray),
    activeBySide: parseLS<Record<Side, PanelId | null>>(
      "amby:active-views:v1",
      (v): v is Record<Side, PanelId | null> => !!v && typeof v === "object",
    ),
  }
  const hasLegacyLayout = Boolean(layout.activePresetId || layout.buttons || layout.activeBySide)
  const settings: GlobalSettings = {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    panelScope: "global",
    defaultTheme: null,
    layout,
    experimental: DEFAULT_EXPERIMENTAL,
    ai: DEFAULT_AI,
    prefs: hasLegacyLayout
      ? {
          ...DEFAULT_PREFS,
          onboarding: { ...DEFAULT_PREFS.onboarding, completed: true },
          whatsNew: normalizeWhatsNewPrefs(undefined),
        }
      : { ...DEFAULT_PREFS, language: systemLanguage() },
    themeLibrary: EMPTY_THEME_LIBRARY,
  }
  const stored = await readConnectionsFile()
  if (stored) settings.ai = projectAiConnections(readAiConnections(stored))
  return settings
}

async function normalizeGlobalSettings(
  raw: Record<string, unknown>,
  themeLibrary: ThemeLibraryV2 | undefined,
): Promise<GlobalSettings> {
  const d = raw as Partial<GlobalSettings>
  const legacyTheme = typeof d.defaultTheme === "string" ? d.defaultTheme : null
  const prefs = normalizeAppPreferences(d.prefs, legacyTheme)
  // The connections live only in their own file; the `ai` section of settings.json is not read.
  const storedConnections = await readConnectionsFile()
  const ai = storedConnections
    ? projectAiConnections(readAiConnections(storedConnections))
    : DEFAULT_AI
  const settings: GlobalSettings = {
    ...d,
    devChannel: d.devChannel === true ? true : undefined,
    schemaVersion: typeof d.schemaVersion === "number" ? d.schemaVersion : SETTINGS_SCHEMA_VERSION,
    panelScope: d.panelScope === "workspace" ? "workspace" : "global",
    defaultTheme: legacyTheme,
    layout: { ...EMPTY_LAYOUT, ...(d.layout ?? {}) },
    experimental: normalizeExperimental(d.experimental),
    ai,
    prefs,
    themeLibrary,
  }
  return settings
}

/** The currently-active model in the library, or null if none configured. */
export function activeModel(ai: AiSettings): AiModel | null {
  return (
    ai.models.find((m) => m.id === ai.activeModelId) ??
    (ai.connectionSettings ? null : ai.models[0]) ??
    null
  )
}

/** Resolve a model entry to the flat `AiConfig` the `aiChat` command expects,
 *  filling provider defaults for any blank connection fields. */
export function resolveAiConfig(model: AiModel): AiConfig {
  const p = findProvider(model.provider)
  const family: AiFamily = p?.family ?? "ollama"
  return {
    provider: family,
    internalModelId: model.id,
    model: model.model || p?.defaultModel || "",
    baseUrl: model.baseUrl || p?.defaultBaseUrl || "",
    credentialId: model.credentialId || null,
    // A local model that thinks first spends part of the limit on thinking; at 1024 it can run
    // out before it writes the answer, which then arrives empty.
    maxTokens: isLocalAiModel(model) ? 4096 : 1024,
    apiVersion: family === "azure" ? model.apiVersion || "2024-06-01" : null,
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * The normalized value laid over what was read from the file: keys the normalizer does not know
 * (written by another build) survive, at every depth of nested objects; known keys take the
 * normalized value.
 */
function overlayKnownKeys(raw: unknown, normalized: unknown): unknown {
  if (!isPlainRecord(raw) || !isPlainRecord(normalized)) return normalized
  const merged: Record<string, unknown> = { ...raw }
  for (const [key, value] of Object.entries(normalized)) {
    merged[key] = overlayKnownKeys(raw[key], value)
  }
  return merged
}

export function saveSettingsPatch(
  patch: Partial<Omit<GlobalSettings, "themeLibrary" | "devChannel">> & {
    installedThemes?: ThemeDefinition[]
  },
  options?: { expectedAi?: AiSettings["connectionSettings"] },
): Promise<void> {
  const write = async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const beforeSettings = await readGlobalRaw(SETTINGS_FILE)
      const beforeConnections = await readGlobalRaw(AI_CONNECTIONS_FILE)
      const cur = await readSettings()
      if (
        (await readGlobalRaw(SETTINGS_FILE)) !== beforeSettings ||
        (await readGlobalRaw(AI_CONNECTIONS_FILE)) !== beforeConnections
      )
        continue
      if (cur.ai.connectionSettings && patch.ai && !patch.ai.connectionSettings) {
        throw new Error("unsupportedAiVersion")
      }
      if (patch.ai?.connectionSettings) {
        const expected = options?.expectedAi ?? patch.ai.connectionSettings
        if (JSON.stringify(cur.ai.connectionSettings) !== JSON.stringify(expected))
          throw new Error("settingsChanged")
      }
      if (patch.installedThemes && !cur.themeLibrary) throw new Error("unsupportedThemeLibrary")
      const nextAi = patch.ai ?? cur.ai
      const connectionsChange = Boolean(patch.ai?.connectionSettings)
      // 1. Connections go to their own file.
      if (connectionsChange) {
        const base = await readGlobalRaw(AI_CONNECTIONS_FILE)
        const text = JSON.stringify(serializeAiSettings(nextAi), null, 2)
        if (!(await compareWriteGlobalRaw(AI_CONNECTIONS_FILE, base, text))) continue
      }
      // 2. Write global preferences while preserving fields shared with other builds.
      const { ai: _ai, installedThemes, ...rest } = patch
      void _ai
      if (
        !connectionsChange ||
        Object.keys(rest).length > 0 ||
        installedThemes ||
        beforeSettings === null
      ) {
        let rawSection: unknown
        let rawSettings: Record<string, unknown> = {}
        if (beforeSettings !== null) {
          try {
            const parsed: unknown = JSON.parse(beforeSettings.replace(/^\uFEFF/, ""))
            if (isPlainRecord(parsed)) rawSettings = parsed
            rawSection = rawSettings.ai
          } catch {
            rawSection = undefined
          }
        }
        const next: Record<string, unknown> = {
          ...cur,
          ...rest,
          schemaVersion: SETTINGS_SCHEMA_VERSION,
        }
        // The sections rebuilt from a fixed list of keys keep the keys another build wrote.
        for (const key of ["prefs", "experimental"] as const) {
          next[key] = overlayKnownKeys(rawSettings[key], next[key])
        }
        if (rawSection === undefined) delete next.ai
        else next.ai = rawSection
        // Save the original JSON lexemes for the old library, including values
        // JSON.parse cannot round-trip losslessly. Preserve untouched newer libraries too.
        const opaque = ["themes", "devChannel"]
        if (installedThemes) {
          next.themeLibrary = {
            ...(rawSettings.themeLibrary as object),
            ...cur.themeLibrary,
            themes: installedThemes,
          }
        } else if (Object.prototype.hasOwnProperty.call(rawSettings, "themeLibrary")) {
          opaque.push("themeLibrary")
        }
        for (const key of opaque) {
          if (Object.prototype.hasOwnProperty.call(rawSettings, key)) next[key] = null
          else delete next[key]
        }
        let contents = settingsJson(next, beforeSettings)
        for (const key of opaque) {
          if (!beforeSettings || !Object.prototype.hasOwnProperty.call(rawSettings, key)) continue
          const old = settingsMember(beforeSettings, key)!
          const replacement = settingsMember(contents, key)!
          contents =
            contents.slice(0, replacement.start) +
            beforeSettings.slice(old.start, old.end) +
            contents.slice(replacement.end)
        }
        if (!(await compareWriteGlobalRaw(SETTINGS_FILE, beforeSettings, contents))) continue
      }
      if (patch.ai && typeof window !== "undefined")
        window.dispatchEvent(new Event(AI_SETTINGS_CHANGED_EVENT))
      return
    }
    throw new Error("settingsChanged")
  }
  const next = settingsWriteChain.then(write, write)
  settingsWriteChain = next.catch((err) => {
    // A caller that passes the settings it built on handles a conflict itself (it reloads and
    // repeats the change), so the generic save error would only be noise.
    if (options?.expectedAi && isSettingsChangedError(err)) return
    emitSettingsSaveError(SETTINGS_FILE, err)
  })
  return next
}

// ── Per-vault: workspace.json (requires an open vault) ───────────────────────

export interface WorkspaceConfig {
  schemaVersion: number
  /** Set once the vault runs its own preset (versioned marker for `preset-own-v1`). */
  presetMigrationVersion?: number
  theme: string | null
  customPresets: Preset[]
  /** Used when panelScope === "workspace". */
  layout: LayoutConfig
  confirmations: {
    /** Keep destructive file-delete confirmation visible unless this workspace opts out. */
    confirmFileDelete: boolean
  }
  profile?: WorkspaceProfileState
  enabledModules?: string[]
  moduleSettings?: Record<string, unknown>
}

/**
 * The backend generation a vault-file write is made for, read when the caller decides to write
 * (not when the queued write finally runs), so a late save cannot land in the next vault (IPC-11).
 */
function writeGeneration(): number | null {
  return useVaultStore.getState().backendGeneration
}

export async function loadWorkspaceConfig(): Promise<WorkspaceConfig> {
  const generation = writeGeneration()
  if (await vaultFileMissing(WORKSPACE_FILE)) {
    // Custom presets were a single global list pre-tier; each vault inherits a copy.
    const customPresets = parseLS<Preset[]>("amby:user-presets:v1", Array.isArray) ?? []
    // The first open can follow the wizard's optimistic preference update. Wait for its
    // queued save before reading the starter that all windows share.
    await settingsWriteChain
    const settings = await loadGlobalJSON<Partial<GlobalSettings>>(SETTINGS_FILE, {})
    const starter = findStarter(settings.prefs?.onboarding?.starter)

    // A new vault runs a preset of its own, made from the chosen set of modules.
    const baseConfig = applyProfileToWorkspace(starter.profile, {
      enabledModules: [...starter.modules],
    })
    const own = createOwnPreset(baseConfig.enabledModules)

    const layout: LayoutConfig = {
      ...EMPTY_LAYOUT,
      activePresetId: own.id,
      activeModules: baseConfig.enabledModules,
    }

    const cfg: WorkspaceConfig = {
      schemaVersion: WORKSPACE_SCHEMA_VERSION,
      presetMigrationVersion: PRESET_MIGRATION_VERSION,
      theme: null,
      customPresets: [...customPresets, own],
      layout,
      confirmations: { confirmFileDelete: true },
      profile: baseConfig.profile,
      enabledModules: baseConfig.enabledModules,
      moduleSettings: baseConfig.moduleSettings,
    }
    if (await settingsRepository.compareWriteWorkspaceConfig(null, cfg, generation)) {
      if (!isPackagedPluginInstall()) {
        const starterPlugins = baseConfig.enabledModules
          .map(toCanonicalModuleId)
          .filter((id) => Boolean(findModule(id)?.plugin))
        if (starterPlugins.length) {
          const { loadDevPluginSource } = await import("@/lib/modules/host/dev-plugin-sources")
          for (const id of starterPlugins) {
            if (await loadDevPluginSource(id)) await installBundledPlugin(id)
          }
        }
      }
      return cfg
    }
  }
  const d = await loadVaultJSON<Partial<WorkspaceConfig>>(WORKSPACE_FILE, {}, generation)
  return normalizeWorkspaceConfig(d)
}

function normalizeWorkspaceConfig(d: Partial<WorkspaceConfig>): WorkspaceConfig {
  const config = readWorkspaceModuleConfig(d)
  const result: WorkspaceConfig = {
    schemaVersion: typeof d.schemaVersion === "number" ? d.schemaVersion : WORKSPACE_SCHEMA_VERSION,
    ...(typeof d.presetMigrationVersion === "number"
      ? { presetMigrationVersion: d.presetMigrationVersion }
      : {}),
    theme: typeof d.theme === "string" ? d.theme : null,
    customPresets: Array.isArray(d.customPresets) ? d.customPresets : [],
    layout: { ...EMPTY_LAYOUT, ...(d.layout ?? {}) },
    confirmations: {
      confirmFileDelete:
        typeof d.confirmations?.confirmFileDelete === "boolean"
          ? d.confirmations.confirmFileDelete
          : true,
    },
    profile: config.profile,
    enabledModules: config.enabledModules,
    moduleSettings: config.moduleSettings,
  }
  return result
}

function decodeWorkspaceConfig(raw: string): Partial<WorkspaceConfig> {
  const value: unknown = JSON.parse(raw.replace(/^\uFEFF/, ""))
  if (!isRecord(value)) throw new Error("moduleSettingsUnavailable")
  return value
}

/** Read-only reload for watcher events, including removal and malformed external edits. */
export async function readExistingWorkspaceConfig(): Promise<WorkspaceConfig | null> {
  const raw = await settingsRepository.readVaultRaw(WORKSPACE_FILE)
  return raw === null ? null : normalizeWorkspaceConfig(decodeWorkspaceConfig(raw))
}

type WorkspaceConfigPatch = Partial<Omit<WorkspaceConfig, "layout">> & {
  layout?: Partial<LayoutConfig>
  moduleSwitch?: { id: string; enabled: boolean }
}

function queueWorkspaceUpdate(
  update: (raw: Partial<WorkspaceConfig>) => Partial<WorkspaceConfig>,
): Promise<void> {
  const generation = writeGeneration()
  const write = async () => {
    let raw = await settingsRepository.readVaultRaw(WORKSPACE_FILE)
    if (raw === null) {
      await loadWorkspaceConfig()
      raw = await settingsRepository.readVaultRaw(WORKSPACE_FILE)
    }
    if (raw === null) throw new Error("mutationConflict")
    const current = decodeWorkspaceConfig(raw)
    const next = { ...current, ...update(current), schemaVersion: WORKSPACE_SCHEMA_VERSION }
    if (!(await settingsRepository.compareWriteWorkspaceConfig(raw, next, generation))) {
      throw new Error("mutationConflict")
    }
  }
  const next = workspaceConfigWriteChain.then(write, write)
  workspaceConfigWriteChain = next.catch((err) => emitSettingsSaveError(WORKSPACE_FILE, err))
  return next
}

function moduleSwitchPatch(
  current: Partial<WorkspaceConfig>,
  switchChange: NonNullable<WorkspaceConfigPatch["moduleSwitch"]>,
): Partial<WorkspaceConfig> {
  const saved = readWorkspaceModuleConfig(current).enabledModules
  const id = toCanonicalModuleId(switchChange.id)
  const enabledModules = switchChange.enabled
    ? [...new Set([...saved, id])]
    : saved.filter((module) => module !== id)
  const activePresetId = current.layout?.activePresetId
  return {
    enabledModules,
    layout: { ...EMPTY_LAYOUT, ...current.layout, activeModules: enabledModules },
    ...(current.customPresets
      ? {
          customPresets: current.customPresets.map((preset) =>
            preset.id === activePresetId
              ? { ...preset, activeModules: enabledModules.map(toShortModuleId) }
              : preset,
          ),
        }
      : {}),
  }
}

export function saveWorkspaceConfigPatch({
  moduleSwitch,
  profile,
  ...patch
}: WorkspaceConfigPatch): Promise<void> {
  return queueWorkspaceUpdate((current) => {
    const next: Partial<WorkspaceConfig> = {
      ...patch,
      layout: { ...EMPTY_LAYOUT, ...current.layout, ...patch.layout },
      ...(moduleSwitch ? moduleSwitchPatch(current, moduleSwitch) : {}),
    }
    if (profile) {
      next.profile = {
        ...current.profile,
        ...profile,
        catalogRevision:
          profile.catalogRevision ?? current.profile?.catalogRevision ?? STANDARD_CATALOG_REVISION,
      }
      if (profile.snapshot) {
        const snapshot = { ...current.profile?.snapshot, ...profile.snapshot }
        // Keep unknown snapshot fields and drop only the obsolete placeholder.
        if ("signature" in snapshot) delete snapshot.signature
        next.profile.snapshot = snapshot
      }
    }
    return next
  })
}

/** Changes one plugin's object in `moduleSettings` from what the file holds at that moment. */
export function updateModuleSettings(
  moduleId: string,
  change: (current: unknown) => Record<string, unknown>,
): Promise<void> {
  return queueWorkspaceUpdate((current) => ({
    moduleSettings: {
      ...current.moduleSettings,
      [moduleId]: change(current.moduleSettings?.[moduleId]),
    },
  }))
}

/** Record the running preset and its switches as part of an explicit preset or module action. */
export function saveWorkspaceActivePreset(
  activePresetId: string,
  activeModules: string[],
): Promise<void> {
  return queueWorkspaceUpdate((current) => ({
    enabledModules: activeModules,
    layout: { ...EMPTY_LAYOUT, ...current.layout, activePresetId, activeModules },
  }))
}

// ── Per-vault: session.json (requires an open vault) ─────────────────────────

/** Tabs of vault files that are no notes; a note has no kind in the session. */
type SessionTabKind = "canvas" | "sketch" | "database"
export interface SessionTab {
  fileId: string
  title: string
  kind?: SessionTabKind
  pinned?: true
}

/** A kind this build does not know is left out: the tree then tells what the file is. */
function knownTabKind({ kind, ...tab }: SessionTab): SessionTab {
  return kind === "canvas" || kind === "sketch" || kind === "database" ? { ...tab, kind } : tab
}

/** Session memory restored when a vault re-opens. `viewModes` values are the
 *  editor's DocumentViewMode (kept as string here to avoid a UI-type import). */
export interface SessionFile {
  schemaVersion: number
  tabs: SessionTab[]
  activeFileId: string
  viewModes: Record<string, string>
  /** Per-page primary layer chosen by the user. */
  primaryLayers?: Record<string, string>
  /** Per-page content width overrides; database pages use database:<id> keys. */
  contentWidths?: Record<string, string>
  /** Custom title-column labels for database pages, keyed by database:<id>. */
  databaseTitleLabels?: Record<string, string>
  nestedNotesPlacements: Record<string, string>
  locked: string[]
  /** Optional for sessions saved before tree expansion was persisted. */
  closedTreeIds?: string[]
  /** Optional: scroll offset and caret per note, written by the phone shell only. */
  viewPositions?: Record<string, ViewPosition>
}

export async function loadSession(vaultPath: string): Promise<SessionFile> {
  const generation = writeGeneration()
  if (await vaultFileMissing(SESSION_FILE)) {
    // Migrate the remaining device-local preferences from pre-tier localStorage.
    const t = parseLS<{ entries?: { fileId: string; title: string }[]; activeFileId?: string }>(
      `amby:tabs:${vaultPath}`,
      (v): v is { entries?: { fileId: string; title: string }[]; activeFileId?: string } =>
        !!v && typeof v === "object",
    )
    const session: SessionFile = {
      schemaVersion: SESSION_SCHEMA_VERSION,
      tabs: Array.isArray(t?.entries) ? t!.entries : [],
      activeFileId: typeof t?.activeFileId === "string" ? t!.activeFileId : "",
      viewModes: parseLS<Record<string, string>>(`amby:view-modes:${vaultPath}`, isRecord) ?? {},
      primaryLayers: {},
      contentWidths: {},
      databaseTitleLabels: {},
      nestedNotesPlacements: {},
      locked: parseLS<string[]>(`amby:locked:${vaultPath}`, Array.isArray) ?? [],
    }
    const hasAny =
      session.tabs.length ||
      session.locked.length ||
      Object.keys(session.viewModes).length ||
      Object.keys(session.contentWidths ?? {}).length ||
      Object.keys(session.databaseTitleLabels ?? {}).length ||
      Object.keys(session.nestedNotesPlacements).length
    if (hasAny) await writeVaultSession(JSON.stringify(session, null, 2), generation)
    return session
  }
  const d = await loadVaultJSON<Partial<SessionFile>>(SESSION_FILE, {}, generation)
  return {
    schemaVersion: typeof d.schemaVersion === "number" ? d.schemaVersion : SESSION_SCHEMA_VERSION,
    tabs: Array.isArray(d.tabs) ? d.tabs.map(knownTabKind) : [],
    activeFileId: typeof d.activeFileId === "string" ? d.activeFileId : "",
    viewModes: isRecord(d.viewModes) ? d.viewModes : {},
    primaryLayers: isRecord(d.primaryLayers) ? d.primaryLayers : {},
    contentWidths: isRecord(d.contentWidths) ? d.contentWidths : {},
    databaseTitleLabels: isRecord(d.databaseTitleLabels) ? d.databaseTitleLabels : {},
    nestedNotesPlacements: isRecord(d.nestedNotesPlacements) ? d.nestedNotesPlacements : {},
    locked: Array.isArray(d.locked) ? d.locked : [],
    closedTreeIds: Array.isArray(d.closedTreeIds)
      ? d.closedTreeIds.filter((id): id is string => typeof id === "string")
      : [],
    viewPositions: sanitizeViewPositions(d.viewPositions),
  }
}

export function saveSession(
  session: SessionFile & { icons?: unknown; favorites?: unknown },
): Promise<void> {
  const generation = writeGeneration()
  const data = { ...session, schemaVersion: SESSION_SCHEMA_VERSION }
  delete data.icons
  delete data.favorites
  const write = () => writeVaultSession(JSON.stringify(data, null, 2), generation)
  const next = sessionWriteChain.then(write, write)
  sessionWriteChain = next.catch((err) => {
    emitSettingsSaveError(SESSION_FILE, err)
  })
  return next
}

// ── Layout routing by panelScope ────────────────────────────────────────────

export async function loadLayout(scope: PanelScope, hasVault: boolean): Promise<LayoutConfig> {
  if (scope === "workspace" && hasVault) return (await loadWorkspaceConfig()).layout
  return (await loadSettings()).layout
}

export async function saveLayout(
  scope: PanelScope,
  hasVault: boolean,
  layout: LayoutConfig,
): Promise<void> {
  if (scope === "workspace" && hasVault) {
    // Dock edits never republish module switches from renderer state.
    await queueWorkspaceUpdate((current) => ({
      layout: {
        ...EMPTY_LAYOUT,
        ...current.layout,
        buttons: layout.buttons,
        activeBySide: layout.activeBySide,
      },
    }))
    return
  }
  await saveSettingsPatch({ layout })
}
