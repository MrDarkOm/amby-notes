import { create } from "zustand"
import packageJson from "../../../../package.json"
import { findModule } from "@/components/workspace/modules"
import { useAppNoticesStore } from "@/components/workspace/notices/use-app-notices-store"
import { isTauri } from "@/lib/storage"
import {
  commands,
  type PluginPackageError,
  type Result,
  type VerifiedCommunityModuleBundle,
  type VerifiedOfficialModuleBundle,
} from "@/lib/bindings"
import i18n from "@/lib/i18n"
import { errorType, logger } from "@/lib/logger"
import { OFFICIAL_TRUST_ANCHOR, type OfficialTrustAnchor } from "../package-manager/validator"
import {
  canExecuteInstalledModules,
  evaluateCommunityPluginExecution,
  evaluateTrustedOfficialPackageExecution,
  isTrustedOfficialRendererModule,
} from "./execution-policy"
import { isBuiltinModuleId, isReservedCommunityPluginId, toCanonicalModuleId } from "../types"
import { CapabilityBroker } from "./capability-broker"
import {
  CommandContributionRegistry,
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

function postPluginFailureNotice(canonicalId: string): void {
  useAppNoticesStore.getState().post({
    id: pluginNoticeId(canonicalId),
    level: "warning",
    titleKey: "notices.app.pluginFailed.title",
    lineKey: "notices.app.pluginFailed.line",
    params: { name: pluginDisplayName(canonicalId) },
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

export class ModuleHost {
  public readonly files: FileHandlerRegistry
  public readonly panels: PanelContributionRegistry
  public readonly commands: CommandContributionRegistry
  public readonly tasks: TaskContributionRegistry
  public readonly treeDecorations: TreeDecorationRegistry
  public readonly tabKinds: TabKindRegistry
  public readonly editorExtensions: EditorExtensionRegistry
  public readonly workspaceEvents: WorkspaceEventRegistry
  public readonly quarantine: QuarantineManager
  public readonly safeMode: SafeModeState

  private definitions = new Map<string, ModuleDefinition>()
  private loadedCommunityIds = new Set<string>()
  private moduleStyles = new Map<string, string>()
  private activeModules = new Set<string>()
  private failedModules = new Set<string>()
  private activeContexts = new Map<string, ModuleHostContext>()
  private registeredI18nLangs = new Map<string, Set<string>>()
  private currentVault: string | null = null
  private syncQueue: Promise<void> = Promise.resolve()
  private readonly appVersion: string
  private readonly trustAnchor: OfficialTrustAnchor
  private readonly readOfficialBundle: OfficialBundleReader | null
  private readonly readCommunityBundle: CommunityBundleReader | null
  private readonly thirdPartySwitchReader: (() => boolean) | null
  private thirdPartyPluginsEnabled = false
  private readonly importBlobModule: BlobModuleImporter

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
    this.importBlobModule =
      options?.importBlobModule ?? ((blobUrl) => import(/* @vite-ignore */ blobUrl))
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
    postPluginFailureNotice(canonicalId)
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

  registerModule(def: ModuleDefinition, styleSource?: string | null): void {
    const canonicalId = toCanonicalModuleId(def.manifest.id)
    this.definitions.set(canonicalId, def)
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
    const broker = new CapabilityBroker(def.manifest, context)
    const canonicalId = toCanonicalModuleId(def.manifest.id)

    return {
      context,
      hasPermission: (p) => broker.hasPermission(p),
      requirePermission: (p) => broker.requirePermission(p),
      readFile: (relPath) => broker.readFile(relPath),
      writeFile: (relPath, contents) => broker.writeFile(relPath, contents),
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
        register: (handler) => this.files.register(handler),
      },
      panels: {
        register: (panel) => this.panels.register(panel, canonicalId),
        registerFilesView: (view) => this.panels.registerFilesView(view, canonicalId),
        registerCreateSection: (section) => this.panels.registerCreateSection(section, canonicalId),
        registerEmptyTabSection: (section) =>
          this.panels.registerEmptyTabSection(section, canonicalId),
      },
      commands: {
        register: (action) => this.commands.register(action, canonicalId),
      },
      tasks: {
        register: (task) => this.tasks.register(task),
      },
      treeDecorations: {
        register: (provider) => this.treeDecorations.register(provider, canonicalId),
      },
      tabKinds: {
        register: (contribution) => this.tabKinds.register(contribution, canonicalId),
      },
      editorExtensions: {
        register: (contribution) => this.editorExtensions.register(contribution, canonicalId),
      },
      workspaceEvents: {
        onPathsMoved: (listener) => this.workspaceEvents.onPathsMoved(listener, canonicalId),
      },
    }
  }

  async loadInstalledModule(moduleId: string): Promise<ModuleDefinition | null> {
    const canonicalId = toCanonicalModuleId(moduleId)
    if (this.safeMode.isEnabled() && this.isPluginModule(canonicalId)) {
      logger.info("module_host.safe_mode_plugin_skipped", { moduleId: canonicalId })
      return null
    }

    const existing = this.definitions.get(canonicalId)
    if (existing) {
      return existing
    }

    if (this.quarantine.isQuarantined(canonicalId)) {
      return null
    }

    // Narrow trusted official path: only explicitly allow-listed official packages may load
    // into the renderer, after Rust + TypeScript verification, via a revoked blob: URL.
    // In development/test builds (when no explicit official bundle reader is injected),
    // the dev source loader provides `amby.creative` directly from source.
    if (isTrustedOfficialRendererModule(canonicalId)) {
      if (!this.readOfficialBundle && canonicalId === "amby.creative") {
        const { loadDevCreativeSource } = await import("./dev-creative-source")
        const devSource = await loadDevCreativeSource()
        if (devSource) {
          this.registerModule(devSource.definition, devSource.styleSource)
          return devSource.definition
        }
      }
      return this.loadTrustedOfficialModule(canonicalId)
    }

    // Community plugin path (Obsidian trust model): unsigned, gated by the global
    // "Third-party plugins" switch and local checksum/manifest checks in both Rust and TS.
    if (isCommunityPluginId(canonicalId)) {
      if (!this.isThirdPartyPluginsEnabled()) {
        logger.info("module_host.community_plugin_disabled", { moduleId: canonicalId })
        return null
      }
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
  ): Promise<ModuleDefinition | null> {
    try {
      const { installSharedModulesRegistry } = await import("./shared-modules")
      installSharedModulesRegistry()
    } catch (error) {
      this.markPluginFailed(canonicalId, "shared_registry_failed", error, isCommunity)
      return null
    }

    const blob = new Blob([entrySource], { type: "text/javascript" })
    const blobUrl = URL.createObjectURL(blob)
    try {
      const imported = await this.importBlobModule(blobUrl)
      const def = extractModuleDefinition(imported, canonicalId)
      if (!def) {
        this.markPluginFailed(canonicalId, "invalid_module_export", undefined, isCommunity)
        return null
      }
      this.clearPluginFailure(canonicalId)
      if (isCommunity) {
        this.loadedCommunityIds.add(canonicalId)
      }
      this.registerModule(def, styleSource)
      return def
    } catch (error) {
      this.quarantine.recordFailure(canonicalId, error)
      this.markPluginFailed(canonicalId, "blob_import_failed", error, isCommunity)
      return null
    } finally {
      URL.revokeObjectURL(blobUrl)
    }
  }

  private async loadTrustedOfficialModule(canonicalId: string): Promise<ModuleDefinition | null> {
    const reader =
      this.readOfficialBundle ??
      (isTauri() ? (id: string) => commands.readVerifiedOfficialModule(id) : null)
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
    )
  }

  private async loadCommunityModule(canonicalId: string): Promise<ModuleDefinition | null> {
    const reader =
      this.readCommunityBundle ??
      (isTauri() ? (id: string) => commands.readCommunityModule(id) : null)
    if (!reader) {
      return null
    }

    let bundle: VerifiedCommunityModuleBundle
    try {
      const res = await reader(canonicalId)
      if (res.status !== "ok") {
        if (res.error.code === "THIRD_PARTY_DISABLED") {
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

    return this.importPluginEntryFromBlob(canonicalId, bundle.entrySource, bundle.styleSource, true)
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

    if (this.quarantine.isQuarantined(canonicalId)) {
      console.warn(`Module "${canonicalId}" is quarantined and cannot be activated.`)
      return false
    }

    let def = this.definitions.get(canonicalId)
    if (!def) {
      def = (await this.loadInstalledModule(canonicalId)) ?? undefined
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
      const styleCss = this.moduleStyles.get(canonicalId)
      if (styleCss) {
        injectModuleStyle(canonicalId, styleCss)
      }
      this.activeModules.add(canonicalId)
      this.activeContexts.set(canonicalId, context)
      if (this.isPluginModule(canonicalId)) {
        this.clearPluginFailure(canonicalId)
      }
      return true
    } catch (error) {
      removeModuleStyle(canonicalId)
      console.error(`Failed to activate module "${canonicalId}":`, error)
      this.quarantine.recordFailure(canonicalId, error)
      if (this.isPluginModule(canonicalId)) {
        this.markPluginFailed(
          canonicalId,
          "activate_failed",
          error,
          this.isCommunityModule(canonicalId),
        )
      }
      await this.deactivateModule(canonicalId)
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
    this.treeDecorations.unregisterAllForModule(canonicalId)
    this.tabKinds.unregisterAllForModule(canonicalId)
    this.editorExtensions.unregisterAllForModule(canonicalId)
    this.workspaceEvents.unregisterAllForModule(canonicalId)
    const langs = this.registeredI18nLangs.get(canonicalId)
    if (langs) {
      for (const lang of langs) {
        i18n.removeResourceBundle(lang, canonicalId)
      }
      this.registeredI18nLangs.delete(canonicalId)
    }
    removeModuleStyle(canonicalId)
    await this.tasks.stopAllForModule(canonicalId)

    this.activeModules.delete(canonicalId)
    this.activeContexts.delete(canonicalId)
  }

  async disposeModule(moduleId: string): Promise<void> {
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
    this.loadedCommunityIds.delete(canonicalId)
    this.clearPluginFailure(canonicalId)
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
        await this.loadInstalledModule(id)
      }
    }
  }

  syncWithWorkspace(enabledModules: string[], vault: string | null): Promise<void> {
    const run = async () => {
      const thirdPartyOn = this.isThirdPartyPluginsEnabled()
      const canonicalEnabled = new Set(
        enabledModules
          .map(toCanonicalModuleId)
          .filter((id) => thirdPartyOn || !this.isCommunityModule(id)),
      )
      const vaultChanged = this.currentVault !== vault
      this.currentVault = vault

      if (vaultChanged) {
        // Vault context changed: full restart of active modules with new vault context
        // Deactivate in reverse dependency order (dependents first)
        const activeToDeactivate = sortModulesByDependency(
          this.activeModules,
          this.definitions,
          true,
        )
        for (const activeId of activeToDeactivate) {
          await this.deactivateModule(activeId)
        }

        // Pre-load enabled official and (when allowed) community plugins for topological sort
        await this.preloadEnabledPlugins(canonicalEnabled)

        // Activate in dependency order (dependencies first)
        const toActivate = sortModulesByDependency(canonicalEnabled, this.definitions, false)
        for (const enabledId of toActivate) {
          if (canonicalEnabled.has(enabledId) && this.definitions.has(enabledId)) {
            await this.activateModule(enabledId, vault)
          }
        }
      } else {
        // Same vault: delta sync
        // 1. Deactivate modules that are no longer enabled (dependents first)
        const toDeactivate = sortModulesByDependency(
          Array.from(this.activeModules).filter((id) => !canonicalEnabled.has(id)),
          this.definitions,
          true,
        )
        for (const activeId of toDeactivate) {
          await this.deactivateModule(activeId)
        }

        const newlyEnabled = Array.from(canonicalEnabled).filter(
          (id) => !this.activeModules.has(id),
        )
        await this.preloadEnabledPlugins(newlyEnabled)

        // 2. Activate newly enabled modules (dependencies first)
        const toActivate = sortModulesByDependency(newlyEnabled, this.definitions, false)
        for (const enabledId of toActivate) {
          if (
            canonicalEnabled.has(enabledId) &&
            !this.activeModules.has(enabledId) &&
            this.definitions.has(enabledId)
          ) {
            await this.activateModule(enabledId, vault)
          }
        }
      }

      // If the global third-party switch is off, also dispose any cached community definitions.
      if (!thirdPartyOn) {
        for (const defId of Array.from(this.definitions.keys())) {
          if (this.isCommunityModule(defId)) {
            await this.disposeModule(defId)
          }
        }
      }
    }

    this.syncQueue = this.syncQueue.then(run, run)
    return this.syncQueue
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
    this.workspaceEvents.clear()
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
