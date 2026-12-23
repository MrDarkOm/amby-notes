"use client"

import type { EditorFrameProps } from "@/lib/modules/host/editor-types"

import { Button } from "@/components/ui/button"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { Check, EyeOff, FileText, PanelBottom, PanelTop, SquareArrowOutUpRight } from "lucide-react"

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import type { EditorViewSession } from "./editor-view-session"
import { REVEAL_ANCHOR_EVENT } from "../anchor-navigation"
import { isLeavingVault, useVaultStore } from "../use-vault-store"
import { TiptapEditor } from "../tiptap/TiptapEditor"
import { StableEditorFrame } from "./stable-editor-frame"
import { useScrollbarCompensation } from "./use-scrollbar-compensation"
import { ModuleRequiredFallback } from "./module-required-fallback"

const LazySourceEditor = React.lazy(() =>
  import("../source-editor").then((m) => ({ default: m.SourceEditor })),
)

const LazyCanvasEditor = React.lazy(() =>
  import("../canvas-editor").then((m) => ({ default: m.CanvasEditor })),
)

const LazySketchEditor = React.lazy(() =>
  import("../sketch-editor").then((m) => ({ default: m.SketchEditor })),
)
import type { EditorHandle } from "../tiptap/constants"
import type { MarkdownSelection } from "../tiptap/markdown-selection"
import { KNOWN_ICONS } from "../tree/tree-types"
import { TreeIcon } from "../tree/tree-icons"
import type { TreeItem } from "../sidebar-tree"
import { stripMdExt } from "./document-breadcrumbs-utils"
import type { RenameOutcome } from "../file-actions/rename-outcome"
import { DocumentTitle } from "./document-title"
import { NotePagesSlotContext } from "./note-pages-context"
import { DocumentAreaControls } from "./document-area-controls"
import { useEditorSurfaceProfile } from "./editor-surface-profile"
import { countWords } from "./word-count"
import { LAYER_OPTIONS, type DocumentViewMode, type EditorLayer } from "./use-document-view-mode"
import { useViewStateStore, isLayerLocked } from "../use-view-state-store"
import { isMobileShell } from "@/lib/platform"
import { useSettingsStore } from "../use-settings-store"
import { useHeldDraftGate } from "../held-drafts-store"
import { canvasLayerPath, sketchLayerPath } from "../workspace-tree-utils"
import { EDITOR_CONTENT_WIDTH } from "@/lib/themes"
import { Spinner } from "@/components/ui/primitives"
import type { ContentWidth } from "../app-config"
import { CANONICAL_EMPTY_CANVAS } from "@/lib/canvas-format"
import { defaultSketchJson } from "@/lib/sketch-format"

/** Frames a relaunched note gets to lay out before a saved scroll offset is given up on. */
const RESTORE_SCROLL_FRAMES = 40

export interface DocumentBodyProps {
  docId: string
  docTitle: string
  docPath: string
  docModified: string
  content: string
  onContentChange: (content: string) => void
  onContentDirty?: () => void
  onContentClean?: () => void
  activeLayer: EditorLayer
  viewMode: DocumentViewMode
  onViewModeChange: (mode: DocumentViewMode) => void
  contentWidth: ContentWidth
  onContentWidthChange?: (width: ContentWidth) => void
  isLocked: boolean
  onToggleLock?: () => void
  fileIcon?: string
  onFileIconChange?: (icon: string) => void
  editingTitle: boolean
  onEditingTitleChange: (editing: boolean) => void
  onRenameTitle?: (newName: string) => Promise<RenameOutcome | void> | void
  nestedNotes: TreeItem[]
  /** The note's `amby-pages` property: whether it asked for pages (see `notePagesRule`). */
  notePagesFlag?: boolean | null
  nestedNotesPlacement: "top" | "bottom" | "hidden"
  onNestedNotesPlacementChange?: (placement: "top" | "bottom" | "hidden") => void
  onOpenItem?: (id: string) => void
  onOpenNestedNoteInNewTab?: (id: string) => void
  onTagClick?: (tag: string) => void
  onWikiLinkClick?: (target: string, options?: { newTab?: boolean }) => void
  resolveWikiLinkTarget?: (target: string) => string | null
  fetchTransclusion?: (target: string) => Promise<string | null>
  vault?: string
  canvasValue?: string
  canvasEnabled?: boolean
  onCanvasChange?: (json: string) => void
  onOpenCanvasNote?: (file: string) => void
  sketchValue?: string
  sketchEnabled?: boolean
  onSketchChange?: (json: string) => void
  onEnableModule?: (moduleId: string) => void
  databaseBody?: React.ReactNode
  /** Wraps the note's editor (the creative dossier). It keeps the editor in one place of the tree. */
  editorFrame?: React.ComponentType<EditorFrameProps>
  /** Touch: told after every transaction whether undo and redo have anything to do. */
  onHistoryChange?: (state: { canUndo: boolean; canRedo: boolean }) => void
  hasUnterminatedFrontmatter?: boolean
  editorSelection: MarkdownSelection | null
  onEditorSelectionChange: (selection: MarkdownSelection) => void
  editorRef: React.RefObject<EditorHandle>
  scrollPositionKey?: string
  scrollPosition?: number
  onScrollPositionChange?: (position: number) => void
  viewSession?: EditorViewSession
  viewModeMenuOpen: boolean
  onViewModeMenuOpenChange: (open: boolean) => void
  /** The strip of the notices of the note; it is drawn by the floating bar, peeking out from behind it. */
  notices?: React.ReactNode
  /** Rendered directly below the document title inside the note scroll column. */
  afterTitle?: React.ReactNode
  /** Seamless embedded surface inside database peek (balanced side padding, no outer card margin). */
  embedded?: boolean
  treeItems?: TreeItem[]
}

/** What a frame around the note's editor is given. */
export type { EditorFrameProps } from "@/lib/modules/host/editor-types"

export function DocumentBody({
  docId,
  docTitle,
  docPath,
  docModified,
  content,
  onContentChange,
  onContentDirty,
  onContentClean,
  activeLayer,
  viewMode,
  onViewModeChange,
  contentWidth,
  onContentWidthChange,
  isLocked,
  onToggleLock,
  fileIcon,
  onFileIconChange,
  editingTitle,
  onEditingTitleChange,
  onRenameTitle,
  nestedNotes,
  notePagesFlag = null,
  nestedNotesPlacement,
  onNestedNotesPlacementChange,
  onOpenItem,
  onOpenNestedNoteInNewTab,
  onTagClick,
  onWikiLinkClick,
  resolveWikiLinkTarget,
  fetchTransclusion,
  vault,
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
  onHistoryChange,
  hasUnterminatedFrontmatter,
  editorSelection,
  onEditorSelectionChange,
  editorRef,
  scrollPositionKey,
  scrollPosition,
  onScrollPositionChange,
  viewSession,
  viewModeMenuOpen,
  onViewModeMenuOpenChange,
  notices,
  afterTitle,
  embedded = false,
  treeItems,
}: DocumentBodyProps) {
  const profile = useEditorSurfaceProfile()
  const notePagesMode = useSettingsStore((state) => state.prefs.editor.notePages)
  const [notePagesSlot, setNotePagesSlot] = React.useState<HTMLDivElement | null>(null)
  const { t } = useTranslation()
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const contentRef = React.useRef<HTMLDivElement>(null)
  useScrollbarCompensation(scrollRef)
  const scrollToHeading = React.useCallback((index: number) => {
    const headings = contentRef.current?.querySelectorAll<HTMLElement>(
      ".ProseMirror h1, .ProseMirror h2, .ProseMirror h3, .ProseMirror h4, .ProseMirror h5, .ProseMirror h6",
    )
    // Opens a folded section or another page that holds the heading.
    headings?.[index]?.dispatchEvent(new CustomEvent(REVEAL_ANCHOR_EVENT, { bubbles: true }))
    headings?.[index]?.scrollIntoView({ behavior: "smooth", block: "start" })
  }, [])
  const lastScrollTopRef = React.useRef(scrollPosition ?? 0)
  const onScrollPositionChangeRef = React.useRef(onScrollPositionChange)
  // Track which key/layer was last restored and whether the user has scrolled since. A throttled
  // scrollPosition echo from the store during active scrolling must never overwrite scrollTop
  // backwards, while note switches, layer returns, and genuine initial restores still apply.
  const scrollRestoreStateRef = React.useRef<{
    initialized: boolean
    key: string | undefined
    layer: EditorLayer
    userScrolled: boolean
    appliedOffset: number | undefined
  }>({
    initialized: false,
    key: scrollPositionKey,
    layer: activeLayer,
    userScrolled: false,
    appliedOffset: undefined,
  })

  React.useEffect(() => {
    onScrollPositionChangeRef.current = onScrollPositionChange
  }, [onScrollPositionChange])

  React.useEffect(() => {
    if (scrollPosition !== undefined && !scrollRestoreStateRef.current.userScrolled) {
      lastScrollTopRef.current = Math.max(0, scrollPosition)
    }
  }, [scrollPosition])

  // While a saved offset is being applied (the note may still be laying out) the scroll events
  // it causes are not the person's, so they must not overwrite the saved offset.
  const restoringRef = React.useRef(false)
  const mobile = React.useMemo(() => isMobileShell(), [])
  React.useLayoutEffect(() => {
    const state = scrollRestoreStateRef.current
    const keyChanged = state.key !== scrollPositionKey
    const layerChanged = state.layer !== activeLayer
    if (activeLayer !== "editor") {
      if (keyChanged) {
        state.key = scrollPositionKey
        state.userScrolled = false
        state.appliedOffset = undefined
        lastScrollTopRef.current = Math.max(0, scrollPosition ?? 0)
      }
      state.layer = activeLayer
      return
    }
    const element = scrollRef.current
    if (!element) return

    let top: number
    if (!state.initialized || keyChanged) {
      state.initialized = true
      state.key = scrollPositionKey
      state.layer = activeLayer
      state.userScrolled = false
      top = Math.max(0, scrollPosition ?? (keyChanged ? 0 : lastScrollTopRef.current))
      state.appliedOffset = scrollPosition
      lastScrollTopRef.current = top
    } else if (layerChanged) {
      state.layer = activeLayer
      top = state.userScrolled
        ? Math.max(0, lastScrollTopRef.current)
        : Math.max(0, scrollPosition ?? lastScrollTopRef.current)
      lastScrollTopRef.current = top
    } else {
      // Same key and layer: ignore throttled echoes once the user has scrolled.
      if (state.userScrolled) return
      // Skip no-op reruns, while still re-applying if StrictMode/layout cancelled the first restore.
      if (
        scrollPosition === state.appliedOffset &&
        Math.abs(element.scrollTop - lastScrollTopRef.current) < 1
      ) {
        return
      }
      top = Math.max(0, scrollPosition ?? lastScrollTopRef.current)
      state.appliedOffset = scrollPosition
      lastScrollTopRef.current = top
    }

    if (top === 0) {
      element.scrollTop = 0
      const frame = requestAnimationFrame(() => {
        if (!state.userScrolled) element.scrollTop = 0
      })
      return () => cancelAnimationFrame(frame)
    }

    // Guard against synthetic or layout-clamped scroll events emitted by our own non-zero restore
    // write before the rAF reapplies `top`, while letting any real user scroll interrupt immediately.
    restoringRef.current = true
    let frame = 0
    let retry = 0
    const stop = () => {
      restoringRef.current = false
      cancelAnimationFrame(frame)
      cancelAnimationFrame(retry)
      element.removeEventListener("touchstart", onUserInteract)
      element.removeEventListener("wheel", onUserInteract)
      element.removeEventListener("pointerdown", onUserInteract)
    }
    const onUserInteract = () => {
      state.userScrolled = true
      stop()
    }
    element.addEventListener("touchstart", onUserInteract, { passive: true })
    element.addEventListener("wheel", onUserInteract, { passive: true })
    element.addEventListener("pointerdown", onUserInteract, { passive: true })
    element.scrollTop = top
    if (!mobile) {
      frame = requestAnimationFrame(() => {
        if (!state.userScrolled) element.scrollTop = top
        stop()
      })
      return stop
    }
    // On the phone a relaunched note lays out after it mounts: keep applying the offset until the
    // page is tall enough to hold it, and stop the moment the person touches it.
    let frames = 0
    const apply = () => {
      if (state.userScrolled) {
        stop()
        return
      }
      element.scrollTop = top
      frames += 1
      if (Math.abs(element.scrollTop - top) < 1 || frames >= RESTORE_SCROLL_FRAMES) {
        stop()
        return
      }
      retry = requestAnimationFrame(apply)
    }
    retry = requestAnimationFrame(apply)
    return stop
  }, [scrollPositionKey, activeLayer, scrollPosition, mobile])

  // Rotating the phone re-wraps the text. Keep the same share of the note in view rather than
  // the same pixel offset, which would land somewhere else in the text.
  const scrollRatioRef = React.useRef(0)
  React.useEffect(() => {
    if (!mobile) return
    let width = window.innerWidth
    let frame = 0
    const onResize = () => {
      if (window.innerWidth === width) return
      width = window.innerWidth
      // Read now: the browser may clamp the offset and report it before the next frame.
      const ratio = scrollRatioRef.current
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const element = scrollRef.current
        if (!element || element.offsetParent === null) return
        restoringRef.current = true
        element.scrollTop = ratio * (element.scrollHeight - element.clientHeight)
        lastScrollTopRef.current = element.scrollTop
        scrollRatioRef.current = ratio
        requestAnimationFrame(() => {
          restoringRef.current = false
          onScrollPositionChangeRef.current?.(lastScrollTopRef.current)
        })
      })
    }
    window.addEventListener("resize", onResize)
    return () => {
      window.removeEventListener("resize", onResize)
      cancelAnimationFrame(frame)
    }
  }, [mobile])

  const showAreaControls = useSettingsStore((state) => state.prefs.editor.showAreaControls ?? true)
  const deferredContent = React.useDeferredValue(content)
  // The bottom bar shows the note's word count on every layer; skip the work only while it is hidden.
  const liveWordCount = React.useMemo(
    () => (showAreaControls ? countWords(deferredContent) : 0),
    [deferredContent, showAreaControls],
  )

  const [visitedLayers, setVisitedLayers] = React.useState<Set<EditorLayer>>(
    () => new Set([activeLayer]),
  )
  const prevDocIdRef = React.useRef(docId)
  if (prevDocIdRef.current !== docId) {
    prevDocIdRef.current = docId
    setVisitedLayers(new Set([activeLayer]))
  }

  React.useEffect(() => {
    setVisitedLayers((prev) => {
      if (prev.has(activeLayer)) return prev
      const next = new Set(prev)
      next.add(activeLayer)
      return next
    })
  }, [activeLayer])

  const viewModes = useViewStateStore((s) => s.viewModes)
  const lockedFileIds = useViewStateStore((s) => s.lockedFileIds)
  // A canvas or sketch whose draft question was closed without an answer is read only until it is answered.
  const canvasHeld = useHeldDraftGate(canvasLayerPath(docPath), activeLayer === "canvas")
  const sketchHeld = useHeldDraftGate(sketchLayerPath(docPath), activeLayer === "sketch")
  // As for the text of the note: what is drawn while another vault is read could not be saved.
  const leavingVault = useVaultStore(isLeavingVault)
  const canvasLocked =
    isLayerLocked(lockedFileIds, viewModes, docId, "canvas") || canvasHeld || leavingVault
  const sketchLocked =
    isLayerLocked(lockedFileIds, viewModes, docId, "sketch") || sketchHeld || leavingVault

  const activeLayerMeta =
    LAYER_OPTIONS.find((option) => option.id === activeLayer) ?? LAYER_OPTIONS[0]
  const ActiveLayerIcon = activeLayerMeta.icon

  const nestedNotesBar =
    nestedNotes.length > 0 && nestedNotesPlacement !== "hidden" ? (
      <div
        role="group"
        aria-label={t("docEditor.nestedNotes")}
        className={
          nestedNotesPlacement === "bottom"
            ? "mt-8 border-t border-line pt-4"
            : "amby-nested-notes-top"
        }
      >
        <div className="flex flex-wrap gap-1.5">
          {nestedNotes.map((note) => {
            const icon =
              note.icon && !KNOWN_ICONS.has(note.icon)
                ? note.icon
                : note.type === "canvas"
                  ? "canvas"
                  : note.type === "sketch"
                    ? "sketch"
                    : note.type === "database"
                      ? "database"
                      : "file"
            return (
              <ContextMenu key={note.id}>
                <ContextMenuTrigger asChild>
                  <Button
                    variant={null}
                    size={null}
                    type="button"
                    className="amby-nested-note-button max-w-full gap-1.5 justify-start text-xs font-normal"
                    onClick={() => onOpenItem?.(note.id)}
                  >
                    <span className="flex shrink-0" aria-hidden="true">
                      <TreeIcon icon={icon} className="size-3.5 text-fg-muted" />
                    </span>
                    <span className="truncate">{stripMdExt(note.name)}</span>
                  </Button>
                </ContextMenuTrigger>
                <ContextMenuContent className="w-56">
                  <ContextMenuItem onSelect={() => onOpenItem?.(note.id)}>
                    <FileText className="mr-2 size-4" />
                    {t("docEditor.openNestedNote")}
                  </ContextMenuItem>
                  <ContextMenuItem onSelect={() => onOpenNestedNoteInNewTab?.(note.id)}>
                    <SquareArrowOutUpRight className="mr-2 size-4" />
                    {t("tree.openInNewTab")}
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  {(["top", "bottom", "hidden"] as const).map((placement) => (
                    <ContextMenuItem
                      key={placement}
                      onSelect={() => onNestedNotesPlacementChange?.(placement)}
                    >
                      {placement === "top" ? (
                        <PanelTop className="mr-2 size-4" />
                      ) : placement === "bottom" ? (
                        <PanelBottom className="mr-2 size-4" />
                      ) : (
                        <EyeOff className="mr-2 size-4" />
                      )}
                      <span className="flex-1">{t(`docEditor.nestedNotes_${placement}`)}</span>
                      {nestedNotesPlacement === placement && <Check className="size-4" />}
                    </ContextMenuItem>
                  ))}
                </ContextMenuContent>
              </ContextMenu>
            )
          })}
        </div>
      </div>
    ) : null

  const editor =
    viewMode === "source" ? (
      <React.Suspense
        fallback={
          <div className="flex min-h-[360px] w-full items-center justify-center">
            <Spinner className="[&_svg]:size-5" />
          </div>
        }
      >
        <LazySourceEditor
          key={docId}
          value={content}
          onChange={onContentChange}
          onLocalEdit={onContentDirty}
          onTagClick={onTagClick}
          onWikiLinkClick={onWikiLinkClick}
          editorRef={editorRef}
          viewSession={viewSession}
          placeholder={t("editor.placeholder")}
          selection={editorSelection}
          onSelectionChange={onEditorSelectionChange}
          editable={!isLocked}
        />
      </React.Suspense>
    ) : (
      <TiptapEditor
        key={docId}
        notePages={{ mode: notePagesMode, flag: notePagesFlag }}
        value={content}
        onChange={onContentChange}
        onContentDirty={onContentDirty}
        onContentClean={onContentClean}
        editorRef={editorRef}
        viewSession={viewSession}
        editable={viewMode === "live" && !isLocked}
        isReadOnly={viewMode === "read"}
        onTagClick={onTagClick}
        onWikiLinkClick={onWikiLinkClick}
        resolveWikiLinkTarget={resolveWikiLinkTarget}
        fetchTransclusion={fetchTransclusion}
        placeholder={t("editor.placeholder")}
        vaultPath={vault}
        notePath={docPath}
        noteId={docId}
        selection={editorSelection}
        onSelectionChange={onEditorSelectionChange}
        onHistoryChange={onHistoryChange}
      />
    )
  const framedEditor = (
    <StableEditorFrame
      editorFrame={editorFrame}
      frameProps={{
        noteId: docId,
        vaultPath: vault,
        locked: isLocked,
        content,
        canJump: viewMode !== "source",
        scrollToHeading,
        appendMissingHeadings:
          !isLocked &&
          !hasUnterminatedFrontmatter &&
          activeLayer === "editor" &&
          viewMode !== "read"
            ? (titles) => editorRef.current?.appendMissingHeadings(titles) ?? "blocked"
            : undefined,
        onOpenNote: onOpenItem,
      }}
      editor={editor}
    />
  )

  return (
    <div
      data-note-area=""
      data-note-id={docId}
      className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
    >
      {/* Editor Layer */}
      <div
        aria-hidden={activeLayer !== "editor"}
        className={
          activeLayer === "editor"
            ? "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
            : "hidden"
        }
      >
        <div
          ref={scrollRef}
          className={`amby-editor-scroll ${embedded ? "mr-1" : "mr-2"} min-h-0 min-w-0 flex-1 overscroll-none overflow-y-auto${
            viewMode === "live" && !isLocked ? " cursor-text" : ""
          }`}
          onClick={(event) => {
            // The empty page around the note: the cursor goes to the nearest line.
            if (viewMode !== "live" || isLocked) return
            const target = event.target as HTMLElement
            const empty = target === event.currentTarget || target === contentRef.current
            if (!empty) return
            const top = scrollRef.current
              ?.querySelector(".ProseMirror")
              ?.getBoundingClientRect().top
            if (top === undefined || event.clientY <= top) return
            editorRef.current?.focusAtPoint?.(event.clientX, event.clientY)
          }}
          onScroll={(event) => {
            // A display:none transition or inactive layer can emit a synthetic scroll event
            // with scrollTop=0. Never let that overwrite the user's saved position.
            if (
              activeLayer !== "editor" ||
              event.currentTarget.clientHeight === 0 ||
              event.currentTarget.offsetParent === null
            )
              return
            if (restoringRef.current) return
            const scroller = event.currentTarget
            const nextTop = scroller.scrollTop
            const state = scrollRestoreStateRef.current
            if (Math.abs(nextTop - (state.appliedOffset ?? 0)) > 1) {
              state.userScrolled = true
            }
            lastScrollTopRef.current = nextTop
            const room = scroller.scrollHeight - scroller.clientHeight
            scrollRatioRef.current = room > 0 ? nextTop / room : 0
            onScrollPositionChangeRef.current?.(nextTop)
          }}
        >
          <div
            ref={contentRef}
            className={
              embedded
                ? "mx-auto min-w-0 px-6 pb-20 pt-5 sm:px-8 sm:pt-6"
                : "mx-auto min-w-0 px-3 pb-8 pt-5 sm:px-8 sm:pt-6 lg:px-10"
            }
            style={{ maxWidth: EDITOR_CONTENT_WIDTH[contentWidth] }}
          >
            <DocumentTitle
              title={docTitle}
              fileIcon={fileIcon}
              editingTitle={editingTitle}
              onEditingTitleChange={onEditingTitleChange}
              onRenameTitle={onRenameTitle}
              onFileIconChange={onFileIconChange}
              onSubmit={() => {
                requestAnimationFrame(() => {
                  if (scrollRef.current) scrollRef.current.scrollTop = 0
                  editorRef.current?.focus?.("start")
                })
              }}
              trailing={<div ref={setNotePagesSlot} className="flex shrink-0 empty:hidden" />}
            />

            {afterTitle}

            {nestedNotesPlacement === "top" && nestedNotesBar ? (
              nestedNotesBar
            ) : (
              <div className="mb-2" />
            )}

            <NotePagesSlotContext.Provider value={notePagesSlot}>
              {framedEditor}
            </NotePagesSlotContext.Provider>
            {nestedNotesPlacement === "bottom" && nestedNotesBar}
          </div>
        </div>

        {/* Floating Area Controls widget (Canvas benchmark style) */}
        {profile === "desktop" && (
          <DocumentAreaControls
            docModified={docModified}
            wordCount={liveWordCount}
            viewMode={viewMode}
            onViewModeChange={onViewModeChange}
            viewModeMenuOpen={viewModeMenuOpen}
            onViewModeMenuOpenChange={onViewModeMenuOpenChange}
            isLocked={isLocked}
            onToggleLock={onToggleLock}
            onUndo={() => editorRef.current?.undo()}
            onRedo={() => editorRef.current?.redo()}
            contentWidth={contentWidth}
            onContentWidthChange={onContentWidthChange}
            nestedNotes={nestedNotes}
            nestedNotesPlacement={nestedNotesPlacement}
            onNestedNotesPlacementChange={onNestedNotesPlacementChange}
            notices={notices}
          />
        )}
      </div>

      {/* Database Layer */}
      {visitedLayers.has("database") &&
        (databaseBody ? (
          <div
            aria-hidden={activeLayer !== "database"}
            className={
              activeLayer === "database"
                ? "relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
                : "hidden"
            }
          >
            {databaseBody}
          </div>
        ) : activeLayer === "database" ? (
          <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center p-8">
            <div className="flex min-h-[360px] w-full max-w-md flex-col items-center justify-center gap-3 rounded border border-dashed border-line bg-surface/40 text-center">
              <div className="flex size-12 items-center justify-center rounded border border-line bg-surface-raised text-fg">
                <ActiveLayerIcon className="size-5" />
              </div>
              <div>
                <p className="text-sm font-medium text-fg">{t(activeLayerMeta.labelKey)}</p>
                <p role="status" className="mt-1 max-w-sm text-xs text-fg-muted">
                  {t("docEditor.loadingDatabaseLayer")}
                </p>
              </div>
            </div>
          </div>
        ) : null)}

      {/* Canvas Layer */}
      {visitedLayers.has("canvas") && (
        <div
          aria-hidden={activeLayer !== "canvas"}
          className={
            activeLayer === "canvas"
              ? "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
              : "hidden"
          }
        >
          <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
            {canvasEnabled ? (
              <React.Suspense
                fallback={
                  <div className="flex h-full w-full items-center justify-center">
                    <Spinner className="[&_svg]:size-6" />
                  </div>
                }
              >
                <LazyCanvasEditor
                  key={`${docId}:canvas`}
                  value={canvasValue ?? CANONICAL_EMPTY_CANVAS}
                  onChange={(json) => onCanvasChange?.(json)}
                  onLocalEdit={onContentDirty}
                  vault={vault ?? null}
                  notePath={docPath}
                  onOpenNote={onOpenCanvasNote}
                  treeItems={treeItems}
                  isLocked={canvasLocked}
                  onToggleLock={onToggleLock}
                />
              </React.Suspense>
            ) : (
              <ModuleRequiredFallback
                moduleId="amby.canvas"
                moduleName="Canvas"
                rawContent={canvasValue ?? CANONICAL_EMPTY_CANVAS}
                onEnableModule={() => onEnableModule?.("canvas")}
              />
            )}
          </div>
        </div>
      )}

      {/* Sketch Layer */}
      {(visitedLayers.has("sketch") || activeLayer === "sketch") && (
        <div
          aria-hidden={activeLayer !== "sketch"}
          className={
            activeLayer === "sketch"
              ? "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
              : "hidden"
          }
        >
          <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
            {sketchEnabled ? (
              <React.Suspense
                fallback={
                  <div className="flex h-full w-full items-center justify-center">
                    <Spinner className="[&_svg]:size-6" />
                  </div>
                }
              >
                <LazySketchEditor
                  key={`${docId}:sketch`}
                  value={sketchValue ?? defaultSketchJson()}
                  onChange={(json) => onSketchChange?.(json)}
                  onLocalEdit={onContentDirty}
                  vault={vault ?? null}
                  notePath={docPath}
                  isLocked={sketchLocked}
                  onToggleLock={onToggleLock}
                  treeItems={treeItems}
                  onOpenNote={onOpenCanvasNote}
                />
              </React.Suspense>
            ) : (
              <ModuleRequiredFallback
                moduleId="amby.excalidraw"
                moduleName="Excalidraw"
                rawContent={sketchValue ?? defaultSketchJson()}
                onEnableModule={() => onEnableModule?.("excalidraw")}
              />
            )}
          </div>
        </div>
      )}
    </div>
  )
}
