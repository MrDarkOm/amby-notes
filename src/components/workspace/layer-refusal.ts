import { operationErrorCode } from "@/lib/operation-errors"
import { useNoteNoticesStore } from "./note-notices/use-note-notices-store"
import { useTreeMessageStore } from "./tree/use-tree-message-store"

/**
 * A layer that could not be created, attached, detached or deleted. Like a refused deletion it is said
 * once, where it was asked for: in the note, or under the tree (docs/notices.md, section 3).
 */
export interface LayerRefusal {
  titleKey: string
  params: Record<string, unknown>
  lineKey: string
}

interface LayerRequest {
  from: "note" | "tree"
  /** The document whose note says it, or the item the tree was asked about. */
  id: string
  name: string
}

/** The reason, when its code is known; the text of the error stays in the log. */
function layerRefusalLineKey(code: string): string {
  if (code === "recoveryRequired") return "notices.tree.layerHeld"
  if (code === "permissionDenied") return "notices.tree.moveNoAccess"
  if (code === "trashUnavailable") return "operationErrors.trashUnavailable"
  return "notices.tree.moveKept"
}

/** The next attempt starts clean. */
export function clearLayerRefusal(docId: string): void {
  useNoteNoticesStore.getState().setLayerRefused(docId, null)
}

export function sayLayerRefusal(error: unknown, { from, id, name }: LayerRequest): void {
  const refusal: LayerRefusal = {
    titleKey: "notices.tree.layerFailed",
    params: { name },
    lineKey: layerRefusalLineKey(operationErrorCode(error)),
  }
  if (from === "note") useNoteNoticesStore.getState().setLayerRefused(id, refusal)
  else useTreeMessageStore.getState().show({ id: "layer-failed", level: "warning", ...refusal })
}
