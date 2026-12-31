import { listen } from "@tauri-apps/api/event"
import { errorType, logger } from "@/lib/logger"
import { type DatabaseSummary as BindingDatabaseSummary } from "@/lib/bindings"
import { commands } from "./ordered-commands"
import { externalOpenError } from "./external-error"
import { callCommand, unwrapCommand } from "./ipc-result"
import { isValidItemName } from "./item-name"
import { desktopOperationError, StorageOperationError } from "./operation-error"
import { joinStoragePath } from "./storage-path"
import type { StoragePort, WriteNoteOptions } from "./port"
import { FileRevisionConflictError, NoteRevisionConflictError } from "./types"
import { unwrapDatabaseCommand } from "./database-port"
import { unwrapProjectCommand } from "./project-port"
import type { DailyNote, NoteTemplate } from "./note-modules-port"
import type {
  AddStoryLinksRequest,
  EnsurePlotLinksRequest,
  EnsuredPlotLinks,
  DossierTemplate,
  UpdateDossierTemplateRequest,
  UpdatedDossierTemplate,
  InitWorkshopRequest,
  AddTextStatusRequest,
  AddedStoryLinks,
  AddedTextStatus,
  RestoreStoryFileRequest,
  RestoredStoryFile,
  StoryRestorePreview,
  CreateStoryRequest,
  CreateWorkshopEntityRequest,
  CompleteWorkshopRequest,
  CompletedWorkshop,
  CreateWorkshopSectionRequest,
  CreatedStory,
  CreatedWorkshop,
  CreatedWorkshopEntity,
  CreatedWorkshopSectionResult,
  CreatedTextPage,
  CreateTextPageRequest,
  MoveTextPageRequest,
  MovedTextPage,
  NoteReference,
  NotebookCatalog,
  WorkshopImportRequest,
  WorkshopImportResult,
  RemoveWorkshopSectionRequest,
  RemovedWorkshopSection,
  ReorderWorkshopSectionsRequest,
  ReorderedWorkshopSections,
  TextPageStat,
  UpdateTextLevelsRequest,
  UpdateWorkshopRequest,
  UpdatedTextLevels,
  UpdatedWorkshop,
  ProjectCatalog,
} from "./project-types"
import type {
  DatabaseFieldRef,
  DatabaseFilterNode,
  DatabaseModuleState,
  CreateDatabaseRequest,
  CreateDatabaseOfKindRequest,
  DatabaseAgentGuide,
  CreatedDatabase,
  CreateDatabasePropertyRequest,
  ChangeDatabasePropertyTypeRequest,
  ChangedDatabasePropertyType,
  DeleteDatabasePropertyRequest,
  DeletedDatabaseProperty,
  RenameDatabasePropertyRequest,
  RenamedDatabaseProperty,
  UpdateDatabasePropertyOptionsRequest,
  UpdatedDatabasePropertyOptions,
  UpdateDatabasePropertyConfigRequest,
  UpdatedDatabasePropertyConfig,
  CreatedDatabaseProperty,
  DatabaseNoteContext,
  ReorderDatabasePropertiesRequest,
  ReorderedDatabaseProperties,
  RenameDatabaseRequest,
  RenamedDatabase,
  DatabaseQueryRequest,
  DatabaseQueryResult,
  DatabaseSummary,
  DatabaseValueBatchRequest,
  DatabaseValueBatchResult,
  CreateDatabaseRowRequest,
  DuplicateDatabaseRowRequest,
  CreatedDatabaseRow,
  ImportDatabaseAssetRequest,
  ImportedDatabaseAsset,
  ConfigureDatabaseRollupRequest,
  ConfiguredDatabaseRollup,
  ResolveDatabaseAssetPathsRequest,
  ResolvedDatabaseAssetPaths,
  SearchRelationCandidatesRequest,
  RelationCandidatePage,
  ResolveRecordReferencesRequest,
  ResolvedRecordReferences,
  DatabaseYamlSyncRequest,
  DatabaseYamlSyncResult,
  DatabaseYamlResolveRequest,
  CreateDatabaseViewRequest,
  DatabaseViewDocument,
  DatabaseViewMutationResult,
  DatabaseViewRequest,
  DeleteDatabaseViewRequest,
  RenameDatabaseViewRequest,
  ReorderDatabaseViewsRequest,
  UpdateDatabaseViewConfigRequest,
  DatabaseAggregateRequest,
  DatabaseAggregateResult,
  DatabaseChangedPayload,
  UpdateDatabaseRelationValueRequest,
  UpdateDatabaseRelationValueResult,
  DatabaseUndoRedoResult,
  DatabaseHistoryStatus,
} from "./database-types"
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
  PageInfo,
  LayerKind,
  LayerResult,
  LinkGraph,
  LoadVaultResult,
  PathsRefresh,
  MutationOutcome,
  NoteReadOutcome,
  NoteOpenOutcome,
  NoteLayers,
  NoteProperties,
  SearchResult,
  SnapshotEntry,
  SnapshotText,
  ArchiveEntry,
  RecoveryIssue,
  StagingRecoveryEntry,
  TrashEntry,
  TrashPreview,
  TreeItem,
  OpenVaultOptions,
  VaultTagEntry,
  WriteNoteOutcome,
  ImportFilesResult,
} from "./types"

function reportIndexOutcome(outcome: Pick<MutationOutcome, "indexState" | "warnings">): void {
  if (outcome.indexState === "rebuildRequired" && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("amby:index-rebuild-required", { detail: outcome }))
  }
}

async function unwrapMutation(command: Promise<unknown>): Promise<FsMutationResult> {
  const outcome = await unwrapCommand<MutationOutcome>(command as never)
  reportIndexOutcome(outcome)
  return outcome.mutation
}

function toBindingField(field: DatabaseFieldRef) {
  return field.kind === "system"
    ? { kind: "system" as const, field: field.field }
    : { kind: "property" as const, property_id: field.propertyId }
}

function fromBindingField(field: {
  kind: "system" | "property"
  field?: string
  property_id?: string
}): DatabaseFieldRef {
  return field.kind === "system"
    ? { kind: "system", field: field.field ?? "" }
    : { kind: "property", propertyId: field.property_id ?? "" }
}

function fromBindingSummary(summary: BindingDatabaseSummary): DatabaseSummary {
  return {
    databaseId: summary.databaseId,
    title: summary.title,
    icon: summary.icon,
    attachedNoteId: summary.attachedNoteId,
    manifestRevision: summary.manifestRevision,
    locked: summary.locked,
    properties: summary.properties,
    views: summary.views.map((view) => ({
      viewId: view.viewId,
      title: view.title,
      layout: view.layout,
      revision: view.revision,
      groupField: view.groupField ? fromBindingField(view.groupField) : null,
    })),
    templates: summary.templates.map((template) => ({
      templateId: template.templateId,
      name: template.name,
      revision: template.revision,
    })),
    diagnostics: summary.diagnostics,
  }
}

function toBindingFilter(filter: DatabaseFilterNode):
  | { kind: "group"; operator: string; children: ReturnType<typeof toBindingFilter>[] }
  | {
      kind: "condition"
      field: ReturnType<typeof toBindingField>
      operator: string
      value: string | null
    } {
  if (filter.kind === "group") {
    return {
      kind: "group",
      operator: filter.operator,
      children: filter.children.map(toBindingFilter),
    }
  }
  return {
    kind: "condition",
    field: toBindingField(filter.field),
    operator: filter.operator,
    value: filter.value ?? null,
  }
}

function toBindingQueryRequest(request: DatabaseQueryRequest) {
  return {
    expectedGeneration: request.expectedGeneration,
    databaseId: request.databaseId,
    search: request.search ?? null,
    sorts: request.sorts
      ? request.sorts.map((sort) => ({
          field: toBindingField(sort.field),
          direction: sort.direction,
          nulls: sort.nulls,
        }))
      : null,
    filter: request.filter ? toBindingFilter(request.filter) : null,
    source: toBindingQuerySource(request.source),
    page: {
      limit: request.page.limit,
      cursor: request.page.cursor ?? null,
    },
    contextPageId: request.contextPageId ?? null,
    manualOrder: request.manualOrder ?? null,
    propertyIds: request.propertyIds,
  }
}

function toBindingQuerySource(sourceRequest: DatabaseQueryRequest["source"]) {
  const source =
    sourceRequest.kind === "savedView"
      ? {
          kind: "savedView" as const,
          view_id: sourceRequest.viewId,
          expected_revision: sourceRequest.expectedRevision ?? null,
        }
      : {
          kind: "inline" as const,
          spec: {
            filter: sourceRequest.spec.filter ? toBindingFilter(sourceRequest.spec.filter) : null,
            sorts: sourceRequest.spec.sorts.map((sort) => ({
              field: toBindingField(sort.field),
              direction: sort.direction,
              nulls: sort.nulls,
            })),
          },
        }
  return source
}

const BY_NAME_ONLY =
  "The desktop app changes properties by name (docs/sync-plan.md, З60), not by the old contract"

/** Listens from before the work starts until it ends; a missing listener never stops the work. */
async function withIdMigrationProgress<T>(
  onProgress: IdMigrationProgress | undefined,
  work: () => Promise<T>,
): Promise<T> {
  return withProgressEvents<T, { done: number; total: number }>(
    "amby:id-migration-progress",
    onProgress && (({ done, total }) => onProgress(done, total)),
    work,
  )
}

async function withProgressEvents<T, P>(
  name: string,
  onProgress: ((payload: P) => void) | undefined,
  work: () => Promise<T>,
): Promise<T> {
  const stop = onProgress
    ? await listen<P>(name, (event) => onProgress(event.payload)).catch((error) => {
        // Without the listener only the progress is missing; the work itself still runs.
        logger.warn("id_migration.progress_listen_failed", { errorType: errorType(error) })
        return undefined
      })
    : undefined
  try {
    return await work()
  } finally {
    stop?.()
  }
}

export class DesktopAdapter implements StoragePort {
  async getDatabaseModuleState(): Promise<DatabaseModuleState> {
    return unwrapDatabaseCommand(await commands.getDatabaseModuleState())
  }

  async setDatabaseModuleEnabled(
    enabled: boolean,
    expectedGeneration: number,
  ): Promise<DatabaseModuleState> {
    return unwrapDatabaseCommand(
      await commands.setDatabaseModuleEnabled(enabled, expectedGeneration),
    )
  }

  async rebuildDatabaseProjection(): Promise<DatabaseModuleState> {
    return unwrapDatabaseCommand(await commands.rebuildDatabaseProjection())
  }

  async refreshDatabaseChange(change: DatabaseChangedPayload): Promise<DatabaseModuleState> {
    return unwrapDatabaseCommand(await commands.refreshDatabaseChange(change))
  }

  async createDatabase(request: CreateDatabaseRequest): Promise<CreatedDatabase> {
    return unwrapDatabaseCommand(
      await commands.createDatabase({
        expectedGeneration: request.expectedGeneration,
        mode: request.mode,
        parentPath: request.parentPath ?? null,
        notePath: request.notePath ?? null,
        name: request.name,
      }),
    )
  }

  readonly supportsAgentGuide = true

  async getDatabaseAgentGuide(
    databaseId: string,
    expectedGeneration: number,
  ): Promise<DatabaseAgentGuide> {
    return unwrapDatabaseCommand(
      await commands.getDatabaseAgentGuide(expectedGeneration, databaseId),
    )
  }

  readonly supportsDatabaseKinds = true

  async createDatabaseOfKind(request: CreateDatabaseOfKindRequest): Promise<CreatedDatabase> {
    return unwrapDatabaseCommand(
      await commands.createDatabaseOfKind({
        expectedGeneration: request.expectedGeneration,
        parentPath: request.parentPath,
        name: request.name,
        kind: request.kind,
        labels: request.labels ?? {},
      }),
    )
  }

  async createDatabaseProperty(
    request: CreateDatabasePropertyRequest,
  ): Promise<CreatedDatabaseProperty> {
    return unwrapDatabaseCommand(
      await commands.createDatabaseProperty({
        ...request,
        operationId: request.operationId ?? null,
        expectedTargetManifestRevision: request.expectedTargetManifestRevision ?? null,
        beforePropertyId: request.beforePropertyId ?? null,
        options: request.options ?? [],
        formulaExpression: request.formulaExpression ?? null,
        relationTargetDatabaseId: request.relationTargetDatabaseId ?? null,
        relationMaxItems: request.relationMaxItems ?? null,
        relationTwoWay: request.relationTwoWay ?? null,
        relationInversePropertyName: request.relationInversePropertyName ?? null,
        rollupRelationPropertyId: request.rollupRelationPropertyId ?? null,
        rollupTargetPropertyId: request.rollupTargetPropertyId ?? null,
        rollupAggregation: request.rollupAggregation ?? null,
      }),
    )
  }

  async configureDatabaseRollup(
    request: ConfigureDatabaseRollupRequest,
  ): Promise<ConfiguredDatabaseRollup> {
    return unwrapDatabaseCommand(await commands.configureDatabaseRollup({ ...request }))
  }

  async changeDatabasePropertyType(
    request: ChangeDatabasePropertyTypeRequest,
  ): Promise<ChangedDatabasePropertyType> {
    return unwrapDatabaseCommand(
      await commands.changeDatabasePropertyType({
        ...request,
        operationId: request.operationId ?? null,
        expectedRelatedManifestRevisions: request.expectedRelatedManifestRevisions ?? [],
        relationTargetDatabaseId: request.relationTargetDatabaseId ?? null,
        relationMaxItems: request.relationMaxItems ?? null,
        relationTwoWay: request.relationTwoWay ?? null,
        relationInversePropertyName: request.relationInversePropertyName ?? null,
      }),
    )
  }

  async updateDatabaseRelationValue(
    request: UpdateDatabaseRelationValueRequest,
  ): Promise<UpdateDatabaseRelationValueResult> {
    return unwrapDatabaseCommand(await commands.updateDatabaseRelationValue(request))
  }

  async deleteDatabaseProperty(
    request: DeleteDatabasePropertyRequest,
  ): Promise<DeletedDatabaseProperty> {
    return unwrapDatabaseCommand(await commands.deleteDatabaseProperty(request))
  }

  async renameDatabaseProperty(
    request: RenameDatabasePropertyRequest,
  ): Promise<RenamedDatabaseProperty> {
    return unwrapDatabaseCommand(await commands.renameDatabaseProperty(request))
  }

  async updateDatabasePropertyConfig(
    request: UpdateDatabasePropertyConfigRequest,
  ): Promise<UpdatedDatabasePropertyConfig> {
    return unwrapDatabaseCommand(await commands.updateDatabasePropertyConfig(request))
  }

  async updateDatabasePropertyOptions(
    request: UpdateDatabasePropertyOptionsRequest,
  ): Promise<UpdatedDatabasePropertyOptions> {
    return unwrapDatabaseCommand(await commands.updateDatabasePropertyOptions(request))
  }

  async getDatabaseNoteContext(noteId: string): Promise<DatabaseNoteContext | null> {
    return unwrapDatabaseCommand(await commands.getDatabaseNoteContext(noteId))
  }

  async reorderDatabaseProperties(
    request: ReorderDatabasePropertiesRequest,
  ): Promise<ReorderedDatabaseProperties> {
    return unwrapDatabaseCommand(await commands.reorderDatabaseProperties(request))
  }

  async renameDatabase(request: RenameDatabaseRequest): Promise<RenamedDatabase> {
    return unwrapDatabaseCommand(await commands.renameDatabase(request))
  }

  async applyDatabaseValueBatch(
    request: DatabaseValueBatchRequest,
  ): Promise<DatabaseValueBatchResult> {
    return unwrapDatabaseCommand(
      await commands.applyDatabaseValueBatch({
        expectedGeneration: request.expectedGeneration,
        databaseId: request.databaseId,
        operationId: request.operationId,
        cells: request.cells.map((cell) => ({
          noteId: cell.noteId,
          propertyId: cell.propertyId,
          valueJson: cell.valueJson ?? null,
          expectedRevision: cell.expectedRevision,
        })),
      }),
    )
  }

  async createDatabaseRow(request: CreateDatabaseRowRequest): Promise<CreatedDatabaseRow> {
    return unwrapDatabaseCommand(await commands.createDatabaseRow(request))
  }

  async duplicateDatabaseRow(request: DuplicateDatabaseRowRequest): Promise<CreatedDatabaseRow> {
    return unwrapDatabaseCommand(await commands.duplicateDatabaseRow(request))
  }

  async importDatabaseAsset(request: ImportDatabaseAssetRequest): Promise<ImportedDatabaseAsset> {
    return unwrapDatabaseCommand(
      await commands.importDatabaseAsset({
        expectedGeneration: request.expectedGeneration,
        databaseId: request.databaseId,
        noteId: request.noteId,
        sourcePath: request.sourcePath,
      }),
    )
  }

  async resolveDatabaseAssetPaths(
    request: ResolveDatabaseAssetPathsRequest,
  ): Promise<ResolvedDatabaseAssetPaths> {
    return unwrapDatabaseCommand(
      await commands.resolveDatabaseAssetPaths({
        expectedGeneration: request.expectedGeneration,
        databaseId: request.databaseId,
        relativePaths: request.relativePaths,
      }),
    )
  }

  async searchRelationCandidates(
    request: SearchRelationCandidatesRequest,
  ): Promise<RelationCandidatePage> {
    return unwrapDatabaseCommand(
      await commands.searchRelationCandidates({
        expectedGeneration: request.expectedGeneration,
        databaseId: request.databaseId,
        search: request.search ?? null,
        cursor: request.cursor ?? null,
        limit: request.limit ?? null,
      }),
    )
  }

  async resolveRecordReferences(
    request: ResolveRecordReferencesRequest,
  ): Promise<ResolvedRecordReferences> {
    return unwrapDatabaseCommand(
      await commands.resolveRecordReferences({
        expectedGeneration: request.expectedGeneration,
        noteIds: request.noteIds,
      }),
    )
  }

  async syncDatabaseYaml(request: DatabaseYamlSyncRequest): Promise<DatabaseYamlSyncResult> {
    return unwrapDatabaseCommand(
      await commands.syncDatabaseYaml({
        expectedGeneration: request.expectedGeneration,
        databaseId: request.databaseId,
        noteId: request.noteId,
        expectedRecordRevision: request.expectedRecordRevision,
      }),
    )
  }

  async resolveDatabaseYamlConflict(
    request: DatabaseYamlResolveRequest,
  ): Promise<DatabaseYamlSyncResult> {
    return unwrapDatabaseCommand(
      await commands.resolveDatabaseYamlConflict({
        expectedGeneration: request.expectedGeneration,
        databaseId: request.databaseId,
        noteId: request.noteId,
        propertyId: request.propertyId,
        expectedNoteRevision: request.expectedNoteRevision,
        expectedRecordRevision: request.expectedRecordRevision,
        resolution: request.resolution,
        manualValueJson: request.manualValueJson ?? null,
      }),
    )
  }

  async listProjects(): Promise<ProjectCatalog> {
    return unwrapProjectCommand(await commands.listProjects())
  }

  async refreshProjects(expectedGeneration: number): Promise<ProjectCatalog> {
    return unwrapProjectCommand(await commands.refreshProjects(expectedGeneration))
  }

  async initWorkshop(request: InitWorkshopRequest): Promise<CreatedWorkshop> {
    return unwrapProjectCommand(
      await commands.initWorkshop({
        ...request,
        labels: request.labels ?? {},
      }),
    )
  }

  async resolveWorkshopFolder(pickedPath: string): Promise<string> {
    return unwrapProjectCommand(await commands.resolveWorkshopFolder(pickedPath))
  }

  async completeWorkshop(request: CompleteWorkshopRequest): Promise<CompletedWorkshop> {
    return unwrapProjectCommand(
      await commands.completeWorkshop({
        ...request,
        labels: request.labels ?? {},
      }),
    )
  }

  async createStory(request: CreateStoryRequest): Promise<CreatedStory> {
    return unwrapProjectCommand(
      await commands.createStory({
        ...request,
        textLevels: request.textLevels ?? null,
        labels: request.labels ?? {},
      }),
    )
  }

  async createWorkshopSection(
    request: CreateWorkshopSectionRequest,
  ): Promise<CreatedWorkshopSectionResult> {
    return unwrapProjectCommand(
      await commands.createWorkshopSection({
        ...request,
        labels: request.labels ?? {},
      }),
    )
  }

  async updateWorkshop(request: UpdateWorkshopRequest): Promise<UpdatedWorkshop> {
    return unwrapProjectCommand(
      await commands.updateWorkshop({
        ...request,
        name: request.name ?? null,
        icon: request.icon ?? null,
        tags: request.tags ?? null,
      }),
    )
  }

  async removeWorkshopSection(
    request: RemoveWorkshopSectionRequest,
  ): Promise<RemovedWorkshopSection> {
    return unwrapProjectCommand(await commands.removeWorkshopSection(request))
  }

  async reorderWorkshopSections(
    request: ReorderWorkshopSectionsRequest,
  ): Promise<ReorderedWorkshopSections> {
    return unwrapProjectCommand(await commands.reorderWorkshopSections(request))
  }

  async updateTextLevels(request: UpdateTextLevelsRequest): Promise<UpdatedTextLevels> {
    return unwrapProjectCommand(
      await commands.updateTextLevels({
        ...request,
        levels: request.levels.map((level) => ({
          id: level.id ?? null,
          name: level.name,
          icon: level.icon ?? null,
        })),
      }),
    )
  }

  async addTextStatus(request: AddTextStatusRequest): Promise<AddedTextStatus> {
    return unwrapProjectCommand(
      await commands.addTextStatus({
        ...request,
        labels: request.labels ?? {},
      }),
    )
  }

  async previewStoryRestore(
    expectedGeneration: number,
    folderPath: string,
  ): Promise<StoryRestorePreview> {
    return unwrapProjectCommand(await commands.previewStoryRestore(expectedGeneration, folderPath))
  }

  async restoreStoryFile(request: RestoreStoryFileRequest): Promise<RestoredStoryFile> {
    return unwrapProjectCommand(await commands.restoreStoryFile(request))
  }

  async addStoryLinks(request: AddStoryLinksRequest): Promise<AddedStoryLinks> {
    return unwrapProjectCommand(
      await commands.addStoryLinks({
        ...request,
        labels: request.labels ?? {},
      }),
    )
  }

  async getDossierTemplate(databaseId: string): Promise<DossierTemplate> {
    return unwrapProjectCommand(await commands.getDossierTemplate(databaseId))
  }

  async updateDossierTemplate(
    request: UpdateDossierTemplateRequest,
  ): Promise<UpdatedDossierTemplate> {
    return unwrapProjectCommand(await commands.updateDossierTemplate(request))
  }

  async ensurePlotLinks(request: EnsurePlotLinksRequest): Promise<EnsuredPlotLinks> {
    return unwrapProjectCommand(
      await commands.ensurePlotLinks({
        ...request,
        storyId: request.storyId ?? null,
        labels: request.labels ?? {},
      }),
    )
  }

  async createWorkshopEntity(request: CreateWorkshopEntityRequest): Promise<CreatedWorkshopEntity> {
    return unwrapProjectCommand(
      await commands.createWorkshopEntity({
        ...request,
        storyId: request.storyId ?? null,
        notebook: request.notebook ?? null,
        universeId: request.universeId ?? null,
      }),
    )
  }

  async createTextPage(request: CreateTextPageRequest): Promise<CreatedTextPage> {
    return unwrapProjectCommand(
      await commands.createTextPage({
        ...request,
        parentNoteId: request.parentNoteId ?? null,
        formatId: request.formatId ?? null,
      }),
    )
  }

  async listNoteReferences(noteId: string): Promise<NoteReference[]> {
    return unwrapProjectCommand(await commands.listNoteReferences(noteId))
  }

  async listTextStats(databaseId: string): Promise<TextPageStat[]> {
    return unwrapProjectCommand(await commands.listTextStats(databaseId))
  }

  async workshopImport(request: WorkshopImportRequest): Promise<WorkshopImportResult> {
    return unwrapProjectCommand(await commands.workshopImport(request))
  }

  async listNotebooks(databaseId: string): Promise<NotebookCatalog> {
    return unwrapProjectCommand(await commands.listNotebooks(databaseId))
  }

  async moveTextPage(request: MoveTextPageRequest): Promise<MovedTextPage> {
    return unwrapProjectCommand(
      await commands.moveTextPage({
        ...request,
        newParentNoteId: request.newParentNoteId ?? null,
      }),
    )
  }

  async listDatabases(): Promise<DatabaseSummary[]> {
    const result = unwrapDatabaseCommand(await commands.listDatabases())
    return result.map(fromBindingSummary)
  }

  async queryDatabase(request: DatabaseQueryRequest): Promise<DatabaseQueryResult> {
    const result = unwrapDatabaseCommand(
      await commands.queryDatabase(toBindingQueryRequest(request)),
    )
    return { ...result, database: fromBindingSummary(result.database) }
  }

  async aggregateDatabase(request: DatabaseAggregateRequest): Promise<DatabaseAggregateResult> {
    const result = unwrapDatabaseCommand(
      await commands.aggregateDatabase({
        expectedGeneration: request.expectedGeneration,
        databaseId: request.databaseId,
        source: toBindingQuerySource(request.source),
        category: request.category ? toBindingField(request.category) : null,
        measure: request.measure ? toBindingField(request.measure) : null,
        aggregation: request.aggregation,
        search: request.search ?? null,
        limit: request.limit,
        contextPageId: request.contextPageId ?? null,
      }),
    )
    return {
      ...result,
      databaseId: result.databaseId,
      groups: result.groups,
    }
  }

  async getDatabaseView(request: DatabaseViewRequest): Promise<DatabaseViewDocument> {
    return unwrapDatabaseCommand(await commands.getDatabaseView(request))
  }

  async createDatabaseView(request: CreateDatabaseViewRequest): Promise<DatabaseViewDocument> {
    return unwrapDatabaseCommand(await commands.createDatabaseView(request))
  }

  async renameDatabaseView(
    request: RenameDatabaseViewRequest,
  ): Promise<DatabaseViewMutationResult> {
    return unwrapDatabaseCommand(await commands.renameDatabaseView(request))
  }

  async updateDatabaseViewConfig(
    request: UpdateDatabaseViewConfigRequest,
  ): Promise<DatabaseViewMutationResult> {
    return unwrapDatabaseCommand(await commands.updateDatabaseViewConfig(request))
  }

  async duplicateDatabaseView(request: DatabaseViewRequest): Promise<DatabaseViewDocument> {
    return unwrapDatabaseCommand(await commands.duplicateDatabaseView(request))
  }

  async deleteDatabaseView(
    request: DeleteDatabaseViewRequest,
  ): Promise<DatabaseViewMutationResult> {
    return unwrapDatabaseCommand(await commands.deleteDatabaseView(request))
  }

  async reorderDatabaseViews(
    request: ReorderDatabaseViewsRequest,
  ): Promise<DatabaseViewMutationResult> {
    return unwrapDatabaseCommand(await commands.reorderDatabaseViews(request))
  }

  async setDefaultDatabaseView(request: DatabaseViewRequest): Promise<DatabaseViewMutationResult> {
    return unwrapDatabaseCommand(await commands.setDefaultDatabaseView(request))
  }

  async undoDatabaseMutation(
    databaseId: string,
    deleteMode: "system" | "archive" | "permanent",
    unsavedPaths: string[],
  ): Promise<DatabaseUndoRedoResult> {
    return unwrapDatabaseCommand(
      await commands.undoDatabaseMutation(databaseId, deleteMode, unsavedPaths),
    )
  }

  async redoDatabaseMutation(databaseId: string): Promise<DatabaseUndoRedoResult> {
    return unwrapDatabaseCommand(await commands.redoDatabaseMutation(databaseId))
  }

  async getDatabaseHistoryStatus(databaseId: string): Promise<DatabaseHistoryStatus> {
    return unwrapDatabaseCommand(await commands.getDatabaseHistoryStatus(databaseId))
  }

  async androidVaultAccess(request: boolean): Promise<boolean> {
    return unwrapCommand(commands.androidVaultAccess(request))
  }

  async pickAndroidVault(): Promise<string | null> {
    return unwrapCommand(commands.pickAndroidVault())
  }

  async openVault(): Promise<string | null> {
    return unwrapCommand(commands.openVault())
  }

  async startVaultWatcher(_vaultPath: string): Promise<void> {
    return unwrapCommand(commands.startVaultWatcher())
  }

  async stopVaultWatcher(): Promise<void> {
    return unwrapCommand(commands.stopVaultWatcher())
  }

  async loadVaultData(
    vaultPath: string,
    { assignIds = true, onProgress }: OpenVaultOptions = {},
  ): Promise<LoadVaultResult> {
    return withProgressEvents("amby:vault-opening", onProgress, () =>
      unwrapCommand(commands.loadVault(vaultPath, assignIds)),
    )
  }

  async loadActiveVaultData(): Promise<LoadVaultResult> {
    return unwrapCommand(commands.loadActiveVault())
  }

  async reindexActiveVaultData(): Promise<LoadVaultResult> {
    return unwrapCommand(commands.reindexVault())
  }

  async refreshVaultPaths(paths: string[]): Promise<PathsRefresh | null> {
    return unwrapCommand(commands.refreshVaultPaths(paths)) as Promise<PathsRefresh | null>
  }

  async applyIdMigration(vaultPath: string, onProgress?: IdMigrationProgress): Promise<void> {
    await withIdMigrationProgress(onProgress, () =>
      unwrapCommand(commands.applyIdMigration(vaultPath)),
    )
  }

  async inspectIdMigrations(vaultPath: string): Promise<IdMigrationRecovery[]> {
    return unwrapCommand(commands.inspectIdMigrations(vaultPath))
  }

  async recoverIdMigration(
    vaultPath: string,
    journalPath: string,
    action: IdMigrationRecoveryAction,
    onProgress?: IdMigrationProgress,
  ): Promise<IdMigrationRecovery> {
    return withIdMigrationProgress(onProgress, () =>
      unwrapCommand(commands.recoverIdMigration(vaultPath, journalPath, action)),
    )
  }

  async listFiles(_vaultPath: string): Promise<TreeItem[]> {
    return unwrapCommand(commands.listFiles())
  }

  async searchNotes(query: string): Promise<SearchResult[]> {
    return unwrapCommand(commands.searchNotes(query))
  }

  async readFile(path: string): Promise<string> {
    return unwrapCommand(commands.readFile(path))
  }

  async openNote(
    _vaultPath: string,
    noteId: string,
    operationId?: string,
  ): Promise<NoteOpenOutcome> {
    await unwrapCommand(commands.applyNoteIdMigration(noteId))
    return unwrapCommand(commands.openNote(noteId, operationId ?? null))
  }

  async readNote(
    _vaultPath: string,
    noteId: string,
    operationId?: string,
  ): Promise<NoteReadOutcome> {
    // A note without amby-id becomes editable as it is opened. Only this note is
    // examined (the watcher and index already give new files their IDs); the full
    // vault pass runs only when the vault is opened (CORE-04).
    await unwrapCommand(commands.applyNoteIdMigration(noteId))
    return unwrapCommand(commands.readNote(noteId, operationId ?? null))
  }

  async writeFile(
    path: string,
    content: string,
    expectedRevision?: string,
    overwritesConflict = false,
  ): Promise<string> {
    const result = await commands.writeFile(
      path,
      content,
      expectedRevision ?? null,
      overwritesConflict,
    )
    if (result.status === "error") {
      if (result.error.kind === "revisionConflict") {
        throw new FileRevisionConflictError(result.error.actual_revision)
      }
      throw desktopOperationError(result.error.message)
    }
    return result.data
  }

  async getFileRevision(path: string): Promise<string> {
    return unwrapCommand(commands.getFileRevision(path))
  }

  async writeNote(
    _vaultPath: string,
    noteId: string,
    content: string,
    expectedGeneration: number | null,
    expectedRevision: string,
    originWindow: string,
    operationId?: string,
    options?: WriteNoteOptions,
  ): Promise<WriteNoteOutcome> {
    if (expectedGeneration === null) throw new Error("No active vault generation")
    const result = await commands.writeNote(
      {
        expectedGeneration,
        noteId,
        content,
        expectedRevision,
        originWindow,
        ...(options?.rewritesSource ? { rewritesSource: true } : {}),
      },
      operationId ?? null,
    )
    if (result.status === "error") {
      if (result.error.kind === "revisionConflict") {
        throw new NoteRevisionConflictError(result.error.actual_revision)
      }
      throw new Error(result.error.message)
    }
    const outcome = result.data
    reportIndexOutcome(outcome)
    return outcome
  }

  async restoreDeletedNote(
    _vaultPath: string,
    noteId: string,
    path: string,
    content: string,
    sourceTemplate: string,
    expectedGeneration: number | null,
    originWindow: string,
  ): Promise<WriteNoteOutcome> {
    if (expectedGeneration === null) throw new Error("No active vault generation")
    const result = await commands.restoreDeletedNote({
      expectedGeneration,
      noteId,
      path,
      content,
      sourceTemplate,
      originWindow,
    })
    if (result.status === "error") {
      if (result.error.kind === "revisionConflict") {
        throw new NoteRevisionConflictError(result.error.actual_revision)
      }
      throw new Error(result.error.message)
    }
    const outcome = result.data
    reportIndexOutcome(outcome)
    return outcome
  }

  async saveConflictCopy(path: string, content: string): Promise<string> {
    return unwrapCommand(commands.saveConflictCopy(path, content))
  }

  async createNote(
    _vaultPath: string,
    parentPath: string,
    name: string,
  ): Promise<FsMutationResult> {
    return unwrapMutation(commands.createNote(parentPath, name))
  }

  async listNoteTemplates(): Promise<NoteTemplate[]> {
    return unwrapCommand(commands.listNoteTemplates())
  }

  async readNoteTemplate(template: string, title: string): Promise<string> {
    return unwrapCommand(commands.readNoteTemplate(template, title))
  }

  async createNoteFromTemplate(
    parentPath: string,
    name: string,
    template: string,
  ): Promise<FsMutationResult> {
    return unwrapMutation(commands.createNoteFromTemplate(parentPath, name, template))
  }

  async createNoteTemplate(name: string): Promise<FsMutationResult> {
    return unwrapMutation(commands.createNoteTemplate(name))
  }

  async openDailyNote(): Promise<DailyNote> {
    const daily = await unwrapCommand<{
      path: string
      created: boolean
      mutation: MutationOutcome | null
    }>(commands.openDailyNote())
    if (daily.mutation) reportIndexOutcome(daily.mutation)
    return { path: daily.path, created: daily.created, mutation: daily.mutation?.mutation ?? null }
  }

  async createFolder(_vaultPath: string, rawName: string): Promise<string> {
    const name = rawName.trim()
    // The native command receives a full path. Refuse separators before joining so
    // a name cannot select a different parent, including through the plugin API.
    if (!isValidItemName(name)) {
      throw new StorageOperationError("invalidPath", "Invalid folder name")
    }
    const path = _vaultPath ? joinStoragePath(_vaultPath, name) : name
    await unwrapCommand(commands.createFolder(path))
    return path
  }

  async createCanvasFile(
    vaultPath: string,
    parentPath: string | null,
    name: string,
  ): Promise<string> {
    return unwrapCommand(commands.createCanvas(parentPath ?? vaultPath, name))
  }

  async attachCanvasToNote(_vaultPath: string, canvasPath: string): Promise<FsMutationResult> {
    return unwrapMutation(commands.attachCanvasToNote(canvasPath))
  }

  async createSketchFile(
    vaultPath: string,
    parentPath: string | null,
    name: string,
  ): Promise<string> {
    return unwrapCommand(commands.createSketch(parentPath ?? vaultPath, name))
  }

  async attachSketchToNote(_vaultPath: string, sketchPath: string): Promise<FsMutationResult> {
    return unwrapMutation(commands.attachSketchToNote(sketchPath))
  }

  async renameItem(_vaultPath: string, path: string, newName: string): Promise<FsMutationResult> {
    return unwrapMutation(commands.renameItem(path, newName))
  }

  async moveItem(
    _vaultPath: string,
    sourcePath: string,
    targetPath: string,
  ): Promise<FsMutationResult> {
    return unwrapMutation(commands.moveItem(sourcePath, targetPath))
  }

  async deleteItem(
    _vaultPath: string,
    path: string,
    mode: DeleteMode = "system",
  ): Promise<FsMutationResult> {
    return unwrapMutation(commands.deleteItem(path, mode))
  }

  async archiveItem(_vaultPath: string, path: string): Promise<FsMutationResult> {
    return unwrapMutation(commands.archiveItem(path))
  }

  async undoMutation(record: UndoRecord): Promise<FsMutationResult> {
    return unwrapMutation(commands.undoMutation(record))
  }

  async beginMerge(targetPath: string): Promise<string | null> {
    return unwrapCommand<string>(commands.beginMerge(targetPath))
  }

  async finishMerge(
    _vaultPath: string,
    sourcePath: string,
    targetPath: string,
    snapshotId: string,
  ): Promise<FsMutationResult> {
    return unwrapMutation(commands.finishMerge(sourcePath, targetPath, snapshotId))
  }

  async noteLayers(notePath: string): Promise<NoteLayers> {
    return unwrapCommand(commands.noteLayers(notePath))
  }

  async createLayer(notePath: string, kind: LayerKind): Promise<LayerResult> {
    return unwrapCommand(commands.createLayer(notePath, kind))
  }

  async unlinkLayer(
    _vaultPath: string,
    notePath: string,
    kind: LayerKind,
  ): Promise<FsMutationResult> {
    return unwrapMutation(commands.unlinkLayer(notePath, kind))
  }

  async deleteLayer(
    _vaultPath: string,
    notePath: string,
    kind: LayerKind,
  ): Promise<FsMutationResult> {
    return unwrapMutation(commands.deleteLayer(notePath, kind))
  }

  async getNoteMetadata(_vaultPath: string, noteId: string): Promise<FileMetadata> {
    return unwrapCommand(commands.getNoteMetadata(noteId))
  }

  async getFileMetadata(path: string): Promise<FileMetadata> {
    return unwrapCommand(commands.getFileMetadata(path))
  }

  async getNoteProperties(_vaultPath: string, noteId: string): Promise<NoteProperties> {
    return unwrapCommand(commands.getNoteProperties(noteId))
  }

  async setNotePagesFlag(_vaultPath: string, noteId: string, flag: boolean | null): Promise<void> {
    await unwrapCommand(commands.setNotePagesFlag(noteId, flag))
  }

  async upsertCustomProperty(
    _vaultPath: string,
    noteId: string,
    property: CustomProperty,
  ): Promise<CustomProperty> {
    void [noteId, property]
    throw new Error(BY_NAME_ONLY)
  }

  async deleteCustomProperty(
    _vaultPath: string,
    noteId: string,
    propertyId: string,
  ): Promise<void> {
    void [noteId, propertyId]
    throw new Error(BY_NAME_ONLY)
  }

  async reorderCustomProperties(
    _vaultPath: string,
    noteId: string,
    propertyIds: string[],
  ): Promise<void> {
    void [noteId, propertyIds]
    throw new Error(BY_NAME_ONLY)
  }

  async backupCustomProperties(_vaultPath: string, noteId: string): Promise<string> {
    return unwrapCommand(commands.backupCustomProperties(noteId))
  }

  async getLinkGraph(_vaultPath: string): Promise<LinkGraph> {
    return unwrapCommand(commands.getLinkGraph())
  }

  async listTags(_vaultPath: string): Promise<VaultTagEntry[]> {
    return unwrapCommand(commands.listTags())
  }

  async listSnapshots(sourcePath: string): Promise<SnapshotEntry[]> {
    return unwrapCommand(commands.listSnapshots(sourcePath))
  }

  async getHistoryStats(): Promise<HistoryStats> {
    return unwrapCommand(commands.getHistoryStats())
  }

  async previewHistoryCleanup(
    retention: HistoryRetention,
    sourcePath?: string,
  ): Promise<HistoryCleanupPreview> {
    return unwrapCommand(commands.previewHistoryCleanup(retention, sourcePath ?? null))
  }

  async cleanupHistory(
    retention: HistoryRetention,
    sourcePath?: string,
  ): Promise<HistoryCleanupResult> {
    return unwrapCommand(commands.cleanupHistory(retention, sourcePath ?? null))
  }

  async restoreSnapshot(snapshotId: string): Promise<string> {
    return unwrapCommand(commands.restoreSnapshot(snapshotId))
  }

  async deleteSnapshot(snapshotId: string): Promise<void> {
    return unwrapCommand(commands.deleteSnapshot(snapshotId))
  }

  async readSnapshotText(snapshotId: string): Promise<SnapshotText> {
    return unwrapCommand(commands.readSnapshotText(snapshotId))
  }

  async listTrash(): Promise<TrashEntry[]> {
    return unwrapCommand(commands.listTrash())
  }

  async listRecoveryIssues(vaultPath: string): Promise<RecoveryIssue[]> {
    return unwrapCommand(commands.listRecoveryIssues(vaultPath))
  }

  async retryRecovery(vaultPath: string): Promise<RecoveryIssue[]> {
    return unwrapCommand(commands.retryRecovery(vaultPath))
  }

  async listStagingRecovery(): Promise<StagingRecoveryEntry[]> {
    return unwrapCommand(commands.listStagingRecovery())
  }

  async restoreStagingRecoveryCopy(id: string): Promise<string> {
    return unwrapCommand(commands.restoreStagingRecoveryCopy(id))
  }

  async deleteStagingRecovery(id: string): Promise<void> {
    await unwrapCommand(commands.deleteStagingRecovery(id))
  }

  async restoreTrash(trashId: string): Promise<FsMutationResult> {
    return unwrapMutation(commands.restoreTrash(trashId))
  }
  async listArchive(vaultPath: string): Promise<ArchiveEntry[]> {
    return unwrapCommand(commands.listArchive(vaultPath))
  }

  async readArchivePreview(archiveId: string, relativePath: string): Promise<TrashPreview> {
    return unwrapCommand(commands.readArchivePreview(archiveId, relativePath))
  }

  async restoreArchive(archiveId: string, vaultPath: string): Promise<FsMutationResult> {
    return unwrapMutation(commands.restoreArchive(archiveId, vaultPath))
  }

  async purgeArchive(archiveId: string, mode: DeleteMode): Promise<void> {
    await unwrapCommand(commands.purgeArchive(archiveId, mode))
  }

  async openInExplorer(path: string): Promise<void> {
    await callCommand(commands.openInExplorer(path), externalOpenError)
  }

  async revealVaultFolder(id: string): Promise<void> {
    await callCommand(commands.revealVaultFolder(id), externalOpenError)
  }

  async revealAppDataFolder(): Promise<void> {
    await callCommand(commands.revealAppDataFolder(), externalOpenError)
  }

  async openAttachment(notePath: string, attachmentPath: string): Promise<void> {
    await callCommand(commands.openAttachment(notePath, attachmentPath), externalOpenError)
  }

  async saveAttachmentCopy(notePath: string, attachmentPath: string): Promise<string | null> {
    return callCommand(commands.saveAttachmentCopy(notePath, attachmentPath), externalOpenError)
  }

  async openWebAddress(address: string): Promise<void> {
    await callCommand(commands.openWebAddress(address), externalOpenError)
  }

  async fetchPageInfo(address: string): Promise<PageInfo> {
    return callCommand(commands.fetchPageInfo(address), externalOpenError)
  }

  async pickAssetFile(imagesOnly: boolean): Promise<string | null> {
    return unwrapCommand(commands.pickAssetFile(imagesOnly))
  }

  async importAsset(
    _vaultPath: string,
    notePath: string,
    sourcePath: string,
  ): Promise<ImportedAsset | null> {
    return unwrapCommand(commands.importAsset(notePath, sourcePath))
  }

  async importFiles(targetDir: string | null, sources: string[]): Promise<ImportFilesResult> {
    const result = await unwrapCommand(commands.importFiles(targetDir, sources))
    return result as ImportFilesResult
  }

  async importAssetBytes(
    _vaultPath: string,
    notePath: string,
    bytes: Uint8Array,
    suggestedExt: string,
  ): Promise<ImportedAsset | null> {
    return unwrapCommand(commands.importAssetBytes(notePath, Array.from(bytes), suggestedExt))
  }

  async toAssetUrl(absPath: string): Promise<string> {
    const { convertFileSrc } = await import("@tauri-apps/api/core")
    return convertFileSrc(absPath)
  }

  async exportTextFile(contents: string, defaultName: string): Promise<string | null> {
    return unwrapCommand(commands.exportTextFile(contents, defaultName))
  }

  async importTextFile(): Promise<string | null> {
    return unwrapCommand(commands.importTextFile())
  }

  async readGlobalRaw(file: string): Promise<string | null> {
    return unwrapCommand(commands.readAppData(file))
  }

  async writeGlobalRaw(file: string, contents: string): Promise<void> {
    return unwrapCommand(commands.writeAppData(file, contents))
  }

  async compareWriteGlobalRaw(
    file: string,
    expected: string | null,
    contents: string,
  ): Promise<boolean> {
    return unwrapCommand(commands.compareWriteAppData(file, expected, contents))
  }

  async compareWriteWorkspaceConfig(
    expected: string | null,
    contents: string,
    expectedGeneration: number | null,
  ): Promise<boolean> {
    return unwrapCommand(
      commands.compareWriteWorkspaceConfig(expected, contents, expectedGeneration),
    )
  }

  async loadIconsFavorites(expectedGeneration: number): Promise<IconsFavorites> {
    return unwrapCommand(commands.loadIconsFavorites(expectedGeneration))
  }

  async setVaultIcon(id: string, icon: string, expectedGeneration: number): Promise<void> {
    await unwrapCommand(commands.setVaultIcon(id, icon, expectedGeneration))
  }

  async setVaultFavorite(
    id: string,
    favorited: boolean,
    expectedGeneration: number,
  ): Promise<void> {
    await unwrapCommand(commands.setVaultFavorite(id, favorited, expectedGeneration))
  }

  async writeVaultSession(contents: string, expectedGeneration: number | null): Promise<void> {
    await unwrapCommand(commands.writeVaultSession(contents, expectedGeneration))
  }

  async readVaultRaw(rel: string): Promise<string | null> {
    return unwrapCommand(commands.readVaultMeta(rel))
  }

  async writeVaultRaw(
    rel: string,
    contents: string,
    expectedGeneration?: number | null,
  ): Promise<void> {
    return unwrapCommand(commands.writeVaultMeta(rel, contents, expectedGeneration ?? null))
  }

  async deleteVaultMeta(rel: string, expectedGeneration: number): Promise<void> {
    await unwrapCommand(commands.deleteVaultMeta(rel, expectedGeneration))
  }

  async storeAiCredential(credentialId: string, secret: string): Promise<void> {
    await unwrapCommand(commands.storeAiCredential(credentialId, secret))
  }

  async deleteUnreferencedAiCredential(credentialId: string): Promise<boolean> {
    return unwrapCommand(commands.deleteUnreferencedAiCredential(credentialId))
  }

  async deleteAiCredential(credentialId: string): Promise<void> {
    await unwrapCommand(commands.deleteAiCredential(credentialId))
  }

  async inspectAiCredential(credentialId: string): Promise<CredentialInfo> {
    return unwrapCommand(commands.inspectAiCredential(credentialId))
  }
}
