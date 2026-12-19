"use client"

import { Button } from "@/components/ui/button"
import { NodeSelection } from "@tiptap/pm/state"
import * as React from "react"
import { createPortal } from "react-dom"
import { Link2Off } from "lucide-react"
import i18n from "@/lib/i18n"
import { EditorContent, useEditor, type Editor } from "@tiptap/react"

import { HeadingHintsContext } from "../editor/heading-hints-context"
import { headingHintsKey, headingHintsPlugin } from "./heading-hints"
import { moduleHost, useEditorExtensions } from "@/lib/modules/host"
import { NotePageControls, type NotePagesSource } from "./note-page-controls"
import { appendMissingHeadings, revealNotePageAt } from "./note-pages"
import { buildExtensions } from "./extensions"
import { markdownToDoc } from "./markdown"
import { useEditorSerialization, useEditorSerializationLifecycle } from "./use-editor-serialization"
import { clamp, type EditorHandle } from "./constants"
import {
  docSelectionToMarkdownSelection,
  markdownSelectionToDocSelection,
  type MarkdownSelection,
} from "./markdown-selection"
import {
  WIKILINK_CONTEXT_EVENT,
  inlineTokenRange,
  type TagsWikilinksCallbacks,
  type WikiLinkContextDetail,
} from "./tags-wikilinks"
import { BubbleToolbar } from "./BubbleToolbar"
import { ImageToolbar } from "./ImageToolbar"
import { ImageCropHost, type CropRequest } from "./ImageCropDialog"
import { ImageLightbox } from "./ImageLightbox"
import { collectPictures, type LightboxPicture } from "./image-gallery"
import { CROP_IMAGE_EVENT, OPEN_IMAGE_VIEWER_EVENT } from "./image-commands"
import { attachmentKind, localFileKind } from "./attachment-kind"
import { TextSelection } from "@tiptap/pm/state"
import type { EditorViewSession } from "../editor/editor-view-session"
import { selectEndOfNote } from "./line-after-block"
import { nearestLinePos } from "./nearest-line"
import { useGapSelection } from "./use-gap-selection"
import { blockAt, blockStartPosition } from "./view-block"
import { isImageLinePos } from "./image-line"
import { BlockHandles } from "./BlockHandles"
import {
  useCaretAboveKeyboard,
  useHistoryReport,
  useKeyboardEditorBinding,
  useTapScrollGuard,
} from "./use-touch-editing"
import { KEYBOARD_TOOLBAR_HEIGHT } from "../mobile/keyboard-store"
import { blockHandlesEnabled, useEditorSurfaceProfile } from "../editor/editor-surface-profile"
import { BlockInsertPanel } from "./BlockInsertPanel"
import { WikiLinkContextMenu } from "./WikiLinkContextMenu"
import { primeAssetConverter, setAssetContext } from "./asset-resolver"
import { setTransclusionFetcher } from "./transclusion-context"
import { bindTauriFileDrop, getTauriDropPosForView } from "./media-drop"
import { CLOSE_BLOCK_MENUS_EVENT, CLOSE_EDITOR_MENUS_EVENT } from "./floating-menu-events"
import { OPEN_LINK_PANEL_EVENT } from "./block-shortcuts"
import { InlineSuggestPanel } from "./InlineSuggestPanel"
import { dismissInlineSuggest } from "./inline-suggest"
import { FindBar } from "./FindBar"
import { TableControls } from "./TableControls"
import { OPEN_FIND_EVENT } from "./find-in-note"
import { REVEAL_ANCHOR_EVENT } from "../anchor-navigation"
import {
  SLASH_TRIGGER_EVENT,
  dismissSlashMenu,
  readSlashStorage,
  type SlashTriggerState,
} from "./slash-menu"

interface TiptapEditorProps {
  value: string
  onChange: (value: string) => void
  editorRef?: React.RefObject<EditorHandle>
  placeholder?: string
  editable?: boolean
  /** Full notes may offer the paged view; embedded editors keep their usual layout. */
  notePages?: NotePagesSource
  onTagClick?: (tag: string) => void
  onWikiLinkClick?: (target: string, options?: { newTab?: boolean }) => void
  resolveWikiLinkTarget?: (target: string) => string | null
  vaultPath?: string
  notePath?: string
  noteId?: string
  /** Resolve a wiki-link target to its markdown content for transclusion embeds. */
  fetchTransclusion?: (target: string) => Promise<string | null>
  selection?: MarkdownSelection | null
  onSelectionChange?: (selection: MarkdownSelection) => void
  /** Read uses the same Tiptap instance but must not inherit Live layout styles. */
  isReadOnly?: boolean
  onContentDirty?: () => void
  onContentClean?: () => void
  viewSession?: EditorViewSession
  /** Touch: told after every transaction whether undo and redo have anything to do. */
  onHistoryChange?: (state: { canUndo: boolean; canRedo: boolean }) => void
}

interface MenuState {
  open: boolean
  /**
   * The left and right edge of what the toolbar belongs to (the selection, or the picture): the
   * toolbar starts at the left edge, or ends at the right edge when it would run out of the
   * window.
   */
  left: number
  right: number
  top: number
  /** What the toolbar belongs to has scrolled out of sight: the toolbar is kept but not shown. */
  hidden?: boolean
  /** The toolbar of a selected picture, not the text toolbar. */
  image?: boolean
  /** Set when the toolbar was called for its link panel; a new value reopens it. */
  linkRequest?: number
}

interface InlineUnlinkState {
  from: number
  to: number
  /** The token as it is written in the note; checked again before it is replaced. */
  source: string
  replacement: string
  left: number
  top: number
}

const MENU_HEIGHT = 44

/** The box of the picture drawn by a node (its wrapper, not the inline box around it). */
function pictureBox(dom: HTMLElement): DOMRect {
  return (dom.querySelector(".amby-image-wrap") ?? dom).getBoundingClientRect()
}

/** Where the toolbar of a picture with this box goes: as for text, under it, or above it with no room. */
function pictureMenuPlacement(rect: DOMRect) {
  return { left: rect.left, right: rect.right, top: menuTop(rect.top, rect.bottom, MENU_HEIGHT) }
}

/** The box in which the note scrolls: what is outside it is not on screen. */
function visibleBounds(editorDom: HTMLElement): { top: number; bottom: number } {
  for (let node = editorDom.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY
    if ((overflow === "auto" || overflow === "scroll") && node.scrollHeight > node.clientHeight) {
      const rect = node.getBoundingClientRect()
      return { top: rect.top, bottom: rect.bottom }
    }
  }
  return { top: 0, bottom: window.innerHeight }
}

/**
 * Where a toolbar of `height` goes for a selection spanning `selectionTop`..`selectionBottom`:
 * under it, or above it when there is no room under it (the text is at the bottom of the window).
 */
function menuTop(selectionTop: number, selectionBottom: number, height: number): number {
  const below = selectionBottom + 8
  if (below + height + 8 <= window.innerHeight) return below
  return Math.max(8, selectionTop - height - 8)
}

// Shared rich-text editor used by both Live (editable) and Read (editable=false)
// modes. Markdown is the source of truth: `value` is parsed on the way in and
// re-serialized on every update.
/** How far a press may move and still count as a click, in pixels. */
const DRAG_DISTANCE = 4
/** Room kept under the caret on touch: keyboard toolbar height plus a gap. */
const TOUCH_SCROLL_MARGIN = KEYBOARD_TOOLBAR_HEIGHT + 16

export function TiptapEditor({
  value,
  onChange,
  editorRef,
  placeholder = i18n.t("editor.placeholder"),
  editable = true,
  notePages,
  onTagClick,
  onWikiLinkClick,
  resolveWikiLinkTarget,
  vaultPath,
  notePath,
  noteId,
  fetchTransclusion,
  selection,
  onSelectionChange,
  onHistoryChange,
  isReadOnly = false,
  onContentDirty,
  onContentClean,
  viewSession,
}: TiptapEditorProps) {
  const [savedView] = React.useState(() => viewSession?.saved)
  const serialization = useEditorSerialization({
    value,
    noteId,
    onChange,
    onContentDirty,
    onContentClean,
  })
  const onSelectionChangeRef = React.useRef(onSelectionChange)
  const restoredSelectionRef = React.useRef(false)
  const suppressSelectionMenuRef = React.useRef(false)
  const callbacksRef = React.useRef<TagsWikilinksCallbacks>({
    onTagClick,
    onWikiLinkClick,
    resolveWikiLinkTarget,
  })
  const [menu, setMenu] = React.useState<MenuState>({ open: false, left: 0, right: 0, top: 0 })
  const [cropRequest, setCropRequest] = React.useState<CropRequest | null>(null)
  const [lightbox, setLightbox] = React.useState<{
    pictures: LightboxPicture[]
    start: number
  } | null>(null)
  const [wikiLinkContext, setWikiLinkContext] = React.useState<WikiLinkContextDetail | null>(null)
  const [inlineUnlink, setInlineUnlink] = React.useState<InlineUnlinkState | null>(null)
  const unlinkCloseTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  React.useEffect(() => {
    onSelectionChangeRef.current = onSelectionChange
  }, [onSelectionChange])

  React.useEffect(() => {
    callbacksRef.current = { onTagClick, onWikiLinkClick, resolveWikiLinkTarget }
  }, [onTagClick, onWikiLinkClick, resolveWikiLinkTarget])

  const editorExtensionContributions = useEditorExtensions()
  const extensions = React.useMemo(
    () => [
      ...buildExtensions({
        placeholder,
        callbacks: callbacksRef,
      }),
      ...moduleHost.editorExtensions.getTiptapExtensions(),
    ],
    // placeholder is effectively static per mount; callbacks flow through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  // Parsing Markdown is proportional to the whole note size. The component is
  // kept mounted per document, so only parse its initial value once; external
  // content replacements are handled by the guarded effect below. Passing
  // markdownToDoc(value) inline to useEditor made every parent render parse a
  // large note again, including a simple tab activation.
  const [initialContent] = React.useState(() => markdownToDoc(value))
  const profile = useEditorSurfaceProfile()
  const touch = profile === "touch"
  // useEditor compares option references on every React render. An inline
  // editorProps object reapplies DOM props and editor state even when only
  // autosave metadata changed. Leave the focused editor DOM untouched.
  // tabindex -1: Tab moves between the app's buttons and never lands in the text, where it
  // would type a tab. The text is entered by a click or from the title (Enter).
  const editorProps = React.useMemo(
    () => ({
      attributes: { class: "amby-tiptap-prose", tabindex: "-1" },
      // Touch: keep the caret above the keyboard toolbar (the shell pads the page by the IME).
      ...(touch
        ? { scrollMargin: { top: 8, right: 8, bottom: TOUCH_SCROLL_MARGIN, left: 8 } }
        : {}),
    }),
    [touch],
  )

  const pointerSelectingRef = React.useRef(false)
  const selectionSettleTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const blurTimerRef = React.useRef<number | null>(null)

  React.useEffect(() => {
    return () => {
      if (selectionSettleTimerRef.current !== null) clearTimeout(selectionSettleTimerRef.current)
      if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current)
    }
  }, [])

  const closeMenu = React.useCallback(() => {
    if (selectionSettleTimerRef.current) {
      clearTimeout(selectionSettleTimerRef.current)
      selectionSettleTimerRef.current = null
    }
    setMenu((prev) => (prev.open ? { ...prev, open: false } : prev))
  }, [])

  const computeSelectionAnchor = React.useCallback((ed: Editor) => {
    const sel = typeof window !== "undefined" ? window.getSelection() : null
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed && ed.view.dom.contains(sel.anchorNode)) {
      const rects = Array.from(sel.getRangeAt(0).getClientRects()).filter(
        (r) => r.width > 0 && r.height > 0,
      )
      if (rects.length > 0) {
        const minLeft = Math.min(...rects.map((r) => r.left))
        const maxRight = Math.max(...rects.map((r) => r.right))
        const minTop = Math.min(...rects.map((r) => r.top))
        const maxBottom = Math.max(...rects.map((r) => r.bottom))
        return {
          left: minLeft,
          right: maxRight,
          top: minTop,
          bottom: maxBottom,
        }
      }
    }
    const { from, to } = ed.state.selection
    const start = ed.view.coordsAtPos(from)
    const end = ed.view.coordsAtPos(to)
    return {
      left: Math.min(start.left, end.left),
      right: Math.max(start.right, end.right),
      top: Math.min(start.top, end.top),
      bottom: Math.max(start.bottom, end.bottom),
    }
  }, [])

  const openSelectionMenu = React.useCallback(
    (ed: Editor) => {
      if (ed.isDestroyed || !ed.isEditable) return
      const { empty } = ed.state.selection
      const selection = ed.state.selection
      if (
        empty ||
        (selection instanceof NodeSelection && selection.node.type.name === "ambyBlock")
      ) {
        closeMenu()
        return
      }
      window.dispatchEvent(new Event(CLOSE_BLOCK_MENUS_EVENT))
      setWikiLinkContext(null)
      dismissSlashMenu(ed)
      // A selected picture has its own toolbar, above the picture; a player or a card
      // drawn from an image node has no text to format and no picture to copy.
      if (selection instanceof NodeSelection && selection.node.type.name === "image") {
        const src = selection.node.attrs.src as string | null
        const dom = ed.view.nodeDOM(selection.from)
        if (attachmentKind(src) || localFileKind(src) || !(dom instanceof HTMLElement)) {
          closeMenu()
          return
        }
        setMenu({ open: true, image: true, ...pictureMenuPlacement(pictureBox(dom)) })
        return
      }
      const { left, right, top: selectionTop, bottom } = computeSelectionAnchor(ed)
      const top = menuTop(selectionTop, bottom, MENU_HEIGHT)
      setMenu((prev) => ({
        open: true,
        left,
        right,
        top,
        linkRequest: prev.open && !prev.image ? prev.linkRequest : undefined,
      }))
    },
    [closeMenu, computeSelectionAnchor],
  )

  const headingHints = React.useContext(HeadingHintsContext)
  const editor = useEditor({
    // The base rules are in themes/base/prosemirror-base.css: the same on every system.
    injectCSS: false,
    editable,
    extensions,
    content: initialContent,
    onCreate: ({ editor }) => {
      // Make the asset context available before image NodeViews paint. The
      // effect below still handles vault/note changes for a mounted editor.
      setAssetContext(editor, { vaultPath: vaultPath ?? "", notePath: notePath ?? "", noteId })
    },
    editorProps,
    onTransaction: ({ transaction }) => serialization.handleTransaction(transaction),
    onUpdate: ({ editor, transaction }) => serialization.handleUpdate(editor, transaction),
    onSelectionUpdate: ({ editor }) => {
      if (!editor.isEditable) return
      if (suppressSelectionMenuRef.current) {
        closeMenu()
        return
      }
      const { empty } = editor.state.selection
      const selection = editor.state.selection
      // A selected database block has no text to format.
      if (
        empty ||
        (selection instanceof NodeSelection && selection.node.type.name === "ambyBlock")
      ) {
        closeMenu()
        return
      }
      // While dragging the pointer to select text, wait until pointerup before showing the toolbar.
      if (pointerSelectingRef.current) {
        return
      }
      if (selectionSettleTimerRef.current) {
        clearTimeout(selectionSettleTimerRef.current)
      }
      selectionSettleTimerRef.current = setTimeout(() => {
        selectionSettleTimerRef.current = null
        openSelectionMenu(editor)
      }, 160)
    },
    onBlur: ({ editor }) => {
      serialization.flush(editor)
      setInlineUnlink(null)
      if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current)
      blurTimerRef.current = window.setTimeout(() => {
        blurTimerRef.current = null
        // Don't close if focus moved into the floating bubble toolbar (e.g. an
        // input field for tag / link / wikilink panels).
        const floatingMenu = document.querySelector(".amby-floating-menu")
        if (floatingMenu?.contains(document.activeElement)) return
        // The focus came back (a field of the toolbar handed it over): the menu stays.
        if (!editor.isDestroyed && editor.view.hasFocus()) return
        closeMenu()
      }, 180)
    },
  })

  React.useEffect(() => {
    if (!editor || editor.isDestroyed || !headingHints) return
    editor.registerPlugin(headingHintsPlugin(headingHints))
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(headingHintsKey)
    }
  }, [editor, headingHints])

  React.useEffect(() => {
    const onContextMenu = (event: Event) => {
      const detail = (event as CustomEvent<WikiLinkContextDetail>).detail
      if (!detail) return
      window.dispatchEvent(new Event(CLOSE_BLOCK_MENUS_EVENT))
      if (editor) dismissSlashMenu(editor)
      closeMenu()
      setWikiLinkContext(detail)
    }
    window.addEventListener(WIKILINK_CONTEXT_EVENT, onContextMenu)
    return () => window.removeEventListener(WIKILINK_CONTEXT_EVENT, onContextMenu)
  }, [closeMenu, editor])

  // The viewer and the crop dialog of a picture are opened by the toolbar of a selected picture
  // and by the block menu of its line, through events on the editor.
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const dom = editor.view.dom
    const onViewer = (event: Event) => {
      const { pos } = (event as CustomEvent<{ pos: number }>).detail
      const { pictures, index } = collectPictures(editor, pos)
      closeMenu()
      if (pictures.length > 0) setLightbox({ pictures, start: index })
    }
    const onCrop = (event: Event) => {
      closeMenu()
      setCropRequest((event as CustomEvent<CropRequest>).detail)
    }
    dom.addEventListener(OPEN_IMAGE_VIEWER_EVENT, onViewer)
    dom.addEventListener(CROP_IMAGE_EVENT, onCrop)
    return () => {
      dom.removeEventListener(OPEN_IMAGE_VIEWER_EVENT, onViewer)
      dom.removeEventListener(CROP_IMAGE_EVENT, onCrop)
    }
  }, [closeMenu, editor])

  // The toolbar is fixed to the window, so it follows what it belongs to when the note scrolls
  // (or the window changes), and is not shown while that is out of sight.
  React.useEffect(() => {
    if (!editor || editor.isDestroyed || !menu.open) return
    let frame = 0
    const follow = () => {
      frame = 0
      if (editor.isDestroyed) return
      const selection = editor.state.selection
      let placement: { left: number; right: number; top: number }
      let anchorTop: number
      let anchorBottom: number
      if (selection instanceof NodeSelection && selection.node.type.name === "image") {
        const dom = editor.view.nodeDOM(selection.from)
        if (!(dom instanceof HTMLElement)) return
        const rect = pictureBox(dom)
        placement = pictureMenuPlacement(rect)
        anchorTop = rect.top
        anchorBottom = rect.bottom
      } else {
        const anchor = computeSelectionAnchor(editor)
        placement = {
          left: anchor.left,
          right: anchor.right,
          top: menuTop(anchor.top, anchor.bottom, MENU_HEIGHT),
        }
        anchorTop = anchor.top
        anchorBottom = anchor.bottom
      }
      const bounds = visibleBounds(editor.view.dom)
      const hidden = anchorBottom < bounds.top || anchorTop > bounds.bottom
      setMenu((prev) =>
        prev.left === placement.left &&
        prev.right === placement.right &&
        prev.top === placement.top &&
        Boolean(prev.hidden) === hidden
          ? prev
          : { ...prev, ...placement, hidden },
      )
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(follow)
    }
    window.addEventListener("scroll", schedule, true)
    window.addEventListener("resize", schedule)
    return () => {
      window.removeEventListener("scroll", schedule, true)
      window.removeEventListener("resize", schedule)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [computeSelectionAnchor, editor, menu.open])

  // Mod-K: the toolbar opens on its link panel, also when nothing is selected. The cursor
  // inside a link selects that link, so the panel edits it.
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const editorDom = editor.view.dom
    const openLinkPanel = () => {
      if (!editor.isEditable) return
      if (editor.state.selection.empty && editor.isActive("link")) {
        editor.commands.extendMarkRange("link")
      }
      window.dispatchEvent(new Event(CLOSE_BLOCK_MENUS_EVENT))
      setWikiLinkContext(null)
      dismissSlashMenu(editor)
      const { left, right, top: selectionTop, bottom } = computeSelectionAnchor(editor)
      const top = menuTop(selectionTop, bottom, MENU_HEIGHT)
      setMenu((prev) => ({
        open: true,
        left,
        right,
        top,
        linkRequest: (prev.linkRequest ?? 0) + 1,
      }))
    }
    editorDom.addEventListener(OPEN_LINK_PANEL_EVENT, openLinkPanel)
    return () => editorDom.removeEventListener(OPEN_LINK_PANEL_EVENT, openLinkPanel)
  }, [computeSelectionAnchor, editor])

  // Find in note (Mod-F), in Live and in Read. The selected text, when it is on one line,
  // is what the bar starts with.
  const [find, setFind] = React.useState<{ request: number; query: string } | null>(null)
  const wrapperRef = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const dom = editor.view.dom
    const revealAnchor = (event: Event) => {
      const target = event.target
      if (target instanceof HTMLElement && target !== dom) {
        revealNotePageAt(editor, editor.view.posAtDOM(target, 0))
      }
    }
    dom.addEventListener(REVEAL_ANCHOR_EVENT, revealAnchor)
    return () => dom.removeEventListener(REVEAL_ANCHOR_EVENT, revealAnchor)
  }, [editor])
  const openFind = React.useCallback(() => {
    if (!editor || editor.isDestroyed) return
    const { from, to } = editor.state.selection
    const selected = editor.state.doc.textBetween(from, to, "\n")
    const query = selected && !selected.includes("\n") ? selected : ""
    setFind((prev) => ({ request: (prev?.request ?? 0) + 1, query: query || (prev?.query ?? "") }))
  }, [editor])
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const editorDom = editor.view.dom
    editorDom.addEventListener(OPEN_FIND_EVENT, openFind)
    // The same key when the focus is not in the text: nowhere, or elsewhere in this
    // editor. Another editor or a field that has the focus keeps the key for itself.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.shiftKey) return
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "f") return
      const wrapper = wrapperRef.current
      if (!wrapper || wrapper.offsetParent === null) return
      const target = event.target instanceof Element ? event.target : null
      const inside = Boolean(target && wrapper.contains(target))
      const elsewhere = target?.closest(
        "input, textarea, select, [contenteditable=true], .cm-editor, .amby-tiptap",
      )
      if (!inside && elsewhere) return
      // With the focus nowhere, the first editor on screen answers (tabs in the
      // background stay mounted but are not displayed).
      const onScreen = Array.from(document.querySelectorAll<HTMLElement>(".amby-tiptap")).find(
        (element) => element.offsetParent !== null,
      )
      if (!inside && onScreen !== wrapper) return
      event.preventDefault()
      openFind()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => {
      editorDom.removeEventListener(OPEN_FIND_EVENT, openFind)
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [editor, openFind])

  // Sync external `value` changes when a mounted tab changes its document
  // (history navigation) or a parent-driven content reset arrives.
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return
    if (!serialization.acceptExternalValue(value)) return
    setInlineUnlink(null)
    editor.commands.setContent(markdownToDoc(value), { emitUpdate: false })
  }, [value, editor, serialization])

  // A Source <-> Live transition remounts the editor. Restore the source
  // offset once, after parsing, without feeding a selection transaction back
  // through the document or its undo history.
  React.useEffect(() => {
    if (!editor || editor.isDestroyed || restoredSelectionRef.current) return
    restoredSelectionRef.current = true
    if (viewSession && viewSession.saved === savedView) delete viewSession.saved
    if (savedView?.kind === "live" && savedView.stale) {
      // The note changed since the caret was saved: only the block it was in can be trusted.
      const { doc } = editor.state
      const start = savedView.block ? blockStartPosition(doc, savedView.block) : null
      if (start === null) return
      const restored = TextSelection.near(doc.resolve(Math.min(start, doc.content.size)))
      editor.view.dispatch(editor.state.tr.setSelection(restored).setMeta("addToHistory", false))
      return
    }
    if (savedView?.kind === "live") {
      const { doc } = editor.state
      const restored = TextSelection.between(
        doc.resolve(Math.min(savedView.anchor, doc.content.size)),
        doc.resolve(Math.min(savedView.head, doc.content.size)),
      )
      revealNotePageAt(editor, restored.from)
      editor.view.dispatch(editor.state.tr.setSelection(restored).setMeta("addToHistory", false))
      return
    }
    const mapped = markdownSelectionToDocSelection(editor.state.doc, value, selection)
    if (!mapped) return
    revealNotePageAt(editor, mapped.from)
    editor.commands.setTextSelection(mapped)
  }, [editor, savedView, selection, value, viewSession])

  useEditorSerializationLifecycle(editor, serialization)

  React.useEffect(() => {
    if (!viewSession || !editor || editor.isDestroyed) return
    const mounted: NonNullable<EditorViewSession["mounted"]> = {
      flush: () => {
        if (editor.isDestroyed || editor.view.composing) return false
        serialization.flush(editor)
        // Legacy database blocks have their own debounced write in their NodeView.
        // That write has no workspace lifecycle participant.
        let legacyDatabase = false
        editor.state.doc.descendants((node) => {
          if (
            node.type.name === "ambyBlock" &&
            node.attrs.blockType === "db" &&
            !String(node.attrs.blockId).trimStart().startsWith("{")
          ) {
            legacyDatabase = true
          }
          return !legacyDatabase
        })
        return !legacyDatabase
      },
      capture: () => ({
        kind: "live",
        anchor: editor.state.selection.anchor,
        head: editor.state.selection.head,
        block: blockAt(editor.state.doc, editor.state.selection.head),
      }),
    }
    viewSession.mounted = mounted
    return () => {
      if (viewSession.mounted === mounted) delete viewSession.mounted
    }
  }, [editor, serialization, viewSession])

  // Toggle Live <-> Read in place without re-instantiating the editor.
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return
    if (editor.isEditable !== editable) editor.setEditable(editable)
    if (!editable) {
      closeMenu()
      setInlineUnlink(null)
    }
  }, [editable, editor, closeMenu])

  // Where the last press began. A drag across several lines ends in a click on their common
  // parent, which reads as a click in the empty page; a press that moved is a drag, and the text
  // it selected must stay selected. Also defers the floating selection toolbar until pointerup.
  const pressRef = React.useRef<{ x: number; y: number } | null>(null)
  React.useEffect(() => {
    let frame = 0
    const onPress = (event: PointerEvent) => {
      pressRef.current = { x: event.clientX, y: event.clientY }
      const target = event.target instanceof HTMLElement ? event.target : null
      if (target?.closest(".amby-floating-menu")) return
      if (wrapperRef.current?.contains(target)) {
        pointerSelectingRef.current = true
        closeMenu()
      }
    }
    const onRelease = () => {
      if (!pointerSelectingRef.current) return
      pointerSelectingRef.current = false
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (!editor || editor.isDestroyed || !editor.isEditable) return
        if (suppressSelectionMenuRef.current) return
        if (!editor.state.selection.empty) {
          openSelectionMenu(editor)
        }
      })
    }
    document.addEventListener("pointerdown", onPress, true)
    window.addEventListener("pointerup", onRelease, true)
    window.addEventListener("pointercancel", onRelease, true)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener("pointerdown", onPress, true)
      window.removeEventListener("pointerup", onRelease, true)
      window.removeEventListener("pointercancel", onRelease, true)
    }
  }, [closeMenu, editor, openSelectionMenu])

  useGapSelection(editor, wrapperRef)
  useTapScrollGuard(wrapperRef, touch)
  useHistoryReport(editor, touch ? onHistoryChange : undefined)
  useCaretAboveKeyboard(editor, touch)
  useKeyboardEditorBinding(editor, touch && editable)

  // Click in the empty page: the cursor goes to the nearest line, or to the end of the note.
  const focusAtPoint = React.useCallback(
    (x: number, y: number) => {
      if (editor.isDestroyed || !editor.isEditable) return
      const press = pressRef.current
      if (press && Math.hypot(x - press.x, y - press.y) > DRAG_DISTANCE) return
      const children = Array.from(editor.view.dom.children)
      if (children.length === 0) return
      const top = children[0].getBoundingClientRect().top
      const bottom = Math.max(...children.map((child) => child.getBoundingClientRect().bottom))
      if (y < top) return
      if (y > bottom) {
        editor.view.dispatch(selectEndOfNote(editor.state))
      } else {
        const pos = nearestLinePos(editor.view, y, x)
        // Beside a picture alone on its line there is nothing to put the cursor on.
        if (pos === null || isImageLinePos(editor.state, pos)) return
        editor.view.dispatch(
          editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos)),
        )
      }
      editor.view.focus()
    },
    [editor],
  )

  // Expose undo/redo to the parent's floating widget.
  React.useEffect(() => {
    if (!editorRef || !editor) return
    const handle: EditorHandle = {
      appendMissingHeadings: (titles) => appendMissingHeadings(editor, titles),
      undo: () => {
        serialization.markUserIntent()
        editor.chain().focus().undo().run()
      },
      redo: () => {
        serialization.markUserIntent()
        editor.chain().focus().redo().run()
      },
      flush: () => serialization.flush(editor),
      getMarkdownSelection: () =>
        docSelectionToMarkdownSelection(
          editor.state.doc,
          serialization.currentValue(),
          editor.state.selection,
        ),
      focusAtPoint,
      focus: (position?: "start" | "end") => {
        if (!editor || editor.isDestroyed || !editor.isEditable) return
        if (position === "end") {
          // A note ending with a database gets an empty line to write on.
          editor.view.dispatch(selectEndOfNote(editor.state))
          editor.view.focus()
          return
        }
        editor.chain().focus("start").run()
      },
    }
    editorRef.current = handle
    return () => {
      if (editorRef.current === handle) editorRef.current = null as never
    }
  }, [editor, editorRef, serialization, focusAtPoint])

  // Make vault/note paths reachable from inside extensions/node views.
  React.useEffect(() => {
    if (!editor) return
    setAssetContext(editor, { vaultPath: vaultPath ?? "", notePath: notePath ?? "", noteId })
  }, [editor, vaultPath, notePath, noteId])

  // Register the transclusion content fetcher so TransclusionNode NodeViews can
  // resolve note content without prop-drilling through the extension system.
  React.useEffect(() => {
    if (!editor || editor.isDestroyed || !fetchTransclusion) return
    setTransclusionFetcher(editor, fetchTransclusion)
  }, [editor, fetchTransclusion])

  React.useEffect(() => {
    void primeAssetConverter()
  }, [])

  React.useEffect(() => {
    if (!editor || editor.isDestroyed || !editable) return
    let dispose: (() => void) | undefined
    let cancelled = false
    const controller = new AbortController()
    const view = editor.view
    void bindTauriFileDrop(
      view,
      (clientX, clientY) => {
        if (editor.isDestroyed) return null
        return getTauriDropPosForView(view, clientX, clientY)
      },
      controller.signal,
    ).then((unsub) => {
      if (cancelled) unsub()
      else dispose = unsub
    })
    return () => {
      cancelled = true
      controller.abort()
      dispose?.()
    }
  }, [editor, editable])

  // ── Slash-trigger subscription: render a single BlockInsertPanel when the
  // SlashMenu extension publishes state to editor.storage.slashMenu. ─────────
  const [slashState, setSlashState] = React.useState<SlashTriggerState | null>(null)
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const read = () => {
      if (editor.isDestroyed) return
      const s = readSlashStorage(editor)
      if (!s) {
        setSlashState(null)
        return
      }
      if (s.open) {
        window.dispatchEvent(new Event(CLOSE_BLOCK_MENUS_EVENT))
        closeMenu()
        setWikiLinkContext(null)
      }
      // Snapshot so React diff fires.
      setSlashState({ ...s })
    }
    read()
    window.addEventListener(SLASH_TRIGGER_EVENT, read)
    return () => window.removeEventListener(SLASH_TRIGGER_EVENT, read)
  }, [closeMenu, editor])

  // The Suggestion plugin can keep its range active after a pointer click
  // moves focus away from the editor. Close both the React panel and the
  // plugin at the same boundary so the next key cannot reopen the old slash
  // command.
  React.useEffect(() => {
    if (!editor || editor.isDestroyed || !editable || !slashState?.open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (target.closest(".amby-block-panel--insert")) return
      dismissSlashMenu(editor)
    }
    document.addEventListener("pointerdown", onPointerDown, true)
    return () => document.removeEventListener("pointerdown", onPointerDown, true)
  }, [editable, editor, slashState?.open])

  React.useEffect(() => {
    const closeEditorMenus = () => {
      suppressSelectionMenuRef.current = true
      closeMenu()
      setWikiLinkContext(null)
      setInlineUnlink(null)
      if (editor && !editor.isDestroyed) {
        dismissSlashMenu(editor)
        dismissInlineSuggest(editor)
      }
    }
    window.addEventListener(CLOSE_EDITOR_MENUS_EVENT, closeEditorMenus)
    return () => window.removeEventListener(CLOSE_EDITOR_MENUS_EVENT, closeEditorMenus)
  }, [closeMenu, editor])

  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const editorDom = editor.view.dom
    const resetSelectionMenuSuppression = (event: MouseEvent) => {
      // A normal primary click begins a new text interaction. Ctrl+click on
      // macOS is reserved for the block context menu and must stay suppressed.
      if (event.button === 0 && !event.ctrlKey) suppressSelectionMenuRef.current = false
    }
    editorDom.addEventListener("mousedown", resetSelectionMenuSuppression, true)
    return () => editorDom.removeEventListener("mousedown", resetSelectionMenuSuppression, true)
  }, [editor])

  const keepInlineUnlinkOpen = React.useCallback(() => {
    if (!unlinkCloseTimerRef.current) return
    clearTimeout(unlinkCloseTimerRef.current)
    unlinkCloseTimerRef.current = null
  }, [])

  const closeInlineUnlinkSoon = React.useCallback(() => {
    keepInlineUnlinkOpen()
    unlinkCloseTimerRef.current = setTimeout(() => setInlineUnlink(null), 160)
  }, [keepInlineUnlinkOpen])

  React.useEffect(() => {
    if (!editor || editor.isDestroyed || !editable) return
    const editorDom = editor.view.dom
    const onPointerOver = (event: PointerEvent) => {
      const source = event.target
      if (!(source instanceof Element)) return
      const token = source.closest<HTMLElement>("[data-amby-inline-unlink=true]")
      if (!token || !editorDom.contains(token)) return
      keepInlineUnlinkOpen()
      const range = inlineTokenRange(editor.view, token)
      const replacement = token.dataset.ambyReplacement
      const written = token.dataset.ambySource
      if (!range || replacement == null || written == null) return
      const rect = token.getBoundingClientRect()
      setInlineUnlink({
        from: range.from,
        to: range.to,
        source: written,
        replacement,
        left: clamp((rect.left + rect.right) / 2, 70, window.innerWidth - 70),
        top: Math.min(rect.bottom + 6, window.innerHeight - 38),
      })
    }
    const onPointerOut = (event: PointerEvent) => {
      const source = event.target
      if (!(source instanceof Element)) return
      const token = source.closest<HTMLElement>("[data-amby-inline-unlink=true]")
      if (!token) return
      const next = event.relatedTarget
      if (next instanceof Node && token.contains(next)) return
      closeInlineUnlinkSoon()
    }
    editorDom.addEventListener("pointerover", onPointerOver)
    editorDom.addEventListener("pointerout", onPointerOut)
    return () => {
      editorDom.removeEventListener("pointerover", onPointerOver)
      editorDom.removeEventListener("pointerout", onPointerOut)
      keepInlineUnlinkOpen()
    }
  }, [closeInlineUnlinkSoon, editable, editor, keepInlineUnlinkOpen])

  function unlinkInlineToken() {
    if (!editor || editor.isDestroyed || !inlineUnlink) return
    const { from, to, source, replacement } = inlineUnlink
    if (
      from < 0 ||
      to <= from ||
      to > editor.state.doc.content.size ||
      // The note changed since the control appeared: never replace other text.
      editor.state.doc.textBetween(from, to) !== source
    ) {
      setInlineUnlink(null)
      return
    }
    serialization.markUserIntent()
    editor.view.dispatch(editor.state.tr.insertText(replacement, from, to))
    editor.view.focus()
    setInlineUnlink(null)
  }

  const slashAnchor = React.useMemo(() => {
    const r = slashState?.rect
    if (!r) return null
    return {
      left: r.left,
      top: r.top,
      right: r.right,
      bottom: r.bottom,
      width: r.width,
      height: r.height,
    }
  }, [slashState])

  return (
    <div
      ref={wrapperRef}
      className="amby-tiptap relative min-h-[360px] pb-24"
      data-editor-readonly={isReadOnly ? "true" : "false"}
      onClick={(event) => {
        if (touch) return
        // The empty page inside the editor (under the last block, beside columns, or in
        // the inter-line gap between text lines): the cursor goes to the nearest line at X,
        // or to the end of the note.
        if (!editor || editor.isDestroyed || !editor.isEditable || event.button !== 0) return
        const target = event.target as HTMLElement
        const isContainerGap =
          target === event.currentTarget ||
          target === editor.view.dom ||
          target.classList.contains("amby-column-content")
        if (!isContainerGap) return
        focusAtPoint(event.clientX, event.clientY)
      }}
      // A press counts as well as a key: ProseMirror marks a mouse selection as "pointer" only when
      // the browser reports it within 50 ms, so on a busy machine a change made from the toolbar
      // would be shown and never saved. React also brings here the presses in portaled menus.
      onPointerDownCapture={() => {
        serialization.markUserIntent()
      }}
      onKeyDownCapture={() => {
        serialization.markUserIntent()
      }}
      onInputCapture={() => {
        serialization.markUserIntent()
      }}
      onPasteCapture={() => {
        serialization.markUserIntent()
      }}
      onCutCapture={() => {
        serialization.markUserIntent()
      }}
      onDropCapture={() => {
        serialization.markUserIntent()
      }}
    >
      {editor && find && (
        <FindBar
          editor={editor}
          initialQuery={find.query}
          request={find.request}
          onClose={() => setFind(null)}
        />
      )}
      {editor && editable && menu.open && menu.image && (
        <ImageToolbar
          editor={editor}
          left={menu.left}
          right={menu.right}
          top={menu.top}
          hidden={menu.hidden}
        />
      )}
      {editor && editable && !touch && menu.open && !menu.image && (
        <BubbleToolbar
          key={menu.linkRequest ?? 0}
          editor={editor}
          left={menu.left}
          right={menu.right}
          top={menu.top}
          hidden={menu.hidden}
          initialPanel={menu.linkRequest ? "link" : null}
        />
      )}
      {editor &&
        editable &&
        inlineUnlink &&
        createPortal(
          <Button
            variant="outline"
            size={null}
            type="button"
            className="fixed z-popover -translate-x-1/2 gap-1.5 rounded-md border-line bg-surface-overlay px-2.5 py-1.5 text-xs font-medium text-fg shadow-3 h-auto min-w-0 shrink text-left whitespace-normal dark:border-line dark:bg-surface-overlay dark:hover:bg-surface-hover"
            style={{ left: inlineUnlink.left, top: inlineUnlink.top }}
            onPointerEnter={keepInlineUnlinkOpen}
            onPointerLeave={closeInlineUnlinkSoon}
            onMouseDown={(event) => event.preventDefault()}
            onClick={unlinkInlineToken}
          >
            <Link2Off className="size-3.5 text-fg-muted" />
            {i18n.t("editor.unlink")}
          </Button>,
          document.body,
        )}
      {editor && editable && !isReadOnly && blockHandlesEnabled(profile) && (
        <BlockHandles editor={editor} vaultPath={vaultPath} notePath={notePath} />
      )}
      {notePages ? (
        <NotePageControls
          editor={editor}
          source={notePages}
          noteId={noteId}
          notePath={notePath}
          vaultPath={vaultPath}
          dragEnabled={!touch}
        >
          <EditorContent editor={editor} />
        </NotePageControls>
      ) : (
        <EditorContent editor={editor} />
      )}
      {editor && lightbox && (
        <ImageLightbox
          editor={editor}
          pictures={lightbox.pictures}
          start={lightbox.start}
          onClose={() => setLightbox(null)}
        />
      )}
      {editor && editable && (
        <ImageCropHost editor={editor} request={cropRequest} onClose={() => setCropRequest(null)} />
      )}
      {editor && (
        <WikiLinkContextMenu
          editor={editor}
          context={wikiLinkContext}
          onNavigate={(raw) => {
            setWikiLinkContext(null)
            onWikiLinkClick?.(raw)
          }}
          onClose={() => setWikiLinkContext(null)}
        />
      )}
      {editor && editable && <InlineSuggestPanel editor={editor} />}
      {editor && editable && !isReadOnly && !touch && <TableControls editor={editor} />}
      {editor &&
        !editor.isDestroyed &&
        editorExtensionContributions.map((contribution) =>
          contribution.TiptapPluginBridge ? (
            <contribution.TiptapPluginBridge key={contribution.id} editor={editor} />
          ) : null,
        )}
      {editor && editable && slashState?.open && slashState.range && slashAnchor && (
        <BlockInsertPanel
          editor={editor}
          vaultPath={vaultPath}
          notePath={notePath}
          source="slash"
          range={slashState.range}
          slashQuery={slashState.query}
          anchorRect={slashAnchor}
          onClose={() => dismissSlashMenu(editor)}
        />
      )}
    </div>
  )
}
