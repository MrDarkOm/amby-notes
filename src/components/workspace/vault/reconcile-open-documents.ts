import { errorType, logger } from "@/lib/logger"
import { isSketchPath } from "@/lib/sketch-format"
import { remapRecoveryDraft } from "@/lib/recovery-drafts"
import { readNote } from "@/lib/storage"
import { useVaultStore } from "../use-vault-store"
import { useDocStore } from "../use-doc-store"
import { findTreeItem } from "../workspace-tree-utils"
import { hasUnsavedAutosave, waitForInFlightAutosave } from "../autosave/autosave-lifecycle"
import { isUnchangedNoteRevision } from "../external-note-reconciliation"
import { flushNoteText, hasUnwrittenEditorText } from "../tiptap/editor-serialization-lifecycle"
import { findArchivedCopy, isArchivePath } from "../sync/restore-archived-note"
import {
  confirmDeletionAgainstFullTree,
  planOpenDocumentTreeChanges,
  watcherChangeAffectsDocument,
} from "../watcher-tree-reconciliation"
import type { TreeItem } from "../sidebar-tree"

/** More watcher events than this in one batch are handled by a full refresh. */
export const WATCHER_PATH_REFRESH_LIMIT = 200

interface WatcherBatch {
  vault: string
  /** The tree as refreshed for this batch. */
  tree: TreeItem[]
  changes: Array<{ kind: string; path: string }>
  isCurrent: () => boolean
}

/**
 * Follows moved files and marks deleted ones in the open buffers. `false` when the vault was
 * switched meanwhile and the batch must be dropped.
 */
export async function reconcileOpenDocumentTree({
  vault,
  tree,
  changes,
  recoveryScope,
  isCurrent,
  refreshTree,
}: WatcherBatch & {
  recoveryScope: { vault: string; generation: number | null }
  refreshTree: (path: string | null) => Promise<TreeItem[]>
}): Promise<boolean> {
  const { patchDoc, markSaved, setExternalConflict, clearExternalConflict } = useDocStore.getState()
  const openDocs = useDocStore.getState().openDocs

  // A rename/move retains its frontmatter ID, so after rebuilding the
  // tree we can update the open tab's path without closing it. macOS
  // reports a move out of the watched vault as `rename`, not `remove`;
  // absence of the stable ID after refresh is therefore the portable
  // external-deletion signal.
  let treeChanges = planOpenDocumentTreeChanges(openDocs, tree)
  // A partial refresh can read the old path of a moved note before the new one; look in the
  // whole vault before calling a note deleted (Д70а).
  if (
    changes.length <= WATCHER_PATH_REFRESH_LIMIT &&
    treeChanges.some((change) => change.kind === "deleted")
  ) {
    const fullTree = await refreshTree(vault)
    if (!isCurrent()) return false
    treeChanges = confirmDeletionAgainstFullTree(treeChanges, openDocs, fullTree)
  }
  for (const treeChange of treeChanges) {
    if (!isCurrent()) return false
    const id = treeChange.fileId
    const doc = openDocs[id]
    if (!doc) continue
    if (treeChange.kind === "deleted") {
      // Canvas and sketch buffers have their own autosave/recovery lifecycle. A missing old
      // path may be an external move; closing here could discard a dirty buffer before its
      // revision tracker can report the conflict.
      if (
        id.endsWith(".canvas") ||
        isSketchPath(id) ||
        doc.path.endsWith(".canvas") ||
        isSketchPath(doc.path)
      )
        continue
      // A database tab holds the text of its note as well, so it is a note like any other
      // (К15): it keeps its tab and its text and gets the card, it is never dropped.
      const latest = useDocStore.getState().openDocs[id] ?? doc
      if (!latest.externallyDeleted) {
        // Another computer may have put the note into the archive (К13): the file is then in
        // `.amby/archive/`, and the card says so. Where the archive cannot be read, it is "deleted".
        const archived = await findArchivedCopy(vault, latest.path).then(
          (entry) => Boolean(entry),
          () => false,
        )
        if (!isCurrent()) return false
        patchDoc(
          id,
          archived
            ? { externallyDeleted: true, externallyArchived: true }
            : { externallyDeleted: true },
        )
        setExternalConflict({
          fileId: id,
          path: latest.path,
          localContent: latest.content,
          externalContent: null,
          sourceTemplate: latest.source,
        })
      }
      continue
    }
    if (treeChange.kind === "relocated" && isArchivePath(treeChange.path)) {
      // К13: the file went into the archive; the tab does not follow it there, it keeps its text.
      const latest = useDocStore.getState().openDocs[id] ?? doc
      if (!latest.externallyDeleted) {
        patchDoc(id, { externallyDeleted: true, externallyArchived: true })
        setExternalConflict({
          fileId: id,
          path: latest.path,
          localContent: latest.content,
          externalContent: null,
          sourceTemplate: latest.source,
        })
      }
      continue
    }
    if (treeChange.kind === "relocated") {
      const wasDeleted = Boolean((useDocStore.getState().openDocs[id] ?? doc).externallyDeleted)
      patchDoc(id, { path: treeChange.path, title: treeChange.title })
      void remapRecoveryDraft(id, id, "markdown", treeChange.path, recoveryScope)
      void remapRecoveryDraft(doc.path, treeChange.path, "markdown", treeChange.path, recoveryScope)
      const conflict = useDocStore.getState().externalConflicts[id]
      if (conflict) {
        setExternalConflict({
          ...conflict,
          path: treeChange.path,
        })
      }
      // К14: the note was called deleted by an earlier, partial refresh and has now turned
      // up at another path. The tab follows it and the card of the deletion goes: the text
      // on disk is compared with the open one, and a difference is an ordinary conflict.
      if (wasDeleted) {
        let found: Awaited<ReturnType<typeof readNote>> | null = null
        try {
          found = await readNote(vault, doc.noteId ?? id)
        } catch (err) {
          logger.warn("watcher.moved_note_read_failed", { errorType: errorType(err) })
        }
        if (!isCurrent()) return false
        // Text the editor cannot write is newer than the buffer: the note stays unsaved.
        const written = flushNoteText(id)
        const latest = useDocStore.getState().openDocs[id]
        if (found && latest) {
          patchDoc(id, { externallyDeleted: false, externallyArchived: false })
          if (found.content === latest.content) {
            patchDoc(id, { revision: found.revision, source: found.source })
            if (written) markSaved(id)
            clearExternalConflict(id)
          } else {
            setExternalConflict({
              fileId: id,
              path: treeChange.path,
              localContent: latest.content,
              externalContent: found.content,
              externalRevision: found.revision,
              sourceTemplate: found.source,
            })
          }
        }
      }
    }
  }
  return true
}

/**
 * Reloads clean open buffers whose file changed and raises a conflict for dirty ones. Returns the
 * notes whose properties have to be read again, or `null` when the batch must be dropped.
 */
export async function reloadChangedOpenDocuments({
  vault,
  tree,
  changes,
  isCurrent,
}: WatcherBatch): Promise<Set<string> | null> {
  const { patchDoc, markSaved, setExternalConflict, clearExternalConflict } = useDocStore.getState()

  const noteIdsToReread = new Set<string>()
  for (const change of changes) {
    if (!isCurrent()) return null
    for (const [id, doc] of Object.entries(useDocStore.getState().openDocs)) {
      if (!isCurrent()) return null
      if (!watcherChangeAffectsDocument(doc.path, change.path)) continue
      const isMarkdownDoc = doc.path.endsWith(".md") || Boolean(doc.noteId)
      if (!isMarkdownDoc) continue
      const activeConflict = useDocStore.getState().externalConflicts[id]
      // The tree reconciliation above already classified this ID as
      // deleted. Do not turn the expected read failure into a hidden
      // warning while the path remains absent.
      if (activeConflict?.externalContent === null && !findTreeItem(tree, id)) continue
      try {
        const noteIdToRead = doc.noteId ?? id
        const autosaveKey = {
          generation: useVaultStore.getState().generation,
          kind: "markdown" as const,
          documentId: id,
        }
        await waitForInFlightAutosave(autosaveKey)
        if (!isCurrent()) return null
        const revisionBeforeRead = useDocStore.getState().openDocs[id]?.revision
        const note = await readNote(vault, noteIdToRead)
        await waitForInFlightAutosave(autosaveKey)
        if (!isCurrent()) return null
        let latest = useDocStore.getState().openDocs[id]
        if (!latest) continue
        const currentConflict = useDocStore.getState().externalConflicts[id]
        if (latest.externallyDeleted || currentConflict?.externalContent === null) {
          const written = flushNoteText(id)
          latest = useDocStore.getState().openDocs[id] ?? latest
          patchDoc(id, { externallyDeleted: false, externallyArchived: false })
          if (note.content === latest.content) {
            patchDoc(id, {
              revision: note.revision,
              source: note.source,
            })
            if (written) markSaved(id)
            clearExternalConflict(id)
          } else {
            setExternalConflict({
              fileId: id,
              path: latest.path,
              localContent: latest.content,
              externalContent: note.content,
              externalRevision: note.revision,
              sourceTemplate: note.source,
            })
          }
          continue
        }
        if (isUnchangedNoteRevision(note.revision, latest.revision, revisionBeforeRead)) {
          if (note.revision === latest.revision && note.source !== latest.source) {
            patchDoc(id, { source: note.source })
          }
          continue
        }
        // Only a real change on disk publishes the text early: our own saves come here as well.
        // Text that cannot be written marks the note unsaved.
        flushNoteText(id)
        latest = useDocStore.getState().openDocs[id] ?? latest
        // A queued save counts as unsaved even when the store flag says clean (SAVE-03).
        const hasLocalEdits = () =>
          useDocStore.getState().unsavedFileIds.has(id) ||
          hasUnwrittenEditorText(id) ||
          hasUnsavedAutosave({
            generation: useVaultStore.getState().generation,
            kind: "markdown",
            documentId: id,
          })
        if (hasLocalEdits()) {
          setExternalConflict({
            fileId: id,
            path: latest.path,
            localContent: latest.content,
            externalContent: note.content,
            externalRevision: note.revision,
            sourceTemplate: note.source,
          })
          continue
        }
        // Do not replace a buffer if the user started editing during
        // the asynchronous refresh.
        if (!hasLocalEdits()) {
          patchDoc(id, {
            content: note.content,
            revision: note.revision,
            source: note.source,
          })
          markSaved(id)
          // The header changed with the text, so the panel reads the properties again (З65).
          noteIdsToReread.add(noteIdToRead)
        }
      } catch (err) {
        logger.warn("watcher.open_document_reload_failed", { errorType: errorType(err) })
      }
    }
  }
  return noteIdsToReread
}
