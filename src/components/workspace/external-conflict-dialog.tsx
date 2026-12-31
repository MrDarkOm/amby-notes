import * as React from "react"
import { useTranslation } from "react-i18next"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { errorType, logger } from "@/lib/logger"
import { discardRecoveryDraft } from "@/lib/recovery-drafts"
import {
  isTauri,
  NoteRevisionConflictError,
  readNote,
  saveConflictCopy,
  writeFile,
  writeNote,
} from "@/lib/storage"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { useDocStore } from "./use-doc-store"
import { useVaultStore } from "./use-vault-store"
import { holdInputOutsideDialogs } from "./hold-input-outside-dialog"
import { emitAutosaveConflictResolution } from "./autosave/conflict-events"
import {
  pendingSourceRewriteSnapshot,
  settleSourceRewriteSnapshot,
} from "./autosave/source-rewrite"
import { discardEditorText, flushNoteText } from "./tiptap/editor-serialization-lifecycle"
import { NoticeLine } from "@/components/workspace/notices/notice-line"

/**
 * Prevents an external editor from being silently overwritten by a dirty
 * Amby buffer. The user can keep their version, accept the external version,
 * or put both versions into a manual merge buffer.
 */
export function ExternalConflictDialog() {
  const { t } = useTranslation()
  const conflict = useDocStore((s) =>
    s.activeConflictDialogFileId
      ? (s.externalConflicts[s.activeConflictDialogFileId] ?? null)
      : null,
  )
  const currentDocument = useDocStore((s) => (conflict ? s.openDocs[conflict.fileId] : undefined))
  const closeConflictDialog = useDocStore((s) => s.closeConflictDialog)
  const vault = useVaultStore((s) => s.vault)
  const backendGeneration = useVaultStore((s) => s.backendGeneration)
  const [saving, setSaving] = React.useState(false)
  const [copyPath, setCopyPath] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    setCopyPath(null)
    setError(null)
  }, [conflict?.fileId])

  // The window opens by itself, often mid-sentence.
  const shown = Boolean(conflict && currentDocument && conflict.externalContent !== null)
  React.useEffect(() => (shown ? holdInputOutsideDialogs() : undefined), [shown])

  // A file that is gone has no window (К12): its card is in the notices of the note.
  if (!conflict || !currentDocument || conflict.externalContent === null) return null
  const document = currentDocument
  const activeConflict = conflict
  const { patchDoc, markSaved, markUnsaved, clearExternalConflict } = useDocStore.getState()
  const originWindow = isTauri() ? getCurrentWindow().label : "web"

  /** The buffer is older than text its editor cannot write: nothing may be made of it. */
  function localTextIsReady(errorKey: "conflict.saveFailed" | "conflict.copyFailed") {
    if (flushNoteText(activeConflict.fileId)) return true
    setError(t(errorKey))
    return false
  }

  async function keepLocal() {
    if (!localTextIsReady("conflict.saveFailed")) return
    setSaving(true)
    setError(null)
    try {
      const content =
        useDocStore.getState().openDocs[activeConflict.fileId]?.content ??
        activeConflict.localContent
      if (vault) {
        const rewriteSnapshot = pendingSourceRewriteSnapshot(activeConflict.fileId)
        const outcome = await writeNote(
          vault,
          document.noteId ?? activeConflict.fileId,
          content,
          backendGeneration,
          activeConflict.externalRevision ?? document.revision ?? "",
          originWindow,
          undefined,
          // The version from outside is replaced: it is kept even with the history switched off.
          { rewritesSource: true },
        )
        settleSourceRewriteSnapshot(activeConflict.fileId, rewriteSnapshot)
        patchDoc(activeConflict.fileId, {
          revision: outcome.revision,
          source: activeConflict.sourceTemplate ?? document.source,
        })
      } else await writeFile(activeConflict.path, content)
      const written = flushNoteText(activeConflict.fileId)
      const hasNewerEdits =
        useDocStore.getState().openDocs[activeConflict.fileId]?.content !== content
      if (written && !hasNewerEdits) {
        markSaved(activeConflict.fileId)
        const scope = { vault, generation: backendGeneration }
        void discardRecoveryDraft(activeConflict.fileId, scope)
        void discardRecoveryDraft(document.path, scope)
      }
      clearExternalConflict(activeConflict.fileId)
      emitAutosaveConflictResolution(activeConflict.fileId, hasNewerEdits ? "resume" : "discard")
    } catch (err) {
      logger.error("external_conflict.keep_local_failed", { errorType: errorType(err) })
      setError(t("conflict.saveFailed"))
      if (vault && err instanceof NoteRevisionConflictError) {
        try {
          const external = await readNote(vault, document.noteId ?? activeConflict.fileId)
          useDocStore.getState().setExternalConflict({
            ...activeConflict,
            localContent:
              useDocStore.getState().openDocs[activeConflict.fileId]?.content ?? document.content,
            externalContent: external.content,
            externalRevision: external.revision,
            sourceTemplate: external.source,
          })
          setError(t("conflict.changedAgain"))
        } catch {
          // Keep both versions and the error visible when rereading fails.
        }
      }
    } finally {
      setSaving(false)
    }
  }

  function acceptExternal() {
    if (activeConflict.externalContent !== null) {
      // The buffer may already hold the disk text, and then its change would not reach the editor.
      discardEditorText(activeConflict.fileId)
      patchDoc(activeConflict.fileId, {
        content: activeConflict.externalContent,
        revision: activeConflict.externalRevision,
        source: activeConflict.sourceTemplate ?? document.source,
      })
      markSaved(activeConflict.fileId)
      // The dirty local text is given up: its recovery draft would be offered again on the next open.
      const scope = { vault, generation: backendGeneration }
      void discardRecoveryDraft(activeConflict.fileId, scope)
      void discardRecoveryDraft(document.path, scope)
    }
    clearExternalConflict(activeConflict.fileId)
    emitAutosaveConflictResolution(activeConflict.fileId, "discard")
  }

  function mergeManually() {
    if (activeConflict.externalContent === null) return
    if (!localTextIsReady("conflict.saveFailed")) return
    const local = useDocStore.getState().openDocs[activeConflict.fileId]?.content
    patchDoc(activeConflict.fileId, {
      content: `<<<<<<< Local Amby\n${local ?? activeConflict.localContent}\n=======\n${activeConflict.externalContent}\n>>>>>>> External file\n`,
      revision: activeConflict.externalRevision,
      source: activeConflict.sourceTemplate ?? document.source,
    })
    markUnsaved(activeConflict.fileId)
    clearExternalConflict(activeConflict.fileId)
    emitAutosaveConflictResolution(activeConflict.fileId, "resume")
  }

  async function saveLocalCopy() {
    if (!localTextIsReady("conflict.copyFailed")) return
    setSaving(true)
    setError(null)
    try {
      const content =
        useDocStore.getState().openDocs[activeConflict.fileId]?.content ??
        activeConflict.localContent
      const savedPath = await saveConflictCopy(activeConflict.path, content)
      setCopyPath(savedPath)
    } catch (err) {
      logger.error("external_conflict.save_copy_failed", { errorType: errorType(err) })
      setError(t("conflict.copyFailed"))
    } finally {
      setSaving(false)
    }
  }

  return (
    // Keyed by the note: the next conflict starts from the dialog itself, not from the last button.
    <Dialog
      key={activeConflict.fileId}
      open
      onOpenChange={(open) => {
        if (!open && !saving) closeConflictDialog()
      }}
    >
      <DialogContent
        showCloseButton={!saving}
        // Never a button: a Space or Enter already on its way would decide for the person.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          ;(event.target as HTMLElement).focus({ preventScroll: true })
        }}
        className="max-h-[calc(100vh-3rem)] overflow-y-auto sm:max-w-3xl"
      >
        <DialogHeader>
          <DialogTitle>{t("conflict.title")}</DialogTitle>
          <DialogDescription>{t("conflict.description")}</DialogDescription>
        </DialogHeader>
        {
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <section className="flex min-w-0 flex-col rounded-md border">
              <h3 className="border-b px-3 py-2 text-sm font-medium">
                {t("conflict.localVersion")}
              </h3>
              <pre className="max-h-60 min-h-24 flex-1 overflow-auto whitespace-pre-wrap p-3 text-xs">
                {document.content}
              </pre>
              <div className="space-y-2 border-t p-3">
                <Button className="w-full" onClick={keepLocal} disabled={saving}>
                  {saving ? t("conflict.saving") : t("conflict.saveLocal")}
                </Button>
                <p className="text-xs text-fg-muted">{t("conflict.saveLocalHint")}</p>
              </div>
            </section>
            <section className="flex min-w-0 flex-col rounded-md border">
              <h3 className="border-b px-3 py-2 text-sm font-medium">
                {t("conflict.externalVersion")}
              </h3>
              <pre className="max-h-60 min-h-24 flex-1 overflow-auto whitespace-pre-wrap p-3 text-xs">
                {activeConflict.externalContent}
              </pre>
              <div className="space-y-2 border-t p-3">
                <Button
                  className="w-full"
                  variant="outline"
                  onClick={acceptExternal}
                  disabled={saving}
                >
                  {t("conflict.acceptExternal")}
                </Button>
                <p className="text-xs text-fg-muted">{t("conflict.acceptExternalHint")}</p>
              </div>
            </section>
          </div>
        }
        {
          <details className="rounded-md border p-3">
            <summary className="cursor-pointer text-sm font-medium">
              {t("conflict.otherOptions")}
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={saveLocalCopy}
                  disabled={saving}
                >
                  {t("conflict.saveCopy")}
                </Button>
                <p className="text-xs text-fg-muted">{t("conflict.saveCopyHint")}</p>
              </div>
              <div className="space-y-2">
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={mergeManually}
                  disabled={saving}
                >
                  {t("conflict.merge")}
                </Button>
                <p className="text-xs text-fg-muted">{t("conflict.mergeHint")}</p>
              </div>
            </div>
          </details>
        }
        {copyPath && (
          <p role="status" className="text-sm text-fg-muted">
            {t("conflict.localCopySaved", { path: copyPath })}
          </p>
        )}
        {error && <NoticeLine role="alert" text={error} />}
        <p className="text-xs text-fg-muted">{t("conflict.dismissHint")}</p>
      </DialogContent>
    </Dialog>
  )
}
