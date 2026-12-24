import * as React from "react"
import { listen } from "@tauri-apps/api/event"
import { adoptAsyncDisposer } from "@/lib/async-disposable"
import { errorType, logger } from "@/lib/logger"
import { readNote } from "@/lib/storage"
import { useVaultStore } from "../use-vault-store"
import { useDocStore } from "../use-doc-store"
import { adoptWrittenNote } from "./adopt-written-note"

/** Brings open buffers up to date with a note that another window of the app saved. */
export function useNoteWrittenSync({
  vault,
  backendGeneration,
  desktop,
  windowLabel,
}: {
  vault: string | null
  backendGeneration: number | null
  desktop: boolean
  windowLabel: string
}) {
  // Amby-originated saves use an explicit IPC event rather than the filesystem
  // watcher. That makes two renderer windows converge even when watcher own-write
  // suppression intentionally hides the atomic write event.
  React.useEffect(() => {
    if (!vault || !desktop) return
    const expectedVault = vault
    const expectedGeneration = backendGeneration

    const cleanupListener = adoptAsyncDisposer(
      listen<{ noteId: string; revision: string; originWindow: string }>(
        "amby:note-written",
        async (event) => {
          const { noteId, revision, originWindow } = event.payload
          if (originWindow === windowLabel) return
          const document = useDocStore.getState().openDocs[noteId]
          if (!document) return
          try {
            const note = await readNote(vault, noteId)
            if (
              useVaultStore.getState().vault !== expectedVault ||
              useVaultStore.getState().backendGeneration !== expectedGeneration
            )
              return
            // A newer write won the race while this event was in flight; its event
            // will reconcile the buffer instead.
            if (note.revision !== revision) return
            adoptWrittenNote(noteId, note)
          } catch (error) {
            logger.warn("note_written.open_document_reload_failed", { errorType: errorType(error) })
          }
        },
      ),
      (error) => logger.warn("note_written.listen_failed", { errorType: errorType(error) }),
    )

    return cleanupListener
  }, [backendGeneration, desktop, vault, windowLabel])
}
