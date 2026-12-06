import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { Store } from "lucide-react"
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
import {
  installBundledPlugin,
  loadGlobalModulesRegistry,
  uninstallBundledPlugin,
} from "@/lib/modules/global-registry"
import { OFFICIAL_BUILTIN_CATALOG } from "@/lib/modules/package-manager/catalog"
import { toCanonicalModuleId, toShortModuleId } from "@/lib/modules/types"
import { errorType, logger } from "@/lib/logger"
import { CreativeSettings } from "../creative/creative-settings"
import { MODULE_REGISTRY, type ModuleDef } from "../modules"
import { NoticeLine } from "../notices/notice-line"
import {
  ModuleSettingsIcon,
  ModuleMessage,
  ModuleSettingsLayout,
  ModuleSettingsList,
} from "./module-settings-layout"

const PLUGINS = MODULE_REGISTRY.filter((module) => module.plugin)
const STORE_ENTRIES = PLUGINS.flatMap((plugin) => {
  const entry = OFFICIAL_BUILTIN_CATALOG.modules[toCanonicalModuleId(plugin.id)]
  return entry ? [{ plugin, entry }] : []
})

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
  const { t, i18n } = useTranslation()
  const [installed, setInstalled] = useState<Set<string> | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [storeError, setStoreError] = useState("")
  const [storeOpen, setStoreOpen] = useState(false)
  const entries = PLUGINS.filter((plugin) => installed?.has(toCanonicalModuleId(plugin.id)))
  const selected = entries.find((plugin) => plugin.id === selectedId) ?? entries[0]
  const selectedEnabled = activeModules.some((id) => toShortModuleId(id) === selected?.id)

  useEffect(() => {
    let current = true
    void loadGlobalModulesRegistry().then(
      (registry) => {
        if (current) setInstalled(new Set(Object.keys(registry.installed)))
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

  const install = (plugin: ModuleDef) =>
    run(
      async () => {
        if (!(await installBundledPlugin(plugin.id))) throw new Error("Unknown bundled plugin")
        setInstalled((current) => new Set([...(current ?? []), toCanonicalModuleId(plugin.id)]))
        onSelectedChange(plugin.id)
        try {
          await toggle(plugin, true, true)
        } catch (failure) {
          logger.warn("modules.plugin_change_failed", { errorType: errorType(failure) })
          setStoreError(t("settings.plugins.enableAfterInstallFailed"))
        }
      },
      t("settings.plugins.installFailed"),
      setStoreError,
    )

  const remove = async (plugin: ModuleDef) => {
    if (!(await confirm(confirmations.removePlugin({ name: t(plugin.labelKey) })))) return
    await run(async () => {
      const wasEnabled = activeModules.some((id) => toShortModuleId(id) === plugin.id)
      await toggle(plugin, false)
      try {
        if (!(await uninstallBundledPlugin(plugin.id))) throw new Error("Unknown bundled plugin")
      } catch (failure) {
        if (wasEnabled) await toggle(plugin, true)
        throw failure
      }
      setInstalled((current) => {
        const next = new Set(current)
        next.delete(toCanonicalModuleId(plugin.id))
        return next
      })
    }, t("settings.plugins.removeFailed"))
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
                {STORE_ENTRIES.map(({ plugin, entry }) => {
                  const isInstalled = installed?.has(entry.id)
                  const size = new Intl.NumberFormat(i18n.language, {
                    style: "unit",
                    unit: "kilobyte",
                    maximumFractionDigits: 1,
                  }).format(entry.versions[entry.latestVersion].downloadSize / 1000)
                  return (
                    <li
                      key={entry.id}
                      className="flex items-start gap-3 rounded-lg border border-border p-3"
                    >
                      <ModuleSettingsIcon
                        id={plugin.id}
                        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-sm font-medium">{t(plugin.labelKey)}</p>
                        <p className="text-xs text-muted-foreground">
                          {t("settings.plugins.storeMetadata", {
                            publisher: entry.publisher,
                            size,
                          })}
                        </p>
                        <p className="text-xs text-muted-foreground">{t(plugin.descriptionKey)}</p>
                      </div>
                      <Button
                        variant={isInstalled ? "outline" : "default"}
                        size="sm"
                        disabled={busy || isInstalled}
                        onClick={() => void install(plugin)}
                      >
                        {t(isInstalled ? "settings.plugins.installed" : "settings.plugins.install")}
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
        />
      }
      details={
        selected && (
          <div className="space-y-4">
            {selectedEnabled ? (
              selected.id === "creative" && <CreativeSettings />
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
