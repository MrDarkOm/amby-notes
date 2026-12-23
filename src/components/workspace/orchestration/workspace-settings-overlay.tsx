import * as React from "react"
import type { ModuleContext } from "../modules"
import { useOverlaysStore } from "../use-overlays-store"
import { useVaultStore } from "../use-vault-store"

const SettingsDialog = React.lazy(() =>
  import("../settings-dialog").then((module) => ({ default: module.SettingsDialog })),
)

interface WorkspaceSettingsOverlayProps {
  activeModules: string[]
  setModuleEnabled: (
    id: string,
    enabled: boolean,
    ctx: ModuleContext,
    rememberInPreset?: boolean,
  ) => Promise<boolean>
  adoptPreset: (id: string) => Promise<void>
}

export function WorkspaceSettingsOverlay({
  activeModules,
  setModuleEnabled,
  adoptPreset,
}: WorkspaceSettingsOverlayProps) {
  const vault = useVaultStore((s) => s.vault)
  const open = useOverlaysStore((s) => s.settingsOpen)
  const target = useOverlaysStore((s) => s.settingsTarget)
  const setOpen = useOverlaysStore((s) => s.setSettingsOpen)
  const [openedInline, setOpenedInline] = React.useState(false)
  React.useEffect(() => {
    if (open) setOpenedInline(true)
  }, [open])
  if (!open && !openedInline) return null

  return (
    <React.Suspense fallback={null}>
      <SettingsDialog
        open={open}
        onOpenChange={setOpen}
        vault={vault}
        navigationTarget={target}
        activeModules={activeModules}
        onModuleEnabledChange={(id, enabled, rememberInPreset) =>
          setModuleEnabled(id, enabled, { vault }, rememberInPreset)
        }
        onPresetChange={(id) => void adoptPreset(id)}
      />
    </React.Suspense>
  )
}
