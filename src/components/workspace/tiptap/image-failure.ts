import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { useAppNoticesStore } from "../notices/use-app-notices-store"

/** A picture or a file of a note that could not be read, added or pasted, in words. */
export interface MediaRefusal {
  titleKey: string
  lineKey: string
  /** Every failure has its own number, so that the same one again is said again. */
  serial: number
}

let serial = 0

/**
 * The person acted in the note and looks at the note, so the answer is a card of the note
 * (docs/notices.md, section 3). Without a note to say it on, it goes to the notification centre.
 */
function report(noteId: string | undefined, id: string, titleKey: string, lineKey: string): void {
  if (noteId) {
    serial += 1
    useNoteNoticesStore.getState().setMediaRefused(noteId, { titleKey, lineKey, serial })
  } else {
    useAppNoticesStore.getState().post({ id, level: "warning", titleKey, lineKey })
  }
}

/** The next attempt starts clean. */
export function clearMediaFailure(noteId: string | undefined): void {
  if (noteId) useNoteNoticesStore.getState().setMediaRefused(noteId, null)
}

/** A picture could not be read or copied. The note is not changed. */
export function reportImageFailure(noteId?: string): void {
  report(noteId, "image-failed", "editorToolbar.imageFailed", "notices.app.nothingChanged")
}

// The cause is not known (a full disk, no access, a file that is too large), so the line suggests what to
// check and does not claim any of it. It says that the note is unchanged only when nothing was added.
const addLine = (othersAdded: boolean) =>
  othersAdded ? "notices.app.othersAddedLine" : "notices.app.notAddedLine"

/** A picture could not be stored in the note. */
export function reportImageAddFailure(noteId?: string, othersAdded = false): void {
  report(noteId, "image-failed", "editorToolbar.imageAddFailed", addLine(othersAdded))
}

/** A file could not be read, was too large or could not be copied. */
export function reportFileFailure(noteId?: string, othersAdded = false): void {
  report(noteId, "file-failed", "editorToolbar.fileFailed", addLine(othersAdded))
}

/** Pictures inside pasted text could not be stored; the rest of the text is pasted. */
export function reportPastedPicturesLeftOut(noteId?: string): void {
  report(
    noteId,
    "pasted-pictures",
    "editorToolbar.pastedPicturesFailed",
    "notices.app.pastedPicturesLine",
  )
}

/**
 * The note was closed, switched or locked while the pictures of a paste were being stored. The person is
 * elsewhere, so this stays in the notification centre.
 */
export function reportPasteDropped(): void {
  report(undefined, "paste-dropped", "editorToolbar.pasteDropped", "notices.app.pasteDroppedLine")
}
