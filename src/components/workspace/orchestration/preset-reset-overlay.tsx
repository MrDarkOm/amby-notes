import { PresetResetDialog } from "../preset-reset-dialog"
import { useOverlaysStore } from "../use-overlays-store"
import type { UsePresets } from "../use-presets"
import { useVaultStore } from "../use-vault-store"

/** The dialog that resets the running preset; it lies over Settings when opened from there. */
export function PresetResetOverlay({
  presetName,
  resetPresetTo,
}: {
  presetName: string
  resetPresetTo: UsePresets["resetPresetTo"]
}) {
  const vault = useVaultStore((s) => s.vault)
  const open = useOverlaysStore((s) => s.presetResetOpen)
  const setOpen = useOverlaysStore((s) => s.setPresetResetOpen)
  return (
    <PresetResetDialog
      open={open}
      presetName={presetName}
      onClose={() => setOpen(false)}
      onReset={(starterId, scope) => resetPresetTo(starterId, scope, { vault })}
    />
  )
}
