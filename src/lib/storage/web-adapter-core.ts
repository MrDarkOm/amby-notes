import {
  isModuleEnabledInWorkspace,
  readWorkspaceModuleConfig,
} from "@/lib/modules/workspace-modules"
import { StorageOperationError } from "./operation-error"
import i18n from "@/lib/i18n"
import type { StoragePort } from "./port"
import type { DailyNote, NoteTemplate } from "./note-modules-port"
import { NoteRevisionConflictError } from "./types"
import { FILE_PREFIX, TREE_KEY, WEB_VAULT, flattenWebNotes } from "./web-tree"
import {
  removeWebFrontmatterProperty,
  splitWebFrontmatter,
  upsertWebFrontmatterProperty,
  webNoteProperties,
  webRevision,
} from "./web-frontmatter"
import { WebMetadataStorage } from "./web-metadata"
import {
  webHistoryPreview,
  webHistoryStats,
  webHistoryUnavailable,
  webTrashUnavailable,
} from "./web-history"
import { searchWebNotes } from "./web-search"
import { withWebStorage } from "./web-storage-error"
import type {
  IconsFavorites,
  CredentialInfo,
  CustomProperty,
  FileMetadata,
  FsMutationResult,
  UndoRecord,
  HistoryCleanupPreview,
  HistoryCleanupResult,
  HistoryRetention,
  HistoryStats,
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
  PathChange,
  SearchResult,
  SnapshotEntry,
  SnapshotText,
  ArchiveEntry,
  DeleteMode,
  RecoveryIssue,
  StagingRecoveryEntry,
  TrashEntry,
  TrashPreview,
  TreeItem,
  VaultPreflight,
  VaultTagEntry,
  WriteNoteOutcome,
} from "./types"
import type {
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
  DatabaseModuleState,
  DatabaseQueryRequest,
  DatabaseQueryResult,
  DatabaseSummary,
  DatabaseValueBatchRequest,
  DatabaseValueBatchResult,
  UpdateDatabaseRelationValueRequest,
  UpdateDatabaseRelationValueResult,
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
  DatabaseUndoRedoResult,
  DatabaseHistoryStatus,
} from "./database-types"
import { joinStoragePath } from "./storage-path"
import { isAppDataName, isVaultMetaName } from "./metadata-names"
import { isValidItemName } from "./item-name"
import { DatabaseOperationError } from "./database-types"
import { ProjectOperationError } from "./project-types"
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

const metadataStorage = new WebMetadataStorage()

// Keep browser persistence failures at one boundary. Individual ports never
// expose browser quota/security exceptions to workspace callers.
function webGet(key: string): string | null {
  return withWebStorage(() => localStorage.getItem(key))
}

function webSet(key: string, value: string): void {
  withWebStorage(() => localStorage.setItem(key, value))
}

function webRemove(key: string): void {
  withWebStorage(() => localStorage.removeItem(key))
}

function pathDir(path: string): string {
  const idx = path.replace(/\\/g, "/").lastIndexOf("/")
  return idx === -1 ? "" : path.slice(0, idx)
}

function pathBase(path: string): string {
  return path.replace(/\\/g, "/").split("/").pop() ?? path
}

function pathStem(path: string): string {
  return pathBase(path).replace(/\.[^.]+$/u, "")
}

function joinPath(parent: string, child: string): string {
  return `${parent.replace(/\/$/u, "")}/${child}`
}

function isBundleMainPath(path: string): boolean {
  const ext = path.split(".").pop()?.toLowerCase()
  if (ext !== "md" && ext !== "canvas" && ext !== "excalidraw") return false
  const parent = pathDir(path)
  return parent !== WEB_VAULT && pathBase(parent) === pathStem(path)
}

function webGetTree(): TreeItem[] {
  try {
    const stored = webGet(TREE_KEY)
    return stored ? (JSON.parse(stored) as TreeItem[]) : webDefaultTree()
  } catch {
    return webDefaultTree()
  }
}

function webSaveTree(tree: TreeItem[]) {
  webSet(TREE_KEY, JSON.stringify(tree))
}

function webDefaultTree(): TreeItem[] {
  return [
    {
      id: "web-vault/Welcome.md",
      path: "web-vault/Welcome.md",
      name: i18n.t("defaults.welcome"),
      type: "file" as const,
      icon: "brain" as const,
    },
    {
      id: "web-vault/Notes.md",
      path: "web-vault/Notes.md",
      name: i18n.t("defaults.notes"),
      type: "file" as const,
      icon: "file" as const,
    },
  ]
}

function webDefaultContent(path: string): string {
  if (path.endsWith("Welcome.md")) {
    return i18n.t("defaults.welcomeContent")
  }
  return ""
}

function webFindItem(items: TreeItem[], id: string): TreeItem | null {
  for (const item of items) {
    if (item.id === id) return item
    const found = item.children ? webFindItem(item.children, id) : null
    if (found) return found
  }
  return null
}

function webMapTreeIds(items: TreeItem[], mapper: (id: string) => string): TreeItem[] {
  return items.map((item) => ({
    ...item,
    id: mapper(item.id),
    path: mapper(item.path ?? item.id),
    children: item.children ? webMapTreeIds(item.children, mapper) : undefined,
  }))
}

function webUpdateItem(
  items: TreeItem[],
  id: string,
  updater: (item: TreeItem) => TreeItem,
): TreeItem[] {
  return items.map((item) => {
    if (item.id === id) return updater(item)
    return {
      ...item,
      children: item.children ? webUpdateItem(item.children, id, updater) : undefined,
    }
  })
}

function webRemoveItem(items: TreeItem[], id: string): { tree: TreeItem[]; item: TreeItem | null } {
  let removed: TreeItem | null = null
  const tree = items
    .filter((item) => {
      if (item.id === id) {
        removed = item
        return false
      }
      return true
    })
    .map((item) => {
      if (!item.children) return item
      const result = webRemoveItem(item.children, id)
      if (result.item) removed = result.item
      return { ...item, children: result.tree }
    })
  return { tree, item: removed }
}

const WEB_BUNDLE_EXTENSIONS = [
  ["canvas", "canvas"],
  ["excalidraw", "sketch"],
] as const

function webBundleMembers(path: string): TreeItem[] | undefined {
  if (!isBundleMainPath(path)) return undefined
  const dir = pathDir(path)
  const name = pathStem(path)
  return WEB_BUNDLE_EXTENSIONS.flatMap(([extension, type]) => {
    const member = joinPath(dir, `${name}.${extension}`)
    return member === path || webGet(FILE_PREFIX + member) === null
      ? []
      : [{ id: member, path: member, name, type, icon: type }]
  })
}

function webTreeWithBundleMembers(items: TreeItem[]): TreeItem[] {
  return items.map((item) => ({
    ...item,
    bundleMembers: item.type === "folder" ? undefined : webBundleMembers(item.path),
    children: item.children ? webTreeWithBundleMembers(item.children) : undefined,
  }))
}

function webFindBundleFolder(items: TreeItem[], path: string): TreeItem | null {
  if (path === WEB_VAULT) return null
  for (const item of items) {
    if (item.type !== "folder" && pathDir(item.path) === path && isBundleMainPath(item.path)) {
      return item
    }
    const child = item.children ? webFindBundleFolder(item.children, path) : null
    if (child) return child
  }
  return null
}

/** Outside the tree only the vault itself can hold a new item, as on the desktop. */
function requireWebRoot(path: string): void {
  if (path !== WEB_VAULT)
    throw new StorageOperationError("notFound", i18n.t("errors.pathNotFound", { path }))
}

/** Rust refuses unknown names with the same code. */
function requireMetadataName(allowed: boolean): void {
  if (!allowed) throw new StorageOperationError("invalidPath", "appDataNameNotAllowed")
}

function webRequireBundleFileMutation(path: string) {
  if (isBundleMainPath(path)) requireWebSupernotes()
}

function webCollectFileIds(item: TreeItem): string[] {
  const ids = item.type === "folder" || item.type === "database" ? [] : [item.path]
  for (const member of webBundleMembers(item.path) ?? []) ids.push(member.path)
  for (const child of item.children ?? []) ids.push(...webCollectFileIds(child))
  return ids
}

function webMoveFileContent(oldPath: string, newPath: string) {
  if (!oldPath || !newPath || oldPath === newPath) return
  const content = webGet(FILE_PREFIX + oldPath) ?? webDefaultContent(oldPath)
  webSet(FILE_PREFIX + newPath, content)
  webRemove(FILE_PREFIX + oldPath)
}

function webApplyPathChanges(changes: PathChange[]) {
  for (const change of changes) {
    if (change.oldPath) webMoveFileContent(change.oldPath, change.newPath)
  }
}

function webSupernotesEnabled(): boolean {
  const raw = withWebStorage(() => metadataStorage.readVault("workspace.json"))
  const config = readWorkspaceModuleConfig(raw === null ? {} : JSON.parse(raw))
  return isModuleEnabledInWorkspace("amby.supernotes", config)
}

function requireWebSupernotes(): void {
  if (!webSupernotesEnabled()) throw new Error("moduleDisabled")
}

function webEnsureBundle(notePath: string): {
  notePath: string
  changes: PathChange[]
  tree: TreeItem[]
} {
  const tree = webGetTree()
  const item = webFindItem(tree, notePath)
  if (!item || (item.type !== "file" && item.type !== "canvas" && item.type !== "sketch"))
    throw new Error(i18n.t("errors.notANote", { path: notePath }))
  if (isBundleMainPath(notePath)) return { notePath, changes: [], tree }

  const ext = notePath.split(".").pop() || "md"
  const stem = pathStem(notePath)
  const newPath = joinPath(joinPath(pathDir(notePath), stem), `${stem}.${ext}`)
  const changes = [{ oldPath: notePath, newPath }]
  webApplyPathChanges(changes)
  const nextTree = webUpdateItem(tree, notePath, (current) => ({
    ...current,
    id: newPath,
    children: current.children ?? [],
  }))
  webSaveTree(nextTree)
  return { notePath: newPath, changes, tree: nextTree }
}

function webAddChild(items: TreeItem[], parentId: string | null, child: TreeItem): TreeItem[] {
  if (!parentId) return [...items, child]
  return webUpdateItem(items, parentId, (item) => ({
    ...item,
    children: [...(item.children ?? []), child],
  }))
}

// Match the native drawing name and collision rules in bundle/layers.rs.
// A note or bundle with the same stem would own this drawing as a layer.
function webCreateDrawing(kind: "canvas" | "sketch", parentPath: string | null, name: string) {
  const base = name.trim()
  if (!isValidItemName(base)) {
    throw new StorageOperationError("invalidPath", i18n.t("errors.pathNotFound", { path: name }))
  }
  const tree = webGetTree()
  const parent = parentPath ? webFindItem(tree, parentPath) : null
  const dir = parent?.type === "file" ? pathDir(parent.path) : (parentPath ?? WEB_VAULT)
  const container = webFindItem(tree, dir) ?? webFindBundleFolder(tree, dir)
  const siblings = container ? (container.children ?? []) : tree
  const occupied = new Set(
    siblings.map((item) => (isBundleMainPath(item.path) ? pathDir(item.path) : item.path)),
  )
  const extension = kind === "canvas" ? "canvas" : "excalidraw"
  for (let index = 1; ; index++) {
    const stem = index === 1 ? base : `${base}_${index}`
    const prefix = joinStoragePath(dir, stem)
    const path = `${prefix}.${extension}`
    if (
      webGet(FILE_PREFIX + path) !== null ||
      occupied.has(path) ||
      occupied.has(prefix) ||
      occupied.has(`${prefix}.md`)
    )
      continue
    webSet(FILE_PREFIX + path, "{}\n")
    webSaveTree(
      webAddChild(tree, container?.id ?? null, {
        id: `${kind}:${path}`,
        path,
        name: stem,
        type: kind,
        icon: kind,
      }),
    )
    return path
  }
}

/**
 * Browser storage port implementation. Kept behind the public adapter façade
 * so caller imports remain stable while browser-only domains are isolated.
 */
export class WebAdapterCore implements StoragePort {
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

  async rebuildDatabaseProjection(): Promise<DatabaseModuleState> {
    throw new DatabaseOperationError(
      "failed",
      "Database projection rebuild requires the desktop runtime",
    )
  }

  async refreshDatabaseChange(_change: DatabaseChangedPayload): Promise<DatabaseModuleState> {
    return { ...this.databaseModuleState }
  }

  async createDatabase(_request: CreateDatabaseRequest): Promise<CreatedDatabase> {
    throw new DatabaseOperationError("failed", "Database creation requires the desktop runtime")
  }

  // Nor can it tell an agent how to work in a vault it does not have.
  readonly supportsAgentGuide = false

  async getDatabaseAgentGuide(
    _databaseId: string,
    _expectedGeneration: number,
  ): Promise<DatabaseAgentGuide> {
    throw new DatabaseOperationError("failed", "Agent instructions require the desktop runtime")
  }

  // The browser fallback makes no databases at all, so it offers no ready ones.
  readonly supportsDatabaseKinds = false

  async createDatabaseOfKind(_request: CreateDatabaseOfKindRequest): Promise<CreatedDatabase> {
    throw new DatabaseOperationError("failed", "Database creation requires the desktop runtime")
  }

  async createDatabaseProperty(
    _request: CreateDatabasePropertyRequest,
  ): Promise<CreatedDatabaseProperty> {
    throw new DatabaseOperationError(
      "failed",
      "Database property creation requires the desktop runtime",
    )
  }

  async changeDatabasePropertyType(
    _request: ChangeDatabasePropertyTypeRequest,
  ): Promise<ChangedDatabasePropertyType> {
    throw new DatabaseOperationError(
      "failed",
      "Database property type changes require the desktop runtime",
    )
  }

  async deleteDatabaseProperty(
    _request: DeleteDatabasePropertyRequest,
  ): Promise<DeletedDatabaseProperty> {
    throw new DatabaseOperationError(
      "failed",
      "Database property deletion requires the desktop runtime",
    )
  }

  async renameDatabaseProperty(
    _request: RenameDatabasePropertyRequest,
  ): Promise<RenamedDatabaseProperty> {
    throw new DatabaseOperationError(
      "failed",
      "Database property rename requires the desktop runtime",
    )
  }

  async updateDatabasePropertyConfig(
    _request: UpdateDatabasePropertyConfigRequest,
  ): Promise<UpdatedDatabasePropertyConfig> {
    throw new DatabaseOperationError(
      "failed",
      "Editing database property settings requires the desktop runtime",
    )
  }

  async updateDatabasePropertyOptions(
    _request: UpdateDatabasePropertyOptionsRequest,
  ): Promise<UpdatedDatabasePropertyOptions> {
    throw new DatabaseOperationError(
      "failed",
      "Editing database options requires the desktop runtime",
    )
  }

  async getDatabaseNoteContext(_noteId: string): Promise<DatabaseNoteContext | null> {
    return null
  }

  async reorderDatabaseProperties(
    _request: ReorderDatabasePropertiesRequest,
  ): Promise<ReorderedDatabaseProperties> {
    throw new DatabaseOperationError(
      "failed",
      "Database property reordering requires the desktop runtime",
    )
  }

  async renameDatabase(_request: RenameDatabaseRequest): Promise<RenamedDatabase> {
    throw new DatabaseOperationError("failed", "Database rename requires the desktop runtime")
  }

  async applyDatabaseValueBatch(
    _request: DatabaseValueBatchRequest,
  ): Promise<DatabaseValueBatchResult> {
    throw new DatabaseOperationError(
      "failed",
      "Database value editing requires the desktop runtime",
    )
  }

  async updateDatabaseRelationValue(
    _request: UpdateDatabaseRelationValueRequest,
  ): Promise<UpdateDatabaseRelationValueResult> {
    throw new DatabaseOperationError(
      "failed",
      "Database relation editing requires the desktop runtime",
    )
  }

  async createDatabaseRow(_request: CreateDatabaseRowRequest): Promise<CreatedDatabaseRow> {
    throw new DatabaseOperationError("failed", "Database row creation requires the desktop runtime")
  }

  async duplicateDatabaseRow(_request: DuplicateDatabaseRowRequest): Promise<CreatedDatabaseRow> {
    throw new DatabaseOperationError(
      "failed",
      "Database row duplication requires the desktop runtime",
    )
  }

  async importDatabaseAsset(_request: ImportDatabaseAssetRequest): Promise<ImportedDatabaseAsset> {
    throw new DatabaseOperationError("failed", "Database asset import requires the desktop runtime")
  }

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

  async configureDatabaseRollup(
    _request: ConfigureDatabaseRollupRequest,
  ): Promise<ConfiguredDatabaseRollup> {
    throw new DatabaseOperationError("failed", "Rollup configuration requires the desktop runtime")
  }

  async syncDatabaseYaml(_request: DatabaseYamlSyncRequest): Promise<DatabaseYamlSyncResult> {
    throw new DatabaseOperationError("failed", "Database YAML sync requires the desktop runtime")
  }

  async resolveDatabaseYamlConflict(
    _request: DatabaseYamlResolveRequest,
  ): Promise<DatabaseYamlSyncResult> {
    throw new DatabaseOperationError(
      "failed",
      "Database YAML conflict resolution requires the desktop runtime",
    )
  }

  // Workshops are files plus databases on disk; the browser fallback has neither.
  async listProjects(): Promise<ProjectCatalog> {
    return { vaultGeneration: 0, indexEpoch: "web", workshops: [], diagnostics: [] }
  }

  async refreshProjects(_expectedGeneration: number): Promise<ProjectCatalog> {
    return this.listProjects()
  }

  async initWorkshop(_request: InitWorkshopRequest): Promise<CreatedWorkshop> {
    throw new ProjectOperationError("failed", "Workshop creation requires the desktop runtime")
  }

  async resolveWorkshopFolder(_pickedPath: string): Promise<string> {
    throw new ProjectOperationError("failed", "Workshop folders require the desktop runtime")
  }

  async completeWorkshop(_request: CompleteWorkshopRequest): Promise<CompletedWorkshop> {
    throw new ProjectOperationError("failed", "Workshop completion requires the desktop runtime")
  }

  async createStory(_request: CreateStoryRequest): Promise<CreatedStory> {
    throw new ProjectOperationError("failed", "Story creation requires the desktop runtime")
  }

  async createWorkshopSection(
    _request: CreateWorkshopSectionRequest,
  ): Promise<CreatedWorkshopSectionResult> {
    throw new ProjectOperationError(
      "failed",
      "Workshop section creation requires the desktop runtime",
    )
  }

  async updateWorkshop(_request: UpdateWorkshopRequest): Promise<UpdatedWorkshop> {
    throw new ProjectOperationError("failed", "Workshop update requires the desktop runtime")
  }

  async removeWorkshopSection(
    _request: RemoveWorkshopSectionRequest,
  ): Promise<RemovedWorkshopSection> {
    throw new ProjectOperationError(
      "failed",
      "Workshop section removal requires the desktop runtime",
    )
  }

  async reorderWorkshopSections(
    _request: ReorderWorkshopSectionsRequest,
  ): Promise<ReorderedWorkshopSections> {
    throw new ProjectOperationError(
      "failed",
      "Workshop section reordering requires the desktop runtime",
    )
  }

  async updateTextLevels(_request: UpdateTextLevelsRequest): Promise<UpdatedTextLevels> {
    throw new ProjectOperationError("failed", "Updating text levels requires the desktop runtime")
  }

  async addTextStatus(_request: AddTextStatusRequest): Promise<AddedTextStatus> {
    throw new ProjectOperationError("failed", "Adding text status requires the desktop runtime")
  }

  async previewStoryRestore(
    _expectedGeneration: number,
    _folderPath: string,
  ): Promise<StoryRestorePreview> {
    throw new ProjectOperationError("failed", "Restoring a story requires the desktop runtime")
  }

  async restoreStoryFile(_request: RestoreStoryFileRequest): Promise<RestoredStoryFile> {
    throw new ProjectOperationError("failed", "Restoring a story requires the desktop runtime")
  }

  async addStoryLinks(_request: AddStoryLinksRequest): Promise<AddedStoryLinks> {
    throw new ProjectOperationError("failed", "Linking a section requires the desktop runtime")
  }

  async getDossierTemplate(_databaseId: string): Promise<DossierTemplate> {
    throw new ProjectOperationError("failed", "Dossier templates require the desktop runtime")
  }

  async updateDossierTemplate(
    _request: UpdateDossierTemplateRequest,
  ): Promise<UpdatedDossierTemplate> {
    throw new ProjectOperationError("failed", "Dossier templates require the desktop runtime")
  }

  async ensurePlotLinks(_request: EnsurePlotLinksRequest): Promise<EnsuredPlotLinks> {
    throw new ProjectOperationError(
      "failed",
      "Linking anchors and arcs requires the desktop runtime",
    )
  }

  async createWorkshopEntity(
    _request: CreateWorkshopEntityRequest,
  ): Promise<CreatedWorkshopEntity> {
    throw new ProjectOperationError("failed", "Creating a world page requires the desktop runtime")
  }

  async createTextPage(_request: CreateTextPageRequest): Promise<CreatedTextPage> {
    throw new ProjectOperationError("failed", "Creating a page requires the desktop runtime")
  }

  async listNoteReferences(_noteId: string): Promise<NoteReference[]> {
    return []
  }

  async listTextStats(_databaseId: string): Promise<TextPageStat[]> {
    return []
  }

  async workshopImport(_request: WorkshopImportRequest): Promise<WorkshopImportResult> {
    throw new ProjectOperationError("failed", "Workshop imports require the desktop runtime", {
      kind: "failed",
      code: "workshopImportDesktop",
      message: "Desktop runtime required",
    })
  }

  async listNotebooks(databaseId: string): Promise<NotebookCatalog> {
    return {
      databaseId,
      containerPath: "",
      rootItemCount: 0,
      notebooks: [],
      truncated: false,
    }
  }

  async moveTextPage(_request: MoveTextPageRequest): Promise<MovedTextPage> {
    throw new ProjectOperationError("failed", "Moving a page requires the desktop runtime")
  }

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

  async getDatabaseView(_request: DatabaseViewRequest): Promise<DatabaseViewDocument> {
    throw new DatabaseOperationError(
      "failed",
      "Database view access requires the desktop runtime",
      "unsupported",
    )
  }

  async createDatabaseView(_request: CreateDatabaseViewRequest): Promise<DatabaseViewDocument> {
    throw new DatabaseOperationError(
      "failed",
      "Database view creation requires the desktop runtime",
      "unsupported",
    )
  }

  async renameDatabaseView(
    _request: RenameDatabaseViewRequest,
  ): Promise<DatabaseViewMutationResult> {
    throw new DatabaseOperationError(
      "failed",
      "Database view rename requires the desktop runtime",
      "unsupported",
    )
  }

  async updateDatabaseViewConfig(
    _request: UpdateDatabaseViewConfigRequest,
  ): Promise<DatabaseViewMutationResult> {
    throw new DatabaseOperationError(
      "failed",
      "Database view editing requires the desktop runtime",
      "unsupported",
    )
  }

  async duplicateDatabaseView(_request: DatabaseViewRequest): Promise<DatabaseViewDocument> {
    throw new DatabaseOperationError(
      "failed",
      "Database view duplication requires the desktop runtime",
      "unsupported",
    )
  }

  async deleteDatabaseView(
    _request: DeleteDatabaseViewRequest,
  ): Promise<DatabaseViewMutationResult> {
    throw new DatabaseOperationError(
      "failed",
      "Database view deletion requires the desktop runtime",
      "unsupported",
    )
  }

  async reorderDatabaseViews(
    _request: ReorderDatabaseViewsRequest,
  ): Promise<DatabaseViewMutationResult> {
    throw new DatabaseOperationError(
      "failed",
      "Database view reordering requires the desktop runtime",
      "unsupported",
    )
  }

  async setDefaultDatabaseView(_request: DatabaseViewRequest): Promise<DatabaseViewMutationResult> {
    throw new DatabaseOperationError(
      "failed",
      "Database default view requires the desktop runtime",
      "unsupported",
    )
  }

  async aggregateDatabase(_request: DatabaseAggregateRequest): Promise<DatabaseAggregateResult> {
    throw new DatabaseOperationError(
      "failed",
      "Database aggregation requires the desktop runtime",
      "unsupported",
    )
  }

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

  async openVault(): Promise<string | null> {
    return WEB_VAULT
  }

  async startVaultWatcher(_vaultPath: string): Promise<void> {}

  async stopVaultWatcher(): Promise<void> {}

  async loadVaultData(_vaultPath: string): Promise<LoadVaultResult> {
    const tree = webGetTree()
    const notes = flattenWebNotes(tree).map((item) => ({
      id: item.id,
      path: item.path ?? item.id,
      title: item.name,
      wordCount: (webGet(FILE_PREFIX + item.id) ?? "").split(/\s+/).filter(Boolean).length,
    }))
    return {
      generation: 0,
      vaultPath: WEB_VAULT,
      tree: webTreeWithBundleMembers(tree),
      notes,
      sync: { inserted: 0, updated: 0, deleted: 0, warnings: [], pathToId: {} },
    }
  }

  async loadActiveVaultData(): Promise<LoadVaultResult> {
    return this.loadVaultData(WEB_VAULT)
  }

  async reindexActiveVaultData(): Promise<LoadVaultResult> {
    return this.loadVaultData(WEB_VAULT)
  }

  // The browser fallback has no watcher and no index to update by path: the caller reloads.
  async refreshVaultPaths(_paths: string[]): Promise<PathsRefresh | null> {
    return null
  }

  async preflightVault(_vaultPath: string): Promise<VaultPreflight> {
    return {
      notes: 0,
      attachments: 0,
      malformedFrontmatter: [],
      userManagedIds: [],
      duplicateIds: [],
      plannedIdWrites: [],
      unfinishedMigrations: [],
      unreadableNotes: [],
    }
  }

  async applyIdMigration(_vaultPath: string): Promise<void> {}

  async inspectIdMigrations(_vaultPath: string): Promise<IdMigrationRecovery[]> {
    return []
  }

  async recoverIdMigration(
    _vaultPath: string,
    _journalPath: string,
    _action: IdMigrationRecoveryAction,
  ): Promise<IdMigrationRecovery> {
    throw new Error(i18n.t("errors.localHistoryDesktopOnly"))
  }

  async listFiles(_vaultPath: string): Promise<TreeItem[]> {
    return webGetTree()
  }

  async searchNotes(query: string): Promise<SearchResult[]> {
    return searchWebNotes(query, webGetTree(), (noteId) => this.readNote(WEB_VAULT, noteId))
  }

  async readFile(path: string): Promise<string> {
    const stored = webGet(FILE_PREFIX + path)
    if (stored !== null) return stored
    if (webFindItem(webGetTree(), path)) return webDefaultContent(path)
    throw new StorageOperationError("notFound", i18n.t("errors.pathNotFound", { path }))
  }

  async readNote(_vaultPath: string, noteId: string): Promise<NoteReadOutcome> {
    const source = await this.readFile(noteId)
    const body = splitWebFrontmatter(source)?.body ?? source
    return { content: body, revision: webRevision(body), source }
  }

  // The browser adapter is a development fallback with no external writers, so
  // it keeps no file revisions and never reports a conflict.
  async writeFile(path: string, content: string, _expectedRevision?: string): Promise<string> {
    webSet(FILE_PREFIX + path, content)
    return ""
  }

  async getFileRevision(_path: string): Promise<string> {
    return ""
  }

  async writeNote(
    _vaultPath: string,
    noteId: string,
    content: string,
    _expectedGeneration: number | null,
    expectedRevision: string,
    _originWindow: string,
  ): Promise<WriteNoteOutcome> {
    const current = await this.readFile(noteId)
    const frontmatter = splitWebFrontmatter(current)
    const currentBody = frontmatter?.body ?? current
    const actualRevision = webRevision(currentBody)
    if (actualRevision !== expectedRevision) throw new NoteRevisionConflictError(actualRevision)
    await this.writeFile(noteId, `${frontmatter?.envelope ?? ""}${content}`)
    return {
      path: noteId,
      revision: webRevision(content),
      indexState: "healthy",
      warnings: [],
    }
  }

  async restoreDeletedNote(
    _vaultPath: string,
    _noteId: string,
    path: string,
    content: string,
    sourceTemplate: string,
    _expectedGeneration: number | null,
    _originWindow: string,
  ): Promise<WriteNoteOutcome> {
    if (webGet(FILE_PREFIX + path) !== null) {
      throw new Error("The deleted note path reappeared; refusing to overwrite it")
    }
    const template = splitWebFrontmatter(sourceTemplate)
    const source = `${template?.envelope ?? ""}${content}`
    webSet(FILE_PREFIX + path, source)
    return {
      path,
      revision: webRevision(content),
      indexState: "healthy",
      warnings: [],
    }
  }

  async saveConflictCopy(path: string, content: string): Promise<string> {
    const extensionStart = path.lastIndexOf(".")
    const stem = extensionStart > path.lastIndexOf("/") ? path.slice(0, extensionStart) : path
    const extension = extensionStart > path.lastIndexOf("/") ? path.slice(extensionStart) : ""
    let copyPath = `${stem}.${crypto.randomUUID()}-conflict${extension}`
    while (webGet(FILE_PREFIX + copyPath) !== null) {
      copyPath = `${stem}.${crypto.randomUUID()}-conflict${extension}`
    }
    webSet(FILE_PREFIX + copyPath, content)
    return copyPath
  }

  async createNote(
    _vaultPath: string,
    parentPath: string,
    rawName: string,
  ): Promise<FsMutationResult> {
    const name = rawName.trim()
    if (!isValidItemName(name)) {
      throw new StorageOperationError("invalidPath", i18n.t("errors.pathNotFound", { path: name }))
    }
    let tree = webGetTree()
    let targetParentId: string | null
    let targetDir: string
    const parent = webFindItem(tree, parentPath)
    const bundleFolder = parent ? null : webFindBundleFolder(tree, parentPath)
    const pathChanges: PathChange[] = []

    if (parent?.type === "file") {
      requireWebSupernotes()
      const ensured = webEnsureBundle(parentPath)
      tree = ensured.tree
      pathChanges.push(...ensured.changes)
      targetParentId = ensured.notePath
      targetDir = pathDir(ensured.notePath)
    } else if (parent?.type === "folder") {
      targetParentId = parentPath
      targetDir = parentPath
    } else {
      if (!bundleFolder) requireWebRoot(parentPath)
      targetParentId = bundleFolder?.id ?? null
      targetDir = parentPath
    }

    const primaryPath = joinPath(targetDir, `${name}.md`)
    if (webFindItem(tree, primaryPath))
      throw new StorageOperationError(
        "alreadyExists",
        i18n.t("errors.noteExists", { path: primaryPath }),
      )

    const child: TreeItem = {
      id: primaryPath,
      path: primaryPath,
      name,
      type: "file",
      icon: "file",
    }
    const nextTree = webAddChild(tree, targetParentId, child)
    webSet(FILE_PREFIX + primaryPath, "")
    webSaveTree(nextTree)

    return {
      primaryId: primaryPath,
      primaryPath,
      pathChanges: [...pathChanges, { oldPath: "", newPath: primaryPath }],
      deletedPaths: [],
    }
  }

  // The note modules render templates and read their settings in Rust; the browser adapter
  // has neither, so it says so instead of creating a different note.
  async listNoteTemplates(): Promise<NoteTemplate[]> {
    throw new StorageOperationError("operationFailed", "Templates require the desktop runtime")
  }

  async createNoteFromTemplate(): Promise<FsMutationResult> {
    throw new StorageOperationError("operationFailed", "Templates require the desktop runtime")
  }

  async createNoteTemplate(): Promise<FsMutationResult> {
    throw new StorageOperationError("operationFailed", "Templates require the desktop runtime")
  }

  async openDailyNote(): Promise<DailyNote> {
    throw new StorageOperationError("operationFailed", "Daily notes require the desktop runtime")
  }

  async createFolder(vaultPath: string, rawName: string): Promise<string> {
    const name = rawName.trim()
    const path = joinPath(vaultPath, name)
    const tree = webGetTree()
    if (!isValidItemName(name)) {
      throw new StorageOperationError("invalidPath", i18n.t("errors.pathNotFound", { path }))
    }
    if (webFindItem(tree, path)) {
      throw new StorageOperationError("alreadyExists", i18n.t("errors.noteExists", { path }))
    }
    const parent = webFindItem(tree, vaultPath) ?? webFindBundleFolder(tree, vaultPath)
    if (!parent) requireWebRoot(vaultPath)
    const folder: TreeItem = {
      id: path,
      path,
      name,
      type: "folder",
      icon: "folder",
      children: [],
    }
    webSaveTree(webAddChild(tree, parent?.id ?? null, folder))
    return path
  }

  async createCanvasFile(
    _vaultPath: string,
    parentPath: string | null,
    name: string,
  ): Promise<string> {
    return webCreateDrawing("canvas", parentPath, name)
  }

  async attachCanvasToNote(_vaultPath: string, canvasPath: string): Promise<FsMutationResult> {
    requireWebSupernotes()
    const dir = pathDir(canvasPath)
    const stem = pathStem(canvasPath)
    const content = webGet(FILE_PREFIX + canvasPath) ?? "{}\n"

    let name = stem
    let i = 2
    while (webFindItem(webGetTree(), joinPath(dir, `${name}.md`))) {
      name = `${stem}-${i}`
      i += 1
    }
    const createRes = await this.createNote(dir, dir, name)
    const created = createRes.primaryPath ?? joinPath(dir, `${name}.md`)
    const ensured = webEnsureBundle(created)
    const bundleDir = pathDir(ensured.notePath)
    const layerPath = joinPath(bundleDir, `${pathStem(ensured.notePath)}.canvas`)
    webSet(FILE_PREFIX + layerPath, content)
    webRemove(FILE_PREFIX + canvasPath)
    const removed = webRemoveItem(webGetTree(), `canvas:${canvasPath}`)
    webSaveTree(removed.tree)

    return {
      primaryId: ensured.notePath,
      primaryPath: ensured.notePath,
      pathChanges: [...createRes.pathChanges, ...ensured.changes],
      deletedPaths: [],
      deletedIds: [],
    }
  }

  async createSketchFile(
    _vaultPath: string,
    parentPath: string | null,
    name: string,
  ): Promise<string> {
    return webCreateDrawing("sketch", parentPath, name)
  }

  async attachSketchToNote(_vaultPath: string, sketchPath: string): Promise<FsMutationResult> {
    requireWebSupernotes()
    const dir = pathDir(sketchPath)
    const stem = pathStem(sketchPath)
    const content = webGet(FILE_PREFIX + sketchPath) ?? "{}\n"

    let name = stem
    let i = 2
    while (webFindItem(webGetTree(), joinPath(dir, `${name}.md`))) {
      name = `${stem}-${i}`
      i += 1
    }
    const createRes = await this.createNote(dir, dir, name)
    const created = createRes.primaryPath ?? joinPath(dir, `${name}.md`)
    const ensured = webEnsureBundle(created)
    const bundleDir = pathDir(ensured.notePath)
    const layerPath = joinPath(bundleDir, `${pathStem(ensured.notePath)}.excalidraw`)
    webSet(FILE_PREFIX + layerPath, content)
    webRemove(FILE_PREFIX + sketchPath)
    const removed = webRemoveItem(webGetTree(), `sketch:${sketchPath}`)
    webSaveTree(removed.tree)

    return {
      primaryId: ensured.notePath,
      primaryPath: ensured.notePath,
      pathChanges: [...createRes.pathChanges, ...ensured.changes],
      deletedPaths: [],
      deletedIds: [],
    }
  }

  async renameItem(
    _vaultPath: string,
    path: string,
    rawNewName: string,
  ): Promise<FsMutationResult> {
    const newName = rawNewName.trim()
    if (!isValidItemName(newName)) {
      throw new StorageOperationError("invalidPath", i18n.t("errors.pathNotFound", { path }))
    }
    webRequireBundleFileMutation(path)
    const tree = webGetTree()
    const folder = webFindBundleFolder(tree, path)
    const item = webFindItem(tree, path) ?? folder
    if (!item) throw new StorageOperationError("notFound", i18n.t("errors.pathNotFound", { path }))

    const sourcePath = item.path
    const ext = sourcePath.split(".").pop() || "md"
    const oldIds = webCollectFileIds(item)
    const oldPrefix = isBundleMainPath(sourcePath) ? pathDir(sourcePath) : sourcePath
    const newPrefix = isBundleMainPath(sourcePath)
      ? joinPath(pathDir(pathDir(sourcePath)), newName)
      : joinPath(
          pathDir(sourcePath),
          item.type === "file" || item.type === "canvas" || item.type === "sketch"
            ? `${newName}.${ext}`
            : newName,
        )
    const primaryPath = isBundleMainPath(sourcePath)
      ? joinPath(newPrefix, `${newName}.${ext}`)
      : newPrefix
    if (
      primaryPath !== sourcePath &&
      (webFindItem(tree, primaryPath) ||
        webFindItem(tree, newPrefix) ||
        webFindBundleFolder(tree, newPrefix))
    ) {
      throw new StorageOperationError(
        "alreadyExists",
        i18n.t("errors.noteExists", { path: primaryPath }),
      )
    }

    const pathChanges = oldIds.map((oldPath) => ({
      oldPath,
      newPath:
        oldPath === sourcePath
          ? primaryPath
          : isBundleMainPath(oldPath) && pathDir(oldPath) === oldPrefix
            ? joinPath(newPrefix, `${newName}.${oldPath.split(".").pop()}`)
            : oldPath.replace(oldPrefix, newPrefix),
    }))
    webApplyPathChanges(pathChanges)
    if (folder) pathChanges.push({ oldPath: path, newPath: newPrefix })

    const nextTree = webUpdateItem(tree, item.id, (current) => {
      const updated = webMapTreeIds([current], (id) => {
        if (id === sourcePath) return primaryPath
        return id.replace(oldPrefix, newPrefix)
      })[0]
      return { ...updated, name: newName }
    })
    webSaveTree(nextTree)
    withWebStorage(() =>
      metadataStorage.remapIconsFavorites(WEB_VAULT, oldPrefix, newPrefix, pathChanges),
    )

    return {
      primaryId: folder ? `folder:${newPrefix}` : primaryPath,
      primaryPath: folder ? newPrefix : primaryPath,
      pathChanges,
      deletedPaths: [],
      deletedIds: [],
    }
  }

  async moveItem(
    vaultPath: string,
    sourcePath: string,
    targetPath: string,
  ): Promise<FsMutationResult> {
    webRequireBundleFileMutation(sourcePath)
    let tree = webGetTree()
    const sourceFolder = webFindBundleFolder(tree, sourcePath)
    const source = webFindItem(tree, sourcePath) ?? sourceFolder
    const targetFolder = webFindBundleFolder(tree, targetPath)
    const target = targetPath === vaultPath ? null : webFindItem(tree, targetPath)
    if (!source || (targetPath !== vaultPath && !target && !targetFolder))
      throw new StorageOperationError("notFound", i18n.t("errors.moveTargetNotFound"))
    // Taking the folder out of the tree first would lose it together with its target.
    if (`${targetPath}/`.startsWith(`${sourcePath}/`))
      throw new StorageOperationError("invalidPath", i18n.t("errors.moveTargetNotFound"))

    const pathChanges: PathChange[] = []
    let targetParentId: string | null = null
    let targetDir = vaultPath
    if (target) {
      targetParentId = targetPath
      targetDir = target.type === "file" ? pathDir(targetPath) : targetPath
    }
    if (targetFolder) {
      targetParentId = targetFolder.id
      targetDir = targetPath
    }
    if (target?.type === "file") {
      requireWebSupernotes()
      const ensured = webEnsureBundle(targetPath)
      tree = ensured.tree
      pathChanges.push(...ensured.changes)
      targetParentId = ensured.notePath
      targetDir = pathDir(ensured.notePath)
    }

    const removed = webRemoveItem(tree, source.id)
    if (!removed.item) throw new Error(i18n.t("errors.sourceNotFound", { path: sourcePath }))
    const sourceRoot = isBundleMainPath(source.path) ? pathDir(source.path) : source.path
    const sourceRootName = pathBase(sourceRoot)
    const newRoot = joinPath(targetDir, sourceRootName)
    const primaryPath = isBundleMainPath(source.path)
      ? joinPath(newRoot, pathBase(source.path))
      : joinPath(targetDir, pathBase(source.path))
    if (
      webFindItem(tree, primaryPath) ||
      webFindItem(tree, newRoot) ||
      webFindBundleFolder(tree, newRoot)
    ) {
      throw new StorageOperationError(
        "alreadyExists",
        i18n.t("errors.noteExists", { path: primaryPath }),
      )
    }
    const sourceIds = webCollectFileIds(removed.item)
    const sourceChanges = sourceIds.map((oldPath) => ({
      oldPath,
      newPath: oldPath === source.path ? primaryPath : oldPath.replace(sourceRoot, newRoot),
    }))
    webApplyPathChanges(sourceChanges)

    const moved = {
      ...webMapTreeIds([removed.item], (id) => {
        if (id === source.path) return primaryPath
        return id.replace(sourceRoot, newRoot)
      })[0],
    }
    const nextTree = webAddChild(removed.tree, targetParentId, moved)
    webSaveTree(nextTree)
    withWebStorage(() =>
      metadataStorage.remapIconsFavorites(WEB_VAULT, sourceRoot, newRoot, [
        ...pathChanges,
        ...sourceChanges,
      ]),
    )

    return {
      primaryId: sourceFolder ? `folder:${newRoot}` : primaryPath,
      primaryPath: sourceFolder ? newRoot : primaryPath,
      pathChanges: [
        ...pathChanges,
        ...sourceChanges,
        ...(sourceFolder ? [{ oldPath: sourcePath, newPath: newRoot }] : []),
      ],
      deletedPaths: [],
      deletedIds: [],
    }
  }

  async deleteItem(_vaultPath: string, path: string): Promise<FsMutationResult> {
    const tree = webGetTree()
    if (isBundleMainPath(path) && !webSupernotesEnabled()) {
      const dir = pathDir(path)
      const main = webFindBundleFolder(tree, dir)
      if (!main || (main.path !== path && webGet(FILE_PREFIX + path) === null)) {
        throw new StorageOperationError("notFound", i18n.t("errors.pathNotFound", { path }))
      }
      if (main.path === path) {
        const next = webBundleMembers(path)?.[0] ?? {
          id: dir,
          path: dir,
          name: pathBase(dir),
          type: "folder" as const,
          icon: "folder",
        }
        webSaveTree(webUpdateItem(tree, main.id, () => ({ ...next, children: main.children })))
      }
      webRemove(FILE_PREFIX + path)
      return {
        primaryId: null,
        primaryPath: null,
        pathChanges: [],
        deletedPaths: [path],
        deletedIds: main.path === path ? [main.id] : [path],
      }
    }
    const folder = webFindBundleFolder(tree, path)
    const removed = webRemoveItem(tree, folder?.id ?? path)
    if (!removed.item)
      throw new StorageOperationError("notFound", i18n.t("errors.pathNotFound", { path }))
    const deletedPaths = removed.item ? webCollectFileIds(removed.item) : [path]
    for (const deletedPath of deletedPaths) webRemove(FILE_PREFIX + deletedPath)
    webSaveTree(removed.tree)
    return {
      primaryId: null,
      primaryPath: null,
      pathChanges: [],
      deletedPaths: folder ? [...deletedPaths, path] : deletedPaths,
      deletedIds: folder ? [...deletedPaths, `folder:${path}`] : deletedPaths,
    }
  }

  /** The browser has no restorable archive; deleting here would be permanent, so it refuses. */
  async archiveItem(_vaultPath: string, _path: string): Promise<FsMutationResult> {
    throw new StorageOperationError("operationFailed", i18n.t("errors.archiveDesktopOnly"))
  }

  // The browser adapter keeps no history versions: nothing it does is offered for undo.
  async undoMutation(_record: UndoRecord): Promise<FsMutationResult> {
    throw new StorageOperationError("undoUnavailable", "Undo is desktop only")
  }

  async beginMerge(_targetPath: string): Promise<string | null> {
    return null
  }

  async finishMerge(
    vaultPath: string,
    sourcePath: string,
    _targetPath: string,
    _snapshotId: string,
  ): Promise<FsMutationResult> {
    return this.deleteItem(vaultPath, sourcePath)
  }

  async noteLayers(notePath: string): Promise<NoteLayers> {
    const stem = pathStem(notePath)
    const dir = pathDir(notePath)
    const isBundle = pathBase(dir) === stem
    const ext = notePath.split(".").pop()?.toLowerCase()
    return {
      note: isBundle ? webGet(FILE_PREFIX + joinPath(dir, `${stem}.md`)) !== null : ext === "md",
      canvas: isBundle
        ? webGet(FILE_PREFIX + joinPath(dir, `${stem}.canvas`)) !== null
        : ext === "canvas",
      sketch: isBundle
        ? webGet(FILE_PREFIX + joinPath(dir, `${stem}.excalidraw`)) !== null
        : ext === "excalidraw",
      database:
        isBundle &&
        (webGet(FILE_PREFIX + joinPath(dir, `${stem}.json`)) !== null ||
          webGet(FILE_PREFIX + joinPath(dir, "ambd.json")) !== null ||
          webGet(FILE_PREFIX + joinPath(dir, "Metadata.md")) !== null),
    }
  }

  async createLayer(notePath: string, kind: LayerKind): Promise<LayerResult> {
    requireWebSupernotes()
    if (kind === "database") {
      throw new Error("Database layer creation is unavailable until DB-10")
    }
    const ensured = webEnsureBundle(notePath)
    const stem = pathStem(ensured.notePath)
    const dir = pathDir(ensured.notePath)
    const extension = kind === "sketch" ? "excalidraw" : kind === "canvas" ? "canvas" : "md"
    const layerPath = joinPath(dir, `${stem}.${extension}`)
    if (webGet(FILE_PREFIX + layerPath) === null) {
      webSet(FILE_PREFIX + layerPath, extension === "md" ? "" : "{}\n")
    }
    return { notePath: ensured.notePath, layerPath, kind, pathChanges: ensured.changes }
  }

  async unlinkLayer(
    _vaultPath: string,
    notePath: string,
    kind: LayerKind,
  ): Promise<FsMutationResult> {
    requireWebSupernotes()
    if (kind === "database") {
      throw new Error("Legacy database layers are read-only until DB-10")
    }
    const dir = pathDir(notePath)
    const parentDir = pathDir(dir)
    const stem = pathStem(notePath)
    const ext = kind === "sketch" ? "excalidraw" : kind === "canvas" ? "canvas" : "md"
    const oldPath = joinPath(dir, `${stem}.${ext}`)
    const newStem = `${stem}_ul`
    let newPath = joinPath(parentDir, `${newStem}.${ext}`)
    let i = 2
    while (webGet(FILE_PREFIX + newPath) !== null) {
      newPath = joinPath(parentDir, `${newStem}_${i}.${ext}`)
      i += 1
    }
    const content = webGet(FILE_PREFIX + oldPath)
    if (content === null) throw new Error(i18n.t("errors.layerNotFound", { path: oldPath }))
    webSet(FILE_PREFIX + newPath, content)
    webRemove(FILE_PREFIX + oldPath)
    return {
      primaryId: null,
      primaryPath: notePath,
      pathChanges: [],
      deletedPaths: [],
      deletedIds: [],
    }
  }

  async deleteLayer(
    _vaultPath: string,
    notePath: string,
    kind: LayerKind,
  ): Promise<FsMutationResult> {
    requireWebSupernotes()
    if (kind === "database") {
      throw new Error("Legacy database layers are read-only until DB-10")
    }
    const dir = pathDir(notePath)
    const stem = pathStem(notePath)
    const extension = kind === "sketch" ? "excalidraw" : kind === "canvas" ? "canvas" : "md"
    const layerPath = joinPath(dir, `${stem}.${extension}`)
    webRemove(FILE_PREFIX + layerPath)
    return {
      primaryId: null,
      primaryPath: notePath,
      pathChanges: [],
      deletedPaths: [],
      deletedIds: [],
    }
  }

  async getNoteMetadata(_vaultPath: string, noteId: string): Promise<FileMetadata> {
    const content = webGet(FILE_PREFIX + noteId) ?? ""
    return { word_count: content.split(/\s+/).filter(Boolean).length }
  }

  async getFileMetadata(path: string): Promise<FileMetadata> {
    const content = webGet(FILE_PREFIX + path) ?? ""
    return { word_count: content.split(/\s+/).filter(Boolean).length }
  }

  async setNotePagesFlag(_vaultPath: string, noteId: string, flag: boolean | null): Promise<void> {
    const source = webGet(FILE_PREFIX + noteId)
    if (source === null) throw new Error(`Note not found: ${noteId}`)
    const updated =
      flag === null
        ? removeWebFrontmatterProperty(source, "amby-pages")
        : upsertWebFrontmatterProperty(source, noteId, "amby-pages", String(flag), "checkbox")
    if (updated !== source) webSet(FILE_PREFIX + noteId, updated)
  }

  async getNoteProperties(_vaultPath: string, noteId: string): Promise<NoteProperties> {
    const result = webNoteProperties(webGet(FILE_PREFIX + noteId) ?? "")
    try {
      result.customProperties = JSON.parse(
        webGet(`amby:custom-properties:${noteId}`) ?? "[]",
      ) as CustomProperty[]
    } catch {
      result.customProperties = []
    }
    return result
  }

  async upsertCustomProperty(
    _vaultPath: string,
    noteId: string,
    property: CustomProperty,
  ): Promise<CustomProperty> {
    const current = (await this.getNoteProperties("", noteId)).customProperties
    const index = current.findIndex(
      (item) =>
        item.id === property.id ||
        (property.name && item.name.toLowerCase() === property.name.toLowerCase()),
    )
    const oldName =
      index >= 0 && current[index].name.toLowerCase() !== property.name.toLowerCase()
        ? current[index].name
        : null
    const saved = {
      ...property,
      id: property.id || (index >= 0 ? current[index].id : crypto.randomUUID()),
    }
    if (index >= 0) current[index] = saved
    else current.push(saved)
    webSet(`amby:custom-properties:${noteId}`, JSON.stringify(current))

    try {
      let source = webGet(FILE_PREFIX + noteId)
      if (source !== null) {
        if (oldName) {
          source = removeWebFrontmatterProperty(source, oldName)
        }
        const updated = upsertWebFrontmatterProperty(
          source,
          noteId,
          property.name,
          property.value,
          property.propertyType,
        )
        webSet(FILE_PREFIX + noteId, updated)
      }
    } catch {
      // Best-effort in web mock
    }

    return saved
  }

  async deleteCustomProperty(
    _vaultPath: string,
    noteId: string,
    propertyId: string,
  ): Promise<void> {
    const properties = (await this.getNoteProperties("", noteId)).customProperties
    const targetProp = properties.find(
      (p) => p.id === propertyId || p.name.toLowerCase() === propertyId.toLowerCase(),
    )
    const propertyName = targetProp?.name ?? propertyId
    const current = properties.filter(
      (property) =>
        property.id !== propertyId && property.name.toLowerCase() !== propertyId.toLowerCase(),
    )
    webSet(`amby:custom-properties:${noteId}`, JSON.stringify(current))

    try {
      const source = webGet(FILE_PREFIX + noteId)
      if (source !== null) {
        const updated = removeWebFrontmatterProperty(source, propertyName)
        webSet(FILE_PREFIX + noteId, updated)
      }
    } catch {
      // Best-effort in web mock
    }
  }

  async reorderCustomProperties(
    _vaultPath: string,
    noteId: string,
    propertyIds: string[],
  ): Promise<void> {
    const current = (await this.getNoteProperties("", noteId)).customProperties
    if (current.length !== propertyIds.length) {
      throw new Error("Property order must include every property exactly once")
    }
    const byId = new Map(current.map((property) => [property.id, property]))
    const reordered = propertyIds.map((id) => byId.get(id)).filter(Boolean) as CustomProperty[]
    if (reordered.length !== current.length || new Set(propertyIds).size !== propertyIds.length) {
      throw new Error("Property order contains an unknown or duplicate ID")
    }
    webSet(`amby:custom-properties:${noteId}`, JSON.stringify(reordered))
  }

  async backupCustomProperties(_vaultPath: string, noteId: string): Promise<string> {
    const properties = (await this.getNoteProperties("", noteId)).customProperties
    if (!properties.length) throw new Error("Note has no custom properties to back up")
    const backupKey = `amby:property-backup:${noteId}:${Date.now()}`
    webSet(backupKey, JSON.stringify(properties))
    webRemove(`amby:custom-properties:${noteId}`)
    return backupKey
  }

  async getLinkGraph(_vaultPath: string): Promise<LinkGraph> {
    return { nodes: [], edges: [] }
  }

  async listTags(_vaultPath: string): Promise<VaultTagEntry[]> {
    return []
  }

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

  async readTrashPreview(_trashId: string, _relativePath: string): Promise<TrashPreview> {
    return webTrashUnavailable()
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

  async purgeTrash(_trashId: string): Promise<void> {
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

  async openInExplorer(_path: string): Promise<void> {}

  async revealVaultFolder(_id: string): Promise<void> {
    // Browser development has no folders on disk to show.
    throw new Error("AttachmentOpenUnavailable")
  }

  async revealAppDataFolder(): Promise<void> {
    throw new Error("AttachmentOpenUnavailable")
  }

  async saveAttachmentCopy(_notePath: string, _attachmentPath: string): Promise<string | null> {
    return null
  }

  async openAttachment(_notePath: string, _attachmentPath: string): Promise<void> {
    // Browser development has no files on disk to hand to a system program.
    throw new Error("AttachmentOpenUnavailable")
  }

  async fetchPageInfo(_address: string): Promise<PageInfo> {
    // A page cannot ask another site for its title; only the desktop app does.
    throw new Error("FetchUnavailable")
  }

  async openWebAddress(address: string): Promise<void> {
    if (!/^https?:\/\//iu.test(address)) throw new Error("AddressNotAllowed")
    window.open(address, "_blank", "noopener,noreferrer")
  }

  async pickAssetFile(_imagesOnly: boolean): Promise<string | null> {
    return null
  }

  async importAsset(
    _vaultPath: string,
    _notePath: string,
    _sourcePath: string,
  ): Promise<ImportedAsset | null> {
    return null
  }

  async importFiles(_targetDir: string | null, _sources: string[]): Promise<ImportFilesResult> {
    return { imported: [], skipped: [] }
  }

  async importAssetBytes(
    _vaultPath: string,
    _notePath: string,
    _bytes: Uint8Array,
    _suggestedExt: string,
  ): Promise<ImportedAsset | null> {
    return null
  }

  async toAssetUrl(absPath: string): Promise<string> {
    return absPath
  }

  async exportTextFile(contents: string, defaultName: string): Promise<string | null> {
    const blob = new Blob([contents], { type: "application/json" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = defaultName
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    return null
  }

  async importTextFile(): Promise<string | null> {
    return new Promise((resolve) => {
      const input = document.createElement("input")
      input.type = "file"
      input.accept = "application/json,.json"
      input.onchange = async () => {
        const file = input.files?.[0]
        resolve(file ? await file.text() : null)
      }
      input.click()
    })
  }

  async readGlobalRaw(file: string): Promise<string | null> {
    requireMetadataName(isAppDataName(file))
    return withWebStorage(() => metadataStorage.readGlobal(file))
  }

  async writeGlobalRaw(file: string, contents: string): Promise<void> {
    requireMetadataName(isAppDataName(file))
    withWebStorage(() => metadataStorage.writeGlobal(file, contents))
  }

  async compareWriteGlobalRaw(
    file: string,
    expected: string | null,
    contents: string,
  ): Promise<boolean> {
    requireMetadataName(isAppDataName(file))
    return withWebStorage(() => {
      if (metadataStorage.readGlobal(file) !== expected) return false
      metadataStorage.writeGlobal(file, contents)
      return true
    })
  }

  async compareWriteWorkspaceConfig(expected: string | null, contents: string): Promise<boolean> {
    return withWebStorage(() => {
      if (metadataStorage.readVault("workspace.json") !== expected) return false
      metadataStorage.writeVault("workspace.json", contents)
      return true
    })
  }

  async loadIconsFavorites(_expectedGeneration: number): Promise<IconsFavorites> {
    return withWebStorage(() => metadataStorage.loadIconsFavorites(WEB_VAULT))
  }

  async setVaultIcon(id: string, icon: string, _expectedGeneration: number): Promise<void> {
    withWebStorage(() => {
      const current = metadataStorage.loadIconsFavorites(WEB_VAULT)
      metadataStorage.saveIconsFavorites({ ...current, icons: { ...current.icons, [id]: icon } })
    })
  }

  async setVaultFavorite(
    id: string,
    favorited: boolean,
    _expectedGeneration: number,
  ): Promise<void> {
    withWebStorage(() => {
      const current = metadataStorage.loadIconsFavorites(WEB_VAULT)
      const favorites = new Set(current.favorites)
      if (favorited) favorites.add(id)
      else favorites.delete(id)
      metadataStorage.saveIconsFavorites({ ...current, favorites: [...favorites] })
    })
  }

  async writeVaultSession(contents: string, _expectedGeneration: number | null): Promise<void> {
    withWebStorage(() => {
      metadataStorage.loadIconsFavorites(WEB_VAULT)
      metadataStorage.writeVault("session.json", contents)
    })
  }

  async readVaultRaw(rel: string): Promise<string | null> {
    requireMetadataName(isVaultMetaName(rel))
    return withWebStorage(() => metadataStorage.readVault(rel))
  }

  async writeVaultRaw(rel: string, contents: string): Promise<void> {
    requireMetadataName(isVaultMetaName(rel))
    withWebStorage(() => metadataStorage.writeVault(rel, contents))
  }

  async deleteVaultMeta(rel: string, _expectedGeneration: number): Promise<void> {
    requireMetadataName(isVaultMetaName(rel))
    withWebStorage(() => metadataStorage.deleteVault(rel))
  }

  async storeAiCredential(credentialId: string, secret: string): Promise<void> {
    withWebStorage(() => metadataStorage.storeCredential(credentialId, secret))
  }

  async deleteUnreferencedAiCredential(_credentialId: string): Promise<boolean> {
    return false
  }

  async deleteAiCredential(credentialId: string): Promise<void> {
    withWebStorage(() => metadataStorage.deleteCredential(credentialId))
  }

  async inspectAiCredential(credentialId: string): Promise<CredentialInfo> {
    return withWebStorage(() => metadataStorage.inspectCredential(credentialId))
  }
}
