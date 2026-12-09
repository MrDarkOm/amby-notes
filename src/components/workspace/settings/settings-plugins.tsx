import { PluginRoot } from "@/lib/modules/host/plugin-root"
import { useCallback, useEffect, useMemo, useState, type ComponentType } from "react"
import { useTranslation } from "react-i18next"
import { Download, ExternalLink, RefreshCw, Store } from "lucide-react"
import packageJson from "../../../../package.json"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/primitives"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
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
  isNewerPluginVersion,
  loadResolvedCommunityStorePlugins,
  loadResolvedStorePlugins,
  resolveCommunityGithubPlugin,
} from "@/lib/modules/package-manager/registry"
import type { ResolvedStorePlugin } from "@/lib/modules/package-manager/types"
import {
  isBuiltinModuleId,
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
import { installPluginPackage } from "./use-module-install-flow"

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
  if (isBuiltinModuleId(canonicalId)) return false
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
  const [githubUpdates, setGithubUpdates] = useState<
    Record<string, { repo: string; version: string }>
  >({})
  const [needsDownload, setNeedsDownload] = useState<Set<string>>(new Set())
  const [registeredIds, setRegisteredIds] = useState<Set<string>>(new Set())
  const [storePlugins, setStorePlugins] = useState<ResolvedStorePlugin[]>(INITIAL_STORE_PLUGINS)
  const [storeCommunityPlugins, setStoreCommunityPlugins] = useState<ResolvedStorePlugin[]>([])
  const [storeTab, setStoreTab] = useState<"official" | "community">("official")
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
    const appVersion = await getCurrentAppVersion()
    let officialPlugins: ResolvedStorePlugin[] = []
    try {
      const { plugins } = await loadResolvedStorePlugins(appVersion)
      officialPlugins = plugins
      if (!isCancelled?.() && plugins.length > 0) {
        setStorePlugins(plugins)
      }
    } catch (failure) {
      // Offline or failed registry refresh falls back quietly to cached/snapshot entries.
      logger.info("modules.registry_fetch_failed", { errorType: errorType(failure) })
    }

    const officialIds = new Set<string>([
      ...BUILTIN_PLUGIN_REGISTRY_SNAPSHOT.map((entry) => toCanonicalModuleId(entry.id)),
      ...officialPlugins.map((plugin) => toCanonicalModuleId(plugin.entry.id)),
    ])
    try {
      const { plugins } = await loadResolvedCommunityStorePlugins(appVersion, { officialIds })
      if (!isCancelled?.()) {
        setStoreCommunityPlugins(plugins)
      }
    } catch (failure) {
      // Offline or failed community registry refresh falls back quietly without alarming the user.
      logger.info("modules.registry_fetch_failed", { errorType: errorType(failure) })
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void refreshStore(() => cancelled)
    return () => {
      cancelled = true
    }
  }, [refreshStore])

  // Check for updates on GitHub-installed community plugins quietly in the background.
  useEffect(() => {
    const githubPlugins = Object.values(communityEntries).filter(
      (entry) => typeof entry.source === "string" && entry.source.startsWith("github:"),
    )
    if (githubPlugins.length === 0) {
      setGithubUpdates({})
      return
    }
    let cancelled = false
    void Promise.all(
      githubPlugins.map(async (entry) => {
        const repo = entry.source.slice("github:".length)
        const resolved = await resolveCommunityGithubPlugin(repo, packageJson.version)
        if (!resolved.ok) return null
        const canonicalId = toCanonicalModuleId(entry.id)
        const currentVersion = installedVersions[canonicalId] ?? entry.activeVersion
        if (isNewerPluginVersion(resolved.selectedVersion.version, currentVersion)) {
          return {
            canonicalId,
            repo: resolved.repo,
            version: resolved.selectedVersion.version,
          }
        }
        return null
      }),
    ).then((results) => {
      if (cancelled) return
      const next: Record<string, { repo: string; version: string }> = {}
      for (const item of results) {
        if (item) next[item.canonicalId] = { repo: item.repo, version: item.version }
      }
      setGithubUpdates(next)
    })
    return () => {
      cancelled = true
    }
  }, [communityEntries, installedVersions])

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

  const toggleThirdPartyGlobal = async (enabled: boolean) => {
    await run(async () => {
      await setPrefs({ thirdPartyPluginsEnabled: enabled })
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

  const update = async (resolved: ResolvedStorePlugin) => {
    const canonicalId = toCanonicalModuleId(resolved.entry.id)
    setBusy(true)
    setUpdatingId(canonicalId)
    setStoreError("")
    try {
      const outcome = await installPluginPackage(canonicalId, { resolved })
      if (!outcome.ok) {
        setStoreError(outcome.errorText)
        return
      }
      const nextVersion = outcome.installedVersion ?? resolved.compatibleVersion?.version
      if (nextVersion) {
        setInstalledVersions((current) => ({ ...current, [canonicalId]: nextVersion }))
      }
    } finally {
      setUpdatingId(null)
      setBusy(false)
    }
  }

  const updateCommunityFromGithub = async (
    canonicalId: string,
    repo: string,
    version: string,
    showError: (text: string) => void = setError,
  ) => {
    setBusy(true)
    setUpdatingId(canonicalId)
    showError("")
    try {
      const outcome = await installCommunityPluginFromGithub(repo, version)
      if (!outcome.ok) {
        showError(reportInstallFailure(outcome.errorCode, outcome.detail))
        return
      }
      setInstalledVersions((current) => ({
        ...current,
        [canonicalId]: outcome.installed.version,
      }))
      setCommunityEntries((current) => {
        const prev = current[canonicalId]
        if (!prev) return current
        return {
          ...current,
          [canonicalId]: {
            ...prev,
            version: outcome.installed.version,
            activeVersion: outcome.installed.version,
            name: outcome.installed.name,
            author: outcome.installed.author,
            description: outcome.installed.description,
            ...(outcome.installed.authorUrl ? { authorUrl: outcome.installed.authorUrl } : {}),
          },
        }
      })
      setGithubUpdates((current) => {
        const next = { ...current }
        delete next[canonicalId]
        return next
      })
    } catch (failure) {
      showError(reportInstallFailure(failure))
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
      setGithubUpdates((current) => {
        const next = { ...current }
        delete next[canonicalId]
        return next
      })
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

  const selectedGithubUpdate = selectedCanonicalId
    ? (githubUpdates[selectedCanonicalId] ?? null)
    : null
  const selectedGithubRepo =
    selectedCommunity && selectedCommunity.source.startsWith("github:")
      ? selectedCommunity.source.slice("github:".length)
      : null

  return (
    <ModuleSettingsLayout
      controls={
        <div className="space-y-2 px-1 pb-3">
          <Dialog
            open={storeOpen}
            onOpenChange={(open) => {
              if (busy) return
              setStoreOpen(open)
              setStoreError("")
              if (open) {
                void refreshStore()
              } else {
                setStoreTab("official")
              }
            }}
          >
            <DialogTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-start"
                disabled={busy || !installed}
              >
                <Store className="size-4" />
                {t("settings.plugins.store")}
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>{t("settings.plugins.store")}</DialogTitle>
                <DialogDescription className="sr-only">
                  {t("settings.plugins.storeDescription")}
                </DialogDescription>
              </DialogHeader>
              <Tabs
                value={storeTab}
                onValueChange={(next) => {
                  if (busy) return
                  setStoreTab(next === "community" ? "community" : "official")
                  setStoreError("")
                }}
              >
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="official" disabled={busy}>
                    {t("settings.plugins.storeTabOfficial")}
                  </TabsTrigger>
                  <TabsTrigger value="community" disabled={busy}>
                    {t("settings.plugins.storeTabCommunity")}
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="official" className="pt-2">
                  <ul className="max-h-80 space-y-2 overflow-y-auto">
                    {storePlugins.map((resolved) => {
                      const { entry } = resolved
                      const canonicalId = toCanonicalModuleId(entry.id)
                      const localPlugin = findModule(canonicalId)
                      const isInstalled = Boolean(installed?.has(canonicalId))
                      const installedVersion = installedVersions[canonicalId]
                      const availableVersion = resolved.compatibleVersion?.version ?? null
                      const hasUpdate = Boolean(
                        isInstalled &&
                        availableVersion &&
                        installedVersion &&
                        isNewerPluginVersion(availableVersion, installedVersion),
                      )
                      const isIncompatible = !resolved.offline && !availableVersion && !isInstalled
                      const displayVersion =
                        availableVersion ?? (isInstalled ? installedVersion : null)
                      const displayName = localPlugin ? t(localPlugin.labelKey) : entry.name
                      const displayDescription = localPlugin
                        ? t(localPlugin.descriptionKey)
                        : entry.description
                      const isUpdating = updatingId === canonicalId
                      const isInstalling = installingId === canonicalId

                      let buttonLabelKey:
                        | "settings.plugins.updating"
                        | "settings.plugins.installing"
                        | "settings.plugins.update"
                        | "settings.plugins.installed"
                        | "settings.plugins.download"
                        | "settings.plugins.incompatible"
                        | "settings.plugins.install"
                      let buttonDisabled = busy
                      let buttonVariant: "default" | "outline" = "default"

                      if (isUpdating) {
                        buttonLabelKey = "settings.plugins.updating"
                        buttonDisabled = true
                      } else if (isInstalling) {
                        buttonLabelKey = "settings.plugins.installing"
                        buttonDisabled = true
                      } else if (hasUpdate) {
                        buttonLabelKey = "settings.plugins.update"
                      } else if (isInstalled) {
                        buttonLabelKey = "settings.plugins.installed"
                        buttonVariant = "outline"
                        buttonDisabled = true
                      } else if (needsDownload.has(canonicalId)) {
                        buttonLabelKey = "settings.plugins.download"
                      } else if (isIncompatible) {
                        buttonLabelKey = "settings.plugins.incompatible"
                        buttonVariant = "outline"
                        buttonDisabled = true
                      } else {
                        buttonLabelKey = "settings.plugins.install"
                      }

                      return (
                        <li
                          key={canonicalId}
                          className="flex items-start gap-3 rounded-lg border border-line p-3"
                        >
                          {localPlugin ? (
                            <ModuleSettingsIcon
                              id={localPlugin.id}
                              className="mt-0.5 size-4 shrink-0 text-fg-muted"
                            />
                          ) : (
                            <Store className="mt-0.5 size-4 shrink-0 text-fg-muted" />
                          )}
                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="text-sm font-medium">{displayName}</p>
                            <p className="text-xs text-fg-muted">
                              {displayVersion
                                ? t("settings.plugins.storeMetadata", {
                                    author: entry.author,
                                    version: displayVersion,
                                  })
                                : entry.author}
                            </p>
                            <p className="text-xs text-fg-muted">{displayDescription}</p>
                          </div>
                          <Button
                            variant={buttonVariant}
                            size="sm"
                            disabled={buttonDisabled}
                            onClick={() =>
                              void (hasUpdate
                                ? update(resolved)
                                : install(canonicalId, setStoreError, resolved))
                            }
                          >
                            {t(buttonLabelKey)}
                          </Button>
                        </li>
                      )
                    })}
                  </ul>
                </TabsContent>

                <TabsContent value="community" className="pt-2">
                  {storeCommunityPlugins.length === 0 ? (
                    <EmptyState
                      className="rounded-lg border border-dashed border-line py-6"
                      title={t("settings.plugins.storeCommunityEmptyTitle")}
                      hint={t("settings.plugins.storeCommunityEmptyDescription")}
                      action={
                        <Button
                          variant="link"
                          size={null}
                          type="button"
                          className="h-auto min-w-0 max-w-full shrink gap-1 text-left text-xs whitespace-normal"
                          onClick={() => void openWebAddress(PLUGIN_REGISTRY_README_URL)}
                        >
                          {t("settings.plugins.storeCommunitySubmitLink")}
                          <ExternalLink className="size-3" />
                        </Button>
                      }
                    />
                  ) : (
                    <ul className="max-h-80 space-y-2 overflow-y-auto">
                      {storeCommunityPlugins.map((resolved) => {
                        const { entry } = resolved
                        const canonicalId = toCanonicalModuleId(entry.id)
                        const isInstalled = Boolean(installed?.has(canonicalId))
                        const installedVersion = installedVersions[canonicalId]
                        const availableVersion = resolved.compatibleVersion?.version ?? null
                        const hasUpdate = Boolean(
                          isInstalled &&
                          availableVersion &&
                          installedVersion &&
                          isNewerPluginVersion(availableVersion, installedVersion),
                        )
                        const isIncompatible =
                          !resolved.offline && !availableVersion && !isInstalled
                        const displayVersion =
                          availableVersion ?? (isInstalled ? installedVersion : null)
                        const isUpdating = updatingId === canonicalId
                        const isInstalling = installingId === canonicalId

                        let buttonLabelKey:
                          | "settings.plugins.updating"
                          | "settings.plugins.installing"
                          | "settings.plugins.update"
                          | "settings.plugins.installed"
                          | "settings.plugins.incompatible"
                          | "settings.plugins.install"
                        let buttonDisabled = busy
                        let buttonVariant: "default" | "outline" = "default"

                        if (isUpdating) {
                          buttonLabelKey = "settings.plugins.updating"
                          buttonDisabled = true
                        } else if (isInstalling) {
                          buttonLabelKey = "settings.plugins.installing"
                          buttonDisabled = true
                        } else if (hasUpdate) {
                          buttonLabelKey = "settings.plugins.update"
                        } else if (isInstalled) {
                          buttonLabelKey = "settings.plugins.installed"
                          buttonVariant = "outline"
                          buttonDisabled = true
                        } else if (isIncompatible) {
                          buttonLabelKey = "settings.plugins.incompatible"
                          buttonVariant = "outline"
                          buttonDisabled = true
                        } else {
                          buttonLabelKey = "settings.plugins.install"
                          buttonDisabled = busy || !availableVersion
                        }

                        return (
                          <li
                            key={canonicalId}
                            className="flex items-start gap-3 rounded-lg border border-line p-3"
                          >
                            <Store className="mt-0.5 size-4 shrink-0 text-fg-muted" />
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="text-sm font-medium">{entry.name}</p>
                                <span className="rounded bg-surface-sunken px-1.5 py-0.5 text-3xs font-medium text-fg-muted">
                                  {t("settings.plugins.thirdPartyBadge")}
                                </span>
                              </div>
                              <p className="text-xs text-fg-muted">
                                {displayVersion
                                  ? t("settings.plugins.storeMetadata", {
                                      author: entry.author,
                                      version: displayVersion,
                                    })
                                  : entry.author}
                              </p>
                              {entry.description && (
                                <p className="text-xs text-fg-muted">{entry.description}</p>
                              )}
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
                            </div>
                            <Button
                              variant={buttonVariant}
                              size="sm"
                              disabled={buttonDisabled}
                              onClick={() =>
                                void (hasUpdate && availableVersion
                                  ? updateCommunityFromGithub(
                                      canonicalId,
                                      entry.repo,
                                      availableVersion,
                                      setStoreError,
                                    )
                                  : installCommunityFromStore(resolved))
                              }
                            >
                              {t(buttonLabelKey)}
                            </Button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </TabsContent>
              </Tabs>
              {storeError && <NoticeLine text={storeError} />}
            </DialogContent>
          </Dialog>

          <AddCommunityPluginDialog
            disabled={busy || !installed}
            onInstalled={handleCommunityInstalled}
          />

          <div className="space-y-1 rounded-md border border-line/70 px-2.5 py-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-fg">
                {t("settings.plugins.thirdPartySwitch")}
              </span>
              <Switch
                checked={thirdPartyPluginsEnabled}
                disabled={busy}
                onCheckedChange={(next) => void toggleThirdPartyGlobal(next)}
                aria-label={t("settings.plugins.thirdPartySwitch")}
              />
            </div>
            <p className="text-2xs leading-snug text-fg-muted">
              {t("settings.plugins.thirdPartySwitchHint")}
            </p>
          </div>

          {supportsDevelopment && (
            <div className="space-y-2 rounded-md border border-line/70 px-2.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-fg">
                  {t("settings.plugins.developerMode")}
                </span>
                <Switch
                  checked={developerMode}
                  disabled={busy}
                  onCheckedChange={(enabled) => void toggleDeveloperMode(enabled)}
                  aria-label={t("settings.plugins.developerMode")}
                />
              </div>
              {developerMode && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void loadDevelopmentFolder()}
                >
                  {t("settings.plugins.loadDevelopmentFolder")}
                </Button>
              )}
              {developmentError && <NoticeLine text={developmentError} />}
            </div>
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
            void run(() => toggle(plugin, enabled, true), t("settings.plugins.toggleFailed"))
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
          itemDisabled={(plugin) =>
            Boolean(communityEntries[toCanonicalModuleId(plugin.id)]) && !thirdPartyPluginsEnabled
          }
          itemStatus={(plugin) =>
            needsDownload.has(toCanonicalModuleId(plugin.id))
              ? t("settings.plugins.needsDownload")
              : null
          }
        />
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
              <p className="text-xs text-fg-muted">{t("settings.plugins.thirdPartyOffTitle")}</p>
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
                    <span className="rounded bg-surface-sunken px-1.5 py-0.5 text-3xs font-medium text-fg-muted">
                      {t("settings.plugins.thirdPartyBadge")}
                    </span>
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
                  {selectedGithubUpdate && selectedCanonicalId && (
                    <div className="flex items-center justify-between gap-2 border-t border-line pt-2.5">
                      <span className="text-xs text-fg">
                        {t("settings.plugins.updateAvailable", {
                          version: selectedGithubUpdate.version,
                        })}
                      </span>
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          void updateCommunityFromGithub(
                            selectedCanonicalId,
                            selectedGithubUpdate.repo,
                            selectedGithubUpdate.version,
                          )
                        }
                      >
                        <RefreshCw className="size-3.5" />
                        {t(
                          updatingId === selectedCanonicalId
                            ? "settings.plugins.updating"
                            : "settings.plugins.update",
                        )}
                      </Button>
                    </div>
                  )}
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
                      onClick={() => void toggleThirdPartyGlobal(true)}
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
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={busy}
                  onClick={() => void remove(selected)}
                >
                  {t("settings.plugins.remove")}
                </Button>
              )}
              {error && <NoticeLine text={error} />}
            </div>
          )
        )
      }
    />
  )
}
