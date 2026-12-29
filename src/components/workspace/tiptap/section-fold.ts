import { Extension, type Editor } from "@tiptap/core"
import type { Node as PMNode } from "@tiptap/pm/model"
import {
  AllSelection,
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state"
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view"

import i18n from "@/lib/i18n"
import { isMacHost } from "@/lib/platform"
import { REVEAL_ANCHOR_EVENT } from "../anchor-navigation"
import { notifyOutlineChanged, registerOutlineSource } from "../outline/outline-registry"
import { readFind } from "./find-in-note"
import { notePagesKey, revealNotePageAt } from "./note-pages"
import {
  detailsSummary,
  isFoldable,
  isWholeDetails,
  sectionRange,
  type SectionRange,
} from "./section-range"

// Folding of heading sections and `<details>` blocks in Live Preview and Read. It is view
// state: only decorations, so nothing of it reaches the file, the save gate or undo.
//
// The one rule that keeps edits visible: a fold lasts only while what it hides is untouched
// and neither the caret nor the current search match is inside it.

interface Fold {
  /** Position of the folded heading or `<details>` block. */
  pos: number
  /** What it hides; `null` for a `<details>` that is one block and shows only its summary. */
  range: SectionRange | null
}

interface FoldState {
  folds: Fold[]
  /** The block under the pointer, which offers its toggle. */
  hover: number | null
  /** What the folds hide; empty while nothing is folded. */
  hidden: DecorationSet
}

type FoldAction = { fold: number } | { unfold: number[] } | { hover: number | null }

const sectionFoldKey = new PluginKey<FoldState>("ambySectionFold")

/** Index and position of the top-level block that starts at `pos`. */
function blockIndexAt(doc: PMNode, pos: number): number | null {
  if (pos < 0 || pos >= doc.content.size) return null
  const $pos = doc.resolve(pos)
  return $pos.depth === 0 && $pos.nodeAfter ? $pos.index(0) : null
}

function foldAt(doc: PMNode, pos: number): Fold | null {
  const index = blockIndexAt(doc, pos)
  if (index === null) return null
  const node = doc.child(index)
  if (!isFoldable(node)) return null
  if (isWholeDetails(node)) return { pos, range: null }
  const range = sectionRange(doc, index, pos)
  return range && { pos, range }
}

/** The button that folds a block: in the heading's line, or floating beside raw HTML. */
function toggleWidget(pos: number, node: PMNode, folded: boolean): Decoration | null {
  const heading = node.type.name === "heading"
  return Decoration.widget(
    heading ? pos + node.nodeSize - 1 : pos,
    (view, getPos) => {
      const button = document.createElement("button")
      button.type = "button"
      button.className = "amby-fold-toggle"
      button.setAttribute("aria-expanded", String(!folded))
      const label = i18n.t(folded ? "editor.fold.expand" : "editor.fold.collapse")
      button.setAttribute("aria-label", label)
      button.title = label
      // While the note is edited the keys below do this; Tab must not stop at every heading.
      button.tabIndex = view.editable ? -1 : 0
      button.addEventListener("mousedown", (event) => event.preventDefault())
      button.addEventListener("click", (event) => {
        event.preventDefault()
        const at = getPos()
        if (at === undefined) return
        toggleSectionFold(view, heading ? view.state.doc.resolve(at).before() : at)
      })
      if (heading) return button
      const anchor = document.createElement("div")
      anchor.className = "amby-fold-anchor"
      anchor.contentEditable = "false"
      anchor.append(button)
      return anchor
    },
    {
      side: heading ? 1 : -1,
      key: `fold-${heading ? "h" : "d"}-${folded}`,
      ignoreSelection: true,
      stopEvent: () => true,
      fold: true,
    },
  )
}

/** Whether the block has something to fold, judged by its neighbour alone. */
function offersFold(doc: PMNode, pos: number): PMNode | null {
  const index = blockIndexAt(doc, pos)
  if (index === null) return null
  const node = doc.child(index)
  if (!isFoldable(node)) return null
  if (isWholeDetails(node)) return node
  const next = index + 1 < doc.childCount ? doc.child(index + 1) : null
  const nothing =
    next === null ||
    (node.type.name === "heading" &&
      next.type.name === "heading" &&
      Number(next.attrs.level) <= Number(node.attrs.level))
  return nothing ? null : node
}

/**
 * Only the folded blocks, the one with the caret and the one under the pointer have a toggle,
 * so a long note with nothing folded costs nothing to open or to type in.
 */
function drawn(state: EditorState): DecorationSet | null {
  const value = sectionFoldKey.getState(state)
  if (!value) return null
  const { doc, selection } = state
  const folded = new Set(value.folds.map((fold) => fold.pos))
  const shown = new Set(folded)
  if (value.hover !== null) shown.add(value.hover)
  const { $from } = selection
  if ($from.depth) shown.add($from.before(1))
  else if (selection instanceof NodeSelection) shown.add(selection.from)
  const toggles: Decoration[] = []
  for (const pos of shown) {
    const node = offersFold(doc, pos)
    const widget = node && toggleWidget(pos, node, folded.has(pos))
    if (widget) toggles.push(widget)
  }
  return toggles.length ? value.hidden.add(doc, toggles) : value.hidden
}

function hiddenDecorations(doc: PMNode, folds: readonly Fold[]): Decoration[] {
  const decorations: Decoration[] = []
  for (const fold of folds) {
    const node = doc.nodeAt(fold.pos)
    if (!node) continue
    // A folded `<details>` shows its summary in place of its source.
    const details = node.type.name === "opaqueHtmlBlock"
    decorations.push(
      Decoration.node(fold.pos, fold.pos + node.nodeSize, {
        class: details ? "amby-folded amby-folded-source" : "amby-folded",
        ...(details ? { "data-amby-summary": detailsSummary(node) } : {}),
      }),
    )
    if (!fold.range) continue
    doc.nodesBetween(fold.range.from, fold.range.to, (child, pos, parent) => {
      if (parent === doc && pos >= fold.range!.from && pos < fold.range!.to) {
        decorations.push(Decoration.node(pos, pos + child.nodeSize, { class: "amby-fold-hidden" }))
      }
      return false
    })
  }
  return decorations
}

/** The folds that still hide exactly what they hid before the change. */
function keptFolds(tr: Transaction, before: PMNode, folds: readonly Fold[]): Fold[] {
  const kept: Fold[] = []
  for (const fold of folds) {
    const mapped = tr.mapping.mapResult(fold.pos, 1)
    if (mapped.deletedAfter) continue
    const next = foldAt(tr.doc, mapped.pos)
    if (!next || !next.range !== !fold.range) continue
    if (
      fold.range &&
      !before.content
        .cut(fold.range.from, fold.range.to)
        .eq(tr.doc.content.cut(next.range!.from, next.range!.to))
    ) {
      continue
    }
    kept.push(next)
  }
  return kept
}

/** The folds that would hide the caret, the current match or the way out of themselves. */
function foldsToOpen(state: EditorState, folds: readonly Fold[]): number[] {
  const { selection } = state
  const find = readFind(state)
  const match = find.matches[find.current]
  const pages = notePagesKey.getState(state)
  const pageHeading =
    pages && pages.active !== null ? pages.pages[pages.active]?.heading : undefined
  const open: number[] = []
  for (const { pos, range } of folds) {
    if (!range) continue
    const inside = (at: number) => at > range.from && at < range.to
    const selected =
      selection instanceof NodeSelection
        ? selection.from >= range.from && selection.from < range.to
        : !(selection instanceof AllSelection) &&
          (inside(selection.anchor) || inside(selection.head))
    // The heading of the open page is not on screen, so nothing could unfold it.
    if (
      selected ||
      (match && match.to > range.from && match.from < range.to) ||
      pos === pageHeading
    )
      open.push(pos)
  }
  return open
}

function dispatchFold(view: EditorView, action: FoldAction) {
  view.dispatch(view.state.tr.setMeta(sectionFoldKey, action).setMeta("addToHistory", false))
}

function hoverBlock(view: EditorView, target: EventTarget | null) {
  let block = target instanceof Node ? target : null
  while (block && block.parentNode !== view.dom) block = block.parentNode
  // The floating toggle of a `<details>` belongs to the block it is beside.
  if (block instanceof HTMLElement && block.classList.contains("amby-fold-anchor")) return
  if (view.composing) return
  let hover: number | null = null
  if (block) {
    const at = view.posAtDOM(block, 0)
    const $at = view.state.doc.resolve(Math.max(0, at))
    hover = $at.depth ? $at.before(1) : $at.pos
  }
  if (sectionFoldKey.getState(view.state)?.hover !== hover) dispatchFold(view, { hover })
}

export function foldedPositions(state: EditorState): number[] {
  return sectionFoldKey.getState(state)?.folds.map((fold) => fold.pos) ?? []
}

/** Folds or unfolds the block at `pos`. A caret in what gets hidden moves to the heading. */
export function toggleSectionFold(view: EditorView, pos: number, folded?: boolean): boolean {
  const open = foldedPositions(view.state).includes(pos)
  if (folded === undefined) folded = !open
  if (folded === open) return false
  if (!folded) {
    dispatchFold(view, { unfold: [pos] })
    return true
  }
  const fold = foldAt(view.state.doc, pos)
  if (!fold) return false
  const tr = view.state.tr.setMeta(sectionFoldKey, { fold: pos } satisfies FoldAction)
  const { from, to } = view.state.selection
  if (fold.range && to > fold.range.from && from < fold.range.to) {
    tr.setSelection(Selection.near(tr.doc.resolve(fold.range.from), -1))
  }
  view.dispatch(tr.setMeta("addToHistory", false))
  return true
}

/** Opens every fold that hides the block at `position`. */
function revealFolded(view: EditorView, position: number) {
  const state = sectionFoldKey.getState(view.state)
  const hiding = state?.folds.filter(
    (fold) => fold.range && position >= fold.range.from && position < fold.range.to,
  )
  if (hiding?.length) dispatchFold(view, { unfold: hiding.map((fold) => fold.pos) })
}

/** The keyboard: fold the section the caret is in, or unfold the block it is on. */
export function foldAtCaret(view: EditorView, folded: boolean): boolean {
  const { doc, selection } = view.state
  let index = selection.$from.index(0)
  if (index >= doc.childCount) return false
  let pos = 0
  for (let i = 0; i < index; i += 1) pos += doc.child(i).nodeSize
  if (!folded) return toggleSectionFold(view, pos, false)
  // The block itself, or the nearest one above whose section holds the caret.
  const caret = pos
  for (; index >= 0; index -= 1) {
    const fold = foldAt(doc, pos)
    if (fold && (pos === caret || (fold.range && caret < fold.range.to))) {
      if (!foldedPositions(view.state).includes(pos)) return toggleSectionFold(view, pos, true)
    }
    if (index > 0) pos -= doc.child(index - 1).nodeSize
  }
  return false
}

/**
 * Backspace at the start of the block after a fold, or Delete at the end of a folded heading,
 * would change text that is not on screen: the first press only shows it.
 */
export function openInsteadOfDeleting(view: EditorView, direction: "back" | "forward"): boolean {
  const { selection, doc } = view.state
  const folds = sectionFoldKey.getState(view.state)?.folds
  if (!folds?.length || !selection.empty) return false
  const { $from } = selection
  if (direction === "back") {
    if (!$from.depth) return false
    const start = $from.before(1)
    const atStart = Selection.findFrom(doc.resolve(start), 1)?.from === selection.from
    const hiding = atStart ? folds.filter((fold) => fold.range?.to === start) : []
    if (!hiding.length) return false
    dispatchFold(view, { unfold: hiding.map((fold) => fold.pos) })
    return true
  }
  if (!$from.depth || $from.parentOffset !== $from.parent.content.size) return false
  const fold = folds.find((item) => item.range && item.pos === $from.before(1))
  if (!fold) return false
  dispatchFold(view, { unfold: [fold.pos] })
  return true
}

function headingBlocks(doc: PMNode): { pos: number; node: PMNode }[] {
  const found: { pos: number; node: PMNode }[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === "heading") found.push({ pos, node })
    // Headings in quotes, lists and callouts are their contents, not parts of the note.
    return node.type.name === "columnSet" || node.type.name === "column"
  })
  return found
}

function revealHeading(view: EditorView, editor: Editor, index: number) {
  const target = headingBlocks(view.state.doc)[index]
  if (!target) return
  revealFolded(view, target.pos)
  revealNotePageAt(editor, target.pos)
  if (view.editable) {
    view.dispatch(
      view.state.tr
        .setSelection(
          Selection.near(view.state.doc.resolve(target.pos + target.node.nodeSize - 1), -1),
        )
        .setMeta("addToHistory", false),
    )
    // On a phone the focus would raise the keyboard over what was asked for.
    if (window.matchMedia("(pointer: fine)").matches) view.dom.focus({ preventScroll: true })
  }
  const dom = view.nodeDOM(target.pos)
  if (!(dom instanceof HTMLElement)) return
  // The heading of an open page is on its tab, so show the top of that page instead.
  const shown = dom.hasAttribute("data-note-page-hidden") ? view.dom : dom
  shown.scrollIntoView({ block: "start" })
}

function sectionFoldPlugin(editor: Editor): Plugin<FoldState> {
  return new Plugin<FoldState>({
    key: sectionFoldKey,
    state: {
      init: () => ({ folds: [], hover: null, hidden: DecorationSet.empty }),
      apply(tr, value, oldState) {
        const action = tr.getMeta(sectionFoldKey) as FoldAction | undefined
        if (!tr.docChanged && !action) return value
        let { folds, hover } = value
        if (tr.docChanged) {
          if (folds.length) folds = keptFolds(tr, oldState.doc, folds)
          if (hover !== null) hover = tr.mapping.map(hover, 1)
        }
        if (action && "hover" in action) hover = action.hover
        else if (action && "fold" in action) {
          const fold = foldAt(tr.doc, action.fold)
          if (fold && !folds.some((item) => item.pos === fold.pos)) {
            folds = [...folds, fold].sort((a, b) => a.pos - b.pos)
          }
        } else if (action) {
          folds = folds.filter((fold) => !action.unfold.includes(fold.pos))
        }
        const hidden = folds.length
          ? DecorationSet.create(tr.doc, hiddenDecorations(tr.doc, folds))
          : DecorationSet.empty
        return { folds, hover, hidden }
      },
    },
    appendTransaction(_transactions, _oldState, state) {
      const folds = sectionFoldKey.getState(state)?.folds
      if (!folds?.length) return null
      const unfold = foldsToOpen(state, folds)
      return unfold.length
        ? state.tr
            .setMeta(sectionFoldKey, { unfold } satisfies FoldAction)
            .setMeta("addToHistory", false)
        : null
    },
    props: {
      decorations: drawn,
      handleDOMEvents: {
        mouseover(view, event) {
          hoverBlock(view, event.target)
          return false
        },
        mouseleave(view) {
          hoverBlock(view, null)
          return false
        },
      },
    },
    view(view) {
      const reveal = (event: Event) => {
        const target = event.target
        if (target instanceof HTMLElement && target !== view.dom) {
          revealFolded(view, view.posAtDOM(target, 0) - 1)
        }
      }
      view.dom.addEventListener(REVEAL_ANCHOR_EVENT, reveal)
      // Reuse positions for this immutable document, but measure the live DOM
      // on each scroll because folding and image loads change the geometry.
      let cachedDoc: PMNode | undefined
      let cachedBlocks: ReturnType<typeof headingBlocks> = []
      const blocks = () => {
        if (view.state.doc !== cachedDoc) {
          cachedBlocks = headingBlocks(view.state.doc)
          cachedDoc = view.state.doc
        }
        return cachedBlocks
      }
      const unregister = registerOutlineSource(view.dom, {
        headings: () =>
          blocks().map(({ node }) => ({
            level: Number(node.attrs.level),
            text: node.textContent.trim(),
          })),
        reveal: (index) => revealHeading(view, editor, index),
        tops: () =>
          blocks().map(({ pos }) => {
            const dom = view.nodeDOM(pos)
            const box = dom instanceof HTMLElement ? dom.getBoundingClientRect() : null
            return box?.height ? box.top : null
          }),
      })
      return {
        update(next, previous) {
          if (next.state.doc !== previous.doc) notifyOutlineChanged()
        },
        destroy() {
          view.dom.removeEventListener(REVEAL_ANCHOR_EVENT, reveal)
          unregister()
        },
      }
    },
  })
}

/** The same keys as in Source mode (CodeMirror's). */
export const SectionFold = Extension.create({
  name: "sectionFold",
  // Before the keys that join or delete blocks.
  priority: 200,

  addProseMirrorPlugins() {
    return [sectionFoldPlugin(this.editor)]
  },

  addKeyboardShortcuts() {
    const mac = isMacHost()
    const back = () => openInsteadOfDeleting(this.editor.view, "back")
    const forward = () => openInsteadOfDeleting(this.editor.view, "forward")
    return {
      [mac ? "Mod-Alt-[" : "Ctrl-Shift-["]: () => foldAtCaret(this.editor.view, true),
      [mac ? "Mod-Alt-]" : "Ctrl-Shift-]"]: () => foldAtCaret(this.editor.view, false),
      Backspace: back,
      "Mod-Backspace": back,
      "Alt-Backspace": back,
      Delete: forward,
      "Mod-Delete": forward,
    }
  },
})
