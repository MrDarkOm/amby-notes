import * as pluginPort from "@/lib/storage/plugin-port"
import { validatePluginTokens } from "@/themes/plugin-tokens"
import { removePluginPortal } from "./plugin-portals"
import {
  scopePluginDocumentEditor,
  scopePluginEditor,
  scopePluginRender,
  scopePluginTab,
} from "./plugin-contributions"
import { createPluginAiApi, type PluginAiService } from "./plugin-ai"
import { createPluginEditorApi } from "./editor-targets"
import { PluginCommandRegistry } from "./plugin-commands"
import { PluginEventRegistry } from "./plugin-events"
import { PluginMenuRegistry } from "./plugin-menus"
import {
  openPluginPanel,
  openPluginTab,
  registerPluginPanel,
  registerPluginTab,
  type PluginSurfaceGate,
  type PluginWorkspaceService,
} from "./plugin-surfaces"
import { createPluginNetworkApi } from "./plugin-network"
import {
  createPluginPackageApi,
  importModuleText,
  PluginPackageParts,
  type PluginPartReader,
} from "./plugin-package"
import { createPluginNotesApis, type PluginNotesService } from "./plugin-notes"
import { createPluginSecretsApi } from "./plugin-secrets"
import {
  createPluginSettingsApi,
  type PluginSettingsService,
  type PluginSettingsApi,
} from "./plugin-settings"
import { startSystemDictation, systemDictationAvailable } from "@/lib/ai"
import type { ModuleManifest, PluginTokenDeclaration } from "../types"
import { create } from "zustand"
import packageJson from "../../../../package.json"
import { findModule } from "@/lib/modules/catalog"
import { useAppNoticesStore } from "@/lib/notices/use-app-notices-store"
import { isTauri, type DevelopmentPlugin } from "@/lib/storage"
import type { Result } from "@/lib/storage/ipc-result"
import {
  type PluginPackageError,
  type VerifiedCommunityModuleBundle,
  type VerifiedOfficialModuleBundle,
} from "@/lib/storage/plugin-port"
import i18n from "@/lib/i18n"
import { isMobileShell } from "@/lib/platform"
import { errorType, logger } from "@/lib/logger"
import { OFFICIAL_TRUST_ANCHOR, type OfficialTrustAnchor } from "../package-manager/validator"
import {
  canExecuteInstalledModules,
  evaluateCommunityPluginExecution,
  evaluateTrustedOfficialPackageExecution,
  isTrustedOfficialRendererModule,
} from "./execution-policy"
import { isBuiltinModuleId, isReservedCommunityPluginId, toCanonicalModuleId } from "../types"
import { getVaultFileRevision, readVaultFile, writeVaultFile } from "./capability-broker"
import {
  CommandContributionRegistry,
  DocumentEditorRegistry,
  EditorExtensionRegistry,
  FileHandlerRegistry,
  PanelContributionRegistry,
  TabKindRegistry,
  TaskContributionRegistry,
  TreeDecorationRegistry,
  WorkspaceEventRegistry,
} from "./registries"
import { QuarantineManager, SafeModeState, quarantineManager, safeModeState } from "./safe-mode"
import type { ExtensionApi, ModuleDefinition, ModuleHostContext } from "./sdk"

export type OfficialBundleReader = (
  moduleId: string,
) => Promise<Result<VerifiedOfficialModuleBundle, string>>

export type CommunityBundleReader = (
  moduleId: string,
) => Promise<Result<VerifiedCommunityModuleBundle, PluginPackageError>>

export type BlobModuleImporter = (blobUrl: string) => Promise<Record<string, unknown>>

export interface ModuleHostOptions {
  files?: FileHandlerRegistry
  panels?: PanelContributionRegistry
  commands?: CommandContributionRegistry
  tasks?: TaskContributionRegistry
  treeDecorations?: TreeDecorationRegistry
  tabKinds?: TabKindRegistry
  editorExtensions?: EditorExtensionRegistry
  workspaceEvents?: WorkspaceEventRegistry
  quarantine?: QuarantineManager
  safeMode?: SafeModeState
  appVersion?: string
  trustAnchor?: OfficialTrustAnchor
  readOfficialBundle?: OfficialBundleReader
  readCommunityBundle?: CommunityBundleReader
  readModulePart?: PluginPartReader
  isThirdPartyPluginsEnabled?: () => boolean
  importBlobModule?: BlobModuleImporter
}

function isCommunityPluginId(canonicalId: string): boolean {
  return (
    !isBuiltinModuleId(canonicalId) &&
    !isTrustedOfficialRendererModule(canonicalId) &&
    !isReservedCommunityPluginId(canonicalId)
  )
}

function pluginNoticeId(canonicalId: string): string {
  return `plugin-failed:${canonicalId}`
}

function pluginDisplayName(canonicalId: string): string {
  const mod = findModule(canonicalId)
  if (mod) return i18n.t(mod.labelKey)
  return canonicalId
}

/** Android keeps no plugin keys yet. */
function hasPluginSecrets(): boolean {
  return isTauri() && !isMobileShell()
}

function postPluginFailureNotice(canonicalId: string, developmentName?: string): void {
  useAppNoticesStore.getState().post({
    id: pluginNoticeId(canonicalId),
    level: "warning",
    titleKey: "notices.app.pluginFailed.title",
    lineKey: developmentName
      ? "notices.app.pluginDevelopmentFailedLine"
      : "notices.app.pluginFailed.line",
    params: { name: developmentName ?? pluginDisplayName(canonicalId) },
  })
}

function dismissPluginFailureNotice(canonicalId: string): void {
  useAppNoticesStore.getState().dismiss(pluginNoticeId(canonicalId))
}

function injectModuleStyle(canonicalId: string, css: string): void {
  if (typeof document === "undefined") return
  removeModuleStyle(canonicalId)
  const el = document.createElement("style")
  el.setAttribute("data-amby-module-style", canonicalId)
  el.textContent = css
  document.head.appendChild(el)
}

function removeModuleStyle(canonicalId: string): void {
  if (typeof document === "undefined") return
  document.head
    .querySelectorAll(`style[data-amby-module-style="${canonicalId}"]`)
    .forEach((node) => node.remove())
}

function extractModuleDefinition(
  imported: Record<string, unknown>,
  canonicalId: string,
): ModuleDefinition | null {
  const candidate = (imported.CREATIVE_MODULE_DEFINITION ??
    imported.definition ??
    imported.default ??
    imported) as ModuleDefinition | undefined
  if (
    !candidate ||
    typeof candidate !== "object" ||
    !("manifest" in candidate) ||
    typeof candidate.activate !== "function"
  ) {
    return null
  }
  if (toCanonicalModuleId(candidate.manifest.id) !== canonicalId) {
    return null
  }
  return candidate
}

function getDeclaredDependencies(def: ModuleDefinition): string[] {
  const deps = def.manifest.dependencies
  if (!deps) return []
  if (Array.isArray(deps)) return (deps as string[]).map(toCanonicalModuleId)
  if (typeof deps === "object") return Object.keys(deps).map(toCanonicalModuleId)
  return []
}

function sortModulesByDependency(
  moduleIds: Iterable<string>,
  definitions: Map<string, ModuleDefinition>,
  reverse = false,
): string[] {
  const list = Array.from(moduleIds)
  const visited = new Set<string>()
  const result: string[] = []

  const visit = (id: string, stack: Set<string>) => {
    if (visited.has(id)) return
    if (stack.has(id)) {
      return
    }
    stack.add(id)
    const def = definitions.get(id)
    if (def) {
      const deps = getDeclaredDependencies(def)
      for (const depId of deps) {
        if (definitions.has(depId)) {
          visit(depId, stack)
        }
      }
    }
    stack.delete(id)
    visited.add(id)
    result.push(id)
  }

  for (const id of list) {
    visit(id, new Set())
  }

  return reverse ? result.reverse() : result
}

interface ModuleHostFailedState {
  failed: Record<string, true>
  definitionsVersion: number
}

const useModuleHostFailedStore = create<ModuleHostFailedState>(() => ({
  failed: {},
  definitionsVersion: 0,
}))

/** Reactive subscription to whether a plugin module failed to load or activate in the singleton host. */
export function useIsModuleFailed(moduleId: string): boolean {
  const canonicalId = toCanonicalModuleId(moduleId)
  return useModuleHostFailedStore((state) => Boolean(state.failed[canonicalId]))
}

/** Reactive subscription to a registered module's optional settings component. */
export function useModuleSettingsComponent(
  moduleId: string | null,
): ModuleDefinition["settings"] | null {
  useModuleHostFailedStore((state) => state.definitionsVersion)
  if (!moduleId) return null
  return moduleHost.getModuleDefinition(moduleId)?.settings ?? null
}

/** The fields a module declares for Amby to draw. */
export function useModuleSettingFields(
  moduleId: string | null,
): ModuleDefinition["settingFields"] | null {
  useModuleHostFailedStore((state) => state.definitionsVersion)
  if (!moduleId) return null
  return moduleHost.getModuleDefinition(moduleId)?.settingFields ?? null
}

export class ModuleHost {
  public readonly files: FileHandlerRegistry
  public readonly panels: PanelContributionRegistry
  public readonly commands: CommandContributionRegistry
  public readonly tasks: TaskContributionRegistry
  public readonly treeDecorations: TreeDecorationRegistry
  public readonly tabKinds: TabKindRegistry
  public readonly editorExtensions: EditorExtensionRegistry
  public readonly documentEditors = new DocumentEditorRegistry()
  public readonly pluginCommands = new PluginCommandRegistry()
  public readonly pluginMenus = new PluginMenuRegistry()
  public readonly pluginEvents = new PluginEventRegistry()
  public readonly workspaceEvents: WorkspaceEventRegistry
  public readonly quarantine: QuarantineManager
  public readonly safeMode: SafeModeState

  private definitions = new Map<string, ModuleDefinition>()
  private loadedCommunityIds = new Set<string>()
  private moduleStyles = new Map<string, string>()
  private declaredTokens = new Map<string, Record<string, PluginTokenDeclaration>>()
  private activePluginTokens = new Map<string, Record<string, PluginTokenDeclaration>>()
  private pluginTokenStyles = new Map<string, HTMLStyleElement>()
  private pluginTokenListeners = new Set<() => void>()
  private activeModules = new Set<string>()
  private failedModules = new Set<string>()
  private activeContexts = new Map<string, ModuleHostContext>()
  private registeredI18nLangs = new Map<string, Set<string>>()
  private aiService: PluginAiService | null = null
  private settingsService: PluginSettingsService | null = null
  private workspaceService: PluginWorkspaceService | null = null
  private notesService: PluginNotesService | null = null
  private moduleLifetimes = new Map<string, AbortController>()
  private developmentPlugins = new Map<string, DevelopmentPlugin>()
  private packageParts = new Map<string, PluginPackageParts>()
  private readDevelopmentBundle: CommunityBundleReader | null = null
  private attemptedDevelopmentIds = new Set<string>()
  private workspaceEnabled: string[] | null = null
  private currentVault: string | null = null
  private syncQueue: Promise<void> = Promise.resolve()
  private readonly appVersion: string
  private readonly trustAnchor: OfficialTrustAnchor
  private readonly readOfficialBundle: OfficialBundleReader | null
  private readonly readCommunityBundle: CommunityBundleReader | null
  private readonly thirdPartySwitchReader: (() => boolean) | null
  private thirdPartyPluginsEnabled = false
  private readonly importBlobModule: BlobModuleImporter
  private readonly readModulePart: PluginPartReader

  constructor(options?: ModuleHostOptions) {
    this.files = options?.files ?? new FileHandlerRegistry()
    this.panels = options?.panels ?? new PanelContributionRegistry()
    this.commands = options?.commands ?? new CommandContributionRegistry()
    this.tasks = options?.tasks ?? new TaskContributionRegistry()
    this.treeDecorations = options?.treeDecorations ?? new TreeDecorationRegistry()
    this.tabKinds = options?.tabKinds ?? new TabKindRegistry()
    this.editorExtensions = options?.editorExtensions ?? new EditorExtensionRegistry()
    this.workspaceEvents = options?.workspaceEvents ?? new WorkspaceEventRegistry()
    this.quarantine = options?.quarantine ?? quarantineManager
    this.safeMode = options?.safeMode ?? safeModeState
    this.appVersion = options?.appVersion ?? packageJson.version
    this.trustAnchor = options?.trustAnchor ?? OFFICIAL_TRUST_ANCHOR
    this.readOfficialBundle = options?.readOfficialBundle ?? null
    this.readCommunityBundle = options?.readCommunityBundle ?? null
    this.thirdPartySwitchReader = options?.isThirdPartyPluginsEnabled ?? null
    this.readModulePart = options?.readModulePart ?? pluginPort.readModulePart
    this.importBlobModule =
      options?.importBlobModule ?? ((blobUrl) => import(/* @vite-ignore */ blobUrl))
  }

  /** Mirrors the "Safe mode" preference; the next workspace sync stops or restarts plugins. */
  setSafeMode(enabled: boolean): void {
    if (this.safeMode.isEnabled() !== enabled) this.safeMode.setEnabled(enabled)
  }

  /** The workspace supplies AI access; `src/lib` does not read the AI connections itself. */
  setAiService(service: PluginAiService | null): void {
    this.aiService = service
  }

  /** What the Settings screen reads and saves a plugin's declared fields through. */
  getScreenSettingsApi(moduleId: string, hasVault: boolean): PluginSettingsApi {
    return createPluginSettingsApi({
      moduleId: toCanonicalModuleId(moduleId),
      hasVault,
      getService: () => this.settingsService,
      lifetime: new AbortController().signal,
    })
  }

  /** The workspace owns the files plugin settings live in. */
  setSettingsService(service: PluginSettingsService | null): void {
    this.settingsService = service
  }

  /** The workspace opens the tabs and panels plugins ask for. */
  setWorkspaceService(service: PluginWorkspaceService | null): void {
    this.workspaceService = service
  }

  /** Reads and changes notes for plugins; set by the workspace. */
  setNotesService(service: PluginNotesService | null): void {
    this.notesService = service
  }

  /** Updates the in-memory mirror of the global "Third-party plugins" switch (default off). */
  setThirdPartyPluginsEnabled(enabled: boolean): void {
    this.thirdPartyPluginsEnabled = enabled === true
  }

  private isThirdPartyPluginsEnabled(): boolean {
    return this.thirdPartySwitchReader
      ? this.thirdPartySwitchReader()
      : this.thirdPartyPluginsEnabled
  }

  private isCommunityModule(canonicalId: string): boolean {
    if (this.loadedCommunityIds.has(canonicalId)) return true
    const def = this.definitions.get(canonicalId)
    if (def) {
      return def.manifest.kind === "community"
    }
    return isCommunityPluginId(canonicalId)
  }

  private isPluginModule(canonicalId: string): boolean {
    return (
      Boolean(findModule(canonicalId)?.plugin) ||
      isTrustedOfficialRendererModule(canonicalId) ||
      this.isCommunityModule(canonicalId)
    )
  }

  isModuleFailed(moduleId: string): boolean {
    return this.failedModules.has(toCanonicalModuleId(moduleId))
  }

  private markPluginFailed(
    canonicalId: string,
    failureCode: string,
    error?: unknown,
    isCommunity = false,
  ): void {
    this.failedModules.add(canonicalId)
    if (this === moduleHost) {
      useModuleHostFailedStore.setState((state) => ({
        failed: { ...state.failed, [canonicalId]: true },
      }))
    }
    logger.warn(
      isCommunity
        ? "module_host.community_plugin_load_failed"
        : "module_host.official_plugin_load_failed",
      {
        moduleId: canonicalId,
        failureCode,
        ...(error !== undefined ? { errorType: errorType(error) } : {}),
      },
    )
    postPluginFailureNotice(canonicalId, this.developmentPlugins.get(canonicalId)?.name)
  }

  private clearPluginFailure(canonicalId: string): void {
    this.failedModules.delete(canonicalId)
    if (this === moduleHost) {
      useModuleHostFailedStore.setState((state) => {
        if (!state.failed[canonicalId]) return state
        const next = { ...state.failed }
        delete next[canonicalId]
        return { failed: next }
      })
    }
    dismissPluginFailureNotice(canonicalId)
  }

  registerModule(
    def: ModuleDefinition,
    styleSource?: string | null,
    tokenSource = def.manifest.tokens,
  ): void {
    const canonicalId = toCanonicalModuleId(def.manifest.id)
    this.definitions.set(canonicalId, def)
    const tokens = validatePluginTokens(canonicalId, tokenSource)
    if (tokens && Object.keys(tokens).length) this.declaredTokens.set(canonicalId, tokens)
    else this.declaredTokens.delete(canonicalId)
    if (styleSource !== undefined) {
      if (styleSource && styleSource.trim().length > 0) {
        this.moduleStyles.set(canonicalId, styleSource)
      } else {
        this.moduleStyles.delete(canonicalId)
      }
    }
    if (this === moduleHost) {
      useModuleHostFailedStore.setState((state) => ({
        definitionsVersion: state.definitionsVersion + 1,
      }))
    }
  }

  subscribePluginTokens(listener: () => void): () => void {
    this.pluginTokenListeners.add(listener)
    return () => this.pluginTokenListeners.delete(listener)
  }

  getActivePluginTokens(): ReadonlyMap<string, Record<string, PluginTokenDeclaration>> {
    return this.activePluginTokens
  }

  private injectPluginTokens(id: string): void {
    const tokens = this.declaredTokens.get(id)
    if (!tokens) return
    if (typeof document !== "undefined") {
      const style = document.createElement("style")
      style.dataset.ambyModuleTokens = id
      const declarations = (mode: "light" | "dark") =>
        Object.entries(tokens)
          .map(([name, spec]) => `${name}:${spec[mode]}`)
          .join(";")
      style.textContent = `@layer theme {:root{${declarations("light")}}.dark{${declarations("dark")}}}`
      this.pluginTokenStyles.get(id)?.remove()
      this.pluginTokenStyles.set(id, style)
      document.head.append(style)
    }
    this.activePluginTokens.set(id, tokens)
    for (const listener of this.pluginTokenListeners) listener()
  }

  private removePluginPresentation(id: string): void {
    this.pluginTokenStyles.get(id)?.remove()
    this.pluginTokenStyles.delete(id)
    removePluginPortal(id)
    if (this.activePluginTokens.delete(id)) {
      for (const listener of this.pluginTokenListeners) listener()
    }
  }

  getModuleDefinition(moduleId: string): ModuleDefinition | undefined {
    return this.definitions.get(toCanonicalModuleId(moduleId))
  }

  isModuleActive(moduleId: string): boolean {
    return this.activeModules.has(toCanonicalModuleId(moduleId))
  }

  getActiveModuleIds(): string[] {
    return Array.from(this.activeModules)
  }

  getCurrentVault(): string | null {
    return this.currentVault
  }

  getModuleContext(moduleId: string): ModuleHostContext | undefined {
    return this.activeContexts.get(toCanonicalModuleId(moduleId))
  }

  createExtensionApi(def: ModuleDefinition, context: ModuleHostContext): ExtensionApi {
    const canonicalId = toCanonicalModuleId(def.manifest.id)
    const plugin = !isBuiltinModuleId(canonicalId)
    this.moduleLifetimes.get(canonicalId)?.abort()
    const lifetime = new AbortController()
    this.moduleLifetimes.set(canonicalId, lifetime)
    const surfaces: PluginSurfaceGate = {
      moduleId: canonicalId,
      panels: this.panels,
      tabKinds: this.tabKinds,
      getWorkspace: () => (context.vault === null ? null : this.workspaceService),
      lifetime: lifetime.signal,
    }

    return {
      context,
      // Plugins run with the access of the app; the warning before the install says so.
      hasPermission: () => true,
      requirePermission: () => {},
      supports: (capability) => {
        if (capability === "dictation") return systemDictationAvailable()
        if (capability === "network" || capability === "attachments") return isTauri()
        if (capability === "package") return this.packageParts.has(canonicalId)
        if (capability === "secrets") return hasPluginSecrets()
        return [
          "commands",
          "editor",
          "settings",
          "ai",
          "panels",
          "tabs",
          "menus",
          "events",
          "notes",
        ].includes(capability)
      },
      readFile: (relPath) => readVaultFile(context, relPath),
      getFileRevision: (relPath) => getVaultFileRevision(context, relPath),
      writeFile: (relPath, contents, options) =>
        writeVaultFile(context, relPath, contents, options),
      i18n: {
        addResources: (lang, bundle) => {
          i18n.addResourceBundle(lang, canonicalId, bundle, true, true)
          let langs = this.registeredI18nLangs.get(canonicalId)
          if (!langs) {
            langs = new Set()
            this.registeredI18nLangs.set(canonicalId, langs)
          }
          langs.add(lang)
        },
      },
      files: {
        register: (handler) =>
          this.files.register(
            plugin
              ? {
                  ...handler,
                  moduleId: canonicalId,
                  renderFallback:
                    handler.renderFallback &&
                    scopePluginRender(canonicalId, handler.renderFallback.bind(handler)),
                }
              : handler,
          ),
      },
      panels: {
        register: (panel) =>
          this.panels.register(
            plugin
              ? { ...panel, render: scopePluginRender(canonicalId, panel.render.bind(panel)) }
              : panel,
            canonicalId,
          ),
        registerPanel: (panel) =>
          registerPluginPanel(
            this.panels,
            canonicalId,
            panel,
            scopePluginRender(canonicalId, (props) => panel.render(props)),
          ),
        open: (id) => openPluginPanel(surfaces, id),
        registerFilesView: (view) =>
          this.panels.registerFilesView(
            plugin
              ? { ...view, render: scopePluginRender(canonicalId, view.render.bind(view)) }
              : view,
            canonicalId,
          ),
        registerCreateSection: (section) => this.panels.registerCreateSection(section, canonicalId),
        registerEmptyTabSection: (section) =>
          this.panels.registerEmptyTabSection(section, canonicalId),
      },
      commands: {
        register: (action) => this.commands.register(action, canonicalId),
        registerCommand: (command) => this.pluginCommands.register(command, canonicalId),
      },
      tasks: {
        register: (task) => this.tasks.register(task),
      },
      treeDecorations: {
        register: (provider) => this.treeDecorations.register(provider, canonicalId),
      },
      tabKinds: {
        register: (contribution) =>
          this.tabKinds.register(
            plugin ? scopePluginTab(canonicalId, contribution) : contribution,
            canonicalId,
          ),
      },
      tabs: {
        register: (tab) =>
          registerPluginTab(
            this.tabKinds,
            canonicalId,
            tab,
            scopePluginRender(canonicalId, (key, host) => tab.render(key, host)),
          ),
        open: (id, options) => openPluginTab(surfaces, id, options),
      },
      menus: {
        register: (item) => this.pluginMenus.register(item, canonicalId, lifetime.signal),
      },
      events: {
        on: (name, listener) => this.pluginEvents.on(name, listener, canonicalId),
      },
      editorExtensions: {
        register: (contribution) =>
          this.editorExtensions.register(
            plugin ? scopePluginEditor(canonicalId, contribution) : contribution,
            canonicalId,
          ),
      },
      documentEditors: {
        register: (contribution) =>
          this.documentEditors.register(
            plugin ? scopePluginDocumentEditor(canonicalId, contribution) : contribution,
            canonicalId,
          ),
      },
      editor: createPluginEditorApi(lifetime.signal),
      settings: createPluginSettingsApi({
        moduleId: canonicalId,
        hasVault: context.vault !== null,
        getService: () => this.settingsService,
        lifetime: lifetime.signal,
      }),
      ...createPluginNotesApis({
        moduleId: canonicalId,
        // The browser build keeps its notes without opening a vault.
        hasVault: context.vault !== null || !isTauri(),
        getService: () => this.notesService,
        lifetime: lifetime.signal,
      }),
      network: createPluginNetworkApi({
        transport: isTauri()
          ? { request: pluginPort.pluginHttpRequest, cancel: pluginPort.cancelPluginHttpRequest }
          : null,
        lifetime: lifetime.signal,
      }),
      package: createPluginPackageApi({
        getParts: () => this.packageParts.get(canonicalId) ?? null,
        lifetime: lifetime.signal,
      }),
      secrets: createPluginSecretsApi({
        moduleId: canonicalId,
        store: hasPluginSecrets()
          ? {
              get: pluginPort.getPluginSecret,
              set: pluginPort.setPluginSecret,
              remove: pluginPort.removePluginSecret,
            }
          : null,
        lifetime: lifetime.signal,
      }),
      ai: createPluginAiApi({
        isEnabled: () => this.activeModules.has("amby.ai"),
        getService: () => this.aiService,
        lifetime: lifetime.signal,
      }),
      dictation: {
        isAvailable: systemDictationAvailable,
        start: async () => {
          try {
            return (await startSystemDictation()) ? "started" : "unsupported"
          } catch (error) {
            logger.warn("module_host.dictation_failed", {
              moduleId: canonicalId,
              errorType: errorType(error),
            })
            return "failed"
          }
        },
      },
      workspaceEvents: {
        onPathsMoved: (listener) => this.workspaceEvents.onPathsMoved(listener, canonicalId),
      },
    }
  }

  loadInstalledModule(moduleId: string): Promise<ModuleDefinition | null> {
    return this.enqueueSync(() => this.loadModuleDefinition(moduleId))
  }

  private async loadModuleDefinition(moduleId: string): Promise<ModuleDefinition | null> {
    const canonicalId = toCanonicalModuleId(moduleId)
    if (this.safeMode.isEnabled() && this.isPluginModule(canonicalId)) {
      logger.info("module_host.safe_mode_plugin_skipped", { moduleId: canonicalId })
      return null
    }

    const community = this.isCommunityModule(canonicalId)
    if (community && !this.isThirdPartyPluginsEnabled()) {
      logger.info("module_host.community_plugin_disabled", { moduleId: canonicalId })
      return null
    }

    const existing = this.definitions.get(canonicalId)
    if (existing) {
      return existing
    }

    if (this.developmentPlugins.has(canonicalId)) {
      if (!this.readDevelopmentBundle || this.attemptedDevelopmentIds.has(canonicalId)) return null
      this.attemptedDevelopmentIds.add(canonicalId)
      return this.loadCommunityModule(canonicalId, this.readDevelopmentBundle)
    }
    if (this.quarantine.isQuarantined(canonicalId)) {
      return null
    }

    const official = isTrustedOfficialRendererModule(canonicalId)
    if (!this.readOfficialBundle && (official || community)) {
      const { loadDevPluginSource } = await import("./dev-plugin-sources")
      const source = await loadDevPluginSource(
        canonicalId,
        community ? () => this.isThirdPartyPluginsEnabled() : undefined,
      )
      if (community && !this.isThirdPartyPluginsEnabled()) return null
      if (source) {
        this.clearPluginFailure(canonicalId)
        if (community) this.loadedCommunityIds.add(canonicalId)
        this.registerModule(source.definition, source.styleSource, source.tokens ?? {})
        return source.definition
      }
    }

    // Installed official packages require allow-list membership and Rust + TypeScript verification.
    if (official) {
      return this.loadTrustedOfficialModule(canonicalId)
    }

    if (community) {
      return this.loadCommunityModule(canonicalId)
    }

    if (!canExecuteInstalledModules()) {
      logger.warn("module_host.installed_module_execution_disabled", { moduleId: canonicalId })
      return null
    }

    return null
  }

  private async importPluginEntryFromBlob(
    canonicalId: string,
    entrySource: string,
    styleSource: string | null,
    isCommunity: boolean,
    pkg: Pick<ModuleManifest, "version" | "tokens"> & { checksums: Record<string, string> },
  ): Promise<ModuleDefinition | null> {
    try {
      const { installSharedModulesRegistry } = await import("./shared-modules")
      installSharedModulesRegistry()
    } catch (error) {
      this.markPluginFailed(canonicalId, "shared_registry_failed", error, isCommunity)
      return null
    }

    try {
      const imported = await importModuleText(entrySource, this.importBlobModule)
      const def = extractModuleDefinition(imported, canonicalId)
      if (!def) {
        this.markPluginFailed(canonicalId, "invalid_module_export", undefined, isCommunity)
        return null
      }
      if (!this.developmentPlugins.has(canonicalId)) this.clearPluginFailure(canonicalId)
      if (isCommunity) {
        this.loadedCommunityIds.add(canonicalId)
      }
      // A folder in developer mode is not an installed package: Amby reads its two known files only.
      if (!this.developmentPlugins.has(canonicalId)) {
        this.packageParts.set(
          canonicalId,
          new PluginPackageParts(canonicalId, pkg, this.readModulePart, this.importBlobModule),
        )
      }
      this.registerModule(def, styleSource, pkg.tokens ?? {})
      return def
    } catch (error) {
      if (!this.developmentPlugins.has(canonicalId)) {
        this.quarantine.recordFailure(canonicalId, error)
      }
      this.markPluginFailed(canonicalId, "blob_import_failed", error, isCommunity)
      return null
    }
  }

  private async loadTrustedOfficialModule(canonicalId: string): Promise<ModuleDefinition | null> {
    const reader =
      this.readOfficialBundle ??
      (isTauri() ? (id: string) => pluginPort.readVerifiedOfficialModule(id) : null)
    if (!reader) {
      return null
    }

    let bundle: VerifiedOfficialModuleBundle
    try {
      const res = await reader(canonicalId)
      if (res.status !== "ok") {
        this.markPluginFailed(canonicalId, "rust_verification_failed")
        return null
      }
      bundle = res.data
    } catch (error) {
      this.markPluginFailed(canonicalId, "rust_read_error", error)
      return null
    }

    const normalizedManifest = {
      ...bundle.manifest,
      apiVersion: bundle.manifest.apiVersion ?? undefined,
      maxAppVersion: bundle.manifest.maxAppVersion ?? undefined,
      style: bundle.manifest.style ?? undefined,
      dependencies: bundle.manifest.dependencies ?? undefined,
    }
    const files: Record<string, string> = {
      [bundle.manifest.entry]: bundle.entrySource,
    }
    if (bundle.manifest.style && bundle.styleSource !== null) {
      files[bundle.manifest.style] = bundle.styleSource
    }

    const decision = await evaluateTrustedOfficialPackageExecution(
      {
        moduleId: canonicalId,
        manifest: normalizedManifest,
        files,
        currentAppVersion: this.appVersion,
      },
      this.trustAnchor,
    )
    if (!decision.allowed) {
      this.markPluginFailed(canonicalId, decision.reason)
      return null
    }

    return this.importPluginEntryFromBlob(
      canonicalId,
      bundle.entrySource,
      bundle.styleSource,
      false,
      normalizedManifest,
    )
  }

  private async loadCommunityModule(
    canonicalId: string,
    reader = this.readCommunityBundle ??
      (isTauri() ? (id: string) => pluginPort.readCommunityModule(id) : null),
  ): Promise<ModuleDefinition | null> {
    if (!reader) {
      return null
    }

    let bundle: VerifiedCommunityModuleBundle
    try {
      const res = await reader(canonicalId)
      if (res.status !== "ok") {
        if (
          res.error.code === "THIRD_PARTY_DISABLED" ||
          res.error.code === "DEVELOPER_MODE_DISABLED"
        ) {
          logger.info("module_host.community_plugin_disabled", { moduleId: canonicalId })
          return null
        }
        this.markPluginFailed(canonicalId, res.error.code, undefined, true)
        return null
      }
      bundle = res.data
    } catch (error) {
      this.markPluginFailed(canonicalId, "rust_read_error", error, true)
      return null
    }

    const normalizedManifest = {
      ...bundle.manifest,
      apiVersion: bundle.manifest.apiVersion ?? undefined,
      maxAppVersion: bundle.manifest.maxAppVersion ?? undefined,
      style: bundle.manifest.style ?? undefined,
      dependencies: bundle.manifest.dependencies ?? undefined,
    }
    const files: Record<string, string> = {
      [bundle.manifest.entry]: bundle.entrySource,
    }
    if (bundle.manifest.style && bundle.styleSource !== null) {
      files[bundle.manifest.style] = bundle.styleSource
    }

    const decision = await evaluateCommunityPluginExecution({
      moduleId: canonicalId,
      trust: bundle.trust,
      thirdPartyPluginsEnabled: this.isThirdPartyPluginsEnabled(),
      manifest: normalizedManifest,
      files,
      currentAppVersion: this.appVersion,
    })
    if (!decision.allowed) {
      if (decision.reason === "third_party_disabled") {
        logger.info("module_host.community_plugin_disabled", { moduleId: canonicalId })
        return null
      }
      this.markPluginFailed(canonicalId, decision.reason, undefined, true)
      return null
    }

    return this.importPluginEntryFromBlob(
      canonicalId,
      bundle.entrySource,
      bundle.styleSource,
      true,
      normalizedManifest,
    )
  }

  async activateModule(moduleId: string, vault: string | null): Promise<boolean> {
    const canonicalId = toCanonicalModuleId(moduleId)
    if (this.safeMode.isEnabled() && this.isPluginModule(canonicalId)) {
      logger.info("module_host.safe_mode_plugin_skipped", { moduleId: canonicalId })
      return false
    }

    if (this.isCommunityModule(canonicalId) && !this.isThirdPartyPluginsEnabled()) {
      logger.info("module_host.community_plugin_disabled", { moduleId: canonicalId })
      return false
    }

    if (this.activeModules.has(canonicalId)) {
      return true
    }

    if (!this.developmentPlugins.has(canonicalId) && this.quarantine.isQuarantined(canonicalId)) {
      console.warn(`Module "${canonicalId}" is quarantined and cannot be activated.`)
      return false
    }

    let def = this.definitions.get(canonicalId)
    if (!def) {
      def = (await this.loadModuleDefinition(canonicalId)) ?? undefined
    }

    if (!def) {
      // Not registered with ModuleHost (might be a legacy module definition or not installed)
      return false
    }

    // Check declared dependencies: all must be currently active
    const declaredDeps = getDeclaredDependencies(def)
    for (const depId of declaredDeps) {
      if (!this.activeModules.has(depId)) {
        logger.warn("module_host.missing_dependency", {
          moduleId: canonicalId,
          dependencyId: depId,
        })
        if (this.developmentPlugins.has(canonicalId)) {
          this.markPluginFailed(canonicalId, "missing_dependency", undefined, true)
        }
        return false
      }
    }

    const context: ModuleHostContext = {
      moduleId: canonicalId,
      vault,
      isSafeMode: this.safeMode.isEnabled(),
    }

    const api = this.createExtensionApi(def, context)

    try {
      await def.activate(api)
      if (this.isCommunityModule(canonicalId) && !this.isThirdPartyPluginsEnabled()) {
        await this.unregisterModule(canonicalId)
        return false
      }
      const styleCss = this.moduleStyles.get(canonicalId)
      if (styleCss) {
        injectModuleStyle(canonicalId, styleCss)
      }
      // Only consecutive failures count: a working activation clears earlier ones.
      this.quarantine.releaseFromQuarantine(canonicalId)
      this.activeModules.add(canonicalId)
      this.activeContexts.set(canonicalId, context)
      this.injectPluginTokens(canonicalId)
      if (this.isPluginModule(canonicalId)) {
        this.clearPluginFailure(canonicalId)
      }
      return true
    } catch (error) {
      removeModuleStyle(canonicalId)
      console.error(`Failed to activate module "${canonicalId}":`, error)
      if (!this.developmentPlugins.has(canonicalId)) {
        this.quarantine.recordFailure(canonicalId, error)
      }
      if (this.isPluginModule(canonicalId)) {
        this.markPluginFailed(
          canonicalId,
          "activate_failed",
          error,
          this.isCommunityModule(canonicalId),
        )
      }
      await this.unregisterModule(canonicalId)
      if (this.developmentPlugins.has(canonicalId)) {
        await this.disposeModule(canonicalId, true)
        this.attemptedDevelopmentIds.add(canonicalId)
      }
      return false
    }
  }

  async deactivateModule(moduleId: string): Promise<void> {
    const canonicalId = toCanonicalModuleId(moduleId)
    if (!this.activeModules.has(canonicalId)) {
      return
    }

    // Deactivate any active modules that depend on this one first (dependents before dependencies)
    for (const activeId of Array.from(this.activeModules)) {
      if (activeId === canonicalId) continue
      const activeDef = this.definitions.get(activeId)
      if (activeDef) {
        const deps = getDeclaredDependencies(activeDef)
        if (deps.includes(canonicalId)) {
          await this.deactivateModule(activeId)
        }
      }
    }

    await this.unregisterModule(canonicalId)
  }

  private async unregisterModule(canonicalId: string): Promise<void> {
    const def = this.definitions.get(canonicalId)
    if (def?.deactivate) {
      try {
        await def.deactivate()
      } catch (error) {
        console.error(`Error deactivating module "${canonicalId}":`, error)
      }
    }

    // Unregister all contributions, plugin i18n bundles, and stop tasks
    this.files.unregisterAllForModule(canonicalId)
    this.panels.unregisterAllForModule(canonicalId)
    this.commands.unregisterAllForModule(canonicalId)
    this.pluginCommands.unregisterAllForModule(canonicalId)
    this.pluginMenus.unregisterAllForModule(canonicalId)
    this.pluginEvents.unregisterAllForModule(canonicalId)
    this.treeDecorations.unregisterAllForModule(canonicalId)
    this.tabKinds.unregisterAllForModule(canonicalId)
    this.editorExtensions.unregisterAllForModule(canonicalId)
    this.documentEditors.unregisterAllForModule(canonicalId)
    this.moduleLifetimes.get(canonicalId)?.abort()
    this.moduleLifetimes.delete(canonicalId)
    this.workspaceEvents.unregisterAllForModule(canonicalId)
    const langs = this.registeredI18nLangs.get(canonicalId)
    if (langs) {
      for (const lang of langs) {
        i18n.removeResourceBundle(lang, canonicalId)
      }
      this.registeredI18nLangs.delete(canonicalId)
    }
    removeModuleStyle(canonicalId)
    this.removePluginPresentation(canonicalId)
    await this.tasks.stopAllForModule(canonicalId)

    this.activeModules.delete(canonicalId)
    this.activeContexts.delete(canonicalId)
  }

  async disposeModule(moduleId: string, keepFailureNotice = false): Promise<void> {
    const canonicalId = toCanonicalModuleId(moduleId)
    await this.deactivateModule(canonicalId)

    const def = this.definitions.get(canonicalId)
    if (def?.dispose) {
      try {
        await def.dispose()
      } catch (error) {
        console.error(`Error disposing module "${canonicalId}":`, error)
      }
    }

    removeModuleStyle(canonicalId)
    this.moduleStyles.delete(canonicalId)
    this.removePluginPresentation(canonicalId)
    this.declaredTokens.delete(canonicalId)
    this.packageParts.delete(canonicalId)
    this.loadedCommunityIds.delete(canonicalId)
    this.attemptedDevelopmentIds.delete(canonicalId)
    if (!keepFailureNotice) this.clearPluginFailure(canonicalId)
    this.definitions.delete(canonicalId)
    if (this === moduleHost) {
      useModuleHostFailedStore.setState((state) => ({
        definitionsVersion: state.definitionsVersion + 1,
      }))
    }
  }

  private async preloadEnabledPlugins(canonicalEnabled: Iterable<string>): Promise<void> {
    if (this.safeMode.isEnabled()) return
    const thirdPartyOn = this.isThirdPartyPluginsEnabled()
    for (const id of canonicalEnabled) {
      if (this.definitions.has(id)) continue
      if (isTrustedOfficialRendererModule(id) || (thirdPartyOn && this.isCommunityModule(id))) {
        await this.loadModuleDefinition(id)
      }
    }
  }

  private enqueueSync<T>(run: () => Promise<T>): Promise<T> {
    const result = this.syncQueue.then(run)
    this.syncQueue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  isDevelopmentPlugin(id: string): boolean {
    return this.developmentPlugins.has(toCanonicalModuleId(id))
  }

  refreshInstalledModule(
    moduleId: string,
    options: { preload?: boolean; disposeInactive?: boolean; deferActiveReload?: boolean } = {},
  ): Promise<void> {
    return this.enqueueSync(async () => {
      const id = toCanonicalModuleId(moduleId)
      if (this.developmentPlugins.has(id)) return
      if (this.activeModules.has(id)) {
        if (options.deferActiveReload) return
        await this.disposeModule(id)
        await this.activateModule(id, this.currentVault)
      } else {
        if (options.disposeInactive || options.deferActiveReload) await this.disposeModule(id)
        if (options.preload) await this.loadModuleDefinition(id)
      }
    })
  }

  disposeInstalledModule(moduleId: string): Promise<void> {
    return this.enqueueSync(async () => {
      const id = toCanonicalModuleId(moduleId)
      if (!this.developmentPlugins.has(id)) await this.disposeModule(id)
    })
  }

  syncWithWorkspace(enabledModules: string[], vault: string | null): Promise<void> {
    return this.enqueueSync(async () => {
      this.workspaceEnabled = enabledModules
      await this.reconcileWorkspace(vault)
    })
  }

  syncDevelopmentPlugins(
    plugins: DevelopmentPlugin[],
    readBundle: CommunityBundleReader,
    reloadIds: ReadonlySet<string> = new Set(),
  ): Promise<void> {
    return this.enqueueSync(async () => {
      const next = new Map(
        plugins.filter(({ id }) => isCommunityPluginId(id)).map((plugin) => [plugin.id, plugin]),
      )
      for (const id of new Set([...this.developmentPlugins.keys(), ...next.keys()])) {
        if (this.developmentPlugins.get(id)?.path !== next.get(id)?.path || reloadIds.has(id)) {
          await this.disposeModule(id, this.developmentPlugins.get(id)?.path === next.get(id)?.path)
        }
      }
      this.developmentPlugins = next
      this.readDevelopmentBundle = readBundle
      await this.reconcileWorkspace(this.currentVault)
    })
  }

  private async reconcileWorkspace(vault: string | null): Promise<void> {
    if (!this.workspaceEnabled) return
    const thirdPartyOn = this.isThirdPartyPluginsEnabled()
    const safeMode = this.safeMode.isEnabled()
    const canonicalEnabled = new Set(
      [...this.workspaceEnabled, ...this.developmentPlugins.keys()]
        .map(toCanonicalModuleId)
        .filter((id) => thirdPartyOn || !this.isCommunityModule(id))
        // Safe mode stops every plugin, official and third-party, without uninstalling it.
        .filter((id) => !safeMode || !this.isPluginModule(id)),
    )
    const vaultChanged = this.currentVault !== vault
    this.currentVault = vault

    const toDeactivate = sortModulesByDependency(
      Array.from(this.activeModules).filter((id) => vaultChanged || !canonicalEnabled.has(id)),
      this.definitions,
      true,
    )
    for (const id of toDeactivate) await this.deactivateModule(id)

    const newlyEnabled = [...canonicalEnabled].filter((id) => !this.activeModules.has(id))
    await this.preloadEnabledPlugins(newlyEnabled)
    for (const id of sortModulesByDependency(newlyEnabled, this.definitions, false)) {
      if (this.definitions.has(id)) await this.activateModule(id, vault)
    }

    if (!thirdPartyOn) {
      for (const id of this.definitions.keys()) {
        if (this.isCommunityModule(id)) await this.disposeModule(id)
      }
      for (const id of this.attemptedDevelopmentIds) {
        this.attemptedDevelopmentIds.delete(id)
        this.clearPluginFailure(id)
      }
    }
  }

  async disposeAll(): Promise<void> {
    const activeToDeactivate = sortModulesByDependency(this.activeModules, this.definitions, true)
    for (const activeId of activeToDeactivate) {
      await this.deactivateModule(activeId)
    }
    for (const defId of Array.from(this.definitions.keys())) {
      await this.disposeModule(defId)
    }
    this.files.clear()
    this.panels.clear()
    this.commands.clear()
    this.tasks.clear()
    this.treeDecorations.clear()
    this.tabKinds.clear()
    this.editorExtensions.clear()
    this.documentEditors.clear()
    this.workspaceEvents.clear()
    this.pluginMenus.clear()
    this.pluginEvents.clear()
    this.quarantine.clear()
    this.failedModules.clear()
    this.loadedCommunityIds.clear()
    this.moduleStyles.clear()
    if (typeof document !== "undefined") {
      document.head
        .querySelectorAll("style[data-amby-module-style]")
        .forEach((node) => node.remove())
    }
    if (this === moduleHost) {
      useModuleHostFailedStore.setState((state) => ({
        failed: {},
        definitionsVersion: state.definitionsVersion + 1,
      }))
    }
    this.currentVault = null
    this.activeContexts.clear()
  }
}

export const moduleHost = new ModuleHost()
