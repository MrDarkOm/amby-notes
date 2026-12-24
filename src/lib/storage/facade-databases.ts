import { logger, traceOperation } from "../logger"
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
import { getAdapter } from "./adapter-instance"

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
