import { flushSync } from "react-dom"
import { hasUnsavedAutosave } from "../autosave/autosave-lifecycle"
import type { EditorViewSession } from "../editor/editor-view-session"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { useDocStore } from "../use-doc-store"

export const HIDDEN_DOCUMENT_EDITOR_LIMIT = 4

type EvictEditor = () => boolean

/** One LRU per workspace window. Showing an editor in any pane refreshes its position. */
export class DocumentEditorRetention {
  private editors = new Map<EvictEditor, boolean>()
  private scheduled = false

  show(editor: EvictEditor) {
    this.editors.delete(editor)
    this.editors.set(editor, true)
  }

  hide(editor: EvictEditor) {
    if (this.editors.has(editor)) this.editors.set(editor, false)
  }

  remove(editor: EvictEditor) {
    this.editors.delete(editor)
  }

  schedulePrune = () => {
    if (this.scheduled) return
    this.scheduled = true
    // Wait for every pane's visibility to commit before picking eviction candidates.
    queueMicrotask(() => {
      this.scheduled = false
      if (this.editors.size <= HIDDEN_DOCUMENT_EDITOR_LIMIT) return
      // Commit the eviction in the same turn as the final dirty/serialization checks.
      flushSync(() => this.prune())
    })
  }

  prune() {
    const hidden = [...this.editors].filter(([, visible]) => !visible)
    const excess = hidden.length - HIDDEN_DOCUMENT_EDITOR_LIMIT
    for (const [editor] of hidden.slice(0, Math.max(0, excess))) {
      if (editor()) this.remove(editor)
    }
  }
}

export function prepareMarkdownEditorEviction(
  documentId: string,
  generation: number,
  session: EditorViewSession,
): boolean {
  const editor = session.mounted
  if (!editor?.flush()) return false

  // Publishing a pending edit can schedule a save synchronously. Inspect afterwards.
  const docs = useDocStore.getState()
  const notices = useNoteNoticesStore.getState()
  const doc = docs.openDocs[documentId]
  if (
    !doc ||
    doc.externallyDeleted ||
    docs.unsavedFileIds.has(documentId) ||
    docs.externalConflicts[documentId] ||
    notices.saveFailed[documentId] ||
    notices.draftOffers[documentId] ||
    hasUnsavedAutosave({ generation, kind: "markdown", documentId })
  ) {
    return false
  }

  session.saved = editor.capture()
  return true
}
