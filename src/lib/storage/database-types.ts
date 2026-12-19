import type { FailureReason } from "@/lib/bindings"

export type { FailureReason }

export interface ProjectionVersion {
  epoch: string
  seq: number
}

export interface DatabaseModuleState {
  enabled: boolean
  vaultGeneration: number | null
  projection: ProjectionVersion | null
}

/** The instructions for an agent that works in one database: the text `amby db guide` prints. */
export interface DatabaseAgentGuide {
  databaseId: string
  name: string
  path: string
  text: string
}

export interface DatabaseChangedPayload {
  kind: "manifest" | "record" | "view" | "template" | "note" | "container"
  path: string
  containerPath: string
  generation: number
  requiresFullRebuild: boolean
}

/** A list item has no absolute or renderer-resolvable filesystem path. */
export interface DatabaseSummary {
  databaseId: string
  title: string
  icon: string | null
  attachedNoteId: string | null
  manifestRevision: string
  locked: boolean
  properties: DatabasePropertySummary[]
  views: DatabaseViewSummary[]
  templates: DatabaseTemplateSummary[]
  diagnostics: DatabaseDiagnostic[]
}

export interface DatabaseManifestRevision {
  databaseId: string
  revision: string
}

export interface DatabasePropertySummary {
  propertyId: string
  name: string
  propertyType: string
  configJson: string
  options: DatabaseOptionSummary[]
  /** Underlying YAML frontmatter key when pinned (for example after renaming a property). */
  yamlKey?: string | null
}

export interface DatabaseOptionSummary {
  optionId: string
  name: string
  color: string
}

export interface DatabaseViewSummary {
  viewId: string
  title: string
  layout: string
  revision: string
  groupField: DatabaseFieldRef | null
}

export interface DatabaseViewDocument {
  databaseId: string
  viewId: string
  title: string
  layout: string
  revision: string
  configJson: string
}

export interface CreateDatabaseViewRequest {
  expectedGeneration: number
  databaseId: string
  expectedManifestRevision: string
  name: string
  layout: string
}

export interface DatabaseViewRequest {
  expectedGeneration: number
  databaseId: string
  viewId: string
  expectedViewRevision: string
  expectedManifestRevision?: string
}

export interface UpdateDatabaseViewConfigRequest extends DatabaseViewRequest {
  configJson: string
}

export interface RenameDatabaseViewRequest extends DatabaseViewRequest {
  name: string
}

export interface DeleteDatabaseViewRequest extends DatabaseViewRequest {
  expectedManifestRevision: string
}

export interface ReorderDatabaseViewsRequest {
  expectedGeneration: number
  databaseId: string
  expectedManifestRevision: string
  viewIds: string[]
}

export interface DatabaseViewMutationResult {
  databaseId: string
  viewId: string
  viewRevision: string
  manifestRevision: string
  warnings: string[]
}

export interface DatabaseAggregateRequest {
  expectedGeneration: number
  databaseId: string
  source:
    | { kind: "savedView"; viewId: string; expectedRevision?: string }
    | { kind: "inline"; spec: DatabaseQuerySpec }
  category?: DatabaseFieldRef
  measure?: DatabaseFieldRef
  aggregation: "count" | "sum" | "average" | "min" | "max"
  search?: string
  limit: number
  contextPageId?: string
}

export interface DatabaseAggregateGroup {
  key: string
  label: string
  count: number
  value: string | null
}

export interface DatabaseAggregateResult {
  databaseId: string
  groups: DatabaseAggregateGroup[]
  totalCount: number
  warnings: string[]
}

export interface DatabaseTemplateSummary {
  templateId: string
  name: string
  revision: string
}

export type DatabaseRowTemplate =
  { kind: "empty" } | { kind: "default" } | { kind: "template"; templateId: string }

export type DatabaseCreateMode = "standalone" | "attached"

export interface CreateDatabaseRequest {
  expectedGeneration: number
  mode: DatabaseCreateMode
  parentPath?: string
  notePath?: string
  name: string
}

/** What a new database starts with. */
export type DatabaseKind = "empty" | "taskBoard"

/** A standalone database of a kind; `labels` name its parts in the interface language. */
export interface CreateDatabaseOfKindRequest {
  expectedGeneration: number
  parentPath: string
  name: string
  kind: DatabaseKind
  labels?: Record<string, string>
}

export interface CreatedDatabase {
  databaseId: string
  title: string
  manifestRevision: string
  viewId: string
  viewRevision: string
  manifestPath: string
  viewPath: string
  notePath: string | null
  warnings: string[]
}

export interface CreateDatabasePropertyRequest {
  expectedGeneration: number
  databaseId: string
  expectedManifestRevision: string
  operationId?: string
  expectedTargetManifestRevision?: string
  name: string
  propertyType: string
  beforePropertyId?: string
  options?: string[]
  formulaExpression?: string
  relationTargetDatabaseId?: string
  relationMaxItems?: number | null
  relationTwoWay?: boolean
  relationInversePropertyName?: string
  rollupRelationPropertyId?: string
  rollupTargetPropertyId?: string
  rollupAggregation?: string
}

export interface RenameDatabaseRequest {
  expectedGeneration: number
  databaseId: string
  expectedManifestRevision: string
  name: string
}

export interface RenamedDatabase {
  databaseId: string
  title: string
  manifestRevision: string
  warnings: string[]
}

export interface ConfigureDatabaseRollupRequest {
  expectedGeneration: number
  databaseId: string
  propertyId: string
  expectedManifestRevision: string
  relationPropertyId: string
  targetPropertyId: string
  aggregation: string
}

export interface ConfiguredDatabaseRollup {
  databaseId: string
  propertyId: string
  aggregation: string
  manifestRevision: string
  warnings: string[]
}

export interface CreatedDatabaseProperty {
  databaseId: string
  propertyId: string
  name: string
  propertyType: string
  manifestRevision: string
  operationId?: string | null
  inversePropertyId?: string | null
  manifestRevisions: DatabaseManifestRevision[]
  warnings: string[]
}

export interface ChangeDatabasePropertyTypeRequest {
  expectedGeneration: number
  databaseId: string
  propertyId: string
  expectedManifestRevision: string
  propertyType: string
  relationTargetDatabaseId?: string
  relationMaxItems?: number | null
  relationTwoWay?: boolean
  relationInversePropertyName?: string
  operationId?: string
  expectedRelatedManifestRevisions?: DatabaseManifestRevision[]
}

export interface ChangedDatabasePropertyType {
  databaseId: string
  propertyId: string
  propertyType: string
  manifestRevision: string
  operationId?: string | null
  inversePropertyId?: string | null
  manifestRevisions: DatabaseManifestRevision[]
  warnings: string[]
}

export interface UpdateDatabaseRelationValueRequest {
  expectedGeneration: number
  operationId: string
  databaseId: string
  noteId: string
  propertyId: string
  targetNoteIds: string[]
  expectedRevision: string
}

export interface DatabaseAffectedNote {
  databaseId: string
  noteId: string
}

export interface UpdateDatabaseRelationValueResult {
  operationId: string
  databaseId: string
  noteId: string
  targetNoteIds: string[]
  affectedNotes: DatabaseAffectedNote[]
  revisions: DatabaseNoteRevision[]
  warnings: string[]
}

export interface RenameDatabasePropertyRequest {
  expectedGeneration: number
  databaseId: string
  propertyId: string
  expectedManifestRevision: string
  name: string
}

/** A change to the settings of a Text, Number, Date or Formula property; set only what applies. */
export interface UpdateDatabasePropertyConfigRequest {
  expectedGeneration: number
  databaseId: string
  propertyId: string
  expectedManifestRevision: string
  multiline?: boolean | null
  numberFormat?: "number" | "percent" | "currency" | null
  currency?: string | null
  includeTime?: boolean | null
  allowRange?: boolean | null
  dateFormat?: "full" | "monthDayYear" | "dayMonthYear" | "yearMonthDay" | "relative" | null
  timeFormat?: "12h" | "24h" | null
  formulaExpression?: string | null
}

export interface UpdatedDatabasePropertyConfig {
  databaseId: string
  propertyId: string
  manifestRevision: string
  warnings: string[]
}

export interface DatabaseOptionInput {
  /** Existing option to keep (stable ID); omitted for a new option. */
  id?: string | null
  name: string
  color: string
  /** Status only. */
  group?: string | null
  /** New rows start with this option. */
  isDefault?: boolean
}

export interface DatabaseOptionResult {
  id: string
  name: string
  color: string
  group: string | null
}

export interface UpdateDatabasePropertyOptionsRequest {
  expectedGeneration: number
  databaseId: string
  propertyId: string
  expectedManifestRevision: string
  /** The complete, ordered option list. Removed options keep their values (shown as missing). */
  options: DatabaseOptionInput[]
}

export interface UpdatedDatabasePropertyOptions {
  databaseId: string
  propertyId: string
  manifestRevision: string
  options: DatabaseOptionResult[]
  warnings: string[]
}

export interface RenamedDatabaseProperty {
  databaseId: string
  propertyId: string
  name: string
  manifestRevision: string
  warnings: string[]
}

export interface DeleteDatabasePropertyRequest {
  expectedGeneration: number
  databaseId: string
  propertyId: string
  expectedManifestRevision: string
}

export interface DeletedDatabaseProperty {
  databaseId: string
  propertyId: string
  manifestRevision: string
  warnings: string[]
}

export interface DatabaseValueMutation {
  noteId: string
  propertyId: string
  valueJson?: string
  expectedRevision: string
}

export interface DatabaseValueBatchRequest {
  expectedGeneration: number
  databaseId: string
  operationId: string
  cells: DatabaseValueMutation[]
}

export interface DatabaseNoteRevision {
  noteId: string
  revision: string
}

export interface DatabaseValueBatchResult {
  operationId: string
  databaseId: string
  revisions: DatabaseNoteRevision[]
  warnings: string[]
}

export interface CreateDatabaseRowRequest {
  expectedGeneration: number
  databaseId: string
  title: string
  template: DatabaseRowTemplate
  /** Set when the page is added from a board lane: its group value (absent: "No value"). */
  lane?: { propertyId: string; optionId?: string } | null
}

export interface DuplicateDatabaseRowRequest {
  expectedGeneration: number
  databaseId: string
  noteId: string
  /** Title of the copy. */
  title: string
}

export interface CreatedDatabaseRow {
  databaseId: string
  noteId: string
  title: string
  notePath: string
  recordPath: string
  recordRevision: string
  warnings: string[]
}

export interface ImportDatabaseAssetRequest {
  expectedGeneration: number
  databaseId: string
  noteId: string
  sourcePath: string
}

export interface ImportedDatabaseAsset {
  databaseId: string
  noteId: string
  assetId: string
  name: string
  relativePath: string
  mimeType: string
  sizeBytes: number
}

export interface ResolveDatabaseAssetPathsRequest {
  expectedGeneration: number
  databaseId: string
  relativePaths: string[]
}

export interface ResolvedDatabaseAssetPaths {
  /** Per requested path, in order; `null` when it is not a usable image asset. */
  paths: Array<string | null>
}

export interface SearchRelationCandidatesRequest {
  expectedGeneration: number
  /** The database the Relation points to. */
  databaseId: string
  search?: string | null
  cursor?: string | null
  limit?: number | null
}

export interface RelationCandidate {
  noteId: string
  title: string
  /** Vault path; tells apart pages with equal titles. */
  path: string
}

export interface RelationCandidatePage {
  candidates: RelationCandidate[]
  nextCursor: string | null
}

export interface ResolveRecordReferencesRequest {
  expectedGeneration: number
  noteIds: string[]
}

export interface RecordReference {
  noteId: string
  state: "ok" | "missing"
  title: string | null
  path: string | null
}

export interface ResolvedRecordReferences {
  /** One entry per requested ID, in request order. */
  references: RecordReference[]
}

export interface DatabaseYamlSyncRequest {
  expectedGeneration: number
  databaseId: string
  noteId: string
  expectedRecordRevision: string
}

export type DatabaseYamlResolution = "shard" | "yaml" | "manual"

export interface DatabaseYamlResolveRequest {
  expectedGeneration: number
  databaseId: string
  noteId: string
  propertyId: string
  expectedNoteRevision: string
  expectedRecordRevision: string
  resolution: DatabaseYamlResolution
  manualValueJson?: string
}

export interface DatabaseYamlConflict {
  databaseId: string
  noteId: string
  propertyId: string
  yamlKey: string
  baseJson: string
  shardJson: string
  yamlJson: string
  noteRevision: string
  recordRevision: string
}

export interface DatabaseYamlSyncResult {
  databaseId: string
  noteId: string
  noteRevision: string
  recordRevision: string
  changed: boolean
  conflicts: DatabaseYamlConflict[]
  warnings: string[]
}

export type DatabaseFieldRef =
  { kind: "system"; field: string } | { kind: "property"; propertyId: string }

export type DatabaseFilterNode =
  | { kind: "group"; operator: string; children: DatabaseFilterNode[] }
  | { kind: "condition"; field: DatabaseFieldRef; operator: string; value?: string }

export interface DatabaseSortSpec {
  field: DatabaseFieldRef
  direction: string
  nulls: string
}

export interface DatabaseQuerySpec {
  filter?: DatabaseFilterNode
  sorts: DatabaseSortSpec[]
}

export interface DatabaseQueryRequest {
  expectedGeneration: number
  databaseId: string
  /** Temporary, non-persisted search text for this query session. */
  search?: string
  /** Temporary sort override; saved view bytes remain unchanged. */
  sorts?: DatabaseSortSpec[]
  /** Temporary filter override; saved view bytes remain unchanged. */
  filter?: DatabaseFilterNode
  source:
    | { kind: "savedView"; viewId: string; expectedRevision?: string }
    | { kind: "inline"; spec: DatabaseQuerySpec }
  page: { limit: number; cursor?: string }
  /** The page this query runs for: replaces `@currentPage` operands in the filter. */
  contextPageId?: string
  /** Restrict returned row values only. Omit for all properties, pass [] for metadata only. */
  propertyIds?: string[]
  /** Note IDs in the order the user placed them by hand; used only while no sort is active. */
  manualOrder?: string[]
}

export interface DatabaseRow {
  noteId: string
  title: string
  relativePath: string
  parentNoteId: string | null
  depth: number
  categoryPath: string[]
  valuesJson: string
  rowRevision: string
}

export interface DatabaseNoteContext {
  vaultGeneration: number
  databaseId: string
  databaseTitle: string
  databaseIcon: string | null
  manifestRevision: string
  locked: boolean
  properties: DatabasePropertySummary[]
  row: DatabaseRow
}

export interface ReorderDatabasePropertiesRequest {
  expectedGeneration: number
  databaseId: string
  expectedManifestRevision: string
  propertyIds: string[]
}

export interface ReorderedDatabaseProperties {
  databaseId: string
  propertyIds: string[]
  manifestRevision: string
  warnings: string[]
}

export interface DatabaseDiagnostic {
  code: string
  severity: string
  path: string
  message: string
}

export interface DatabaseQueryResult {
  database: DatabaseSummary
  projection: ProjectionVersion
  rows: DatabaseRow[]
  nextCursor: string | null
  diagnostics: DatabaseDiagnostic[]
  /** Count of the complete filtered result, independent of the current page. */
  totalCount: number
}

export type DatabaseError =
  | { kind: "moduleDisabled" }
  | { kind: "vaultNotOpen" }
  | { kind: "vaultGenerationConflict"; actual_generation: number }
  | { kind: "failed"; code: string; reason: FailureReason; message: string }

/**
 * A refused database operation. `code` names the command, `reason` says why in terms a person can
 * act on (crates/amby-core/src/database/failure.rs). `message` is the developer's sentence: it goes to
 * the logs and never to the screen (docs/notices.md §10).
 */
export class DatabaseOperationError extends Error {
  constructor(
    public readonly kind: DatabaseError["kind"],
    message: string,
    public readonly code?: string,
    public readonly reason?: FailureReason,
  ) {
    super(message)
    this.name = "DatabaseOperationError"
  }
}

export function databaseErrorMessage(error: DatabaseError): string {
  if (error.kind === "failed") return error.message
  if (error.kind === "moduleDisabled") return "Database module is disabled"
  if (error.kind === "vaultNotOpen") return "No vault is open"
  return `Vault changed before database operation (generation ${error.actual_generation})`
}

/** Why undoing or redoing the creation of a row was refused (nothing was changed). */
export type RowUndoRefusal = "missing" | "changed" | "referenced" | "unsaved" | "occupied"

export interface DatabaseUndoRedoResult {
  databaseId: string
  canUndo: boolean
  canRedo: boolean
  affectedNotes: string[]
  refusal?: RowUndoRefusal | null
}

export interface DatabaseHistoryStatus {
  databaseId: string
  canUndo: boolean
  canRedo: boolean
}
