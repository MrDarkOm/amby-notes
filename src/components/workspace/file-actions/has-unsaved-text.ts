import { logger } from "@/lib/logger"
import { operationErrorCode } from "@/lib/operation-errors"
import { readNote } from "@/lib/storage"
import { flushAutosaveGeneration, hasUnsavedAutosaveInside } from "../autosave/autosave-lifecycle"
import {
  flushEditorSerializations,
  hasUnwrittenEditorText,
} from "../tiptap/editor-serialization-lifecycle"
import { useDocStore } from "../use-doc-store"

/**
 * Whether deleting these open documents would lose text. The store's unsaved mark and a conflict
 * card are only hints: both can outlive an edit that ended where it began, or a file that was
 * reported gone and is still there. So pending saves are written first, and a document that is
 * still marked counts only when a save is waiting or its text differs from the file. A file that
 * cannot be read counts: the open text may be the only copy. So does text its editor cannot write.
 */
export async function hasUnsavedText(
  vault: string,
  generation: number,
  documentIds: readonly string[],
  roots: readonly string[],
): Promise<boolean> {
  const marked = () => {
    const { unsavedFileIds, externalConflicts } = useDocStore.getState()
    return documentIds.filter((id) => unsavedFileIds.has(id) || externalConflicts[id])
  }
  flushEditorSerializations()
  if (marked().length === 0) return documentIds.some(hasUnwrittenEditorText)
  try {
    await flushAutosaveGeneration(generation)
  } catch (error) {
    // The failed save stays queued and is found below.
    logger.warn("file.delete_flush_failed", { failureCode: operationErrorCode(error) })
  }
  if (documentIds.some(hasUnwrittenEditorText)) return true
  if (hasUnsavedAutosaveInside(generation, documentIds, roots)) return true
  for (const id of marked()) {
    const document = useDocStore.getState().openDocs[id]
    if (!document) continue
    try {
      const note = await readNote(vault, document.noteId ?? id)
      if (note.content !== document.content) return true
    } catch (error) {
      logger.warn("file.delete_check_read_failed", { failureCode: operationErrorCode(error) })
      return true
    }
  }
  return false
}
