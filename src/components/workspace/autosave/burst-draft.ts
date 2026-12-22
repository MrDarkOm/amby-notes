// While a person types without a pause, Live Preview does not publish its text: a publication
// re-renders the note and stalls typing in a large one. A crash would then lose everything since
// the last pause, so the editor hands the text of a long burst over here, for the recovery draft
// alone. The document, the unsaved mark and the autosave queue change only on the next pause.

type BurstDraftHandler = (documentId: string, markdown: string | null) => void

let handler: BurstDraftHandler | null = null

/** The autosave layer keeps the drafts. Returns the function that stops listening. */
export function onBurstDraft(next: BurstDraftHandler): () => void {
  handler = next
  return () => {
    if (handler === next) handler = null
  }
}

/** The text of an unfinished burst, or `null` when that text was taken back or replaced. */
export function publishBurstDraft(documentId: string, markdown: string | null): void {
  handler?.(documentId, markdown)
}
