import * as React from "react"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { confirm } from "@/lib/confirm"
import { confirmations } from "@/lib/confirmations"
import { adoptAsyncDisposer } from "@/lib/async-disposable"
import { answerFlushRequests } from "@/lib/flush-all-windows"
import { inspectRecoveryQueue } from "@/lib/recovery-drafts"
import { errorType, logger, flushLogs } from "@/lib/logger"
import { useVaultStore } from "../use-vault-store"
import { useDocStore } from "../use-doc-store"
import { flushIconsFavorites } from "../use-view-state-store"
import { flushWindowStatePersistence } from "../use-settings-store"
import { announceLeftDrafts } from "../file-actions/found-draft"
import {
  flushAutosaveGeneration,
  flushBeforeLeaving,
  inspectAutosaveGeneration,
  mayLeaveAfterFlush,
} from "../autosave/autosave-lifecycle"
import { flushEditorSerializations } from "../tiptap/editor-serialization-lifecycle"
import { ownsWorkspacePersistence } from "../windows/vault-window-lifecycle"
import { saveOpenSession, type SessionWriteBlocked } from "./use-session-persistence"

/** Saves what is being edited before this window is hidden, asked to flush, or closed. */
export function useLeaveFlush(desktop: boolean, sessionWriteBlocked: SessionWriteBlocked) {
  // A backgrounded renderer may be suspended before Tiptap's 200 ms serializer
  // timer fires. Run the same ordered editor → autosave flush used by close and
  // vault switching while the page is still eligible to execute JavaScript.
  React.useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState !== "hidden") return
      void flushAutosaveGeneration(useVaultStore.getState().generation).catch((error) =>
        logger.warn("visibilitychange.autosave_flush_failed", { errorType: errorType(error) }),
      )
    }
    document.addEventListener("visibilitychange", onVisibilityChange)
    return () => document.removeEventListener("visibilitychange", onVisibilityChange)
  }, [])

  // Updates and Start over from the main window ask every editing window to save (SAVE-04).
  // Updates accept recovery drafts (`safe`),
  // while Start over requires every edit to reach disk (`flushToDisk`) and re-verifies cleanliness
  // (`isClean`) while Rust holds `mutation_gate`.
  React.useEffect(() => {
    if (!desktop) return
    const windowLabel = getCurrentWindow().label
    const isClean = () => {
      if (!flushEditorSerializations()) return false
      const generation = useVaultStore.getState().generation
      const autosave = inspectAutosaveGeneration(generation)
      const recovery = inspectRecoveryQueue()
      const docState = useDocStore.getState()
      const hasDirtyDoc =
        docState.unsavedFileIds.size > 0 || Object.keys(docState.externalConflicts).length > 0
      return (
        !hasDirtyDoc &&
        autosave.dirty === 0 &&
        autosave.scheduled === 0 &&
        autosave.inFlight === 0 &&
        autosave.paused === 0 &&
        recovery.pending === 0 &&
        recovery.failed === 0
      )
    }
    const flushToDisk = async () => {
      const generation = useVaultStore.getState().generation
      const result = await flushBeforeLeaving(generation)
      if (!result.flushed || !isClean()) return false
      const currentVault = useVaultStore.getState().vault
      if (currentVault && ownsWorkspacePersistence(desktop, windowLabel)) {
        try {
          await saveOpenSession(sessionWriteBlocked)
        } catch (error) {
          logger.warn("flush_request.failed", { errorType: errorType(error) })
          return false
        }
      }
      return isClean()
    }
    return adoptAsyncDisposer(
      answerFlushRequests(
        windowLabel,
        async () => (await flushBeforeLeaving(useVaultStore.getState().generation)).safe,
        { flushToDisk, isClean },
      ),
      (error) => logger.warn("flush_request.listen_failed", { errorType: errorType(error) }),
    )
  }, [desktop, sessionWriteBlocked])

  // A close request must wait for all queues in this renderer. A failed save keeps its recovery draft,
  // so the window may close after it. When the draft could not be written either (a full disk), the
  // window stays open unless the person chooses to lose the text (SAVE-02).
  React.useEffect(() => {
    if (!desktop) return
    let closing = false
    return adoptAsyncDisposer(
      getCurrentWindow().onCloseRequested(async (event) => {
        event.preventDefault()
        if (closing) return
        closing = true
        try {
          const generation = useVaultStore.getState().generation
          const leave = await mayLeaveAfterFlush(generation, async () => {
            logger.warn("window_close.autosave_flush_failed", {
              failureCode: "recovery_draft_failed",
            })
            return confirm(confirmations.closeWithUnsavedText())
          })
          if (!leave) {
            closing = false
            return
          }
          await announceLeftDrafts()
          await flushIconsFavorites()
          await flushWindowStatePersistence()
        } catch (error) {
          logger.warn("window_close.autosave_flush_failed", { errorType: errorType(error) })
        }
        try {
          await flushLogs()
        } catch {
          // A logging failure must not reverse the completed document/recovery flush.
        }
        try {
          await getCurrentWindow().destroy()
        } catch (error) {
          // A transient native/permission failure must not make the still-open
          // window permanently ignore subsequent close attempts.
          closing = false
          logger.warn("window_close.failed", { errorType: errorType(error) })
        }
      }),
      (error) => logger.warn("window_close.listen_failed", { errorType: errorType(error) }),
    )
  }, [desktop])
}
