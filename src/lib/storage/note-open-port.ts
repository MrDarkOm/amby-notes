import { traceOperation } from "../logger"
import { getAdapter } from "./adapter-instance"
import type { NoteOpenOutcome } from "./types"

/** A note's text, metadata and properties in one call, so opening it crosses the bridge once. */
export const openNote = (vaultPath: string, noteId: string): Promise<NoteOpenOutcome> =>
  traceOperation("storage.read_note", { noteId }, (operationId) =>
    getAdapter().openNote(vaultPath, noteId, operationId),
  )
