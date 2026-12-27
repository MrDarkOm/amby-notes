import i18n from "@/lib/i18n"
import { ShownError } from "@/lib/operation-errors"

/**
 * A move that did not finish, as keys of the locale. Like a refused deletion it is said once, where it was
 * asked for: under the tree, in the note, or in the database (docs/notices.md, section 3).
 */
export interface MoveRefusal {
  titleKey: string
  params: Record<string, unknown>
  lineKey: string
}

/** Where the person asked: the tree, the note, or a caller that shows the refusal itself. */
export type MoveFrom = "tree" | "note" | ((refusal: MoveRefusal) => void)

/** The reason, when its code is known; a move that stopped part way says that first. */
export function moveRefusalLineKey(code: string, partly: boolean): string {
  if (partly) return "notices.tree.movePartial"
  if (code === "alreadyExists") return "notices.tree.moveNameTaken"
  if (code === "recoveryRequired") return "notices.tree.moveHeld"
  if (code === "permissionDenied") return "notices.tree.moveNoAccess"
  return "notices.tree.moveKept"
}

/** The refusal as one message, for a caller that shows failures as text. */
export function moveRefusalError(refusal: MoveRefusal): ShownError {
  return new ShownError(`${i18n.t(refusal.titleKey, refusal.params)} ${i18n.t(refusal.lineKey)}`)
}
