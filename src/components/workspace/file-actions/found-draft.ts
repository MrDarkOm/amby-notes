import { emit, listen } from "@tauri-apps/api/event"
import * as React from "react"
import { errorType, logger } from "@/lib/logger"
import {
  adoptRecoveryDraft,
  discardRecoveryDraft,
  draftsLeftByThisWindow,
  readLeftRecoveryDraft,
  type RecoveryDraft,
  type RecoveryScope,
} from "@/lib/recovery-drafts"
import { adoptAsyncDisposer } from "@/lib/async-disposable"
import { isTauri } from "@/lib/storage"
import { requestSourceRewriteSnapshot } from "../autosave/source-rewrite"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { recoveryNeedsConfirmation } from "../recovery-restore"
import { flushEditorSerializations } from "../tiptap/editor-serialization-lifecycle"
import { useDocStore } from "../use-doc-store"
import type { MarkdownAutosaveActions } from "./types"

/** A window that closes with text that is only in the recovery journal tells the other windows. */
const DRAFT_LEFT_EVENT = "amby:recovery-draft-left"

interface DraftLeft {
  vault: string | null
  ids: string[]
}

interface DraftContext extends Pick<MarkdownAutosaveActions, "autosave" | "autosaveKey"> {
  backendGeneration: number | null
  recoveryScope: RecoveryScope
}

/** Say which notes this window leaves with a draft in the journal. Called while the window closes. */
export async function announceLeftDrafts(): Promise<void> {
  try {
    for (const left of draftsLeftByThisWindow()) await emit(DRAFT_LEFT_EVENT, left)
  } catch (error) {
    // The draft is in the journal all the same and is offered when the note is opened again.
    logger.warn("recovery.announce_failed", { errorType: errorType(error) })
  }
}

/** Put a draft found in the journal to the person, in the notices of the note. */
export function offerFoundDraft({
  fileId,
  path,
  found,
  autosave,
  autosaveKey,
  backendGeneration,
  recoveryScope,
}: DraftContext & { fileId: string; path: string; found: RecoveryDraft }): void {
  const clearOffer = () => useNoteNoticesStore.getState().clearDraftOffer(fileId)
  useNoteNoticesStore.getState().offerDraft(fileId, {
    baseRevision: found.baseRevision,
    accept: () => {
      clearOffer()
      const current = useDocStore.getState().openDocs[fileId]
      if (!current) return
      // A restored draft may hold blocks the editor rewrote before the crash; the request made
      // then is gone, so the file it replaces is kept in history.
      requestSourceRewriteSnapshot(fileId)
      adoptRecoveryDraft(fileId, found, recoveryScope)
      for (const key of new Set([fileId, path])) {
        if (useDocStore.getState().openDocs[key]) {
          useDocStore.getState().patchDoc(key, { content: found.content })
        }
      }
      useDocStore.getState().markUnsaved(fileId)
      autosave.enqueueImmediate(autosaveKey(fileId), {
        fileId,
        path,
        content: found.content,
        backendGeneration,
        expectedRevision: current.revision ?? "",
      })
    },
    reject: () => {
      clearOffer()
      void Promise.all([
        discardRecoveryDraft(fileId, recoveryScope, found),
        discardRecoveryDraft(path, recoveryScope),
      ])
    },
  })
}

/**
 * Offers the draft another window left to a note that is already open here. The note is saved first, so
 * accepting never takes text away; while it cannot be saved (a conflict, a failed save) or another draft
 * waits for an answer, the draft waits in the journal and is looked at again when that has changed.
 */
export function useLeftDrafts(context: DraftContext): void {
  const { autosave, autosaveKey, recoveryScope } = context
  const waiting = React.useRef(new Set<string>())
  const looking = React.useRef(new Set<string>())
  const contextRef = React.useRef(context)
  React.useLayoutEffect(() => {
    contextRef.current = context
  })

  React.useEffect(() => {
    // Drafts of another vault are not this window's any more; opening the note reads the journal.
    const ids = waiting.current
    return () => ids.clear()
  }, [recoveryScope])

  const look = React.useCallback(
    async (fileId: string) => {
      const busy = () =>
        Boolean(
          useDocStore.getState().externalConflicts[fileId] ||
          useNoteNoticesStore.getState().draftOffers[fileId],
        )
      const unsaved = () => {
        flushEditorSerializations()
        return Boolean(
          useDocStore.getState().unsavedFileIds.has(fileId) ||
          autosave.inspect(autosaveKey(fileId))?.dirty,
        )
      }
      if (looking.current.has(fileId) || busy()) return
      looking.current.add(fileId)
      try {
        if (unsaved()) await autosave.flush(autosaveKey(fileId))
        const found = await readLeftRecoveryDraft(fileId, recoveryScope)
        if (contextRef.current.recoveryScope !== recoveryScope) return
        const document = useDocStore.getState().openDocs[fileId]
        // Nothing left, or the note was closed: opening it reads the journal.
        if (!found || !document) return void waiting.current.delete(fileId)
        if (busy() || unsaved()) return
        const { content, path } = useDocStore.getState().openDocs[fileId]
        waiting.current.delete(fileId)
        if (recoveryNeedsConfirmation(content, found.content))
          offerFoundDraft({ ...contextRef.current, fileId, path, found })
        else await discardRecoveryDraft(fileId, recoveryScope, found)
      } catch (error) {
        logger.warn("recovery.left_draft_failed", { errorType: errorType(error) })
      } finally {
        looking.current.delete(fileId)
      }
    },
    [autosave, autosaveKey, recoveryScope],
  )

  React.useEffect(() => {
    if (!isTauri()) return
    return adoptAsyncDisposer(
      listen<DraftLeft>(DRAFT_LEFT_EVENT, ({ payload }) => {
        if (payload.vault !== recoveryScope.vault) return
        for (const id of payload.ids) {
          if (!useDocStore.getState().openDocs[id]) continue
          waiting.current.add(id)
          void look(id)
        }
      }),
      (error) => logger.warn("recovery.left_draft_listen_failed", { errorType: errorType(error) }),
    )
  }, [look, recoveryScope])

  React.useEffect(() => {
    // Subscribed by hand: these stores change while the person types, and nothing here is rendered.
    const lookAgain = () => {
      for (const id of waiting.current) void look(id)
    }
    const stops = [
      useDocStore.subscribe((state, before) => {
        if (
          state.externalConflicts !== before.externalConflicts ||
          state.unsavedFileIds !== before.unsavedFileIds
        )
          lookAgain()
      }),
      useNoteNoticesStore.subscribe((state, before) => {
        if (state.draftOffers !== before.draftOffers) lookAgain()
      }),
    ]
    return () => stops.forEach((stop) => stop())
  }, [look])
}
