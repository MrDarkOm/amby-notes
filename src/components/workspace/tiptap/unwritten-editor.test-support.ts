import { vi } from "vitest"
import { useDocStore } from "../use-doc-store"
import { useVaultStore } from "../use-vault-store"
import {
  clearEditorTextUnwritten,
  registerEditorSerialization,
  setEditorTextUnwritten,
} from "./editor-serialization-lifecycle"

/**
 * An editor of an open note with text that is not in the store yet: while `broken`, a flush cannot
 * write it, as when `composeMarkdown` throws. Dispose it at the end of the test.
 */
export function mountUnwrittenEditor(noteId: string, text: string) {
  const mark = { generation: useVaultStore.getState().generation, held: false }
  let pending = true
  // Like the real editor, the mark is set at the first failure and not again.
  let marked = false
  const settle = () => {
    pending = false
    marked = false
    clearEditorTextUnwritten(noteId, mark)
  }
  const discard = vi.fn((id: string) => {
    if (id === noteId) settle()
  })
  const unregister = registerEditorSerialization({
    noteId: () => noteId,
    flush: () => {
      if (!pending) return true
      if (editor.broken) {
        if (!marked) setEditorTextUnwritten(noteId, mark)
        marked = true
        useDocStore.getState().markUnsaved(noteId)
        return false
      }
      settle()
      useDocStore.getState().patchDoc(noteId, { content: text })
      useDocStore.getState().markUnsaved(noteId)
      return true
    },
    discard,
  })
  const editor = {
    broken: true,
    discard,
    /** The person types again. */
    type: () => {
      pending = true
    },
    dispose: () => {
      settle()
      unregister()
    },
  }
  return editor
}
