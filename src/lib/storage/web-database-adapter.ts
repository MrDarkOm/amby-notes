import {
  type DatabaseNoteContext,
  type DatabaseModuleState,
  type DatabaseQueryRequest,
  type DatabaseQueryResult,
  type DatabaseSummary,
  type ResolveDatabaseAssetPathsRequest,
  type ResolvedDatabaseAssetPaths,
  type SearchRelationCandidatesRequest,
  type RelationCandidatePage,
  type ResolveRecordReferencesRequest,
  type ResolvedRecordReferences,
  type DatabaseChangedPayload,
  type DatabaseUndoRedoResult,
  type DatabaseHistoryStatus,
  DatabaseOperationError,
} from "./database-types"
import { refuseDatabase } from "./web-refusals"

/** Databases: the browser only reads an empty module. */
export class WebDatabaseAdapter {
  private databaseModuleState: DatabaseModuleState = {
    enabled: false,
    vaultGeneration: null,
    projection: null,
  }

  async getDatabaseModuleState(): Promise<DatabaseModuleState> {
    return { ...this.databaseModuleState }
  }

  async setDatabaseModuleEnabled(
    enabled: boolean,
    expectedGeneration: number,
  ): Promise<DatabaseModuleState> {
    if (expectedGeneration !== 0) {
      throw new DatabaseOperationError(
        "vaultGenerationConflict",
        `Vault changed before database operation (generation 0)`,
      )
    }
    this.databaseModuleState = {
      enabled,
      vaultGeneration: 0,
      projection: null,
    }
    return { ...this.databaseModuleState }
  }

  readonly rebuildDatabaseProjection = refuseDatabase(
    "Database projection rebuild requires the desktop runtime",
  )

  async refreshDatabaseChange(_change: DatabaseChangedPayload): Promise<DatabaseModuleState> {
    return { ...this.databaseModuleState }
  }

  readonly createDatabase = refuseDatabase("Database creation requires the desktop runtime")

  // Nor can it tell an agent how to work in a vault it does not have.
  readonly supportsAgentGuide = false

  readonly getDatabaseAgentGuide = refuseDatabase("Agent instructions require the desktop runtime")

  // The browser fallback makes no databases at all, so it offers no ready ones.
  readonly supportsDatabaseKinds = false

  readonly createDatabaseOfKind = refuseDatabase("Database creation requires the desktop runtime")
  readonly createDatabaseProperty = refuseDatabase(
    "Database property creation requires the desktop runtime",
  )
  readonly changeDatabasePropertyType = refuseDatabase(
    "Database property type changes require the desktop runtime",
  )
  readonly deleteDatabaseProperty = refuseDatabase(
    "Database property deletion requires the desktop runtime",
  )
  readonly renameDatabaseProperty = refuseDatabase(
    "Database property rename requires the desktop runtime",
  )
  readonly updateDatabasePropertyConfig = refuseDatabase(
    "Editing database property settings requires the desktop runtime",
  )
  readonly updateDatabasePropertyOptions = refuseDatabase(
    "Editing database options requires the desktop runtime",
  )

  async getDatabaseNoteContext(_noteId: string): Promise<DatabaseNoteContext | null> {
    return null
  }

  readonly reorderDatabaseProperties = refuseDatabase(
    "Database property reordering requires the desktop runtime",
  )
  readonly renameDatabase = refuseDatabase("Database rename requires the desktop runtime")
  readonly applyDatabaseValueBatch = refuseDatabase(
    "Database value editing requires the desktop runtime",
  )
  readonly updateDatabaseRelationValue = refuseDatabase(
    "Database relation editing requires the desktop runtime",
  )
  readonly createDatabaseRow = refuseDatabase("Database row creation requires the desktop runtime")
  readonly duplicateDatabaseRow = refuseDatabase(
    "Database row duplication requires the desktop runtime",
  )
  readonly importDatabaseAsset = refuseDatabase(
    "Database asset import requires the desktop runtime",
  )

  async resolveDatabaseAssetPaths(
    request: ResolveDatabaseAssetPathsRequest,
  ): Promise<ResolvedDatabaseAssetPaths> {
    // The browser fallback has no database files, hence no resolvable covers.
    return { paths: request.relativePaths.map(() => null) }
  }

  async searchRelationCandidates(
    _request: SearchRelationCandidatesRequest,
  ): Promise<RelationCandidatePage> {
    return { candidates: [], nextCursor: null }
  }

  async resolveRecordReferences(
    request: ResolveRecordReferencesRequest,
  ): Promise<ResolvedRecordReferences> {
    return {
      references: request.noteIds.map((noteId) => ({
        noteId,
        state: "missing" as const,
        title: null,
        path: null,
      })),
    }
  }

  readonly configureDatabaseRollup = refuseDatabase(
    "Rollup configuration requires the desktop runtime",
  )
  readonly syncDatabaseYaml = refuseDatabase("Database YAML sync requires the desktop runtime")
  readonly resolveDatabaseYamlConflict = refuseDatabase(
    "Database YAML conflict resolution requires the desktop runtime",
  )

  async listDatabases(): Promise<DatabaseSummary[]> {
    if (!this.databaseModuleState.enabled) {
      throw new DatabaseOperationError("moduleDisabled", "Database module is disabled")
    }
    return []
  }

  async queryDatabase(_request: DatabaseQueryRequest): Promise<DatabaseQueryResult> {
    if (!this.databaseModuleState.enabled) {
      throw new DatabaseOperationError("moduleDisabled", "Database module is disabled")
    }
    throw new DatabaseOperationError(
      "failed",
      "Database projection queries require the desktop runtime",
    )
  }

  readonly getDatabaseView = refuseDatabase(
    "Database view access requires the desktop runtime",
    "unsupported",
  )
  readonly createDatabaseView = refuseDatabase(
    "Database view creation requires the desktop runtime",
    "unsupported",
  )
  readonly renameDatabaseView = refuseDatabase(
    "Database view rename requires the desktop runtime",
    "unsupported",
  )
  readonly updateDatabaseViewConfig = refuseDatabase(
    "Database view editing requires the desktop runtime",
    "unsupported",
  )
  readonly duplicateDatabaseView = refuseDatabase(
    "Database view duplication requires the desktop runtime",
    "unsupported",
  )
  readonly deleteDatabaseView = refuseDatabase(
    "Database view deletion requires the desktop runtime",
    "unsupported",
  )
  readonly reorderDatabaseViews = refuseDatabase(
    "Database view reordering requires the desktop runtime",
    "unsupported",
  )
  readonly setDefaultDatabaseView = refuseDatabase(
    "Database default view requires the desktop runtime",
    "unsupported",
  )
  readonly aggregateDatabase = refuseDatabase(
    "Database aggregation requires the desktop runtime",
    "unsupported",
  )

  async undoDatabaseMutation(
    databaseId: string,
    _deleteMode: "system" | "archive" | "permanent",
    _unsavedPaths: string[],
  ): Promise<DatabaseUndoRedoResult> {
    return { databaseId, canUndo: false, canRedo: false, affectedNotes: [] }
  }

  async redoDatabaseMutation(databaseId: string): Promise<DatabaseUndoRedoResult> {
    return { databaseId, canUndo: false, canRedo: false, affectedNotes: [] }
  }

  async getDatabaseHistoryStatus(databaseId: string): Promise<DatabaseHistoryStatus> {
    return { databaseId, canUndo: false, canRedo: false }
  }
}
