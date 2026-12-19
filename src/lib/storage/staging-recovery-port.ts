import type { StagingRecoveryEntry } from "./types"

/** Crash leftovers are separate from archive items and history snapshots.
 * A restore creates a new copy. Only a separate confirmed deletion removes the original.
 */
export interface StagingRecoveryPort {
  listStagingRecovery(): Promise<StagingRecoveryEntry[]>
  restoreStagingRecoveryCopy(id: string): Promise<string>
  deleteStagingRecovery(id: string): Promise<void>
}
