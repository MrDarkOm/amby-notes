"use client"

import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { Code2, Download, FileQuestion, Power, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { loadGlobalModulesRegistry } from "@/lib/modules/global-registry"
import { getPluginInstallState, type PluginInstallState } from "@/lib/modules/plugin-state"
import { moduleHost, useIsModuleFailed } from "@/lib/modules/host/module-host"
import { dismissPluginDownloadNotice } from "@/lib/modules/host/plugin-download-notice"
import { NoticeLine } from "../notices/notice-line"
import { installPluginPackage } from "../settings/use-module-install-flow"

export type FallbackPluginState = PluginInstallState | "disabled" | "failed"

export interface ModuleRequiredFallbackProps {
  moduleId: string
  moduleName: string
  rawContent?: string
  onEnableModule?: () => void
  /**
   * When set, switches the screen into plugin mode:
   * - `"not-installed"` / `"needs-download"` / `"failed"` → Install action
   * - `"disabled"` → Enable action
   */
  pluginState?: FallbackPluginState
  onInstallModule?: () => void
  installing?: boolean
  errorText?: string
}

export function ModuleRequiredFallback({
  moduleName,
  rawContent,
  onEnableModule,
  pluginState,
  onInstallModule,
  installing = false,
  errorText,
}: ModuleRequiredFallbackProps) {
  const { t } = useTranslation()
  const [showSource, setShowSource] = useState(false)

  const isPlugin = pluginState !== undefined
  const needsInstall =
    pluginState === "not-installed" || pluginState === "needs-download" || pluginState === "failed"

  const title = isPlugin
    ? t("moduleRequired.pluginTitle", { name: moduleName })
    : t("moduleRequired.title", { name: moduleName })

  const description = !isPlugin
    ? t("moduleRequired.description")
    : pluginState === "failed"
      ? t("moduleRequired.pluginFailedDescription")
      : needsInstall
        ? t("moduleRequired.pluginMissingDescription")
        : t("moduleRequired.pluginDisabledDescription")

  return (
    <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center">
      <div className="flex size-14 items-center justify-center rounded-2xl border border-border bg-card shadow-sm">
        <FileQuestion className="size-7 text-muted-foreground" />
      </div>

      <h2 className="mt-4 text-base font-semibold text-foreground">{title}</h2>

      <p className="mt-2 max-w-md text-xs leading-relaxed text-muted-foreground">{description}</p>

      <div className="mt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground/80">
        <ShieldCheck className="size-3.5 text-emerald-500" />
        <span>{t("moduleRequired.filePreserved")}</span>
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
        {needsInstall && onInstallModule ? (
          <Button
            size="sm"
            disabled={installing}
            onClick={onInstallModule}
            className="flex items-center gap-1.5 text-xs"
          >
            <Download className="size-3.5" />
            {installing ? t("settings.plugins.installing") : t("moduleRequired.installPlugin")}
          </Button>
        ) : (
          onEnableModule && (
            <Button
              size="sm"
              onClick={onEnableModule}
              className="flex items-center gap-1.5 text-xs"
            >
              <Power className="size-3.5" />
              {isPlugin ? t("moduleRequired.enablePlugin") : t("moduleRequired.enableModule")}
            </Button>
          )
        )}

        {rawContent !== undefined && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setShowSource(!showSource)}
            className="flex items-center gap-1.5 text-xs"
          >
            <Code2 className="size-3.5" />
            {showSource ? t("moduleRequired.hideSource") : t("moduleRequired.viewSource")}
          </Button>
        )}
      </div>

      {errorText && (
        <div className="mt-3 max-w-md">
          <NoticeLine text={errorText} />
        </div>
      )}

      {showSource && rawContent !== undefined && (
        <div className="mt-6 w-full max-w-2xl rounded-lg border border-border bg-muted/40 p-4 text-left">
          <pre className="max-h-72 overflow-auto font-mono text-[11px] text-foreground">
            {rawContent}
          </pre>
        </div>
      )}
    </div>
  )
}

export interface CreativePluginRequiredFallbackProps {
  vault: string | null
  rawContent?: string
  onEnableModule: () => Promise<boolean | void> | void
}

/**
 * Fallback surface for Workshop pages when `amby.creative` is missing, needs download, turned off,
 * or failed to load. Picks the right action (Install vs Enable) from the registry and host state.
 */
export function CreativePluginRequiredFallback({
  vault,
  rawContent,
  onEnableModule,
}: CreativePluginRequiredFallbackProps) {
  const { t } = useTranslation()
  const reactiveFailed = useIsModuleFailed("amby.creative")
  const isFailed = reactiveFailed || moduleHost.isModuleFailed("amby.creative")
  const [installState, setInstallState] = useState<PluginInstallState | null>(null)
  const [installing, setInstalling] = useState(false)
  const [errorText, setErrorText] = useState("")

  useEffect(() => {
    let active = true
    void loadGlobalModulesRegistry()
      .then((registry) => {
        if (active) setInstallState(getPluginInstallState(registry, "amby.creative"))
      })
      .catch(() => {
        // Registry read failed: default to offering installation without modifying any files.
        if (active) setInstallState("not-installed")
      })
    return () => {
      active = false
    }
  }, [])

  const pluginState: FallbackPluginState = isFailed
    ? "failed"
    : installState === "installed"
      ? "disabled"
      : (installState ?? "not-installed")

  const handleInstall = async () => {
    setInstalling(true)
    setErrorText("")
    try {
      const outcome = await installPluginPackage("amby.creative")
      if (!outcome.ok) {
        setErrorText(outcome.errorText)
        return
      }
      moduleHost.quarantine.releaseFromQuarantine("amby.creative")
      dismissPluginDownloadNotice("amby.creative")
      setInstallState("installed")
      await onEnableModule()
      if (!moduleHost.isModuleActive("amby.creative")) {
        await moduleHost.activateModule("amby.creative", vault)
      }
    } finally {
      setInstalling(false)
    }
  }

  return (
    <ModuleRequiredFallback
      moduleId="amby.creative"
      moduleName={t("settings.modules.creative")}
      pluginState={pluginState}
      rawContent={rawContent}
      installing={installing}
      errorText={errorText}
      onInstallModule={() => void handleInstall()}
      onEnableModule={() => void onEnableModule()}
    />
  )
}
