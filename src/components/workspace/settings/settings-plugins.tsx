import { useCallback, useEffect, useState, type ComponentType } from "react"
import { useTranslation } from "react-i18next"
import { Download, Store } from "lucide-react"
import packageJson from "../../../../package.json"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { confirm } from "@/lib/confirm"
import { confirmations } from "@/lib/confirmations"
import { loadGlobalModulesRegistry, uninstallBundledPlugin } from "@/lib/modules/global-registry"
import { getNeedsDownloadPluginIds, getReadyInstalledModuleIds } from "@/lib/modules/plugin-state"
import { dismissPluginDownloadNotice } from "@/lib/modules/host/plugin-download-notice"
import { isPackagedPluginInstall } from "@/lib/modules/package-manager/controls"
import { reportInstallFailure } from "@/lib/modules/package-manager/install-errors"
import { uninstallModule } from "@/lib/modules/package-manager/installer"
import {
  BUILTIN_PLUGIN_REGISTRY_SNAPSHOT,
  isNewerPluginVersion,
  loadResolvedStorePlugins,
} from "@/lib/modules/package-manager/registry"
import type { ResolvedStorePlugin } from "@/lib/modules/package-manager/types"
import { toCanonicalModuleId, toShortModuleId } from "@/lib/modules/types"
import i18n from "@/lib/i18n"
import { errorType, logger } from "@/lib/logger"
import { moduleHost, useModuleSettingsComponent } from "@/lib/modules/host/module-host"
import { loadWorkspaceConfig } from "../app-config"
import { MODULE_REGISTRY, findModule, type ModuleDef } from "../modules"
import { NoticeLine } from "../notices/notice-line"
import {
  ModuleSettingsIcon,
  ModuleMessage,
  ModuleSettingsLayout,
  ModuleSettingsList,
} from "./module-settings-layout"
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
  const [installed, setInstalled] = useState<Set<string> | null>(null)
  const [installedVersions, setInstalledVersions] = useState<Record<string, string>>({})
  const [needsDownload, setNeedsDownload] = useState<Set<string>>(new Set())
  const [registeredIds, setRegisteredIds] = useState<Set<string>>(new Set())
  const [storePlugins, setStorePlugins] = useState<ResolvedStorePlugin[]>(INITIAL_STORE_PLUGINS)
  const [busy, setBusy] = useState(false)
  const [installingId, setInstallingId] = useState<string | null>(null)
  const [updatingId, setUpdatingId] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [storeError, setStoreError] = useState("")
  const [storeOpen, setStoreOpen] = useState(false)
  const [loadedSettings, setLoadedSettings] = useState<Record<string, ComponentType>>({})
  const entries = PLUGINS.filter((plugin) => {
    const canonicalId = toCanonicalModuleId(plugin.id)
    return installed?.has(canonicalId) || needsDownload.has(canonicalId)
  })
  const selected = entries.find((plugin) => plugin.id === selectedId) ?? entries[0]
  const selectedCanonicalId = selected ? toCanonicalModuleId(selected.id) : null
  const registeredSettings = useModuleSettingsComponent(selectedCanonicalId)
  const selectedNeedsDownload = Boolean(
    selectedCanonicalId && needsDownload.has(selectedCanonicalId),
  )
  const selectedEnabled =
    !selectedNeedsDownload && activeModules.some((id) => toShortModuleId(id) === selected?.id)
  const SelectedSettings = selectedCanonicalId
    ? (registeredSettings ?? loadedSettings[selectedCanonicalId] ?? null)
    : null

  const refreshStore = useCallback(async (isCancelled?: () => boolean) => {
    try {
      const { plugins } = await loadResolvedStorePlugins(packageJson.version)
      if (!isCancelled?.() && plugins.length > 0) {
        setStorePlugins(plugins)
      }
    } catch (failure) {
      // Offline or failed registry refresh falls back quietly to cached/snapshot entries.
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

  useEffect(() => {
    if (!selectedCanonicalId || !selectedEnabled) return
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
  }, [selectedCanonicalId, selectedEnabled, SelectedSettings])

  useEffect(() => {
    let current = true
    const packaged = isPackagedPluginInstall()
    const workspacePromise = packaged
      ? loadWorkspaceConfig().catch(() => {
          // No open vault or unreadable workspace config: fall back to the global registry alone.
          return null
        })
      : Promise.resolve(null)

    void Promise.all([loadGlobalModulesRegistry(), workspacePromise]).then(
      ([registry, wsConfig]) => {
        if (!current) return
        const ready = getReadyInstalledModuleIds(registry, packaged)
        const pending = getNeedsDownloadPluginIds(registry, packaged)
        const versions: Record<string, string> = {}
        for (const [id, entry] of Object.entries(registry.installed ?? {})) {
          if (entry?.activeVersion) {
            versions[toCanonicalModuleId(id)] = entry.activeVersion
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

  const remove = async (plugin: ModuleDef) => {
    if (!(await confirm(confirmations.removePlugin({ name: t(plugin.labelKey) })))) return
    const canonicalId = toCanonicalModuleId(plugin.id)
    setBusy(true)
    setError("")
    try {
      const wasEnabled = activeModules.some((id) => toShortModuleId(id) === plugin.id)
      const isRegistered = registeredIds.has(canonicalId)
      await toggle(plugin, false)
      try {
        if (isPackagedPluginInstall()) {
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
                  const displayVersion = availableVersion ?? (isInstalled ? installedVersion : null)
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
                      className="flex items-start gap-3 rounded-lg border border-border p-3"
                    >
                      {localPlugin ? (
                        <ModuleSettingsIcon
                          id={localPlugin.id}
                          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                        />
                      ) : (
                        <Store className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-sm font-medium">{displayName}</p>
                        <p className="text-xs text-muted-foreground">
                          {displayVersion
                            ? t("settings.plugins.storeMetadata", {
                                author: entry.author,
                                version: displayVersion,
                              })
                            : entry.author}
                        </p>
                        <p className="text-xs text-muted-foreground">{displayDescription}</p>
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
              {storeError && <NoticeLine text={storeError} />}
            </DialogContent>
          </Dialog>
          {installed && entries.length === 0 && (
            <p className="px-1 text-xs text-muted-foreground">{t("settings.plugins.empty")}</p>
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
          itemStatus={(plugin) =>
            needsDownload.has(toCanonicalModuleId(plugin.id))
              ? t("settings.plugins.needsDownload")
              : null
          }
        />
      }
      details={
        selected && (
          <div className="space-y-4">
            {selectedNeedsDownload ? (
              <div className="space-y-4 rounded-lg border border-dashed border-border px-5 py-8 text-center">
                <p className="text-[13px] font-medium text-foreground">
                  {t("settings.plugins.needsDownloadTitle", { name: t(selected.labelKey) })}
                </p>
                <p className="mx-auto max-w-md text-[11px] leading-5 text-muted-foreground">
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
            ) : selectedEnabled ? (
              SelectedSettings && <SelectedSettings />
            ) : (
              <ModuleMessage
                title={t("settings.plugins.disabledTitle")}
                description={t("settings.plugins.disabledDescription")}
              />
            )}
            <Button
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={() => void remove(selected)}
            >
              {t("settings.plugins.remove")}
            </Button>
            {error && <NoticeLine text={error} />}
          </div>
        )
      }
    />
  )
}
