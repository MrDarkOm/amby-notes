import type React from "react"
import type { Extension as CodeMirrorExtension } from "@codemirror/state"
import type { AnyExtension, Editor as TiptapEditorInstance } from "@tiptap/core"
import type { TFunction } from "i18next"
import type { PathChange, TreeItem } from "@/lib/storage"
import type { EditorFrameProps, NoteTrailProps, PageFocusTabs } from "./editor-types"
import type { ActionDef, PanelDef, PanelId, PanelRenderProps } from "./panel-types"
import type { Tab, TabKind, TabTarget } from "./tab-types"
import type { ModuleManifest, ModulePermission } from "../types"
import type { PluginAiApi } from "./plugin-ai"
import type { PluginCommand } from "./plugin-commands"
import type { PluginEditorApi } from "./editor-targets"
import type { PluginEventMap, PluginEventName } from "./plugin-events"
import type { PluginMenuItem } from "./plugin-menus"
import type { PluginNetworkApi } from "./plugin-network"
import type { PluginAttachmentsApi, PluginNotesApi } from "./plugin-notes"
import type { PluginPackageApi } from "./plugin-package"
import type { PluginSecretsApi } from "./plugin-secrets"
import type { PluginPanel, PluginTab, PluginTabOpenOptions } from "./plugin-surfaces"
import type { PluginSettingField, PluginSettingsApi } from "./plugin-settings"
import { PluginApiError } from "./plugin-error"

export const AMBY_SDK_VERSION = "0.1.0"

export interface ModuleHostContext {
  moduleId: string
  vault: string | null
  isSafeMode: boolean
}

export class SecurityPermissionError extends PluginApiError {
  constructor(
    public readonly permission: ModulePermission,
    public readonly moduleId: string,
  ) {
    super(
      "permissionDenied",
      `Permission denied: Module "${moduleId}" does not have "${permission}" permission.`,
    )
    this.name = "SecurityPermissionError"
  }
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

// ── Tree decoration contributions ──────────────────────────────────────────────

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
  /** Lower sortGroup renders earlier among siblings; omitted defaults to 0. */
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
  /** Optional reactive subscription so the tree re-computes when provider state changes. */
  subscribe?: (listener: () => void) => () => void
  /** Per-item decoration (icon, label, hidden, sortGroup, extraChildren, contextMenuItems). */
  decorateItem?: (
    item: TreeItem,
    ctx: TreeDecorationContext,
  ) => TreeItemDecoration | null | undefined
  /** Optional whole-tree transformation pass for indexed providers. */
  decorateTree?: (items: TreeItem[], ctx: TreeDecorationContext) => TreeItem[]
  /** Optional tree selection intercept. Return true to consume selection. */
  onSelectItem?: (item: TreeItem, ctx: TreeItemSelectContext) => boolean
  /** Optional temporary reveal target (e.g. "Show in tree" revealing a hidden folder). */
  getRevealTarget?: (vault: string | null) => { folderId: string } | null
  clearRevealTarget?: (vault: string | null) => void
}

// ── Panel contributions (files-panel views, create modal, empty tab) ───────────

/**
 * @deprecated The file panel no longer shows contributed views or a header toggle for them.
 * Still accepted so existing plugins load; contribute a dock panel instead.
 */
export interface FilesPanelViewContribution {
  /** View identifier stored in `panel-sections-store.view`. */
  id: string
  /** i18n key for the files-panel header title while this view is active. */
  titleKey: string
  /** i18n key for the header toggle button tooltip/label when switching into this view. */
  openLabelKey: string
  /** i18n key for the header toggle button tooltip/label when returning to files (default: filesPanel.viewFiles). */
  closeLabelKey?: string
  /** Header toggle button icon shown when the view is inactive. */
  icon: React.ComponentType<{ className?: string }>
  /** Whether this alternate view and its header button are currently available. */
  isVisible?: () => boolean
  /** Optional reactive subscription for visibility or search changes. */
  subscribe?: (listener: () => void) => () => void
  /** Syncs the files-panel search bar value into this view. */
  onSearchChange?: (query: string) => void
  /** Reads the view's current search string so clearing it also clears the files-panel input. */
  getSearch?: () => string
  render: (props: PanelRenderProps) => React.ReactNode
}

export interface CreateSectionOption {
  id: string
  /** Optional `data-new-item` attribute value. */
  dataId?: string
  icon: React.ComponentType<{ className?: string }>
  title: string
  hint?: string
  /** When matching a key in `dropdownGroups`, this option collapses into that dropdown tile. */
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

// ── Tab kind / surface & link handler contributions ────────────────────────────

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
  /** True when tabs of this kind do not load a note/canvas file from disk. */
  isVirtual?: boolean
  /** Resolve a tab history entry `fileId` back to a `TabTarget` for Back/Forward navigation. */
  resolveHistoryTarget?: (fileId: string, t: TFunction) => TabTarget | null
  /** Resolve a link or URI handled by this plugin into a `TabTarget`. */
  resolveLinkTarget?: (target: string, t: TFunction) => TabTarget | null
  /** Compute header-tab icon metadata for a tab of this kind. */
  getTabIcon?: (tab: Tab) => TabHeaderIcon | null
  /** Optional reactive subscription so header tabs refresh when plugin state changes. */
  subscribe?: (listener: () => void) => () => void
  render: (host: TabRenderHost) => React.ReactNode
}

// ── Editor extension & note-side decoration contributions ──────────────────────

export interface NoteProviderProps {
  noteId: string | null
  children: React.ReactNode
}

export interface EditorExtensionContribution {
  id: string
  /** Static Tiptap extensions added to the rich-text editor while active. */
  tiptapExtensions?: AnyExtension[]
  /** React bridge mounted inside TiptapEditor to attach/detach dynamic ProseMirror plugins. */
  TiptapPluginBridge?: React.ComponentType<{ editor: TiptapEditorInstance }>
  /** CodeMirror extensions added to the source editor while active. */
  codeMirrorExtensions?: CodeMirrorExtension[]
  /**
   * Optional React context provider for a mounted note. Context only: the editor is not rendered
   * inside it (it stays mounted while plugins come and go), so `children` is not the editor, and
   * any DOM the provider renders next to `children` is not shown (it lives in a hidden
   * container). The frame, trail and editor bridges of every plugin do render inside the
   * providers, so they see the contexts provided here.
   */
  NoteProvider?: React.ComponentType<NoteProviderProps>
  /**
   * Optional frame around the note editor body (e.g. dossier header/aside). The editor is
   * placed inside the `children` it receives. React events of the editor do not bubble through
   * the frame's own elements (the editor is rendered elsewhere in the React tree); the DOM
   * nesting is unchanged, so use native listeners on frame elements to observe editor events.
   */
  EditorFrame?: React.ComponentType<EditorFrameProps>
  /** Optional breadcrumb trail override for the note header. */
  NoteTrail?: React.ComponentType<NoteTrailProps>
  /** Optional database property IDs to hide from the note InfoPanel for a given database. */
  getHiddenDatabasePropertyIds?: (databaseId: string) => readonly string[]
  /** Optional reactive subscription for dynamic editor/property metadata changes. */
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

// ── System dictation ──────────────────────────────────────────────────────────

export interface PluginDictationApi {
  /** Whether this system has dictation Amby can start (macOS). */
  isAvailable: () => boolean
  /** Starts the system's dictation into the focused field. Amby receives no audio. */
  start: () => Promise<"started" | "unsupported" | "failed">
}

// ── Workspace event contributions ──────────────────────────────────────────────

export type PathsMovedListener = (vault: string, changes: PathChange[]) => void

// ── Extension API ──────────────────────────────────────────────────────────────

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

export interface PluginWriteOptions {
  /**
   * The revision (`getFileRevision`) the new contents were made from. When the file has another one
   * by now, nothing is written and the promise rejects with an error named `FileRevisionConflictError`.
   */
  expectedRevision?: string
}

export interface ExtensionApi {
  context: ModuleHostContext
  /** @deprecated Permissions are not checked: always true. */
  hasPermission: (permission: ModulePermission) => boolean
  /** @deprecated Permissions are not checked: does nothing. */
  requirePermission: (permission: ModulePermission) => void
  /** Whether a capability works in this version and on this system. */
  supports: (capability: PluginCapability) => boolean

  // Vault file operations (confined to the current vault)
  readFile: (relPath: string) => Promise<string>
  /** The revision of a file; an empty string when there is no file. Take it before `readFile`. */
  getFileRevision: (relPath: string) => Promise<string>
  /** Writes the file and resolves to its new revision. */
  writeFile: (relPath: string, contents: string, options?: PluginWriteOptions) => Promise<string>

  // Plugin-scoped localization resources (registered under namespace `context.moduleId`)
  i18n: {
    addResources: (lang: string, bundle: Record<string, unknown>) => void
  }

  // Contribution registries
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
  /** Before an automatic update, reject if this instance has unsaved work. */
  prepareDeactivate?: () => void | Promise<void>
  deactivate?: () => void | Promise<void>
  dispose?: () => void | Promise<void>
  /** Optional settings component contributed by a plugin, rendered in Settings → Plugins. */
  settings?: React.ComponentType
  /** Settings that Amby draws and saves itself, shown above `settings`. */
  settingFields?: readonly PluginSettingField[]
  /** Optional language → bundle map used when rendering `settings` outside an active workspace. */
  resources?: Readonly<Record<string, Record<string, unknown>>>
}
