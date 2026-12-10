"use client"

import { EmptyStateHeader } from "./empty-state-header"
import { VaultManager, type VaultManagerProps } from "./vault-manager"

/**
 * Shown when no vault is open: the vault manager under the draggable window header.
 * Keep the picker hidden until startup decides whether to reopen a vault.
 */
export function StartScreen({
  loading = false,
  ...props
}: Omit<VaultManagerProps, "currentPath"> & { loading?: boolean }) {
  return (
    <div className="flex h-screen flex-col bg-surface">
      <EmptyStateHeader />
      {!loading && (
        <div className="amby-startup-content">
          <main className="amby-startup-panel">
            <VaultManager {...props} />
          </main>
        </div>
      )}
    </div>
  )
}
