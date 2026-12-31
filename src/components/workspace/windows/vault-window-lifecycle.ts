export const MAIN_WINDOW_LABEL = "main"

/** Sent by the main window to other windows when the backend activates a vault. */
export const VAULT_ACTIVATED_EVENT = "amby:vault-activated"

/** Sent before the backend leaves the vault that is open, and again when that failed. */
export const VAULT_LEAVING_EVENT = "amby:vault-leaving"

export interface VaultLeavingPayload {
  leaving: boolean
  /** The window that switches; it follows its own state. */
  from: string
}

export interface VaultActivatedPayload {
  path: string
  generation: number
}

export type VaultStartupPlan =
  { kind: "activate"; path: string } | { kind: "attach-active" } | { kind: "idle" }

export function ownsVaultWatcher(isDesktop: boolean, windowLabel: string): boolean {
  return isDesktop && windowLabel === MAIN_WINDOW_LABEL
}

export function ownsWorkspacePersistence(isDesktop: boolean, windowLabel: string): boolean {
  return !isDesktop || windowLabel === MAIN_WINDOW_LABEL
}

export function planVaultStartup({
  isDesktop,
  windowLabel,
  lastOpened,
  reopenLastVault,
  hasRecentVaults = false,
}: {
  isDesktop: boolean
  windowLabel: string
  lastOpened: string | null
  reopenLastVault: boolean
  hasRecentVaults?: boolean
}): VaultStartupPlan {
  if (isDesktop && windowLabel !== MAIN_WINDOW_LABEL) return { kind: "attach-active" }
  if (lastOpened && reopenLastVault) return { kind: "activate", path: lastOpened }
  if (!isDesktop && !hasRecentVaults) return { kind: "activate", path: "web-vault" }
  return { kind: "idle" }
}

export function activationMatchesCurrentVault(
  payload: VaultActivatedPayload,
  currentPath: string | null,
): boolean {
  return currentPath === payload.path
}
