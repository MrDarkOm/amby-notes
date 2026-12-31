import type { StagingRecoveryPort } from "./staging-recovery-port"
import type {
  IconsFavorites,
  CredentialInfo,
  CustomProperty,
  FileMetadata,
  FsMutationResult,
  HistoryCleanupPreview,
  HistoryCleanupResult,
  HistoryRetention,
  HistoryStats,
  IdMigrationProgress,
  IdMigrationRecovery,
  IdMigrationRecoveryAction,
  ImportedAsset,
  ImportFilesResult,
  PageInfo,
  LayerKind,
  LayerResult,
  LinkGraph,
  LoadVaultResult,
  PathsRefresh,
  NoteReadOutcome,
  NoteOpenOutcome,
  NoteLayers,
  NoteProperties,
  SearchResult,
  SnapshotEntry,
  SnapshotText,
  ArchiveEntry,
  TrashEntry,
  TrashPreview,
  TreeItem,
  OpenVaultOptions,
  VaultTagEntry,
  WriteNoteOutcome,
  DeleteMode,
} from "./types"
import type { DatabasePort } from "./database-port"
import type { ProjectPort } from "./project-port"
import type { NoteModulesPort } from "./note-modules-port"
import type { UndoPort } from "./undo-port"
import type { AndroidVaultPort } from "./android-vault-port"

export interface WriteNoteOptions {
  /**
   * The editor may be writing a block in its own form for the first time since the note
   * was loaded: the replaced file is kept in history regardless of autosave coalescing.
   */
  rewritesSource?: boolean
}

export interface StoragePort
  extends
    DatabasePort,
    ProjectPort,
    NoteModulesPort,
    UndoPort,
    StagingRecoveryPort,
    AndroidVaultPort {
  // Vault Lifecycle & Index
  openVault(): Promise<string | null>
  startVaultWatcher(vaultPath: string): Promise<void>
  stopVaultWatcher(): Promise<void>
  loadVaultData(vaultPath: string, options?: OpenVaultOptions): Promise<LoadVaultResult>
  loadActiveVaultData(): Promise<LoadVaultResult>
  reindexActiveVaultData(): Promise<LoadVaultResult>
  /**
   * Index and tree update for the given paths only. `null`: not expressible as a point update,
   * so the caller has to run `loadActiveVaultData`.
   */
  refreshVaultPaths(paths: string[]): Promise<PathsRefresh | null>
  applyIdMigration(vaultPath: string, onProgress?: IdMigrationProgress): Promise<void>
  inspectIdMigrations(vaultPath: string): Promise<IdMigrationRecovery[]>
  recoverIdMigration(
    vaultPath: string,
    journalPath: string,
    action: IdMigrationRecoveryAction,
    onProgress?: IdMigrationProgress,
  ): Promise<IdMigrationRecovery>
  listFiles(vaultPath: string): Promise<TreeItem[]>

  // Notes & Text Files
  readFile(path: string): Promise<string>
  openNote(vaultPath: string, noteId: string, operationId?: string): Promise<NoteOpenOutcome>
  readNote(vaultPath: string, noteId: string, operationId?: string): Promise<NoteReadOutcome>
  /** Returns the new revision. `expectedRevision` makes the write conditional. */
  /** `overwritesConflict`: the person chose to replace another program's version, which is always kept. */
  writeFile(
    path: string,
    content: string,
    expectedRevision?: string,
    overwritesConflict?: boolean,
  ): Promise<string>
  /** SHA-256 of the raw bytes, or "" when the file does not exist. */
  getFileRevision(path: string): Promise<string>
  writeNote(
    vaultPath: string,
    noteId: string,
    content: string,
    expectedGeneration: number | null,
    expectedRevision: string,
    originWindow: string,
    operationId?: string,
    options?: WriteNoteOptions,
  ): Promise<WriteNoteOutcome>
  restoreDeletedNote(
    vaultPath: string,
    noteId: string,
    path: string,
    content: string,
    sourceTemplate: string,
    expectedGeneration: number | null,
    originWindow: string,
  ): Promise<WriteNoteOutcome>
  saveConflictCopy(path: string, content: string): Promise<string>
  createNote(vaultPath: string, parentPath: string, name: string): Promise<FsMutationResult>
  createFolder(vaultPath: string, name: string): Promise<string>
  createCanvasFile(vaultPath: string, parentPath: string | null, name: string): Promise<string>
  attachCanvasToNote(vaultPath: string, canvasPath: string): Promise<FsMutationResult>
  createSketchFile(vaultPath: string, parentPath: string | null, name: string): Promise<string>
  attachSketchToNote(vaultPath: string, sketchPath: string): Promise<FsMutationResult>
  renameItem(vaultPath: string, path: string, newName: string): Promise<FsMutationResult>
  moveItem(vaultPath: string, sourcePath: string, targetPath: string): Promise<FsMutationResult>
  deleteItem(vaultPath: string, path: string, mode?: DeleteMode): Promise<FsMutationResult>
  archiveItem(vaultPath: string, path: string): Promise<FsMutationResult>

  // Layers
  noteLayers(notePath: string): Promise<NoteLayers>
  createLayer(notePath: string, kind: LayerKind): Promise<LayerResult>
  unlinkLayer(vaultPath: string, notePath: string, kind: LayerKind): Promise<FsMutationResult>
  deleteLayer(vaultPath: string, notePath: string, kind: LayerKind): Promise<FsMutationResult>

  // Metadata & Properties
  getNoteMetadata(vaultPath: string, noteId: string): Promise<FileMetadata>
  getFileMetadata(path: string): Promise<FileMetadata>
  getNoteProperties(vaultPath: string, noteId: string): Promise<NoteProperties>
  /** Writes the app-owned `amby-pages` flag, or removes it for `null`. */
  setNotePagesFlag(vaultPath: string, noteId: string, flag: boolean | null): Promise<void>
  upsertCustomProperty(
    vaultPath: string,
    noteId: string,
    property: CustomProperty,
  ): Promise<CustomProperty>
  deleteCustomProperty(vaultPath: string, noteId: string, propertyId: string): Promise<void>
  reorderCustomProperties(vaultPath: string, noteId: string, propertyIds: string[]): Promise<void>
  backupCustomProperties(vaultPath: string, noteId: string): Promise<string>
  getLinkGraph(vaultPath: string): Promise<LinkGraph>
  listTags(vaultPath: string): Promise<VaultTagEntry[]>
  searchNotes(query: string): Promise<SearchResult[]>

  // History & Trash
  listSnapshots(sourcePath: string): Promise<SnapshotEntry[]>
  getHistoryStats(): Promise<HistoryStats>
  previewHistoryCleanup(
    retention: HistoryRetention,
    sourcePath?: string,
  ): Promise<HistoryCleanupPreview>
  cleanupHistory(retention: HistoryRetention, sourcePath?: string): Promise<HistoryCleanupResult>
  restoreSnapshot(snapshotId: string): Promise<string>
  deleteSnapshot(snapshotId: string): Promise<void>
  readSnapshotText(snapshotId: string): Promise<SnapshotText>
  listTrash(): Promise<TrashEntry[]>
  restoreTrash(trashId: string): Promise<FsMutationResult>
  /** The files of the archive `.amby/archive/` (К6). */
  listArchive(vaultPath: string): Promise<ArchiveEntry[]>
  readArchivePreview(archiveId: string, relativePath: string): Promise<TrashPreview>
  /** Without replacing: the final path is `primaryPath` of the result (К6). */
  restoreArchive(archiveId: string, vaultPath: string): Promise<FsMutationResult>
  /** «Удалить из архива» by the setting of К4; `archive` here means the system trash. */
  purgeArchive(archiveId: string, mode: DeleteMode): Promise<void>

  // System & Assets
  openInExplorer(path: string): Promise<void>
  /** Shows the folder of a known vault (by its id in the list of vaults) in the file manager. */
  revealVaultFolder(id: string): Promise<void>
  /** Shows the app's own data folder in the file manager. */
  revealAppDataFolder(): Promise<void>
  /** Opens an attachment of a note with the system program; the backend decides if it may be. */
  openAttachment(notePath: string, attachmentPath: string): Promise<void>
  /** Asks where to save a copy of a note's attachment; the chosen path, or `null` when cancelled. */
  saveAttachmentCopy(notePath: string, attachmentPath: string): Promise<string | null>
  /** Opens an http(s) address in the system browser; the backend decides if it may be. */
  openWebAddress(address: string): Promise<void>
  /** Asks one web page for its title and description; the backend decides if it may be asked. */
  fetchPageInfo(address: string): Promise<PageInfo>
  pickAssetFile(imagesOnly: boolean): Promise<string | null>
  importAsset(
    vaultPath: string,
    notePath: string,
    sourcePath: string,
  ): Promise<ImportedAsset | null>
  /** Copies files and folders from outside into a vault folder (the root when `null`); never replaces. */
  importFiles(targetDir: string | null, sources: string[]): Promise<ImportFilesResult>
  importAssetBytes(
    vaultPath: string,
    notePath: string,
    bytes: Uint8Array,
    suggestedExt: string,
  ): Promise<ImportedAsset | null>
  toAssetUrl(absPath: string): Promise<string>
  exportTextFile(contents: string, defaultName: string): Promise<string | null>
  importTextFile(): Promise<string | null>

  // Tiered Settings & App Data
  readGlobalRaw(file: string): Promise<string | null>
  writeGlobalRaw(file: string, contents: string): Promise<void>
  compareWriteGlobalRaw(file: string, expected: string | null, contents: string): Promise<boolean>
  loadIconsFavorites(expectedGeneration: number): Promise<IconsFavorites>
  setVaultIcon(id: string, icon: string, expectedGeneration: number): Promise<void>
  setVaultFavorite(id: string, favorited: boolean, expectedGeneration: number): Promise<void>
  writeVaultSession(contents: string, expectedGeneration: number | null): Promise<void>
  readVaultRaw(rel: string): Promise<string | null>
  compareWriteWorkspaceConfig(
    expected: string | null,
    contents: string,
    expectedGeneration: number | null,
  ): Promise<boolean>
  writeVaultRaw(rel: string, contents: string, expectedGeneration?: number | null): Promise<void>
  deleteVaultMeta(rel: string, expectedGeneration: number): Promise<void>

  // AI Credentials
  storeAiCredential(credentialId: string, secret: string): Promise<void>
  deleteAiCredential(credentialId: string): Promise<void>
  deleteUnreferencedAiCredential(credentialId: string): Promise<boolean>
  inspectAiCredential(credentialId: string): Promise<CredentialInfo>
}
