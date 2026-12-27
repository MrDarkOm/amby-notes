import i18n from "@/lib/i18n"
import { ShownError } from "@/lib/operation-errors"

/**
 * A deletion or a move to the archive that did not happen, as keys of the locale. It is said once, where
 * it was asked for: under the tree, in the note, or in the database (docs/notices.md, section 3).
 */
export interface DeleteRefusal {
  /** It was the move to the archive that failed. */
  archive: boolean
  titleKey: string
  params?: Record<string, unknown>
  lineKey: string
  /** Offered when the system trash took nothing and the archive would. */
  retryArchive?: () => Promise<DeleteRefusal | undefined>
}

/** Where the person asked: the tree has its line, the note its card, any other caller shows it itself. */
export type DeleteOrigin = "tree" | "note" | "caller"

/** The line for the failures of one deletion: the reason only when all of them share a known one. */
export function refusalLineKey(codes: string[], total: number): string {
  const [first] = codes
  if (codes.every((code) => code === first)) {
    if (first === "trashUnavailable") return "operationErrors.trashUnavailable"
    if (first === "recoveryRequired") return "notices.tree.deleteHeld"
    if (first === "permissionDenied") return "notices.tree.deleteNoAccess"
  }
  return codes.length < total ? "notices.tree.deleteLine" : "notices.tree.moveKept"
}

/** A refusal told as text, which can still offer the archive. */
class DeleteRefusedError extends ShownError {
  constructor(readonly refusal: DeleteRefusal) {
    super(`${i18n.t(refusal.titleKey, refusal.params ?? {})} ${i18n.t(refusal.lineKey)}`)
  }
}

/** The refusal as one message, for a caller that shows failures as text. */
export function refusalError(refusal: DeleteRefusal): ShownError {
  return new DeleteRefusedError(refusal)
}

/** The archive offer carried by such an error; running it throws again when the archive refuses too. */
export function archiveOfferOf(error: unknown): (() => Promise<void>) | undefined {
  const retry = error instanceof DeleteRefusedError ? error.refusal.retryArchive : undefined
  if (!retry) return undefined
  return async () => {
    const refusal = await retry()
    if (refusal) throw refusalError(refusal)
  }
}
