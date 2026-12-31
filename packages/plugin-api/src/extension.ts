import type * as React from "react"
import type { Extension as CodeMirrorExtension } from "@codemirror/state"
import type { AnyExtension, Editor as TiptapEditorInstance } from "@tiptap/core"
import type { TFunction } from "i18next"
import type { CustomProperty, PathChange, TreeItem } from "./storage"

/**
 * Major version of the public `@amby/plugin-api` contract.
 * Matches `PLUGIN_API_VERSION` in the Amby host and package manifests.
 */
export const PLUGIN_API_VERSION = 1 as const

export type ModuleKind = "official" | "community"

export type ModulePermission =
  | "vault.read"
  | "vault.write"
  | "vault.watch"
  | "workspace.tabs"
  | "workspace.commands"
  | "network"
  | "clipboard.read"
  | "clipboard.write"
  | "external.open"
  | "secrets.use"
  | "background.run"
  | "ui-panel"
  | "ui-action"
  | "read-notes"
  | "write-notes"
  | "read-vault-meta"
  | "read-databases"
  | "write-databases"

export interface PluginTokenDeclaration {
  kind: "color" | "length" | "shadow" | "font-family"
  light: string
  dark: string
  description?: string
}

export interface ModuleManifest {
  formatVersion: number
  id: string
  name: string
  version: string
  publisher: string
  kind: ModuleKind
  apiVersion?: number
  minAppVersion: string
  maxAppVersion?: string
  entry?: string
  style?: string
  tokens?: Record<string, PluginTokenDeclaration>
  permissions: ModulePermission[]
  dependencies?: Record<string, string>
  contributions?: {
    fileHandlers?: string[]
    commands?: string[]
    panels?: string[]
    settings?: boolean
    translations?: string[]
  }
  data?: {
    namespace: string
    uninstallPolicy: "preserve" | "purge"
  }
}

export interface ModuleHostContext {
  moduleId: string
  vault: string | null
  isSafeMode: boolean
}

export interface FileHandlerDefinition {
  extension: string
  moduleId: string
  viewKind: string
  openDocument?: (path: string, ctx: ModuleHostContext) => void
  renderFallback?: (path: string) => React.ReactNode
}

export interface BackgroundTaskHandle {
  id: string
  moduleId: string
  stop: () => void | Promise<void>
}

// ── Page chrome & tab types ────────────────────────────────────────────────────

export interface HeaderTab {
  key: string
  fileId: string
  title: string
  icon?: string
  Icon?: React.ComponentType<{ className?: string }>
}

export interface PageCrumb {
  key: string
  label: string
  icon?: React.ReactNode
  onOpen?: () => void
}

export interface PageMenuItem {
  id: string
  label: React.ReactNode
  icon?: React.ReactNode
  growLabel?: boolean
  checked?: boolean
  checkStyle?: "mark" | "icon"
  submenu?: PageMenuItem[][]
  submenuWidth?: string
  destructive?: boolean
  disabled?: boolean
  onSelect?: () => void
}

export type PageMenuGroup = PageMenuItem[]

export interface PageFocusTabs {
  title: string
  tabs: HeaderTab[]
  activeTabKey?: string
  activeFileId?: string
  favorites?: Set<string>
  onTabChange?: (key: string) => void
  onToggleFavorite?: (id: string) => void
  onCloseAllTabs?: () => void
}

/** A panel or a kind of tab of a plugin: `<pluginId>:<id the plugin chose>`. */
export type PluginScopedId = `${string}:${string}`

export type BuiltinTabKind =
  "document" | "folder" | "graph" | "canvas" | "database" | "sketch" | "creative" | "whatsNew"

/** A kind the app knows, or one a plugin registered. */
export type TabKind = BuiltinTabKind | PluginScopedId

export interface Tab {
  key: string
  kind: TabKind
  fileId: string
  title: string
  history: string[]
  historyIndex: number
}

export type TabTarget = Pick<Tab, "fileId" | "title"> & {
  kind: TabKind
}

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

export type SettingsSectionId =
  | "general"
  | "appearance"
  | "interface"
  | "editor"
  | "shortcuts"
  | "modules"
  | "plugins"
  | "sync"
  | "about"

export interface SettingsNavigationTarget {
  section: SettingsSectionId
  moduleId?: string
}

export type RenameOutcome =
  { status: "renamed" } | { status: "skipped" } | { status: "failed"; text: string }

export interface PanelRenderProps {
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
    kind?: "empty" | "taskBoard",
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
  onMoveItem?: (
    sourceIds: string[],
    targetFolderId: string | null,
  ) => void | Promise<"moved" | "skipped" | "failed">
  onSetIcon?: (id: string, icon: string) => void
  deleteMode?: "system" | "archive" | "permanent"
  triggerRenameId?: string | null
  readFile?: (path: string) => Promise<string>
  favorites?: Set<string>
  onToggleFavorite?: (id: string) => void
  supernotesEnabled?: boolean
  canCreateDatabaseLayer?: boolean
  databaseRuntimeEnabled?: boolean
  canvasEnabled?: boolean
  sketchEnabled?: boolean
  favoritesEnabled?: boolean
  creativeEnabled?: boolean
  onOpenDatabase?: (databaseId: string, title: string, inNewTab?: boolean) => void
  onOpenTab?: (target: TabTarget, options?: { newTab?: boolean; inPlace?: boolean }) => void
  onRefreshWorkspace?: () => Promise<void>
  onOpenCreativeProject?: (projectId: string, sectionId?: string) => void
  onCreativeChanged?: () => Promise<void>
  fileTreeItems?: TreeItem[]
  onOpenSettings?: (target?: SettingsNavigationTarget) => void
  currentDocId?: string | null
  currentDocPath?: string | null
  onSelectLink?: (id: string) => void
  onUpsertCustomProperty?: (property: CustomProperty) => Promise<CustomProperty>
  onDeleteCustomProperty?: (propertyId: string) => Promise<void>
  onReorderCustomProperties?: (propertyIds: string[]) => Promise<void>
}

export interface PanelDef {
  id: PanelId
  labelKey: string
  /** The name itself, for a panel whose words are not in the dictionary of the app. */
  title?: () => string
  /** The dock a button that has no saved place yet is added to. */
  side?: "left" | "right"
  icon: React.ComponentType<{ className?: string }>
  kind: "view"
  legacyIds?: readonly string[]
  isDockVisible?: () => boolean
  subscribeVisibility?: (listener: () => void) => () => void
  render: (props: PanelRenderProps) => React.ReactNode
}

export interface ActionContext {
  openGraphTab: () => void
  refreshVault: () => void
  openSearch: () => void
  openSettings: (target?: SettingsNavigationTarget) => void
  openHelp?: () => void
  openDailyNote?: () => void
  activatePanel?: (panelId: PanelId) => void
  openTab?: (target: TabTarget, options?: { newTab?: boolean; inPlace?: boolean }) => void
  openWorkshop?: () => void
}

export interface ActionDef {
  id: string
  labelKey: string
  icon: React.ComponentType<{ className?: string }>
  kind: "action"
  persistent?: boolean
  invoke?: (ctx: ActionContext) => void
}

// ── Contribution contracts ─────────────────────────────────────────────────────

export interface TreeDecorationContext {
  vault: string | null
}

export interface TreeContextMenuItem {
  id: string
  label: string
  icon?: React.ComponentType<{ className?: string }>
  onSelect: (item: TreeItem) => void
}

export interface TreeItemDecoration {
  icon?: string
  statusIcon?: string
  label?: string
  hidden?: boolean
  sortGroup?: number
  extraChildren?: TreeItem[]
  contextMenuItems?: TreeContextMenuItem[]
}

export interface TreeItemSelectContext {
  vault: string | null
  activatePanel: (panelId: PanelId) => void
  openTab: (target: TabTarget, options?: { newTab?: boolean; inPlace?: boolean }) => void
}

export interface TreeDecorationProvider {
  id: string
  subscribe?: (listener: () => void) => () => void
  decorateItem?: (
    item: TreeItem,
    ctx: TreeDecorationContext,
  ) => TreeItemDecoration | null | undefined
  decorateTree?: (items: TreeItem[], ctx: TreeDecorationContext) => TreeItem[]
  onSelectItem?: (item: TreeItem, ctx: TreeItemSelectContext) => boolean
  getRevealTarget?: (vault: string | null) => { folderId: string } | null
  clearRevealTarget?: (vault: string | null) => void
}

/** @deprecated The file panel no longer shows contributed views; contribute a dock panel instead. */
export interface FilesPanelViewContribution {
  id: string
  titleKey: string
  openLabelKey: string
  closeLabelKey?: string
  icon: React.ComponentType<{ className?: string }>
  isVisible?: () => boolean
  subscribe?: (listener: () => void) => () => void
  onSearchChange?: (query: string) => void
  getSearch?: () => string
  render: (props: PanelRenderProps) => React.ReactNode
}

export interface CreateSectionOption {
  id: string
  dataId?: string
  icon: React.ComponentType<{ className?: string }>
  title: string
  hint?: string
  group?: string
  /** `ctx` opens a panel or a tab, for a choice the plugin carries out there. */
  onSelect: (ctx?: EmptyTabActionContext) => void
}

export interface CreateSectionDropdownGroup {
  dataId?: string
  labelKey: string
  icon: React.ComponentType<{ className?: string }>
}

export interface CreateSectionProvider {
  id: string
  titleKey: string
  icon: React.ComponentType<{ className?: string }>
  getOptions: () => CreateSectionOption[]
  dropdownGroups?: Record<string, CreateSectionDropdownGroup>
  subscribe?: (listener: () => void) => () => void
}

export interface EmptyTabActionContext {
  activatePanel: (panelId: PanelId) => void
  openTab: (target: TabTarget, options?: { newTab?: boolean; inPlace?: boolean }) => void
}

export interface EmptyTabAction {
  id: string
  labelKey: string
  icon: React.ComponentType<{ className?: string }>
  run: (ctx: EmptyTabActionContext) => void
}

export interface EmptyTabSection {
  id: string
  titleKey: string
  actions: EmptyTabAction[]
}

export interface TabHeaderIcon {
  icon?: string
  Icon?: React.ComponentType<{ className?: string }>
}

export interface TabRenderHost {
  tab: Tab
  paneId?: string
  vault: string | null
  onBack: () => void
  onForward: () => void
  canGoBack: boolean
  canGoForward: boolean
  isFocusMode: boolean
  onToggleFocusMode: () => void
  focusTabs: Omit<PageFocusTabs, "title">
  onOpenTarget: (target: TabTarget, options?: { newTab?: boolean; inPlace?: boolean }) => void
  onSplitRight: () => void
  onSplitDown: () => void
  onRetitleTab: (title: string) => void
  onOpenNote: (noteId: string) => void
  onOpenDatabase: (databaseId: string, title: string, inNewTab?: boolean) => void
  onToggleFavorite: (noteId: string) => void
  onShowInExplorer: (vaultRelativePath: string) => void
  activatePanel: (panelId: PanelId) => void
  refreshWorkspace: () => Promise<void>
}

export interface TabKindContribution {
  kind: TabKind
  isVirtual?: boolean
  resolveHistoryTarget?: (fileId: string, t: TFunction) => TabTarget | null
  resolveLinkTarget?: (target: string, t: TFunction) => TabTarget | null
  getTabIcon?: (tab: Tab) => TabHeaderIcon | null
  subscribe?: (listener: () => void) => () => void
  render: (host: TabRenderHost) => React.ReactNode
}

export type AppendHeadingsResult = "added" | "unchanged" | "blocked"

export interface EditorFrameProps {
  noteId: string
  vaultPath?: string
  locked?: boolean
  content: string
  scrollToHeading: (index: number) => void
  canJump: boolean
  appendMissingHeadings?: (titles: readonly string[]) => AppendHeadingsResult
  onOpenNote?: (noteId: string) => void
  children: React.ReactNode
}

export interface NoteTrailProps {
  noteId: string | undefined
  folderCrumbs: PageCrumb[]
  onOpenPage?: (pageId: string, sectionId?: string) => void
  onOpenTab?: (target: TabTarget, options?: { newTab?: boolean; inPlace?: boolean }) => void
  onOpenNote?: (noteId: string) => void
  render: (crumbs: PageCrumb[]) => React.ReactElement | null
}

export interface NoteProviderProps {
  noteId: string | null
  children: React.ReactNode
}

export interface EditorExtensionContribution {
  id: string
  tiptapExtensions?: AnyExtension[]
  TiptapPluginBridge?: React.ComponentType<{ editor: TiptapEditorInstance }>
  codeMirrorExtensions?: CodeMirrorExtension[]
  NoteProvider?: React.ComponentType<NoteProviderProps>
  EditorFrame?: React.ComponentType<EditorFrameProps>
  NoteTrail?: React.ComponentType<NoteTrailProps>
  getHiddenDatabasePropertyIds?: (databaseId: string) => readonly string[]
  subscribe?: (listener: () => void) => () => void
}

// ── Document editor contributions ─────────────────────────────────────────────

/** Document layers whose editor is contributed by a module. */
export type DocumentEditorLayer = "canvas" | "sketch"

/**
 * The host owns the file: it loads `value`, saves what `onChange` publishes, and keeps recovery
 * drafts and conflicts. The editor only draws and edits.
 */
export interface DocumentEditorProps {
  value: string
  onChange: (value: string) => void
  /** Call at the first keystroke or stroke, before a delayed `onChange`. */
  onLocalEdit?: () => void
  vault: string | null
  notePath?: string
  isLocked?: boolean
  onToggleLock?: () => void
  onOpenNote?: (file: string) => void
  treeItems?: TreeItem[]
}

export interface DocumentEditorContribution {
  /** A layer accepts an editor only from the module that owns its file format. */
  layer: DocumentEditorLayer
  /** Called when the first document of this layer is shown, never on activation. */
  load: () => Promise<{ default: React.ComponentType<DocumentEditorProps> }>
}

// ── Commands ──────────────────────────────────────────────────────────────────

export interface PluginCommand {
  /** Unique inside the plugin; the host adds the plugin's ID. */
  id: string
  /** Read each time it is shown, so a function can answer in the current language. */
  title: string | (() => string)
  icon?: React.ComponentType<{ className?: string }>
  /**
   * A wish such as "Mod+Shift+D" (Mod is ⌘ on macOS, Ctrl elsewhere). It is left out while the
   * person or another plugin uses the same keys; people can change it in Settings.
   */
  defaultShortcut?: string
  /** Read before the command is shown or run; a command without it is always enabled. */
  isEnabled?: () => boolean
  run: () => void | Promise<void>
}

// ── Text in the open note ─────────────────────────────────────────────────────

export type InsertTextResult = "inserted" | "readOnly" | "targetGone"

/** A place in an open note. It moves with the text around it while the person keeps typing. */
export interface EditorTarget {
  readonly noteId: string
  /**
   * Puts plain text there, as one undo step, and moves the place behind it. `targetGone`: the note
   * was closed, its view was switched, or the text around the place was deleted.
   */
  insertText: (text: string) => InsertTextResult
  /** Stop following the place. */
  release: () => void
}

export interface PluginEditorApi {
  /**
   * The cursor of the note editor the person used last. Null when no
   * note is open for editing.
   */
  captureTarget: () => EditorTarget | null
}

// ── Own panels, tabs, menus and events ────────────────────────────────────────

export interface PluginPanel {
  /** Unique inside the plugin. The place on the dock is saved under it, so do not rename it. */
  id: string
  /** Read each time it is shown, so a function can answer in the current language. */
  title: string | (() => string)
  icon: React.ComponentType<{ className?: string }>
  /** The dock where the button appears first; people can move or hide it. "right" when omitted. */
  side?: "left" | "right"
  render: (props: PanelRenderProps) => React.ReactNode
}

export interface PluginTab {
  /** Unique inside the plugin. */
  id: string
  /** The name of the tab for a `key`; `host.onRetitleTab` changes it later. */
  title: string | ((key: string) => string)
  icon?: React.ComponentType<{ className?: string }>
  /** `key` is what the plugin gave to `open`, or an empty string. */
  render: (key: string, host: TabRenderHost) => React.ReactNode
}

export interface PluginTabOpenOptions {
  /** Tells apart several tabs of one kind, such as an id of a report. Up to 512 characters. */
  key?: string
  /** Leave the current tab as it is. */
  newTab?: boolean
}

export interface PluginNoteMenuContext {
  noteId: string
  /** From the root of the vault, with `/`. */
  path: string
}

export interface PluginSelectionMenuContext {
  noteId: string
  /** The selected text, without formatting. */
  text: string
  /** The end of the selection, to insert text after it. The host releases it after `run`. */
  target: EditorTarget
}

interface PluginMenuItemBase {
  /** Unique inside the plugin and the menu. */
  id: string
  /** Read each time it is shown, so a function can answer in the current language. */
  title: string | (() => string)
  icon?: React.ComponentType<{ className?: string }>
}

export interface PluginNoteMenuItem extends PluginMenuItemBase {
  /** The menu of a note: in the file tree and "⋯" of the open note. */
  place: "note"
  /** Read before the menu is shown; an item without it is always there. */
  isVisible?: (context: PluginNoteMenuContext) => boolean
  run: (context: PluginNoteMenuContext) => void | Promise<void>
}

export interface PluginSelectionMenuItem extends PluginMenuItemBase {
  /** The toolbar over selected text in Live Preview. */
  place: "selection"
  run: (context: PluginSelectionMenuContext) => void | Promise<void>
}

export type PluginMenuItem = PluginNoteMenuItem | PluginSelectionMenuItem

export interface PluginNoteEvent {
  noteId: string
  /** From the root of the vault, with `/`. */
  path: string
}

export interface PluginEventMap {
  /** A note became the one in front: opened, or its tab was chosen. */
  noteOpened: PluginNoteEvent
  /** The text of a note reached the disk from the editor. */
  noteSaved: PluginNoteEvent
  /** Files were added, changed or removed, by Amby or by another program. */
  vaultChanged: { paths: string[] }
}

export type PluginEventName = keyof PluginEventMap

// ── Plugin settings ───────────────────────────────────────────────────────────

/** `vault`: kept in this vault's folder. `device`: on this computer, for every vault. */
export type PluginSettingsScope = "vault" | "device"
export type PluginSettingsData = Record<string, unknown>

interface PluginSettingFieldBase {
  key: string
  /** A translation key of the plugin's resources, or the text itself. */
  label: string
  /** The heading the field is shown under, resolved like the label. */
  section?: string
  /** A second line under the label, resolved like the label. */
  description?: string
  /** Where the value is kept; "vault" when left out. */
  scope?: PluginSettingsScope
}

/** One setting that Amby draws and saves for the plugin. */
export type PluginSettingField = PluginSettingFieldBase &
  (
    | { type: "toggle"; default: boolean }
    | { type: "select"; default: string; options: readonly { value: string; label: string }[] }
    | { type: "number"; default: number; min?: number; max?: number; step?: number }
    | { type: "text"; default: string; placeholder?: string }
  )

export interface PluginSettingsApi {
  /** What the plugin saved, or an empty object. Check each value: the file can be edited by hand. */
  read: (scope: PluginSettingsScope) => Promise<PluginSettingsData>
  /** Replaces the given keys and keeps the others; `undefined` removes a key. */
  update: (scope: PluginSettingsScope, patch: PluginSettingsData) => Promise<void>
  /** Called after an `update` of this plugin in this window. */
  values: (fields: readonly PluginSettingField[]) => Promise<PluginSettingsData>
  onChange: (listener: (scope: PluginSettingsScope) => void) => () => void
}

// ── Network and secrets ───────────────────────────────────────────────────────

export interface PluginFetchOptions {
  /** "GET" when omitted. */
  method?: string
  headers?: HeadersInit
  /** Text, bytes, a Blob, URLSearchParams or FormData; the content type is set as `fetch` does. */
  body?: BodyInit | null
  signal?: AbortSignal
  /** For the whole request, 30 seconds when omitted, 5 minutes at most. */
  timeoutMs?: number
}

export interface PluginNetworkApi {
  /**
   * Like the web `fetch`, but to any http or https address: Amby makes the request, so the server
   * needs no CORS headers. Resolves with any HTTP status. No cookies are kept between requests.
   * Up to 25 MB each way; the answer arrives whole, not as a stream.
   */
  fetch: (url: string | URL, options?: PluginFetchOptions) => Promise<Response>
}

export interface PluginSecretsApi {
  /** The saved value, or null. The system may ask the person to unlock its key store. */
  get: (name: string) => Promise<string | null>
  /** Up to 1280 characters. The name: letters, digits, `.`, `_`, `-`, up to 64 characters. */
  set: (name: string, value: string) => Promise<void>
  /** Removing a value that is not there is not an error. */
  remove: (name: string) => Promise<void>
}

// ── Notes and attachments ─────────────────────────────────────────────────────

export interface PluginNote {
  id: string
  /** From the root of the vault, with `/`. */
  path: string
  title: string
}

export interface PluginNewNote {
  title: string
  /** The text; it may start with YAML properties, without `amby-id`. */
  markdown: string
  /** From the root of the vault, made when it is missing. The root when omitted. */
  folder?: string
}

/**
 * `conflict`: the note changed, has unsaved text, or awaits a recovery decision.
 * The plugin edit was not written. Retry with the current text after the conflict is resolved.
 * `readOnly`: the person locked the note.
 */
export type PluginNoteEditResult = "saved" | "conflict" | "readOnly"

export interface PluginNotesApi {
  /** Every note of the vault, by path. */
  list: () => Promise<PluginNote[]>
  /** The text without the YAML properties, with what the person has just typed. */
  read: (noteId: string) => Promise<string>
  /** A new note. A note with this name in the folder is refused with `alreadyExists`. */
  create: (note: PluginNewNote) => Promise<PluginNote>
  /**
   * Gives the current text to `change` and saves what it returns. The properties stay as they are,
   * and the text before the edit becomes a version in History.
   */
  edit: (noteId: string, change: (markdown: string) => string) => Promise<PluginNoteEditResult>
}

export interface PluginNewAttachment {
  /** The name for people, with an extension. The file gets a name of its own. */
  name: string
  bytes: Uint8Array | ArrayBuffer
}

export interface PluginAttachment {
  /** From the root of the vault, with `/`. */
  path: string
  /** Puts the file into the note: an image is shown, another file is a link. */
  markdown: string
}

export interface PluginAttachmentsApi {
  /** A file of the vault that is not a note, up to 25 MB. */
  read: (path: string) => Promise<Uint8Array<ArrayBuffer>>
  /** Stores a file for the note, up to 25 MB. Write `markdown` into the note to show it. */
  add: (noteId: string, attachment: PluginNewAttachment) => Promise<PluginAttachment>
}

export interface PluginPackageApi {
  /**
   * Loads another JavaScript file of the plugin's package and resolves to its exports. The file is
   * read and run once; later calls get the same exports.
   */
  load: <T = Record<string, unknown>>(path: string) => Promise<T>
}

/** Codes of `PluginApiError`. `api.ai` adds its own (`PluginAiErrorCode`). */
export type PluginApiErrorCode =
  | "permissionDenied"
  | "notFound"
  | "alreadyExists"
  | "invalidArgument"
  | "unavailable"
  | "cancelled"
  | "timeout"
  | "network"
  | "tooLarge"
  | "failed"

export type PluginCapability =
  | "commands"
  | "editor"
  | "settings"
  | "ai"
  | "dictation"
  | "network"
  | "secrets"
  | "panels"
  | "tabs"
  | "menus"
  | "events"
  | "package"
  | "notes"
  | "attachments"

// ── System dictation ──────────────────────────────────────────────────────────

export interface PluginDictationApi {
  /** Whether this system has dictation Amby can start (macOS). */
  isAvailable: () => boolean
  /** Starts the system's dictation into the focused field. Amby receives no audio. */
  start: () => Promise<"started" | "unsupported" | "failed">
}

// ── AI access ─────────────────────────────────────────────────────────────────

export interface PluginAiModel {
  id: string
  label: string
  /** The model runs on this computer or the local network. */
  local: boolean
  /** The model used when a request names none. */
  isDefault: boolean
}

export interface PluginAiMessage {
  role: "user" | "assistant"
  content: string
}

export interface PluginAiChatOptions {
  messages: PluginAiMessage[]
  system?: string
  /** An ID from `listModels`; the person's own default model when omitted. */
  modelId?: string
  /** Receives each piece of the answer as it arrives. */
  onToken?: (delta: string) => void
  signal?: AbortSignal
}

export type PluginAiErrorCode =
  | "disabled"
  | "unavailable"
  | "noModel"
  | "cancelled"
  | "missingCredential"
  | "invalidConfiguration"
  | "providerRejected"
  | "invalidResponse"
  | "agentBoundary"
  | "network"
  | "requestFailed"

export interface PluginAiApi {
  /** Whether the person keeps the AI module on. */
  isEnabled: () => boolean
  listModels: () => Promise<PluginAiModel[]>
  /** Resolves with the whole answer; rejects with an error whose `code` is a `PluginAiErrorCode`. */
  chat: (options: PluginAiChatOptions) => Promise<string>
}

export type PathsMovedListener = (vault: string, changes: PathChange[]) => void

export interface PluginWriteOptions {
  /**
   * The revision (`getFileRevision`) the new contents were made from. When the file has another one
   * by now, nothing is written and the promise rejects with an error named `FileRevisionConflictError`.
   */
  expectedRevision?: string
}

/**
 * Host API passed to `ModuleDefinition.activate(api)`.
 * Every contribution registered through `api` is automatically unregistered on deactivation.
 */
export interface ExtensionApi {
  context: ModuleHostContext
  /** @deprecated Permissions are not checked: always true. */
  hasPermission: (permission: ModulePermission) => boolean
  /** @deprecated Permissions are not checked: does nothing. */
  requirePermission: (permission: ModulePermission) => void
  /** Whether a capability works in this version and on this system. */
  supports: (capability: PluginCapability) => boolean

  readFile: (relPath: string) => Promise<string>
  /** The revision of a file; an empty string when there is no file. Take it before `readFile`. */
  getFileRevision: (relPath: string) => Promise<string>
  /** Writes the file and resolves to its new revision. */
  writeFile: (relPath: string, contents: string, options?: PluginWriteOptions) => Promise<string>

  /** Plugin-scoped localization bundles registered under the plugin's own namespace (`context.moduleId`). */
  i18n: {
    addResources: (lang: string, bundle: Record<string, unknown>) => void
  }

  files: {
    register: (handler: FileHandlerDefinition) => () => void
  }
  panels: {
    register: (panel: PanelDef) => () => void
    /** A panel of the plugin's own, with a button on the dock. */
    registerPanel: (panel: PluginPanel) => () => void
    /** Shows a panel made with `registerPanel`. */
    open: (id: string) => void
    registerFilesView: (view: FilesPanelViewContribution) => () => void
    registerCreateSection: (section: CreateSectionProvider) => () => void
    registerEmptyTabSection: (section: EmptyTabSection) => () => void
  }
  commands: {
    /** A button on the dock. */
    register: (action: ActionDef) => () => void
    /** A command found in search and Settings → Shortcuts, with an optional shortcut. */
    registerCommand: (command: PluginCommand) => () => void
  }
  tasks: {
    register: (task: BackgroundTaskHandle) => () => void
  }
  treeDecorations: {
    register: (provider: TreeDecorationProvider) => () => void
  }
  tabKinds: {
    register: (contribution: TabKindContribution) => () => void
  }
  /** Tabs of the plugin's own. */
  tabs: {
    register: (tab: PluginTab) => () => void
    open: (id: string, options?: PluginTabOpenOptions) => void
  }
  /** Items in the menu of a note and over selected text. */
  menus: {
    register: (item: PluginMenuItem) => () => void
  }
  /** What has happened in the workspace; a listener cannot delay or stop it. */
  events: {
    on: <Name extends PluginEventName>(
      name: Name,
      listener: (event: PluginEventMap[Name]) => void | Promise<void>,
    ) => () => void
  }
  editorExtensions: {
    register: (contribution: EditorExtensionContribution) => () => void
  }
  documentEditors: {
    register: (contribution: DocumentEditorContribution) => () => void
  }
  /** Text at the cursor of the open note. */
  editor: PluginEditorApi
  /** The plugin's own settings, per vault or per device. */
  settings: PluginSettingsApi
  /** Web requests to any address, made by the app. */
  network: PluginNetworkApi
  /** Keys and tokens in the key store of the system. */
  secrets: PluginSecretsApi
  /** Notes of the vault: read, create and change their text. */
  notes: PluginNotesApi
  /** Images and other files next to notes. */
  attachments: PluginAttachmentsApi
  /** Files of the plugin's own package, loaded when they are needed. */
  package: PluginPackageApi
  /** The person's own AI models. Keys and endpoints stay in the host. */
  ai: PluginAiApi
  /** The system's dictation. */
  dictation: PluginDictationApi
  workspaceEvents: {
    onPathsMoved: (listener: PathsMovedListener) => () => void
  }
}

export interface ModuleDefinition {
  manifest: ModuleManifest
  activate: (api: ExtensionApi) => void | Promise<void>
  deactivate?: () => void | Promise<void>
  dispose?: () => void | Promise<void>
  settings?: React.ComponentType
  /** Settings that Amby draws and saves itself, shown above `settings`. */
  settingFields?: readonly PluginSettingField[]
  /** Optional language → bundle map used when rendering `settings` outside an active workspace. */
  resources?: Readonly<Record<string, Record<string, unknown>>>
}
