import * as React from "react"
import { observeDevelopmentPlugins } from "@/lib/modules/host/development-plugins"
import i18n from "@/lib/i18n"
import type { ActivityButton, PanelId, Side } from "./panel-registry"
import {
  BASE_DEF_IDS,
  DEFAULT_MODULE_AVAILABILITY,
  MODULE_REGISTRY,
  availableModuleIds,
  contributedDefIds,
  findModule,
  isModuleAvailable,
  type ModuleContext,
  type ModuleAvailability,
} from "./modules"
import {
  commitModuleLifecycle,
  prepareModuleDeactivation,
  transitionModuleLifecycle,
} from "./module-lifecycle"
import {
  BUILTIN_PRESETS,
  DEFAULT_PRESET_ID,
  getPreset,
  STANDARD_PRESET,
  parsePresetFile,
  presetFingerprint,
  serializePreset,
  starterLayout,
  mergeMissingButtons,
  withPluginPanelButtons,
  uniqueButtons,
  visibleLayout,
  type Preset,
  type PresetResetScope,
} from "./presets"
import {
  loadLayout,
  loadSettings,
  loadWorkspaceConfig,
  readExistingWorkspaceConfig,
  saveLayout,
  saveSettingsPatch,
  saveWorkspaceActivePreset,
  saveWorkspaceConfigPatch,
  type LayoutConfig,
  type PanelScope,
} from "./app-config"
import {
  toCanonicalModuleId,
  toShortModuleId,
  isBuiltinModuleId,
  moduleHost,
  getInstalledModuleIds,
  getPluginIdsNeedingDownload,
  isModuleInstalled,
  STANDARD_CATALOG_REVISION,
  STANDARD_MODULES,
} from "@/lib/modules"
import { isValidPackageModuleId } from "@/lib/modules/package-manager/validator"
import { useSettingsStore } from "./use-settings-store"
import { ensureOwnPreset, findStarter, type StarterId } from "./starter-presets"
import { migrateWorkspacePresetOnOpen } from "./preset-migration"
import { onPresetMigrationRequested, onWorkspaceConfigChanged } from "./workspace-config-events"
import { useVaultStore } from "./use-vault-store"
import { isPluginScopedId } from "@/lib/modules/host/plugin-ids"
import { usePanelContributionsVersion } from "@/lib/modules/host/use-contributions"
import { scheduleAutomaticPluginUpdates } from "@/lib/modules/package-manager/plugin-auto-updates"
import { isPackagedPluginInstall } from "@/lib/modules/package-manager/controls"
import {
  dismissPluginDownloadNotice,
  maybeNotifyPluginNeedsDownload,
} from "@/lib/modules/host/plugin-download-notice"

interface ImportResult {
  ok: boolean
  error?: string
}

export interface UsePresets {
  activityButtons: ActivityButton[]
  setActivityButtons: React.Dispatch<React.SetStateAction<ActivityButton[]>>
  activeBySide: Record<Side, PanelId | null>
  setActiveBySide: React.Dispatch<React.SetStateAction<Record<Side, PanelId | null>>>
  activePresetId: string
  /** Modules enabled for the current layout. */
  activeModules: string[]
  /** Built-in + user presets, for the switcher. */
  presets: Preset[]
  /** Whether the active layout is shared globally or per-workspace. */
  panelScope: PanelScope
  setPanelScope: (scope: PanelScope) => void
  /** Enable or disable a feature in the current layout, optionally editing the active custom preset. */
  setModuleEnabled: (
    id: string,
    enabled: boolean,
    ctx: ModuleContext,
    rememberInPreset?: boolean,
  ) => Promise<boolean>
  /** The settings window chose this preset: make it the running one without changing modules. */
  adoptPreset: (id: string) => Promise<void>
  /** Hot-swap to another preset: run module lifecycle, then apply its layout. */
  switchPreset: (id: string, ctx: ModuleContext) => Promise<boolean>
  /** Import a preset from its JSON text, store it, and switch to it. */
  importPreset: (text: string, ctx: ModuleContext) => ImportResult
  /** Serialize a preset to shareable JSON, or null if unknown. */
  exportPreset: (id: string) => string | null
  /** The running modules or dock differ from what the active preset stores. */
  modified: boolean
  /** The active preset is the person's own, so changes can be saved into it. */
  canSaveActive: boolean
  /** Store the running modules and dock as a new preset of the vault and make it the active one. */
  savePresetAs: (label: string) => void
  /** Store the running modules and dock into the active preset of the person's own. */
  saveActivePreset: () => void
  /** Return the modules and dock to what the active preset stores. */
  resetActivePreset: (ctx: ModuleContext) => Promise<boolean>
  /**
   * Put the running preset back to a starting set: its dock only, or its modules as well. Returns
   * false, with nothing changed, when a module could not be switched off.
   */
  resetPresetTo: (
    starterId: StarterId,
    scope: PresetResetScope,
    ctx: ModuleContext,
  ) => Promise<boolean>
}

const CORE_PANEL_IDS = new Set<string>(["files", "archive", "info", "attachments"])
const BUILTIN_MODULE_PANEL_IDS = new Set<string>(
  MODULE_REGISTRY.filter((mod) => !mod.plugin).flatMap((mod) => mod.panels ?? []),
)

const sanitizeSide = (saved: Record<Side, PanelId | null>): Record<Side, PanelId | null> => {
  // Sanitize stale or hidden panel IDs in saved layouts using the panel contribution registry:
  // - "search" is no longer a panel (now a spotlight action).
  // - Registered panels may declare `legacyIds` and dynamic `isDockVisible()`.
  // - Built-in non-plugin panels are preserved while they activate; unknown/unregistered plugin
  //   panels fall back to the side's default ("files" on left, "info" on right).
  const panels = moduleHost?.panels
  const fix = (v: PanelId | null, fallback: PanelId): PanelId | null => {
    if (v === null) return null
    if ((v as string) === "search") return fallback
    const resolved = panels?.resolvePanelId(v) ?? null
    if (resolved) return resolved.visible ? resolved.panelId : fallback
    if (CORE_PANEL_IDS.has(v) || BUILTIN_MODULE_PANEL_IDS.has(v)) return v
    return fallback
  }
  const left = fix(saved.left, "files")
  const right = fix(saved.right, "info")
  // A layout saved before that mapping existed may hold the file panel on both sides.
  return { left, right: right !== null && right === left ? null : right }
}

/**
 * Owns the activity-bar / panel state and ties it to the active preset.
 *
 * Persistence is tiered (app-config.ts): the `panelScope` toggle routes the
 * working layout between the global `settings.json` and the current vault's
 * `workspace.json`, while user-created presets always live per-vault. State is
 * hydrated asynchronously and re-hydrated whenever the vault or scope changes.
 */
export function usePresets(
  vault: string | null,
  experimental: ModuleAvailability = DEFAULT_MODULE_AVAILABILITY,
): UsePresets {
  const hasVault = !!vault
  const availableIds = React.useMemo(() => availableModuleIds(experimental), [experimental])
  const thirdPartyPluginsEnabled = useSettingsStore((s) => s.prefs.thirdPartyPluginsEnabled)
  const pluginSafeMode = useSettingsStore((s) => s.prefs.pluginSafeMode)

  const [panelScope, setPanelScopeState] = React.useState<PanelScope>("global")
  const [userPresets, setUserPresets] = React.useState<Preset[]>([])
  // Built-ins are only fallbacks: the switcher lists the person's own presets.
  const presets = userPresets

  const [activePresetId, setActivePresetId] = React.useState<string>(() => getPreset(null).id)
  const [activeModules, setActiveModules] = React.useState<string[]>(
    () => getPreset(null).activeModules,
  )
  const [activityButtons, setActivityButtons] = React.useState<ActivityButton[]>(() =>
    visibleLayout(getPreset(null)),
  )
  const [activeBySide, setActiveBySide] = React.useState<Record<Side, PanelId | null>>(() =>
    sanitizeSide(getPreset(null).activeBySide),
  )

  // Live refs so the stable callbacks below can diff without re-creating.
  const presetIdRef = React.useRef(activePresetId)
  React.useEffect(() => {
    presetIdRef.current = activePresetId
  }, [activePresetId])
  const activeModulesRef = React.useRef(activeModules)
  React.useEffect(() => {
    activeModulesRef.current = activeModules
  }, [activeModules])
  const presetsRef = React.useRef(presets)
  React.useEffect(() => {
    presetsRef.current = presets
  }, [presets])
  const buttonsRef = React.useRef(activityButtons)
  React.useEffect(() => {
    buttonsRef.current = activityButtons
  }, [activityButtons])
  const activeBySideRef = React.useRef(activeBySide)
  React.useEffect(() => {
    activeBySideRef.current = activeBySide
  }, [activeBySide])

  // A contributed panel may leave the dock (e.g. its placement setting changed): sanitize at once.
  const panelRegistryVersion = usePanelContributionsVersion()
  React.useEffect(() => {
    setActiveBySide((current) => {
      const next = sanitizeSide(current)
      return next.left === current.left && next.right === current.right ? current : next
    })
  }, [panelRegistryVersion])
  // Runs again after any change of the buttons: another preset may not hold the panel's button.
  React.useEffect(() => {
    setActivityButtons((current) =>
      withPluginPanelButtons(current, moduleHost.panels.getAllPanels()),
    )
  }, [panelRegistryVersion, activityButtons])

  // Suppress persistence until the current (scope, vault) finishes hydrating, so
  // an async load never races a save that would clobber the file with stale state.
  const hydratedRef = React.useRef(false)
  const toggleChainRef = React.useRef<Promise<unknown>>(Promise.resolve())
  const reloadedLayout = React.useRef<{
    buttons: ActivityButton[]
    sides: Record<Side, PanelId | null>
  } | null>(null)
  // Plugins enabled in workspace.json that are not downloaded yet: kept out of live activeModules
  // until installed, but preserved when persisting workspace.json so opening a vault never drops them.
  const heldBackPluginsRef = React.useRef<string[]>([])
  const setModuleEnabledRef = React.useRef<UsePresets["setModuleEnabled"] | null>(null)

  // One-time: read the panelScope toggle from the global settings.
  React.useEffect(() => {
    let cancelled = false
    loadSettings().then((s) => {
      if (!cancelled) setPanelScopeState(s.panelScope)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const developmentPluginsReady = React.useRef<Promise<void> | null>(null)
  React.useEffect(() => {
    const observer = observeDevelopmentPlugins(moduleHost)
    developmentPluginsReady.current = observer.ready
    return observer.dispose
  }, [])

  // Hydrate presets + layout for the current vault and scope. Declared BEFORE the
  // save effect so it can clear `hydratedRef` synchronously and block that save.
  React.useEffect(() => {
    let cancelled = false
    let cancelUpdates: (() => void) | undefined
    hydratedRef.current = false
    const hydration = (async () => {
      const globalFallbackLayout =
        hasVault && panelScope === "global" ? await loadLayout("global", false) : null
      const migration = hasVault
        ? await migrateWorkspacePresetOnOpen({
            fallbackLayout: globalFallbackLayout,
            generation: useVaultStore.getState().backendGeneration,
            adoptUnmarkedOwnPreset: true,
          })
        : null
      const wsConfig = hasVault ? await loadWorkspaceConfig() : null
      const savedPresets = wsConfig?.customPresets ?? []
      const layout = await loadLayout(panelScope, hasVault)
      if (cancelled) return
      const all = [...BUILTIN_PRESETS, ...savedPresets]
      // The vault's file is where the settings window records the choice and where this hook
      // mirrors it, so it wins over the global layout, which may still name an older preset.
      const fromVault = wsConfig?.layout?.activePresetId
      const savedActiveId =
        (fromVault && all.some((p) => p.id === fromVault) ? fromVault : null) ??
        layout.activePresetId ??
        fromVault ??
        DEFAULT_PRESET_ID
      const savedPreset = all.find((p) => p.id === savedActiveId) ?? getPreset(savedActiveId)
      const rawStored =
        wsConfig?.enabledModules ??
        (savedActiveId === "standard"
          ? STANDARD_MODULES.map(toShortModuleId)
          : savedActiveId === "minimal" || savedActiveId === "simple"
            ? []
            : Array.isArray(layout.activeModules)
              ? layout.activeModules
              : savedPreset.activeModules)
      const installedSet = await getInstalledModuleIds()
      if (cancelled) return
      const heldBackPlugins = Array.from(
        new Set(
          rawStored
            .map(toCanonicalModuleId)
            .filter((id) => Boolean(findModule(id)?.plugin) && !installedSet.has(id)),
        ),
      )
      heldBackPluginsRef.current = heldBackPlugins
      const storedModules = rawStored
        .filter((id) => installedSet.has(toCanonicalModuleId(id)))
        .map((id) => (id.startsWith("amby.") ? id.slice(5) : id))
        .filter(
          (id): id is string =>
            typeof id === "string" &&
            (availableIds.includes(id) ||
              (!findModule(id) &&
                !isBuiltinModuleId(id) &&
                installedSet.has(toCanonicalModuleId(id)))),
        )
      // A vault always runs a preset of the person's own: migrated on open above. If migration
      // could not run because there was no on-disk file yet (or in mocked tests), fall back
      // cleanly; if migration failed/rolled back/was blocked, never overwrite workspace.json.
      const migrationAborted =
        migration?.status === "failed" ||
        migration?.status === "rolled_back" ||
        migration?.status === "blocked"
      const persistedStored = Array.from(
        new Set([...storedModules, ...heldBackPlugins.map(toShortModuleId)]),
      )
      const persistedCanonical = Array.from(
        new Set([...storedModules.map(toCanonicalModuleId), ...heldBackPlugins]),
      )
      const own =
        hasVault && !migrationAborted
          ? ensureOwnPreset(savedActiveId, savedPresets, persistedStored, undefined, {
              layout: layout.buttons ?? [],
              activeBySide: sanitizeSide(layout.activeBySide ?? savedPreset.activeBySide),
            })
          : null
      const userP = own?.presets ?? savedPresets
      const activeId = own?.activeId ?? savedActiveId
      if (cancelled) return
      if (own?.created) void saveWorkspaceConfigPatch({ customPresets: userP })
      if (own) void saveWorkspaceActivePreset(activeId, persistedCanonical)
      const found = userP.find((p) => p.id === activeId) ?? getPreset(activeId)
      // A preset of the person's own may keep only its modules: it takes the standard dock.
      const preset = found.layout.length > 0 ? found : { ...found, layout: STANDARD_PRESET.layout }
      setUserPresets(userP)
      presetsRef.current = [...BUILTIN_PRESETS, ...userP]
      setActivePresetId(activeId)
      activeModulesRef.current = storedModules
      setActiveModules(storedModules)
      setActivityButtons(
        mergeMissingButtons(
          layout.buttons ?? visibleLayout({ ...preset, activeModules: storedModules }),
          preset,
          storedModules,
        ),
      )
      await developmentPluginsReady.current
      if (cancelled) return
      await moduleHost.syncWithWorkspace(storedModules, vault)
      if (cancelled) return
      setActiveBySide(sanitizeSide(layout.activeBySide ?? preset.activeBySide))
      hydratedRef.current = true
      if (hasVault) {
        cancelUpdates = scheduleAutomaticPluginUpdates({
          getPreferences: () => {
            const prefs = useSettingsStore.getState().prefs
            return {
              pluginAutoUpdate:
                prefs.pluginAutoUpdate === true && !cancelled && !moduleHost.safeMode.isEnabled(),
              thirdPartyPluginsEnabled: prefs.thirdPartyPluginsEnabled,
            }
          },
          isDevelopmentPlugin: (id) => moduleHost.isDevelopmentPlugin(id),
          prepare: async (id) => {
            if (!moduleHost.isModuleActive(id)) return
            const runtime = moduleHost.getModuleDefinition(id)
            const workspace = findModule(id)
            // An active plugin must account for its pending work before its installed version changes.
            if (!runtime?.prepareDeactivate && !workspace?.prepareDeactivate) {
              throw new Error("Active plugin does not expose a pre-update check")
            }
            await workspace?.prepareDeactivate?.({ vault })
            await runtime?.prepareDeactivate?.()
          },
        })
      }

      if (hasVault && isPackagedPluginInstall()) {
        const registryNeedsDownload = await getPluginIdsNeedingDownload()
        if (cancelled) return
        const pendingPlugins = new Set([...registryNeedsDownload, ...heldBackPlugins])
        for (const pluginId of pendingPlugins) {
          maybeNotifyPluginNeedsDownload(pluginId, {
            onInstalled: () => {
              void setModuleEnabledRef.current?.(toShortModuleId(pluginId), true, { vault })
            },
          })
        }
      }
    })()
    const reload = async () => {
      await hydration
      const generation = useVaultStore.getState().backendGeneration
      const ws = await readExistingWorkspaceConfig()
      if (cancelled || !ws || !ws.enabledModules) return
      const installed = await getInstalledModuleIds()
      const nextHeldBack = Array.from(
        new Set(
          ws.enabledModules
            .map(toCanonicalModuleId)
            .filter((id) => Boolean(findModule(id)?.plugin) && !installed.has(id)),
        ),
      )
      const next = ws.enabledModules
        .filter((id) => installed.has(toCanonicalModuleId(id)))
        .map(toShortModuleId)
        .filter(
          (id) =>
            availableIds.includes(id) ||
            (!findModule(id) && !isBuiltinModuleId(id) && installed.has(toCanonicalModuleId(id))),
        )
      const id = ws.layout.activePresetId ?? presetIdRef.current
      const preset = ws.customPresets.find((p) => p.id === id) ?? getPreset(id)
      const allowed = contributedDefIds(next)
      const saved = panelScope === "workspace" ? ws.layout.buttons : buttonsRef.current
      const dock = preset.layout.length > 0 ? preset : { ...preset, layout: STANDARD_PRESET.layout }
      const visible = visibleLayout({ ...dock, activeModules: next })
      const buttons = visibleLayout({
        ...dock,
        layout: mergeMissingButtons(saved ?? visible, dock, next),
        activeModules: next,
      })
      const savedSides =
        panelScope === "workspace" ? ws.layout.activeBySide : activeBySideRef.current
      const sides = sanitizeSide(savedSides ?? preset.activeBySide)
      const shown = (id: PanelId) => allowed.has(id) || isPluginScopedId(id)
      if (sides.left && !shown(sides.left)) sides.left = null
      if (sides.right && !shown(sides.right)) sides.right = null
      if (cancelled || generation !== useVaultStore.getState().backendGeneration) return
      if (
        next.length !== activeModulesRef.current.length ||
        next.some((module, index) => module !== activeModulesRef.current[index])
      ) {
        const transition = await transitionModuleLifecycle(activeModulesRef.current, next, {
          vault,
        })
        if (!transition.ok) throw transition.error
        if (cancelled || generation !== useVaultStore.getState().backendGeneration) return
        await moduleHost.syncWithWorkspace(next, vault)
      }
      if (cancelled || generation !== useVaultStore.getState().backendGeneration) return
      reloadedLayout.current = { buttons, sides }
      heldBackPluginsRef.current = nextHeldBack
      presetsRef.current = [...BUILTIN_PRESETS, ...ws.customPresets]
      presetIdRef.current = id
      activeModulesRef.current = next
      setUserPresets(ws.customPresets)
      setActivePresetId(id)
      setActiveModules(next)
      setActivityButtons(buttons)
      setActiveBySide(sides)
    }
    const enqueue = (run: () => Promise<void>) => {
      const queued = toggleChainRef.current.then(run, run)
      toggleChainRef.current = queued
      return queued
    }
    const stopReload = hasVault ? onWorkspaceConfigChanged(() => enqueue(reload)) : undefined
    const stopMigration = hasVault
      ? onPresetMigrationRequested((generation) =>
          enqueue(async () => {
            await hydration
            if (cancelled || generation !== useVaultStore.getState().backendGeneration) return
            const fallbackLayout =
              panelScope === "global" ? await loadLayout("global", false) : null
            if (cancelled || generation !== useVaultStore.getState().backendGeneration) return
            await migrateWorkspacePresetOnOpen({
              generation,
              fallbackLayout,
              adoptUnmarkedOwnPreset: true,
            })
            if (
              !cancelled &&
              generation === useVaultStore.getState().backendGeneration &&
              !(await readExistingWorkspaceConfig())
            ) {
              await loadWorkspaceConfig()
            }
          }),
        )
      : undefined
    return () => {
      cancelled = true
      cancelUpdates?.()
      stopReload?.()
      stopMigration?.()
    }
  }, [availableIds, vault, panelScope, hasVault])

  // Keep ModuleHost synchronized with the third-party consent and the plugin safe mode.
  React.useEffect(() => {
    moduleHost.setThirdPartyPluginsEnabled(thirdPartyPluginsEnabled)
    moduleHost.setSafeMode(pluginSafeMode)
    if (!hydratedRef.current) return
    void moduleHost.syncWithWorkspace(activeModulesRef.current, vault)
  }, [thirdPartyPluginsEnabled, pluginSafeMode, vault])

  // Persist local dock edits. A reload has already read its layout from durable state.
  React.useEffect(() => {
    if (!hydratedRef.current) return
    const loaded = reloadedLayout.current
    if (loaded?.buttons === activityButtons && loaded.sides === activeBySide) return
    reloadedLayout.current = null
    saveLayout(panelScope, hasVault, {
      activePresetId,
      activeModules,
      buttons: activityButtons,
      activeBySide,
    } satisfies LayoutConfig)
  }, [activePresetId, activeModules, activityButtons, activeBySide, panelScope, hasVault])

  const setPanelScope = React.useCallback((scope: PanelScope) => {
    setPanelScopeState(scope)
    saveSettingsPatch({ panelScope: scope })
  }, [])

  const resolve = React.useCallback(
    (id: string | null | undefined): Preset =>
      presetsRef.current.find((p) => p.id === id) ?? getPreset(id),
    [],
  )

  // A former version treated refresh as the sync module's action. Restore every
  // core button in existing layouts that may have been saved while it was off.
  React.useEffect(() => {
    setActivityButtons((current) => {
      const uniqueCurrent = uniqueButtons(current)
      const have = new Set(uniqueCurrent.map((button) => button.defId))
      const preset = { ...resolve(presetIdRef.current), activeModules: activeModulesRef.current }
      const missing = visibleLayout(preset).filter(
        (button) => BASE_DEF_IDS.has(button.defId) && !have.has(button.defId),
      )
      return missing.length === 0 && uniqueCurrent.length === current.length
        ? current
        : [...uniqueCurrent, ...missing]
    })
  }, [resolve, setActivityButtons])

  // Apply a resolved preset to live state, running the module lifecycle diff.
  const applyPreset = React.useCallback(
    async (next: Preset, ctx: ModuleContext, force = false): Promise<boolean> => {
      const installedSet = await getInstalledModuleIds()
      const supportedNext = {
        ...next,
        activeModules: next.activeModules
          .filter((id) => installedSet.has(toCanonicalModuleId(id)))
          .filter(
            (id) =>
              isModuleAvailable(id, experimental) || (!findModule(id) && !isBuiltinModuleId(id)),
          ),
      }
      const prev = { ...resolve(presetIdRef.current), activeModules: activeModulesRef.current }
      if (
        !force &&
        prev.id === supportedNext.id &&
        prev.activeModules.every((id) => supportedNext.activeModules.includes(id)) &&
        prev.activeModules.length === supportedNext.activeModules.length
      )
        return true
      const transition = await transitionModuleLifecycle(
        prev.activeModules,
        supportedNext.activeModules,
        ctx,
      )
      if (!transition.ok) {
        console.error("Failed to flush module before deactivation", transition.error)
        return false
      }
      // A preset made in the settings window keeps only its modules; it must not empty the docks,
      // so it takes the standard dock (limited to its modules) and the standard open panels.
      const keepsDock = supportedNext.layout.length > 0
      heldBackPluginsRef.current = Array.from(
        new Set(
          next.activeModules
            .map(toCanonicalModuleId)
            .filter((id) => Boolean(findModule(id)?.plugin) && !installedSet.has(id)),
        ),
      )
      setActivePresetId(supportedNext.id)
      activeModulesRef.current = supportedNext.activeModules
      setActiveModules(supportedNext.activeModules)
      setActivityButtons(
        visibleLayout(
          keepsDock ? supportedNext : { ...supportedNext, layout: STANDARD_PRESET.layout },
        ),
      )
      setActiveBySide(keepsDock ? supportedNext.activeBySide : STANDARD_PRESET.activeBySide)
      if (hasVault) {
        const persistedModules = Array.from(
          new Set([
            ...supportedNext.activeModules.map(toCanonicalModuleId),
            ...heldBackPluginsRef.current,
          ]),
        )
        void saveWorkspaceActivePreset(supportedNext.id, persistedModules)
      }
      await moduleHost.syncWithWorkspace(supportedNext.activeModules, ctx.vault)
      return true
    },
    [experimental, hasVault, resolve],
  )

  const switchPreset = React.useCallback(
    (id: string, ctx: ModuleContext) => applyPreset(resolve(id), ctx),
    [applyPreset, resolve],
  )

  const storeUserPresets = React.useCallback((next: Preset[]) => {
    presetsRef.current = [...BUILTIN_PRESETS, ...next]
    setUserPresets(next)
    saveWorkspaceConfigPatch({ customPresets: next })
  }, [])

  // Switches run one after another: each reads the modules the previous one left, so switching
  // several at once (a preset chosen in the settings window) loses none of them.
  const setModuleEnabledNow = React.useCallback(
    async (
      id: string,
      enabled: boolean,
      ctx: ModuleContext,
      _rememberInPreset?: boolean,
    ): Promise<boolean> => {
      const module = findModule(id)
      const isDynamicCommunity = !module && isValidPackageModuleId(id) && !isBuiltinModuleId(id)
      if (!module && !isDynamicCommunity) return false
      if (module && enabled && !isModuleAvailable(module.id, experimental)) return false
      const shortId = module ? module.id : id
      if (enabled && !(await isModuleInstalled(shortId))) {
        console.warn(`Module "${shortId}" is not installed and cannot be enabled.`)
        return false
      }
      const prevModules = activeModulesRef.current
      const canonicalTarget = toCanonicalModuleId(shortId)
      const wasHeldBack = heldBackPluginsRef.current.includes(canonicalTarget)
      const wasEnabled = prevModules.some(
        (moduleId) => moduleId === shortId || toCanonicalModuleId(moduleId) === canonicalTarget,
      )
      if (wasEnabled === enabled) {
        if (!enabled && wasHeldBack) {
          const nextHeldBack = heldBackPluginsRef.current.filter(
            (entry) => entry !== canonicalTarget,
          )
          heldBackPluginsRef.current = nextHeldBack
          const activeId = presetIdRef.current
          const existingUserPresets = presetsRef.current.filter((p) => !p.builtin)
          const updatesOwnPreset = existingUserPresets.some((p) => p.id === activeId)
          const persistedModules = Array.from(
            new Set([...prevModules.map(toCanonicalModuleId), ...nextHeldBack]),
          )
          const updatedUserPresets = updatesOwnPreset
            ? existingUserPresets.map((p) =>
                p.id === activeId
                  ? { ...p, activeModules: persistedModules.map(toShortModuleId) }
                  : p,
              )
            : existingUserPresets
          if (updatesOwnPreset) {
            presetsRef.current = [...BUILTIN_PRESETS, ...updatedUserPresets]
            setUserPresets(updatedUserPresets)
          }
          if (hasVault) {
            await saveWorkspaceConfigPatch({
              ...(updatesOwnPreset ? { customPresets: updatedUserPresets } : {}),
              enabledModules: persistedModules,
              layout: { activePresetId: activeId, activeModules: persistedModules },
            })
          }
        }
        return true
      }

      const nextModules = enabled
        ? [...prevModules, shortId]
        : prevModules.filter(
            (moduleId) => moduleId !== shortId && toCanonicalModuleId(moduleId) !== canonicalTarget,
          )
      const nextHeldBack = heldBackPluginsRef.current.filter((entry) => entry !== canonicalTarget)
      const persistedCanonical = Array.from(
        new Set([...nextModules.map(toCanonicalModuleId), ...nextHeldBack]),
      )
      const activeId = presetIdRef.current
      const moduleDefIds = new Set([...(module?.panels ?? []), ...(module?.actions ?? [])])
      const nextPreset = { ...resolve(activeId), activeModules: nextModules }
      const existingUserPresets = presetsRef.current.filter((p) => !p.builtin)
      const updatesOwnPreset = existingUserPresets.some((p) => p.id === activeId)
      const updatedUserPresets = updatesOwnPreset
        ? existingUserPresets.map((p) =>
            p.id === activeId
              ? { ...p, activeModules: persistedCanonical.map(toShortModuleId) }
              : p,
          )
        : existingUserPresets
      try {
        await prepareModuleDeactivation(prevModules, nextModules, ctx)
        if (hasVault) {
          await saveWorkspaceConfigPatch({
            ...(updatesOwnPreset ? { customPresets: updatedUserPresets } : {}),
            enabledModules: persistedCanonical,
            layout: { activePresetId: activeId, activeModules: persistedCanonical },
            moduleSwitch: { id: shortId, enabled },
          })
        }
      } catch (error) {
        console.error("Failed to apply module switch", error)
        return false
      }
      commitModuleLifecycle(prevModules, nextModules, ctx)
      activeModulesRef.current = nextModules
      heldBackPluginsRef.current = nextHeldBack
      if (enabled && (module?.plugin || isDynamicCommunity)) {
        dismissPluginDownloadNotice(canonicalTarget)
      }
      setActiveModules(nextModules)
      if (updatesOwnPreset) {
        presetsRef.current = [...BUILTIN_PRESETS, ...updatedUserPresets]
        setUserPresets(updatedUserPresets)
      }
      await moduleHost.syncWithWorkspace(nextModules, ctx.vault)
      setActivityButtons((current) =>
        enabled
          ? // A module switched on shows its button, even where the preset keeps it hidden. Favorites
            // has a setting of its own for that.
            mergeMissingButtons(current, nextPreset, nextModules).map((button) =>
              button.hidden && button.defId !== "favorites" && moduleDefIds.has(button.defId)
                ? { ...button, hidden: undefined }
                : button,
            )
          : current.filter((button) => !moduleDefIds.has(button.defId)),
      )
      const allowed = contributedDefIds(nextModules)
      setActiveBySide((current) => ({
        left: current.left && allowed.has(current.left) ? current.left : null,
        right: current.right && allowed.has(current.right) ? current.right : null,
      }))
      return true
    },
    [experimental, hasVault, resolve],
  )
  const setModuleEnabled = React.useCallback(
    (
      id: string,
      enabled: boolean,
      ctx: ModuleContext,
      rememberInPreset?: boolean,
    ): Promise<boolean> => {
      const run = () => setModuleEnabledNow(id, enabled, ctx, rememberInPreset)
      const next = toggleChainRef.current.then(run, run)
      // Clean-up only: the caller of this switch gets its failure from `next`; the queue goes on.
      toggleChainRef.current = next.catch(() => {})
      return next
    },
    [setModuleEnabledNow],
  )

  React.useEffect(() => {
    setModuleEnabledRef.current = setModuleEnabled
  }, [setModuleEnabled])

  // The settings window chose a preset (or changed one of the user's own): take it as the running
  // one, with the vault's current list of presets, which only that window may have changed.
  const adoptPreset = React.useCallback(
    async (id: string) => {
      if (hasVault) {
        const userP = (await loadWorkspaceConfig()).customPresets
        presetsRef.current = [...BUILTIN_PRESETS, ...userP]
        setUserPresets(userP)
      }
      presetIdRef.current = id
      setActivePresetId(id)
    },
    [hasVault],
  )

  const importPreset = React.useCallback(
    (text: string, ctx: ModuleContext): ImportResult => {
      const parsed = parsePresetFile(text)
      if (!parsed) return { ok: false, error: i18n.t("presets.parseError") }

      // Never clobber a built-in id.
      let preset = parsed
      if (BUILTIN_PRESETS.some((p) => p.id === preset.id)) {
        preset = { ...preset, id: `${preset.id}-${Date.now()}` }
      }
      setUserPresets((prev) => {
        const next = [...prev.filter((p) => p.id !== preset.id), preset]
        saveWorkspaceConfigPatch({ customPresets: next })
        presetsRef.current = [...BUILTIN_PRESETS, ...next]
        return next
      })
      applyPreset(preset, ctx)
      return { ok: true }
    },
    [applyPreset],
  )

  const exportPreset = React.useCallback((id: string): string | null => {
    const preset = presetsRef.current.find((p) => p.id === id)
    return preset ? serializePreset(preset) : null
  }, [])

  const activePreset = React.useMemo(
    () => presets.find((preset) => preset.id === activePresetId) ?? getPreset(activePresetId),
    [activePresetId, presets],
  )
  const modified = React.useMemo(() => {
    const stored = activePreset.activeModules
      .map(toShortModuleId)
      .filter((id) => availableIds.includes(id))
    const effectiveActive = Array.from(
      new Set([...activeModules, ...heldBackPluginsRef.current.map(toShortModuleId)]),
    )
    // A preset made by the settings window keeps only its modules, so its dock is not compared.
    const storedButtons =
      activePreset.layout.length > 0
        ? visibleLayout({ ...activePreset, activeModules: activeModules })
        : activityButtons
    return (
      presetFingerprint(stored, storedButtons) !==
      presetFingerprint(effectiveActive, activityButtons)
    )
  }, [activePreset, activeModules, activityButtons, availableIds])
  const canSaveActive = !activePreset.builtin && !activePreset.locked

  const savePresetAs = React.useCallback(
    (label: string) => {
      const persistedShort = Array.from(
        new Set([
          ...activeModulesRef.current.map(toShortModuleId),
          ...heldBackPluginsRef.current.map(toShortModuleId),
        ]),
      )
      const preset: Preset = {
        id: `custom-${Date.now()}`,
        label: label.trim(),
        builtin: false,
        locked: false,
        activeModules: persistedShort,
        layout: buttonsRef.current,
        activeBySide: activeBySideRef.current,
      }
      storeUserPresets([...presetsRef.current.filter((p) => !p.builtin), preset])
      presetIdRef.current = preset.id
      setActivePresetId(preset.id)
      if (hasVault)
        void saveWorkspaceActivePreset(preset.id, persistedShort.map(toCanonicalModuleId))
    },
    [hasVault, storeUserPresets],
  )

  const saveActivePreset = React.useCallback(() => {
    const id = presetIdRef.current
    const target = presetsRef.current.find((preset) => preset.id === id)
    if (!target || target.builtin || target.locked) return
    const persistedShort = Array.from(
      new Set([
        ...activeModulesRef.current.map(toShortModuleId),
        ...heldBackPluginsRef.current.map(toShortModuleId),
      ]),
    )
    storeUserPresets(
      presetsRef.current
        .filter((preset) => !preset.builtin)
        .map((preset) =>
          preset.id === id
            ? {
                ...preset,
                activeModules: persistedShort,
                layout: buttonsRef.current,
                activeBySide: activeBySideRef.current,
              }
            : preset,
        ),
    )
  }, [storeUserPresets])

  const resetActivePreset = React.useCallback(
    (ctx: ModuleContext) => applyPreset(resolve(presetIdRef.current), ctx, true),
    [applyPreset, resolve],
  )

  const resetPresetToNow = React.useCallback(
    async (starterId: StarterId, scope: PresetResetScope, ctx: ModuleContext) => {
      const starter = findStarter(starterId)
      const id = presetIdRef.current
      const activeModules = Array.from(
        new Set(
          (scope === "all"
            ? starter.modules
            : [...activeModulesRef.current, ...heldBackPluginsRef.current]
          ).map(toShortModuleId),
        ),
      )
      const next: Preset = {
        ...resolve(id),
        activeModules,
        layout: starterLayout(starterId, activeModules),
        activeBySide: { ...STANDARD_PRESET.activeBySide },
      }
      if (!(await applyPreset(next, ctx, true))) return false
      if (!hasVault) return true
      const own = presetsRef.current
        .filter((preset) => !preset.builtin)
        .map((preset) => (preset.id === id ? next : preset))
      presetsRef.current = [...BUILTIN_PRESETS, ...own]
      setUserPresets(own)
      await saveWorkspaceConfigPatch({
        customPresets: own,
        ...(scope === "all"
          ? {
              enabledModules: activeModules.map(toCanonicalModuleId),
              profile: { id: starter.profile, catalogRevision: STANDARD_CATALOG_REVISION },
            }
          : {}),
      })
      if (scope === "all" && isPackagedPluginInstall()) {
        for (const pluginId of heldBackPluginsRef.current) {
          maybeNotifyPluginNeedsDownload(pluginId, {
            onInstalled: () => {
              void setModuleEnabledRef.current?.(toShortModuleId(pluginId), true, ctx)
            },
          })
        }
      }
      return true
    },
    [applyPreset, hasVault, resolve],
  )
  // Waits for the module switches before it, as they wait for each other.
  const resetPresetTo = React.useCallback(
    (starterId: StarterId, scope: PresetResetScope, ctx: ModuleContext): Promise<boolean> => {
      const run = () => resetPresetToNow(starterId, scope, ctx)
      const next = toggleChainRef.current.then(run, run)
      // The caller gets `next` and its failure; the chain only must not stop at it.
      toggleChainRef.current = next.catch(() => {})
      return next
    },
    [resetPresetToNow],
  )

  return {
    modified,
    canSaveActive,
    resetPresetTo,
    savePresetAs,
    saveActivePreset,
    resetActivePreset,
    activityButtons,
    setActivityButtons,
    activeBySide,
    setActiveBySide,
    activePresetId,
    activeModules,
    presets,
    panelScope,
    setPanelScope,
    setModuleEnabled,
    switchPreset,
    adoptPreset,
    importPreset,
    exportPreset,
  }
}
