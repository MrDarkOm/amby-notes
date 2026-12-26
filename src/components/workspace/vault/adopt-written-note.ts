import type { NoteReadOutcome } from "@/lib/storage"
import { hasUnsavedAutosave } from "../autosave/autosave-lifecycle"
import { isUnchangedNoteRevision } from "../external-note-reconciliation"
import { flushNoteText } from "../tiptap/editor-serialization-lifecycle"
import { useDocStore } from "../use-doc-store"
import { useVaultStore } from "../use-vault-store"

/** The open note holds text that is not in its file, or a conflict nobody has answered yet. */
export function hasOpenNoteEdits(noteId: string): boolean {
  const { openDocs, unsavedFileIds, externalConflicts } = useDocStore.getState()
  if (!openDocs[noteId]) return false
  return (
    unsavedFileIds.has(noteId) ||
    Boolean(externalConflicts[noteId]) ||
    // A queued save counts even when the store flag says clean (SAVE-03).
    hasUnsavedAutosave({
      generation: useVaultStore.getState().generation,
      kind: "markdown",
      documentId: noteId,
    })
  )
}

/** Shows text that Amby wrote past the open editor; text typed meanwhile is kept as a conflict. */
export function adoptWrittenNote(noteId: string, note: NoteReadOutcome): void {
  const { openDocs, patchDoc, markSaved, setExternalConflict } = useDocStore.getState()
  let latest = openDocs[noteId]
  if (!latest || isUnchangedNoteRevision(note.revision, latest.revision, undefined)) return
  // An older save can clear the dirty flag during the typing delay.
  const written = flushNoteText(noteId)
  latest = useDocStore.getState().openDocs[noteId] ?? latest
  if (!written || hasOpenNoteEdits(noteId)) {
    setExternalConflict({
      fileId: noteId,
      path: latest.path,
      localContent: latest.content,
      externalContent: note.content,
      externalRevision: note.revision,
      sourceTemplate: note.source,
    })
    return
  }
  patchDoc(noteId, { content: note.content, revision: note.revision, source: note.source })
  markSaved(noteId)
}
