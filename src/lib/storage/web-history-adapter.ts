import {
  webHistoryPreview,
  webHistoryStats,
  webHistoryUnavailable,
  webTrashUnavailable,
} from "./web-history"
import type {
  FsMutationResult,
  HistoryCleanupPreview,
  HistoryCleanupResult,
  HistoryRetention,
  HistoryStats,
  SnapshotEntry,
  SnapshotText,
  ArchiveEntry,
  DeleteMode,
  RecoveryIssue,
  StagingRecoveryEntry,
  TrashEntry,
  TrashPreview,
} from "./types"
import { WebPropertiesAdapter } from "./web-properties-adapter"

/** History, recovery, trash and archive. */
export class WebHistoryAdapter extends WebPropertiesAdapter {
  async listSnapshots(_sourcePath: string): Promise<SnapshotEntry[]> {
    return []
  }

  async getHistoryStats(): Promise<HistoryStats> {
    return webHistoryStats()
  }

  async previewHistoryCleanup(
    _retention: HistoryRetention,
    _sourcePath?: string,
  ): Promise<HistoryCleanupPreview> {
    return webHistoryPreview()
  }

  async cleanupHistory(
    _retention: HistoryRetention,
    _sourcePath?: string,
  ): Promise<HistoryCleanupResult> {
    return webHistoryUnavailable()
  }

  async restoreSnapshot(_snapshotId: string): Promise<string> {
    return webHistoryUnavailable()
  }

  async deleteSnapshot(_snapshotId: string): Promise<void> {
    return webHistoryUnavailable()
  }

  async readSnapshotText(_snapshotId: string): Promise<SnapshotText> {
    return webHistoryUnavailable()
  }

  async listTrash(): Promise<TrashEntry[]> {
    return []
  }

  /** The browser adapter writes no recovery journals, so none can be left. */
  async listRecoveryIssues(_vaultPath: string): Promise<RecoveryIssue[]> {
    return []
  }

  async retryRecovery(_vaultPath: string): Promise<RecoveryIssue[]> {
    return webTrashUnavailable()
  }

  async listStagingRecovery(): Promise<StagingRecoveryEntry[]> {
    return []
  }

  async restoreStagingRecoveryCopy(_id: string): Promise<string> {
    return webTrashUnavailable()
  }

  async deleteStagingRecovery(_id: string): Promise<void> {
    return webTrashUnavailable()
  }

  async restoreTrash(_trashId: string): Promise<FsMutationResult> {
    return webTrashUnavailable()
  }

  async listArchive(_vaultPath: string): Promise<ArchiveEntry[]> {
    return []
  }

  async readArchivePreview(_archiveId: string, _relativePath: string): Promise<TrashPreview> {
    return webTrashUnavailable()
  }

  async restoreArchive(_archiveId: string, _vaultPath: string): Promise<FsMutationResult> {
    return webTrashUnavailable()
  }

  async purgeArchive(_archiveId: string, _mode: DeleteMode): Promise<void> {
    return webTrashUnavailable()
  }
}
