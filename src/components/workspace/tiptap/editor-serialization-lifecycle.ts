/** A mounted rich editor can publish its debounced Markdown before autosave flushes. */
export interface EditorSerializationParticipant {
  /** `false`: the editor holds text that could not be written as Markdown. */
  flush(): boolean | void
}

const participants = new Set<EditorSerializationParticipant>()

export function registerEditorSerialization(
  participant: EditorSerializationParticipant,
): () => void {
  participants.add(participant)
  return () => participants.delete(participant)
}

/**
 * Runs synchronously because a rich editor's serializer only needs to publish
 * its current ProseMirror state into the coordinator. Filesystem I/O remains
 * owned by the later autosave lifecycle stage. `false`: some editor could not write its text.
 */
export function flushEditorSerializations(): boolean {
  let written = true
  for (const participant of participants) {
    if (participant.flush() === false) written = false
  }
  return written
}

// Notes whose editor holds text that could not be written: a save of older text that finishes
// afterwards must not call them saved.
const unwritten = new Set<string>()

export function setEditorTextUnwritten(noteId: string, value: boolean): void {
  if (value) unwritten.add(noteId)
  else unwritten.delete(noteId)
}

export const hasUnwrittenEditorText = (noteId: string): boolean => unwritten.has(noteId)
