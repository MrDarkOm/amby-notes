import { logger, traceOperation } from "../logger"
import type { WriteNoteOptions } from "./port"
import type {
  FsMutationResult,
  IdMigrationProgress,
  IdMigrationRecovery,
  IdMigrationRecoveryAction,
  LoadVaultResult,
  PathsRefresh,
  NoteReadOutcome,
  NoteOpenOutcome,
  SearchResult,
  OpenVaultOptions,
  WriteNoteOutcome,
} from "./types"
import { notesRepository } from "./adapter-instance"

// Vault & Notes
export const openVault = (): Promise<string | null> => notesRepository.openVault()
export const startVaultWatcher = (vaultPath: string): Promise<void> =>
  traceOperation("watcher.start", {}, () => notesRepository.startVaultWatcher(vaultPath))
export const stopVaultWatcher = (): Promise<void> =>
  traceOperation("watcher.stop", {}, () => notesRepository.stopVaultWatcher())
export const loadVaultData = (
  vaultPath: string,
  options?: OpenVaultOptions,
): Promise<LoadVaultResult> =>
  traceOperation("index.load", {}, () => notesRepository.loadVaultData(vaultPath, options))
export const loadActiveVaultData = (): Promise<LoadVaultResult> =>
  traceOperation("index.refresh", {}, () => notesRepository.loadActiveVaultData())
export const refreshVaultPaths = (paths: string[]): Promise<PathsRefresh | null> =>
  traceOperation("index.refreshPaths", { count: paths.length }, () =>
    notesRepository.refreshVaultPaths(paths),
  )
export const reindexActiveVaultData = (): Promise<LoadVaultResult> =>
  traceOperation("index.rebuild", {}, () => notesRepository.reindexActiveVaultData())
/** The ID migrations of a vault that were interrupted: they are finished or rolled back first. */
export const inspectIdMigrations = (vaultPath: string): Promise<IdMigrationRecovery[]> =>
  notesRepository.inspectIdMigrations(vaultPath)
export const applyIdMigration = (
  vaultPath: string,
  onProgress?: IdMigrationProgress,
): Promise<void> => notesRepository.applyIdMigration(vaultPath, onProgress)
export const recoverIdMigration = (
  vaultPath: string,
  journalPath: string,
  action: IdMigrationRecoveryAction,
  onProgress?: IdMigrationProgress,
): Promise<IdMigrationRecovery> =>
  notesRepository.recoverIdMigration(vaultPath, journalPath, action, onProgress)
export const readFile = (path: string): Promise<string> =>
  traceOperation("storage.read_file", {}, () => notesRepository.readFile(path))
export const searchNotes = (query: string): Promise<SearchResult[]> =>
  traceOperation("search.notes", {}, () => notesRepository.searchNotes(query))
export const openNote = (vaultPath: string, noteId: string): Promise<NoteOpenOutcome> => {
  return traceOperation("storage.read_note", { noteId }, (operationId) =>
    notesRepository.openNote(vaultPath, noteId, operationId),
  )
}
export const readNote = (vaultPath: string, noteId: string): Promise<NoteReadOutcome> => {
  return traceOperation("storage.read_note", { noteId }, (operationId) =>
    notesRepository.readNote(vaultPath, noteId, operationId),
  )
}
export const writeFile = (
  path: string,
  content: string,
  operationId?: string,
  expectedRevision?: string,
  overwritesConflict?: boolean,
): Promise<string> =>
  traceOperation(
    "storage.write_file",
    {},
    () => notesRepository.writeFile(path, content, expectedRevision, overwritesConflict),
    { operationId },
  )
export const getFileRevision = (path: string): Promise<string> =>
  notesRepository.getFileRevision(path)
export const writeNote = (
  vaultPath: string,
  noteId: string,
  content: string,
  expectedGeneration: number | null,
  expectedRevision: string,
  originWindow: string,
  operationId?: string,
  options?: WriteNoteOptions,
): Promise<WriteNoteOutcome> => {
  return traceOperation(
    "storage.write_note",
    { noteId },
    (id) =>
      notesRepository.writeNote(
        vaultPath,
        noteId,
        content,
        expectedGeneration,
        expectedRevision,
        originWindow,
        id,
        options,
      ),
    { operationId },
  )
}
export const restoreDeletedNote = (
  vaultPath: string,
  noteId: string,
  path: string,
  content: string,
  sourceTemplate: string,
  expectedGeneration: number | null,
  originWindow: string,
): Promise<WriteNoteOutcome> =>
  notesRepository.restoreDeletedNote(
    vaultPath,
    noteId,
    path,
    content,
    sourceTemplate,
    expectedGeneration,
    originWindow,
  )
export const saveConflictCopy = (path: string, content: string): Promise<string> =>
  notesRepository.saveConflictCopy(path, content)
export const createNote = (
  vaultPath: string,
  parentPath: string,
  name: string,
): Promise<FsMutationResult> => {
  logger.info("storage.create_note", { parentPath, name })
  return notesRepository.createNote(vaultPath, parentPath, name)
}
