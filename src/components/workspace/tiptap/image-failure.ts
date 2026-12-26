import { useAppNoticesStore } from "../notices/use-app-notices-store"

/**
 * A picture could not be read, copied or saved. The note is not changed and nobody waits for an answer, so
 * it is a warning in the notification centre (docs/notices.md, sections 2.1 and 3), in words.
 */
export function reportImageFailure(): void {
  useAppNoticesStore.getState().post({
    id: "image-failed",
    level: "warning",
    titleKey: "editorToolbar.imageFailed",
    lineKey: "notices.app.nothingChanged",
  })
}

/**
 * A picked picture could not be stored in the note. The cause is not known (a full disk, no access, a file
 * that is too large), so the line suggests what to check and does not claim any of it.
 */
export function reportImageAddFailure(): void {
  useAppNoticesStore.getState().post({
    id: "image-failed",
    level: "warning",
    titleKey: "editorToolbar.imageAddFailed",
    lineKey: "notices.app.notAddedLine",
  })
}

/** A picked file could not be read, was too large or could not be copied; the note is not changed. */
export function reportFileFailure(): void {
  useAppNoticesStore.getState().post({
    id: "file-failed",
    level: "warning",
    titleKey: "editorToolbar.fileFailed",
    lineKey: "notices.app.notAddedLine",
  })
}

/** Pictures inside pasted text could not be stored; the rest of the text is pasted. */
export function reportPastedPicturesLeftOut(): void {
  useAppNoticesStore.getState().post({
    id: "pasted-pictures",
    level: "warning",
    titleKey: "editorToolbar.pastedPicturesFailed",
    lineKey: "notices.app.pastedPicturesLine",
  })
}

/** The note was closed, switched or locked while the pictures of a paste were being stored. */
export function reportPasteDropped(): void {
  useAppNoticesStore.getState().post({
    id: "paste-dropped",
    level: "warning",
    titleKey: "editorToolbar.pasteDropped",
    lineKey: "notices.app.pasteDroppedLine",
  })
}
