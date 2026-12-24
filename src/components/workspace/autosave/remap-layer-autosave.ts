import type { AutosaveCoordinator, AutosaveKey } from "./autosave-coordinator"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import type { FileRevisionTracker } from "./file-revision-tracker"

/** Move the revision before remapping the queue: remapKey may start a save immediately. */
export function remapLayerAutosave<T extends { path: string }>(
  coordinator: AutosaveCoordinator<T>,
  revisions: FileRevisionTracker,
  from: AutosaveKey,
  to: AutosaveKey,
): void {
  revisions.rename(from.documentId, to.documentId)
  coordinator.remapKey(from, to, (payload) => ({ ...payload, path: to.documentId }))
  // A save that waits for a choice about the old path asks again about the new one.
  const { layerConflicts, clearLayerConflict } = useNoteNoticesStore.getState()
  if (Object.values(layerConflicts).some((conflict) => conflict.path === from.documentId)) {
    clearLayerConflict(from.documentId)
    coordinator.resume(to)
  }
}
