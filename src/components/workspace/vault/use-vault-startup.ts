import * as React from "react"
import { androidVaultAccess } from "@/lib/storage"
import { isAndroidShell } from "@/lib/platform"
import { errorType, logger } from "@/lib/logger"
import { useVaultStore } from "../use-vault-store"
import { deduplicateVaultRecords } from "../vault-records"
import { useSettingsStore } from "../use-settings-store"
import { loadWorkspaces, saveWorkspaces, WORKSPACES_SCHEMA_VERSION } from "../app-config"
import { planVaultStartup } from "../windows/vault-window-lifecycle"
import type { LoadVault } from "./load-vault"

/** Reads the known vaults on mount, reopens the last one, and persists the list. */
export function useVaultStartup({
  desktop,
  windowLabel,
  ownsPersistence,
  vault,
  loadVault,
}: {
  desktop: boolean
  windowLabel: string
  ownsPersistence: boolean
  vault: string | null
  loadVault: LoadVault
}) {
  const vaults = useVaultStore((s) => s.vaults)
  const { setVaults } = useVaultStore.getState()
  const workspacesHydrated = React.useRef(false)

  // On mount: hydrate the known-vaults list from workspaces.json, then reopen
  // the last vault if the user has that setting enabled.
  React.useEffect(() => {
    let cancelled = false
    const resolved = () => useVaultStore.setState({ startupResolved: true })
    ;(async () => {
      await useSettingsStore.getState().hydrate()
      const reopen = useSettingsStore.getState().prefs.startup.reopenLastVault
      const file = await loadWorkspaces()
      if (cancelled) return
      // A live vault takes precedence over saved startup preferences on remount.
      // Its tabs, dirty buffers and view state must not be restored from disk.
      const currentVault = useVaultStore.getState().vault
      if (currentVault) {
        workspacesHydrated.current = true
        await loadVault(currentVault).finally(resolved)
        return
      }
      setVaults(deduplicateVaultRecords(file.recent))
      workspacesHydrated.current = true
      const startup = planVaultStartup({
        isDesktop: desktop,
        windowLabel,
        lastOpened: file.lastOpened,
        reopenLastVault: reopen,
        hasRecentVaults: file.recent.length > 0,
      })
      if (startup.kind === "activate") {
        // Only a deliberate tap on a saved workspace can open permission settings.
        if (isAndroidShell() && startup.path.startsWith("/storage/")) {
          const granted = await androidVaultAccess(false)
          if (cancelled) return
          if (!granted) return resolved()
        }
        void loadVault(startup.path).finally(resolved)
      } else if (startup.kind === "attach-active") void loadVault(null, false).finally(resolved)
      else resolved()
    })().catch((error) => {
      // A failed startup must not leave the loader up over the list of vaults.
      logger.warn("vault.startup_failed", { errorType: errorType(error) })
      if (!cancelled) resolved()
    })
    return () => {
      cancelled = true
    }
    // Startup hydration runs once per window; loadVault and the setters are not triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktop, windowLabel])

  // Persist the known-vaults list + last-opened after hydration (so we never
  // clobber workspaces.json with the empty initial state).
  React.useEffect(() => {
    if (!ownsPersistence || !workspacesHydrated.current) return
    void saveWorkspaces({
      schemaVersion: WORKSPACES_SCHEMA_VERSION,
      recent: vaults,
      lastOpened: vault,
    })
  }, [ownsPersistence, vaults, vault])
}
