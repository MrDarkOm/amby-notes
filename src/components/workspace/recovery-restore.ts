/** `{}` and a Canvas with no nodes and no edges, with nothing else in it. */
function isEmptyCanvas(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  return Object.entries(value).every(
    ([key, list]) =>
      (key === "nodes" || key === "edges") && Array.isArray(list) && list.length === 0,
  )
}

/**
 * Determines whether the recovered draft and the disk content are the same document, avoiding false
 * positive recovery prompts. An "equal" draft is deleted without asking, so the comparison is exact:
 * only line endings are normalized; whitespace at the edges and a Sketch's `appState` still count.
 */
function isEffectivelyEmptyOrEquivalent(diskContent: string, recoveredContent: string): boolean {
  const normalizedDisk = diskContent.replace(/\r\n?/gu, "\n")
  const normalizedRec = recoveredContent.replace(/\r\n?/gu, "\n")
  if (normalizedDisk === normalizedRec) {
    return true
  }

  // Attempt JSON inspection for Canvas and Sketch documents.
  const trimmedDisk = normalizedDisk.trim()
  const trimmedRec = normalizedRec.trim()
  if (
    (trimmedDisk.startsWith("{") || trimmedDisk.startsWith("[")) &&
    (trimmedRec.startsWith("{") || trimmedRec.startsWith("["))
  ) {
    try {
      // The whole value must match: a note's own text can look like a Canvas or a Sketch, so no
      // key may be ignored. Only the layout of the JSON and an omitted empty list are.
      const canonical = (value: unknown) =>
        isEmptyCanvas(value) ? "empty-canvas" : JSON.stringify(value)
      return canonical(JSON.parse(trimmedDisk)) === canonical(JSON.parse(trimmedRec))
    } catch {
      // Not valid JSON; fall through to standard string comparison
    }
  }

  return false
}

export function recoveryNeedsConfirmation(
  diskContent: string,
  recoveredContent: string | undefined,
): boolean {
  if (recoveredContent === undefined || recoveredContent === diskContent) {
    return false
  }
  if (isEffectivelyEmptyOrEquivalent(diskContent, recoveredContent)) {
    return false
  }
  return true
}

/**
 * Resolve a recovery draft only after its caller has compared it with the
 * authoritative on-disk content. The caller owns prompting and journal I/O;
 * this pure result keeps refusal from ever mutating the disk buffer.
 */
export function resolveRecoveryContent(
  diskContent: string,
  recoveredContent: string | undefined,
  restoreConfirmed: boolean,
): { content: string; restored: boolean; discardDraft: boolean } {
  if (recoveredContent === undefined || !recoveryNeedsConfirmation(diskContent, recoveredContent)) {
    return { content: diskContent, restored: false, discardDraft: recoveredContent !== undefined }
  }
  if (restoreConfirmed) {
    return { content: recoveredContent, restored: true, discardDraft: false }
  }
  return { content: diskContent, restored: false, discardDraft: true }
}
