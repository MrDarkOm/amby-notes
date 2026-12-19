import { naturalDocumentLayer } from "../layer-documents"
import { isSketchPath } from "@/lib/sketch-format"
import * as React from "react"
import i18n from "@/lib/i18n"
import { discardRecoveryDraft, readRecoveryDraft } from "@/lib/recovery-drafts"
import { requestSourceRewriteSnapshot } from "../autosave/source-rewrite"
import {
  createNote,
  getNoteMetadata,
  getNoteProperties,
  readFile,
  readNote,
  writeNote,
  type NoteProperties,
} from "@/lib/storage"
import {
  formatModified,
  findTreeItem,
  noteLayerPath,
  canvasLayerPath,
  sketchLayerPath,
} from "../workspace-tree-utils"
import { splitWebFrontmatter } from "@/lib/storage/web-frontmatter"
import { findTabTreeItem, treeItemTabTarget } from "../tab-target"
import {
  InFlightDocumentLoads,
  resolveMarkdownRecoveryLoad,
  StaleDocumentLoadError,
} from "../markdown-recovery-load"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { useDocStore, type Document } from "../use-doc-store"
import { findLayerItem } from "../use-layers"
import { useTabsStore, type Tab } from "../use-tabs-store"
import { useVaultStore } from "../use-vault-store"
import { useViewStateStore, type EditorLayer } from "../use-view-state-store"
import type { MarkdownAutosaveActions, UseFileActionsParams } from "./types"
import { moduleHost } from "@/lib/modules/host"
import { flushEditorSerializations } from "../tiptap/editor-serialization-lifecycle"
import { logger } from "@/lib/logger"
import { operationErrorCode } from "@/lib/operation-errors"
import { LayerUnreadableError } from "../orchestration/layer-draft"
import { useTreeMessageStore } from "../tree/use-tree-message-store"
import { reportTreeActionFailure } from "./action-failure"

/** The layer has no ID or revision from the backend: the text is shown, nothing is written. */
const LAYER_UNRESOLVED_PROPERTIES: NoteProperties = {
  hasFrontmatter: false,
  bodyReadOnly: true,
  properties: [],
  customProperties: [],
}

type Params = Pick<
  UseFileActionsParams,
  | "vault"
  | "treeItems"
  | "findNavigationFallback"
  | "loadCanvas"
  | "loadSketch"
  | "setPendingRenameId"
  | "backendGeneration"
  | "windowLabel"
> &
  MarkdownAutosaveActions

export function useDocumentLoading({
  vault,
  treeItems,
  findNavigationFallback,
  loadCanvas,
  loadSketch,
  setPendingRenameId,
  backendGeneration,
  windowLabel,
  autosave,
  autosaveKey,
  handleApplyMutation,
  releaseUnusedDocumentBuffers,
  recoveryScope,
}: Params) {
  const t = i18n.t.bind(i18n)
  const { openItem } = useTabsStore.getState()
  const selectionRequestRef = React.useRef(0)
  const { setDoc, markUnsaved } = useDocStore.getState()
  const loadRegistryRef = React.useRef<InFlightDocumentLoads<Document> | null>(null)
  if (!loadRegistryRef.current) loadRegistryRef.current = new InFlightDocumentLoads<Document>()
  const loadDoc = React.useCallback(
    (fileId: string, itemName: string): Promise<Document> => {
      logger.info("doc.load", { fileId, name: itemName })
      const existing = useDocStore.getState().openDocs[fileId]
      if (existing) return Promise.resolve(existing)
      const scope = JSON.stringify([vault, backendGeneration])
      return loadRegistryRef.current!.run(scope, fileId, async () => {
        const alreadyLoaded = useDocStore.getState().openDocs[fileId]
        if (alreadyLoaded) return alreadyLoaded

        const expectedVault = vault
        const expectedBackendGeneration = backendGeneration
        const isCurrent = () => {
          const current = useVaultStore.getState()
          return (
            current.vault === expectedVault &&
            current.backendGeneration === expectedBackendGeneration
          )
        }
        const item = findTabTreeItem(treeItems, fileId) ?? findNavigationFallback?.(fileId)
        const effectivePath = item?.path ?? fileId.replace(/^(canvas|sketch|database):/u, "")
        const dotIdx = effectivePath.lastIndexOf(".")
        const fileExt = dotIdx !== -1 ? effectivePath.slice(dotIdx) : ""
        const fileHandler = fileExt ? moduleHost.files.getHandler(fileExt) : undefined
        const isCanvas =
          fileHandler?.viewKind === "canvas" ||
          item?.type === "canvas" ||
          fileId.endsWith(".canvas") ||
          fileId.startsWith("canvas:")
        const isSketch =
          fileHandler?.viewKind === "sketch" ||
          item?.type === "sketch" ||
          isSketchPath(effectivePath) ||
          isSketchPath(fileId) ||
          fileId.startsWith("sketch:")
        const isDatabase =
          fileHandler?.viewKind === "database" ||
          item?.type === "database" ||
          fileId.startsWith("database:")
        const isContainer =
          !effectivePath.endsWith(".md") &&
          !effectivePath.endsWith(".canvas") &&
          !effectivePath.endsWith(".excalidraw")

        if (isCanvas || isSketch || isDatabase || isContainer) {
          const path = effectivePath
          if (isCanvas) {
            const canvasPath = path.endsWith(".canvas") ? path : canvasLayerPath(path)
            await loadCanvas(canvasPath)
          } else if (isSketch) {
            const sketchPath = isSketchPath(path) ? path : sketchLayerPath(path)
            await loadSketch(sketchPath)
          }
          let noteContent = ""
          let noteSource = ""
          let noteId: string | undefined
          let revision = ""
          let noteProperties: NoteProperties | undefined
          const mdPath = noteLayerPath(path)
          // The ID and the revision of the note layer come from the backend only: the ID is the one
          // its tree gives to that file, the revision the one `read_note` returns. A pattern over the
          // text finds ordinary `id:` properties and body lines, and a revision of our own is not one
          // the backend accepts. Until the backend has answered, the layer is read only.
          // Skip reading as a markdown note when the file itself is an Obsidian `.excalidraw.md` sketch.
          const layerItem =
            vault && !path.endsWith(".excalidraw.md") ? findLayerItem(treeItems, mdPath) : null
          if (vault && layerItem) {
            try {
              const note = await readNote(vault, layerItem.id)
              noteId = layerItem.id
              noteContent = note.content
              noteSource = note.source
              revision = note.revision
            } catch {
              // The layer can exist briefly before the index sees it; it stays read only.
            }
          }
          if (!revision) {
            try {
              const source = await readFile(mdPath)
              noteSource = source
              noteContent = splitWebFrontmatter(source)?.body ?? source
            } catch {
              // No markdown layer yet
            }
            // Saving needs the backend's revision; without it nothing is written. The browser
            // adapter has no vault and writes the file itself.
            if (vault) noteProperties = LAYER_UNRESOLVED_PROPERTIES
          }
          const document: Document = {
            id: fileId,
            title: itemName,
            content: noteContent,
            created: item?.created ? formatModified(item.created) : "",
            modified: item?.modified ? formatModified(item.modified) : "",
            wordCount: 0,
            path,
            revision,
            source: noteSource,
            noteId,
            ...(noteProperties ? { noteProperties } : {}),
          }
          setDoc(fileId, document)
          if (path && path !== fileId) {
            setDoc(path, document)
          }
          const primaryLayer =
            useViewStateStore.getState().primaryLayers[fileId] ??
            (path ? useViewStateStore.getState().primaryLayers[path] : undefined)
          const targetLayer: EditorLayer =
            primaryLayer ??
            (isCanvas ? "canvas" : isSketch ? "sketch" : isDatabase ? "database" : "editor")
          if (primaryLayer) {
            useViewStateStore.getState().setActiveLayer(fileId, primaryLayer)
            if (path) useViewStateStore.getState().setActiveLayer(path, primaryLayer)
          } else {
            if (!useViewStateStore.getState().activeLayers[fileId]) {
              useViewStateStore.getState().setActiveLayer(fileId, targetLayer)
            }
            if (path && !useViewStateStore.getState().activeLayers[path]) {
              useViewStateStore.getState().setActiveLayer(path, targetLayer)
            }
          }
          return document
        }

        const [note, meta, noteProperties] = vault
          ? await Promise.all([
              readNote(vault, fileId),
              getNoteMetadata(vault, fileId),
              getNoteProperties(vault, fileId),
            ])
          : await Promise.all([
              readFile(item?.path ?? fileId).then((content) => ({
                content,
                revision: "",
                source: content,
              })),
              getNoteMetadata("", fileId),
              getNoteProperties("", fileId),
            ])
        if (!isCurrent()) throw new StaleDocumentLoadError()

        const path = item?.path ?? fileId
        const recovery = await resolveMarkdownRecoveryLoad({
          fileId,
          path,
          diskContent: note.content,
          readDraft: (id) => readRecoveryDraft(id, recoveryScope),
          isCurrent,
        })
        if (recovery.status === "stale") throw new StaleDocumentLoadError()

        const document: Document = {
          id: fileId,
          title: itemName,
          content: recovery.content,
          created: formatModified(meta.created),
          modified: formatModified(meta.modified),
          wordCount: meta.word_count,
          path,
          revision: note.revision,
          source: note.source,
          noteProperties,
          noteId: fileId,
        }
        setDoc(fileId, document)
        // A new load starts from a clean slate of notices.
        useNoteNoticesStore.getState().setSaveFailed(fileId, false)
        useNoteNoticesStore.getState().clearDraftOffer(fileId)
        if (recovery.offer !== null) {
          // A draft that differs from the disk is offered in the notices of the note; the note is read
          // only until the person answers, and the journal keeps the draft until then.
          const draft = recovery.offer
          const clearOffer = () => useNoteNoticesStore.getState().clearDraftOffer(fileId)
          useNoteNoticesStore.getState().offerDraft(fileId, {
            accept: () => {
              clearOffer()
              const current = useDocStore.getState().openDocs[fileId]
              if (!current) return
              // A restored draft may hold blocks the editor rewrote before the crash; the request made
              // then is gone, so the file it replaces is kept in history.
              requestSourceRewriteSnapshot(fileId)
              for (const key of new Set([fileId, path])) {
                if (useDocStore.getState().openDocs[key]) {
                  useDocStore.getState().patchDoc(key, { content: draft })
                }
              }
              markUnsaved(fileId)
              autosave.enqueueImmediate(autosaveKey(fileId), {
                fileId,
                path,
                content: draft,
                backendGeneration,
                expectedRevision: current.revision ?? note.revision,
              })
            },
            reject: () => {
              clearOffer()
              void Promise.all([
                discardRecoveryDraft(fileId, recoveryScope),
                discardRecoveryDraft(path, recoveryScope),
              ])
            },
          })
        } else if (recovery.discardDraft) {
          await Promise.all([
            discardRecoveryDraft(fileId, recoveryScope),
            discardRecoveryDraft(path, recoveryScope),
          ])
        }
        const notePrimaryLayer =
          useViewStateStore.getState().primaryLayers[fileId] ??
          useViewStateStore.getState().primaryLayers[path]
        if (notePrimaryLayer) {
          useViewStateStore.getState().setActiveLayer(fileId, notePrimaryLayer)
          if (path) {
            useViewStateStore.getState().setActiveLayer(path, notePrimaryLayer)
          }
        }
        return document
      })
    },
    [
      autosave,
      autosaveKey,
      backendGeneration,
      loadCanvas,
      loadSketch,
      markUnsaved,
      recoveryScope,
      setDoc,
      treeItems,
      findNavigationFallback,
      vault,
    ],
  )
  const openTreeItem = React.useCallback(
    async (fileId: string, inNewTab = false, displayTitle?: string) => {
      flushEditorSerializations()
      const item = findTabTreeItem(treeItems, fileId) ?? findNavigationFallback?.(fileId)
      if (!item) return
      const request = ++selectionRequestRef.current
      const initial = useTabsStore.getState()
      const initialTab = initial.tabs.find((tab) => tab.key === initial.activeTabKey)
      const target = { ...treeItemTabTarget(item), title: displayTitle ?? item.name }
      const primary = item.bundleMember
        ? naturalDocumentLayer(target, item.path)
        : (useViewStateStore.getState().primaryLayers[target.fileId] ??
          useViewStateStore.getState().primaryLayers[item.id] ??
          (item.path ? useViewStateStore.getState().primaryLayers[item.path] : undefined))
      if (primary) {
        useViewStateStore.getState().setActiveLayer(target.fileId, primary)
        useViewStateStore.getState().setActiveLayer(item.id, primary)
        if (item.path) useViewStateStore.getState().setActiveLayer(item.path, primary)
      }
      const docExists = Boolean(
        useDocStore.getState().openDocs[target.fileId] ??
        (item.path ? useDocStore.getState().openDocs[item.path] : null),
      )
      const tabMatches = (tab: Tab) =>
        (tab.fileId === target.fileId ||
          tab.fileId.replace(/^(database|canvas|sketch):/u, "") ===
            target.fileId.replace(/^(database|canvas|sketch):/u, "")) &&
        (tab.kind === target.kind ||
          (tab.fileId.replace(/^(database|canvas|sketch):/u, "") ===
            target.fileId.replace(/^(database|canvas|sketch):/u, "") &&
            (tab.kind === "document" || tab.kind === "database") &&
            (target.kind === "document" || target.kind === "database")))

      const existingTab = !inNewTab ? initial.tabs.find(tabMatches) : undefined
      if (existingTab && (target.kind === "database" || docExists)) {
        logger.info("tree.activate_tab", {
          fileId: target.fileId,
          title: target.title,
          kind: target.kind,
        })
        initial.setTabs((tabs) =>
          tabs.map((tab) =>
            tab.key === existingTab.key ? { ...tab, kind: target.kind, title: target.title } : tab,
          ),
        )
        if (target.kind !== "database") {
          useDocStore.getState().patchDoc(fileId, { title: target.title })
        }
        openItem({ ...target, fileId: existingTab.fileId, kind: target.kind })
        return
      }
      logger.info("tree.open_file", {
        fileId: target.fileId,
        title: target.title,
        kind: target.kind,
        inNewTab,
      })
      try {
        const filePath = item.path ?? item.id
        const dotIdx = filePath.lastIndexOf(".")
        const fileExt = dotIdx !== -1 ? filePath.slice(dotIdx) : ""
        const fileHandler = fileExt ? moduleHost.files.getHandler(fileExt) : undefined
        if (fileHandler?.openDocument) {
          const ctx = moduleHost.getModuleContext(fileHandler.moduleId) ?? {
            moduleId: fileHandler.moduleId,
            vault,
            isSafeMode: moduleHost.safeMode.isEnabled(),
          }
          fileHandler.openDocument(filePath, ctx)
        }

        if (item.type === "file") {
          await loadDoc(item.id, target.title)
        } else if (
          item.type === "canvas" ||
          item.type === "sketch" ||
          item.type === "database" ||
          fileHandler?.viewKind === "canvas" ||
          fileHandler?.viewKind === "sketch" ||
          fileHandler?.viewKind === "database"
        ) {
          await loadDoc(target.fileId, target.title)
        }
      } catch (error) {
        if (error instanceof LayerUnreadableError) {
          // An unreadable canvas or sketch is not opened; the answer goes under the tree (SAVE-01).
          useTreeMessageStore.getState().show({
            id: `layer-unreadable:${error.path}`,
            level: "warning",
            titleKey: "workspace.layerUnreadable",
            params: { name: target.title },
            lineKey: "workspace.layerUnreadableLine",
          })
        }
        logger.warn("document.open_failed", { failureCode: operationErrorCode(error) })
        return
      }
      const currentVault = useVaultStore.getState()
      if (currentVault.vault !== vault || currentVault.backendGeneration !== backendGeneration)
        return
      const current = useTabsStore.getState()
      if (
        !inNewTab &&
        (request !== selectionRequestRef.current ||
          current.activeTabKey !== initial.activeTabKey ||
          current.tabs.find((tab) => tab.key === current.activeTabKey) !== initialTab)
      )
        return
      openItem(target, inNewTab)
      void releaseUnusedDocumentBuffers()
    },
    [
      backendGeneration,
      findNavigationFallback,
      loadDoc,
      openItem,
      releaseUnusedDocumentBuffers,
      treeItems,
      vault,
    ],
  )
  const handleSelect = React.useCallback(
    (fileId: string, displayTitle?: string) => {
      logger.info("tree.select", { fileId, title: displayTitle })
      return openTreeItem(fileId, false, displayTitle)
    },
    [openTreeItem],
  )
  const handleOpenInNewTab = React.useCallback(
    (fileId: string) => openTreeItem(fileId, true),
    [openTreeItem],
  )
  const handleCloneFile = React.useCallback(
    async (fileId: string) => {
      if (!vault) return
      const item = findTreeItem(treeItems, fileId)
      if (!item || item.type !== "file") return
      try {
        const source = await readNote(vault, fileId)
        const path = item.path.replace(/\\/gu, "/")
        const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : vault
        const title = t("tree.cloneName", { name: item.name })
        const result = await createNote(vault, parent, title)
        const id = result.primaryId ?? result.primaryPath
        if (!id) return
        const target = await readNote(vault, id)
        const outcome = await writeNote(
          vault,
          id,
          source.content,
          backendGeneration,
          target.revision,
          windowLabel,
        )
        handleApplyMutation(result)
        setDoc(id, {
          id,
          title,
          content: source.content,
          created: t("time.justNow"),
          modified: t("time.justNow"),
          wordCount: source.content.trim() ? source.content.trim().split(/\s+/u).length : 0,
          path: result.primaryPath ?? id,
          revision: outcome.revision,
          source: target.source,
        })
        openItem({ kind: "document", fileId: id, title })
        void releaseUnusedDocumentBuffers()
        setPendingRenameId(id)
        setTimeout(() => setPendingRenameId((current) => (current === id ? null : current)), 500)
      } catch (error) {
        logger.warn("file.clone_failed", { failureCode: operationErrorCode(error) })
        reportTreeActionFailure("cloneNote")
      }
    },
    [
      backendGeneration,
      handleApplyMutation,
      openItem,
      releaseUnusedDocumentBuffers,
      setDoc,
      setPendingRenameId,
      t,
      treeItems,
      vault,
      windowLabel,
    ],
  )
  const navigateToFile = React.useCallback(
    async (fileId: string) => {
      const item = findTabTreeItem(treeItems, fileId) ?? findNavigationFallback?.(fileId)
      if (!item) return
      try {
        if (item.type === "file") await loadDoc(item.id, item.name)
        else if (item.type === "canvas" || item.type === "sketch" || item.type === "database") {
          await loadDoc(item.path, item.name)
        }
      } catch {
        /* navigation is best-effort */
      }
    },
    [loadDoc, treeItems, findNavigationFallback],
  )
  return { loadDoc, handleSelect, handleOpenInNewTab, handleCloneFile, navigateToFile }
}
