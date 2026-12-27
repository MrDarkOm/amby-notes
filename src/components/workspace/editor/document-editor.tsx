"use client"

import type { RenameOutcome } from "../file-actions/rename-outcome"
import * as React from "react"

import type { EditorHandle } from "../tiptap/constants"
import type { MarkdownSelection } from "../tiptap/markdown-selection"
import {
  restoredViewSelection,
  seedLiveViewSession,
  useViewPositionRecorder,
} from "./use-view-position"
import type { EmptyTabActionContext } from "@/lib/modules/host"
import type { TabTarget } from "../use-tabs-store"
import type { HeaderTab } from "../header-tabs"
import { CLOSE_BLOCK_MENUS_EVENT, CLOSE_EDITOR_MENUS_EVENT } from "../tiptap/floating-menu-events"
import type { TreeItem } from "../sidebar-tree"
import type { NoteProperties } from "@/lib/storage"
import { relativeToVault } from "./document-breadcrumbs-utils"
import { useFilePickerItems } from "./use-file-picker-items"
import { FilePickerModal, LayerConfirmDialog, type LayerKind } from "./document-actions"
import { DocumentHeader, type NoteTrailProps } from "./document-header"
import { EmptyTab } from "./empty-tab"
import { DocumentBody, type EditorFrameProps } from "./document-body"
import { useEditorSurfaceProfile } from "./editor-surface-profile"
import { MobileChromePublisher } from "./mobile-chrome-publisher"
import type { DocumentMenuArgs } from "./document-menu"
import {
  hasMixedLineEndings,
  inspectMarkdownCompatibility,
  type MarkdownCompatibility,
  noteEditingPolicy,
  tooLargeForPhone,
} from "./note-editing-policy"
import { requestSourceRewriteSnapshot } from "../autosave/source-rewrite"
import type { DocumentViewMode, EditorLayer } from "./use-document-view-mode"
import { NoteNotices } from "../note-notices/note-notices"
import { isLeavingVault, useVaultStore } from "../use-vault-store"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { editorSurfaceLeases, type EditorSurface } from "../database/peek/editor-surface-lease"
import { WorkspaceSurfacePortalContext } from "./workspace-surface-context"
import type { ContentWidth } from "../app-config"
import { readNotePagesFlag } from "../tiptap/note-pages"
import type { EditorViewSession } from "./editor-view-session"
import {
  EditorSurfaceContext,
  holdsUnwrittenText,
  unwrittenEditorText,
  useShowsUnwrittenText,
  useUnwrittenEditorText,
} from "../tiptap/editor-serialization-lifecycle"

export interface Document {
  id: string
  title: string
  content: string
  source?: string
  modified: string
  wordCount: number
  path: string
  noteProperties?: NoteProperties
  externallyDeleted?: boolean
}

export interface DocumentEditorProps {
  document: Document | null
  onContentChange?: (content: string, sourceDocumentId: string) => void
  onContentDirty?: (sourceDocumentId: string) => void
  onContentClean?: (sourceDocumentId: string) => void
  onRestoreDeleted?: () => void | Promise<void>
  onBack?: () => void
  onForward?: () => void
  canGoBack?: boolean
  canGoForward?: boolean
  onRenameTitle?: (newName: string) => Promise<RenameOutcome | void> | void
  vault?: string
  isFocusMode?: boolean
  hideNavigation?: boolean
  showHistory?: boolean
  headerLeftControls?: React.ReactNode
  headerTrailingControls?: React.ReactNode
  compactFocusChrome?: boolean
  onToggleFocusMode?: () => void
  focusTabs?: HeaderTab[]
  activeTabKey?: string
  onFocusTabChange?: (key: string) => void
  focusFavorites?: Set<string>
  onFocusToggleFavorite?: (id: string) => void
  onFocusCloseAllTabs?: () => void
  fileIcon?: string
  onNewFile?: () => void
  onNewDatabase?: () => void
  onNewCanvas?: () => void
  onNewSketch?: () => void
  onQuickOpen?: () => void
  /** Context handed to plugin-contributed empty-tab actions. */
  emptyTabActionContext?: EmptyTabActionContext
  /** Creative actions the empty tab offers; absent while the creative module is off. */
  creativeActions?: {
    onNewStory: () => void
    onNewUniverse: () => void
    onOpenWorkshop: () => void
  }
  onOpenVault?: () => void
  onTagClick?: (tag: string) => void
  onWikiLinkClick?: (target: string, options?: { newTab?: boolean }) => void
  resolveWikiLinkTarget?: (target: string) => string | null
  fetchTransclusion?: (target: string) => Promise<string | null>
  activeLayer?: EditorLayer
  onLayerChange?: (layer: EditorLayer) => void
  databasesEnabled?: boolean
  supernotesEnabled?: boolean
  canCreateDatabaseLayer?: boolean
  viewMode?: DocumentViewMode
  onViewModeChange?: (mode: DocumentViewMode) => void
  contentWidth?: ContentWidth
  onContentWidthChange?: (width: ContentWidth) => void
  onFileIconChange?: (emoji: string) => void
  linkedLayers?: { canvas: boolean; sketch: boolean; database: boolean }
  isLocked?: boolean
  onToggleLock?: () => void
  onExportCsv?: () => void
  onExportSqlite?: () => void
  onCopyAgentGuide?: () => void
  onExportImage?: (format: "png" | "jpg") => void
  isFavorite?: boolean
  onToggleFavorite?: () => void
  onOpenInNewTab?: () => void
  onSplitRight?: () => void
  onSplitDown?: () => void
  nestedNotes?: TreeItem[]
  nestedNotesPlacement?: "top" | "bottom" | "hidden"
  onNestedNotesPlacementChange?: (placement: "top" | "bottom" | "hidden") => void
  /** Writes the note's `amby-pages` flag; only the active note's pane can. */
  onNotePagesFlagChange?: (flag: boolean | null) => void
  onOpenNestedNoteInNewTab?: (id: string) => void
  onMoveFile?: (targetFolderId: string | null) => void
  onCreateFolder?: (parentId: string | null, name: string) => void
  onMergeFile?: (targetId: string) => void
  onShowInExplorer?: () => void
  onDeleteFile?: (mode?: "archive") => void
  /** An unfinished recovery holds the page or its database. */
  recoveryHeld?: boolean
  treeItems?: TreeItem[]
  onOpenItem?: (id: string) => void
  onUnlinkLayer?: (layer: LayerKind) => void
  onDeleteLayer?: (layer: LayerKind) => void
  canvasValue?: string
  canvasEnabled?: boolean
  onCanvasChange?: (json: string) => void
  onOpenCanvasNote?: (file: string) => void
  sketchValue?: string
  sketchEnabled?: boolean
  onSketchChange?: (json: string) => void
  onEnableModule?: (moduleId: string) => void
  databaseBody?: React.ReactNode
  editorFrame?: React.ComponentType<EditorFrameProps>
  /** The module's path for a note in the header, in place of its folders (the workshop's). */
  noteTrail?: React.ComponentType<NoteTrailProps>
  onOpenTab?: (target: TabTarget, options?: { newTab?: boolean; inPlace?: boolean }) => void
  onOpenWorkshopPage?: (projectId: string, sectionId?: string) => void
  editorSurfaceOwner?: EditorSurface
  /** Optional content rendered directly below the document title inside the scroll canvas (e.g. database peek properties). */
  afterTitle?: React.ReactNode
  scrollPositionKey?: string
  scrollPosition?: number
  onScrollPositionChange?: (position: number) => void
  onCloseTab?: () => void
  viewSession?: EditorViewSession
}

export function DocumentEditor({
  document,
  onContentChange,
  onContentDirty,
  onContentClean,
  onRestoreDeleted,
  onBack,
  onForward,
  canGoBack = false,
  canGoForward = false,
  onRenameTitle,
  vault,
  isFocusMode = false,
  hideNavigation = false,
  showHistory = true,
  headerLeftControls,
  headerTrailingControls,
  compactFocusChrome = false,
  onToggleFocusMode,
  focusTabs = [],
  activeTabKey,
  onFocusTabChange,
  focusFavorites,
  onFocusToggleFavorite,
  onFocusCloseAllTabs,
  fileIcon,
  onNewFile,
  onNewDatabase,
  onNewCanvas,
  onNewSketch,
  onQuickOpen,
  emptyTabActionContext,
  creativeActions,
  onOpenVault,
  onTagClick,
  onWikiLinkClick,
  resolveWikiLinkTarget,
  fetchTransclusion,
  activeLayer = "editor",
  onLayerChange,
  databasesEnabled = false,
  supernotesEnabled = true,
  canCreateDatabaseLayer = false,
  viewMode = "live",
  onViewModeChange,
  contentWidth = "normal",
  onContentWidthChange,
  onFileIconChange,
  linkedLayers,
  isLocked = false,
  onToggleLock,
  onExportCsv,
  onExportSqlite,
  onCopyAgentGuide,
  onExportImage,
  isFavorite = false,
  onToggleFavorite,
  onOpenInNewTab,
  onSplitRight,
  onSplitDown,
  nestedNotes = [],
  nestedNotesPlacement = "top",
  onNestedNotesPlacementChange,
  onNotePagesFlagChange,
  onOpenNestedNoteInNewTab,
  onMoveFile,
  onCreateFolder,
  onMergeFile,
  onShowInExplorer,
  onDeleteFile,
  recoveryHeld,
  treeItems,
  onOpenItem,
  onUnlinkLayer,
  onDeleteLayer,
  canvasValue,
  canvasEnabled = true,
  onCanvasChange,
  onOpenCanvasNote,
  sketchValue,
  sketchEnabled = true,
  onSketchChange,
  onEnableModule,
  databaseBody,
  editorFrame,
  noteTrail,
  onOpenTab,
  onOpenWorkshopPage,
  editorSurfaceOwner = "document",
  afterTitle,
  scrollPositionKey,
  scrollPosition,
  viewSession,
  onScrollPositionChange,
  onCloseTab,
}: DocumentEditorProps) {
  const [buffer, setBuffer] = React.useState({
    documentId: document?.id,
    upstream: document?.content,
    value: document?.content ?? "",
  })
  // Use the new buffer on the first render after navigation/external reload;
  // never mount a rich editor with the previous document's compatibility result.
  const content =
    buffer.documentId === document?.id && buffer.upstream === document?.content
      ? buffer.value
      : (document?.content ?? "")
  // The store echoes what this editor just emitted back as `document.content`; anything
  // else (opening, reload from disk, restore, conflict resolution) is a new load.
  const isOwnEcho =
    buffer.documentId === document?.id &&
    buffer.upstream !== document?.content &&
    document?.content === buffer.value
  if (buffer.documentId !== document?.id || buffer.upstream !== document?.content) {
    setBuffer({ documentId: document?.id, upstream: document?.content, value: content })
  }
  // Whether Live Preview may be used is decided when a note is loaded, never by the
  // user typing: a space typed at the end of a paragraph must not throw the editor into
  // Source mode. The user leaves Live Preview only by choosing Source themselves.
  const [admission, setAdmission] = React.useState({
    documentId: document?.id,
    content: document?.content ?? "",
    source: document?.source,
    seen: document?.content,
    unlocked: false,
  })
  const loadedAnew =
    admission.documentId !== document?.id || (admission.seen !== document?.content && !isOwnEcho)
  const currentAdmission = loadedAnew
    ? {
        documentId: document?.id,
        content: document?.content ?? "",
        source: document?.source,
        seen: document?.content,
        unlocked: false,
      }
    : admission
  if (loadedAnew) setAdmission(currentAdmission)
  else if (admission.seen !== document?.content)
    setAdmission((current) => ({ ...current, seen: document?.content }))
  const [editingTitle, setEditingTitle] = React.useState(false)
  const [moreActionsOpen, setMoreActionsOpen] = React.useState(false)
  const [filePickerMode, setFilePickerMode] = React.useState<"move" | "merge" | null>(null)
  const [filePickerQuery, setFilePickerQuery] = React.useState("")
  const [layerConfirm, setLayerConfirm] = React.useState<EditorLayer | null>(null)
  const touch = useEditorSurfaceProfile() === "touch"
  // Phone only: the caret and scroll offset come back after a remount, a background kill, a relaunch.
  const tracksPosition = touch && editorSurfaceOwner === "document"
  const [editorSelection, setEditorSelection] = React.useState<MarkdownSelection | null>(() => {
    if (!tracksPosition) return null
    if (viewMode === "live") seedLiveViewSession(viewSession, document?.id, document?.content ?? "")
    return restoredViewSelection(document?.id, document?.content ?? "")
  })
  const editorSelectionRef = React.useRef<MarkdownSelection | null>(null)
  const editorRef = React.useRef<EditorHandle>(null as unknown as EditorHandle)
  const [history, setHistory] = React.useState({ canUndo: false, canRedo: false })
  const handleHistoryChange = React.useCallback(
    (next: { canUndo: boolean; canRedo: boolean }) =>
      setHistory((prev) =>
        prev.canUndo === next.canUndo && prev.canRedo === next.canRedo ? prev : next,
      ),
    [],
  )
  const undo = React.useCallback(() => editorRef.current?.undo(), [])
  const redo = React.useCallback(() => editorRef.current?.redo(), [])
  const checkForLive = React.useCallback(
    (body: string, source?: string): MarkdownCompatibility =>
      touch && tooLargeForPhone(body)
        ? { ok: false, reason: "too_large_for_phone" }
        : inspectMarkdownCompatibility(body, source),
    [touch],
  )
  // Compatibility of the note as loaded decides whether Live Preview is forced off.
  const loadedCompatibility = React.useMemo(
    () => checkForLive(currentAdmission.content, currentAdmission.source),
    [checkForLive, currentAdmission.content, currentAdmission.source],
  )
  // Compatibility of the current text only gates the user's own switch back to Live. It
  // reads the whole note several times, so it is checked when the switch is asked for,
  // not on every edit.
  const currentTextRef = React.useRef({ content, source: document?.source })
  currentTextRef.current = { content, source: document?.source }
  const editingPolicy = noteEditingPolicy(
    document?.noteProperties,
    currentAdmission.unlocked ? { ok: true } : loadedCompatibility,
  )
  const documentId = document?.id
  const leaseToken = React.useId()
  const [hasEditorLease, setHasEditorLease] = React.useState(!documentId)
  React.useLayoutEffect(() => {
    if (!documentId) {
      setHasEditorLease(true)
      return
    }
    const acquired = editorSurfaceLeases.acquire(documentId, editorSurfaceOwner, leaseToken)
    setHasEditorLease(acquired)
    return () => editorSurfaceLeases.release(documentId, leaseToken)
  }, [documentId, editorSurfaceOwner, leaseToken])
  const leaseOwner = documentId ? editorSurfaceLeases.owner(documentId) : null
  const blockedByOtherSurface =
    !hasEditorLease && leaseOwner !== null && leaseOwner !== editorSurfaceOwner
  // An unsaved draft found at opening waits for an answer in the notices; the text stays read only
  // until then, so that typing cannot overwrite the draft that is still being offered.
  const draftPending = useNoteNoticesStore((state) =>
    Boolean(documentId && state.draftOffers[documentId]),
  )
  // The text was saved when the change to another vault began. What would be typed while that vault
  // is read could no longer be saved.
  const leavingVault = useVaultStore(isLeavingVault)
  // Text that could not be written exists only in the editor it was typed in. An editor of the note
  // without such text (a split) must not write over it, and Source, which would show the older text,
  // waits until it is written.
  const surface = React.useId()
  const unwritten = useUnwrittenEditorText(documentId)
  const showsUnwritten = useShowsUnwrittenText(documentId, surface)
  const unwrittenElsewhere = unwritten !== null && !showsUnwritten
  const effectiveLocked =
    isLocked ||
    editingPolicy.readOnly ||
    blockedByOtherSurface ||
    draftPending ||
    leavingVault ||
    unwrittenElsewhere
  const requestedViewMode = editingPolicy.sourceOnly ? "source" : viewMode
  const effectiveViewMode = unwritten && requestedViewMode === "source" ? "live" : requestedViewMode

  const pickerItems = useFilePickerItems({
    mode: filePickerMode,
    query: filePickerQuery,
    treeItems,
    documentId: document?.id,
    vault,
  })

  const copyPath = React.useCallback(
    async (kind: "app" | "vault" | "absolute") => {
      if (!document) return
      const value =
        kind === "app"
          ? `${window.location.origin}${window.location.pathname}?ambyFile=${encodeURIComponent(document.id)}`
          : kind === "vault" && vault
            ? relativeToVault(document.path, vault)
            : document.path
      await navigator.clipboard.writeText(value)
    },
    [document, vault],
  )

  const setActionsMenuOpen = React.useCallback((open: boolean) => {
    if (open) {
      window.dispatchEvent(new Event(CLOSE_BLOCK_MENUS_EVENT))
      window.dispatchEvent(new Event(CLOSE_EDITOR_MENUS_EVENT))
    }
    setMoreActionsOpen(open)
  }, [])

  React.useEffect(() => {
    const closeDocumentMenus = () => setMoreActionsOpen(false)
    window.addEventListener(CLOSE_EDITOR_MENUS_EVENT, closeDocumentMenus)
    return () => window.removeEventListener(CLOSE_EDITOR_MENUS_EVENT, closeDocumentMenus)
  }, [])

  const selectionDocumentRef = React.useRef(document?.id)
  React.useEffect(() => {
    setEditingTitle(false)
    // The caret restored for the first document is already in the state; only a change of
    // document replaces it.
    if (selectionDocumentRef.current === document?.id) return
    selectionDocumentRef.current = document?.id
    editorSelectionRef.current = null
    setEditorSelection(
      tracksPosition ? restoredViewSelection(document?.id, currentTextRef.current.content) : null,
    )
  }, [document?.id, tracksPosition])

  const recordScroll = useViewPositionRecorder({
    enabled: tracksPosition,
    docId: document?.id,
    editorRef,
    contentRef: currentTextRef,
    viewSession,
    live: effectiveViewMode === "live",
  })
  const handleScrollPosition = React.useMemo(
    () =>
      tracksPosition
        ? (position: number) => {
            onScrollPositionChange?.(position)
            recordScroll(position)
          }
        : onScrollPositionChange,
    [tracksPosition, onScrollPositionChange, recordScroll],
  )

  const handleContentChange = (v: string) => {
    if (!document) return
    // Text that was typed before a lock and could not be written until now is still accepted, but
    // only from an editor that holds such text.
    const waiting = unwrittenEditorText(document.id)
    if (waiting ? !holdsUnwrittenText(document.id, surface) : effectiveLocked) return
    // A note with mixed line endings is edited in Source only, and the first save writes all of
    // them in one form: the file being replaced must stay recoverable from history.
    if (document.source && hasMixedLineEndings(document.source)) {
      requestSourceRewriteSnapshot(document.id)
    }
    setBuffer({ documentId: document.id, upstream: document.content, value: v })
    onContentChange?.(v, document.id)
  }

  const handleContentDirty = React.useCallback(() => {
    if (!document || effectiveLocked) return
    onContentDirty?.(document.id)
  }, [document, effectiveLocked, onContentDirty])

  const handleContentClean = React.useCallback(() => {
    if (!document) return
    onContentClean?.(document.id)
  }, [document, onContentClean])

  React.useEffect(() => {
    const onManualSave = () => {
      editorRef.current?.flush?.()
    }
    window.addEventListener("amby:manual-save", onManualSave)
    return () => window.removeEventListener("amby:manual-save", onManualSave)
  }, [])

  const handleEditorSelectionChange = React.useCallback((next: MarkdownSelection) => {
    editorSelectionRef.current = next
  }, [])

  const handleEditorViewModeChange = React.useCallback(
    (mode: DocumentViewMode) => {
      if (editorRef.current?.flush() === false) return
      if (documentId && unwrittenEditorText(documentId)) return
      if (mode !== "source") {
        // Going to Live is always checked against the text as it is now. An unterminated
        // frontmatter envelope has no safe body and never allows it.
        const unterminated = document?.noteProperties?.frontmatterStatus === "unterminated"
        const current = currentTextRef.current
        if (unterminated || !checkForLive(current.content, current.source).ok) return
        if (editingPolicy.sourceOnly) setAdmission((current) => ({ ...current, unlocked: true }))
      }
      setEditorSelection(editorRef.current?.getMarkdownSelection() ?? editorSelectionRef.current)
      onViewModeChange?.(mode)
    },
    [
      documentId,
      onViewModeChange,
      checkForLive,
      editingPolicy.sourceOnly,
      document?.noteProperties?.frontmatterStatus,
    ],
  )

  const notePagesFlag = readNotePagesFlag(document?.noteProperties?.properties)
  const headerElement = touch ? null : (
    <DocumentHeader
      NoteTrail={noteTrail}
      onOpenTab={onOpenTab}
      onOpenWorkshopPage={onOpenWorkshopPage}
      hasDocument={Boolean(document)}
      docId={document?.id}
      docTitle={document?.title}
      docPath={document?.path}
      treeItems={treeItems}
      onOpenItem={onOpenItem}
      onBack={onBack}
      onForward={onForward}
      canGoBack={canGoBack}
      canGoForward={canGoForward}
      isFocusMode={isFocusMode}
      hideNavigation={hideNavigation}
      showHistory={showHistory}
      headerLeftControls={headerLeftControls}
      headerTrailingControls={headerTrailingControls}
      compactFocusChrome={compactFocusChrome}
      onToggleFocusMode={onToggleFocusMode}
      focusTabs={focusTabs}
      activeTabKey={activeTabKey}
      onFocusTabChange={onFocusTabChange}
      focusFavorites={focusFavorites}
      onFocusToggleFavorite={onFocusToggleFavorite}
      onFocusCloseAllTabs={onFocusCloseAllTabs}
      activeLayer={activeLayer}
      onLayerChange={onLayerChange}
      linkedLayers={linkedLayers}
      databasesEnabled={databasesEnabled}
      canvasEnabled={canvasEnabled}
      sketchEnabled={sketchEnabled}
      supernotesEnabled={supernotesEnabled}
      canCreateDatabaseLayer={canCreateDatabaseLayer}
      onUnlinkLayer={onUnlinkLayer}
      onDeleteLayer={onDeleteLayer}
      isLocked={effectiveLocked}
      onToggleLock={onToggleLock}
      isFavorite={isFavorite}
      onToggleFavorite={onToggleFavorite}
      onOpenInNewTab={onOpenInNewTab}
      onSplitRight={onSplitRight}
      onSplitDown={onSplitDown}
      viewMode={effectiveViewMode}
      onViewModeChange={handleEditorViewModeChange}
      contentWidth={contentWidth}
      onContentWidthChange={(width) => onContentWidthChange?.(width)}
      nestedNotes={nestedNotes}
      nestedNotesPlacement={nestedNotesPlacement}
      onNestedNotesPlacementChange={onNestedNotesPlacementChange}
      notePagesFlag={notePagesFlag}
      onNotePagesFlagChange={onNotePagesFlagChange}
      onRequestAttachLayer={setLayerConfirm}
      onRequestMove={
        onMoveFile
          ? () => {
              setFilePickerQuery("")
              setFilePickerMode("move")
            }
          : undefined
      }
      onRequestMerge={
        onMergeFile
          ? () => {
              setFilePickerQuery("")
              setFilePickerMode("merge")
            }
          : undefined
      }
      onCopyPath={copyPath}
      onExportCsv={onExportCsv}
      onExportSqlite={onExportSqlite}
      onCopyAgentGuide={onCopyAgentGuide}
      onExportImage={onExportImage}
      onShowInExplorer={onShowInExplorer}
      onRequestRename={onRenameTitle ? () => setEditingTitle(true) : undefined}
      onDeleteFile={onDeleteFile}
      recoveryHeld={recoveryHeld}
      moreActionsOpen={moreActionsOpen}
      onMoreActionsOpenChange={setActionsMenuOpen}
    />
  )

  const canRestoreDeleted =
    Boolean(onRestoreDeleted) &&
    !document?.id.startsWith("database:") &&
    !document?.path.endsWith(".canvas") &&
    !document?.path.endsWith(".excalidraw")

  const isPeekSurface = editorSurfaceOwner === "databasePeek"
  const [surfaceElement, setSurfaceElement] = React.useState<HTMLDivElement | null>(null)
  const surfacePortal = React.useMemo(
    () => ({
      surfaceElement,
      isDatabaseLayerActive: activeLayer === "database",
      isFocusMode,
      onToggleFocusMode,
    }),
    [activeLayer, isFocusMode, onToggleFocusMode, surfaceElement],
  )
  if (!document) {
    return (
      <div data-glass-frame="" className="flex h-full flex-1 flex-col bg-surface">
        {/* A tab with no file needs no back/forward or menu; focus mode keeps it for its tabs. */}
        {isFocusMode ? headerElement : null}
        <EmptyTab
          hasVault={Boolean(vault)}
          onNewNote={onNewFile}
          onNewDatabase={databasesEnabled && !touch ? onNewDatabase : undefined}
          onNewCanvas={canvasEnabled && !touch ? onNewCanvas : undefined}
          onNewSketch={sketchEnabled && !touch ? onNewSketch : undefined}
          pluginActionContext={emptyTabActionContext}
          creative={creativeActions}
          onQuickOpen={onQuickOpen}
          onOpenVault={onOpenVault}
        />
      </div>
    )
  }

  const noticesElement = (
    <NoteNotices
      document={document}
      warningKey={editingPolicy.warningKey}
      canRestoreDeleted={canRestoreDeleted}
      onRestoreDeleted={onRestoreDeleted}
      onCloseTab={onCloseTab}
    />
  )

  const menuArgs: DocumentMenuArgs = {
    hasDocument: true,
    activeLayer,
    onLayerChange,
    onUnlinkLayer,
    onDeleteLayer,
    docId: document.id,
    docPath: document.path,
    databasesEnabled,
    canvasEnabled,
    sketchEnabled,
    isLocked: effectiveLocked,
    onToggleLock,
    viewMode: effectiveViewMode,
    onViewModeChange: handleEditorViewModeChange,
    contentWidth,
    onContentWidthChange: (width) => onContentWidthChange?.(width),
    nestedNotes: nestedNotes ?? [],
    nestedNotesPlacement: nestedNotesPlacement ?? "top",
    onNestedNotesPlacementChange,
    notePagesFlag,
    onNotePagesFlagChange,
    linkedLayers,
    supernotesEnabled,
    canCreateDatabaseLayer,
    onRequestAttachLayer: setLayerConfirm,
    isFavorite,
    onToggleFavorite,
    onOpenInNewTab,
    onSplitRight,
    onSplitDown,
    onRequestMove: onMoveFile
      ? () => {
          setFilePickerQuery("")
          setFilePickerMode("move")
        }
      : undefined,
    onRequestMerge: onMergeFile
      ? () => {
          setFilePickerQuery("")
          setFilePickerMode("merge")
        }
      : undefined,
    onCopyPath: copyPath,
    onExportCsv,
    onExportSqlite,
    onCopyAgentGuide,
    onExportImage,
    onShowInExplorer,
    onRequestRename: onRenameTitle ? () => setEditingTitle(true) : undefined,
    onDeleteFile,
    recoveryHeld,
  }
  const publishesChrome = touch && !hideNavigation && editorSurfaceOwner === "document"

  const editorBody = (
    <EditorSurfaceContext.Provider value={surface}>
      <DocumentBody
        docId={document.id}
        embedded={isPeekSurface}
        afterTitle={afterTitle}
        docTitle={document.title}
        docPath={document.path}
        docModified={document.modified}
        content={content}
        onContentChange={handleContentChange}
        onContentDirty={handleContentDirty}
        onContentClean={handleContentClean}
        activeLayer={activeLayer}
        viewMode={effectiveViewMode}
        onViewModeChange={handleEditorViewModeChange}
        contentWidth={contentWidth}
        onContentWidthChange={onContentWidthChange}
        isLocked={effectiveLocked}
        onToggleLock={onToggleLock}
        fileIcon={fileIcon}
        onFileIconChange={onFileIconChange}
        editingTitle={editingTitle}
        onEditingTitleChange={setEditingTitle}
        onRenameTitle={onRenameTitle}
        nestedNotes={nestedNotes}
        notePagesFlag={notePagesFlag}
        nestedNotesPlacement={nestedNotesPlacement}
        onNestedNotesPlacementChange={onNestedNotesPlacementChange}
        onOpenItem={onOpenItem}
        onOpenNestedNoteInNewTab={onOpenNestedNoteInNewTab}
        onTagClick={onTagClick}
        onWikiLinkClick={onWikiLinkClick}
        resolveWikiLinkTarget={resolveWikiLinkTarget}
        fetchTransclusion={fetchTransclusion}
        vault={vault}
        treeItems={treeItems}
        canvasValue={canvasValue}
        canvasEnabled={canvasEnabled}
        onCanvasChange={onCanvasChange}
        onOpenCanvasNote={onOpenCanvasNote}
        sketchValue={sketchValue}
        sketchEnabled={sketchEnabled}
        onSketchChange={onSketchChange}
        onEnableModule={onEnableModule}
        databaseBody={databaseBody}
        editorFrame={editorFrame}
        hasUnterminatedFrontmatter={document.noteProperties?.frontmatterStatus === "unterminated"}
        editorSelection={editorSelection}
        onEditorSelectionChange={handleEditorSelectionChange}
        editorRef={editorRef}
        viewSession={viewSession}
        scrollPositionKey={scrollPositionKey}
        scrollPosition={scrollPosition}
        onScrollPositionChange={handleScrollPosition}
        notices={noticesElement}
        onHistoryChange={touch ? handleHistoryChange : undefined}
      />
    </EditorSurfaceContext.Provider>
  )

  return (
    <div className="relative flex h-full min-w-0 flex-1 flex-col">
      <div
        ref={isPeekSurface ? undefined : setSurfaceElement}
        className={
          isPeekSurface || touch
            ? "amby-workspace-surface relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-transparent"
            : `amby-workspace-surface relative ${isFocusMode ? "" : "mb-2"} mt-0 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-line/80 bg-editor-bg`
        }
        style={isPeekSurface || touch ? undefined : { boxShadow: "var(--shadow-editor-surface)" }}
      >
        {publishesChrome && (
          <MobileChromePublisher
            title={document.title}
            treeItems={treeItems}
            documentId={document.id}
            menu={menuArgs}
            canUndo={history.canUndo}
            canRedo={history.canRedo}
            undo={undo}
            redo={redo}
            notices={noticesElement}
          />
        )}
        {headerElement}
        {isPeekSurface ? (
          editorBody
        ) : (
          <WorkspaceSurfacePortalContext.Provider value={surfacePortal}>
            {editorBody}
          </WorkspaceSurfacePortalContext.Provider>
        )}
      </div>

      <LayerConfirmDialog
        layerConfirm={supernotesEnabled ? layerConfirm : null}
        onClose={() => setLayerConfirm(null)}
        onConfirm={(layer) => {
          onLayerChange?.(layer)
          setLayerConfirm(null)
        }}
      />

      <FilePickerModal
        filePickerMode={filePickerMode}
        onClose={() => {
          setFilePickerMode(null)
          setFilePickerQuery("")
        }}
        filePickerQuery={filePickerQuery}
        onQueryChange={setFilePickerQuery}
        pickerItems={pickerItems}
        vault={vault}
        onMoveFile={onMoveFile}
        onCreateFolder={onCreateFolder}
        onMergeFile={onMergeFile}
      />
    </div>
  )
}
