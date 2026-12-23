import { useBackgroundLoadsStore } from "@/lib/notices/use-background-loads-store"
import { applyIdMigration, loadVaultData, type LoadVaultResult } from "@/lib/storage"
import { StorageOperationError } from "@/lib/storage/operation-error"
import { useVaultStore } from "./use-vault-store"

/**
 * Opens a vault in one pass over its notes. Only when a note without an `amby-id` stops that pass
 * (nothing is written by then) does the ID migration run, with its journal and backup, and the
 * vault is opened after it.
 */
export async function openVault(path: string): Promise<LoadVaultResult> {
  const { setOpening } = useBackgroundLoadsStore.getState()
  try {
    try {
      return await loadVaultData(path, { assignIds: false, onProgress: setOpening })
    } catch (error) {
      if (!(error instanceof StorageOperationError && error.code === "vaultNeedsIds")) throw error
    }
    setOpening(null)
    await applyIdMigration(path, (done, total) =>
      useVaultStore.setState({ preparing: { done, total } }),
    )
    useVaultStore.setState({ preparing: null })
    return await loadVaultData(path, { assignIds: true, onProgress: setOpening })
  } finally {
    setOpening(null)
  }
}
