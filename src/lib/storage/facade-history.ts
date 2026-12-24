import type {
  FsMutationResult,
  DeleteMode,
  HistoryCleanupPreview,
  HistoryCleanupResult,
  HistoryRetention,
  HistoryStats,
  SnapshotEntry,
  SnapshotText,
  ArchiveEntry,
  RecoveryIssue,
  StagingRecoveryEntry,
  TrashEntry,
  TrashPreview,
} from "./types"
import { getAdapter, historyRepository } from "./adapter-instance"

// History, Trash & Refactoring
export const listSnapshots = (sourcePath: string): Promise<SnapshotEntry[]> =>
  historyRepository.listSnapshots(sourcePath)
export const getHistoryStats = (): Promise<HistoryStats> => historyRepository.getHistoryStats()
export const previewHistoryCleanup = (
  retention: HistoryRetention,
  sourcePath?: string,
): Promise<HistoryCleanupPreview> => historyRepository.previewHistoryCleanup(retention, sourcePath)
export const cleanupHistory = (
  retention: HistoryRetention,
  sourcePath?: string,
): Promise<HistoryCleanupResult> => historyRepository.cleanupHistory(retention, sourcePath)
export const restoreSnapshot = (snapshotId: string): Promise<string> =>
  historyRepository.restoreSnapshot(snapshotId)
export const deleteSnapshot = (snapshotId: string): Promise<void> =>
  historyRepository.deleteSnapshot(snapshotId)
export const readSnapshotText = (snapshotId: string): Promise<SnapshotText> =>
  historyRepository.readSnapshotText(snapshotId)
export const listTrash = (): Promise<TrashEntry[]> => historyRepository.listTrash()
export const listRecoveryIssues = (vaultPath: string): Promise<RecoveryIssue[]> =>
  getAdapter().listRecoveryIssues(vaultPath)
export const retryRecovery = (vaultPath: string): Promise<RecoveryIssue[]> =>
  getAdapter().retryRecovery(vaultPath)
export const listStagingRecovery = (): Promise<StagingRecoveryEntry[]> =>
  getAdapter().listStagingRecovery()
export const restoreStagingRecoveryCopy = (id: string): Promise<string> =>
  getAdapter().restoreStagingRecoveryCopy(id)
export const deleteStagingRecovery = (id: string): Promise<void> =>
  getAdapter().deleteStagingRecovery(id)
export const restoreTrash = (trashId: string): Promise<FsMutationResult> =>
  historyRepository.restoreTrash(trashId)
export const listArchive = (vaultPath: string): Promise<ArchiveEntry[]> =>
  historyRepository.listArchive(vaultPath)
export const readArchivePreview = (archiveId: string, relativePath = ""): Promise<TrashPreview> =>
  historyRepository.readArchivePreview(archiveId, relativePath)
export const restoreArchive = (archiveId: string, vaultPath: string): Promise<FsMutationResult> =>
  historyRepository.restoreArchive(archiveId, vaultPath)
export const purgeArchive = (archiveId: string, mode: DeleteMode): Promise<void> =>
  historyRepository.purgeArchive(archiveId, mode)
