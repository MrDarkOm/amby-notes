import type { Editor } from "@tiptap/react"
import { Selection, TextSelection } from "@tiptap/pm/state"
import { liftListItem } from "@tiptap/pm/schema-list"
import { moveBlock } from "../tiptap/block-shortcuts"
import { INLINE_INSERT_ITEMS } from "../tiptap/block-insert-items"
import { getAssetContext } from "../tiptap/asset-resolver"
import { markEditorUserIntent } from "../tiptap/editor-user-intent"
import { mergeAdjacentOrderedLists, outdentText } from "../tiptap/indent-shortcut"
import { KEYBOARD_TOOLBAR_HEIGHT } from "./keyboard-store"

/** Run one of the editor's own "insert" items at the caret. */
export function insertItem(editor: Editor, id: string) {
  const item = INLINE_INSERT_ITEMS.find((entry) => entry.id === id)
  if (!item) return
  const context = getAssetContext(editor)
  markEditorUserIntent(editor)
  void item.inline(editor, { vaultPath: context?.vaultPath, notePath: context?.notePath })
}

/** Keep the caret above the toolbar and the panel, which cover the bottom of the text. */
export function revealCaret(editor: Editor) {
  requestAnimationFrame(() => {
    if (editor.isDestroyed) return
    const toolbar = document.querySelector("[data-keyboard-toolbar]")
    if (!toolbar) return
    let scroller: HTMLElement | null = editor.view.dom.parentElement
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) {
      scroller = scroller.parentElement
    }
    if (!scroller) return
    const caret = editor.view.coordsAtPos(editor.state.selection.head)
    const limit = toolbar.getBoundingClientRect().top - KEYBOARD_TOOLBAR_HEIGHT / 4
    if (caret.bottom > limit) scroller.scrollTop += caret.bottom - limit
  })
}

function select(editor: Editor, selection: Selection) {
  editor.view.dispatch(editor.state.tr.setSelection(selection).scrollIntoView())
  revealCaret(editor)
}

function selectAt(editor: Editor, pos: number, bias: 1 | -1) {
  const { doc } = editor.state
  const at = Math.max(0, Math.min(pos, doc.content.size))
  select(editor, Selection.near(doc.resolve(at), bias))
}

export type CaretMove =
  "left" | "right" | "up" | "down" | "line-start" | "line-end" | "doc-start" | "doc-end"

export function moveCaret(editor: Editor, move: CaretMove) {
  const { view, state } = editor
  const { head } = state.selection
  if (move === "doc-start") return select(editor, Selection.atStart(state.doc))
  if (move === "doc-end") return select(editor, Selection.atEnd(state.doc))
  if (move === "left") return selectAt(editor, head - 1, -1)
  if (move === "right") return selectAt(editor, head + 1, 1)
  const caret = view.coordsAtPos(head)
  const height = caret.bottom - caret.top
  const box = view.dom.getBoundingClientRect()
  const middle = caret.top + height / 2
  const target =
    move === "line-start"
      ? { left: box.left + 1, top: middle }
      : move === "line-end"
        ? { left: box.right - 1, top: middle }
        : { left: caret.left, top: move === "up" ? caret.top - height : caret.bottom + height }
  const found = view.posAtCoords(target)
  if (found) selectAt(editor, found.pos, move === "up" ? -1 : 1)
}

/** Delete the selection, or the character before the caret; at the start of a block, join it. */
export function backspace(editor: Editor) {
  markEditorUserIntent(editor)
  const { selection } = editor.state
  if (!selection.empty) {
    editor.view.dispatch(editor.state.tr.deleteSelection().scrollIntoView())
    return
  }
  const { $from } = selection
  if ($from.parentOffset === 0) {
    editor.commands.keyboardShortcut("Backspace")
    return
  }
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc")
  // A code point, so a surrogate pair is never cut in half.
  const last = Array.from(before).pop()?.length ?? 1
  editor.view.dispatch(editor.state.tr.delete($from.pos - last, $from.pos).scrollIntoView())
}

export function enter(editor: Editor) {
  markEditorUserIntent(editor)
  editor.commands.keyboardShortcut("Enter")
  revealCaret(editor)
}

export function outdent(editor: Editor) {
  markEditorUserIntent(editor)
  const { state, dispatch } = editor.view
  const { listItem, taskItem } = state.schema.nodes
  if (listItem && liftListItem(listItem)(state, dispatch)) {
    mergeAdjacentOrderedLists(editor.view.state, editor.view.dispatch)
    return
  }
  if (taskItem && liftListItem(taskItem)(state, dispatch)) return
  outdentText(state, dispatch)
}

export function moveLine(editor: Editor, direction: "up" | "down") {
  markEditorUserIntent(editor)
  moveBlock(direction)(editor.state, editor.view.dispatch)
  revealCaret(editor)
}

/** Select the whole text of the block at the caret. */
export function selectBlock(editor: Editor) {
  const { $from } = editor.state.selection
  if (!$from.parent.isTextblock) return
  select(editor, TextSelection.create(editor.state.doc, $from.start(), $from.end()))
}

export function deleteBlock(editor: Editor) {
  markEditorUserIntent(editor)
  const { $from } = editor.state.selection
  // Inside a list the item goes, not only its text.
  for (let depth = $from.depth; depth > 0; depth--) {
    const name = $from.node(depth).type.name
    if (name === "listItem" || name === "taskItem") {
      editor.commands.deleteNode(name)
      return
    }
  }
  if ($from.depth > 0) editor.commands.deleteNode($from.parent.type.name)
}
