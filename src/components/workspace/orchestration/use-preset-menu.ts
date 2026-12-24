import * as React from "react"
import { useTranslation } from "react-i18next"
import { exportTextFile, importTextFile } from "@/lib/storage"
import { findModule } from "../modules"
import type { usePresets } from "../use-presets"

type Presets = ReturnType<typeof usePresets>

/** What the preset menu of the dock shows, and its file import and export. */
export function usePresetMenu({
  presets,
  activePresetId,
  exportPreset,
  importPreset,
  vault,
}: Pick<Presets, "presets" | "activePresetId" | "exportPreset" | "importPreset"> & {
  vault: string | null
}) {
  const { t } = useTranslation()
  const presetOptions = React.useMemo(
    () =>
      presets.map((p) => {
        const names = p.activeModules
          .map((id) => findModule(id))
          .filter((module): module is NonNullable<typeof module> => Boolean(module))
          .map((module) => t(module.labelKey))
        return {
          id: p.id,
          label: p.label ?? t(p.labelKey ?? "presets.standard"),
          // What a preset holds is told in a tooltip only.
          hint:
            names.length > 0
              ? t("activityBar.presetModules", { modules: names.join(", ") })
              : t("activityBar.presetNoModules"),
        }
      }),
    [presets, t],
  )

  async function handleExportPreset() {
    const json = exportPreset(activePresetId)
    if (!json) return
    try {
      await exportTextFile(json, `${activePresetId}.amby-preset.json`)
    } catch {
      /* dialog cancelled / write failed */
    }
  }

  async function handleImportPreset() {
    try {
      const text = await importTextFile()
      if (text) importPreset(text, { vault })
    } catch {
      /* dialog cancelled / unreadable file */
    }
  }

  return { presetOptions, handleExportPreset, handleImportPreset }
}
