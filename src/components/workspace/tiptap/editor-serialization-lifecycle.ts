import * as React from "react"
import { create } from "zustand"
import { useVaultStore } from "../use-vault-store"

/** A mounted rich editor can publish its debounced Markdown before autosave flushes. */
export interface EditorSerializationParticipant {
  /** `false`: the editor holds text that could not be written as Markdown. */
  flush(): boolean | void
  /** Drops the edits of this note that are not published; other notes are left alone. */
  discard?(noteId: string): void
  /** The tab whose closing or navigation would unmount this editor. */
  tabKey?: string
}

/** The key of the workspace tab an editor is mounted in; absent outside the tabs. */
export const EditorTabKeyContext = React.createContext<string | undefined>(undefined)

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
 * owned by the later autosave lifecycle stage. `false`: some editor could not write its text,
 * or left text behind when it went away that still cannot be written.
 */
export function flushEditorSerializations(): boolean {
  let written = true
  for (const participant of [...participants]) {
    if (participant.flush() === false) written = false
  }
  return written
}

/**
 * Publishes what the editors hold and says whether the note's buffer has all of its text. `false`:
 * the buffer is older than the editor, so it must not be written, kept as a draft or called saved.
 */
export function flushNoteText(noteId: string): boolean {
  flushEditorSerializations()
  return !hasUnwrittenEditorText(noteId)
}

/** The person gave up the edits of the note: its editors show the text of the buffer again. */
export function discardEditorText(noteId: string): void {
  for (const participant of [...participants]) participant.discard?.(noteId)
}

/** The same for the editors of one tab. `false`: unmounting them would lose text. */
export function flushEditorsOfTab(tabKey: string): boolean {
  let written = true
  for (const participant of [...participants]) {
    if (participant.tabKey === tabKey && participant.flush() === false) written = false
  }
  return written
}

export interface UnwrittenText {
  /** The vault generation the text belongs to: the same id in another vault is another note. */
  generation: number
  tabKey?: string
  /** The editor is gone and its text waits for a retry or for the next editor of the note. */
  held: boolean
}

// Notes whose editor holds text that could not be written: a save of older text that finishes
// afterwards must not call them saved, and no other editor of the note may write over the text.
const useUnwrittenTextStore = create<{ notes: Record<string, UnwrittenText> }>(() => ({
  notes: {},
}))

const ofThisVault = (text: UnwrittenText | undefined, generation: number) =>
  text?.generation === generation ? text : null

export function setEditorTextUnwritten(noteId: string, text: UnwrittenText): void {
  useUnwrittenTextStore.setState(({ notes }) => ({ notes: { ...notes, [noteId]: text } }))
}

/**
 * Takes back `text`, the very mark its editor set. False when another editor of the note (or the
 * same id in another vault) has set its own since: an editor that goes away late must not clear it.
 */
export function clearEditorTextUnwritten(noteId: string, text: UnwrittenText): boolean {
  const { notes } = useUnwrittenTextStore.getState()
  if (notes[noteId] !== text) return false
  const { [noteId]: _written, ...rest } = notes
  useUnwrittenTextStore.setState({ notes: rest })
  return true
}

export const unwrittenEditorText = (noteId: string): UnwrittenText | null =>
  ofThisVault(useUnwrittenTextStore.getState().notes[noteId], useVaultStore.getState().generation)

export const hasUnwrittenEditorText = (noteId: string): boolean =>
  unwrittenEditorText(noteId) !== null

export function useUnwrittenEditorText(noteId: string | undefined): UnwrittenText | null {
  const generation = useVaultStore((state) => state.generation)
  return useUnwrittenTextStore((state) =>
    noteId ? ofThisVault(state.notes[noteId], generation) : null,
  )
}
