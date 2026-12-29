import type * as React from "react"
import type { PluginScopedId } from "./plugin-ids"
import type { SettingsNavigationTarget } from "./settings-target"
import type { TabTarget } from "./tab-types"
import type {
  CustomProperty,
  DatabaseKind,
  DatabasePropertySummary,
  NoteProperties,
  TreeItem,
} from "@/lib/storage"
/**
 * How a rename ended, for the field where the name was typed (docs/notices.md, section 8). `failed`
 * carries the text for the person, chosen by the error's code from the dictionary, never the error's own words.
 */
export type RenameOutcome =
  { status: "renamed" } | { status: "skipped" } | { status: "failed"; text: string }
export type AttachableLayer = "canvas" | "database" | "sketch" | "note"

export interface NodeLayers {
  canvas: boolean
  database: boolean
  sketch: boolean
  note: boolean
}
export type DeleteModePref = "system" | "archive" | "permanent"
export type Side = "left" | "right"

export type BuiltinPanelId =
  | "files"
  | "tags"
  | "favorites"
  | "databases"
  | "archive"
  | "info"
  | "attachments"
  | "history"
  | "links"
  | "ai"
  | "creativeTree"

/** A panel the app knows, or one a plugin registered. */
export type PanelId = BuiltinPanelId | PluginScopedId

export interface AttachmentItem {
  id: string
  name: string
  icon?: string
  kind?: "note" | "image"
  /** Absolute or web-local path used to resolve an image preview URL. */
  path?: string
}

export interface DocumentProperties {
  kind?: "document"
  type: string
  backlinks: number
  created: string
  modified: string
  id: string
  frontmatter: NoteProperties
}

export interface FolderProperties {
  kind: "folder"
  type: string
  id: string
  path: string
  noteCount: number
  folderCount: number
}

export interface DatabasePanelProperties {
  kind: "database"
  id: string
  title: string
  icon?: string | null
  propertyCount: number
  manifestRevision: string
  properties: DatabasePropertySummary[]
  viewCount: number
  rowCount?: number
  locked?: boolean
}

export interface LinkGraphNode {
  id: string
  label: string
  unresolved?: boolean
}

export interface LinkGraphEdge {
  source: string
  target: string
  label: string
  unresolved?: boolean
}

export interface LinkGraph {
  nodes: LinkGraphNode[]
  edges: LinkGraphEdge[]
}

/** Everything any panel might need. Plumbed from Workspace through PanelHost. */
export interface PanelRenderProps {
  /**
   * The phone draws the files panel without its header and search: the view menu is placed
   * into this element, beside the section switcher.
   */
  mobileOptionsSlot?: HTMLElement | null
  /** Phone only: open the file search of the drawer. */
  onMobileSearch?: () => void
  // Tree / files
  treeItems: TreeItem[]
  selectedId: string | null
  vault: string | null
  onSelect: (id: string) => void
  onOpenVault: () => void
  onRename?: (id: string, newName: string) => void | Promise<RenameOutcome | void>
  onDelete?: (id: string, mode?: "archive") => void
  onDeleteMany?: (ids: string[]) => void
  onNewFile?: (parentId: string | null) => void
  onCreateNoteFromText?: (content: string) => void | Promise<void>
  onNewFolder?: (parentId: string | null) => void
  onNewCanvas?: (parentId: string | null) => void
  onNewSketch?: (parentId: string | null) => void
  onNewDatabase?: (
    parentId: string | null,
    name: string,
    kind?: DatabaseKind,
  ) => void | Promise<void>
  onAttachCanvas?: (id: string) => void
  onAttachSketch?: (id: string) => void
  onOpenInNewTab?: (id: string) => void
  onOpenSplitRight?: (id: string) => void
  onOpenSplitDown?: (id: string) => void
  onOpenInNewWindow?: (id: string) => void
  onCloneFile?: (id: string) => void
  onConvertFolderToNote?: (id: string) => void
  onOpenInExplorer?: (id: string) => void
  /** The tree's own move; a caller that has to go on after it reads how it ended. */
  onMoveItem?: (
    sourceIds: string[],
    targetFolderId: string | null,
  ) => void | Promise<"moved" | "skipped" | "failed">
  onSetIcon?: (id: string, icon: string) => void
  /** The deletion setting (an AI proposal never deletes for good, whatever it says). */
  deleteMode?: DeleteModePref
  triggerRenameId?: string | null
  readFile?: (path: string) => Promise<string>

  // Favorites
  favorites?: Set<string>
  onToggleFavorite?: (id: string) => void

  // Layer attachment from tree
  onAttachLayer?: (id: string, layer: AttachableLayer) => void
  /** Enabled when the durable beta database creator is available. */
  supernotesEnabled?: boolean
  canCreateDatabaseLayer?: boolean
  linkedLayersByDoc?: Record<string, NodeLayers>
  databaseRuntimeEnabled?: boolean
  canvasEnabled?: boolean
  sketchEnabled?: boolean
  /** Shows the bookmarks block above the file tree. */
  favoritesEnabled?: boolean
  /** Whether the creative workshop is on: the file panel offers its button, if the workshop is placed there. */
  creativeEnabled?: boolean
  onOpenDatabase?: (databaseId: string, title: string, inNewTab?: boolean) => void
  /** Opens any tab target through the workspace tab strip. */
  onOpenTab?: (target: TabTarget, options?: { newTab?: boolean; inPlace?: boolean }) => void
  /** Re-reads the file tree and databases after a plugin-originated write. */
  onRefreshWorkspace?: () => Promise<void>
  /** Opens a creative project's page, optionally on one of its sections. */
  onOpenCreativeProject?: (projectId: string, sectionId?: string) => void
  /** Re-reads the file tree and databases after a project or section was written. */
  onCreativeChanged?: () => Promise<void>
  /**
   * The tree the file panel lists, when a module presents it differently from the vault's
   * (marked or hidden folders). Search, quick open, other panels and file actions keep using
   * `treeItems`, so a presentation never changes what can be found or acted on.
   */
  fileTreeItems?: TreeItem[]
  /** Opens Settings, optionally on one part of it (a module's page). */
  onOpenSettings?: (target?: SettingsNavigationTarget) => void

  // Right side
  propertyError?: string | null
  properties?: DocumentProperties | FolderProperties | null
  attachments?: AttachmentItem[]
  attachmentImages?: AttachmentItem[]
  databaseProperties?: DatabasePanelProperties | null
  currentDocId?: string | null
  currentDocPath?: string | null
  onSelectLink?: (id: string) => void
  onUpsertCustomProperty?: (property: CustomProperty) => Promise<CustomProperty>
  onDeleteCustomProperty?: (propertyId: string) => Promise<void>
  onReorderCustomProperties?: (propertyIds: string[]) => Promise<void>
  /** Where the properties are changed by name (З60): one narrow command for each field. */
  onCreateProperty?: (property: CustomProperty) => Promise<void>
  onSetPropertyIcon?: (name: string, icon: string) => Promise<void>
  onSetPropertySettings?: (name: string, settings: string) => Promise<void>
  onRenameProperty?: (name: string, newName: string) => Promise<void>
  onChangePropertyType?: (name: string, propertyType: string) => Promise<void>
  onSetPropertyValue?: (name: string, value: string) => Promise<void>
  onSetPropertyList?: (name: string, items: string[]) => Promise<void>
  onHistoryRestored?: (path?: string) => Promise<void>
  workspaceSwitcher?: React.ReactNode
}

/** Action button context — what actions can invoke. */
export interface ActionContext {
  openGraphTab: () => void
  refreshVault: () => void
  openSearch: () => void
  openSettings: (target?: SettingsNavigationTarget) => void
  openHelp?: () => void
  /** Daily notes: opens today's note, creating it when missing. */
  openDailyNote?: () => void
  /** Activates a dock panel on whichever side holds it. */
  activatePanel?: (panelId: PanelId) => void
  /** Opens a tab target through the workspace tab strip. */
  openTab?: (target: TabTarget, options?: { newTab?: boolean; inPlace?: boolean }) => void
  /** Creative workshop: opens the workshop's desk; with none yet, shows the workshop where it lives. */
  openWorkshop?: () => void
}

export interface PanelDef {
  id: PanelId
  labelKey: string
  /** The name itself, for a panel whose words are not in the dictionary of the app. */
  title?: () => string
  /** The dock a button that has no saved place yet is added to. */
  side?: Side
  icon: React.ComponentType<{ className?: string }>
  kind: "view"
  /** Legacy panel IDs in saved layouts that migrate to this panel when visible. */
  legacyIds?: readonly string[]
  /** Whether this panel currently appears in the dock (defaults to true). */
  isDockVisible?: () => boolean
  /** Optional subscription fired when `isDockVisible()` changes. */
  subscribeVisibility?: (listener: () => void) => () => void
  render: (props: PanelRenderProps) => React.ReactNode
}

export interface ActionDef {
  id: string
  labelKey: string
  icon: React.ComponentType<{ className?: string }>
  kind: "action"
  /** Always available, even when a minimal preset disables optional modules. */
  persistent?: boolean
  invoke?: (ctx: ActionContext) => void
}

export type ButtonDef = PanelDef | ActionDef

export interface ActivityButton {
  defId: string // PanelId for view, action id for action
  side: Side
  order: number
  /** Taken off its dock by the user; it keeps its side and place and can be shown again. */
  hidden?: boolean
}
