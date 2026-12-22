import type { RecoveryIssue, StagingRecoveryEntry } from "./types"

/** Crash leftovers are separate from archive items and history snapshots.
 * A restore creates a new copy. Only a separate confirmed deletion removes the original.
 */
export interface StagingRecoveryPort {
  /** Journals recovery could not finish or set aside. Read-only: nothing here removes one. */
  listRecoveryIssues(vaultPath: string): Promise<RecoveryIssue[]>
  /** Tries the recovery again, as opening the vault does, and returns what is left. */
  retryRecovery(vaultPath: string): Promise<RecoveryIssue[]>
  listStagingRecovery(): Promise<StagingRecoveryEntry[]>
  restoreStagingRecoveryCopy(id: string): Promise<string>
  deleteStagingRecovery(id: string): Promise<void>
}
