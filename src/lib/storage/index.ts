import { createBackupPort } from "./backup-repository"
import { createCliPathPort } from "./cli-path-repository"
import { createMcpClientsPort } from "./mcp-clients-repository"
import { createDatabaseLayoutPort } from "./database-layout-repository"
import { createAiChatRepository } from "./ai-chat-repository"
import { DesktopAdapter } from "./desktop-adapter"
import { WebAdapter } from "./web-adapter"
import { NotesRepository } from "./notes-repository"
import { MutationsRepository } from "./mutations-repository"
import { AssetsRepository } from "./assets-repository"
import { HistoryRepository } from "./history-repository"
import { SettingsRepository } from "./settings-repository"
import { configureDebugRepositoryRuntime } from "./debug-repository"
import { commands } from "../bindings"
import { unwrapCommand, type Result } from "./ipc-result"
import { logger, traceOperation } from "../logger"
import type { StoragePort, WriteNoteOptions } from "./port"
import type {
  CreateDatabaseRequest,
  CreateDatabaseOfKindRequest,
  DatabaseAgentGuide,
  CreateDatabasePropertyRequest,
  ChangeDatabasePropertyTypeRequest,
  DeleteDatabasePropertyRequest,
  ReorderDatabasePropertiesRequest,
  RenameDatabasePropertyRequest,
  UpdateDatabasePropertyOptionsRequest,
  UpdateDatabasePropertyConfigRequest,
  RenameDatabaseRequest,
  DatabaseQueryRequest,
  DatabaseValueBatchRequest,
  CreateDatabaseRowRequest,
  DuplicateDatabaseRowRequest,
  ImportDatabaseAssetRequest,
  ConfigureDatabaseRollupRequest,
  ResolveDatabaseAssetPathsRequest,
  SearchRelationCandidatesRequest,
  ResolveRecordReferencesRequest,
  DatabaseYamlSyncRequest,
  DatabaseYamlResolveRequest,
  CreateDatabaseViewRequest,
  DatabaseViewRequest,
  RenameDatabaseViewRequest,
  UpdateDatabaseViewConfigRequest,
  DeleteDatabaseViewRequest,
  ReorderDatabaseViewsRequest,
  DatabaseAggregateRequest,
  DatabaseChangedPayload,
  UpdateDatabaseRelationValueRequest,
} from "./database-types"
import type {
  AddStoryLinksRequest,
  EnsurePlotLinksRequest,
  UpdateDossierTemplateRequest,
  AddTextStatusRequest,
  RestoreStoryFileRequest,
  CreateStoryRequest,
  CreateWorkshopEntityRequest,
  CompleteWorkshopRequest,
  InitWorkshopRequest,
  CreateWorkshopSectionRequest,
  CreateTextPageRequest,
  MoveTextPageRequest,
  RemoveWorkshopSectionRequest,
  ReorderWorkshopSectionsRequest,
  UpdateWorkshopRequest,
  UpdateTextLevelsRequest,
  WorkshopImportRequest,
} from "./project-types"
import type {
  IconsFavorites,
  CredentialInfo,
  CustomProperty,
  FileMetadata,
  FsMutationResult,
  UndoRecord,
  DeleteMode,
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
  NoteLayers,
  NoteProperties,
  SearchResult,
  SettingsReadResult,
  SnapshotEntry,
  SnapshotText,
  ArchiveEntry,
  RecoveryIssue,
  StagingRecoveryEntry,
  TrashEntry,
  TrashPreview,
  OpenVaultOptions,
  VaultTagEntry,
  WriteNoteOutcome,
} from "./types"

export * from "./types"
export * from "./port"
export * from "./database-port"
export * from "./database-types"
export * from "./project-port"
export * from "./project-types"
export * from "./desktop-adapter"
export * from "./web-adapter"
export * from "./notes-repository"
export * from "./mutations-repository"
export * from "./assets-repository"
export * from "./history-repository"
export * from "./settings-repository"
export * from "./debug-repository"
export * from "./ai-chat-repository"
export { StorageOperationError } from "./operation-error"

export const isTauri = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window

configureDebugRepositoryRuntime({ isNative: isTauri })

let adapterInstance: StoragePort | null = null

function getStorageAdapter(): StoragePort {
  if (!adapterInstance) {
    adapterInstance = isTauri() ? new DesktopAdapter() : new WebAdapter()
  }
  return adapterInstance
}

export function setStorageAdapter(adapter: StoragePort | null): void {
  adapterInstance = adapter
}

const getAdapter = () => getStorageAdapter()

export const notesRepository = new NotesRepository(getAdapter)
export const mutationsRepository = new MutationsRepository(getAdapter)
const assetsRepository = new AssetsRepository(getAdapter)
const historyRepository = new HistoryRepository(getAdapter)
export const settingsRepository = new SettingsRepository(getAdapter)

export function loadIconsFavorites(expectedGeneration: number): Promise<IconsFavorites> {
  return getAdapter().loadIconsFavorites(expectedGeneration)
}

export function setVaultIcon(id: string, icon: string, expectedGeneration: number): Promise<void> {
  return getAdapter().setVaultIcon(id, icon, expectedGeneration)
}

export function setVaultFavorite(
  id: string,
  favorited: boolean,
  expectedGeneration: number,
): Promise<void> {
  return getAdapter().setVaultFavorite(id, favorited, expectedGeneration)
}

export function writeVaultSession(
  contents: string,
  expectedGeneration: number | null,
): Promise<void> {
  return getAdapter().writeVaultSession(contents, expectedGeneration)
}

// ── Public Facade Functions ─────────────────────────────────────────────────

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
export const getNoteMetadata = (vaultPath: string, noteId: string): Promise<FileMetadata> =>
  notesRepository.getNoteMetadata(vaultPath, noteId)
export const getNoteProperties = (vaultPath: string, noteId: string): Promise<NoteProperties> =>
  notesRepository.getNoteProperties(vaultPath, noteId)
export const setNotePagesFlag = (
  vaultPath: string,
  noteId: string,
  flag: boolean | null,
): Promise<void> => getAdapter().setNotePagesFlag(vaultPath, noteId, flag)
export const upsertCustomProperty = (
  vaultPath: string,
  noteId: string,
  property: CustomProperty,
): Promise<CustomProperty> => {
  logger.info("storage.upsert_custom_property", {
    noteId,
    propertyId: property.id,
    name: property.name,
    propertyType: property.propertyType,
  })
  return notesRepository.upsertCustomProperty(vaultPath, noteId, property)
}
// Commands of the new format of the properties, by the name of the property (docs/sync-plan.md,
// З60). They exist in the desktop application only; the browser keeps the old contract below.
const byName = <T>(command: () => Promise<Result<T, string>>): Promise<T> => {
  if (!isTauri()) return Promise.reject(new Error("Properties by name need the desktop app"))
  return unwrapCommand<T>(command())
}
export const createProperty = (
  vaultPath: string,
  noteId: string,
  property: Pick<CustomProperty, "name" | "icon" | "propertyType" | "settings" | "value">,
): Promise<string> => {
  void vaultPath
  return byName(() =>
    commands.createNoteProperty(
      noteId,
      property.name,
      property.icon,
      property.propertyType,
      property.settings,
      property.value,
    ),
  )
}
export const setPropertyAppearance = (
  vaultPath: string,
  noteId: string,
  name: string,
  icon: string,
  settings: string,
): Promise<void> => {
  void vaultPath
  return byName(() => commands.setNotePropertyAppearance(noteId, name, icon, settings)).then(
    () => undefined,
  )
}
export const setPropertyIcon = (
  vaultPath: string,
  noteId: string,
  name: string,
  icon: string,
): Promise<void> => {
  void vaultPath
  return byName(() => commands.setNotePropertyAppearance(noteId, name, icon, null)).then(
    () => undefined,
  )
}
export const setPropertySettings = (
  vaultPath: string,
  noteId: string,
  name: string,
  settings: string,
): Promise<void> => {
  void vaultPath
  return byName(() => commands.setNotePropertyAppearance(noteId, name, null, settings)).then(
    () => undefined,
  )
}
export const renameProperty = (
  vaultPath: string,
  noteId: string,
  name: string,
  newName: string,
): Promise<void> => {
  void vaultPath
  return byName(() => commands.renameNoteProperty(noteId, name, newName)).then(() => undefined)
}
export const changePropertyType = (
  vaultPath: string,
  noteId: string,
  name: string,
  propertyType: string,
): Promise<void> => {
  void vaultPath
  return byName(() => commands.changeNotePropertyType(noteId, name, propertyType)).then(
    () => undefined,
  )
}
export const setPropertyValue = (
  vaultPath: string,
  noteId: string,
  name: string,
  value: string,
): Promise<void> => {
  void vaultPath
  return byName(() => commands.setNotePropertyValue(noteId, name, value)).then(() => undefined)
}
export const setPropertyList = (
  vaultPath: string,
  noteId: string,
  name: string,
  items: string[],
): Promise<void> => {
  void vaultPath
  return byName(() => commands.setNotePropertyList(noteId, name, items)).then(() => undefined)
}
export const reorderProperties = (
  vaultPath: string,
  noteId: string,
  names: string[],
): Promise<void> => {
  void vaultPath
  return byName(() => commands.reorderNoteProperties(noteId, names)).then(() => undefined)
}
export const deletePropertyByName = (
  vaultPath: string,
  noteId: string,
  name: string,
): Promise<void> => {
  void vaultPath
  return byName(() => commands.deleteNoteProperty(noteId, name)).then(() => undefined)
}
export const deleteCustomProperty = (
  vaultPath: string,
  noteId: string,
  propertyId: string,
): Promise<void> => {
  logger.info("storage.delete_custom_property", { noteId, propertyId })
  return notesRepository.deleteCustomProperty(vaultPath, noteId, propertyId)
}
export const reorderCustomProperties = (
  vaultPath: string,
  noteId: string,
  propertyIds: string[],
): Promise<void> => {
  logger.info("storage.reorder_custom_properties", { noteId, count: propertyIds.length })
  return notesRepository.reorderCustomProperties(vaultPath, noteId, propertyIds)
}
export const backupCustomProperties = (vaultPath: string, noteId: string): Promise<string> =>
  notesRepository.backupCustomProperties(vaultPath, noteId)
export const getLinkGraph = (vaultPath: string): Promise<LinkGraph> =>
  notesRepository.getLinkGraph(vaultPath)
export const listTags = (vaultPath: string): Promise<VaultTagEntry[]> =>
  notesRepository.listTags(vaultPath)

// Database runtime skeleton (DB-02). Discovery and durable files begin in DB-03/04.
export const getDatabaseModuleState = () => getAdapter().getDatabaseModuleState()
export const setDatabaseModuleEnabled = (enabled: boolean, expectedGeneration: number) =>
  getAdapter().setDatabaseModuleEnabled(enabled, expectedGeneration)
export const rebuildDatabaseProjection = () =>
  traceOperation("database.rebuild", {}, () => getAdapter().rebuildDatabaseProjection())
export const refreshDatabaseChange = (change: DatabaseChangedPayload) =>
  traceOperation("database.refresh", {}, () => getAdapter().refreshDatabaseChange(change))
export const createDatabase = (request: CreateDatabaseRequest) => {
  logger.info("storage.create_database", {
    name: request.name,
    parentPath: request.parentPath,
    mode: request.mode,
  })
  return getAdapter().createDatabase(request)
}
export const agentGuideSupported = () => getAdapter().supportsAgentGuide
export const getDatabaseAgentGuide = (
  databaseId: string,
  expectedGeneration: number,
): Promise<DatabaseAgentGuide> => {
  logger.info("storage.get_database_agent_guide", { databaseId })
  return getAdapter().getDatabaseAgentGuide(databaseId, expectedGeneration)
}
export const databaseKindsSupported = () => getAdapter().supportsDatabaseKinds
export const createDatabaseOfKind = (request: CreateDatabaseOfKindRequest) => {
  logger.info("storage.create_database_of_kind", {
    name: request.name,
    parentPath: request.parentPath,
    kind: request.kind,
  })
  return getAdapter().createDatabaseOfKind(request)
}
export const createDatabaseProperty = (request: CreateDatabasePropertyRequest) => {
  logger.info("storage.create_database_property", {
    databaseId: request.databaseId,
    name: request.name,
    propertyType: request.propertyType,
  })
  return getAdapter().createDatabaseProperty(request)
}
export const changeDatabasePropertyType = (request: ChangeDatabasePropertyTypeRequest) => {
  logger.info("storage.change_database_property_type", {
    databaseId: request.databaseId,
    propertyId: request.propertyId,
    propertyType: request.propertyType,
  })
  return getAdapter().changeDatabasePropertyType(request)
}
export const deleteDatabaseProperty = (request: DeleteDatabasePropertyRequest) => {
  logger.info("storage.delete_database_property", {
    databaseId: request.databaseId,
    propertyId: request.propertyId,
  })
  return getAdapter().deleteDatabaseProperty(request)
}
export const renameDatabaseProperty = (request: RenameDatabasePropertyRequest) => {
  logger.info("storage.rename_database_property", {
    databaseId: request.databaseId,
    propertyId: request.propertyId,
    name: request.name,
  })
  return getAdapter().renameDatabaseProperty(request)
}
export const updateDatabasePropertyConfig = (request: UpdateDatabasePropertyConfigRequest) => {
  logger.info("storage.update_database_property_config", {
    databaseId: request.databaseId,
    propertyId: request.propertyId,
  })
  return getAdapter().updateDatabasePropertyConfig(request)
}
export const updateDatabasePropertyOptions = (request: UpdateDatabasePropertyOptionsRequest) => {
  logger.info("storage.update_database_property_options", {
    databaseId: request.databaseId,
    propertyId: request.propertyId,
    optionCount: request.options.length,
  })
  return getAdapter().updateDatabasePropertyOptions(request)
}
export const renameDatabase = (request: RenameDatabaseRequest) =>
  getAdapter().renameDatabase(request)
export const applyDatabaseValueBatch = (request: DatabaseValueBatchRequest) => {
  logger.info("storage.apply_database_value_batch", {
    databaseId: request.databaseId,
    updatesCount: request.cells.length,
  })
  return traceOperation(
    "database.write_batch",
    { databaseId: request.databaseId, count: request.cells.length },
    () => getAdapter().applyDatabaseValueBatch(request),
    { operationId: request.operationId },
  )
}
export const updateDatabaseRelationValue = (request: UpdateDatabaseRelationValueRequest) => {
  logger.info("storage.update_database_relation_value", {
    databaseId: request.databaseId,
    noteId: request.noteId,
  })
  return getAdapter().updateDatabaseRelationValue(request)
}
export const createDatabaseRow = (request: CreateDatabaseRowRequest) => {
  logger.info("storage.create_database_row", {
    databaseId: request.databaseId,
    title: request.title,
  })
  return getAdapter().createDatabaseRow(request)
}
export const duplicateDatabaseRow = (request: DuplicateDatabaseRowRequest) => {
  logger.info("storage.duplicate_database_row", {
    databaseId: request.databaseId,
    noteId: request.noteId,
  })
  return getAdapter().duplicateDatabaseRow(request)
}
export const importDatabaseAsset = (request: ImportDatabaseAssetRequest) =>
  getAdapter().importDatabaseAsset(request)
export const resolveDatabaseAssetPaths = (request: ResolveDatabaseAssetPathsRequest) =>
  getAdapter().resolveDatabaseAssetPaths(request)
export const searchRelationCandidates = (request: SearchRelationCandidatesRequest) =>
  getAdapter().searchRelationCandidates(request)
export const resolveRecordReferences = (request: ResolveRecordReferencesRequest) =>
  getAdapter().resolveRecordReferences(request)
export const configureDatabaseRollup = (request: ConfigureDatabaseRollupRequest) =>
  getAdapter().configureDatabaseRollup(request)
export const syncDatabaseYaml = (request: DatabaseYamlSyncRequest) =>
  traceOperation("database.sync_yaml", { databaseId: request.databaseId }, () =>
    getAdapter().syncDatabaseYaml(request),
  )
export const resolveDatabaseYamlConflict = (request: DatabaseYamlResolveRequest) =>
  getAdapter().resolveDatabaseYamlConflict(request)
export const listProjects = () => getAdapter().listProjects()
export const refreshProjects = (expectedGeneration: number) =>
  traceOperation("project.refresh", {}, () => getAdapter().refreshProjects(expectedGeneration))
export const initWorkshop = (request: InitWorkshopRequest) => {
  logger.info("storage.init_workshop", {
    path: request.path,
    operationId: request.operationId,
  })
  return getAdapter().initWorkshop(request)
}
export type { NoteTemplate } from "./note-modules-port"
export const listNoteTemplates = () => getAdapter().listNoteTemplates()
export const readNoteTemplate = (template: string, title: string) =>
  getAdapter().readNoteTemplate(template, title)
export const createNoteFromTemplate = (parentPath: string, name: string, template: string) => {
  logger.info("storage.create_note_from_template", { parentPath, name })
  return getAdapter().createNoteFromTemplate(parentPath, name, template)
}
export const openDailyNote = () => getAdapter().openDailyNote()
export const createNoteTemplate = (name: string) => {
  logger.info("storage.create_note_template", { name })
  return getAdapter().createNoteTemplate(name)
}
export const resolveWorkshopFolder = (pickedPath: string) =>
  getAdapter().resolveWorkshopFolder(pickedPath)
export const completeWorkshop = (request: CompleteWorkshopRequest) => {
  logger.info("storage.complete_workshop", {
    workshopId: request.workshopId,
    operationId: request.operationId,
  })
  return getAdapter().completeWorkshop(request)
}
export const createStory = (request: CreateStoryRequest) => {
  logger.info("storage.create_story", {
    workshopId: request.workshopId,
    title: request.title,
    operationId: request.operationId,
  })
  return getAdapter().createStory(request)
}
export const createWorkshopSection = (request: CreateWorkshopSectionRequest) => {
  logger.info("storage.create_workshop_section", {
    workshopId: request.workshopId,
    name: request.name,
    role: request.role,
    operationId: request.operationId,
  })
  return getAdapter().createWorkshopSection(request)
}
export const updateWorkshop = (request: UpdateWorkshopRequest) => {
  logger.info("storage.update_workshop", {
    workshopId: request.workshopId,
    operationId: request.operationId,
  })
  return getAdapter().updateWorkshop(request)
}
export const removeWorkshopSection = (request: RemoveWorkshopSectionRequest) => {
  logger.info("storage.remove_workshop_section", {
    workshopId: request.workshopId,
    sectionId: request.sectionId,
    operationId: request.operationId,
  })
  return getAdapter().removeWorkshopSection(request)
}
export const reorderWorkshopSections = (request: ReorderWorkshopSectionsRequest) => {
  logger.info("storage.reorder_workshop_sections", {
    workshopId: request.workshopId,
    count: request.sectionIds.length,
    operationId: request.operationId,
  })
  return getAdapter().reorderWorkshopSections(request)
}
export const updateTextLevels = (request: UpdateTextLevelsRequest) => {
  logger.info("storage.update_text_levels", {
    storyId: request.storyId,
    count: request.levels.length,
    operationId: request.operationId,
  })
  return getAdapter().updateTextLevels(request)
}
export const addTextStatus = (request: AddTextStatusRequest) => {
  logger.info("storage.add_text_status", {
    storyId: request.storyId,
    operationId: request.operationId,
  })
  return getAdapter().addTextStatus(request)
}
export const previewStoryRestore = (expectedGeneration: number, folderPath: string) =>
  getAdapter().previewStoryRestore(expectedGeneration, folderPath)
export const restoreStoryFile = (request: RestoreStoryFileRequest) => {
  logger.info("storage.restore_story_file")
  return getAdapter().restoreStoryFile(request)
}
export const addStoryLinks = (request: AddStoryLinksRequest) => {
  logger.info("storage.add_story_links", {
    sectionId: request.sectionId,
    operationId: request.operationId,
  })
  return getAdapter().addStoryLinks(request)
}
export const ensurePlotLinks = (request: EnsurePlotLinksRequest) => {
  logger.info("storage.ensure_plot_links", {
    target: request.target,
    storyId: request.storyId ?? null,
    operationId: request.operationId,
  })
  return getAdapter().ensurePlotLinks(request)
}
export const getDossierTemplate = (databaseId: string) =>
  getAdapter().getDossierTemplate(databaseId)
export const updateDossierTemplate = (request: UpdateDossierTemplateRequest) => {
  logger.info("storage.update_dossier_template", {
    databaseId: request.databaseId,
    sections: request.dossier.sections.length,
  })
  return getAdapter().updateDossierTemplate(request)
}
export const createWorkshopEntity = (request: CreateWorkshopEntityRequest) => {
  logger.info("storage.create_workshop_entity", {
    sectionId: request.sectionId,
    linked: request.storyId != null,
    universe: request.universeId != null,
    notebook: (request.notebook?.length ?? 0) > 0,
  })
  return getAdapter().createWorkshopEntity(request)
}
export const createTextPage = (request: CreateTextPageRequest) => {
  logger.info("storage.create_text_page", {
    storyId: request.storyId,
    levelId: request.levelId,
    hasParent: Boolean(request.parentNoteId),
  })
  return getAdapter().createTextPage(request)
}
export const moveTextPage = (request: MoveTextPageRequest) => {
  logger.info("storage.move_text_page", {
    storyId: request.storyId,
    noteId: request.noteId,
    operationId: request.operationId,
  })
  return getAdapter().moveTextPage(request)
}
export const listNoteReferences = (noteId: string) => getAdapter().listNoteReferences(noteId)
export const listTextStats = (databaseId: string) => getAdapter().listTextStats(databaseId)
export const workshopImport = (request: WorkshopImportRequest) =>
  getAdapter().workshopImport(request)
export const listNotebooks = (databaseId: string) => getAdapter().listNotebooks(databaseId)
export const listDatabases = () => getAdapter().listDatabases()
export const getDatabaseNoteContext = (noteId: string) =>
  getAdapter().getDatabaseNoteContext(noteId)
export const reorderDatabaseProperties = (request: ReorderDatabasePropertiesRequest) => {
  logger.info("storage.reorder_database_properties", {
    databaseId: request.databaseId,
    count: request.propertyIds.length,
  })
  return getAdapter().reorderDatabaseProperties(request)
}
export const queryDatabase = (request: DatabaseQueryRequest) =>
  traceOperation("database.query", { databaseId: request.databaseId }, () =>
    getAdapter().queryDatabase(request),
  )
export const getDatabaseView = (request: DatabaseViewRequest) =>
  getAdapter().getDatabaseView(request)
export const createDatabaseView = (request: CreateDatabaseViewRequest) => {
  logger.info("storage.create_database_view", {
    databaseId: request.databaseId,
    name: request.name,
  })
  return getAdapter().createDatabaseView(request)
}
export const renameDatabaseView = (request: RenameDatabaseViewRequest) => {
  logger.info("storage.rename_database_view", {
    databaseId: request.databaseId,
    viewId: request.viewId,
    name: request.name,
  })
  return getAdapter().renameDatabaseView(request)
}
export const updateDatabaseViewConfig = (request: UpdateDatabaseViewConfigRequest) =>
  getAdapter().updateDatabaseViewConfig(request)
export const duplicateDatabaseView = (request: DatabaseViewRequest) =>
  getAdapter().duplicateDatabaseView(request)
export const deleteDatabaseView = (request: DeleteDatabaseViewRequest) => {
  logger.info("storage.delete_database_view", {
    databaseId: request.databaseId,
    viewId: request.viewId,
  })
  return getAdapter().deleteDatabaseView(request)
}
export const reorderDatabaseViews = (request: ReorderDatabaseViewsRequest) =>
  getAdapter().reorderDatabaseViews(request)
export const setDefaultDatabaseView = (request: DatabaseViewRequest) =>
  getAdapter().setDefaultDatabaseView(request)
export const aggregateDatabase = (request: DatabaseAggregateRequest) =>
  traceOperation("database.aggregate", { databaseId: request.databaseId }, () =>
    getAdapter().aggregateDatabase(request),
  )
export const undoDatabaseMutation = (
  databaseId: string,
  deleteMode: "system" | "archive" | "permanent",
  unsavedPaths: string[],
) => getAdapter().undoDatabaseMutation(databaseId, deleteMode, unsavedPaths)
export const redoDatabaseMutation = (databaseId: string) =>
  getAdapter().redoDatabaseMutation(databaseId)
export const getDatabaseHistoryStatus = (databaseId: string) =>
  getAdapter().getDatabaseHistoryStatus(databaseId)

// Mutations & Canvas / Layers
export const createFolder = (vaultPath: string, name: string): Promise<string> =>
  mutationsRepository.createFolder(vaultPath, name)
export const createCanvasFile = (
  vaultPath: string,
  parentPath: string | null,
  name: string,
): Promise<string> => mutationsRepository.createCanvasFile(vaultPath, parentPath, name)
export const attachCanvasToNote = (
  vaultPath: string,
  canvasPath: string,
): Promise<FsMutationResult> => mutationsRepository.attachCanvasToNote(vaultPath, canvasPath)
export const createSketchFile = (
  vaultPath: string,
  parentPath: string | null,
  name: string,
): Promise<string> => mutationsRepository.createSketchFile(vaultPath, parentPath, name)
export const attachSketchToNote = (
  vaultPath: string,
  sketchPath: string,
): Promise<FsMutationResult> => mutationsRepository.attachSketchToNote(vaultPath, sketchPath)
export const renameItem = (
  vaultPath: string,
  path: string,
  newName: string,
): Promise<FsMutationResult> => mutationsRepository.renameItem(vaultPath, path, newName)
export const moveItem = (
  vaultPath: string,
  sourcePath: string,
  targetPath: string,
): Promise<FsMutationResult> => mutationsRepository.moveItem(vaultPath, sourcePath, targetPath)
export const deleteItem = (
  vaultPath: string,
  path: string,
  mode?: DeleteMode,
): Promise<FsMutationResult> => mutationsRepository.deleteItem(vaultPath, path, mode)
export const archiveItem = (vaultPath: string, path: string): Promise<FsMutationResult> =>
  mutationsRepository.archiveItem(vaultPath, path)
export const undoMutation = (record: UndoRecord): Promise<FsMutationResult> => {
  logger.info("storage.undo_mutation", { kind: record.kind })
  return getAdapter().undoMutation(record)
}
export const beginMerge = (targetPath: string): Promise<string | null> =>
  getAdapter().beginMerge(targetPath)
export const finishMerge = (
  vaultPath: string,
  sourcePath: string,
  targetPath: string,
  snapshotId: string,
): Promise<FsMutationResult> => {
  logger.info("storage.finish_merge", { sourcePath, targetPath })
  return getAdapter().finishMerge(vaultPath, sourcePath, targetPath, snapshotId)
}
export const noteLayers = (notePath: string): Promise<NoteLayers> =>
  mutationsRepository.noteLayers(notePath)
export const createLayer = (notePath: string, kind: LayerKind): Promise<LayerResult> =>
  mutationsRepository.createLayer(notePath, kind)
export const unlinkLayer = (
  vaultPath: string,
  notePath: string,
  kind: LayerKind,
): Promise<FsMutationResult> => mutationsRepository.unlinkLayer(vaultPath, notePath, kind)
export const deleteLayer = (
  vaultPath: string,
  notePath: string,
  kind: LayerKind,
): Promise<FsMutationResult> => mutationsRepository.deleteLayer(vaultPath, notePath, kind)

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
export const readTrashPreview = (trashId: string, relativePath = ""): Promise<TrashPreview> =>
  historyRepository.readTrashPreview(trashId, relativePath)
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
export const purgeTrash = (trashId: string): Promise<void> => historyRepository.purgeTrash(trashId)
export const listArchive = (vaultPath: string): Promise<ArchiveEntry[]> =>
  historyRepository.listArchive(vaultPath)
export const readArchivePreview = (archiveId: string, relativePath = ""): Promise<TrashPreview> =>
  historyRepository.readArchivePreview(archiveId, relativePath)
export const restoreArchive = (archiveId: string, vaultPath: string): Promise<FsMutationResult> =>
  historyRepository.restoreArchive(archiveId, vaultPath)
export const purgeArchive = (archiveId: string, mode: DeleteMode): Promise<void> =>
  historyRepository.purgeArchive(archiveId, mode)

// Assets, Dialogs & System
export const openInExplorer = (path: string): Promise<void> => assetsRepository.openInExplorer(path)
export const revealVaultFolder = (id: string): Promise<void> =>
  assetsRepository.revealVaultFolder(id)
export const revealAppDataFolder = (): Promise<void> => assetsRepository.revealAppDataFolder()
export const openAttachment = (notePath: string, attachmentPath: string): Promise<void> =>
  assetsRepository.openAttachment(notePath, attachmentPath)
export const saveAttachmentCopy = (
  notePath: string,
  attachmentPath: string,
): Promise<string | null> => assetsRepository.saveAttachmentCopy(notePath, attachmentPath)
export const openWebAddress = (address: string): Promise<void> =>
  assetsRepository.openWebAddress(address)
export const fetchPageInfo = (address: string): Promise<PageInfo> =>
  assetsRepository.fetchPageInfo(address)
export const pickAssetFile = (imagesOnly: boolean): Promise<string | null> =>
  assetsRepository.pickAssetFile(imagesOnly)
export const importAsset = (
  vaultPath: string,
  notePath: string,
  sourcePath: string,
): Promise<ImportedAsset | null> => assetsRepository.importAsset(vaultPath, notePath, sourcePath)
export const importFiles = (
  targetDir: string | null,
  sources: string[],
): Promise<ImportFilesResult> => assetsRepository.importFiles(targetDir, sources)
export const importAssetBytes = (
  vaultPath: string,
  notePath: string,
  bytes: Uint8Array,
  suggestedExt: string,
): Promise<ImportedAsset | null> =>
  assetsRepository.importAssetBytes(vaultPath, notePath, bytes, suggestedExt)
export const toAssetUrl = (absPath: string): Promise<string> => assetsRepository.toAssetUrl(absPath)
export const exportTextFile = (contents: string, defaultName: string): Promise<string | null> =>
  assetsRepository.exportTextFile(contents, defaultName)
export const importTextFile = (): Promise<string | null> => assetsRepository.importTextFile()

// Settings, Vault Metadata & AI Credentials
export const readGlobalSettingsResult = <T>(file: string): Promise<SettingsReadResult<T>> =>
  settingsRepository.readGlobalSettingsResult<T>(file)
export const loadGlobalJSON = <T>(file: string, fallback: T): Promise<T> =>
  settingsRepository.loadGlobalJSON<T>(file, fallback)
export const saveGlobalJSON = (file: string, data: unknown): Promise<void> =>
  settingsRepository.saveGlobalJSON(file, data)
export const loadVaultJSON = <T>(
  rel: string,
  fallback: T,
  expectedGeneration: number | null,
): Promise<T> => settingsRepository.loadVaultJSON<T>(rel, fallback, expectedGeneration)
export const saveVaultJSON = (
  rel: string,
  data: unknown,
  expectedGeneration?: number | null,
): Promise<void> => settingsRepository.saveVaultJSON(rel, data, expectedGeneration)
export const readGlobalRaw = (file: string): Promise<string | null> =>
  settingsRepository.readGlobalRaw(file)
export const writeGlobalRaw = (file: string, contents: string): Promise<void> =>
  settingsRepository.writeGlobalRaw(file, contents)
export const compareWriteGlobalRaw = (
  file: string,
  expected: string | null,
  contents: string,
): Promise<boolean> => settingsRepository.compareWriteGlobalRaw(file, expected, contents)
export const globalFileMissing = (file: string): Promise<boolean> =>
  settingsRepository.globalFileMissing(file)
export const vaultFileMissing = (rel: string): Promise<boolean> =>
  settingsRepository.vaultFileMissing(rel)
export const storeAiCredential = (credentialId: string, secret: string): Promise<void> =>
  settingsRepository.storeAiCredential(credentialId, secret)
export const deleteUnreferencedAiCredential = (credentialId: string): Promise<boolean> =>
  settingsRepository.deleteUnreferencedAiCredential(credentialId)
export const deleteAiCredential = (credentialId: string): Promise<void> =>
  settingsRepository.deleteAiCredential(credentialId)
export const inspectAiCredential = (credentialId: string): Promise<CredentialInfo> =>
  settingsRepository.inspectAiCredential(credentialId)

export { joinStoragePath } from "./storage-path"

export {
  BackupOperationError,
  type BackupPort,
  type BackupCatalog,
  type BackupInfo,
} from "./backup-repository"
export const resolveBackupPort = () => createBackupPort(isTauri())
export {
  CliPathOperationError,
  type CliPathPort,
  type CliPathSettingsStatus,
  type CliPathStatus,
} from "./cli-path-repository"
export const resolveCliPathPort = () => createCliPathPort(isTauri())
export {
  McpClientOperationError,
  type McpClient,
  type McpClientStatus,
  type McpClientsPort,
} from "./mcp-clients-repository"
export const resolveMcpClientsPort = () => createMcpClientsPort(isTauri())
export const resolveDatabaseLayoutPort = () => createDatabaseLayoutPort(isTauri())
export const resolveAiChatRepository = () => createAiChatRepository(isTauri())

/** Consume a native command-line request in the desktop main window. */
export const takeCliOpen = () => commands.takeCliOpen()
export type { CliOpenNote, CommunityInstallResult, CommunityPluginPreview } from "../bindings"

export {
  DevelopmentPluginError,
  developmentPluginsSupported,
  pickDevelopmentPlugin,
  listDevelopmentPlugins,
  connectDevelopmentPlugin,
  reloadDevelopmentPlugin,
  disconnectDevelopmentPlugin,
  readDevelopmentPlugin,
  onDevelopmentPluginsChanged,
  type DevelopmentPlugin,
} from "./development-plugin-repository"
