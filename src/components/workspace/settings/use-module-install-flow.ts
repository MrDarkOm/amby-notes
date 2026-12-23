import * as React from "react"
import { toCanonicalModuleId } from "@/lib/modules"
import { reportInstallFailure } from "@/lib/modules/package-manager/install-errors"
import { installPluginPackage } from "@/lib/modules/package-manager/install-plugin-package"
import type { ModuleDef } from "../modules"

export interface PresetInstallTarget {
  presetId: string
  presetLabel: string
  missingModules: ModuleDef[]
}

interface ModuleInstallFlowOptions {
  setInstalledModuleIds: React.Dispatch<React.SetStateAction<Set<string>>>
  /** Switches the preset on once every plugin it needs is installed. */
  applyPreset: (presetId: string) => Promise<void>
}

/**
 * The "install missing plugins for preset" dialog flow (`askToInstallForPreset`). Built-in modules
 * ship inside the app and are always installed; only plugins named by a preset can be missing.
 */
export function useModuleInstallFlow({
  setInstalledModuleIds,
  applyPreset,
}: ModuleInstallFlowOptions) {
  // Why the last install in the open dialog failed: the text of its code, shown under the buttons.
  const [installError, setInstallError] = React.useState<string | null>(null)

  const [missingPresetModalOpen, setMissingPresetModalOpen] = React.useState(false)
  const [pendingPresetTarget, setPendingPresetTarget] = React.useState<PresetInstallTarget | null>(
    null,
  )
  const [isDownloadingMissing, setIsDownloadingMissing] = React.useState(false)
  const [downloadProgress, setDownloadProgress] = React.useState<{
    current: number
    total: number
  } | null>(null)

  const askToInstallForPreset = (target: PresetInstallTarget) => {
    setInstallError(null)
    setPendingPresetTarget(target)
    setMissingPresetModalOpen(true)
  }

  const cancelPresetInstall = () => {
    setMissingPresetModalOpen(false)
    setPendingPresetTarget(null)
  }

  /** The missing-plugins dialog cannot be closed while it installs. */
  const onMissingPresetOpenChange = (open: boolean) => {
    if (isDownloadingMissing) return
    setMissingPresetModalOpen(open)
    if (!open) setPendingPresetTarget(null)
  }

  const downloadAllMissing = async () => {
    if (!pendingPresetTarget) return
    setIsDownloadingMissing(true)
    setInstallError(null)
    const { presetId, missingModules } = pendingPresetTarget
    const newlyInstalledIds: string[] = []

    try {
      for (let i = 0; i < missingModules.length; i++) {
        const mod = missingModules[i]
        setDownloadProgress({ current: i + 1, total: missingModules.length })

        const canonicalId = toCanonicalModuleId(mod.id)
        const outcome = await installPluginPackage(canonicalId)
        if (!outcome.ok) {
          setInstallError(outcome.errorText)
          return
        }
        newlyInstalledIds.push(canonicalId)
      }

      setInstalledModuleIds((prev) => new Set([...prev, ...newlyInstalledIds]))
      setMissingPresetModalOpen(false)
      setPendingPresetTarget(null)
      await applyPreset(presetId)
    } catch (err) {
      setInstallError(reportInstallFailure(err))
    } finally {
      // What was installed before a failure stays installed, so the list shows it.
      if (newlyInstalledIds.length > 0) {
        setInstalledModuleIds((prev) => new Set([...prev, ...newlyInstalledIds]))
      }
      setIsDownloadingMissing(false)
      setDownloadProgress(null)
    }
  }

  return {
    installError,
    missingPresetModalOpen,
    onMissingPresetOpenChange,
    pendingPresetTarget,
    isDownloadingMissing,
    downloadProgress,
    askToInstallForPreset,
    cancelPresetInstall,
    downloadAllMissing,
  }
}
