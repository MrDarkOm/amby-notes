import * as React from "react"
import { errorType, logger } from "@/lib/logger"
import { operationErrorCode } from "@/lib/operation-errors"
import { recordAutosaveDiagnostic } from "@/lib/debug/autosave"
import {
  discardRecoveryDraft,
  rebaseRecoveryDraft,
  readRecoveryDraft,
  remapRecoveryDraft,
  scheduleRecoveryDraft,
  type RecoveryScope,
} from "@/lib/recovery-drafts"
import {
  getNoteProperties,
  NoteRevisionConflictError,
  readNote,
  writeFile,
  writeNote,
  type FsMutationResult,
} from "@/lib/storage"
import { hasUnwrittenEditorText } from "../tiptap/editor-serialization-lifecycle"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { useNoticeToastStore } from "../notices/use-notice-toasts-store"
import { conflictName } from "../sync/conflict-outcome"
import { relativeToVault } from "../editor/document-breadcrumbs-utils"
import { AutosaveCoordinator, type AutosaveKey } from "../autosave/autosave-coordinator"
import { registerAutosaveLifecycle } from "../autosave/autosave-lifecycle"
import { onBurstDraft } from "../autosave/burst-draft"
import {
  pendingSourceRewriteSnapshot,
  settleSourceRewriteSnapshot,
} from "../autosave/source-rewrite"
import {
  AUTOSAVE_CONFLICT_RESOLVED_EVENT,
  type AutosaveConflictResolution,
} from "../autosave/conflict-events"
import { selectEvictableDocumentIds } from "../document-buffer-lifecycle"
import { enqueueNoteMutation, propertyReadIsCurrent, propertyVersion } from "../note-mutation-queue"
import { emitPluginNoteSaved } from "../plugins/plugin-note-events"
import { useDocStore } from "../use-doc-store"
import { useSettingsStore } from "../use-settings-store"
import { useTabsStore } from "../use-tabs-store"
import { useVaultStore } from "../use-vault-store"
import { planMutation } from "../workspace-mutations"
import type {
  MarkdownAutosaveActions,
  MarkdownAutosavePayload,
  UseFileActionsParams,
} from "./types"

class AutosaveConflictPausedError extends Error {}

export function useMarkdownAutosave({
  vault,
  autosaveGeneration,
  backendGeneration,
  windowLabel,
  applyMutationResult,
}: Pick<
  UseFileActionsParams,
  "vault" | "autosaveGeneration" | "backendGeneration" | "windowLabel" | "applyMutationResult"
>): MarkdownAutosaveActions {
  const recoveryScope = React.useMemo<RecoveryScope>(
    () => ({ vault, generation: backendGeneration }),
    [backendGeneration, vault],
  )
  const vaultRef = React.useRef(vault)
  vaultRef.current = vault
  // The autosave coordinator is intentionally created once per renderer generation, while the
  // backend vault scope is populated after the first render. Keep the cleanup scope live so a
  // successful save removes the recovery entry written for the active vault.
  const recoveryScopeRef = React.useRef(recoveryScope)
  recoveryScopeRef.current = recoveryScope
  const generationRef = React.useRef(autosaveGeneration)
  const autosaveRef = React.useRef<AutosaveCoordinator<MarkdownAutosavePayload> | null>(null)
  if (generationRef.current !== autosaveGeneration) {
    autosaveRef.current?.cancelGeneration(generationRef.current)
    generationRef.current = autosaveGeneration
  }
  if (!autosaveRef.current) {
    const propertyReads = new Map<string, symbol>()
    const refreshSavedProperties = async (
      fileId: string,
      noteId: string,
      vault: string,
      generation: number,
      version: number,
    ) => {
      const requested = useDocStore.getState().openDocs[fileId]
      if (!requested || !propertyReadIsCurrent(generation, noteId, version)) return
      const request = Symbol()
      propertyReads.set(fileId, request)
      try {
        const noteProperties = await getNoteProperties(vault, noteId)
        const store = useDocStore.getState()
        const current = store.openDocs[fileId]
        if (
          current &&
          propertyReads.get(fileId) === request &&
          generation === generationRef.current &&
          propertyReadIsCurrent(generation, noteId, version) &&
          current.revision === requested.revision &&
          current.source === requested.source &&
          current.noteProperties === requested.noteProperties
        ) {
          store.patchDoc(fileId, { noteProperties })
        }
      } catch (error) {
        logger.debug("autosave.properties_read_failed", { failureCode: operationErrorCode(error) })
      } finally {
        if (propertyReads.get(fileId) === request) propertyReads.delete(fileId)
      }
    }

    autosaveRef.current = new AutosaveCoordinator<MarkdownAutosavePayload>({
      delayMs: useSettingsStore.getState().prefs.editor.autosaveMs,
      onDiagnostic: recordAutosaveDiagnostic,
      save: async (snapshot) => {
        const doc = useDocStore.getState().openDocs[snapshot.value.fileId]
        const mutationNoteId = doc?.noteId ?? snapshot.value.fileId
        return enqueueNoteMutation(snapshot.key.generation, mutationNoteId, async () => {
          if (snapshot.key.generation !== generationRef.current) return
          logger.debug("autosave.start", {
            fileId: snapshot.value.fileId,
            path: snapshot.value.path,
          })
          if (useDocStore.getState().externalConflicts[snapshot.value.fileId]) {
            autosaveRef.current?.pause(snapshot.key)
            throw new AutosaveConflictPausedError()
          }
          const propertyReadVersion = propertyVersion(snapshot.key.generation, mutationNoteId)
          const currentDocument = useDocStore.getState().openDocs[snapshot.value.fileId]
          const activeVault = vaultRef.current
          if (!activeVault) {
            const savePath = currentDocument?.path.endsWith(".md")
              ? currentDocument.path
              : snapshot.value.path.replace(/\.(canvas|excalidraw)$/u, ".md")
            await writeFile(savePath, snapshot.value.content)
            if (snapshot.key.generation !== generationRef.current) return
            void refreshSavedProperties(
              snapshot.value.fileId,
              mutationNoteId,
              "",
              snapshot.key.generation,
              propertyReadVersion,
            )
            return
          }
          // A newer local edit can enter the queue while the previous save is in
          // flight. The previous save updates the open document's revision before
          // the coordinator starts this snapshot, so read the CAS baseline at
          // execution time instead of reusing the revision captured on edit.
          if (currentDocument?.externallyDeleted) {
            useDocStore.getState().setExternalConflict({
              fileId: currentDocument.id,
              path: currentDocument.path,
              localContent: currentDocument.content,
              externalContent: null,
              sourceTemplate: currentDocument.source,
            })
            autosaveRef.current?.pause(snapshot.key)
            throw new AutosaveConflictPausedError()
          }
          const expectedRevision = currentDocument?.revision ?? snapshot.value.expectedRevision
          if (!expectedRevision) throw new Error("Missing note revision for autosave")
          const noteId = currentDocument?.noteId ?? snapshot.value.fileId
          // Read when the write starts: a request made while it is in flight belongs to
          // newer content and stays pending for the next save.
          const rewriteSnapshot = pendingSourceRewriteSnapshot(snapshot.value.fileId)
          try {
            const outcome = await writeNote(
              activeVault,
              noteId,
              snapshot.value.content,
              snapshot.value.backendGeneration,
              expectedRevision,
              windowLabel,
              snapshot.operationId,
              rewriteSnapshot === null ? undefined : { rewritesSource: true },
            )
            settleSourceRewriteSnapshot(snapshot.value.fileId, rewriteSnapshot)
            // Publish the CAS baseline as soon as the filesystem write completes.
            // Property loading must not leave watcher reads using an older revision.
            if (snapshot.key.generation !== generationRef.current) return
            useDocStore.getState().patchDoc(snapshot.value.fileId, { revision: outcome.revision })
            rebaseRecoveryDraft(
              snapshot.value.fileId,
              outcome.revision,
              snapshot.value.content,
              recoveryScopeRef.current,
            )
            // Metadata refresh is best-effort. The durable save and queued writes
            // can complete without waiting for a second disk read.
            void refreshSavedProperties(
              snapshot.value.fileId,
              noteId,
              activeVault,
              snapshot.key.generation,
              propertyReadVersion,
            )
          } catch (error) {
            if (!(error instanceof NoteRevisionConflictError)) throw error
            const external = await readNote(activeVault, noteId)
            const current = useDocStore.getState().openDocs[snapshot.value.fileId]
            if (current)
              useDocStore.getState().setExternalConflict({
                fileId: current.id,
                path: current.path,
                localContent: current.content,
                externalContent: external.content,
                externalRevision: external.revision,
                sourceTemplate: external.source,
              })
            autosaveRef.current?.pause(snapshot.key)
            throw new AutosaveConflictPausedError()
          }
        })
      },
      onSaveSuccess: (snapshot) => {
        if (snapshot.key.generation !== generationRef.current) return
        // Text typed since could not be written by the editor: the note stays unsaved and says so.
        if (hasUnwrittenEditorText(snapshot.value.fileId)) return
        useNoteNoticesStore.getState().setSaveFailed(snapshot.value.fileId, false)
        // A note that was closed with a failed autosave has been saved: its record and its toast go.
        useNoteNoticesStore.getState().setClosedSaveFailed(snapshot.value.fileId, null)
        useNoticeToastStore.getState().dismiss(`closed-save-failed:${snapshot.value.fileId}`)
        logger.info("autosave.success", {
          fileId: snapshot.value.fileId,
          path: snapshot.value.path,
        })
        const current = useDocStore.getState().openDocs[snapshot.value.fileId]
        emitPluginNoteSaved(
          { id: snapshot.value.fileId, noteId: current?.noteId, path: snapshot.value.path },
          useVaultStore.getState().vault,
        )
        if (
          !current ||
          current.content !== snapshot.value.content ||
          useDocStore.getState().externalConflicts[snapshot.value.fileId] ||
          // A newer snapshot is still queued (an edit undone back to this text): the note stays
          // unsaved and keeps its draft until that save finishes (SAVE-03).
          autosaveRef.current?.inspect(snapshot.key)?.dirty
        )
          return
        void discardRecoveryDraft(snapshot.value.fileId, recoveryScopeRef.current)
        void discardRecoveryDraft(current.path, recoveryScopeRef.current)
        useDocStore.getState().markSaved(snapshot.value.fileId)
      },
      onSaveFailure: (snapshot, error) => {
        if (
          snapshot.key.generation !== generationRef.current ||
          error instanceof AutosaveConflictPausedError
        )
          return
        logger.error("autosave.failed", { errorType: errorType(error) })
        // An open note says so in its own notices, next to the text that is in danger.
        if (useDocStore.getState().openDocs[snapshot.value.fileId]) {
          useNoteNoticesStore.getState().setSaveFailed(snapshot.value.fileId, true)
          return
        }
        // A note that is no longer open has no such place: the notification centre says it, and a toast
        // announces it (docs/notices.md, section 6). The text is not lost: the recovery draft is written as
        // the person types and is discarded only after a save has gone through or the draft was decided.
        const name = conflictName(snapshot.value.path)
        const activeVault = vaultRef.current
        useNoteNoticesStore.getState().setClosedSaveFailed(snapshot.value.fileId, {
          name,
          path: activeVault
            ? relativeToVault(snapshot.value.path, activeVault).normalize("NFC")
            : snapshot.value.path,
        })
        useNoticeToastStore.getState().announce({
          id: `closed-save-failed:${snapshot.value.fileId}`,
          level: "danger",
          titleKey: "notices.centre.closedSaveFailed",
          params: { name },
          actionKey: "notices.toast.openNote",
          target: { kind: "note", id: snapshot.value.fileId },
        })
      },
    })
  }
  const autosave = autosaveRef.current
  const autosaveKey = React.useCallback(
    (fileId: string): AutosaveKey => ({
      generation: autosaveGeneration,
      kind: "markdown",
      documentId: fileId,
    }),
    [autosaveGeneration],
  )
  React.useEffect(
    () =>
      registerAutosaveLifecycle({
        generation: autosaveGeneration,
        recoveryScope,
        flush: () => autosave.flushAll(),
        cancel: () => autosave.cancelGeneration(autosaveGeneration),
        hasDirtyBuffers: () =>
          autosave
            .inspectAll()
            .some((state) => state.key.generation === autosaveGeneration && state.dirty),
        inspect: () => autosave.inspectAll(),
        waitForInFlight: (key) => autosave.waitForInFlight(key),
      }),
    [autosave, autosaveGeneration, recoveryScope],
  )
  const externalConflicts = useDocStore((state) => state.externalConflicts)
  React.useEffect(() => {
    for (const fileId of Object.keys(externalConflicts)) autosave.pause(autosaveKey(fileId))
  }, [autosave, autosaveKey, externalConflicts])
  React.useEffect(() => {
    const onConflictResolved = (event: Event) => {
      const detail = (
        event as CustomEvent<{ fileId: string; resolution: AutosaveConflictResolution }>
      ).detail
      if (!detail) return
      const key = autosaveKey(detail.fileId)
      if (detail.resolution === "discard") return autosave.discard(key)
      const document = useDocStore.getState().openDocs[detail.fileId]
      if (!document) return
      autosave.resume(key)
      autosave.enqueueImmediate(key, {
        fileId: detail.fileId,
        path: document.path,
        content: document.content,
        backendGeneration,
        expectedRevision: document.revision,
      })
    }
    window.addEventListener(AUTOSAVE_CONFLICT_RESOLVED_EVENT, onConflictResolved)
    return () => window.removeEventListener(AUTOSAVE_CONFLICT_RESOLVED_EVENT, onConflictResolved)
  }, [autosave, autosaveKey, backendGeneration])
  const handleApplyMutation = React.useCallback(
    (result: FsMutationResult) => {
      const { deletedIds, remapFn } = planMutation(result)
      for (const id of deletedIds) autosave.discard(autosaveKey(id))
      for (const [id, doc] of Object.entries(useDocStore.getState().openDocs)) {
        if (deletedIds.includes(id)) continue
        const path = remapFn(doc.path)
        if (path !== doc.path) {
          autosave.remapKey(autosaveKey(id), autosaveKey(id), (payload) => ({ ...payload, path }))
          void remapRecoveryDraft(id, id, "markdown", path, recoveryScope)
          void remapRecoveryDraft(doc.path, path, "markdown", path, recoveryScope)
        }
      }
      return applyMutationResult(result)
    },
    [applyMutationResult, autosave, autosaveKey, recoveryScope],
  )
  const handleContentDirty = React.useCallback((fileId: string) => {
    const document = useDocStore.getState().openDocs[fileId]
    if (document?.id === fileId) useDocStore.getState().markUnsaved(fileId)
  }, [])
  const handleContentChange = React.useCallback(
    (fileId: string, content: string) => {
      const document = useDocStore.getState().openDocs[fileId]
      if (!document || document.id !== fileId)
        return logger.error("autosave.rejected_document_mismatch", { fileId })
      if (document.content === content) return
      useDocStore.getState().patchDoc(fileId, { content })
      useDocStore.getState().markUnsaved(fileId)
      if (document.path)
        scheduleRecoveryDraft(
          fileId,
          content,
          "markdown",
          document.path,
          recoveryScope,
          document.revision || undefined,
        )
      const key = autosaveKey(fileId)
      if (useDocStore.getState().externalConflicts[fileId]) return autosave.pause(key)
      autosave.resume(key)
      autosave.schedule(
        key,
        {
          fileId,
          path: document.path,
          content,
          backendGeneration,
          expectedRevision: document.revision,
        },
        useSettingsStore.getState().prefs.editor.autosaveMs,
      )
    },
    [autosave, autosaveKey, backendGeneration, recoveryScope],
  )
  React.useEffect(
    () =>
      onBurstDraft((fileId, markdown) => {
        const document = useDocStore.getState().openDocs[fileId]
        if (document?.id !== fileId || !document.path) return
        // Without the burst, an edit that is not in the file yet is the draft again.
        const unsaved =
          autosave.inspect(autosaveKey(fileId))?.dirty ||
          useDocStore.getState().externalConflicts[fileId]
        const draft = markdown ?? (unsaved ? document.content : null)
        if (draft === null) void discardRecoveryDraft(fileId, recoveryScope)
        else
          scheduleRecoveryDraft(
            fileId,
            draft,
            "markdown",
            document.path,
            recoveryScope,
            document.revision || undefined,
          )
      }),
    [autosave, autosaveKey, recoveryScope],
  )
  const releaseUnusedDocumentBuffers = React.useCallback(async () => {
    const hasPendingAutosave = (fileId: string) => {
      const pending = autosave.inspect(autosaveKey(fileId))
      return Boolean(
        pending && (pending.dirty || pending.scheduled || pending.inFlight || pending.paused),
      )
    }
    const snapshot = useDocStore.getState()
    const initiallyEligible = selectEvictableDocumentIds({
      ...snapshot,
      ...useTabsStore.getState(),
      hasPendingAutosave,
      hasRecoveryDraft: () => false,
    })
    if (!initiallyEligible.length) return
    const recoveryIds = new Set(
      (
        await Promise.all(
          initiallyEligible.map(async (fileId) => {
            const document = snapshot.openDocs[fileId]
            if (!document) return null
            const [byId, byPath] = await Promise.all([
              readRecoveryDraft(fileId, recoveryScope),
              readRecoveryDraft(document.path, recoveryScope),
            ])
            return byId || byPath ? fileId : null
          }),
        )
      ).filter((fileId): fileId is string => fileId !== null),
    )
    useDocStore.getState().evictCleanDocs(
      selectEvictableDocumentIds({
        ...useDocStore.getState(),
        ...useTabsStore.getState(),
        hasPendingAutosave,
        hasRecoveryDraft: (fileId) => recoveryIds.has(fileId),
      }),
    )
  }, [autosave, autosaveKey, recoveryScope])
  return {
    autosave,
    autosaveKey,
    handleApplyMutation,
    handleContentChange,
    handleContentDirty,
    recoveryScope,
    releaseUnusedDocumentBuffers,
  }
}
