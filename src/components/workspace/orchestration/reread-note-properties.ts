import { errorType, logger } from "@/lib/logger"
import { getNoteProperties } from "@/lib/storage"
import { propertyReadIsCurrent, propertyVersion } from "../note-mutation-queue"
import { useDocStore, type Document } from "../use-doc-store"
import { useVaultStore } from "../use-vault-store"

/**
 * Rereads the properties of the open notes after another computer changed them (docs/sync-plan.md,
 * З65). The panel keeps its own copy of the properties; a pass of synchronisation or the reload of a
 * clean note changes the files under it, so the copy has to be read again.
 */

/** Does any of the written paths (relative to the vault) belong to the properties of notes? */
function isNotePropertyPath(path: string): boolean {
  return (
    path === ".amby/properties.json" ||
    path === ".amby/properties" ||
    path.startsWith(".amby/properties/")
  )
}

export function touchesNoteProperties(paths: readonly string[]): boolean {
  return paths.some(isNotePropertyPath)
}

type PropertyReadScope = { noteIds: readonly string[] }

function propertyScopeMatches(
  scope?: PropertyReadScope,
): (doc: Document, noteId: string) => boolean {
  if (!scope) return () => true
  const ids = new Set(scope.noteIds)
  return (doc, noteId) => ids.has(doc.id) || ids.has(noteId)
}

/**
 * Reads the properties of the affected open notes with a panel and shows
 * them. A note whose own edit is still going is left alone, and so is a note that began an edit
 * while the answer was coming: the local edit is newer than any file. The text of the note and its
 * revision are never touched.
 */
export async function rereadOpenNoteProperties(
  vault: string,
  generation: number,
  scope?: PropertyReadScope,
): Promise<void> {
  const isCurrent = () => {
    const state = useVaultStore.getState()
    return state.vault === vault && state.generation === generation
  }
  if (!isCurrent()) return
  const matches = propertyScopeMatches(scope)
  const idsByNote = new Map<string, string[]>()
  for (const doc of Object.values(useDocStore.getState().openDocs)) {
    const noteId = doc.noteId ?? doc.id
    if (!doc.noteProperties || !matches(doc, noteId)) continue
    const ids = idsByNote.get(noteId)
    if (ids) ids.push(doc.id)
    else idsByNote.set(noteId, [doc.id])
  }
  await Promise.all(
    Array.from(idsByNote, async ([noteId, ids]) => {
      const version = propertyVersion(generation, noteId)
      if (!propertyReadIsCurrent(generation, noteId, version)) return
      try {
        const noteProperties = await getNoteProperties(vault, noteId)
        if (!isCurrent() || !propertyReadIsCurrent(generation, noteId, version)) return
        const store = useDocStore.getState()
        for (const id of ids) {
          const current = store.openDocs[id]
          if (current && (current.noteId ?? current.id) === noteId) {
            store.patchDoc(id, { noteProperties })
          }
        }
      } catch (error) {
        logger.warn("properties.reread_failed", { errorType: errorType(error) })
      }
    }),
  )
}
