/**
 * `@amby/plugin-api` — Public runtime and TypeScript contract for Amby Notes plugins.
 *
 * Plugins import only `@amby/plugin-api` (plus `@amby/plugin-api/testing` in tests),
 * React, third-party npm packages, and their own files. At runtime, the Amby host
 * provides the implementation of every value exported below through the shared-module
 * registry under `"@amby/plugin-api"`.
 */

import * as React from "react"
import type { Node as ProseMirrorNode } from "@tiptap/pm/model"
import type { Plugin as PmPlugin, PluginKey as PmPluginKey } from "@tiptap/pm/state"
import type { Decoration as PmDecoration, DecorationSet as PmDecorationSet } from "@tiptap/pm/view"
import type { TFunction } from "i18next"

import { getHostExport } from "./runtime-bridge"

export const PluginRoot = (props: { pluginId: string; children: React.ReactNode }) =>
  React.createElement(getHostExport<React.ComponentType<typeof props>>("PluginRoot"), props)

export function usePluginPortalContainer(): HTMLElement | null {
  return getHostExport<() => HTMLElement | null>("usePluginPortalContainer")()
}
import type { PageMenuItem, PluginAiErrorCode, PluginApiErrorCode } from "./extension"
import type { PluginI18nTools, PluginTranslationResult } from "./i18n"
import type {
  AddStoryLinksRequest,
  AddTextStatusRequest,
  AddedStoryLinks,
  AddedTextStatus,
  RestoreStoryFileRequest,
  RestoredStoryFile,
  StoryRestorePreview,
  CompleteWorkshopRequest,
  CompletedWorkshop,
  CreateDatabasePropertyRequest,
  CreateStoryRequest,
  CreateTextPageRequest,
  CreateWorkshopEntityRequest,
  CreateWorkshopSectionRequest,
  CreatedDatabaseProperty,
  CreatedStory,
  CreatedTextPage,
  CreatedWorkshop,
  CreatedWorkshopEntity,
  CreatedWorkshopSectionResult,
  DatabaseNoteContext,
  DatabaseOperationErrorConstructor,
  DatabasePropertySummary,
  DatabaseQueryRequest,
  DatabaseQueryResult,
  DatabaseValueBatchRequest,
  DatabaseValueBatchResult,
  DatabaseViewDocument,
  DatabaseViewMutationResult,
  DatabaseViewRequest,
  DeleteMode,
  DossierTemplate,
  EnsurePlotLinksRequest,
  EnsuredPlotLinks,
  FsMutationResult,
  ImportDatabaseAssetRequest,
  ImportedDatabaseAsset,
  InitWorkshopRequest,
  MoveTextPageRequest,
  MovedTextPage,
  NoteProperties,
  NoteReadOutcome,
  NoteReference,
  NotebookCatalog,
  PathChange,
  ProjectCatalog,
  ProjectOperationErrorConstructor,
  RemoveWorkshopSectionRequest,
  RemovedWorkshopSection,
  RenameDatabaseRequest,
  RenamedDatabase,
  ReorderWorkshopSectionsRequest,
  ReorderedWorkshopSections,
  ResolveDatabaseAssetPathsRequest,
  ResolvedDatabaseAssetPaths,
  SearchResult,
  TextPageStat,
  UpdateDatabaseRelationValueRequest,
  UpdateDatabaseRelationValueResult,
  UpdateDatabaseViewConfigRequest,
  UpdateDossierTemplateRequest,
  UpdateTextLevelsRequest,
  UpdateWorkshopRequest,
  UpdatedDossierTemplate,
  UpdatedTextLevels,
  UpdatedWorkshop,
  WorkshopImportRequest,
  WorkshopImportResult,
  WriteNoteOptions,
  WriteNoteOutcome,
} from "./storage"
import type {
  AmbySelectProps,
  BadgeProps,
  CheckboxProps,
  DialogLayerProps,
  EmptyStateProps,
  IconButtonProps,
  MenuItemProps,
  MenuLabelProps,
  MenuSurfaceProps,
  SeparatorProps,
  SpinnerProps,
  ButtonProps,
  ContextMenuCheckboxItemProps,
  ContextMenuProps,
  ContextMenuTriggerProps,
  CoverResolver,
  DatabaseCellProps,
  DialogContentProps,
  DialogProps,
  DisplayProperty,
  DropdownMenuContentProps,
  DropdownMenuItemProps,
  DropdownMenuLabelProps,
  DropdownMenuProps,
  DropdownMenuSubProps,
  DropdownMenuSubTriggerProps,
  DropdownMenuTriggerProps,
  FoldProps,
  FormatOptions,
  GalleryCoverProps,
  GalleryPreview,
  IconPickerButtonProps,
  IconValueProps,
  InputProps,
  MotionSpinnerProps,
  NoticeLineProps,
  NotePickerProps,
  PageFloatingBarProps,
  PageHeaderBarProps,
  PanelHeaderProps,
  PanelSearchProps,
  PanelSectionHeadingProps,
  PopoverContentProps,
  PopoverProps,
  PopoverTriggerProps,
  PropertyValueProps,
  SettingsRowProps,
  SwitchProps,
  ToolbarButtonProps,
  TreeIconProps,
} from "./ui"
import type {
  ContentWidth,
  DatabaseStoreState,
  DocStoreState,
  HeadingHintsMap,
  HostEvent,
  MarkdownParserLike,
  MotionTransitions,
  NotePageAboveRenderer,
  OptionDraft,
  PanelSectionsStoreState,
  PluginLogger,
  RowDropPlacement,
  SettingsPatch,
  SettingsStoreState,
  SketchFile,
  SketchScene,
  SketchTemplate,
  StoreHook,
  UnlistenFn,
  ViewSettings,
  ViewStateStoreState,
  WorkspaceConfig,
} from "./workspace"

// ── Re-export all public types & API version constant ──────────────────────────

export { PLUGIN_API_VERSION } from "./extension"
export type * from "./extension"
export type * from "./i18n"
export type * from "./storage"
export type * from "./ui"
export type * from "./workspace"

// ── Errors & operation notices ─────────────────────────────────────────────────

export interface ShownErrorLike extends Error {
  readonly name: string
}

export interface ShownErrorConstructor {
  new (text: string): ShownErrorLike
  readonly prototype: ShownErrorLike
}

// A class target has a fixed prototype. A bound constructor has no own
// prototype, so the proxy can expose the host prototype for instanceof.
function hostError<T extends new (...args: never[]) => Error>(name: string): T {
  const target = class extends Error {}.bind(null)
  return new Proxy(target, {
    construct(_target, args, newTarget) {
      return Reflect.construct(getHostExport<T>(name), args, newTarget)
    },
    get(_target, prop) {
      return Reflect.get(getHostExport<T>(name), prop)
    },
  }) as unknown as T
}

export const ShownError = hostError<ShownErrorConstructor>("ShownError")
export const ProjectOperationError =
  hostError<ProjectOperationErrorConstructor>("ProjectOperationError")
export const DatabaseOperationError =
  hostError<DatabaseOperationErrorConstructor>("DatabaseOperationError")

export interface PluginApiErrorLike extends Error {
  readonly code: PluginApiErrorCode | PluginAiErrorCode
}

export interface PluginApiErrorConstructor {
  new (code: PluginApiErrorCode, message: string): PluginApiErrorLike
  readonly prototype: PluginApiErrorLike
}

/** What the plugin API throws. Branch on `code`. */
export const PluginApiError = hostError<PluginApiErrorConstructor>("PluginApiError")

export interface PluginAiErrorLike extends Error {
  readonly code: PluginAiErrorCode
}

export interface PluginAiErrorConstructor {
  new (code: PluginAiErrorCode, message: string): PluginAiErrorLike
  readonly prototype: PluginAiErrorLike
}

/** What `api.ai` rejects with: `message` is localized text, `code` is stable. */
export const PluginAiError = hostError<PluginAiErrorConstructor>("PluginAiError")

export function operationErrorText(error: unknown, t?: TFunction): string {
  return getHostExport<typeof operationErrorText>("operationErrorText")(error, t)
}

export function projectErrorText(t: TFunction, error: unknown): string {
  return getHostExport<typeof projectErrorText>("projectErrorText")(t, error)
}

export function reportOperationError(error: unknown): string {
  return getHostExport<typeof reportOperationError>("reportOperationError")(error)
}

// ── Storage facade (narrow set of operations plugins call) ─────────────────────

export function isTauri(): boolean {
  return getHostExport<typeof isTauri>("isTauri")()
}

export function openVault(): Promise<string | null> {
  return getHostExport<typeof openVault>("openVault")()
}

export function readNote(vaultPath: string, noteId: string): Promise<NoteReadOutcome> {
  return getHostExport<typeof readNote>("readNote")(vaultPath, noteId)
}

export function writeNote(
  vaultPath: string,
  noteId: string,
  content: string,
  expectedGeneration: number | null,
  expectedRevision: string,
  originWindow: string,
  operationId?: string,
  options?: WriteNoteOptions,
): Promise<WriteNoteOutcome> {
  return getHostExport<typeof writeNote>("writeNote")(
    vaultPath,
    noteId,
    content,
    expectedGeneration,
    expectedRevision,
    originWindow,
    operationId,
    options,
  )
}

export function createFolder(vaultPath: string, name: string): Promise<string> {
  return getHostExport<typeof createFolder>("createFolder")(vaultPath, name)
}

export function deleteItem(
  vaultPath: string,
  path: string,
  mode?: DeleteMode,
): Promise<FsMutationResult> {
  return getHostExport<typeof deleteItem>("deleteItem")(vaultPath, path, mode)
}

export function searchNotes(query: string): Promise<SearchResult[]> {
  return getHostExport<typeof searchNotes>("searchNotes")(query)
}

export function getNoteProperties(vaultPath: string, noteId: string): Promise<NoteProperties> {
  return getHostExport<typeof getNoteProperties>("getNoteProperties")(vaultPath, noteId)
}

export function listNoteReferences(noteId: string): Promise<NoteReference[]> {
  return getHostExport<typeof listNoteReferences>("listNoteReferences")(noteId)
}

export function pickAssetFile(imagesOnly: boolean): Promise<string | null> {
  return getHostExport<typeof pickAssetFile>("pickAssetFile")(imagesOnly)
}

export function exportTextFile(contents: string, defaultName: string): Promise<string | null> {
  return getHostExport<typeof exportTextFile>("exportTextFile")(contents, defaultName)
}

// Database storage operations

export function getDatabaseNoteContext(noteId: string): Promise<DatabaseNoteContext | null> {
  return getHostExport<typeof getDatabaseNoteContext>("getDatabaseNoteContext")(noteId)
}

export function getDatabaseView(request: DatabaseViewRequest): Promise<DatabaseViewDocument> {
  return getHostExport<typeof getDatabaseView>("getDatabaseView")(request)
}

export function queryDatabase(request: DatabaseQueryRequest): Promise<DatabaseQueryResult> {
  return getHostExport<typeof queryDatabase>("queryDatabase")(request)
}

export function applyDatabaseValueBatch(
  request: DatabaseValueBatchRequest,
): Promise<DatabaseValueBatchResult> {
  return getHostExport<typeof applyDatabaseValueBatch>("applyDatabaseValueBatch")(request)
}

export function updateDatabaseRelationValue(
  request: UpdateDatabaseRelationValueRequest,
): Promise<UpdateDatabaseRelationValueResult> {
  return getHostExport<typeof updateDatabaseRelationValue>("updateDatabaseRelationValue")(request)
}

export function updateDatabaseViewConfig(
  request: UpdateDatabaseViewConfigRequest,
): Promise<DatabaseViewMutationResult> {
  return getHostExport<typeof updateDatabaseViewConfig>("updateDatabaseViewConfig")(request)
}

export function createDatabaseProperty(
  request: CreateDatabasePropertyRequest,
): Promise<CreatedDatabaseProperty> {
  return getHostExport<typeof createDatabaseProperty>("createDatabaseProperty")(request)
}

export function renameDatabase(request: RenameDatabaseRequest): Promise<RenamedDatabase> {
  return getHostExport<typeof renameDatabase>("renameDatabase")(request)
}

export function importDatabaseAsset(
  request: ImportDatabaseAssetRequest,
): Promise<ImportedDatabaseAsset> {
  return getHostExport<typeof importDatabaseAsset>("importDatabaseAsset")(request)
}

export function resolveDatabaseAssetPaths(
  request: ResolveDatabaseAssetPathsRequest,
): Promise<ResolvedDatabaseAssetPaths> {
  return getHostExport<typeof resolveDatabaseAssetPaths>("resolveDatabaseAssetPaths")(request)
}

// Workshop / project storage operations

export function listProjects(): Promise<ProjectCatalog> {
  return getHostExport<typeof listProjects>("listProjects")()
}

export function refreshProjects(expectedGeneration: number): Promise<ProjectCatalog> {
  return getHostExport<typeof refreshProjects>("refreshProjects")(expectedGeneration)
}

export function initWorkshop(request: InitWorkshopRequest): Promise<CreatedWorkshop> {
  return getHostExport<typeof initWorkshop>("initWorkshop")(request)
}

export function completeWorkshop(request: CompleteWorkshopRequest): Promise<CompletedWorkshop> {
  return getHostExport<typeof completeWorkshop>("completeWorkshop")(request)
}

export function updateWorkshop(request: UpdateWorkshopRequest): Promise<UpdatedWorkshop> {
  return getHostExport<typeof updateWorkshop>("updateWorkshop")(request)
}

export function resolveWorkshopFolder(pickedPath: string): Promise<string> {
  return getHostExport<typeof resolveWorkshopFolder>("resolveWorkshopFolder")(pickedPath)
}

export function createStory(request: CreateStoryRequest): Promise<CreatedStory> {
  return getHostExport<typeof createStory>("createStory")(request)
}

export function createWorkshopSection(
  request: CreateWorkshopSectionRequest,
): Promise<CreatedWorkshopSectionResult> {
  return getHostExport<typeof createWorkshopSection>("createWorkshopSection")(request)
}

export function removeWorkshopSection(
  request: RemoveWorkshopSectionRequest,
): Promise<RemovedWorkshopSection> {
  return getHostExport<typeof removeWorkshopSection>("removeWorkshopSection")(request)
}

export function reorderWorkshopSections(
  request: ReorderWorkshopSectionsRequest,
): Promise<ReorderedWorkshopSections> {
  return getHostExport<typeof reorderWorkshopSections>("reorderWorkshopSections")(request)
}

export function updateTextLevels(request: UpdateTextLevelsRequest): Promise<UpdatedTextLevels> {
  return getHostExport<typeof updateTextLevels>("updateTextLevels")(request)
}

export function addTextStatus(request: AddTextStatusRequest): Promise<AddedTextStatus> {
  return getHostExport<typeof addTextStatus>("addTextStatus")(request)
}

export function previewStoryRestore(
  expectedGeneration: number,
  folderPath: string,
): Promise<StoryRestorePreview> {
  return getHostExport<typeof previewStoryRestore>("previewStoryRestore")(
    expectedGeneration,
    folderPath,
  )
}

export function restoreStoryFile(request: RestoreStoryFileRequest): Promise<RestoredStoryFile> {
  return getHostExport<typeof restoreStoryFile>("restoreStoryFile")(request)
}

export function addStoryLinks(request: AddStoryLinksRequest): Promise<AddedStoryLinks> {
  return getHostExport<typeof addStoryLinks>("addStoryLinks")(request)
}

export function ensurePlotLinks(request: EnsurePlotLinksRequest): Promise<EnsuredPlotLinks> {
  return getHostExport<typeof ensurePlotLinks>("ensurePlotLinks")(request)
}

export function createTextPage(request: CreateTextPageRequest): Promise<CreatedTextPage> {
  return getHostExport<typeof createTextPage>("createTextPage")(request)
}

export function moveTextPage(request: MoveTextPageRequest): Promise<MovedTextPage> {
  return getHostExport<typeof moveTextPage>("moveTextPage")(request)
}

export function createWorkshopEntity(
  request: CreateWorkshopEntityRequest,
): Promise<CreatedWorkshopEntity> {
  return getHostExport<typeof createWorkshopEntity>("createWorkshopEntity")(request)
}

export function listTextStats(databaseId: string): Promise<TextPageStat[]> {
  return getHostExport<typeof listTextStats>("listTextStats")(databaseId)
}

export function listNotebooks(databaseId: string): Promise<NotebookCatalog> {
  return getHostExport<typeof listNotebooks>("listNotebooks")(databaseId)
}

export function getDossierTemplate(databaseId: string): Promise<DossierTemplate> {
  return getHostExport<typeof getDossierTemplate>("getDossierTemplate")(databaseId)
}

export function updateDossierTemplate(
  request: UpdateDossierTemplateRequest,
): Promise<UpdatedDossierTemplate> {
  return getHostExport<typeof updateDossierTemplate>("updateDossierTemplate")(request)
}

export function workshopImport(request: WorkshopImportRequest): Promise<WorkshopImportResult> {
  return getHostExport<typeof workshopImport>("workshopImport")(request)
}

// ── i18n (plugin-scoped namespaces with host fallback) ─────────────────────────

export function useT(namespace: string): PluginTranslationResult {
  return getHostExport<typeof useT>("useT")(namespace)
}

export function getT(namespace: string): TFunction {
  return getHostExport<typeof getT>("getT")(namespace)
}

export function createPluginI18n(namespace: string): PluginI18nTools {
  return getHostExport<typeof createPluginI18n>("createPluginI18n")(namespace)
}

export function getLanguage(): string {
  return getHostExport<typeof getLanguage>("getLanguage")()
}

export function onLanguageChange(listener: (lang: string) => void): () => void {
  return getHostExport<typeof onLanguageChange>("onLanguageChange")(listener)
}

// ── Utilities, keyboard, logger, events, motion, themes ────────────────────────

export function cn(...inputs: unknown[]): string {
  return getHostExport<typeof cn>("cn")(...inputs)
}

export function isEnterKey(event: {
  key: string
  keyCode?: number
  isComposing?: boolean
  nativeEvent?: { isComposing?: boolean; keyCode?: number }
}): boolean {
  return getHostExport<typeof isEnterKey>("isEnterKey")(event)
}

export function adoptAsyncDisposer(
  registration: Promise<(() => void) | undefined>,
  onError?: (error: unknown) => void,
): () => void {
  return getHostExport<typeof adoptAsyncDisposer>("adoptAsyncDisposer")(registration, onError)
}

export const logger: PluginLogger = {
  debug: (event, data) => getHostExport<PluginLogger>("logger").debug(event, data),
  info: (event, data) => getHostExport<PluginLogger>("logger").info(event, data),
  warn: (event, data) => getHostExport<PluginLogger>("logger").warn(event, data),
  error: (event, data) => getHostExport<PluginLogger>("logger").error(event, data),
}

export function listenEvent<T = unknown>(
  event: string,
  handler: (event: HostEvent<T>) => void,
): Promise<UnlistenFn> {
  return getHostExport<typeof listenEvent>("listenEvent")<T>(event, handler)
}

export function emitEvent(event: string, payload?: unknown): Promise<void> {
  return getHostExport<typeof emitEvent>("emitEvent")(event, payload)
}

export const motionTransitions: MotionTransitions = new Proxy({} as MotionTransitions, {
  get(_target, prop) {
    return Reflect.get(getHostExport<MotionTransitions>("motionTransitions"), prop)
  },
})

export const EDITOR_CONTENT_WIDTH: Readonly<Record<ContentWidth, string>> = new Proxy(
  {} as Record<ContentWidth, string>,
  {
    get(_target, prop) {
      return Reflect.get(getHostExport<Record<ContentWidth, string>>("EDITOR_CONTENT_WIDTH"), prop)
    },
  },
)

export const ARC_COLORS: readonly string[] = new Proxy([] as string[], {
  get(_target, prop) {
    return Reflect.get(getHostExport<readonly string[]>("ARC_COLORS"), prop)
  },
})

// ── ProseMirror runtime (shared host instances) ────────────────────────────────

export const ProseMirrorPlugin = new Proxy(
  function ProseMirrorPluginPlaceholder() {} as unknown as typeof PmPlugin,
  {
    construct(_target, args) {
      const Ctor = getHostExport<typeof PmPlugin>("ProseMirrorPlugin")
      return new Ctor(...(args as ConstructorParameters<typeof PmPlugin>))
    },
    get(_target, prop) {
      return Reflect.get(getHostExport<object>("ProseMirrorPlugin"), prop)
    },
  },
)

export const ProseMirrorPluginKey = new Proxy(
  function ProseMirrorPluginKeyPlaceholder() {} as unknown as typeof PmPluginKey,
  {
    construct(_target, args) {
      const Ctor = getHostExport<typeof PmPluginKey>("ProseMirrorPluginKey")
      return new Ctor(...(args as ConstructorParameters<typeof PmPluginKey>))
    },
    get(_target, prop) {
      return Reflect.get(getHostExport<object>("ProseMirrorPluginKey"), prop)
    },
  },
)

export type ProseMirrorDecoration = PmDecoration
export type ProseMirrorDecorationSet = PmDecorationSet

export const ProseMirrorDecoration = new Proxy({} as typeof PmDecoration, {
  get(_target, prop) {
    return Reflect.get(getHostExport<object>("ProseMirrorDecoration"), prop)
  },
})

export const ProseMirrorDecorationSet = new Proxy({} as typeof PmDecorationSet, {
  get(_target, prop) {
    return Reflect.get(getHostExport<object>("ProseMirrorDecorationSet"), prop)
  },
})

// ── UI kit components ──────────────────────────────────────────────────────────

function hostComponent<Props extends object>(name: string): React.ComponentType<Props> {
  const Component = ((props: Props) => {
    const Impl = getHostExport<React.ComponentType<Props>>(name)
    return React.createElement(Impl, props)
  }) as React.ComponentType<Props>
  Component.displayName = `AmbyPluginApi(${name})`
  return Component
}

export const Button = hostComponent<ButtonProps>("Button")
export const IconButton = hostComponent<IconButtonProps>("IconButton")
export const MenuSurface = hostComponent<MenuSurfaceProps>("MenuSurface")
export const MenuItem = hostComponent<MenuItemProps>("MenuItem")
export const MenuLabel = hostComponent<MenuLabelProps>("MenuLabel")
export const MenuSeparator = hostComponent<React.ComponentProps<"div">>("MenuSeparator")
export const Badge = hostComponent<BadgeProps>("Badge")
export const Chip = hostComponent<React.ComponentProps<"button">>("Chip")
export const Kbd = hostComponent<React.ComponentProps<"kbd">>("Kbd")
export const Panel = hostComponent<React.ComponentProps<"div">>("Panel")
export const Card = hostComponent<React.ComponentProps<"div">>("Card")
export const ListRow = hostComponent<React.ComponentProps<"div">>("ListRow")
export const EmptyState = hostComponent<EmptyStateProps>("EmptyState")
export const Spinner = hostComponent<SpinnerProps>("Spinner")
export const Skeleton = hostComponent<React.ComponentProps<"div">>("Skeleton")
export const Separator = hostComponent<SeparatorProps>("Separator")
export const Textarea = hostComponent<React.ComponentProps<"textarea">>("Textarea")
export const Checkbox = hostComponent<CheckboxProps>("Checkbox")
export const DialogLayer = hostComponent<DialogLayerProps>("DialogLayer")
export const Input = hostComponent<InputProps>("Input")
export const Switch = hostComponent<SwitchProps>("Switch")
export const Fold = hostComponent<FoldProps>("Fold")
export const AmbySelect = hostComponent<AmbySelectProps>("AmbySelect")

export const Popover = hostComponent<PopoverProps>("Popover")
export const PopoverTrigger = hostComponent<PopoverTriggerProps>("PopoverTrigger")
export const PopoverContent = hostComponent<PopoverContentProps>("PopoverContent")
export const ToolbarButton = hostComponent<ToolbarButtonProps>("ToolbarButton")
export const Dialog = hostComponent<DialogProps>("Dialog")
export const DialogContent = hostComponent<DialogContentProps>("DialogContent")
export const DialogHeader = hostComponent<React.HTMLAttributes<HTMLDivElement>>("DialogHeader")
export const DialogFooter = hostComponent<React.HTMLAttributes<HTMLDivElement>>("DialogFooter")
export const DialogTitle = hostComponent<React.HTMLAttributes<HTMLHeadingElement>>("DialogTitle")
export const DialogDescription =
  hostComponent<React.HTMLAttributes<HTMLParagraphElement>>("DialogDescription")

export const DropdownMenu = hostComponent<DropdownMenuProps>("DropdownMenu")
export const DropdownMenuTrigger = hostComponent<DropdownMenuTriggerProps>("DropdownMenuTrigger")
export const DropdownMenuContent = hostComponent<DropdownMenuContentProps>("DropdownMenuContent")
export const DropdownMenuItem = hostComponent<DropdownMenuItemProps>("DropdownMenuItem")
export const DropdownMenuLabel = hostComponent<DropdownMenuLabelProps>("DropdownMenuLabel")
export const DropdownMenuSeparator =
  hostComponent<React.HTMLAttributes<HTMLDivElement>>("DropdownMenuSeparator")
export const DropdownMenuSub = hostComponent<DropdownMenuSubProps>("DropdownMenuSub")
export const DropdownMenuSubTrigger =
  hostComponent<DropdownMenuSubTriggerProps>("DropdownMenuSubTrigger")
export const DropdownMenuSubContent =
  hostComponent<DropdownMenuContentProps>("DropdownMenuSubContent")

export const ContextMenu = hostComponent<ContextMenuProps>("ContextMenu")
export const ContextMenuTrigger = hostComponent<ContextMenuTriggerProps>("ContextMenuTrigger")
export const ContextMenuContent = hostComponent<DropdownMenuContentProps>("ContextMenuContent")
export const ContextMenuItem = hostComponent<DropdownMenuItemProps>("ContextMenuItem")
export const ContextMenuCheckboxItem =
  hostComponent<ContextMenuCheckboxItemProps>("ContextMenuCheckboxItem")
export const ContextMenuLabel = hostComponent<DropdownMenuLabelProps>("ContextMenuLabel")
export const ContextMenuSeparator =
  hostComponent<React.HTMLAttributes<HTMLDivElement>>("ContextMenuSeparator")
export const ContextMenuSub = hostComponent<DropdownMenuSubProps>("ContextMenuSub")
export const ContextMenuSubTrigger =
  hostComponent<DropdownMenuSubTriggerProps>("ContextMenuSubTrigger")
export const ContextMenuSubContent =
  hostComponent<DropdownMenuContentProps>("ContextMenuSubContent")

export const NoticeLine = hostComponent<NoticeLineProps>("NoticeLine")
export const MotionSpinner = hostComponent<MotionSpinnerProps>("MotionSpinner")

// ── Workspace chrome, settings, icons, and database UI ─────────────────────────

export const PageHeaderBar = hostComponent<PageHeaderBarProps>("PageHeaderBar")
export const PageFloatingBar = hostComponent<PageFloatingBarProps>("PageFloatingBar")
export const PanelHeader = hostComponent<PanelHeaderProps>("PanelHeader")
export const PanelSearch = hostComponent<PanelSearchProps>("PanelSearch")
export const PanelSectionHeading = hostComponent<PanelSectionHeadingProps>("PanelSectionHeading")
export const SettingsRow = hostComponent<SettingsRowProps>("SettingsRow")
export const IconValue = hostComponent<IconValueProps>("IconValue")
export const IconPickerButton = hostComponent<IconPickerButtonProps>("IconPickerButton")
export const TreeIcon = hostComponent<TreeIconProps>("TreeIcon")
export const NotePicker = hostComponent<NotePickerProps>("NotePicker")
export const DatabaseCell = hostComponent<DatabaseCellProps>("DatabaseCell")
export const PropertyValue = hostComponent<PropertyValueProps>("PropertyValue")
export const GalleryCover = hostComponent<GalleryCoverProps>("GalleryCover")

export function contentWidthMenuItem(
  t: TFunction,
  current: ContentWidth,
  onChange: (width: ContentWidth) => void,
  disabled?: boolean,
): PageMenuItem {
  return getHostExport<typeof contentWidthMenuItem>("contentWidthMenuItem")(
    t,
    current,
    onChange,
    disabled,
  )
}

export function bottomBarMenuItem(t: TFunction, shown: boolean, disabled?: boolean): PageMenuItem {
  return getHostExport<typeof bottomBarMenuItem>("bottomBarMenuItem")(t, shown, disabled)
}

export function makeIconValue(name: string, color: string): string {
  return getHostExport<typeof makeIconValue>("makeIconValue")(name, color)
}

/** Safe HTML of a short Markdown text for a card: no raw HTML, wiki links as `data-wikilink`. */
export function renderNoteCardHtml(text: string): string {
  return getHostExport<typeof renderNoteCardHtml>("renderNoteCardHtml")(text)
}

/** "Mod+Shift+Z" as people see it: ⌘⇧Z on macOS, Ctrl+Shift+Z elsewhere. */
export function formatShortcut(binding: string): string {
  return getHostExport<typeof formatShortcut>("formatShortcut")(binding)
}

/** The path from the root of the vault, with `/`. A path outside the vault stays as it is. */
export function toRelativeVaultPath(path: string, vault?: string | null): string {
  return getHostExport<typeof toRelativeVaultPath>("toRelativeVaultPath")(path, vault)
}

/** The full path of a file given from the root of the vault. */
export function resolveVaultPath(file: string, vault?: string | null): string {
  return getHostExport<typeof resolveVaultPath>("resolveVaultPath")(file, vault)
}

/** Whether the app is dark now; the component is drawn again when that changes. */
export function useIsDarkTheme(): boolean {
  return getHostExport<typeof useIsDarkTheme>("useIsDarkTheme")()
}

// ── The .excalidraw format ─────────────────────────────────────────────────────

/** Reads a drawing; text that is not one gives an empty drawing. */
export function parseSketch(json: string | null | undefined): SketchFile {
  return getHostExport<typeof parseSketch>("parseSketch")(json)
}

export function serializeSketch(scene: SketchScene): string {
  return getHostExport<typeof serializeSketch>("serializeSketch")(scene)
}

/** What a save must bring back from the file: unknown fields, the background, an Obsidian wrapper. */
export function sketchTemplateOf(
  file: SketchFile,
  defaultBackground: string,
  source?: string,
): SketchTemplate {
  return getHostExport<typeof sketchTemplateOf>("sketchTemplateOf")(file, defaultBackground, source)
}

export function serializeSketchWithTemplate(scene: SketchScene, template: SketchTemplate): string {
  return getHostExport<typeof serializeSketchWithTemplate>("serializeSketchWithTemplate")(
    scene,
    template,
  )
}

export function sketchDisplayBackground(stored: unknown, defaultBackground?: string): unknown {
  return getHostExport<typeof sketchDisplayBackground>("sketchDisplayBackground")(
    stored,
    defaultBackground,
  )
}

export function fileManagerPlace(platform?: string): string {
  return getHostExport<typeof fileManagerPlace>("fileManagerPlace")(platform)
}

export function remapPath(path: string, changes: PathChange[]): string {
  return getHostExport<typeof remapPath>("remapPath")(path, changes)
}

export function formatModified(ts?: number): string {
  return getHostExport<typeof formatModified>("formatModified")(ts)
}

// ── Database helpers & covers ──────────────────────────────────────────────────

export function createCoverResolver(
  resolve: (relativePaths: string[]) => Promise<Array<string | null>>,
  delayMs?: number,
): CoverResolver {
  return getHostExport<typeof createCoverResolver>("createCoverResolver")(resolve, delayMs)
}

export function useCoverResolver(
  databaseId: string | undefined,
  vaultGeneration: number | null,
): CoverResolver {
  return getHostExport<typeof useCoverResolver>("useCoverResolver")(databaseId, vaultGeneration)
}

export function resolveGalleryPreview(valuesJson: string): GalleryPreview {
  return getHostExport<typeof resolveGalleryPreview>("resolveGalleryPreview")(valuesJson)
}

export function cardProperties(
  valuesJson: string,
  properties: DatabasePropertySummary[],
  options?: FormatOptions & { limit?: number; exclude?: string[]; fields?: string[] | null },
): DisplayProperty[] {
  return getHostExport<typeof cardProperties>("cardProperties")(valuesJson, properties, options)
}

export function draftsFromProperty(property: DatabasePropertySummary): OptionDraft[] {
  return getHostExport<typeof draftsFromProperty>("draftsFromProperty")(property)
}

export function moveRowInOrder(
  manualOrder: string[],
  displayedIds: string[],
  movedId: string,
  targetId: string,
  placement: RowDropPlacement,
): string[] | null {
  return getHostExport<typeof moveRowInOrder>("moveRowInOrder")(
    manualOrder,
    displayedIds,
    movedId,
    targetId,
    placement,
  )
}

export function parseViewSettings(configJson: string): ViewSettings {
  return getHostExport<typeof parseViewSettings>("parseViewSettings")(configJson)
}

export function applySettingsPatch(configJson: string, patch: SettingsPatch): string {
  return getHostExport<typeof applySettingsPatch>("applySettingsPatch")(configJson, patch)
}

// ── Editor contexts & Tiptap helpers ───────────────────────────────────────────

function hostContext<T>(name: string): React.Context<T> {
  return new Proxy({} as React.Context<T>, {
    get(_target, prop) {
      return Reflect.get(getHostExport<object>(name), prop)
    },
  })
}

export const HeadingHintsContext = hostContext<HeadingHintsMap>("HeadingHintsContext")
export const NotePageAboveContext = hostContext<NotePageAboveRenderer>("NotePageAboveContext")
export const NotePagesDossierContext = hostContext<boolean>("NotePagesDossierContext")

/**
 * Lets a document editor with a delayed `onChange` publish at once: the host calls `flush` before
 * it saves, switches documents or closes. Returns the unregister function.
 */
export function registerEditorSerialization(participant: { flush: () => void }): () => void {
  return getHostExport<typeof registerEditorSerialization>("registerEditorSerialization")(
    participant,
  )
}

export function assetUrlForAbsolutePath(absolutePath: string): string | null {
  return getHostExport<typeof assetUrlForAbsolutePath>("assetUrlForAbsolutePath")(absolutePath)
}

export function getMarkdownParser(): MarkdownParserLike {
  return getHostExport<typeof getMarkdownParser>("getMarkdownParser")()
}

export function missingHeadingNodes(
  doc: ProseMirrorNode,
  titles: readonly string[],
): ProseMirrorNode[] {
  return getHostExport<typeof missingHeadingNodes>("missingHeadingNodes")(doc, titles)
}

// ── Host workspace stores & config ─────────────────────────────────────────────

function hostStore<State>(name: string): StoreHook<State> {
  const fn = ((selector?: (state: State) => unknown) => {
    const store = getHostExport<StoreHook<State>>(name)
    return selector ? store(selector) : store()
  }) as unknown as StoreHook<State>
  return new Proxy(fn, {
    get(_target, prop) {
      return Reflect.get(getHostExport<object>(name), prop)
    },
  })
}

export const useDatabaseStore = hostStore<DatabaseStoreState>("useDatabaseStore")
export const useDocStore = hostStore<DocStoreState>("useDocStore")
export const useSettingsStore = hostStore<SettingsStoreState>("useSettingsStore")
export const useViewStateStore = hostStore<ViewStateStoreState>("useViewStateStore")
export const usePanelSectionsStore = hostStore<PanelSectionsStoreState>("usePanelSectionsStore")

export function loadWorkspaceConfig(): Promise<WorkspaceConfig> {
  return getHostExport<typeof loadWorkspaceConfig>("loadWorkspaceConfig")()
}

export function saveWorkspaceConfigPatch(patch: Partial<WorkspaceConfig>): Promise<void> {
  return getHostExport<typeof saveWorkspaceConfigPatch>("saveWorkspaceConfigPatch")(patch)
}
