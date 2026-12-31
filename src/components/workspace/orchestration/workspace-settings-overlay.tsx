import * as React from "react"
import type { ModuleContext } from "../modules"
import { useOverlaysStore } from "../use-overlays-store"
import { useVaultStore } from "../use-vault-store"

const loadSettingsDialog = () => import("../settings-dialog")

const SettingsDialog = React.lazy(() =>
  loadSettingsDialog().then((module) => ({ default: module.SettingsDialog })),
)

// eslint-disable-next-line react-refresh/only-export-components -- shares the loader of the lazy dialog
export const preloadSettingsDialog = async (): Promise<void> => {
  await loadSettingsDialog()
}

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
