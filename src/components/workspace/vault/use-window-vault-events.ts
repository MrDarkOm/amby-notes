import * as React from "react"
import { listen } from "@tauri-apps/api/event"
import { adoptAsyncDisposer } from "@/lib/async-disposable"
import { errorType, logger } from "@/lib/logger"
import { useVaultStore } from "../use-vault-store"
import {
  activationMatchesCurrentVault,
  VAULT_ACTIVATED_EVENT,
  VAULT_LEAVING_EVENT,
  type VaultActivatedPayload,
  type VaultLeavingPayload,
} from "../windows/vault-window-lifecycle"
import type { LoadVault, VaultSwitchRef } from "./load-vault"

/** Follows a vault switch that another window of the app has started or finished. */
export function useWindowVaultEvents({
  desktop,
  windowLabel,
  switchRef,
  loadVaultRef,
}: {
  desktop: boolean
  windowLabel: string
  switchRef: VaultSwitchRef
  loadVaultRef: React.RefObject<LoadVault>
}) {
  const { setBackendGeneration } = useVaultStore.getState()

  // Every note window follows the vault activated by the app, rather than
  // keeping a hidden independent backend context.
  React.useEffect(() => {
    if (!desktop) return
    return adoptAsyncDisposer(
      listen<VaultActivatedPayload>(VAULT_ACTIVATED_EVENT, (event) => {
        if (activationMatchesCurrentVault(event.payload, useVaultStore.getState().vault)) {
          setBackendGeneration(event.payload.generation)
          if (!switchRef.current.inFlight) useVaultStore.setState({ switching: false })
          return
        }
        void loadVaultRef.current(event.payload.path, false)
      }),
      (error) =>
        logger.warn("vault_switch.broadcast_listen_failed", { errorType: errorType(error) }),
    )
  }, [desktop, setBackendGeneration, switchRef, loadVaultRef])

  React.useEffect(() => {
    if (!desktop) return
    return adoptAsyncDisposer(
      listen<VaultLeavingPayload>(VAULT_LEAVING_EVENT, ({ payload }) => {
        if (payload.from === windowLabel || switchRef.current.inFlight) return
        useVaultStore.setState({ switching: payload.leaving })
      }),
      (error) =>
        logger.warn("vault_switch.broadcast_listen_failed", { errorType: errorType(error) }),
    )
  }, [desktop, windowLabel, switchRef])
}
