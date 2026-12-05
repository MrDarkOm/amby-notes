import * as React from "react"
import { setPendingWorkspaceStarter } from "../app-config"
import type { StarterId } from "../starter-presets"
import { useSettingsStore } from "../use-settings-store"

/**
 * A folder that is not a vault yet becomes one with a starting set of modules. Right after the
 * welcome wizard the set it chose is used without asking again; later folders ask (the dialog).
 * When the wizard connected a sync account, the first vault then shows the sync settings, where
 * its sync is switched on or left off.
 */
export function useNewVaultStarter({
  loadVault,
  vault,
  openSyncSettings,
}: {
  loadVault: (path: string) => Promise<void>
  vault: string | null
  openSyncSettings: () => void
}) {
  const onboarding = useSettingsStore((s) => s.prefs.onboarding)
  const setPrefs = useSettingsStore((s) => s.setPrefs)
  const [pendingVaultPath, setPendingVaultPath] = React.useState<string | null>(null)
  const offerSyncRef = React.useRef(false)

  const createVault = React.useCallback(
    async (path: string, starter: StarterId) => {
      setPendingWorkspaceStarter(starter)
      await loadVault(path)
    },
    [loadVault],
  )

  const requestStarter = React.useCallback(
    (path: string) => {
      const current = useSettingsStore.getState().prefs.onboarding
      if (!current.firstVaultPending) {
        setPendingVaultPath(path)
        return
      }
      offerSyncRef.current = current.syncOfferPending
      void setPrefs({
        onboarding: { ...current, firstVaultPending: false, syncOfferPending: false },
      })
      void createVault(path, current.starter)
    },
    [createVault, setPrefs],
  )

  React.useEffect(() => {
    if (!vault || !offerSyncRef.current) return
    offerSyncRef.current = false
    openSyncSettings()
  }, [openSyncSettings, vault])

  const confirmStarter = React.useCallback(
    async (starter: StarterId) => {
      if (!pendingVaultPath) return
      const target = pendingVaultPath
      setPendingVaultPath(null)
      await createVault(target, starter)
    },
    [createVault, pendingVaultPath],
  )

  return {
    pendingVaultPath,
    initialStarterId: onboarding.starter,
    requestStarter,
    confirmStarter,
    cancelStarter: () => setPendingVaultPath(null),
  }
}
