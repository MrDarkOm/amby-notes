import * as React from "react"
import i18n from "@/lib/i18n"
import { discardRecoveryDraft, saveRecoveryDraft } from "@/lib/recovery-drafts"
import { confirm } from "@/lib/confirm"
import { confirmations } from "@/lib/confirmations"
import {
  attachCanvasToNote,
  attachSketchToNote,
  archiveItem,
  createCanvasFile,
  createSketchFile,
  createFolder,
  createNote,
  deleteItem,
  getNoteProperties,
  readNote,
  type FsMutationResult,
  type TreeItem,
} from "@/lib/storage"
import { createDefaultSketch, serializeSketch } from "@/lib/sketch-format"
import { loadWorkspaceConfig, saveWorkspaceConfigPatch } from "../app-config"
import { DeleteConfirmationDialog } from "../delete-confirmation-dialog"
import { logger } from "@/lib/logger"
import { operationErrorCode } from "@/lib/operation-errors"
import { useSettingsStore } from "../use-settings-store"
import { useTreeMessageStore } from "../tree/use-tree-message-store"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { sayLayerRefusal } from "../layer-refusal"
import { refusalLineKey, type DeleteOrigin, type DeleteRefusal } from "./delete-refusal"
import { useDocStore, type Document } from "../use-doc-store"
import { useTabsStore } from "../use-tabs-store"
import { useViewStateStore } from "../use-view-state-store"
import { useVaultStore } from "../use-vault-store"
import {
  findTreeItem,
  nextAvailableNoteName,
  updateInTree,
  wsPathStem,
} from "../workspace-tree-utils"
import { insertTreeItemOptimistically, mutationPaths, removeTreeItem } from "../workspace-mutations"
import { beginLocalTreeMutation, recordLocalTreePaths } from "../watcher-tree-reconciliation"
import { dispatchArchiveChanged } from "../use-archive-tree-refresh"
import { flushNoteText } from "../tiptap/editor-serialization-lifecycle"
import { hasUnsavedText } from "./has-unsaved-text"
import { recordRemovalForUndo } from "./undo-operation"
import { reportTreeActionFailure } from "./action-failure"
import type { MarkdownAutosaveActions, UseFileActionsParams } from "./types"

type DeleteResolution = "confirm" | "archive" | "keep_recovery" | "discard" | "cancel"
export type DeleteMode = "delete" | "archive"

function normalizeFsPath(path: string): string {
  return path.replace(/\\/gu, "/").replace(/\/+$/u, "")
}

function pathName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1)
}

// What a delete removes: the bundle folder for a bundle's main note, the item itself otherwise. A note
// directly in the vault root is never a bundle's main note, even when the vault folder has its name
// (`/Notes/Notes.md`): its "bundle" would be the whole vault (CORE-01, the same rule as in Rust).
function deletionRoot(
  item: Pick<TreeItem, "path" | "type" | "bundleMember">,
  vault: string | null,
): string {
  const path = normalizeFsPath(item.path)
  if (item.bundleMember || item.type === "folder" || !/\.(md|canvas|excalidraw)$/u.test(path)) {
    return path
  }
  const parent = path.slice(0, Math.max(0, path.lastIndexOf("/")))
  if (vault && parent === normalizeFsPath(vault)) return path
  const stem = pathName(path).replace(/\.[^.]+$/u, "")
  return pathName(parent) === stem ? parent : path
}

function isPathInside(path: string, root: string): boolean {
  const normalizedPath = normalizeFsPath(path)
  const normalizedRoot = normalizeFsPath(root)
  return normalizedPath === normalizedRoot || normalizedPath.startsWith(`${normalizedRoot}/`)
}

function deleteTargets(
  vault: string | null,
  items: Array<Pick<TreeItem, "id" | "name" | "path" | "type" | "bundleMember">>,
) {
  const candidates = items.map((item) => ({ ...item, root: deletionRoot(item, vault) }))
  const uniqueCandidates = candidates.filter(
    (candidate, index) => candidates.findIndex((other) => other.root === candidate.root) === index,
  )
  return uniqueCandidates.filter(
    (candidate) =>
      !uniqueCandidates.some(
        (other) => other.root !== candidate.root && isPathInside(candidate.root, other.root),
      ),
  )
}

function isTabAffectedByTargets(
  tab: { fileId: string },
  targets: Array<{ id: string; path: string; root: string }>,
  openDocs: Record<string, Document>,
): boolean {
  return targets.some((target) => {
    const tabFileId = tab.fileId
    const tabCleanPath = tabFileId.startsWith("database:")
      ? tabFileId.slice("database:".length)
      : tabFileId
    if (
      tabFileId === target.id ||
      tabFileId === target.path ||
      tabFileId === `database:${target.path}` ||
      tabCleanPath === target.path ||
      tabCleanPath === target.root ||
      isPathInside(tabCleanPath, target.root) ||
      isPathInside(tabFileId, target.root)
    ) {
      return true
    }
    const doc = openDocs[tabFileId]
    if (doc) {
      if (doc.id === target.id || doc.path === target.path || isPathInside(doc.path, target.root)) {
        return true
      }
    }
    return false
  })
}

type Params = Pick<
  UseFileActionsParams,
  | "vault"
  | "treeItems"
  | "setTreeItems"
  | "refreshTreePaths"
  | "setOpenCanvases"
  | "setOpenSketches"
  | "setPendingRenameId"
  | "refreshDatabaseCatalog"
> &
  MarkdownAutosaveActions & { loadDoc: (id: string, name: string) => Promise<Document> }

export function useDocumentCrud({
  vault,
  treeItems,
  setTreeItems,
  refreshTreePaths,
  setOpenCanvases,
  setOpenSketches,
  setPendingRenameId,
  refreshDatabaseCatalog,
  autosave,
  autosaveKey,
  handleApplyMutation,
  handleContentChange,
  loadDoc,
  releaseUnusedDocumentBuffers,
  recoveryScope,
}: Params) {
  const t = i18n.t.bind(i18n)
  const noteNameReservationsRef = React.useRef(new Map<string, Set<string>>())
  const [pendingDelete, setPendingDelete] = React.useState<{
    ids: string[]
    name: string
    kind: TreeItem["type"]
    count: number
    isDirtyOrConflicted: boolean
    resolve: (action: DeleteResolution, dontAskAgain?: boolean) => void
  } | null>(null)
  const { setDoc } = useDocStore.getState()
  const { setTabs, openItem } = useTabsStore.getState()
  const { setActiveLayer } = useViewStateStore.getState()
  const requestDeleteConfirmation = React.useCallback(
    async (
      ids: string[],
      names: string[],
      isDirtyOrConflicted: boolean,
      kind: TreeItem["type"] = "file",
    ): Promise<DeleteResolution> => {
      const count = ids.length
      if (isDirtyOrConflicted)
        return new Promise((resolve) =>
          setPendingDelete({
            ids,
            name: names[0] ?? ids[0] ?? "",
            kind,
            count,
            isDirtyOrConflicted: true,
            resolve,
          }),
        )
      const { confirmations } = await loadWorkspaceConfig()
      if (!confirmations.confirmFileDelete) return "confirm"
      return new Promise((resolve) =>
        setPendingDelete({
          ids,
          name: names[0] ?? ids[0] ?? "",
          kind,
          count,
          isDirtyOrConflicted: false,
          resolve,
        }),
      )
    },
    [],
  )
  const settleDeleteConfirmation = React.useCallback(
    (action: DeleteResolution, dontAskAgain = false) => {
      if (!pendingDelete) return
      if (dontAskAgain)
        void saveWorkspaceConfigPatch({ confirmations: { confirmFileDelete: false } })
      pendingDelete.resolve(action)
      setPendingDelete(null)
    },
    [pendingDelete],
  )
  // The offer under the tree outlives the render it was made in: it runs on the tree of its time.
  const handleDeleteFilesRef =
    React.useRef<
      (ids: string[], mode?: DeleteMode, from?: DeleteOrigin) => Promise<DeleteRefusal | undefined>
    >(undefined)
  const handleDeleteFiles = React.useCallback(
    async (
      ids: string[],
      mode: DeleteMode = "delete",
      from: DeleteOrigin = "tree",
    ): Promise<DeleteRefusal | undefined> => {
      const items = ids
        .map((id) => findTreeItem(treeItems, id))
        .filter((item): item is NonNullable<typeof item> => Boolean(item))
      const targets = deleteTargets(vault, items)
      if (targets.length === 0) return
      // Said once, in one place, until the next attempt.
      for (const target of targets) useNoteNoticesStore.getState().setDeleteRefused(target.id, null)
      const report = (refusal: DeleteRefusal, failedIds: string[]) => {
        if (from === "note") {
          for (const id of failedIds) useNoteNoticesStore.getState().setDeleteRefused(id, refusal)
        } else if (from === "tree") {
          useTreeMessageStore.getState().show({
            id: "delete-failed",
            level: "warning",
            titleKey: refusal.titleKey,
            params: refusal.params,
            lineKey: refusal.lineKey,
            ...(refusal.retryArchive
              ? {
                  action: {
                    labelKey: "workspace.archive",
                    run: async () => void (await refusal.retryArchive?.()),
                  },
                }
              : {}),
          })
        }
        return refusal
      }
      const openDocuments = Object.values(useDocStore.getState().openDocs)
      const affected = openDocuments.filter((document) =>
        targets.some(
          (target) => document.id === target.id || isPathInside(document.path, target.root),
        ),
      )
      const hasDirtyDocuments = await hasUnsavedText(
        vault ?? "",
        useVaultStore.getState().generation,
        affected.map((document) => document.id),
        targets.map((target) => target.root),
      )
      const deleteMode = useSettingsStore.getState().prefs.files.deleteMode
      // Permanent deletion keeps no copy, so it is confirmed every time, even
      // when the user switched off the ordinary delete confirmation.
      if (
        mode !== "archive" &&
        deleteMode === "permanent" &&
        !(await confirm(
          confirmations.deletePermanent({
            count: targets.length,
            name: targets[0]?.name ?? "",
          }),
        ))
      ) {
        return
      }
      const resolution =
        mode === "archive"
          ? "archive"
          : deleteMode === "permanent" && !hasDirtyDocuments
            ? "confirm"
            : await requestDeleteConfirmation(
                targets.map((target) => target.id),
                targets.map((target) => target.name),
                hasDirtyDocuments,
                targets[0]?.type,
              )
      if (resolution === "cancel") return
      // Text the editor cannot write has no draft and no version: only a clear "delete without
      // saving" may take it. Asked again here, so a repeated attempt is a retry.
      if (resolution !== "discard" && !affected.every((document) => flushNoteText(document.id))) {
        logger.warn("file.delete_unwritten_text", { mode: resolution })
        return report(
          {
            archive: resolution === "archive",
            titleKey:
              resolution === "archive"
                ? "workspace.archiveManyFailed"
                : "workspace.deleteManyFailed",
            params: { failed: targets.length, total: targets.length },
            lineKey: "notices.tree.moveKept",
          },
          targets.map((target) => target.id),
        )
      }
      logger.info("file.delete", {
        count: targets.length,
        targets: targets.map((target) => target.path),
        mode: resolution,
      })
      const finishLocalMutation = beginLocalTreeMutation()
      recordLocalTreePaths(targets.flatMap((target) => [target.path, target.root]))
      const failures: { id: string; code: string }[] = []
      let refusal: DeleteRefusal | undefined
      const removedTargets: typeof targets = []
      const removedResults: FsMutationResult[] = []
      try {
        for (const target of targets) {
          // As they are now: the text published since the question goes into the draft.
          const targetDocuments = affected
            .filter(
              (document) => document.id === target.id || isPathInside(document.path, target.root),
            )
            .map((document) => useDocStore.getState().openDocs[document.id] ?? document)
          try {
            const result =
              resolution === "archive"
                ? await archiveItem(vault ?? "", target.path)
                : await deleteItem(vault ?? "", target.path, deleteMode)
            removedTargets.push(target)
            removedResults.push(result)
            const treeUpdated = handleApplyMutation(result)
            if (resolution === "archive") {
              dispatchArchiveChanged({ paths: mutationPaths(result), treeUpdated })
            } else if (!treeUpdated && target.bundleMember) {
              try {
                await refreshTreePaths(mutationPaths(result))
              } catch (error) {
                logger.warn("refresh_vault.failed", {
                  failureCode: operationErrorCode(error),
                })
              }
            }
            for (const document of targetDocuments) {
              autosave.discard(autosaveKey(document.id))
              useDocStore.getState().clearExternalConflict(document.id)
              if (
                resolution === "keep_recovery" ||
                (resolution === "archive" && hasDirtyDocuments)
              ) {
                void saveRecoveryDraft(
                  document.id,
                  document.content,
                  "markdown",
                  document.path,
                  recoveryScope,
                  document.revision || undefined,
                )
              } else {
                void discardRecoveryDraft(document.id, recoveryScope)
                void discardRecoveryDraft(document.path, recoveryScope)
              }
            }
          } catch (error) {
            const failureCode = operationErrorCode(error)
            failures.push({ id: target.id, code: failureCode })
            logger.error("file.delete_failed", {
              path: target.path,
              mode: resolution,
              failureCode,
            })
            console.error("Failed to delete:", error)
          }
        }

        recordRemovalForUndo(removedResults, resolution !== "archive" && deleteMode === "permanent")

        // Close affected tabs
        const tabsStore = useTabsStore.getState()
        const currentOpenDocs = useDocStore.getState().openDocs
        const survivingTabs = tabsStore.tabs.filter(
          (tab) => !isTabAffectedByTargets(tab, removedTargets, currentOpenDocs),
        )
        if (survivingTabs.length !== tabsStore.tabs.length) {
          tabsStore.setTabs(survivingTabs)
          if (!survivingTabs.some((tab) => tab.key === tabsStore.activeTabKey)) {
            tabsStore.setActiveTabKey(survivingTabs[survivingTabs.length - 1]?.key ?? "")
          }
        }

        // Drop affected document buffers from useDocStore
        const docStore = useDocStore.getState()
        const docsToDrop: string[] = []
        for (const [docId, document] of Object.entries(docStore.openDocs)) {
          const cleanDocId = docId.startsWith("database:") ? docId.slice("database:".length) : docId
          const isAffected = removedTargets.some(
            (target) =>
              docId === target.id ||
              document.id === target.id ||
              document.path === target.path ||
              cleanDocId === target.path ||
              cleanDocId === target.root ||
              isPathInside(document.path, target.root) ||
              isPathInside(cleanDocId, target.root),
          )
          if (isAffected) {
            docsToDrop.push(docId)
            autosave.discard(autosaveKey(docId))
            docStore.clearExternalConflict(docId)
            if (resolution === "keep_recovery" || (resolution === "archive" && hasDirtyDocuments)) {
              void saveRecoveryDraft(
                docId,
                document.content,
                "markdown",
                document.path,
                recoveryScope,
                document.revision || undefined,
              )
            } else {
              void discardRecoveryDraft(docId, recoveryScope)
              void discardRecoveryDraft(document.path, recoveryScope)
            }
          }
        }
        if (docsToDrop.length > 0) {
          docStore.dropDocs(docsToDrop)
        }

        if (refreshDatabaseCatalog) {
          try {
            await refreshDatabaseCatalog()
          } catch (catalogErr) {
            console.error("Failed to refresh database catalog after deletion:", catalogErr)
          }
        }

        if (failures.length > 0) {
          // The reason, when its code is known; the text of the error stays in the log
          // (docs/notices.md, section 10).
          const failedIds = failures.map((failure) => failure.id)
          const lineKey = refusalLineKey(
            failures.map((failure) => failure.code),
            targets.length,
          )
          refusal = report(
            {
              archive: resolution === "archive",
              titleKey:
                resolution === "archive"
                  ? "workspace.archiveManyFailed"
                  : "workspace.deleteManyFailed",
              params: { failed: failures.length, total: targets.length },
              lineKey,
              // The archive is offered only when it helps with everything that is left.
              ...(lineKey === "operationErrors.trashUnavailable"
                ? {
                    retryArchive: async () =>
                      handleDeleteFilesRef.current?.(failedIds, "archive", from),
                  }
                : {}),
            },
            failedIds,
          )
        }
      } finally {
        finishLocalMutation()
      }
      return refusal
    },
    [
      autosave,
      autosaveKey,
      handleApplyMutation,
      recoveryScope,
      refreshDatabaseCatalog,
      refreshTreePaths,
      requestDeleteConfirmation,
      treeItems,
      vault,
    ],
  )
  React.useEffect(() => {
    handleDeleteFilesRef.current = handleDeleteFiles
  }, [handleDeleteFiles])
  const handleDeleteFile = React.useCallback(
    (id: string, mode: DeleteMode = "delete", from?: DeleteOrigin) =>
      handleDeleteFiles([id], mode, from),
    [handleDeleteFiles],
  )
  const createDocumentIn = React.useCallback(
    async (parentId: string | null, inNewTab = false, initialContent?: string) => {
      if (!vault) return
      const vaultState = useVaultStore.getState()
      if (vaultState.switching || vaultState.vault !== vault) return
      const generation = vaultState.generation
      const stillActive = () => {
        const current = useVaultStore.getState()
        return !current.switching && current.vault === vault && current.generation === generation
      }
      const parent = parentId ? findTreeItem(treeItems, parentId) : null
      const normalize = (path: string) => path.replace(/\\/gu, "/").replace(/\/+$/u, "")
      const parentPath = normalize(parent?.path ?? parentId ?? vault)
      const parentDirectory = parentPath.slice(0, Math.max(0, parentPath.lastIndexOf("/")))
      const parentName = parentPath.slice(parentPath.lastIndexOf("/") + 1).replace(/\.[^.]+$/u, "")
      const isDocument =
        parent?.type === "file" || parent?.type === "canvas" || parent?.type === "sketch"
      const parentIsBundle =
        isDocument && parentDirectory.slice(parentDirectory.lastIndexOf("/") + 1) === parentName
      const container = isDocument
        ? parentIsBundle
          ? parentDirectory
          : `${parentDirectory}/${parentName}`
        : parentPath
      const reservationKey = container.toLocaleLowerCase()
      const reservedNames = noteNameReservationsRef.current.get(reservationKey) ?? new Set<string>()
      noteNameReservationsRef.current.set(reservationKey, reservedNames)
      const title = nextAvailableNoteName(
        treeItems,
        container,
        t("defaults.untitled"),
        reservedNames,
      )
      reservedNames.add(title.toLocaleLowerCase())
      const optimisticId = `pending:create:${Date.now()}:${Math.random().toString(36).slice(2)}`
      if (parent) useViewStateStore.getState().expandTreeItem(parent.id)
      setTreeItems((current) =>
        insertTreeItemOptimistically(current, parentId, {
          id: optimisticId,
          path: `${container}/${title}.md`,
          name: title,
          type: "file",
          icon: "file",
        }),
      )
      const finishLocalMutation = beginLocalTreeMutation()
      try {
        const result = await createNote(vault, parent?.path ?? parentId ?? vault, title)
        if (!stillActive()) return
        handleApplyMutation(result)
        finishLocalMutation()
        setTreeItems((current) => removeTreeItem(current, optimisticId))
        // The mutation result already patches the loaded tree. Avoid a second full vault scan.
        const id = result.primaryId ?? result.primaryPath
        if (!id) return
        const [note, noteProperties] = await Promise.all([
          readNote(vault, id),
          getNoteProperties(vault, id).catch((error: unknown) => {
            // The new note opens without its properties panel filled; the note itself is fine.
            logger.debug("file.create_properties_read_failed", {
              failureCode: operationErrorCode(error),
            })
            return undefined
          }),
        ])
        if (!stillActive()) return
        const actualTitle = result.primaryPath ? wsPathStem(result.primaryPath) : title
        logger.info("file.create_note", { id, title: actualTitle, inNewTab })
        setDoc(id, {
          id,
          title: actualTitle,
          content: note.content,
          created: t("time.justNow"),
          modified: t("time.justNow"),
          wordCount: 0,
          path: result.primaryPath ?? id,
          revision: note.revision,
          source: note.source,
          noteProperties,
          noteId: id,
        })
        if (initialContent) handleContentChange(id, initialContent)
        openItem({ kind: "document", fileId: id, title: actualTitle }, inNewTab)
        // Trigger this after the document/tab state is ready. The sidebar
        // otherwise receives the trigger and then immediately loses its edit
        // row when opening the new document updates the selected item.
        setPendingRenameId(id)
        void releaseUnusedDocumentBuffers()
      } catch (error) {
        logger.error("file.create_note_failed", { error })
        setTreeItems((current) => removeTreeItem(current, optimisticId))
        reportTreeActionFailure("createNote")
      } finally {
        reservedNames.delete(title.toLocaleLowerCase())
        if (reservedNames.size === 0) noteNameReservationsRef.current.delete(reservationKey)
        finishLocalMutation()
      }
    },
    [
      handleApplyMutation,
      handleContentChange,
      openItem,
      releaseUnusedDocumentBuffers,
      setDoc,
      setPendingRenameId,
      setTreeItems,
      t,
      treeItems,
      vault,
    ],
  )
  const handleNewFolderIn = React.useCallback(
    async (parentId: string | null, requestedName?: string) => {
      if (!vault) return
      const parent = parentId ? findTreeItem(treeItems, parentId) : null
      const title = requestedName?.trim() || t("defaults.untitled")
      if (!title || title === "." || title === ".." || /[\\/]/u.test(title)) return
      const finishLocalMutation = beginLocalTreeMutation()
      try {
        const path = await createFolder(parent?.path ?? parentId ?? vault, title)
        recordLocalTreePaths([path])
        finishLocalMutation()
        logger.info("file.create_folder", { path, title })
        const item = {
          id: `folder:${path}`,
          path,
          name: title,
          type: "folder" as const,
          icon: "folder",
          children: [],
        }
        let folderId = item.id
        if (parentId && (!parent || parent.children?.some((child) => child.bundleMember))) {
          const refreshed = await refreshTreePaths([path])
          folderId = findTreeItem(refreshed, path)?.id ?? folderId
        } else if (parentId) {
          setTreeItems((previous) =>
            updateInTree(previous, parentId, (folder) => ({
              ...folder,
              children: [...(folder.children ?? []), item],
            })),
          )
        } else {
          setTreeItems((previous) => [...previous, item])
        }
        setPendingRenameId(folderId)
        setTimeout(
          () => setPendingRenameId((current) => (current === folderId ? null : current)),
          500,
        )
      } catch (error) {
        logger.error("file.create_folder_failed", { title, error })
        reportTreeActionFailure("createFolder")
      } finally {
        finishLocalMutation()
      }
    },
    [refreshTreePaths, setPendingRenameId, setTreeItems, t, treeItems, vault],
  )
  const handleNewCanvasIn = React.useCallback(
    async (parentId: string | null) => {
      if (!vault) return
      try {
        const path = await createCanvasFile(
          vault,
          findTreeItem(treeItems, parentId ?? "")?.path ?? parentId ?? null,
          t("defaults.untitled"),
        )
        logger.info("file.create_canvas", { path })
        await refreshTreePaths([path])
        setOpenCanvases((previous) => ({ ...previous, [path]: "{}\n" }))
        const title = wsPathStem(path)
        useDocStore.getState().setDoc(path, {
          id: path,
          title,
          content: "",
          created: "",
          modified: "",
          wordCount: 0,
          path,
          source: "",
        })
        useViewStateStore.getState().setActiveLayer(path, "canvas")
        openItem({ kind: "canvas", fileId: path, title })
        void releaseUnusedDocumentBuffers()
      } catch (error) {
        logger.error("file.create_canvas_failed", { error })
        reportTreeActionFailure("createCanvas")
      }
    },
    [
      refreshTreePaths,
      openItem,
      releaseUnusedDocumentBuffers,
      setOpenCanvases,
      t,
      treeItems,
      vault,
    ],
  )
  const handleAttachCanvasToNote = React.useCallback(
    async (canvasId: string) => {
      if (!vault) return
      const canvasPath =
        findTreeItem(treeItems, canvasId)?.path ?? canvasId.replace(/^canvas:/u, "")
      try {
        const result = await attachCanvasToNote(vault, canvasPath).catch((error: unknown) => {
          const name = wsPathStem(canvasPath)
          sayLayerRefusal(error, { from: "tree", id: canvasId, name })
          throw error
        })
        logger.info("file.attach_canvas", { canvasPath, primaryPath: result.primaryPath })
        if (!handleApplyMutation(result)) await refreshTreePaths(mutationPaths(result))
        setTabs((previous) =>
          previous.filter((tab) => !(tab.kind === "canvas" && tab.fileId === canvasPath)),
        )
        const path = result.primaryPath
        if (!path) return
        const id = result.primaryId ?? path
        const title = wsPathStem(path)
        try {
          await loadDoc(id, title)
        } catch {
          /* best effort */
        }
        setActiveLayer(id, "canvas")
        openItem({ kind: "document", fileId: id, title })
        void releaseUnusedDocumentBuffers()
      } catch (error) {
        logger.error("file.attach_canvas_failed", { canvasId, error })
        console.error("Failed to attach canvas to note:", error)
      }
    },
    [
      handleApplyMutation,
      loadDoc,
      refreshTreePaths,
      setActiveLayer,
      openItem,
      releaseUnusedDocumentBuffers,
      setTabs,
      treeItems,
      vault,
    ],
  )
  const handleNewSketchIn = React.useCallback(
    async (parentId: string | null) => {
      if (!vault) return
      try {
        const path = await createSketchFile(
          vault,
          findTreeItem(treeItems, parentId ?? "")?.path ?? parentId ?? null,
          t("defaults.untitled"),
        )
        logger.info("file.create_sketch", { path })
        await refreshTreePaths([path])
        setOpenSketches((previous) => ({
          ...previous,
          [path]: serializeSketch(createDefaultSketch()),
        }))
        const title = wsPathStem(path)
        useDocStore.getState().setDoc(path, {
          id: path,
          title,
          content: "",
          created: "",
          modified: "",
          wordCount: 0,
          path,
          source: "",
        })
        useViewStateStore.getState().setActiveLayer(path, "sketch")
        openItem({ kind: "sketch", fileId: path, title })
        void releaseUnusedDocumentBuffers()
      } catch (error) {
        logger.error("file.create_sketch_failed", { error })
        reportTreeActionFailure("createSketch")
      }
    },
    [
      refreshTreePaths,
      openItem,
      releaseUnusedDocumentBuffers,
      setOpenSketches,
      t,
      treeItems,
      vault,
    ],
  )
  const handleAttachSketchToNote = React.useCallback(
    async (sketchId: string) => {
      if (!vault) return
      const sketchPath =
        findTreeItem(treeItems, sketchId)?.path ?? sketchId.replace(/^sketch:/u, "")
      try {
        const result = await attachSketchToNote(vault, sketchPath).catch((error: unknown) => {
          const name = wsPathStem(sketchPath)
          sayLayerRefusal(error, { from: "tree", id: sketchId, name })
          throw error
        })
        logger.info("file.attach_sketch", { sketchPath, primaryPath: result.primaryPath })
        if (!handleApplyMutation(result)) await refreshTreePaths(mutationPaths(result))
        setTabs((previous) =>
          previous.filter((tab) => !(tab.kind === "sketch" && tab.fileId === sketchPath)),
        )
        const path = result.primaryPath
        if (!path) return
        const id = result.primaryId ?? path
        const title = wsPathStem(path)
        try {
          await loadDoc(id, title)
        } catch {
          /* best effort */
        }
        setActiveLayer(id, "sketch")
        openItem({ kind: "document", fileId: id, title })
        void releaseUnusedDocumentBuffers()
      } catch (error) {
        logger.error("file.attach_sketch_failed", { sketchId, error })
        console.error("Failed to attach sketch to note:", error)
      }
    },
    [
      handleApplyMutation,
      loadDoc,
      refreshTreePaths,
      setActiveLayer,
      openItem,
      releaseUnusedDocumentBuffers,
      setTabs,
      treeItems,
      vault,
    ],
  )
  const handleConvertFolderToNote = React.useCallback(
    async (folderId: string) => {
      if (!vault) return
      const vaultState = useVaultStore.getState()
      if (vaultState.switching || vaultState.vault !== vault) return
      const generation = vaultState.generation
      const stillActive = () => {
        const current = useVaultStore.getState()
        return !current.switching && current.vault === vault && current.generation === generation
      }
      const folder = findTreeItem(treeItems, folderId)
      if (!folder || folder.type !== "folder") return
      const finishLocalMutation = beginLocalTreeMutation()
      try {
        const result = await createNote(vault, folder.path, folder.name)
        if (!stillActive()) return
        const treeUpdated = handleApplyMutation(result)
        finishLocalMutation()
        if (!treeUpdated) {
          await refreshTreePaths([folder.path])
          if (!stillActive()) return
        }
        const id = result.primaryId ?? result.primaryPath
        if (!id) return
        const [note, noteProperties] = await Promise.all([
          readNote(vault, id),
          getNoteProperties(vault, id).catch((error: unknown) => {
            logger.debug("file.convert_folder_properties_read_failed", {
              failureCode: operationErrorCode(error),
            })
            return undefined
          }),
        ])
        if (!stillActive()) return
        const actualTitle = result.primaryPath ? wsPathStem(result.primaryPath) : folder.name
        logger.info("file.convert_folder_to_note", { id, folderPath: folder.path })
        setDoc(id, {
          id,
          title: actualTitle,
          content: note.content,
          created: t("time.justNow"),
          modified: t("time.justNow"),
          wordCount: 0,
          path: result.primaryPath ?? id,
          revision: note.revision,
          source: note.source,
          noteProperties,
          noteId: id,
        })
        const tabsStore = useTabsStore.getState()
        const remainingTabs = tabsStore.tabs.filter(
          (tab) =>
            !(tab.kind === "folder" && (tab.fileId === folder.id || tab.fileId === folder.path)),
        )
        if (remainingTabs.length !== tabsStore.tabs.length) {
          tabsStore.setTabs(remainingTabs)
        }
        openItem({ kind: "document", fileId: id, title: actualTitle }, false)
        void releaseUnusedDocumentBuffers()
      } catch (error) {
        logger.error("file.convert_folder_to_note_failed", { folderId, error })
        reportTreeActionFailure("createNote")
      } finally {
        finishLocalMutation()
      }
    },
    [
      handleApplyMutation,
      openItem,
      refreshTreePaths,
      releaseUnusedDocumentBuffers,
      setDoc,
      t,
      treeItems,
      vault,
    ],
  )
  return {
    handleDeleteFile,
    handleDeleteFiles,
    handleNewFileIn: createDocumentIn,
    handleConvertFolderToNote,
    handleNewFolderIn,
    handleNewCanvasIn,
    handleAttachCanvasToNote,
    handleNewSketchIn,
    handleAttachSketchToNote,
    deleteConfirmationDialog: pendingDelete
      ? React.createElement(DeleteConfirmationDialog, {
          name: pendingDelete.name,
          kind: pendingDelete.kind,
          count: pendingDelete.count,
          isDirtyOrConflicted: pendingDelete.isDirtyOrConflicted,
          onCancel: () => settleDeleteConfirmation("cancel"),
          onConfirm: (dontAskAgain: boolean) => settleDeleteConfirmation("confirm", dontAskAgain),
          onArchive: () => settleDeleteConfirmation("archive"),
          onKeepRecovery: () => settleDeleteConfirmation("keep_recovery"),
          onDiscard: () => settleDeleteConfirmation("discard"),
        })
      : null,
  }
}
