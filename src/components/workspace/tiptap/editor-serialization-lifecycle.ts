import * as React from "react"
import { create } from "zustand"
import { errorType, logger } from "@/lib/logger"
import { useVaultStore } from "../use-vault-store"

/** A mounted rich editor can publish its debounced Markdown before autosave flushes. */
export interface EditorSerializationParticipant {
  /** `false`: the editor holds text that could not be written as Markdown. */
  flush(): boolean | void
  /** Drops the edits of this note that are not published; other notes are left alone. */
  discard?(noteId: string): void
  /** The note whose text this editor holds; absent when it cannot say, so its failure counts for all. */
  noteId?(): string | undefined
  /** The tab whose closing or navigation would unmount this editor. */
  tabKey?: string
}

/** The key of the workspace tab an editor is mounted in; absent outside the tabs. */
export const EditorTabKeyContext = React.createContext<string | undefined>(undefined)

/**
 * Which note editor an editor belongs to. Unlike the tab key, it is always there and never shared:
 * an editor outside the tabs (a database peek) has none.
 */
export const EditorSurfaceContext = React.createContext<string | undefined>(undefined)

const participants = new Set<EditorSerializationParticipant>()

export function registerEditorSerialization(
  participant: EditorSerializationParticipant,
): () => void {
  participants.add(participant)
  return () => participants.delete(participant)
}

/** A participant that throws has not written its text, and must not stop the others. */
function flushParticipant(participant: EditorSerializationParticipant): boolean {
  try {
    return participant.flush() !== false
  } catch (error) {
    logger.error("editor.flush_failed", { errorType: errorType(error) })
    return false
  }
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
    if (!flushParticipant(participant)) written = false
  }
  return written
}

/**
 * Publishes what the editors hold and says whether the note's buffer has all of its text. `false`:
 * the buffer is older than the editor, so it must not be written, kept as a draft or called saved.
 */
export function flushNoteText(noteId: string): boolean {
  let written = true
  for (const participant of [...participants]) {
    if (flushParticipant(participant)) continue
    // The mark alone is not enough: another editor of the note may have set and cleared it since.
    const owner = participant.noteId?.()
    if (owner === undefined || owner === noteId) written = false
  }
  return written && !hasUnwrittenEditorText(noteId)
}

/** The person gave up the edits of the note: its editors show the text of the buffer again. */
export function discardEditorText(noteId: string): void {
  for (const participant of [...participants]) participant.discard?.(noteId)
}

/** The same for the editors of one tab. `false`: unmounting them would lose text. */
export function flushEditorsOfTab(tabKey: string): boolean {
  let written = true
  for (const participant of [...participants]) {
    if (participant.tabKey === tabKey && !flushParticipant(participant)) written = false
  }
  return written
}

export interface UnwrittenText {
  /** The vault generation the text belongs to: the same id in another vault is another note. */
  generation: number
  tabKey?: string
  /** The note editor the text was typed in: see `EditorSurfaceContext`. */
  surface?: string
  /** The editor is gone and its text waits for a retry or for the next editor of the note. */
  held: boolean
}

// Notes with editors that hold text that could not be written, one mark per editor: a save of older
// text that finishes afterwards must not call them saved, and another editor of the note that has
// recovered must not take the protection of the rest away.
const useUnwrittenTextStore = create<{ notes: Record<string, UnwrittenText[]> }>(() => ({
  notes: {},
}))

/** The latest mark of this vault generation. */
const ofThisVault = (marks: UnwrittenText[] | undefined, generation: number) =>
  marks?.filter((text) => text.generation === generation).pop() ?? null

export function setEditorTextUnwritten(noteId: string, text: UnwrittenText): void {
  useUnwrittenTextStore.setState(({ notes }) => ({
    notes: { ...notes, [noteId]: [...(notes[noteId] ?? []).filter((m) => m !== text), text] },
  }))
}

/**
 * Takes back `text`, the very mark its editor set. True when no editor of the note holds unwritten
 * text in this vault any more: only then may the note stop saying that it is not saved.
 */
export function clearEditorTextUnwritten(noteId: string, text: UnwrittenText): boolean {
  const { notes } = useUnwrittenTextStore.getState()
  if (!notes[noteId]?.includes(text)) return false
  const { [noteId]: marks, ...others } = notes
  const left = marks.filter((mark) => mark !== text)
  useUnwrittenTextStore.setState({
    notes: left.length > 0 ? { ...others, [noteId]: left } : others,
  })
  return !ofThisVault(left, useVaultStore.getState().generation)
}

export const unwrittenEditorText = (noteId: string): UnwrittenText | null =>
  ofThisVault(useUnwrittenTextStore.getState().notes[noteId], useVaultStore.getState().generation)

const marksOfSurface = (marks: UnwrittenText[] | undefined, generation: number, surface: string) =>
  marks?.filter((text) => text.generation === generation && text.surface === surface) ?? []

/** Whether this note editor is one that unwritten text of the note was typed in. */
export const holdsUnwrittenText = (noteId: string, surface: string): boolean =>
  marksOfSurface(
    useUnwrittenTextStore.getState().notes[noteId],
    useVaultStore.getState().generation,
    surface,
  ).length > 0

export const hasUnwrittenEditorText = (noteId: string): boolean =>
  unwrittenEditorText(noteId) !== null

export function useUnwrittenEditorText(noteId: string | undefined): UnwrittenText | null {
  const generation = useVaultStore((state) => state.generation)
  return useUnwrittenTextStore((state) =>
    noteId ? ofThisVault(state.notes[noteId], generation) : null,
  )
}

/** Whether an editor of this note editor still shows unwritten text of the note. */
export function useShowsUnwrittenText(noteId: string | undefined, surface: string): boolean {
  const generation = useVaultStore((state) => state.generation)
  return useUnwrittenTextStore((state) =>
    marksOfSurface(noteId ? state.notes[noteId] : undefined, generation, surface).some(
      (text) => !text.held,
    ),
  )
}
