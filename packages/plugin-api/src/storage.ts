/**
 * Narrow, typed storage facade types exposed to Amby Notes plugins.
 *
 * Covers only the vault, note, database, and workshop-format operations that
 * plugins call. Rust remains the sole owner of vault paths, atomic writes,
 * indexing, and durable workshop operations.
 */

// ── Core vault, tree, and note types ───────────────────────────────────────────

export interface TreeItem {
  id: string
  path: string
  name: string
  type: "folder" | "file" | "canvas" | "sketch" | "database"
  icon?: string
  statusIcon?: string
  created?: number
  modified?: number
  children?: TreeItem[]
  bundleMembers?: TreeItem[]
  bundleMember?: true
}

export interface PathChange {
  oldPath: string
  newPath: string
}

export interface FrontmatterProperty {
  key: string
  value: string
  valueKind: string
  items?: string[]
}

export interface CustomProperty {
  id: string
  name: string
  icon: string
  propertyType: string
  value: string
  settings: string
}

export interface NoteProperties {
  hasFrontmatter: boolean
  frontmatterStatus?: "none" | "valid" | "invalid" | "unterminated"
  bodyReadOnly?: boolean
  properties: FrontmatterProperty[]
  parseError?: string
  customProperties: CustomProperty[]
}

export interface IndexedNote {
  id: string
  path: string
  title: string
  modified?: number
  wordCount: number
}

export interface SearchResult {
  note: IndexedNote
  matchType: "name" | "content" | "tag"
  snippet?: string
  score: number
}

export interface NoteReadOutcome {
  content: string
  revision: string
  source: string
}

export interface WriteNoteOptions {
  rewritesSource?: boolean
}

export interface WriteNoteOutcome {
  path: string
  revision: string
  indexState: "healthy" | "degraded" | "rebuildRequired"
  warnings: Array<"indexRebuildRequired">
}

export type DeleteMode = "system" | "archive" | "permanent"

export interface FsMutationResult {
  primaryId?: string | null
  primaryPath?: string | null
  pathChanges: PathChange[]
  deletedPaths: string[]
  deletedIds?: string[]
}

// ── Database types ─────────────────────────────────────────────────────────────

export type FailureReason =
  | "revision_conflict"
  | "locked"
  | "read_only"
  | "not_found"
  | "name_taken"
  | "invalid_name"
  | "values_not_empty"
  | "has_dependents"
  | "formula_invalid"
  | "last_view"
  | "invalid_config"
  | "relation_invalid"
  | "invalid_value"
  | "too_large"
  | "rolled_back"
  | "recovery_required"
  | "io"
  | "unsupported"
  | "internal"

export interface ProjectionVersion {
  epoch: string
  seq: number
}

export interface DatabaseModuleState {
  enabled: boolean
  vaultGeneration: number | null
  projection: ProjectionVersion | null
}

export interface DatabaseOptionSummary {
  optionId: string
  name: string
  color: string
}

export interface DatabasePropertySummary {
  propertyId: string
  name: string
  propertyType: string
  configJson: string
  options: DatabaseOptionSummary[]
  yamlKey?: string | null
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

export interface DatabaseTemplateSummary {
  templateId: string
  name: string
  revision: string
}

export interface DatabaseDiagnostic {
  code: string
  severity: string
  path: string
  message: string
}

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

export interface DatabaseQueryRequest {
  expectedGeneration: number
  databaseId: string
  search?: string
  sorts?: DatabaseSortSpec[]
  filter?: DatabaseFilterNode
  source:
    | { kind: "savedView"; viewId: string; expectedRevision?: string }
    | { kind: "inline"; spec: DatabaseQuerySpec }
  page: { limit: number; cursor?: string }
  contextPageId?: string
  /** Restrict returned values only. Omit for all properties or pass [] for metadata only. */
  propertyIds?: string[]
  manualOrder?: string[]
}

export interface DatabaseQueryResult {
  database: DatabaseSummary
  projection: ProjectionVersion
  rows: DatabaseRow[]
  nextCursor: string | null
  diagnostics: DatabaseDiagnostic[]
  totalCount: number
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

export interface DatabaseViewMutationResult {
  databaseId: string
  viewId: string
  viewRevision: string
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

export interface DatabaseManifestRevision {
  databaseId: string
  revision: string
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
  paths: Array<string | null>
}

export type DatabaseError =
  | { kind: "moduleDisabled" }
  | { kind: "vaultNotOpen" }
  | { kind: "vaultGenerationConflict"; actual_generation: number }
  | { kind: "failed"; code: string; reason: FailureReason; message: string }

export interface DatabaseOperationErrorLike extends Error {
  readonly kind: DatabaseError["kind"]
  readonly code?: string
  readonly reason?: FailureReason
}

export interface DatabaseOperationErrorConstructor {
  new (
    kind: DatabaseError["kind"],
    message: string,
    code?: string,
    reason?: FailureReason,
  ): DatabaseOperationErrorLike
  readonly prototype: DatabaseOperationErrorLike
}

// ── Workshop / Project format types ────────────────────────────────────────────

export type SectionState = "ok" | "moved" | "missing"
export type TextEntryState = "ok" | "dangling" | "unresolved"
export type ReferenceDirection = "in" | "out"
export type PlotLinksTarget = "story" | "anchors"
export type TextLinkPart = "anchors" | "arcs" | "characters" | "pov" | "places" | "storyTime"

export interface TextPropertyIds {
  level: string | null
  parent: string | null
  order: string | null
  format: string | null
  status: string | null
  anchors: string | null
  arcs: string | null
  characters: string | null
  pov: string | null
  places: string | null
  storyTime: string | null
}

export interface TextLevelSummary {
  id: string
  icon: string | null
  name: string | null
  color: string | null
  state: TextEntryState
}

export interface TextFormatSummary {
  id: string
  kind: string
  name: string | null
  color: string | null
  state: TextEntryState
}

export interface TextStatusOptionSummary {
  id: string
  name: string
  color: string
  group: string
}

export interface ProjectTextSummary {
  databaseId: string | null
  properties: TextPropertyIds
  levels: TextLevelSummary[]
  formats: TextFormatSummary[]
  statusOptions: TextStatusOptionSummary[]
}

export interface StorySummary {
  storyId: string
  workshopId: string
  name: string
  folderPath: string
  cardPath: string
  cardNoteId: string | null
  databaseId: string | null
  fileRevision: string
  formatVersion: number
  textJson: string | null
  text: ProjectTextSummary | null
}

export interface WorkshopSectionSummary {
  id: string
  role: string
  name: string
  databaseId: string
  pathHint: string
  storiesPropertyId: string | null
  universePropertyId: string | null
  arcsPropertyId: string | null
  charactersPropertyId: string | null
  state: SectionState
  resolvedPath: string | null
  databaseName: string | null
}

export interface WorkshopSummary {
  workshopId: string
  name: string
  icon: string | null
  tags: string[]
  path: string
  fileRevision: string
  formatVersion: number
  readOnly: boolean
  sections: WorkshopSectionSummary[]
  stories: StorySummary[]
}

export interface ProjectDiagnostic {
  code: string
  severity: string
  path: string
  workshopId: string | null
  storyId: string | null
  detail: string | null
}

export interface ProjectCatalog {
  vaultGeneration: number
  indexEpoch: string
  workshops: WorkshopSummary[]
  diagnostics: ProjectDiagnostic[]
}

export interface ProjectChangedPayload {
  kind: "file" | "folder"
  path: string
  generation: number
}

export interface InitWorkshopRequest {
  expectedGeneration: number
  operationId: string
  path: string
  labels?: Partial<Record<string, string>>
}

export interface CreatedWorkshopSection {
  sectionId: string
  role: string
  name: string
  databaseId: string
  path: string
  containerPath: string
  manifestRevision: string
}

export interface CreatedWorkshop {
  operationId: string
  workshopId: string
  name: string
  path: string
  filePath: string
  fileRevision: string
  sections: CreatedWorkshopSection[]
  replayed: boolean
  warnings: string[]
}

export interface CompleteWorkshopRequest {
  expectedGeneration: number
  operationId: string
  workshopId: string
  labels?: Partial<Record<string, string>>
}

export interface CompletedWorkshop {
  operationId: string
  workshopId: string
  createdRoles: string[]
  linked: string[]
  changed: boolean
  skipped: string[]
  workshopRevision: string
  warnings: string[]
}

export interface CreateStoryRequest {
  expectedGeneration: number
  operationId: string
  workshopId: string
  title: string
  textLevels?: string[] | null
  labels?: Partial<Record<string, string>>
}

export interface CreatedStory {
  operationId: string
  workshopId: string
  storyId: string
  title: string
  folderPath: string
  cardPath: string
  cardNoteId: string
  databaseId: string
  storyFileRevision: string
  replayed: boolean
  warnings: string[]
}

export interface CreateWorkshopSectionRequest {
  expectedGeneration: number
  operationId: string
  workshopId: string
  expectedWorkshopRevision: string
  role: string
  name: string
  labels?: Partial<Record<string, string>>
}

export interface CreatedWorkshopSectionResult {
  operationId: string
  workshopId: string
  section: CreatedWorkshopSection
  workshopRevision: string
  replayed: boolean
  warnings: string[]
}

export interface UpdateWorkshopRequest {
  expectedGeneration: number
  operationId: string
  workshopId: string
  expectedWorkshopRevision: string
  name?: string | null
  icon?: string | null
  tags?: string[] | null
}

export interface UpdatedWorkshop {
  operationId: string
  workshopId: string
  name: string
  icon: string | null
  tags: string[]
  workshopRevision: string
  replayed: boolean
  warnings: string[]
}

export interface RemoveWorkshopSectionRequest {
  expectedGeneration: number
  operationId: string
  workshopId: string
  expectedWorkshopRevision: string
  sectionId: string
}

export interface RemovedWorkshopSection {
  operationId: string
  workshopId: string
  sectionId: string
  workshopRevision: string
  replayed: boolean
  warnings: string[]
}

export interface ReorderWorkshopSectionsRequest {
  expectedGeneration: number
  operationId: string
  workshopId: string
  expectedWorkshopRevision: string
  sectionIds: string[]
}

export interface ReorderedWorkshopSections {
  operationId: string
  workshopId: string
  sectionIds: string[]
  workshopRevision: string
  replayed: boolean
  warnings: string[]
}

export interface TextLevelUpdateInput {
  id?: string | null
  name: string
  icon?: string | null
}

export interface UpdateTextLevelsRequest {
  expectedGeneration: number
  operationId: string
  storyId: string
  expectedStoryRevision: string
  levels: TextLevelUpdateInput[]
}

export interface UpdatedTextLevels {
  operationId: string
  storyId: string
  storyRevision: string
  manifestRevision: string
  levelIds: string[]
  replayed: boolean
  warnings: string[]
}

export interface AddTextStatusRequest {
  expectedGeneration: number
  operationId: string
  storyId: string
  expectedStoryRevision: string
  labels?: Partial<Record<string, string>>
}

export interface AddedTextStatus {
  operationId: string
  storyId: string
  propertyId: string
  storyRevision: string
  manifestRevision: string
  replayed: boolean
  warnings: string[]
}

/** A name of the text database: `key` is a level option ID, a format kind or a property key. */
export interface StoryRestoreName {
  key: string
  name: string
}

export interface StoryRestoreBlocker {
  /**
   * `storyFileExists`, `storyFolderNotFound`, `storyIdMissing`, `storyIdCollision`,
   * `storyDatabaseUnreadable`, `storySchemaUnclear` or `storyLevelsUnclear`.
   */
  code: string
  paths: string[]
}

/** What rebuilding a lost `amby-story.json` would write. With a blocker there is no revision. */
export interface StoryRestorePreview {
  folderPath: string
  name: string
  storyId: string | null
  source: "history" | "database"
  levels: StoryRestoreName[]
  formats: StoryRestoreName[]
  properties: StoryRestoreName[]
  otherProperties: string[]
  revision: string | null
  blockers: StoryRestoreBlocker[]
}

export interface RestoreStoryFileRequest {
  expectedGeneration: number
  folderPath: string
  /** `revision` of the preview the person agreed to. */
  expectedRevision: string
}

export interface RestoredStoryFile {
  storyId: string
  storyRevision: string
  replayed: boolean
  warnings: string[]
}

export interface AddStoryLinksRequest {
  expectedGeneration: number
  operationId: string
  workshopId: string
  expectedWorkshopRevision: string
  sectionId: string
  labels?: Partial<Record<string, string>>
}

export interface AddedStoryLinks {
  operationId: string
  workshopId: string
  sectionId: string
  link: string
  propertyId: string
  workshopRevision: string
  replayed: boolean
  warnings: string[]
}

export interface EnsurePlotLinksRequest {
  expectedGeneration: number
  operationId: string
  workshopId: string
  target: PlotLinksTarget
  storyId?: string | null
  expectedRevision: string
  labels?: Partial<Record<string, string>>
  parts?: TextLinkPart[] | null
}

export interface EnsuredPlotLinks {
  operationId: string
  workshopId: string
  target: PlotLinksTarget
  storyId: string | null
  anchorsPropertyId: string | null
  arcsPropertyId: string | null
  universePropertyId: string | null
  charactersPropertyId?: string | null
  povPropertyId?: string | null
  placesPropertyId?: string | null
  storyTimePropertyId?: string | null
  revision: string
  changed: boolean
  replayed: boolean
  warnings: string[]
}

export interface DossierSection {
  id: string
  title: string
  hint?: string
  fields?: string[]
}

export interface DossierLayout {
  version: number
  sections: DossierSection[]
}

export interface DossierTemplate {
  databaseId: string
  templateId: string
  name: string
  body: string
  dossier: DossierLayout | null
  manifestRevision: string
}

export interface UpdateDossierTemplateRequest {
  expectedGeneration: number
  databaseId: string
  templateId: string
  expectedManifestRevision: string
  dossier: DossierLayout
}

export interface UpdatedDossierTemplate {
  template: DossierTemplate
  warnings: string[]
}

export interface CreateWorkshopEntityRequest {
  expectedGeneration: number
  workshopId: string
  sectionId: string
  title: string
  storyId?: string | null
  notebook?: string[] | null
  universeId?: string | null
}

export interface CreatedWorkshopEntity {
  databaseId: string
  noteId: string
  title: string
  notePath: string
  linkedStoryId: string | null
  warnings: string[]
}

export interface CreateTextPageRequest {
  expectedGeneration: number
  storyId: string
  title: string
  parentNoteId?: string | null
  levelId: string
  formatId?: string | null
  orderKey: string
}

export interface CreatedTextPage {
  databaseId: string
  noteId: string
  title: string
  notePath: string
  levelId: string
  formatId: string | null
  parentNoteId: string | null
  orderKey: string
  warnings: string[]
}

export interface MoveTextPageRequest {
  expectedGeneration: number
  operationId: string
  storyId: string
  noteId: string
  newParentNoteId?: string | null
  orderKey: string
  expectedRevision: string
}

export interface MovedTextPage {
  databaseId: string
  noteId: string
  parentNoteId: string | null
  orderKey: string
  revision: string
  warnings: string[]
}

export interface NoteReference {
  direction: ReferenceDirection
  propertyId: string
  propertyName: string
  databaseId: string | null
  databaseName: string | null
  noteId: string
  title: string | null
}

export interface TextPageStat {
  noteId: string
  wordCount: number
  modified: number | null
  created: number | null
}

export interface Notebook {
  segments: string[]
  path: string
  itemCount: number
}

export interface NotebookCatalog {
  databaseId: string
  containerPath: string
  rootItemCount: number
  notebooks: Notebook[]
  truncated: boolean
}

export type ImportSourceKind = "folder" | "database"

export interface ImportSource {
  kind: ImportSourceKind
  sourceId: string
  sectionId: string
}

export interface ImportMapping {
  sourceKey: string
  targetId: string
}

export interface ImportSelection {
  sourceIndex: number
  noteIds: string[]
  mappings: ImportMapping[]
}

export interface ImportCandidate {
  noteId: string | null
  path: string
  title: string
  alreadyLinked: boolean
}

export interface ImportField {
  key: string
  name: string
  valueType: string
  example: string | null
}

export interface ImportSourcePreview {
  source: ImportSource
  candidates: ImportCandidate[]
  sourceFields: ImportField[]
  targetFields: ImportField[]
  suggested: ImportMapping[]
}

export interface ImportPreview {
  revision: string
  writePath: string
  sources: ImportSourcePreview[]
}

export interface ImportedField {
  name: string
  value: string
}

export interface ImportedNote {
  operationId: string
  sectionId: string
  noteId: string
  title: string
  available: boolean
  fields: ImportedField[]
}

export type ImportAction =
  | { kind: "preview"; sources: ImportSource[] }
  | {
      kind: "apply"
      sources: ImportSource[]
      selection: ImportSelection[]
      expectedPreview: string
      operationId: string
    }
  | { kind: "list" }
  | { kind: "undo"; operationId: string }
  | { kind: "unlink"; sectionId: string; noteId: string }

export interface WorkshopImportRequest {
  expectedGeneration: number
  workshopId: string
  action: ImportAction
}

export interface WorkshopImportResult {
  preview: ImportPreview | null
  entries: ImportedNote[]
  added: number
}

export type ProjectError =
  | { kind: "moduleDisabled" }
  | { kind: "vaultNotOpen" }
  | { kind: "vaultGenerationConflict"; actualGeneration: number }
  | { kind: "invalidOperationId" }
  | { kind: "operationIdReused"; operationId: string }
  | { kind: "invalidName"; field: string; reason: string }
  | { kind: "invalidParent"; reason: string }
  | { kind: "pathCollision"; path: string }
  | { kind: "workshopNotFound"; workshopId: string }
  | { kind: "storyNotFound"; storyId: string }
  | { kind: "workshopReadOnly"; formatVersion: number }
  | { kind: "storyReadOnly"; formatVersion: number }
  | { kind: "revisionConflict"; actualRevision: string }
  | { kind: "unsupportedRole"; role: string }
  | { kind: "unsupportedPreset"; preset: string }
  | { kind: "sectionNotFound"; sectionId: string }
  | { kind: "cannotRemoveStoriesSection" }
  | { kind: "cannotRemoveTextSection" }
  | { kind: "statusAlreadyConfigured" }
  | { kind: "storyLinksAlreadyConfigured" }
  | { kind: "storyLinksUnavailable"; reason: string }
  | { kind: "textNotConfigured" }
  | { kind: "unknownTextLevel"; levelId: string }
  | { kind: "unknownTextFormat"; formatId: string }
  | { kind: "invalidOrderKey" }
  | { kind: "pageNotFound"; noteId: string }
  | { kind: "parentCycle" }
  | { kind: "parentLevelNotShallower"; parentLevelId: string; levelId: string }
  | { kind: "levelInUse"; levelId: string; count: number }
  | { kind: "rolledBack"; operationId: string; message: string }
  | { kind: "recoveryRequired"; operationId: string; message: string }
  | { kind: "failed"; code: string; message: string }

export interface ProjectOperationErrorLike extends Error {
  readonly kind: ProjectError["kind"]
  readonly error?: ProjectError
}

export interface ProjectOperationErrorConstructor {
  new (kind: ProjectError["kind"], message: string, error?: ProjectError): ProjectOperationErrorLike
  readonly prototype: ProjectOperationErrorLike
}
