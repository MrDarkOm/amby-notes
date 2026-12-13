"use client"

import { IconButton, MotionIconButton } from "@/components/ui/icon-button"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { LogicalPosition } from "@tauri-apps/api/dpi"
import { emitTo, listen } from "@tauri-apps/api/event"
import { userColorStyle } from "@/themes/user-color-style"
import { WebviewWindow } from "@tauri-apps/api/webviewWindow"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { adoptAsyncDisposer } from "@/lib/async-disposable"
import { Input } from "@/components/ui/input"
import {
  Blocks,
  Bug,
  Check,
  FolderOpen,
  Info,
  Keyboard,
  Languages,
  Minus,
  Monitor,
  Palette,
  PencilLine,
  Puzzle,
  RefreshCw,
  Search,
  Sparkles,
  SwatchBook,
  GlassWater,
  Type,
  UserRound,
  X,
} from "lucide-react"

import { cn } from "@/lib/utils"
import { motionTransitions } from "@/lib/motion-config"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Switch } from "@/components/ui/switch"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { isTauri } from "@/lib/storage"
import { ACCENT_HEX } from "@/lib/themes"
import i18n, { SUPPORTED_LANGUAGES } from "@/lib/i18n"
import { useSettingsStore } from "./use-settings-store"
import { useVaultStore } from "./use-vault-store"
import {
  acceptSettingsGeneration,
  readInitialSettingsGeneration,
  useSettingsVaultActivation,
} from "./windows/settings-window-vault"
import {
  isSettingsModuleId,
  isSettingsSectionId,
  type SettingsNavigationTarget,
  type SettingsSectionId,
} from "./settings-navigation"
import { MODULE_REGISTRY } from "./modules"
import {
  ACCENTS,
  GLASS_STYLES,
  SETTINGS_SAVE_ERROR_EVENT,
  type ContentWidth,
  type Density,
  type FontFamily,
  type GlassStyle,
  type Language,
  type ThemePref,
  type NotePagesPref,
  type ViewModePref,
} from "./app-config"
import { matchesShortcut, SHORTCUT_DEFINITIONS } from "./keyboard-shortcuts"
import {
  Row,
  selectTrigger,
  SettingsGroup,
  UpdateSettings,
  CliPathSettings,
  AboutSettings,
  ThemeLibrary,
  ShortcutsTab,
  ModulesTab,
  DataTab,
  DeleteConfirmationSetting,
  DeleteModeSetting,
  FolderClickSetting,
  SearchResults,
  DebugSettings,
} from "./settings"
import { PluginsTab, type ChangeModuleEnabled } from "./settings/settings-plugins"
import { SmoothSlider } from "./settings/smooth-slider"
import { FONT_SIZE, fontScaleOf } from "@/themes/preferences"
import { SyncSettings } from "./sync/sync-settings"

/** Tooltip delay on the slider: 0–2 s, and the far right end turns tooltips off (stored as -1). */
const TOOLTIP_DELAY_MAX = 2000
const TOOLTIP_DELAY_STEP = 100
const TOOLTIP_OFF = TOOLTIP_DELAY_MAX + TOOLTIP_DELAY_STEP

const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform)
// macOS and Windows windows are transparent so the native glass material can show through.
const glassPlatform =
  isMac || (typeof navigator !== "undefined" && /Windows/u.test(navigator.userAgent))
const SETTINGS_WINDOW_LABEL = "settings"
const SETTINGS_MODULE_CHANGE_EVENT = "amby:settings-module-change"
const SETTINGS_PRESET_CHANGE_EVENT = "amby:settings-preset-change"
const SETTINGS_CONTEXT_CHANGE_EVENT = "amby:settings-context-change"
const SETTINGS_READY_EVENT = "amby:settings-ready"
let settingsWindowQueue: Promise<unknown> = Promise.resolve()

interface ModuleChangePayload {
  id: string
  enabled: boolean
  rememberInPreset?: boolean
}

interface SettingsContextPayload {
  activeModules: string[]
  vault: string | null
  /** Backend generation of that vault: the settings window binds its vault writes to it (IPC-11). */
  generation?: number | null
  target?: SettingsNavigationTarget
}

function settingsWindowUrl(
  activeModules: string[],
  vault: string | null,
  generation: number | null,
  target: SettingsNavigationTarget | null,
): string {
  const params = new URLSearchParams({
    ambyView: "settings",
    activeModules: JSON.stringify(activeModules),
  })
  if (vault) params.set("vault", vault)
  if (generation !== null) params.set("generation", String(generation))
  if (target) {
    params.set("settingsSection", target.section)
    if (target.moduleId) params.set("settingsModule", target.moduleId)
  }
  return `/?${params.toString()}`
}

function openSettingsWindow(
  activeModules: string[],
  title: string,
  vault: string | null,
  generation: number | null,
  target: SettingsNavigationTarget | null,
  prewarm = false,
): Promise<boolean> {
  const operation = settingsWindowQueue.then(() =>
    openSettingsWindowNow(activeModules, title, vault, generation, target, prewarm),
  )
  // Keeps the queue going: the failure itself reaches the caller of the previous opening
  // (`operation`).
  settingsWindowQueue = operation.catch(() => {})
  return operation
}

async function openSettingsWindowNow(
  activeModules: string[],
  title: string,
  vault: string | null,
  generation: number | null,
  target: SettingsNavigationTarget | null,
  prewarm: boolean,
): Promise<boolean> {
  try {
    const existing = await WebviewWindow.getByLabel(SETTINGS_WINDOW_LABEL)
    if (existing) {
      if (prewarm) return true
      // A context update that did not arrive: the window keeps the previous context until the next
      // one is sent. Nothing is lost.
      await emitTo<SettingsContextPayload>(SETTINGS_WINDOW_LABEL, SETTINGS_CONTEXT_CHANGE_EVENT, {
        activeModules,
        vault,
        generation,
        target: target ?? undefined,
      }).catch(() => {})
      await existing.unminimize()
      await existing.show()
      await existing.setFocus()
      return true
    }

    let markReady: (() => void) | undefined
    const readySignal = new Promise<void>((resolve) => {
      markReady = resolve
    })
    const stopReady = await listen(SETTINGS_READY_EVENT, () => markReady?.())
    const child = new WebviewWindow(SETTINGS_WINDOW_LABEL, {
      url: settingsWindowUrl(activeModules, vault, generation, target),
      title,
      width: 1024,
      height: 720,
      minWidth: 680,
      minHeight: 480,
      center: true,
      focus: false,
      visible: false,
      resizable: true,
      maximizable: true,
      minimizable: true,
      closable: true,
      decorations: isMac,
      transparent: glassPlatform,
      titleBarStyle: isMac ? "overlay" : undefined,
      hiddenTitle: isMac,
      trafficLightPosition: isMac ? new LogicalPosition(14, 22) : undefined,
    })
    const ready = await new Promise<boolean>((resolve) => {
      let settled = false
      const settle = (opened: boolean) => {
        if (settled) return
        settled = true
        window.clearTimeout(timeout)
        stopReady()
        resolve(opened)
      }
      const timeout = window.setTimeout(() => settle(false), 8_000)
      void readySignal.then(() => settle(true))
      void child
        .once("tauri://error", (event) => {
          console.error("Failed to open settings window:", event.payload)
          settle(false)
        })
        .catch(() => settle(false))
    })
    if (!ready) {
      // Closing a settings window that did not start: nothing else to clean up.
      void child.destroy().catch(() => {})
      return false
    }
    if (prewarm) return true
    await emitTo<SettingsContextPayload>(SETTINGS_WINDOW_LABEL, SETTINGS_CONTEXT_CHANGE_EVENT, {
      activeModules,
      vault,
      generation,
      target: target ?? undefined,
    })
    await child.show()
    await child.setFocus()
    return true
  } catch (error) {
    console.error("Failed to open settings window:", error)
    return false
  }
}

const SETTINGS_NAV = [
  { id: "general", labelKey: "settings.tabs.general", icon: UserRound },
  { id: "appearance", labelKey: "settings.tabs.appearance", icon: Palette },
  { id: "interface", labelKey: "settings.tabs.interface", icon: Monitor },
  { id: "editor", labelKey: "settings.tabs.editor", icon: PencilLine },
  { id: "shortcuts", labelKey: "settings.tabs.shortcuts", icon: Keyboard },
  { id: "modules", labelKey: "settings.tabs.modules", icon: Blocks },
  { id: "plugins", labelKey: "settings.tabs.plugins", icon: Puzzle },
  { id: "sync", labelKey: "settings.tabs.sync", icon: RefreshCw },
  { id: "about", labelKey: "settings.tabs.about", icon: Info },
] as const

interface SettingsDialogProps {
  open: boolean
  onOpenChange: (v: boolean) => void
  standalone?: boolean
  vault: string | null
  navigationTarget?: SettingsNavigationTarget | null
  activeModules: string[]
  onModuleEnabledChange: ChangeModuleEnabled
  /** The user picked or edited a preset in the settings: the app should run that one. */
  onPresetChange?: (id: string) => void
}

function SettingsWindowFrame({
  standalone,
  open,
  onOpenChange,
  maximized,
  searchInputRef,
  children,
}: {
  standalone: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  maximized: boolean
  searchInputRef: React.RefObject<HTMLInputElement | null>
  children: React.ReactNode
}) {
  if (standalone) {
    return (
      <div
        data-glass-frame=""
        className="flex h-screen w-screen min-w-0 flex-col overflow-hidden bg-surface"
      >
        {children}
      </div>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          searchInputRef.current?.focus()
        }}
        onCloseAutoFocus={(event) => {
          // Return keyboard focus to the dock's Settings button instead of the page body.
          const settingsButton = document.querySelector<HTMLElement>(
            '[data-activity-button="settings"]',
          )
          if (!settingsButton) return
          event.preventDefault()
          settingsButton.focus()
        }}
        className="flex max-w-none flex-col gap-0 overflow-hidden rounded-xl border-line bg-surface p-0 shadow-4 sm:max-w-none"
        style={{
          width: maximized ? "calc(100vw - 16px)" : "min(1024px, calc(100vw - 32px))",
          height: maximized ? "calc(100vh - 16px)" : "min(720px, calc(100vh - 32px))",
          minWidth: "min(680px, calc(100vw - 32px))",
          minHeight: "min(480px, calc(100vh - 32px))",
          maxWidth: "calc(100vw - 16px)",
          maxHeight: "calc(100vh - 16px)",
          resize: maximized ? "none" : "both",
        }}
      >
        {children}
      </DialogContent>
    </Dialog>
  )
}

export function SettingsDialog({
  open,
  onOpenChange,
  standalone = false,
  vault,
  navigationTarget = null,
  activeModules,
  onModuleEnabledChange,
  onPresetChange,
}: SettingsDialogProps) {
  const { t } = useTranslation()
  const generation = useVaultStore((s) => s.backendGeneration)
  const prefs = useSettingsStore((s) => s.prefs)
  const themes = useSettingsStore((s) => s.themes)
  const setPrefs = useSettingsStore((s) => s.setPrefs)
  const setThemes = useSettingsStore((s) => s.setThemes)
  const searchInputRef = React.useRef<HTMLInputElement>(null)
  const [saveError, setSaveError] = React.useState<string | null>(null)
  const [activeSection, setActiveSection] = React.useState<SettingsSectionId>("general")
  const [selectedModuleId, setSelectedModuleId] = React.useState(MODULE_REGISTRY[0]?.id ?? "")
  const [query, setQuery] = React.useState("")
  const [maximized, setMaximized] = React.useState(false)
  const [useInlineFallback, setUseInlineFallback] = React.useState(false)
  const sectionPanelRef = React.useRef<HTMLDivElement>(null)
  // All sections share one scrolling panel, so a new section starts at the top.
  React.useLayoutEffect(() => {
    sectionPanelRef.current?.scrollTo({ top: 0 })
  }, [activeSection])
  React.useEffect(() => {
    if (!navigationTarget) return
    setActiveSection(navigationTarget.section)
    if (navigationTarget.moduleId) setSelectedModuleId(navigationTarget.moduleId)
    setQuery("")
  }, [navigationTarget])

  React.useEffect(() => {
    const onSaveError = (event: Event) => {
      const text = (event as CustomEvent<{ text?: unknown }>).detail?.text
      if (typeof text === "string") setSaveError(text)
    }
    window.addEventListener(SETTINGS_SAVE_ERROR_EVENT, onSaveError)
    return () => window.removeEventListener(SETTINGS_SAVE_ERROR_EVENT, onSaveError)
  }, [])

  React.useEffect(() => {
    if (!open) {
      setQuery("")
      setMaximized(false)
    }
  }, [open])

  const searchResults = React.useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase()
    if (!normalized) return []
    const entries: Array<{
      section: SettingsSectionId
      label: string
      description: string
      targetId?: string
    }> = [
      {
        section: "general",
        label: t("settings.groups.startup"),
        description: `${t("settings.startup.reopenLastVault")} · ${t("settings.startup.restoreSession")}`,
      },
      { section: "sync", label: t("backups.title"), description: t("backups.intro") },
      {
        section: "about",
        label: t("settings.tabs.about"),
        description: `${t("settings.updates.currentVersion")} · ${t("settings.updates.license")} · ${t("settings.updates.licenses")}`,
      },
      {
        section: "general",
        label: t("settings.groups.commandLine"),
        description: `${t("settings.cliPath.label")} · PATH · MCP · Claude Code · Codex · Cursor`,
      },
      {
        section: "about",
        label: t("settings.groups.updates"),
        description: `${t("settings.updates.autoUpdate")} · ${t("settings.updates.check")} · ${t("settings.updates.channel")}`,
      },
      {
        section: "general",
        label: t("settings.groups.workspace"),
        description: t("settings.general.confirmFileDelete"),
      },
      {
        section: "general",
        label: t("settings.appearance.language"),
        description: [
          t("settings.appearance.russian"),
          t("settings.appearance.english"),
          ...SUPPORTED_LANGUAGES.map(({ nativeName }) => nativeName),
        ].join(" · "),
      },
      {
        section: "general",
        label: t("settings.groups.data"),
        description: `${t("settings.data.location")} · ${t("settings.data.reset")}`,
      },
      {
        section: "about",
        label: t("settings.debug.groupTitle"),
        description: `${t("settings.debug.enabled")} · ${t("settings.debug.logLevel")} · ${t("settings.debug.logToFile")} · ${t("settings.debug.viewLogs")}`,
      },
      {
        section: "appearance",
        label: t("settings.appearance.themeLibrary"),
        description: `${t("settings.appearance.theme")} · ${t("settings.appearance.themeMode")} · ${t("settings.appearance.importTheme")} · ${t("settings.appearance.accent")} · ${t("settings.appearance.rainbowTree")} · ${t("settings.appearance.treeGuides")}`,
      },
      {
        section: "interface",
        label: t("settings.groups.interface"),
        description: `${t("settings.appearance.density")} · ${t("settings.interface.noteWidth")} · ${t("settings.interface.databaseWidth")} · ${t("settings.interface.tooltipDelay")}`,
      },
      {
        section: "editor",
        label: t("settings.tabs.editor"),
        description: `${t("settings.editor.defaultViewMode")} · ${t("settings.editor.autosave")} · ${t("settings.editor.notePages")}`,
      },
      {
        section: "shortcuts",
        label: t("settings.tabs.shortcuts"),
        description: SHORTCUT_DEFINITIONS.map(({ labelKey }) => t(labelKey)).join(" · "),
      },
      {
        section: "sync" as const,
        label: t("sync.title"),
        description: `${t("sync.wizard.server.address")} · ${t("sync.wizard.choice.create")} · ${t("sync.recovery.title")} · ${t("sync.connected.devices")}`,
      },
      ...MODULE_REGISTRY.map((module) => ({
        section: module.plugin ? ("plugins" as const) : ("modules" as const),
        label: t(module.labelKey),
        description: t(module.descriptionKey),
        targetId: module.id,
      })),
    ]
    return entries.filter(({ label, description }) =>
      `${label} ${description}`.toLocaleLowerCase().includes(normalized),
    )
  }, [query, t])

  React.useEffect(() => {
    if (standalone || !isTauri()) return
    return adoptAsyncDisposer(
      listen<ModuleChangePayload>(SETTINGS_MODULE_CHANGE_EVENT, (event) => {
        onModuleEnabledChange(
          event.payload.id,
          event.payload.enabled,
          event.payload.rememberInPreset,
        )
      }),
    )
  }, [onModuleEnabledChange, standalone])

  React.useEffect(() => {
    if (standalone || !isTauri() || !onPresetChange) return
    return adoptAsyncDisposer(
      listen<{ id: string }>(SETTINGS_PRESET_CHANGE_EVENT, (event) => {
        onPresetChange(event.payload.id)
      }),
    )
  }, [onPresetChange, standalone])

  React.useEffect(() => {
    if (standalone || !isTauri()) return
    // A context update that did not arrive: the window keeps the previous context until the next
    // one is sent. Nothing is lost.
    void emitTo<SettingsContextPayload>(SETTINGS_WINDOW_LABEL, SETTINGS_CONTEXT_CHANGE_EVENT, {
      activeModules,
      vault,
      generation,
    }).catch(() => {})
  }, [activeModules, generation, standalone, vault])

  React.useEffect(() => {
    if (standalone || !isTauri()) return
    const timer = window.setTimeout(() => {
      void openSettingsWindow(
        activeModules,
        t("settings.window.title"),
        vault,
        generation,
        null,
        true,
      )
    }, 500)
    return () => window.clearTimeout(timer)
    // Warm up only once; current context is sent again when opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [standalone])

  React.useEffect(() => {
    if (!open || standalone || !isTauri() || useInlineFallback) return
    let cancelled = false
    void openSettingsWindow(
      activeModules,
      t("settings.window.title"),
      vault,
      generation,
      navigationTarget,
    ).then((opened) => {
      if (cancelled) return
      if (opened) onOpenChange(false)
      else setUseInlineFallback(true)
    })
    return () => {
      cancelled = true
    }
  }, [
    activeModules,
    generation,
    navigationTarget,
    onOpenChange,
    open,
    standalone,
    t,
    useInlineFallback,
    vault,
  ])

  React.useEffect(() => {
    if (!standalone || !open) return
    searchInputRef.current?.focus()
  }, [open, standalone])

  if (!standalone && isTauri() && !useInlineFallback) return null

  return (
    <SettingsWindowFrame
      standalone={standalone}
      open={open}
      onOpenChange={onOpenChange}
      maximized={maximized}
      searchInputRef={searchInputRef}
    >
      <SettingsWindowHeader
        native={standalone && isTauri()}
        standalone={standalone}
        maximized={maximized}
        onMinimize={() => {
          if (standalone && isTauri()) void getCurrentWindow().minimize()
          else onOpenChange(false)
        }}
        onToggleMaximize={() => {
          if (standalone && isTauri()) void getCurrentWindow().toggleMaximize()
          setMaximized((value) => !value)
        }}
        onClose={() => {
          if (standalone && isTauri()) void getCurrentWindow().hide()
          else onOpenChange(false)
        }}
      />

      <Tabs
        value={activeSection}
        onValueChange={(value) => setActiveSection(value as SettingsSectionId)}
        data-glass-frame=""
        className="min-h-0 flex-1 flex-row gap-0 bg-surface"
      >
        <TabsList className="h-auto w-14 shrink-0 flex-col items-stretch justify-start gap-1 rounded-none bg-transparent p-2 sm:w-60 sm:p-3">
          <div className="relative mb-2 hidden w-full sm:block">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-muted" />
            <Input
              ref={searchInputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("settings.search.placeholder")}
              aria-label={t("settings.search.placeholder")}
              className="amby-inset-icon-input h-8 min-w-0 bg-surface pl-8 text-xs dark:bg-surface"
            />
          </div>
          {saveError && (
            <p role="alert" className="mb-2 hidden px-2 text-2xs text-danger sm:block">
              {saveError}
            </p>
          )}
          {SETTINGS_NAV.map(({ id, labelKey, icon: Icon }) => (
            <TabsTrigger
              key={id}
              value={id}
              title={t(labelKey)}
              className="h-10 w-full flex-none justify-center rounded-lg px-0 text-left sm:justify-start sm:px-3 data-[state=active]:bg-surface-raised data-[state=active]:shadow-1"
            >
              <Icon className="size-4 shrink-0" />
              <span className="hidden truncate sm:inline">{t(labelKey)}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        <div
          ref={sectionPanelRef}
          className={cn(
            "settings-section-panel m-3 ml-0 min-w-0 flex-1 rounded-xl border border-line bg-panel-bg shadow-1",
            (activeSection === "modules" || activeSection === "plugins") && !query.trim()
              ? "flex flex-col overflow-hidden p-0"
              : "overflow-y-auto px-4 py-5 sm:px-7",
          )}
        >
          {query.trim() ? (
            <SearchResults
              query={query}
              results={searchResults}
              onOpen={(section, targetId) => {
                setActiveSection(section)
                if (targetId) setSelectedModuleId(targetId)
                setQuery("")
              }}
            />
          ) : (
            <>
              {/* ── General ──────────────────────────────────────────────── */}
              <TabsContent value="general" className="space-y-6">
                <SettingsGroup title={t("settings.appearance.language")} icon={Languages}>
                  <Row label={t("settings.appearance.language")}>
                    <Select
                      value={prefs.language}
                      onValueChange={(v) => setPrefs({ language: v as Language })}
                    >
                      <SelectTrigger
                        className={selectTrigger}
                        aria-label={t("settings.appearance.language")}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SUPPORTED_LANGUAGES.map((language) => (
                          <SelectItem
                            key={language.code}
                            value={language.code}
                            lang={language.code}
                          >
                            {language.nativeName}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Row>
                </SettingsGroup>
                <SettingsGroup title={t("settings.groups.workspace")} icon={Monitor}>
                  <DeleteModeSetting />
                  <FolderClickSetting />
                  <DeleteConfirmationSetting vault={vault} />
                </SettingsGroup>
                <SettingsGroup title={t("settings.groups.startup")} icon={Sparkles}>
                  <Row label={t("settings.startup.reopenLastVault")}>
                    <Switch
                      checked={prefs.startup.reopenLastVault}
                      onCheckedChange={(c) =>
                        setPrefs({ startup: { ...prefs.startup, reopenLastVault: c } })
                      }
                    />
                  </Row>
                  <Row label={t("settings.startup.restoreSession")}>
                    <Switch
                      checked={prefs.startup.restoreSession}
                      onCheckedChange={(c) =>
                        setPrefs({ startup: { ...prefs.startup, restoreSession: c } })
                      }
                    />
                  </Row>
                </SettingsGroup>
                <CliPathSettings vault={vault} />
                <SettingsGroup title={t("settings.groups.data")} icon={FolderOpen}>
                  <DataTab vault={vault} />
                </SettingsGroup>
              </TabsContent>

              {/* ── Appearance ───────────────────────────────────────────── */}
              <TabsContent value="appearance" className="space-y-6">
                <SettingsGroup title={t("settings.appearance.themeLibrary")} icon={Palette}>
                  <ThemeLibrary
                    selectedThemeId={prefs.theme}
                    themes={themes}
                    onSelect={(theme: ThemePref) => setPrefs({ theme })}
                    onThemesChange={setThemes}
                  />
                </SettingsGroup>
                <SettingsGroup title={t("settings.groups.glass")} icon={GlassWater}>
                  <Row
                    label={t("settings.appearance.glassEffects")}
                    hint={t("settings.appearance.glassHint")}
                    badge={t("settings.appearance.experimental")}
                  >
                    <Switch
                      aria-label={t("settings.appearance.glassEffects")}
                      checked={prefs.glassEffects}
                      onCheckedChange={(glassEffects) => setPrefs({ glassEffects })}
                    />
                  </Row>
                  <Row label={t("settings.appearance.glassStyle")}>
                    <Select
                      value={prefs.glassStyle}
                      disabled={!prefs.glassEffects}
                      onValueChange={(v) => setPrefs({ glassStyle: v as GlassStyle })}
                    >
                      <SelectTrigger
                        className={selectTrigger}
                        aria-label={t("settings.appearance.glassStyle")}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {GLASS_STYLES.map((style) => (
                          <SelectItem key={style} value={style}>
                            {t(`settings.appearance.glassStyles.${style}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Row>
                </SettingsGroup>
                <SettingsGroup title={t("settings.groups.colorsEffects")} icon={SwatchBook}>
                  <Row label={t("settings.appearance.accent")}>
                    <div className="flex items-center gap-1.5">
                      {ACCENTS.map((a) => (
                        <MotionIconButton
                          variant={null}
                          size="icon-xs"
                          key={a}
                          label={t(`welcome.appearance.accents.${a}`)}
                          aria-pressed={prefs.accent === a}
                          onClick={() => setPrefs({ accent: a })}
                          style={userColorStyle({ background: ACCENT_HEX[a] })}
                          className={cn(
                            "rounded-full ring-2 ring-offset-2 ring-offset-surface focus-visible:ring-2 focus-visible:ring-focus",
                            prefs.accent === a ? "ring-fg/80" : "ring-transparent hover:ring-fg/30",
                          )}
                          initial={false}
                          animate={{ scale: prefs.accent === a ? 1.08 : 1 }}
                          whileTap={{ scale: 0.94 }}
                          transition={motionTransitions.default}
                        >
                          {prefs.accent === a && <Check className="size-3.5 text-fg-on-accent" />}
                        </MotionIconButton>
                      ))}
                    </div>
                  </Row>
                  <Row
                    label={t("settings.appearance.rainbowTree")}
                    hint={t("settings.appearance.rainbowTreeHint")}
                  >
                    <Switch
                      checked={prefs.rainbowTree}
                      onCheckedChange={(rainbowTree) => setPrefs({ rainbowTree })}
                    />
                  </Row>
                  <Row
                    label={t("settings.appearance.treeGuides")}
                    hint={t("settings.appearance.treeGuidesHint")}
                  >
                    <Switch
                      checked={prefs.treeGuides}
                      onCheckedChange={(treeGuides) => setPrefs({ treeGuides })}
                    />
                  </Row>
                </SettingsGroup>
                <SettingsGroup title={t("settings.groups.typography")} icon={Type}>
                  <Row label={t("settings.appearance.fontFamily")}>
                    <Select
                      value={prefs.fontFamily}
                      onValueChange={(fontFamily) =>
                        setPrefs({ fontFamily: fontFamily as FontFamily })
                      }
                    >
                      <SelectTrigger className={selectTrigger}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="system">
                          {t("settings.appearance.fontSystem")}
                        </SelectItem>
                        <SelectItem value="sans">{t("settings.appearance.fontSans")}</SelectItem>
                        <SelectItem value="serif">{t("settings.appearance.fontSerif")}</SelectItem>
                        <SelectItem value="mono">{t("settings.appearance.fontMono")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Row>
                  <Row label={t("settings.appearance.fontScale")}>
                    <SmoothSlider
                      value={prefs.fontSize}
                      min={FONT_SIZE.min}
                      max={FONT_SIZE.max}
                      snap={FONT_SIZE.default}
                      format={(size) => `${size}%`}
                      ariaLabel={t("settings.appearance.fontScale")}
                      // The whole interface follows the thumb while it moves; the size is saved
                      // once it is let go.
                      onPreview={(size) =>
                        document.documentElement.style.setProperty(
                          "--app-font-scale",
                          String(size / 100),
                        )
                      }
                      onChange={(fontSize) =>
                        setPrefs({ fontSize, fontScale: fontScaleOf(fontSize) })
                      }
                    />
                  </Row>
                </SettingsGroup>
              </TabsContent>

              {/* ── Interface ────────────────────────────────────────────── */}
              <TabsContent value="interface" className="space-y-6">
                <SettingsGroup title={t("settings.groups.interface")} icon={Monitor}>
                  <Row label={t("settings.appearance.density")}>
                    <Select
                      value={prefs.density}
                      onValueChange={(v) => setPrefs({ density: v as Density })}
                    >
                      <SelectTrigger className={selectTrigger}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="comfortable">
                          {t("settings.appearance.comfortable")}
                        </SelectItem>
                        <SelectItem value="compact">{t("settings.appearance.compact")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Row>
                  <Row
                    label={t("settings.interface.rightPanel")}
                    hint={t("settings.interface.rightPanelHint")}
                  >
                    <Switch
                      checked={prefs.docks.rightEnabled}
                      onCheckedChange={(rightEnabled) =>
                        setPrefs({ docks: { ...prefs.docks, rightEnabled } })
                      }
                      aria-label={t("settings.interface.rightPanel")}
                    />
                  </Row>
                  <Row
                    label={t("settings.interface.bottomBar")}
                    hint={t("settings.interface.bottomBarHint")}
                  >
                    <Switch
                      checked={prefs.editor.showAreaControls ?? true}
                      onCheckedChange={(showAreaControls) =>
                        setPrefs({ editor: { ...prefs.editor, showAreaControls } })
                      }
                      aria-label={t("settings.interface.bottomBar")}
                    />
                  </Row>
                  <Row
                    label={t("settings.interface.noteWidth")}
                    hint={t("settings.interface.widthHint")}
                  >
                    <Select
                      value={prefs.editor.contentWidth}
                      onValueChange={(v) =>
                        setPrefs({ editor: { ...prefs.editor, contentWidth: v as ContentWidth } })
                      }
                    >
                      <SelectTrigger className={selectTrigger}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="normal">{t("settings.editor.normal")}</SelectItem>
                        <SelectItem value="wide">{t("settings.editor.wide")}</SelectItem>
                        <SelectItem value="full">{t("settings.editor.full")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Row>
                  <Row
                    label={t("settings.interface.databaseWidth")}
                    hint={t("settings.interface.widthHint")}
                  >
                    <Select
                      value={prefs.editor.databaseContentWidth}
                      onValueChange={(v) =>
                        setPrefs({
                          editor: { ...prefs.editor, databaseContentWidth: v as ContentWidth },
                        })
                      }
                    >
                      <SelectTrigger className={selectTrigger}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="normal">{t("settings.editor.normal")}</SelectItem>
                        <SelectItem value="wide">{t("settings.editor.wide")}</SelectItem>
                        <SelectItem value="full">{t("settings.editor.full")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Row>
                  <Row label={t("settings.interface.tooltipDelay")}>
                    <SmoothSlider
                      value={
                        prefs.tooltipDelayMs < 0
                          ? TOOLTIP_OFF
                          : Math.min(TOOLTIP_DELAY_MAX, prefs.tooltipDelayMs)
                      }
                      min={0}
                      max={TOOLTIP_OFF}
                      step={TOOLTIP_DELAY_STEP}
                      bigStep={500}
                      valueClassName="w-24 text-left"
                      format={(ms) =>
                        ms >= TOOLTIP_OFF
                          ? t("settings.interface.tooltipDisabled")
                          : ms === 0
                            ? t("settings.interface.tooltipNone")
                            : t("settings.interface.tooltipSeconds", {
                                seconds: new Intl.NumberFormat(i18n.language, {
                                  maximumFractionDigits: 1,
                                }).format(ms / 1000),
                              })
                      }
                      ariaLabel={t("settings.interface.tooltipDelay")}
                      onChange={(ms) => setPrefs({ tooltipDelayMs: ms >= TOOLTIP_OFF ? -1 : ms })}
                    />
                  </Row>
                </SettingsGroup>
              </TabsContent>

              {/* ── Editor ───────────────────────────────────────────────── */}
              <TabsContent value="editor" className="space-y-6">
                <SettingsGroup title={t("settings.groups.editing")} icon={PencilLine}>
                  <Row label={t("settings.editor.defaultViewMode")}>
                    <Select
                      value={prefs.editor.defaultViewMode}
                      onValueChange={(v) =>
                        setPrefs({
                          editor: { ...prefs.editor, defaultViewMode: v as ViewModePref },
                        })
                      }
                    >
                      <SelectTrigger className={selectTrigger}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="live">{t("settings.editor.live")}</SelectItem>
                        <SelectItem value="source">{t("settings.editor.source")}</SelectItem>
                        <SelectItem value="read">{t("settings.editor.read")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Row>

                  <Row
                    label={t("settings.editor.autosave")}
                    hint={t("settings.editor.autosaveHint")}
                  >
                    <input
                      type="number"
                      min={200}
                      max={10000}
                      step={100}
                      value={prefs.editor.autosaveMs}
                      onChange={(e) => {
                        const n = Number(e.target.value)
                        if (Number.isFinite(n))
                          setPrefs({ editor: { ...prefs.editor, autosaveMs: n } })
                      }}
                      className="amby-plain-number h-8 w-24 rounded-md border border-line bg-surface-raised px-2 text-right text-ui text-fg outline-hidden focus:border-line"
                    />
                  </Row>

                  <Row
                    label={t("settings.editor.notePages")}
                    hint={t("settings.editor.notePagesHint")}
                  >
                    <Select
                      value={prefs.editor.notePages}
                      onValueChange={(v) =>
                        setPrefs({ editor: { ...prefs.editor, notePages: v as NotePagesPref } })
                      }
                    >
                      <SelectTrigger className={selectTrigger}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="flagged">
                          {t("settings.editor.notePagesFlagged")}
                        </SelectItem>
                        <SelectItem value="always">
                          {t("settings.editor.notePagesAlways")}
                        </SelectItem>
                        <SelectItem value="off">{t("settings.editor.notePagesOff")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Row>
                </SettingsGroup>
              </TabsContent>

              {/* ── Keyboard shortcuts ─────────────────────────────────── */}
              <TabsContent value="shortcuts" className="space-y-6">
                <ShortcutsTab />
              </TabsContent>

              {/* ── Synchronization ───────────────────────────────────────── */}
              <TabsContent value="sync" className="space-y-6">
                <SyncSettings vault={vault} />
              </TabsContent>

              <TabsContent value="about" className="space-y-6">
                <AboutSettings updates={<UpdateSettings />}>
                  <SettingsGroup title={t("settings.debug.groupTitle")} icon={Bug}>
                    <DebugSettings />
                  </SettingsGroup>
                </AboutSettings>
              </TabsContent>

              <TabsContent
                value="modules"
                className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"
              >
                <ModulesTab
                  activeModules={activeModules}
                  onModuleEnabledChange={onModuleEnabledChange}
                  onPresetChange={onPresetChange}
                  selectedId={selectedModuleId}
                  onSelectedChange={setSelectedModuleId}
                />
              </TabsContent>
              <TabsContent
                value="plugins"
                className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"
              >
                <PluginsTab
                  activeModules={activeModules}
                  onModuleEnabledChange={onModuleEnabledChange}
                  selectedId={selectedModuleId}
                  onSelectedChange={setSelectedModuleId}
                />
              </TabsContent>
            </>
          )}
        </div>
      </Tabs>
    </SettingsWindowFrame>
  )
}

function initialSettingsModules(): string[] {
  const raw = new URLSearchParams(window.location.search).get("activeModules")
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const known = new Set(MODULE_REGISTRY.map((module) => module.id))
    return parsed.filter(
      (id): id is string =>
        typeof id === "string" && (known.has(id) || /^[a-z0-9][a-z0-9._+-]*$/i.test(id)),
    )
  } catch {
    return []
  }
}

function initialSettingsVault(): string | null {
  return new URLSearchParams(window.location.search).get("vault")
}

function initialSettingsNavigationTarget(): SettingsNavigationTarget | null {
  const params = new URLSearchParams(window.location.search)
  const section = params.get("settingsSection")
  if (!isSettingsSectionId(section)) return null
  const moduleId = params.get("settingsModule")
  return moduleId && isSettingsModuleId(moduleId) ? { section, moduleId } : { section }
}

export function StandaloneSettingsWindow() {
  const [generation, setGeneration] = React.useState(() => {
    // Before the first render: the sections below read and write vault files as they mount.
    const initial = readInitialSettingsGeneration(window.location.search)
    acceptSettingsGeneration(initial)
    return initial
  })
  const [activeModules, setActiveModules] = React.useState(initialSettingsModules)
  const [vault, setVault] = React.useState(initialSettingsVault)
  const [navigationTarget, setNavigationTarget] = React.useState(initialSettingsNavigationTarget)

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (matchesShortcut(event, "Mod+P")) {
        event.preventDefault()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  React.useEffect(() => {
    if (!isTauri()) return
    let disposed = false
    let stopContext: (() => void) | undefined
    let stopClose: (() => void) | undefined
    void Promise.all([
      listen<SettingsContextPayload>(SETTINGS_CONTEXT_CHANGE_EVENT, (event) => {
        setActiveModules(event.payload.activeModules)
        setVault(event.payload.vault)
        acceptSettingsGeneration(event.payload.generation)
        setGeneration(useVaultStore.getState().backendGeneration)
        setNavigationTarget(event.payload.target ?? null)
      }),
      getCurrentWindow().onCloseRequested((event) => {
        event.preventDefault()
        void getCurrentWindow().hide()
      }),
    ])
      .then(([context, close]) => {
        if (disposed) {
          context()
          close()
          return
        }
        stopContext = context
        stopClose = close
        void emitTo("main", SETTINGS_READY_EVENT)
      })
      .catch((error) => console.error("Failed to initialize settings window:", error))
    return () => {
      disposed = true
      stopContext?.()
      stopClose?.()
    }
  }, [])

  // The main window switched to another vault while this window is open: show that vault.
  useSettingsVaultActivation((path) => {
    setVault(path)
    setGeneration(useVaultStore.getState().backendGeneration)
  }, isTauri())

  const handleModuleEnabledChange = React.useCallback<ChangeModuleEnabled>(
    async (id, enabled, rememberInPreset) => {
      await emitTo<ModuleChangePayload>("main", SETTINGS_MODULE_CHANGE_EVENT, {
        id,
        enabled,
        rememberInPreset,
      })
      setActiveModules((current) =>
        enabled
          ? current.includes(id)
            ? current
            : [...current, id]
          : current.filter((moduleId) => moduleId !== id),
      )
    },
    [],
  )

  const handlePresetChange = React.useCallback((id: string) => {
    void emitTo("main", SETTINGS_PRESET_CHANGE_EVENT, { id })
  }, [])

  return (
    <SettingsDialog
      // A new vault has its own presets, modules and history settings: start the sections afresh.
      key={`${vault ?? ""}:${generation ?? ""}`}
      standalone
      open
      vault={vault}
      navigationTarget={navigationTarget}
      onOpenChange={(next) => {
        if (!next && isTauri()) void getCurrentWindow().hide()
      }}
      activeModules={activeModules}
      onModuleEnabledChange={handleModuleEnabledChange}
      onPresetChange={handlePresetChange}
    />
  )
}

function SettingsWindowHeader({
  native,
  standalone,
  maximized,
  onMinimize,
  onToggleMaximize,
  onClose,
}: {
  native: boolean
  standalone: boolean
  maximized: boolean
  onMinimize: () => void
  onToggleMaximize: () => void
  onClose: () => void
}) {
  const { t } = useTranslation()

  return (
    <header
      data-tauri-drag-region={native ? "" : undefined}
      data-glass-frame=""
      className="group relative flex h-11 shrink-0 select-none items-center bg-surface"
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest("button, input, [role='button']")) return
        onToggleMaximize()
      }}
    >
      {isMac ? (
        native ? (
          <div className="w-20 shrink-0" />
        ) : (
          <div className="absolute left-4 top-1/2 z-10 flex -translate-y-1/2 items-center gap-2">
            <IconButton
              variant={null}
              size="icon-xs"
              label={t("settings.window.close")}
              onClick={onClose}
              onDoubleClick={(event) => event.stopPropagation()}
              className="settings-traffic-light settings-traffic-light--close size-3 rounded-full"
            >
              <X className="settings-traffic-light-icon size-2 opacity-0 group-hover:opacity-100" />
            </IconButton>
            <IconButton
              variant={null}
              size="icon-xs"
              label={t("settings.window.minimize")}
              onClick={onMinimize}
              onDoubleClick={(event) => event.stopPropagation()}
              className="settings-traffic-light settings-traffic-light--minimize size-3 rounded-full"
            >
              <Minus className="settings-traffic-light-icon size-2 opacity-0 group-hover:opacity-100" />
            </IconButton>
            <IconButton
              variant={null}
              size="icon-xs"
              label={maximized ? t("settings.window.restore") : t("settings.window.maximize")}
              onClick={onToggleMaximize}
              onDoubleClick={(event) => event.stopPropagation()}
              className="settings-traffic-light settings-traffic-light--maximize size-3 rounded-full"
            >
              <span className="settings-traffic-light-glyph size-1.5 rounded-[1px] border opacity-0 group-hover:opacity-100" />
            </IconButton>
          </div>
        )
      ) : (
        <div className="absolute right-0 top-0 z-10 flex h-11 items-center">
          <IconButton
            size="icon-lg"
            label={t("settings.window.minimize")}
            onClick={onMinimize}
            onDoubleClick={(event) => event.stopPropagation()}
            className="h-11 w-12 rounded-none"
          >
            <Minus className="size-3.5" />
          </IconButton>
          <IconButton
            size="icon-lg"
            label={maximized ? t("settings.window.restore") : t("settings.window.maximize")}
            onClick={onToggleMaximize}
            onDoubleClick={(event) => event.stopPropagation()}
            className="h-11 w-12 rounded-none"
          >
            {maximized ? (
              <span className="relative size-3">
                <span className="absolute left-0 top-1 size-2 border border-current" />
                <span className="absolute right-0 top-0 size-2 border border-current bg-surface" />
              </span>
            ) : (
              <span className="size-2.5 border border-current" />
            )}
          </IconButton>
          <IconButton
            size="icon-lg"
            label={t("settings.window.close")}
            onClick={onClose}
            onDoubleClick={(event) => event.stopPropagation()}
            className="h-11 w-12 rounded-none hover:bg-danger hover:text-fg-on-danger active:bg-danger/90"
          >
            <X className="size-4" />
          </IconButton>
        </div>
      )}

      {native || standalone ? (
        <h1
          data-tauri-drag-region=""
          className="pointer-events-none absolute left-1/2 -translate-x-1/2 text-ui font-medium text-fg"
        >
          {t("settings.window.title")}
        </h1>
      ) : (
        <DialogTitle className="pointer-events-none absolute left-1/2 -translate-x-1/2 text-ui font-medium text-fg">
          {t("settings.window.title")}
        </DialogTitle>
      )}
    </header>
  )
}
