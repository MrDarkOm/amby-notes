import type { Editor } from "@tiptap/core"
import { closeHistory } from "@tiptap/pm/history"
import { Selection, type Transaction } from "@tiptap/pm/state"
import { canSplit } from "@tiptap/pm/transform"
import type { EditorTarget } from "@/lib/modules/host/editor-targets"

function addText(tr: Transaction, at: number, text: string): void {
  const paragraph = tr.doc.type.schema.nodes.paragraph
  let pos = at
  text.split("\n").forEach((line, index) => {
    if (index > 0) {
      const parent = tr.doc.resolve(pos).parent
      if (parent.type.spec.code) {
        tr.insertText("\n", pos)
        pos += 1
      } else {
        // The line after a heading is ordinary text, as when Enter is pressed at its end.
        const after = parent.type.name === "heading" ? [{ type: paragraph }] : undefined
        if (canSplit(tr.doc, pos, 1, after)) {
          tr.split(pos, 1, after)
          pos += 2
        } else {
          tr.insertText(" ", pos)
          pos += 1
        }
      }
    }
    if (line) {
      tr.insertText(line, pos)
      pos += line.length
    }
  })
}

/** The cursor of the rich-text editor (the end of a selection) as a place that follows the text. */
export function captureTiptapTarget(editor: Editor, noteId: string): EditorTarget | null {
  if (editor.isDestroyed || !editor.isEditable) return null
  const { $to } = editor.state.selection
  const place = $to.parent.inlineContent ? $to : Selection.near($to, 1).$from
  if (!place.parent.inlineContent) return null

  let pos: number | null = place.pos
  const follow = ({
    transaction,
    appendedTransactions = [],
  }: {
    transaction: Transaction
    appendedTransactions?: Transaction[]
  }) => {
    for (const { docChanged, mapping } of [transaction, ...appendedTransactions]) {
      if (pos === null || !docChanged) continue
      const mapped = mapping.mapResult(pos, 1)
      pos = mapped.deletedAcross ? null : mapped.pos
    }
  }
  editor.on("transaction", follow)

  return {
    noteId,
    release: () => {
      editor.off("transaction", follow)
    },
    insertText: (text) => {
      if (pos === null || editor.isDestroyed) return "targetGone"
      if (!editor.isEditable) return "readOnly"
      const { state, view } = editor
      const $pos = state.doc.resolve(pos)
      if (!$pos.parent.inlineContent) return "targetGone"
      const tr = closeHistory(state.tr)
      const cursorIsHere = state.selection.empty && state.selection.from === pos
      addText(tr, pos, text)
      if (cursorIsHere && view.hasFocus()) tr.scrollIntoView()
      view.dispatch(tr)
      return editor.state.doc.eq(state.doc) ? "readOnly" : "inserted"
    },
  }
}
