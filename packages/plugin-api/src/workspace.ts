import type * as React from "react"
import type { Node as ProseMirrorNode } from "@tiptap/pm/model"
import type {
  DatabaseDiagnostic,
  DatabaseFieldRef,
  DatabaseModuleState,
  DatabaseRow,
  DatabaseSummary,
  DeleteMode,
  NoteProperties,
  ProjectionVersion,
} from "./storage"
import type { CardSize } from "./ui"

// ── Workspace preferences & config ─────────────────────────────────────────────

export type ContentWidth = "normal" | "wide" | "full"

export interface EditorPrefs {
  defaultViewMode: string
  contentWidth: ContentWidth
  autosaveMs: number
  showAreaControls?: boolean
  notePages: "off" | "always" | "flagged"
}

export interface FilesPrefs {
  deleteMode: DeleteMode
  [key: string]: unknown
}

export interface AppPreferences {
  editor: EditorPrefs
  files: FilesPrefs
  [key: string]: unknown
}

export interface WorkspaceConfig {
  schemaVersion: number
  theme: string | null
  enabledModules?: string[]
  moduleSettings?: Record<string, unknown>
  [key: string]: unknown
}

// ── Database view & option model types ─────────────────────────────────────────

export type RowDropPlacement = "before" | "after"
export type StatusGroup = "notStarted" | "inProgress" | "done"
export type GroupSort = "manual" | "alphabetical" | "reverseAlphabetical"

export interface OptionDraft {
  key: string
  id: string | null
  name: string
  color: string
  group: StatusGroup
  isDefault: boolean
}

export interface DurableFilter {
  kind: "group" | "condition" | string
  [key: string]: unknown
}

export interface ViewSort {
  field: DatabaseFieldRef
  direction: "asc" | "desc"
  nulls: "first" | "last"
}

export interface ViewSettings {
  filter: DurableFilter | null
  sorts: ViewSort[]
  hidden: string[]
  widths: Record<string, number>
  wrapped: string[]
  frozenKey: string | null
  openMode: string
  cardSize: CardSize
  groupBy: string | null
  coverVisible: boolean
  colorColumns: boolean
  groupSort: GroupSort
  hideEmptyGroups: boolean
  groupOrder: string[]
  hiddenGroups: string[]
  manualOrder: string[]
}

export interface SettingsPatch {
  filter?: DurableFilter | null
  sorts?: ViewSort[]
  hidden?: string[]
  widths?: Record<string, number | null>
  wrapped?: string[]
  frozenKey?: string | null
  openMode?: string
  cardSize?: CardSize
  groupBy?: string | null
  coverVisible?: boolean
  colorColumns?: boolean
  groupSort?: GroupSort
  hideEmptyGroups?: boolean
  groupOrder?: string[]
  hiddenGroups?: string[]
  manualOrder?: string[]
}

// ── Store hook contracts (read/subscribe slices exposed to plugins) ────────────

export interface StoreHook<State> {
  (): State
  <T>(selector: (state: State) => T): T
  getState: () => State
  setState: (
    partial: Partial<State> | ((state: State) => Partial<State> | State),
    replace?: boolean,
  ) => void
  subscribe: (listener: (state: State, prevState: State) => void) => () => void
}

export type DatabaseCatalogStatus = "idle" | "loading" | "ready" | "disabled" | "error"
export type DatabaseHostKind = "tab" | "layer" | "block"

export interface DatabaseHostSession {
  key: string
  kind: DatabaseHostKind
  databaseId: string
  viewId: string | null
  status: "idle" | "loading" | "ready" | "error"
  loadedInvalidationSeq: number
  rows: DatabaseRow[]
  projection: ProjectionVersion | null
  diagnostics: DatabaseDiagnostic[]
  error: string | null
  nextCursor: string | null
  totalCount: number | null
}

export interface DatabaseStoreState {
  vaultGeneration: number | null
  runtime: DatabaseModuleState | null
  catalogStatus: DatabaseCatalogStatus
  databases: DatabaseSummary[]
  diagnostics: DatabaseDiagnostic[]
  error: string | null
  invalidationSeq: number
  hosts: Record<string, DatabaseHostSession>
  activePeekNoteId: string | null
  reset: (vaultGeneration: number | null) => void
  setCatalog: (databases: DatabaseSummary[], diagnostics?: DatabaseDiagnostic[]) => void
  setCatalogLoading: () => void
  setCatalogError: (error: string) => void
  setCatalogDisabled: () => void
  invalidateHosts: () => void
}

export interface OpenDocument {
  id: string
  title: string
  content: string
  created: string
  modified: string
  wordCount: number
  path: string
  revision?: string
  source: string
  externallyDeleted?: boolean
  externallyArchived?: boolean
  noteProperties?: NoteProperties
  noteId?: string
}

export interface DocStoreState {
  openDocs: Record<string, OpenDocument>
  unsavedFileIds: Set<string>
  setDoc: (fileId: string, doc: OpenDocument) => void
  removeDoc: (fileId: string) => void
  markUnsaved: (fileId: string) => void
  markSaved: (fileId: string) => void
  clear: () => void
}

export interface SettingsStoreState {
  prefs: AppPreferences
  hydrated: boolean
  setPrefs: (patch: Partial<AppPreferences>) => Promise<void>
}

export interface ViewStateStoreState {
  favorites: Set<string>
  contentWidths: Record<string, ContentWidth>
  lockedFileIds: Set<string>
  iconOverrides: Record<string, string>
  setContentWidth: (id: string, width: ContentWidth) => void
  toggleFavorite: (id: string) => void
  toggleLock: (id: string) => void
}

export type FilesPanelView = "tree" | "favorites" | (string & {})

export interface PanelSectionsStoreState {
  view: FilesPanelView
  setView: (view: FilesPanelView) => void
  revealWorkshop: () => void
}

// ── Editor contexts & parser contracts ─────────────────────────────────────────

export type HeadingHintsMap = ReadonlyMap<string, string> | null
export type NotePageAboveRenderer = ((headingTitle: string | null) => React.ReactNode) | null

export interface MarkdownParserLike {
  parse: (content: string) => ProseMirrorNode
}

// ── Host events & logger contracts ─────────────────────────────────────────────

export interface HostEvent<T = unknown> {
  event: string
  payload: T
}

export type UnlistenFn = () => void

export interface PluginLogger {
  debug: (event: string, data?: Record<string, unknown>) => void
  info: (event: string, data?: Record<string, unknown>) => void
  warn: (event: string, data?: Record<string, unknown>) => void
  error: (event: string, data?: Record<string, unknown>) => void
}

export interface MotionTransitions {
  readonly instant: Record<string, unknown>
  readonly fast: Record<string, unknown>
  readonly default: Record<string, unknown>
  readonly enter: Record<string, unknown>
  readonly panel: Record<string, unknown>
  readonly slow: Record<string, unknown>
  readonly reorder: Record<string, unknown>
}

// ── The .excalidraw format ─────────────────────────────────────────────────────

/** The live parts of a drawing, as Excalidraw gives them. */
export interface SketchScene {
  elements?: readonly Record<string, unknown>[]
  appState?: Record<string, unknown>
  files?: Record<string, unknown>
}

export interface SketchFile {
  type: "excalidraw"
  version: number
  source: string
  elements: readonly Record<string, unknown>[]
  appState: Record<string, unknown>
  files: Record<string, unknown>
  /** Fields of other programs; keep them. */
  [key: string]: unknown
}

/** What a file holds besides its scene. Keep one per open file and give it back at every save. */
export interface SketchTemplate {
  extras: Record<string, unknown>
  backgroundShownAsTransparent: boolean
  storedBackground: unknown
  /** Set for an Obsidian `.excalidraw.md` file; do not change it. */
  obsidianEnvelope?: object
}
