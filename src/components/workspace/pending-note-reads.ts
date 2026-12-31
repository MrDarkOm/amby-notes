// Notes that have been read from disk but are not an open buffer yet (39A). The watcher reloads open
// buffers only, so a load in that state learns here that what it read is out of date.

export interface PendingNoteRead {
  readonly noteId: string
  readonly path: string
  /** Set when a change is reported; the reader clears it before reading again. */
  changed: boolean
  done: () => void
}

const pending = new Set<PendingNoteRead>()

export function trackNoteRead(noteId: string, path: string): PendingNoteRead {
  const read: PendingNoteRead = {
    noteId,
    path,
    changed: false,
    done: () => void pending.delete(read),
  }
  pending.add(read)
  return read
}

export function markPendingNoteReads(affects: (read: PendingNoteRead) => boolean): void {
  for (const read of pending) if (affects(read)) read.changed = true
}
