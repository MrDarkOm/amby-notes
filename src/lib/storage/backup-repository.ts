import {
  type BackupCatalog,
  type BackupInfo,
  type RestoredBackup,
  type SyncError,
} from "../bindings"
import { commands } from "./ordered-commands"
import { callCommand, type Result } from "./ipc-result"
export type { BackupCatalog, BackupInfo }

export class BackupOperationError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = "BackupOperationError"
  }
}
export interface BackupPort {
  available: boolean
  list(vault: string): Promise<BackupCatalog>
  verify(generation: number, id: string): Promise<BackupInfo>
  restore(generation: number, id: string, operationId: string): Promise<RestoredBackup | null>
  remove(generation: number, id: string): Promise<void>
  reveal(generation: number, id: string): Promise<void>
}
const call = <T>(command: Promise<Result<T, SyncError>>) =>
  callCommand(command, (error) => new BackupOperationError(error?.code ?? "backup_failed"))
const unavailable = async (): Promise<never> => {
  throw new BackupOperationError("unavailable")
}
const unavailableBackupPort: BackupPort = {
  available: false,
  list: unavailable,
  verify: unavailable,
  restore: unavailable,
  remove: unavailable,
  reveal: unavailable,
}
export function createBackupPort(native: boolean): BackupPort {
  if (!native) return unavailableBackupPort
  return {
    available: true,
    list: (vault) => call(commands.listVaultBackups(vault)),
    verify: (generation, id) => call(commands.verifyVaultBackup(generation, id)),
    restore: (generation, id, operationId) =>
      call(commands.restoreVaultBackup(generation, id, operationId)),
    remove: async (generation, id) => {
      await call(commands.deleteVaultBackup(generation, id))
    },
    reveal: async (generation, id) => {
      await call(commands.revealVaultBackup(generation, id))
    },
  }
}
