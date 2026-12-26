import type { Result } from "./ipc-result"
import {
  databaseErrorMessage,
  DatabaseOperationError,
  type DatabaseError,
  type CreateDatabaseRequest,
  type CreateDatabaseOfKindRequest,
  type CreatedDatabase,
  type CreateDatabasePropertyRequest,
  type CreatedDatabaseProperty,
  type ChangeDatabasePropertyTypeRequest,
  type ChangedDatabasePropertyType,
  type DeleteDatabasePropertyRequest,
  type DeletedDatabaseProperty,
  type RenameDatabasePropertyRequest,
  type RenamedDatabaseProperty,
  type UpdateDatabasePropertyOptionsRequest,
  type UpdatedDatabasePropertyOptions,
  type UpdateDatabasePropertyConfigRequest,
  type UpdatedDatabasePropertyConfig,
  type RenameDatabaseRequest,
  type RenamedDatabase,
  type DatabaseValueBatchRequest,
  type DatabaseValueBatchResult,
  type CreateDatabaseRowRequest,
  type DuplicateDatabaseRowRequest,
  type CreatedDatabaseRow,
  type ImportDatabaseAssetRequest,
  type ImportedDatabaseAsset,
  type ConfigureDatabaseRollupRequest,
  type ConfiguredDatabaseRollup,
  type ResolveDatabaseAssetPathsRequest,
  type ResolvedDatabaseAssetPaths,
  type SearchRelationCandidatesRequest,
  type RelationCandidatePage,
  type ResolveRecordReferencesRequest,
  type ResolvedRecordReferences,
  type DatabaseYamlSyncRequest,
  type DatabaseYamlSyncResult,
  type DatabaseYamlResolveRequest,
  type DatabaseModuleState,
  type DatabaseAgentGuide,
  type DatabaseQueryRequest,
  type DatabaseQueryResult,
  type DatabaseSummary,
  type DatabaseNoteContext,
  type ReorderDatabasePropertiesRequest,
  type ReorderedDatabaseProperties,
  type CreateDatabaseViewRequest,
  type DatabaseViewDocument,
  type DatabaseViewMutationResult,
  type DatabaseViewRequest,
  type DeleteDatabaseViewRequest,
  type RenameDatabaseViewRequest,
  type ReorderDatabaseViewsRequest,
  type UpdateDatabaseViewConfigRequest,
  type DatabaseAggregateRequest,
  type DatabaseAggregateResult,
  type DatabaseChangedPayload,
  type UpdateDatabaseRelationValueRequest,
  type UpdateDatabaseRelationValueResult,
  type DatabaseUndoRedoResult,
  type DatabaseHistoryStatus,
} from "./database-types"

export interface DatabasePort {
  getDatabaseModuleState(): Promise<DatabaseModuleState>
  setDatabaseModuleEnabled(
    enabled: boolean,
    expectedGeneration: number,
  ): Promise<DatabaseModuleState>
  rebuildDatabaseProjection(): Promise<DatabaseModuleState>
  refreshDatabaseChange(change: DatabaseChangedPayload): Promise<DatabaseModuleState>
  createDatabase(request: CreateDatabaseRequest): Promise<CreatedDatabase>
  /** False where a ready database (the task board) cannot be made; the choice is then not offered. */
  readonly supportsDatabaseKinds: boolean
  createDatabaseOfKind(request: CreateDatabaseOfKindRequest): Promise<CreatedDatabase>
  /** False where the instructions for an agent cannot be made (the browser fallback has no vault of files). */
  readonly supportsAgentGuide: boolean
  getDatabaseAgentGuide(databaseId: string, expectedGeneration: number): Promise<DatabaseAgentGuide>
  createDatabaseProperty(request: CreateDatabasePropertyRequest): Promise<CreatedDatabaseProperty>
  changeDatabasePropertyType(
    request: ChangeDatabasePropertyTypeRequest,
  ): Promise<ChangedDatabasePropertyType>
  deleteDatabaseProperty(request: DeleteDatabasePropertyRequest): Promise<DeletedDatabaseProperty>
  renameDatabaseProperty(request: RenameDatabasePropertyRequest): Promise<RenamedDatabaseProperty>
  updateDatabasePropertyConfig(
    request: UpdateDatabasePropertyConfigRequest,
  ): Promise<UpdatedDatabasePropertyConfig>
  updateDatabasePropertyOptions(
    request: UpdateDatabasePropertyOptionsRequest,
  ): Promise<UpdatedDatabasePropertyOptions>
  renameDatabase(request: RenameDatabaseRequest): Promise<RenamedDatabase>
  applyDatabaseValueBatch(request: DatabaseValueBatchRequest): Promise<DatabaseValueBatchResult>
  updateDatabaseRelationValue(
    request: UpdateDatabaseRelationValueRequest,
  ): Promise<UpdateDatabaseRelationValueResult>
  createDatabaseRow(request: CreateDatabaseRowRequest): Promise<CreatedDatabaseRow>
  duplicateDatabaseRow(request: DuplicateDatabaseRowRequest): Promise<CreatedDatabaseRow>
  importDatabaseAsset(request: ImportDatabaseAssetRequest): Promise<ImportedDatabaseAsset>
  resolveDatabaseAssetPaths(
    request: ResolveDatabaseAssetPathsRequest,
  ): Promise<ResolvedDatabaseAssetPaths>
  searchRelationCandidates(request: SearchRelationCandidatesRequest): Promise<RelationCandidatePage>
  resolveRecordReferences(
    request: ResolveRecordReferencesRequest,
  ): Promise<ResolvedRecordReferences>
  configureDatabaseRollup(
    request: ConfigureDatabaseRollupRequest,
  ): Promise<ConfiguredDatabaseRollup>
  syncDatabaseYaml(request: DatabaseYamlSyncRequest): Promise<DatabaseYamlSyncResult>
  resolveDatabaseYamlConflict(request: DatabaseYamlResolveRequest): Promise<DatabaseYamlSyncResult>
  listDatabases(): Promise<DatabaseSummary[]>
  getDatabaseNoteContext(noteId: string): Promise<DatabaseNoteContext | null>
  reorderDatabaseProperties(
    request: ReorderDatabasePropertiesRequest,
  ): Promise<ReorderedDatabaseProperties>
  queryDatabase(request: DatabaseQueryRequest): Promise<DatabaseQueryResult>
  getDatabaseView(request: DatabaseViewRequest): Promise<DatabaseViewDocument>
  createDatabaseView(request: CreateDatabaseViewRequest): Promise<DatabaseViewDocument>
  renameDatabaseView(request: RenameDatabaseViewRequest): Promise<DatabaseViewMutationResult>
  updateDatabaseViewConfig(
    request: UpdateDatabaseViewConfigRequest,
  ): Promise<DatabaseViewMutationResult>
  duplicateDatabaseView(request: DatabaseViewRequest): Promise<DatabaseViewDocument>
  deleteDatabaseView(request: DeleteDatabaseViewRequest): Promise<DatabaseViewMutationResult>
  reorderDatabaseViews(request: ReorderDatabaseViewsRequest): Promise<DatabaseViewMutationResult>
  setDefaultDatabaseView(request: DatabaseViewRequest): Promise<DatabaseViewMutationResult>
  aggregateDatabase(request: DatabaseAggregateRequest): Promise<DatabaseAggregateResult>
  undoDatabaseMutation(
    databaseId: string,
    deleteMode: "system" | "archive" | "permanent",
    unsavedPaths: string[],
  ): Promise<DatabaseUndoRedoResult>
  redoDatabaseMutation(databaseId: string): Promise<DatabaseUndoRedoResult>
  getDatabaseHistoryStatus(databaseId: string): Promise<DatabaseHistoryStatus>
}

const recoveryRefusals = new Set<() => void>()

/** Hears that a database write was refused because an unfinished recovery holds the database. */
export function onRecoveryRefusal(listener: () => void): () => void {
  recoveryRefusals.add(listener)
  return () => {
    recoveryRefusals.delete(listener)
  }
}

/** Convert typed domain errors while keeping transport failures untouched. */
export function unwrapDatabaseCommand<T>(result: Result<T, DatabaseError>): T {
  if (result.status === "ok") return result.data
  if (result.error.kind === "failed" && result.error.reason === "recovery_required") {
    for (const listener of recoveryRefusals) listener()
  }
  throw new DatabaseOperationError(
    result.error.kind,
    databaseErrorMessage(result.error),
    result.error.kind === "failed" ? result.error.code : undefined,
    result.error.kind === "failed" ? result.error.reason : undefined,
  )
}
