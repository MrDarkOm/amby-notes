import { PluginRoot } from "@/lib/modules/host/plugin-root"
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ComponentType } from "react"
import { useTranslation } from "react-i18next"
import { Check, Download, ExternalLink, Info, RefreshCw, Search, Store, Trash2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Badge, EmptyState } from "@/components/ui/primitives"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Switch } from "@/components/ui/switch"
import { Input } from "@/components/ui/input"
import { adoptAsyncDisposer } from "@/lib/async-disposable"
import { getCurrentAppVersion } from "@/lib/app-updater"
import type { CommunityInstallResult } from "@/lib/bindings"
import { confirm } from "@/lib/confirm"
import { confirmations } from "@/lib/confirmations"
import { loadGlobalModulesRegistry, uninstallBundledPlugin } from "@/lib/modules/global-registry"
import { listDevCommunityPlugins } from "@/lib/modules/host/dev-plugin-sources"
import { getNeedsDownloadPluginIds, getReadyInstalledModuleIds } from "@/lib/modules/plugin-state"
import { dismissPluginDownloadNotice } from "@/lib/modules/host/plugin-download-notice"
import { installCommunityPluginFromGithub } from "@/lib/modules/package-manager/community-install"
import { isPackagedPluginInstall } from "@/lib/modules/package-manager/controls"
import { reportInstallFailure } from "@/lib/modules/package-manager/install-errors"
import { uninstallModule } from "@/lib/modules/package-manager/installer"
import {
  BUILTIN_PLUGIN_REGISTRY_SNAPSHOT,
  PLUGIN_REGISTRY_README_URL,
  loadResolvedCommunityStorePlugins,
  loadResolvedStorePlugins,
} from "@/lib/modules/package-manager/registry"
import {
  applyPluginUpdate,
  checkGithubPluginUpdates,
  getStorePluginUpdate,
  type PluginUpdate,
} from "@/lib/modules/package-manager/plugin-updates"
import type { ResolvedStorePlugin } from "@/lib/modules/package-manager/types"
import {
  isBuiltinModuleId,
  isReservedBuiltinPackageId,
  toCanonicalModuleId,
  toShortModuleId,
  type InstalledModule,
} from "@/lib/modules/types"
import i18n from "@/lib/i18n"
import { errorType, logger } from "@/lib/logger"
import { moduleHost, useModuleSettingsComponent } from "@/lib/modules/host/module-host"
import {
  DevelopmentPluginError,
  connectDevelopmentPlugin,
  developmentPluginsSupported,
  disconnectDevelopmentPlugin,
  listDevelopmentPlugins,
  onDevelopmentPluginsChanged,
  openWebAddress,
  pickDevelopmentPlugin,
  reloadDevelopmentPlugin,
  type DevelopmentPlugin,
} from "@/lib/storage"
import { loadWorkspaceConfig } from "../app-config"
import { MODULE_REGISTRY, findModule, type ModuleDef } from "../modules"
import { NoticeLine } from "../notices/notice-line"
import { useSettingsStore } from "../use-settings-store"
import {
  ModuleSettingsIcon,
  ModuleMessage,
  ModuleSettingsLayout,
  ModuleSettingsList,
} from "./module-settings-layout"
import { AddCommunityPluginDialog } from "./settings-community-plugin-dialog"
import { installPluginPackage } from "@/lib/modules/package-manager/install-plugin-package"

const PLUGINS = MODULE_REGISTRY.filter((module) => module.plugin)

const INITIAL_STORE_PLUGINS: ResolvedStorePlugin[] = BUILTIN_PLUGIN_REGISTRY_SNAPSHOT.map(
  (entry) => ({
    entry,
    compatibleVersion: null,
    downloadUrl: null,
    latestManifest: null,
    offline: true,
  }),
)

function isCommunityInstalledEntry(canonicalId: string, entry: InstalledModule): boolean {
  if (entry.trust === "community") return true
  // Built-in and retired built-in modules (sync became part of the app) are never third-party plugins.
  if (isReservedBuiltinPackageId(canonicalId)) return false
  return !findModule(canonicalId)
}

function communityModuleDef(entry: { id: string; name?: string; description?: string }): ModuleDef {
  return {
    id: entry.id,
    labelKey: entry.name || entry.id,
    descriptionKey: entry.description ?? "",
    status: "ready",
    plugin: true,
    manifest: { permissions: [] },
  }
}

export type ChangeModuleEnabled = (
  id: string,
  enabled: boolean,
  rememberInPreset?: boolean,
) => void | boolean | Promise<void | boolean>

export function PluginsTab({
  activeModules,
  onModuleEnabledChange,
  selectedId,
  onSelectedChange,
}: {
  activeModules: string[]
  onModuleEnabledChange: ChangeModuleEnabled
  selectedId: string
  onSelectedChange: (id: string) => void
}) {
  const { t } = useTranslation()
  const thirdPartyPluginsEnabled = useSettingsStore((s) => s.prefs.thirdPartyPluginsEnabled)
  const pluginAutoUpdate = useSettingsStore((s) => s.prefs.pluginAutoUpdate)
  const pluginSafeMode = useSettingsStore((s) => s.prefs.pluginSafeMode)
  const setPrefs = useSettingsStore((s) => s.setPrefs)
  const developerMode = useSettingsStore((s) => s.prefs.pluginDeveloperMode)
  const supportsDevelopment = developmentPluginsSupported()
  const [developmentPlugins, setDevelopmentPlugins] = useState<DevelopmentPlugin[]>([])
  const [developmentError, setDevelopmentError] = useState("")
  const developmentById = useMemo(
    () => new Map((developerMode ? developmentPlugins : []).map((plugin) => [plugin.id, plugin])),
    [developerMode, developmentPlugins],
  )

  const [installed, setInstalled] = useState<Set<string> | null>(null)
  const [installedVersions, setInstalledVersions] = useState<Record<string, string>>({})
  const [communityEntries, setCommunityEntries] = useState<Record<string, InstalledModule>>({})
  const [githubUpdates, setGithubUpdates] = useState<PluginUpdate[]>([])
  const [checkResult, setCheckResult] = useState<{
    updates: PluginUpdate[]
    incomplete: boolean
  } | null>(null)
  const [checking, setChecking] = useState(false)
  const storeRequest = useRef(0)
  const githubRequest = useRef(0)
  const [needsDownload, setNeedsDownload] = useState<Set<string>>(new Set())
  const [registeredIds, setRegisteredIds] = useState<Set<string>>(new Set())
  const [storePlugins, setStorePlugins] = useState<ResolvedStorePlugin[]>(INITIAL_STORE_PLUGINS)
  const [storeCommunityPlugins, setStoreCommunityPlugins] = useState<ResolvedStorePlugin[]>([])
  const [officialOnly, setOfficialOnly] = useState(false)
  const [search, setSearch] = useState("")
  const [busy, setBusy] = useState(false)
  const [installingId, setInstallingId] = useState<string | null>(null)
  const [updatingId, setUpdatingId] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [storeError, setStoreError] = useState("")
  const [storeOpen, setStoreOpen] = useState(false)
  const [loadedSettings, setLoadedSettings] = useState<Record<string, ComponentType>>({})

  const entries = useMemo(() => {
    const official = PLUGINS.filter((plugin) => {
      const canonicalId = toCanonicalModuleId(plugin.id)
      return installed?.has(canonicalId) || needsDownload.has(canonicalId)
    })
    const community = Object.values(communityEntries)
      .filter((entry) => installed?.has(toCanonicalModuleId(entry.id)))
      .sort((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id))
      .map(communityModuleDef)
    return [
      ...official,
      ...community.filter(({ id }) => !developmentById.has(id)),
      ...Array.from(developmentById.values(), communityModuleDef),
    ]
  }, [communityEntries, developmentById, installed, needsDownload])

  const selected = entries.find((plugin) => plugin.id === selectedId) ?? entries[0]
  const selectedCanonicalId = selected ? toCanonicalModuleId(selected.id) : null
  const selectedDevelopment = developmentById.get(selectedCanonicalId ?? "")
  const selectedCommunity = selectedCanonicalId
    ? (communityEntries[selectedCanonicalId] ?? null)
    : null
  const registeredSettings = useModuleSettingsComponent(selectedCanonicalId)
  const selectedNeedsDownload = Boolean(
    selectedCanonicalId && needsDownload.has(selectedCanonicalId),
  )
  const selectedEnabled =
    !selectedNeedsDownload &&
    (!selectedCommunity || thirdPartyPluginsEnabled) &&
    activeModules.some(
      (id) =>
        id === selected?.id ||
        toShortModuleId(id) === selected?.id ||
        (selectedCanonicalId !== null && toCanonicalModuleId(id) === selectedCanonicalId),
    )
  const SelectedSettings = selectedCanonicalId
    ? (registeredSettings ?? loadedSettings[selectedCanonicalId] ?? null)
    : null

  const labelForPlugin = useCallback(
    (plugin: ModuleDef) => {
      const canonicalId = toCanonicalModuleId(plugin.id)
      const dev = developmentById.get(canonicalId)
      if (dev) return dev.name
      const comm = communityEntries[canonicalId]
      if (comm) return comm.name || comm.id
      return t(plugin.labelKey)
    },
    [communityEntries, developmentById, t],
  )

  const refreshStore = useCallback(async (isCancelled?: () => boolean) => {
    const request = ++storeRequest.current
    const current = () => request === storeRequest.current && !isCancelled?.()
    const appVersion = await getCurrentAppVersion()
    let official: ResolvedStorePlugin[] = []
    let incomplete = false
    try {
      const { plugins } = await loadResolvedStorePlugins(appVersion)
      official = plugins
      if (current()) setStorePlugins(plugins.length ? plugins : INITIAL_STORE_PLUGINS)
    } catch (failure) {
      // Keep the available catalog entries if refreshing fails.
      incomplete = true
      logger.info("modules.registry_fetch_failed", { errorType: errorType(failure) })
    }

    const officialIds = new Set(
      [...BUILTIN_PLUGIN_REGISTRY_SNAPSHOT, ...official.map(({ entry }) => entry)].map((entry) =>
        toCanonicalModuleId(entry.id),
      ),
    )
    try {
      const { plugins } = await loadResolvedCommunityStorePlugins(appVersion, { officialIds })
      if (current()) setStoreCommunityPlugins(plugins)
    } catch (failure) {
      // Keep installed plugins and existing Browse entries available offline.
      logger.info("modules.registry_fetch_failed", { errorType: errorType(failure) })
    }
    return { official, incomplete }
  }, [])

  useEffect(() => {
    let cancelled = false
    void refreshStore(() => cancelled)
    return () => {
      cancelled = true
    }
  }, [refreshStore])

  const refreshGithub = useCallback(
    async (isCancelled?: () => boolean) => {
      const request = ++githubRequest.current
      const result = await checkGithubPluginUpdates(Object.values(communityEntries))
      if (request === githubRequest.current && !isCancelled?.()) setGithubUpdates(result.updates)
      return result
    },
    [communityEntries],
  )

  useEffect(() => {
    let cancelled = false
    void refreshGithub(() => cancelled)
    return () => {
      cancelled = true
    }
  }, [refreshGithub])

  const checkForUpdates = async () => {
    setChecking(true)
    setCheckResult(null)
    try {
      const [store, github] = await Promise.all([refreshStore(), refreshGithub()])
      const updates = new Map<string, PluginUpdate>(
        github.updates.map((update) => [update.id, update]),
      )
      const checkedIds = new Set<string>()
      for (const resolved of store.official) {
        const id = toCanonicalModuleId(resolved.entry.id)
        if (!installed?.has(id) || developmentById.has(id)) continue
        if (!resolved.offline) checkedIds.add(id)
        const update = getStorePluginUpdate(resolved, installedVersions[id])
        if (update) updates.set(id, update)
      }
      const missingOfficial = [...(installed ?? [])].some(
        (id) =>
          !isBuiltinModuleId(id) &&
          !communityEntries[id] &&
          !developmentById.has(id) &&
          !checkedIds.has(id),
      )
      setCheckResult({
        updates: [...updates.values()].filter(({ id }) => !developmentById.has(id)),
        incomplete: github.incomplete || missingOfficial || store.incomplete,
      })
    } catch (failure) {
      logger.info("modules.plugin_update_check_failed", { errorType: errorType(failure) })
      setCheckResult({ updates: [], incomplete: true })
    } finally {
      setChecking(false)
    }
  }

  useEffect(() => {
    if (!selectedCanonicalId || !selectedEnabled || selectedDevelopment) return
    let active = true
    const registerSettingsResources = (
      resources: Readonly<Record<string, Record<string, unknown>>> | undefined,
    ) => {
      if (!resources) return
      for (const [lang, bundle] of Object.entries(resources)) {
        if (!i18n.hasResourceBundle(lang, selectedCanonicalId)) {
          i18n.addResourceBundle(lang, selectedCanonicalId, bundle, true, true)
        }
      }
    }
    const existing = moduleHost.getModuleDefinition(selectedCanonicalId)
    if (existing) {
      registerSettingsResources(existing.resources)
      if (SelectedSettings) return
    }
    void moduleHost.loadInstalledModule(selectedCanonicalId).then((def) => {
      if (!active || !def) return
      registerSettingsResources(def.resources)
      if (def.settings) {
        const SettingsComponent = def.settings
        setLoadedSettings((current) => ({ ...current, [selectedCanonicalId]: SettingsComponent }))
      }
    })
    return () => {
      active = false
    }
  }, [selectedCanonicalId, selectedDevelopment, selectedEnabled, SelectedSettings])

  useEffect(() => {
    let current = true
    const packaged = isPackagedPluginInstall()
    const workspacePromise = packaged
      ? loadWorkspaceConfig().catch(() => {
          // No open vault or unreadable workspace config: fall back to the global registry alone.
          return null
        })
      : Promise.resolve(null)

    void Promise.all([
      loadGlobalModulesRegistry(),
      workspacePromise,
      listDevCommunityPlugins(),
    ]).then(
      ([registry, wsConfig, devPlugins]) => {
        if (!current) return
        const ready = getReadyInstalledModuleIds(registry, packaged)
        const pending = getNeedsDownloadPluginIds(registry, packaged)
        const versions: Record<string, string> = {}
        const communities: Record<string, InstalledModule> = {}
        for (const [id, entry] of Object.entries(registry.installed ?? {})) {
          const canonicalId = toCanonicalModuleId(id)
          if (entry?.activeVersion) {
            versions[canonicalId] = entry.activeVersion
          }
          if (entry && isCommunityInstalledEntry(canonicalId, entry)) {
            communities[canonicalId] = { ...entry, id: canonicalId }
          }
        }
        for (const { id, name, version, author } of devPlugins) {
          ready.add(id)
          if (Object.prototype.hasOwnProperty.call(communities, id)) continue
          communities[id] = {
            id,
            name,
            author,
            version: version ?? "",
            activeVersion: version ?? "",
            signatureStatus: "unsigned",
            source: "builtin",
            trust: "community",
            installedAt: 0,
          }
        }
        if (packaged && wsConfig?.enabledModules) {
          for (const id of wsConfig.enabledModules) {
            const canonicalId = toCanonicalModuleId(id)
            if (PLUGINS.some((plugin) => toCanonicalModuleId(plugin.id) === canonicalId)) {
              if (!ready.has(canonicalId)) pending.add(canonicalId)
            }
          }
        }
        setInstalled(ready)
        setInstalledVersions(versions)
        setCommunityEntries(communities)
        setNeedsDownload(pending)
        setRegisteredIds(new Set(Object.keys(registry.installed ?? {}).map(toCanonicalModuleId)))
      },
      (failure: unknown) => {
        logger.warn("modules.registry_load_failed", { errorType: errorType(failure) })
        if (current) setError(t("settings.plugins.loadFailed"))
      },
    )
    return () => {
      current = false
    }
  }, [t])

  const run = async (operation: () => Promise<void>, failureText: string, showError = setError) => {
    setBusy(true)
    showError("")
    try {
      await operation()
    } catch (failure) {
      logger.warn("modules.plugin_change_failed", { errorType: errorType(failure) })
      showError(failureText)
    } finally {
      setBusy(false)
    }
  }

  const toggle = async (plugin: ModuleDef, enabled: boolean, rememberInPreset?: boolean) => {
    if ((await onModuleEnabledChange(plugin.id, enabled, rememberInPreset)) === false) {
      throw new Error("Plugin activation change rejected")
    }
  }

  useEffect(() => {
    if (!supportsDevelopment || !developerMode) return
    let cancelled = false
    const refresh = (id: string | null) => {
      if (id !== null) return
      void listDevelopmentPlugins().then(
        ({ plugins }) => {
          if (!cancelled) setDevelopmentPlugins(plugins)
        },
        () => {
          if (!cancelled) setDevelopmentError(t("settings.plugins.developmentListFailed"))
        },
      )
    }
    const dispose = adoptAsyncDisposer(
      onDevelopmentPluginsChanged(refresh).then((unlisten) => {
        if (!cancelled) refresh(null)
        return unlisten
      }),
      () => refresh(null),
    )
    return () => {
      cancelled = true
      dispose()
    }
  }, [developerMode, supportsDevelopment, t])

  const toggleDeveloperMode = (enabled: boolean) =>
    run(
      () => setPrefs({ pluginDeveloperMode: enabled }),
      t("settings.plugins.toggleFailed"),
      setDevelopmentError,
    )

  const loadDevelopmentFolder = async () => {
    setBusy(true)
    setDevelopmentError("")
    try {
      const selection = await pickDevelopmentPlugin()
      if (!selection) return
      const { plugin, token } = selection
      if (!(await confirm(confirmations.installCommunityPlugin(plugin)))) return
      await connectDevelopmentPlugin(token)
      setDevelopmentPlugins((await listDevelopmentPlugins()).plugins)
      onSelectedChange(plugin.id)
    } catch (failure) {
      const code = failure instanceof DevelopmentPluginError ? failure.code : "UNKNOWN"
      logger.warn("modules.development_plugin_connect_failed", { code })
      setDevelopmentError(
        code === "ALREADY_CONNECTED"
          ? t("settings.plugins.developmentAlreadyConnected")
          : t("settings.plugins.developmentFolderFailed"),
      )
    } finally {
      setBusy(false)
    }
  }

  /** Third-party plugins run only after the user agrees once to the trust warning. */
  const allowThirdPartyPlugins = async (): Promise<boolean> => {
    if (thirdPartyPluginsEnabled) return true
    if (!(await confirm(confirmations.enableThirdPartyPlugins()))) return false
    await setPrefs({ thirdPartyPluginsEnabled: true })
    return true
  }

  const toggleThirdPartyGlobal = async () => {
    await run(async () => {
      await allowThirdPartyPlugins()
    }, t("settings.plugins.toggleFailed"))
  }

  const install = async (
    pluginId: string,
    showError: (text: string) => void = setStoreError,
    resolved?: ResolvedStorePlugin,
  ) => {
    const canonicalId = toCanonicalModuleId(pluginId)
    const localPlugin = findModule(canonicalId)
    setBusy(true)
    setInstallingId(canonicalId)
    showError("")
    try {
      const outcome = await installPluginPackage(canonicalId, { resolved })
      if (!outcome.ok) {
        showError(outcome.errorText)
        return
      }
      setCheckResult(null)
      setInstalled((current) => new Set([...(current ?? []), canonicalId]))
      setRegisteredIds((current) => new Set([...current, canonicalId]))
      if (outcome.installedVersion) {
        setInstalledVersions((current) => ({
          ...current,
          [canonicalId]: outcome.installedVersion!,
        }))
      }
      setNeedsDownload((current) => {
        const next = new Set(current)
        next.delete(canonicalId)
        return next
      })
      dismissPluginDownloadNotice(canonicalId)
      if (localPlugin) {
        onSelectedChange(localPlugin.id)
        try {
          await toggle(localPlugin, true, true)
        } catch (failure) {
          logger.warn("modules.plugin_change_failed", { errorType: errorType(failure) })
          showError(t("settings.plugins.enableAfterInstallFailed"))
        }
      }
    } finally {
      setInstallingId(null)
      setBusy(false)
    }
  }

  const handleCommunityInstalled = async (result: CommunityInstallResult) => {
    const canonicalId = toCanonicalModuleId(result.moduleId)
    const isCommunity = result.trust !== "official"
    const source = (
      result.source === "zip" ||
      result.source === "amby-pkg" ||
      result.source === "catalog" ||
      result.source.startsWith("github:")
        ? result.source
        : "sideload"
    ) as InstalledModule["source"]

    const installedEntry: InstalledModule = {
      id: canonicalId,
      version: result.version,
      activeVersion: result.version,
      signatureStatus: isCommunity ? "unsigned" : "signed",
      source,
      trust: isCommunity ? "community" : "official",
      name: result.name,
      author: result.author,
      description: result.description,
      ...(result.authorUrl ? { authorUrl: result.authorUrl } : {}),
      installedAt: Date.now(),
      lastUsedAt: Date.now(),
    }

    setCheckResult(null)
    setInstalled((current) => new Set([...(current ?? []), canonicalId]))
    setRegisteredIds((current) => new Set([...current, canonicalId]))
    setInstalledVersions((current) => ({ ...current, [canonicalId]: result.version }))
    if (isCommunity) {
      setCommunityEntries((current) => ({ ...current, [canonicalId]: installedEntry }))
    }
    setNeedsDownload((current) => {
      const next = new Set(current)
      next.delete(canonicalId)
      return next
    })
    dismissPluginDownloadNotice(canonicalId)

    const localPlugin = findModule(canonicalId)
    const targetDef = localPlugin ?? communityModuleDef(installedEntry)
    onSelectedChange(targetDef.id)

    let shouldEnable = true
    if (isCommunity && !thirdPartyPluginsEnabled) {
      const turnOn = await confirm(confirmations.enableThirdPartyPlugins())
      if (turnOn) {
        try {
          await setPrefs({ thirdPartyPluginsEnabled: true })
        } catch (failure) {
          logger.warn("modules.plugin_change_failed", { errorType: errorType(failure) })
          setError(t("settings.plugins.enableAfterInstallFailed"))
          return
        }
      } else {
        shouldEnable = false
      }
    }

    if (shouldEnable) {
      try {
        await toggle(targetDef, true, true)
      } catch (failure) {
        logger.warn("modules.plugin_change_failed", { errorType: errorType(failure) })
        setError(t("settings.plugins.enableAfterInstallFailed"))
      }
    }
  }

  const update = async (target: PluginUpdate, showError = setError) => {
    const { id } = target
    setBusy(true)
    setUpdatingId(id)
    showError("")
    try {
      const outcome = await applyPluginUpdate(target)
      if (!outcome.ok) {
        showError(outcome.errorText)
        return
      }
      setInstalledVersions((current) => ({ ...current, [id]: outcome.version }))
      const community = outcome.community
      if (community) {
        setCommunityEntries((current) => {
          const previous = current[id]
          if (!previous) return current
          return {
            ...current,
            [id]: {
              ...previous,
              version: outcome.version,
              activeVersion: outcome.version,
              name: community.name,
              author: community.author,
              description: community.description,
              ...(community.authorUrl ? { authorUrl: community.authorUrl } : {}),
            },
          }
        })
        setGithubUpdates((current) => current.filter((candidate) => candidate.id !== id))
      }
      setCheckResult(
        (current) =>
          current && {
            ...current,
            updates: current.updates.filter((candidate) => candidate.id !== id),
          },
      )
    } finally {
      setUpdatingId(null)
      setBusy(false)
    }
  }

  const installCommunityFromStore = async (resolved: ResolvedStorePlugin) => {
    const version = resolved.compatibleVersion?.version
    if (!version) return
    const canonicalId = toCanonicalModuleId(resolved.entry.id)
    setStoreError("")
    const accepted = await confirm(
      confirmations.installCommunityPlugin({
        name: resolved.latestManifest?.name || resolved.entry.name,
        author: resolved.latestManifest?.author || resolved.entry.author,
      }),
    )
    if (!accepted) return

    setBusy(true)
    setInstallingId(canonicalId)
    try {
      const outcome = await installCommunityPluginFromGithub(resolved.entry.repo, version)
      if (!outcome.ok) {
        setStoreError(reportInstallFailure(outcome.errorCode, outcome.detail))
        return
      }
      await handleCommunityInstalled(outcome.installed)
    } catch (failure) {
      setStoreError(reportInstallFailure(failure))
    } finally {
      setInstallingId(null)
      setBusy(false)
    }
  }

  const remove = async (plugin: ModuleDef) => {
    const displayName = labelForPlugin(plugin)
    if (!(await confirm(confirmations.removePlugin({ name: displayName })))) return
    const canonicalId = toCanonicalModuleId(plugin.id)
    const isCommunity = Boolean(communityEntries[canonicalId])
    setBusy(true)
    setError("")
    try {
      const wasEnabled = activeModules.some(
        (id) =>
          id === plugin.id ||
          toShortModuleId(id) === plugin.id ||
          toCanonicalModuleId(id) === canonicalId,
      )
      const isRegistered = registeredIds.has(canonicalId)
      if (wasEnabled) {
        await toggle(plugin, false)
      }
      try {
        if (isCommunity || isPackagedPluginInstall()) {
          if (isRegistered) {
            const outcome = await uninstallModule(canonicalId)
            if (!outcome.success) {
              if (wasEnabled) await toggle(plugin, true)
              setError(reportInstallFailure(outcome.errorCode, outcome.error))
              return
            }
          }
        } else if (!(await uninstallBundledPlugin(plugin.id))) {
          throw new Error("Unknown bundled plugin")
        }
      } catch (failure) {
        if (wasEnabled) await toggle(plugin, true)
        throw failure
      }
      setInstalled((current) => {
        const next = new Set(current)
        next.delete(canonicalId)
        return next
      })
      setInstalledVersions((current) => {
        const next = { ...current }
        delete next[canonicalId]
        return next
      })
      setCommunityEntries((current) => {
        const next = { ...current }
        delete next[canonicalId]
        return next
      })
      setGithubUpdates((current) => current.filter((candidate) => candidate.id !== canonicalId))
      setCheckResult(null)
      setRegisteredIds((current) => {
        const next = new Set(current)
        next.delete(canonicalId)
        return next
      })
      setNeedsDownload((current) => {
        const next = new Set(current)
        next.delete(canonicalId)
        return next
      })
    } catch (failure) {
      logger.warn("modules.plugin_change_failed", { errorType: errorType(failure) })
      setError(t("settings.plugins.removeFailed"))
    } finally {
      setBusy(false)
    }
  }

  const selectedVersion = selectedCanonicalId
    ? installedVersions[selectedCanonicalId] || selectedCommunity?.activeVersion
    : undefined
  const selectedStorePlugin = storePlugins.find(
    ({ entry }) => toCanonicalModuleId(entry.id) === selectedCanonicalId,
  )
  const selectedUpdate = selectedCommunity
    ? githubUpdates.find(({ id }) => id === selectedCanonicalId)
    : selectedStorePlugin && !selectedNeedsDownload
      ? getStorePluginUpdate(selectedStorePlugin, selectedVersion)
      : null
  const selectedGithubRepo =
    selectedCommunity && selectedCommunity.source.startsWith("github:")
      ? selectedCommunity.source.slice("github:".length)
      : null

  const query = search.trim().toLocaleLowerCase()
  const browseEntries = [
    ...storePlugins.map((resolved) => ({ resolved, community: false })),
    ...(officialOnly
      ? []
      : storeCommunityPlugins.map((resolved) => ({ resolved, community: true }))),
  ].flatMap(({ resolved, community }) => {
    const { entry } = resolved
    const localPlugin = community ? null : findModule(entry.id)
    const name = localPlugin ? t(localPlugin.labelKey) : entry.name
    const description = localPlugin ? t(localPlugin.descriptionKey) : entry.description
    const matches = [name, description, entry.author, entry.repo].some((value) =>
      value?.toLocaleLowerCase().includes(query),
    )
    return matches ? [{ resolved, community, localPlugin, name, description }] : []
  })
  const checkMessage = checkResult
    ? checkResult.updates.length > 0
      ? t("settings.plugins.updatesFound", { count: checkResult.updates.length })
      : checkResult.incomplete
        ? null
        : t("settings.plugins.upToDate")
    : null

  return (
    <ModuleSettingsLayout
      controls={
        <div className="space-y-2 px-1 pb-3">
          <div className="flex items-center gap-1.5">
            <Dialog
              open={storeOpen}
              onOpenChange={(open) => {
                if (busy || (open && checking)) return
                setStoreOpen(open)
                setStoreError("")
                if (open) {
                  void refreshStore()
                } else {
                  setOfficialOnly(false)
                  setSearch("")
                }
              }}
            >
              <DialogTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="min-w-0 flex-1 justify-start"
                  disabled={busy || checking || !installed}
                >
                  <Store className="size-4" />
                  <span className="truncate">{t("settings.plugins.store")}</span>
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-lg gap-3">
                <DialogHeader>
                  <DialogTitle>{t("settings.plugins.store")}</DialogTitle>
                  <DialogDescription className="sr-only">
                    {t("settings.plugins.storeDescription")}
                  </DialogDescription>
                </DialogHeader>
                <div className="flex items-center gap-2">
                  <div className="relative min-w-0 flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-muted" />
                    <Input
                      type="search"
                      className="amby-inset-icon-input h-8 pl-8 text-xs md:text-xs"
                      value={search}
                      onChange={(event) => setSearch(event.currentTarget.value)}
                      aria-label={t("settings.plugins.search")}
                      placeholder={t("settings.plugins.search")}
                    />
                  </div>
                  <div
                    role="group"
                    aria-label={t("settings.plugins.filterLabel")}
                    className="flex h-8 shrink-0 items-center rounded-md bg-surface-sunken p-0.5"
                  >
                    {([false, true] as const).map((official) => (
                      <Button
                        key={String(official)}
                        type="button"
                        variant={null}
                        size={null}
                        aria-pressed={officialOnly === official}
                        className={cn(
                          "h-full rounded-[5px] px-2.5 text-xs text-fg-muted outline-none hover:text-fg focus-visible:ring-1 focus-visible:ring-fg/30",
                          officialOnly === official && "bg-surface-raised text-fg shadow-1",
                        )}
                        onClick={() => setOfficialOnly(official)}
                      >
                        {t(
                          official ? "settings.plugins.officialOnly" : "settings.plugins.filterAll",
                        )}
                      </Button>
                    ))}
                  </div>
                </div>
                {browseEntries.length > 0 ? (
                  <ul className="max-h-96 divide-y divide-line overflow-y-auto rounded-lg border border-line">
                    {browseEntries.map(
                      ({ resolved, community, localPlugin, name, description }) => {
                        const { entry } = resolved
                        const id = toCanonicalModuleId(entry.id)
                        const isInstalled = Boolean(installed?.has(id))
                        const installedVersion = isInstalled ? installedVersions[id] : undefined
                        const version = resolved.compatibleVersion?.version
                        const target = getStorePluginUpdate(resolved, installedVersion, community)
                        const incompatible = !resolved.offline && !version && !isInstalled
                        const displayVersion = version ?? installedVersion
                        const current = isInstalled && !target
                        const label =
                          updatingId === id
                            ? "updating"
                            : installingId === id
                              ? "installing"
                              : target
                                ? "update"
                                : current
                                  ? "installed"
                                  : needsDownload.has(id)
                                    ? "download"
                                    : incompatible
                                      ? "incompatible"
                                      : "install"

                        return (
                          <li key={id} className="flex items-start gap-3 px-3 py-3">
                            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-surface-sunken text-fg-muted">
                              {localPlugin ? (
                                <ModuleSettingsIcon id={localPlugin.id} className="size-4" />
                              ) : (
                                <Store className="size-4" />
                              )}
                            </span>
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="text-ui font-medium text-fg">{name}</p>
                                <Badge className="rounded px-1.5 text-3xs">
                                  {t(
                                    community
                                      ? "settings.plugins.thirdPartyBadge"
                                      : "settings.plugins.officialBadge",
                                  )}
                                </Badge>
                              </div>
                              <p className="text-2xs text-fg-muted">
                                {displayVersion
                                  ? t("settings.plugins.storeMetadata", {
                                      author: entry.author,
                                      version: displayVersion,
                                    })
                                  : entry.author}
                              </p>
                              {description && (
                                <p className="line-clamp-2 pt-0.5 text-xs text-fg-muted">
                                  {description}
                                </p>
                              )}
                              {community && (
                                <Button
                                  variant="link"
                                  size={null}
                                  type="button"
                                  className="min-w-0 max-w-full shrink gap-1 text-2xs font-normal"
                                  onClick={() =>
                                    void openWebAddress(`https://github.com/${entry.repo}`)
                                  }
                                >
                                  <span className="truncate">{entry.repo}</span>
                                  <ExternalLink className="size-3 shrink-0" />
                                </Button>
                              )}
                            </div>
                            <Button
                              variant={
                                target ? "default" : current || incompatible ? "ghost" : "outline"
                              }
                              size="sm"
                              className="shrink-0"
                              disabled={busy || current || incompatible || (community && !version)}
                              onClick={() => {
                                if (target) void update(target, setStoreError)
                                else if (community) void installCommunityFromStore(resolved)
                                else void install(id, setStoreError, resolved)
                              }}
                            >
                              {label === "install" || label === "download" ? (
                                <Download className="size-3.5" />
                              ) : current ? (
                                <Check className="size-3.5" />
                              ) : null}
                              {t(`settings.plugins.${label}`)}
                            </Button>
                          </li>
                        )
                      },
                    )}
                  </ul>
                ) : (
                  <EmptyState title={t("settings.plugins.noSearchResults")} />
                )}
                {!query && !officialOnly && storeCommunityPlugins.length === 0 && (
                  <p className="flex flex-wrap items-center gap-x-1.5 px-1 text-xs text-fg-muted">
                    <span>{t("settings.plugins.storeCommunityEmptyTitle")}</span>
                    <span aria-hidden="true">·</span>
                    <Button
                      variant="link"
                      size={null}
                      type="button"
                      className="h-auto gap-1 text-xs font-normal"
                      onClick={() => void openWebAddress(PLUGIN_REGISTRY_README_URL)}
                    >
                      {t("settings.plugins.storeCommunitySubmitLink")}
                      <ExternalLink className="size-3" />
                    </Button>
                  </p>
                )}
                {storeError && <NoticeLine text={storeError} />}
              </DialogContent>
            </Dialog>

            <AddCommunityPluginDialog
              disabled={busy || checking || !installed}
              onInstalled={handleCommunityInstalled}
            />

            <Button
              variant="outline"
              size="icon-sm"
              className="shrink-0"
              disabled={busy || checking || !installed}
              aria-label={t(
                checking ? "settings.plugins.checkingUpdates" : "settings.plugins.checkUpdates",
              )}
              data-amby-tooltip={t("settings.plugins.checkUpdates")}
              onClick={() => void checkForUpdates()}
            >
              <RefreshCw className={cn("size-4", checking && "animate-spin")} />
            </Button>
          </div>
          {(checkMessage || checkResult?.incomplete) && (
            <p className="px-1 text-xs text-fg-muted" role="status">
              {checkMessage}
              {checkResult?.incomplete && (
                <span className="block">{t("settings.plugins.checkIncomplete")}</span>
              )}
            </p>
          )}
          {pluginSafeMode && (
            <p className="px-1 text-xs text-fg-muted">{t("settings.plugins.safeModeOn")}</p>
          )}
          {installed && entries.length === 0 && (
            <p className="px-1 text-xs text-fg-muted">{t("settings.plugins.empty")}</p>
          )}
          {error && !selected && <NoticeLine text={error} />}
        </div>
      }
      list={
        <ModuleSettingsList
          entries={entries}
          activeModules={activeModules}
          selectedId={selected?.id}
          onSelectedChange={onSelectedChange}
          onToggle={(plugin, enabled) =>
            void run(async () => {
              const community = Boolean(communityEntries[toCanonicalModuleId(plugin.id)])
              if (enabled && community && !(await allowThirdPartyPlugins())) return
              await toggle(plugin, enabled, true)
            }, t("settings.plugins.toggleFailed"))
          }
          busy={busy}
          itemLabel={labelForPlugin}
          itemBadge={(plugin) =>
            developmentById.has(toCanonicalModuleId(plugin.id))
              ? t("settings.plugins.developmentBadge")
              : communityEntries[toCanonicalModuleId(plugin.id)]
                ? t("settings.plugins.thirdPartyBadge")
                : null
          }
          itemToggleHidden={(plugin) => developmentById.has(toCanonicalModuleId(plugin.id))}
          itemDisabled={() => pluginSafeMode}
          itemStatus={(plugin) =>
            needsDownload.has(toCanonicalModuleId(plugin.id))
              ? t("settings.plugins.needsDownload")
              : null
          }
        />
      }
      footer={
        <div className="space-y-0.5 border-t border-line pt-2">
          <SidebarSwitchRow
            label={t("settings.plugins.safeMode")}
            hint={t("settings.plugins.safeModeHint")}
            checked={pluginSafeMode}
            disabled={busy}
            onCheckedChange={(enabled) =>
              void run(
                () => setPrefs({ pluginSafeMode: enabled }),
                t("settings.plugins.toggleFailed"),
              )
            }
          />
          <SidebarSwitchRow
            label={t("settings.plugins.autoUpdate")}
            checked={pluginAutoUpdate}
            disabled={busy}
            onCheckedChange={(enabled) =>
              void run(
                () => setPrefs({ pluginAutoUpdate: enabled }),
                t("settings.plugins.toggleFailed"),
              )
            }
          />
          {supportsDevelopment && (
            <>
              <SidebarSwitchRow
                label={t("settings.plugins.developerMode")}
                checked={developerMode}
                disabled={busy}
                onCheckedChange={(enabled) => void toggleDeveloperMode(enabled)}
              />
              {developerMode && (
                <div className="px-2 pb-1">
                  <Button
                    size="sm"
                    variant="outline"
                    className="w-full"
                    disabled={busy}
                    onClick={() => void loadDevelopmentFolder()}
                  >
                    {t("settings.plugins.loadDevelopmentFolder")}
                  </Button>
                </div>
              )}
              {developmentError && <NoticeLine text={developmentError} />}
            </>
          )}
        </div>
      }
      details={
        selectedDevelopment ? (
          <div className="space-y-3 rounded-lg border border-line p-3.5">
            <h3 className="text-sm font-medium text-fg">{selectedDevelopment.name}</h3>
            <p className="break-all text-xs text-fg-muted">{selectedDevelopment.path}</p>
            {installed?.has(selectedDevelopment.id) && (
              <p className="text-xs text-fg-muted">
                {t("settings.plugins.developmentOverridesInstalled")}
              </p>
            )}
            {!thirdPartyPluginsEnabled && (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs text-fg-muted">{t("settings.plugins.thirdPartyOffTitle")}</p>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void toggleThirdPartyGlobal()}
                >
                  {t("settings.plugins.enableThirdPartyAction")}
                </Button>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !thirdPartyPluginsEnabled}
                onClick={() =>
                  void run(
                    () => reloadDevelopmentPlugin(selectedDevelopment.id),
                    t("settings.plugins.developmentReloadFailed"),
                  )
                }
              >
                {t("settings.plugins.reloadDevelopment")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await disconnectDevelopmentPlugin(selectedDevelopment.id)
                    setDevelopmentPlugins((await listDevelopmentPlugins()).plugins)
                  }, t("settings.plugins.developmentDisconnectFailed"))
                }
              >
                {t("settings.plugins.disconnectDevelopment")}
              </Button>
            </div>
            {error && <NoticeLine text={error} />}
          </div>
        ) : (
          selected && (
            <div className="space-y-4">
              {selectedCommunity && (
                <div className="space-y-1.5 rounded-lg border border-line p-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-medium text-fg">
                      {selectedCommunity.name || selectedCommunity.id}
                    </h3>
                    <Badge className="rounded px-1.5 text-3xs">
                      {t("settings.plugins.thirdPartyBadge")}
                    </Badge>
                  </div>
                  <p className="text-xs text-fg-muted">
                    {t("settings.plugins.storeMetadata", {
                      author: selectedCommunity.author || selectedCommunity.id,
                      version:
                        (selectedCanonicalId && installedVersions[selectedCanonicalId]) ||
                        selectedCommunity.activeVersion,
                    })}
                  </p>
                  {selectedCommunity.description && (
                    <p className="text-xs text-fg-muted">{selectedCommunity.description}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-3 pt-1 text-2xs text-fg-muted">
                    {selectedCommunity.source !== "builtin" && (
                      <span>
                        {selectedGithubRepo
                          ? t("settings.plugins.sourceGithub", { repo: selectedGithubRepo })
                          : t("settings.plugins.sourceZip")}
                      </span>
                    )}
                    {selectedCommunity.authorUrl && (
                      <Button
                        variant="link"
                        size={null}
                        type="button"
                        className="h-auto min-w-0 shrink text-left whitespace-normal gap-1 text-2xs font-normal"
                        onClick={() => void openWebAddress(selectedCommunity.authorUrl!)}
                      >
                        {t("settings.plugins.authorLink")}
                        <ExternalLink className="size-3" />
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {selectedNeedsDownload ? (
                <div className="space-y-4 rounded-lg border border-dashed border-line px-5 py-8 text-center">
                  <p className="text-ui font-medium text-fg">
                    {t("settings.plugins.needsDownloadTitle", { name: labelForPlugin(selected) })}
                  </p>
                  <p className="mx-auto max-w-md text-2xs leading-5 text-fg-muted">
                    {t("settings.plugins.needsDownloadDescription")}
                  </p>
                  <div className="flex justify-center">
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => void install(selected.id, setError)}
                    >
                      <Download className="size-3.5" />
                      {t(
                        installingId === selectedCanonicalId
                          ? "settings.plugins.downloading"
                          : "settings.plugins.download",
                      )}
                    </Button>
                  </div>
                </div>
              ) : selectedCommunity && !thirdPartyPluginsEnabled ? (
                <div className="space-y-3 rounded-lg border border-dashed border-line px-5 py-7 text-center">
                  <p className="text-ui font-medium text-fg">
                    {t("settings.plugins.thirdPartyOffTitle")}
                  </p>
                  <p className="mx-auto max-w-md text-2xs leading-5 text-fg-muted">
                    {t("settings.plugins.thirdPartyOffDescription")}
                  </p>
                  <div className="flex justify-center">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void toggleThirdPartyGlobal()}
                    >
                      {t("settings.plugins.enableThirdPartyAction")}
                    </Button>
                  </div>
                </div>
              ) : selectedEnabled ? (
                SelectedSettings && selectedCanonicalId ? (
                  <PluginRoot pluginId={selectedCanonicalId}>
                    <SelectedSettings />
                  </PluginRoot>
                ) : selectedCommunity ? (
                  <ModuleMessage
                    title={t("settings.plugins.communityEnabledTitle")}
                    description={t("settings.plugins.communityEnabledDescription")}
                  />
                ) : null
              ) : (
                <ModuleMessage
                  title={t("settings.plugins.disabledTitle")}
                  description={t("settings.plugins.disabledDescription")}
                />
              )}

              {(!selectedCommunity || selectedCommunity.source !== "builtin") && (
                <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                  {selectedVersion && !selectedCommunity && !selectedNeedsDownload && (
                    <span className="text-xs text-fg-muted">
                      {t("settings.plugins.currentVersion", { version: selectedVersion })}
                    </span>
                  )}
                  {selectedUpdate && (
                    <>
                      <span className="text-xs text-fg">
                        {t("settings.plugins.updateAvailable", { version: selectedUpdate.version })}
                      </span>
                      <Button
                        disabled={busy || checking}
                        onClick={() => void update(selectedUpdate)}
                      >
                        <RefreshCw className="size-4" />
                        {t(
                          updatingId === selectedCanonicalId
                            ? "settings.plugins.updating"
                            : "settings.plugins.update",
                        )}
                      </Button>
                    </>
                  )}
                  <Button
                    variant="danger"
                    className="ms-auto"
                    disabled={busy || checking}
                    onClick={() => void remove(selected)}
                  >
                    <Trash2 className="size-4" />
                    {t("settings.plugins.remove")}
                  </Button>
                </div>
              )}
              {error && <NoticeLine text={error} />}
            </div>
          )
        )
      }
    />
  )
}

function SidebarSwitchRow({
  label,
  hint,
  checked,
  disabled,
  onCheckedChange,
}: {
  label: string
  hint?: string
  checked: boolean
  disabled?: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  const hintId = useId()
  return (
    <div className="flex min-h-8 items-center justify-between gap-2 rounded-md px-2 py-1">
      <div className="flex min-w-0 items-center gap-1">
        <span className="truncate text-xs text-fg">{label}</span>
        {hint && (
          <>
            <span
              tabIndex={0}
              aria-describedby={hintId}
              data-amby-tooltip={hint}
              className="inline-flex shrink-0 rounded-sm text-fg-muted outline-none hover:text-fg focus-visible:ring-1 focus-visible:ring-fg/30"
            >
              <Info className="size-3.5" />
            </span>
            <span id={hintId} hidden>
              {hint}
            </span>
          </>
        )}
      </div>
      <Switch
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        aria-label={label}
        aria-describedby={hint ? hintId : undefined}
      />
    </div>
  )
}
