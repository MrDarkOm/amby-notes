import * as React from "react"
import { errorType, logger } from "@/lib/logger"
import { discardRecoveryDraft } from "@/lib/recovery-drafts"
import { readNote, restoreDeletedNote } from "@/lib/storage"
import { isSketchPath } from "@/lib/sketch-format"
import { emitAutosaveConflictResolution } from "../autosave/conflict-events"
import { flushNoteText } from "../tiptap/editor-serialization-lifecycle"
import { noteLayerPath } from "../workspace-tree-utils"
import { useDocStore } from "../use-doc-store"
import { useVaultStore } from "../use-vault-store"
import type { useVaultData } from "../use-vault-data"

type VaultData = ReturnType<typeof useVaultData>

/** Writes a note that was deleted outside the app back from its open buffer. */
export function useRestoreDeletedNote({
  vault,
  backendGeneration,
  windowLabel,
  refreshTreePaths,
}: {
  vault: string | null
  backendGeneration: number | null
  windowLabel: string
  refreshTreePaths: VaultData["refreshTreePaths"]
}) {
  const { patchDoc, markSaved, clearExternalConflict } = useDocStore.getState()

  const handleRestoreDeleted = React.useCallback(
    async (fileId: string) => {
      if (!vault) return
      const written = flushNoteText(fileId)
      const document = useDocStore.getState().openDocs[fileId]
      if (!document?.externallyDeleted) return
      if (fileId.endsWith(".canvas") || isSketchPath(fileId) || isSketchPath(document.path)) return
      // К15: the tab of a database holds the text of its note; "Вернуть" writes that note back.
      const isDatabase = fileId.startsWith("database:")
      if (isDatabase && !document.noteId) return
      const noteId = isDatabase ? (document.noteId ?? fileId) : fileId
      const notePath = isDatabase ? noteLayerPath(document.path) : document.path
      try {
        // The buffer is older than the text on the screen: the card stays and says it failed.
        if (!written) throw new Error("unwritten_editor_text")
        const conflict = useDocStore.getState().externalConflicts[fileId]
        const outcome = await restoreDeletedNote(
          vault,
          noteId,
          notePath,
          document.content,
          conflict?.sourceTemplate ?? document.source,
          backendGeneration,
          windowLabel,
        )
        patchDoc(fileId, {
          revision: outcome.revision,
          source: conflict?.sourceTemplate ?? document.source,
          externallyDeleted: false,
        })
        // Text typed while the file was being written is still unsaved: autosave takes it up.
        const stillWritten = flushNoteText(fileId)
        const hasNewerEdits = useDocStore.getState().openDocs[fileId]?.content !== document.content
        if (stillWritten && !hasNewerEdits) {
          markSaved(fileId)
          const scope = { vault, generation: backendGeneration }
          void discardRecoveryDraft(fileId, scope)
          void discardRecoveryDraft(notePath, scope)
          if (noteId !== fileId) void discardRecoveryDraft(noteId, scope)
        }
        clearExternalConflict(fileId)
        emitAutosaveConflictResolution(fileId, hasNewerEdits ? "resume" : "discard")
        await refreshTreePaths([notePath], vault)
      } catch (error) {
        logger.warn("document.restore_deleted_failed", { errorType: errorType(error) })
        throw error
      }
    },
    [
      backendGeneration,
      clearExternalConflict,
      markSaved,
      patchDoc,
      refreshTreePaths,
      vault,
      windowLabel,
    ],
  )

  return handleRestoreDeleted
}

/** Brings the tree and the open buffer up to date after a version was restored from history. */
export function useHistoryRestored({
  vault,
  currentDocId,
  refreshTree,
  refreshTreePaths,
}: {
  vault: string | null
  currentDocId: string | null | undefined
  refreshTree: VaultData["refreshTree"]
  refreshTreePaths: VaultData["refreshTreePaths"]
}) {
  const { patchDoc, markSaved } = useDocStore.getState()

  const handleHistoryRestored = React.useCallback(
    async (path?: string) => {
      if (!vault) return
      // A restore of one note changes that note; with no path (a restore of the whole vault state)
      // anything may have changed.
      await (path ? refreshTreePaths([path], vault) : refreshTree(vault))
      if (useVaultStore.getState().vault !== vault) return
      const openDocs = useDocStore.getState().openDocs
      const targetId = path
        ? Object.values(openDocs).find((doc) => doc.path === path)?.id
        : currentDocId
      if (!targetId) return
      const beforeRead = openDocs[targetId]
      const note = await readNote(vault, targetId)
      // Never replace edits that arrived while the restored note was being reloaded.
      const state = useDocStore.getState()
      if (
        useVaultStore.getState().vault !== vault ||
        state.openDocs[targetId] !== beforeRead ||
        state.unsavedFileIds.has(targetId) ||
        state.externalConflicts[targetId]
      )
        return
      patchDoc(targetId, {
        content: note.content,
        revision: note.revision,
        source: note.source,
      })
      markSaved(targetId)
    },
    [vault, currentDocId, patchDoc, markSaved, refreshTree, refreshTreePaths],
  )

  return handleHistoryRestored
}
