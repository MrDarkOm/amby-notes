import type { DeleteOrigin } from "../file-actions/delete-refusal"
import { usePublishPluginActionContext } from "../plugin-action-context"
import type { MoveFrom } from "../file-actions/move-refusal"
import { useHeldTreeItems } from "../database/recovery-hold"
import { findDocumentDatabaseLayer } from "../database/document-database-layer"
import type { RenameOutcome } from "../file-actions/rename-outcome"
import type { DeleteMode } from "../file-actions/use-document-crud"
import type { LayerKind } from "../editor/document-actions"
import { type ModuleContext, DATABASE_LAYER_CREATION_AVAILABLE } from "../modules"
import type { MoveOutcome } from "../file-actions/use-document-mutations"
import {
  type NestedNotesPlacement,
  type EditorLayer,
  getLayerViewMode,
  isLayerLocked,
  useViewStateStore,
} from "../use-view-state-store"
import type { NoteLayers } from "@/lib/storage/types"
import type { PanelId } from "../panel-registry"
import type { SplitPaneOptions, Tab, TabTarget } from "../use-tabs-store"
import type { ViewModePref, ContentWidth } from "../app-config"
import { isLayerDocument, visibleDocumentLayer } from "../layer-documents"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { DatabaseWorkspace, LazyEditorFallback } from "./lazy-surfaces"
import { createFallbackDocument } from "./fallback-document"
import { databaseContentWidthKey, EMPTY_LAYERS } from "./workspace-constants"
import { CANONICAL_EMPTY_CANVAS } from "@/lib/canvas-format"
import { defaultSketchJson, isSketchPath } from "@/lib/sketch-format"
import { useDocStore, type Document } from "../use-doc-store"
import { hasUnsavedAutosave } from "../autosave/autosave-lifecycle"
import { hasUnwrittenEditorText } from "../tiptap/editor-serialization-lifecycle"
import { useVaultStore } from "../use-vault-store"
import type { DocumentViewMode } from "../document-editor"
import {
  ActiveDatabaseHostRegistry,
  activeDatabaseHostScopeKey,
  exportDatabaseCsv,
  exportDatabaseSqlite,
  exportActiveLayerImage,
} from "../editor/layer-export"
import { findWikiLinkItem } from "../wiki-links"
import {
  canvasLayerPath,
  nextAvailableNoteName,
  sketchLayerPath,
  treeItemLayers,
  wsPathDir,
} from "../workspace-tree-utils"
import type { TreeItem } from "../sidebar-tree"
import { useEditorExtensions } from "@/lib/modules/host"
import type { DatabaseRowActions } from "../database/use-row-menu"
import { ModuleRequiredFallback } from "../editor/module-required-fallback"
import type { DatabaseSummary } from "@/lib/storage/database-types"
import { agentGuideSupported, readNote, type DatabaseRow } from "@/lib/storage"
import { copyDatabaseAgentGuide } from "../database/copy-agent-guide"
import { showInFileManager } from "../show-in-file-manager"
import { workspaceRelativePath } from "../vault/use-vault-session"
import { useOverlaysStore } from "../use-overlays-store"
import { restoredViewScroll } from "../editor/use-view-position"

interface UsePaneEditorPropsParams {
  treeItemById: Map<string, TreeItem>
  activeTabKey: string
  canGoBack: boolean
  canGoForward: boolean
  databases: DatabaseSummary[]
  isMultiPane: boolean
  primaryLayers: Record<string, EditorLayer>
  activeLayers: Record<string, EditorLayer>
  contentWidths: Record<string, ContentWidth>
  defaultContentWidth: ContentWidth
  defaultDatabaseContentWidth: ContentWidth
  vault: string | null
  handleContentChange: (fileId: string, content: string) => void
  handleContentDirty: (fileId: string) => void
  handleBack: (key?: unknown) => Promise<void> | undefined
  handleForward: (key?: unknown) => Promise<void> | undefined
  handleRenameFile: (id: string, newName: string) => Promise<RenameOutcome>
  currentFileIcon: string | undefined
  iconOverrides: Record<string, string>
  handleSetIcon: (id: string, icon: string) => void
  handleNewFileIn: (
    parentId: string | null,
    inNewTab?: boolean,
    initialContent?: string,
  ) => Promise<void>
  handleNewCanvasIn: (parentId: string | null) => Promise<void>
  handleNewSketchIn: (parentId: string | null) => Promise<void>
  supernotesEnabled: boolean
  databasesEnabled: boolean
  activatePanelAnywhere: (panelId: PanelId) => void
  handleNewDatabase: (parentId: string | null, name: string) => Promise<void>
  displayTreeItems: TreeItem[]
  handleOpenVault: () => Promise<void>
  showTagInPanel: (tag: string) => void
  handleWikiLinkClick: (rawLink: string, options?: { newTab?: boolean }) => Promise<void>
  treeItems: TreeItem[]
  handleLayerChange: (layer: EditorLayer) => Promise<void>
  handleRestoreDeleted: (fileId: string) => Promise<void>
  handleTabClose: (key: string) => void
  handleSplitRight: (options?: SplitPaneOptions) => string | null
  handleSplitDown: (options?: SplitPaneOptions) => string | null
  viewModes: Record<string, DocumentViewMode>
  defaultViewMode: ViewModePref
  handleViewModeChange: (mode: DocumentViewMode) => void
  setViewMode: (id: string, mode: DocumentViewMode) => void
  lockedFileIds: Set<string>
  toggleLock: (id: string) => void
  setContentWidth: (id: string, width: ContentWidth) => void
  linkedLayersByDoc: Record<string, NoteLayers>
  handleToggleLock: () => void
  handleToggleLayerLock: (docId: string, layer: EditorLayer) => void
  favorites: Set<string>
  handleToggleFavorite: (id: string) => void
  handleSetNotePagesFlag: (flag: boolean | null) => Promise<void>
  handleOpenInNewTab: (fileId: string) => Promise<void>
  nestedNotesPlacements: Record<string, NestedNotesPlacement>
  setNestedNotesPlacement: (id: string, placement: NestedNotesPlacement) => void
  handleMoveItem: (
    sourceIds: string[],
    targetId: string | null,
    from?: MoveFrom,
  ) => Promise<MoveOutcome>
  handleNewFolderIn: (parentId: string | null, requestedName?: string) => Promise<void>
  handleMergeFile: (sourceId: string, targetId: string) => Promise<void>
  handleDeleteFile: (id: string, mode?: DeleteMode, from?: DeleteOrigin) => Promise<unknown>
  handleSelect: (fileId: string, displayTitle?: string) => Promise<void>
  handleUnlinkLayer: (layer: LayerKind) => Promise<void>
  handleDeleteLayer: (layer: LayerKind) => Promise<void>
  openCanvases: Record<string, string>
  handleCanvasSave: (path: string, json: string) => void
  openSketches: Record<string, string>
  handleSketchSave: (path: string, json: string) => void
  canvasEnabled: boolean
  sketchEnabled: boolean
  setModuleEnabled: (id: string, enabled: boolean, ctx: ModuleContext) => Promise<boolean>
  handleOpenCanvasNote: (file: string) => void
  scrollPositionsRef: React.RefObject<Record<string, number>>
  primaryScrollListenerRef?: React.RefObject<((scrollTop: number) => void) | null>
  stableOpenTab: (target: TabTarget, options?: { newTab?: boolean; inPlace?: boolean }) => void
  databaseTitleLabels: Record<string, string>
  setDatabaseTitleLabel: (id: string, label: string) => void
  handleRenameDatabaseTab: (tabKey: string, title: string) => void
  openDatabaseTab: (databaseId: string, title: string, inNewTab?: boolean) => void
  databaseRowActions: DatabaseRowActions
  handleRenameDatabaseRow: (rowId: string, name: string) => Promise<RenameOutcome>
  handleLoadRowDocument: (row: DatabaseRow) => Promise<Document>
  refreshDatabaseCatalog: (signal?: { cancelled: boolean }) => Promise<void>
  refreshTreePaths: (paths: string[]) => Promise<TreeItem[]>
  loadDoc: (fileId: string, itemName: string) => Promise<Document>
}

export function usePaneEditorProps({
  treeItemById,
  activeTabKey,
  canGoBack,
  canGoForward,
  databases,
  isMultiPane,
  primaryLayers,
  activeLayers,
  contentWidths,
  defaultContentWidth,
  defaultDatabaseContentWidth,
  vault,
  handleContentChange,
  handleContentDirty,
  handleBack,
  handleForward,
  handleRenameFile,
  currentFileIcon,
  iconOverrides,
  handleSetIcon,
  handleNewFileIn,
  handleNewCanvasIn,
  handleNewSketchIn,
  supernotesEnabled,
  databasesEnabled,
  activatePanelAnywhere,
  handleNewDatabase,
  displayTreeItems,
  handleOpenVault,
  showTagInPanel,
  handleWikiLinkClick,
  treeItems,
  handleLayerChange,
  handleRestoreDeleted,
  handleTabClose,
  handleSplitRight,
  handleSplitDown,
  viewModes,
  defaultViewMode,
  handleViewModeChange,
  setViewMode,
  lockedFileIds,
  toggleLock,
  setContentWidth,
  linkedLayersByDoc,
  handleToggleLock,
  handleToggleLayerLock,
  favorites,
  handleToggleFavorite,
  handleSetNotePagesFlag,
  handleOpenInNewTab,
  nestedNotesPlacements,
  setNestedNotesPlacement,
  handleMoveItem,
  handleNewFolderIn,
  handleMergeFile,
  handleDeleteFile,
  handleSelect,
  handleUnlinkLayer,
  handleDeleteLayer,
  openCanvases,
  handleCanvasSave,
  openSketches,
  handleSketchSave,
  canvasEnabled,
  sketchEnabled,
  setModuleEnabled,
  handleOpenCanvasNote,
  scrollPositionsRef,
  primaryScrollListenerRef,
  stableOpenTab,
  databaseTitleLabels,
  setDatabaseTitleLabel,
  handleRenameDatabaseTab,
  openDatabaseTab,
  databaseRowActions,
  handleRenameDatabaseRow,
  handleLoadRowDocument,
  refreshDatabaseCatalog,
  refreshTreePaths,
  loadDoc,
}: UsePaneEditorPropsParams) {
  const { t } = useTranslation()
  const editorExtensionContributions = useEditorExtensions()
  const activeEditorFrame =
    editorExtensionContributions.find((entry) => entry.EditorFrame)?.EditorFrame ?? undefined
  const activeNoteTrail =
    editorExtensionContributions.find((entry) => entry.NoteTrail)?.NoteTrail ?? undefined
  const emptyTabActionContext = React.useMemo(
    () => ({
      activatePanel: activatePanelAnywhere,
      openTab: stableOpenTab,
    }),
    [activatePanelAnywhere, stableOpenTab],
  )
  usePublishPluginActionContext(emptyTabActionContext)
  const activeDatabaseHostRegistryRef = React.useRef<ActiveDatabaseHostRegistry>(
    new ActiveDatabaseHostRegistry(),
  )
  const setActiveDatabaseHostKey = React.useCallback(
    (scopeKey: string, owner: symbol, hostKey: string | null) => {
      activeDatabaseHostRegistryRef.current.set(scopeKey, owner, hostKey)
    },
    [],
  )
  // Build editor props for a given tab. The primary pane (active tab) keeps full
  // functionality; split panes also get independent navigation, editing, view-mode,
  // and autosave.
  const isHeld = useHeldTreeItems(treeItems)

  function paneEditorProps(tab: Tab | null, preserveLayer = false, paneId?: string) {
    const rawDoc = tab ? (useDocStore.getState().openDocs[tab.fileId] ?? null) : null
    const isCanvasOrSketch = isLayerDocument(tab, rawDoc?.path)
    const treeItem = tab
      ? (treeItemById.get(tab.fileId) ?? (rawDoc ? treeItemById.get(rawDoc.id) : null) ?? null)
      : null
    const doc: Document | null =
      rawDoc ??
      (isCanvasOrSketch && tab
        ? createFallbackDocument(
            tab.fileId,
            tab.title,
            treeItem?.path ?? tab.fileId,
            treeItem?.created,
            treeItem?.modified,
          )
        : null)
    const isPrimary = !!tab && tab.key === activeTabKey
    const tabCanGoBack = tab ? (tab.historyIndex ?? 0) > 0 : canGoBack
    const tabCanGoForward = tab ? tab.historyIndex < tab.history.length - 1 : canGoForward
    const nestedNotes = (treeItem?.children ?? []).filter((item) => item.type !== "folder")
    const attachedDatabase =
      findDocumentDatabaseLayer(databases, doc, treeItem, tab?.fileId) ??
      (tab?.kind === "database"
        ? {
            databaseId: tab.fileId,
            title: tab.title,
            icon: treeItem?.icon ?? null,
            attachedNoteId: null,
          }
        : undefined)
    const cachedLayers = doc ? linkedLayersByDoc[doc.id] : undefined
    // Tabs opened on a physical layer can outlive a change of the bundle's primary row.
    const siblingLayers = treeItem?.bundleMember
      ? treeItemById
          .get(`folder:${wsPathDir(treeItem.path)}`)
          ?.children?.filter((item) => item.bundleMember)
      : undefined
    const linkedLayers = supernotesEnabled
      ? treeItem
        ? treeItemLayers(
            siblingLayers ? { ...treeItem, bundleMembers: siblingLayers } : treeItem,
            cachedLayers,
          )
        : (cachedLayers ?? EMPTY_LAYERS)
      : EMPTY_LAYERS
    const pageLinkedLayers =
      supernotesEnabled && attachedDatabase && !linkedLayers.database
        ? { ...linkedLayers, database: true }
        : linkedLayers
    // Keep a hidden database note's layer mounted while its tab is cached. This
    // avoids tearing down and rebuilding the database workspace on every tab
    // switch, while the legacy secondary split remains editor-only.
    const canRenderLayer = isPrimary || isMultiPane || preserveLayer
    const resolvedPrimaryLayer =
      (doc?.id ? primaryLayers[doc.id] : undefined) ??
      (doc?.path ? primaryLayers[doc.path] : undefined) ??
      (tab?.fileId ? primaryLayers[tab.fileId] : undefined) ??
      (treeItem?.id ? primaryLayers[treeItem.id] : undefined) ??
      (treeItem?.path ? primaryLayers[treeItem.path] : undefined) ??
      (attachedDatabase?.databaseId ? primaryLayers[attachedDatabase.databaseId] : undefined) ??
      (attachedDatabase?.attachedNoteId
        ? primaryLayers[attachedDatabase.attachedNoteId]
        : undefined)

    const resolvedActiveLayer =
      (doc?.id ? activeLayers[doc.id] : undefined) ??
      (doc?.path ? activeLayers[doc.path] : undefined) ??
      (tab?.fileId ? activeLayers[tab.fileId] : undefined) ??
      (treeItem?.id ? activeLayers[treeItem.id] : undefined) ??
      (attachedDatabase?.databaseId ? activeLayers[attachedDatabase.databaseId] : undefined) ??
      (attachedDatabase?.attachedNoteId ? activeLayers[attachedDatabase.attachedNoteId] : undefined)

    const pageLayer = visibleDocumentLayer(
      tab,
      doc?.path,
      (canRenderLayer && doc ? resolvedActiveLayer : undefined) ?? resolvedPrimaryLayer,
      supernotesEnabled,
      databasesEnabled,
    )
    const contentWidthKey =
      pageLayer === "database" && attachedDatabase
        ? databaseContentWidthKey(attachedDatabase.databaseId)
        : tab?.fileId
    const pageDefaultWidth =
      pageLayer === "database" && attachedDatabase
        ? defaultDatabaseContentWidth
        : defaultContentWidth
    const pageContentWidth = contentWidthKey
      ? (contentWidths[contentWidthKey] ?? pageDefaultWidth)
      : pageDefaultWidth
    const baseScrollKey = doc ? `${vault ?? "browser"}:${doc.id}` : undefined
    const scrollPositionKey = doc
      ? tab && isMultiPane
        ? `${vault ?? "browser"}:${tab.key}:${doc.id}`
        : baseScrollKey
      : undefined
    return {
      document: doc,
      onContentChange: (content: string, sourceDocumentId?: string) => {
        const targetId = sourceDocumentId || tab?.fileId
        if (targetId) {
          handleContentChange(targetId, content)
        }
      },
      onContentDirty: (sourceDocumentId?: string) => {
        const targetId = sourceDocumentId || tab?.fileId
        if (targetId) handleContentDirty(targetId)
      },
      onContentClean: (sourceDocumentId?: string) => {
        const targetId = sourceDocumentId || tab?.fileId
        // The text is back to what the editor last published, but a save of an earlier edit may
        // still be queued: the note stays unsaved until it finishes (SAVE-03). So it does while
        // another editor of the note holds text it could not write.
        if (
          targetId &&
          !hasUnwrittenEditorText(targetId) &&
          !hasUnsavedAutosave({
            generation: useVaultStore.getState().generation,
            kind: "markdown",
            documentId: targetId,
          })
        ) {
          useDocStore.getState().markSaved(targetId)
        }
      },
      onBack: isPrimary ? handleBack : tab ? () => handleBack(tab.key) : () => {},
      onForward: isPrimary ? handleForward : tab ? () => handleForward(tab.key) : () => {},
      canGoBack: isPrimary ? canGoBack : tabCanGoBack,
      canGoForward: isPrimary ? canGoForward : tabCanGoForward,
      onRenameTitle:
        tab && !treeItem?.bundleMember
          ? (name: string) => handleRenameFile(tab.fileId, name)
          : undefined,
      vault: vault ?? undefined,
      fileIcon: isPrimary
        ? currentFileIcon
        : doc
          ? (treeItemById.get(doc.id)?.icon ?? iconOverrides[doc.id])
          : undefined,
      onFileIconChange: doc ? (emoji: string) => handleSetIcon(doc.id, emoji) : undefined,
      onNewFile: () => handleNewFileIn(null),
      onNewCanvas: () => handleNewCanvasIn(null),
      onNewSketch: () => handleNewSketchIn(null),
      emptyTabActionContext,
      onNewDatabase: () =>
        void handleNewDatabase(
          null,
          // Made without asking for a name, so it must not collide with what is at the root.
          nextAvailableNoteName(displayTreeItems, vault ?? "", t("defaults.untitled")),
        ),
      onQuickOpen: () => useOverlaysStore.getState().setQuickOpenMode("current"),
      onOpenVault: handleOpenVault,
      onTagClick: showTagInPanel,
      onWikiLinkClick: handleWikiLinkClick,
      resolveWikiLinkTarget: (target: string): string | null => {
        if (!vault) return target
        const item = findWikiLinkItem(treeItems, target, vault)
        return item?.path ? workspaceRelativePath(item.path, vault) : (item?.name ?? target)
      },
      fetchTransclusion: async (target: string): Promise<string | null> => {
        if (!vault) return null
        const item = findWikiLinkItem(treeItems, target, vault)
        if (!item) return null
        try {
          return (await readNote(vault, item.id)).content
        } catch {
          return null
        }
      },
      activeLayer: pageLayer,
      onLayerChange:
        isPrimary || isMultiPane ? handleLayerChange : async (_layer: EditorLayer) => {},
      onRestoreDeleted: doc ? () => handleRestoreDeleted(doc.id) : undefined,
      onCloseTab: tab ? () => handleTabClose(tab.key) : undefined,
      onSplitRight: tab
        ? () => handleSplitRight({ tabKey: tab.key, paneId })
        : () => handleSplitRight({ paneId }),
      onSplitDown: tab
        ? () => handleSplitDown({ tabKey: tab.key, paneId })
        : () => handleSplitDown({ paneId }),
      viewMode: doc
        ? getLayerViewMode(viewModes, doc.id, pageLayer, defaultViewMode)
        : defaultViewMode,
      onViewModeChange: isPrimary
        ? handleViewModeChange
        : (mode: DocumentViewMode) => {
            if (doc) {
              const key = `${doc.id}:${pageLayer}`
              setViewMode(key, mode)
              if (pageLayer === "editor") setViewMode(doc.id, mode)
              if (mode === "read") {
                if (!lockedFileIds.has(key)) toggleLock(key)
                if (pageLayer === "editor" && !lockedFileIds.has(doc.id)) toggleLock(doc.id)
              } else {
                if (lockedFileIds.has(key)) toggleLock(key)
                if (pageLayer === "editor" && lockedFileIds.has(doc.id)) toggleLock(doc.id)
              }
            }
          },
      contentWidth: pageContentWidth,
      onContentWidthChange: contentWidthKey
        ? (width: ContentWidth) => setContentWidth(contentWidthKey, width)
        : undefined,
      supernotesEnabled,
      linkedLayers: pageLinkedLayers,
      databasesEnabled,
      canCreateDatabaseLayer: DATABASE_LAYER_CREATION_AVAILABLE && databasesEnabled,
      isLocked: doc ? isLayerLocked(lockedFileIds, viewModes, doc.id, pageLayer) : false,
      onToggleLock: isPrimary
        ? handleToggleLock
        : doc
          ? () => handleToggleLayerLock(doc.id, pageLayer)
          : () => {},
      isFavorite: doc ? favorites.has(doc.id) : false,
      onToggleFavorite: doc ? () => handleToggleFavorite(doc.id) : undefined,
      // Property writes follow the active note, so only its pane can change the flag.
      onNotePagesFlagChange:
        doc && isPrimary
          ? (flag: boolean | null) => {
              // A failed write is already announced by the property notice.
              handleSetNotePagesFlag(flag).catch(() => {})
            }
          : undefined,
      onOpenInNewTab: doc ? () => handleOpenInNewTab(doc.id) : undefined,
      nestedNotes: supernotesEnabled ? nestedNotes : [],
      nestedNotesPlacement: doc ? (nestedNotesPlacements[doc.id] ?? "top") : "top",
      onNestedNotesPlacementChange: doc
        ? (placement: "top" | "bottom" | "hidden") => setNestedNotesPlacement(doc.id, placement)
        : undefined,
      onOpenNestedNoteInNewTab: handleOpenInNewTab,
      onMoveFile:
        doc && !treeItem?.bundleMember
          ? (targetFolderId: string | null) => handleMoveItem([doc.id], targetFolderId, "note")
          : undefined,
      onCreateFolder:
        doc && vault
          ? (parentId: string | null, name: string) => handleNewFolderIn(parentId, name)
          : undefined,
      onMergeFile:
        doc && !treeItem?.bundleMember
          ? (targetId: string) => handleMergeFile(doc.id, targetId)
          : undefined,
      onShowInExplorer: doc ? () => void showInFileManager(doc.path) : undefined,
      onDeleteFile: doc ? (mode?: "archive") => handleDeleteFile(doc.id, mode, "note") : undefined,
      recoveryHeld: treeItem ? isHeld(treeItem) : false,
      treeItems: displayTreeItems,
      onOpenItem: handleSelect,
      onUnlinkLayer: handleUnlinkLayer,
      onDeleteLayer: handleDeleteLayer,
      onExportCsv: () => {
        const scopeKey = doc ? activeDatabaseHostScopeKey(paneId, doc.id) : null
        void exportDatabaseCsv(
          attachedDatabase?.databaseId,
          attachedDatabase?.title || doc?.title,
          doc && scopeKey
            ? {
                hostKind: "layer",
                hostId: doc.id,
                hostKey: activeDatabaseHostRegistryRef.current.get(scopeKey),
              }
            : undefined,
        )
      },
      onExportSqlite: () => {
        const scopeKey = doc ? activeDatabaseHostScopeKey(paneId, doc.id) : null
        void exportDatabaseSqlite(
          attachedDatabase?.databaseId,
          attachedDatabase?.title || doc?.title,
          doc && scopeKey
            ? {
                hostKind: "layer",
                hostId: doc.id,
                hostKey: activeDatabaseHostRegistryRef.current.get(scopeKey),
              }
            : undefined,
        )
      },
      onCopyAgentGuide:
        attachedDatabase && databasesEnabled && agentGuideSupported()
          ? () => {
              void copyDatabaseAgentGuide(attachedDatabase.databaseId)
            }
          : undefined,
      onExportImage: (format: "png" | "jpg") => {
        if (pageLayer === "canvas" || pageLayer === "sketch") {
          void exportActiveLayerImage(pageLayer, format, doc?.title || "canvas")
        }
      },
      canvasValue: doc
        ? (openCanvases[doc.path.endsWith(".canvas") ? doc.path : canvasLayerPath(doc.path)] ??
          openCanvases[doc.path] ??
          CANONICAL_EMPTY_CANVAS)
        : CANONICAL_EMPTY_CANVAS,
      onCanvasChange: doc
        ? ((savePath) => (json: string) => {
            handleCanvasSave(savePath, json)
          })(doc.path.endsWith(".canvas") ? doc.path : canvasLayerPath(doc.path))
        : (_json: string) => {},
      sketchValue: doc
        ? (openSketches[isSketchPath(doc.path) ? doc.path : sketchLayerPath(doc.path)] ??
          openSketches[doc.path] ??
          defaultSketchJson())
        : defaultSketchJson(),
      onSketchChange: doc
        ? ((savePath) => (json: string) => {
            handleSketchSave(savePath, json)
          })(isSketchPath(doc.path) ? doc.path : sketchLayerPath(doc.path))
        : (_json: string) => {},
      canvasEnabled,
      sketchEnabled,
      onEnableModule: (modId: string) => {
        void setModuleEnabled(modId, true, { vault })
      },
      onOpenCanvasNote: handleOpenCanvasNote,
      scrollPositionKey,
      scrollPosition: scrollPositionKey
        ? (scrollPositionsRef.current[scrollPositionKey] ??
          (baseScrollKey ? scrollPositionsRef.current[baseScrollKey] : undefined) ??
          restoredViewScroll(doc?.id))
        : undefined,
      onScrollPositionChange: scrollPositionKey
        ? (position: number) => {
            scrollPositionsRef.current[scrollPositionKey] = position
            if (baseScrollKey && isPrimary) {
              scrollPositionsRef.current[baseScrollKey] = position
            }
            if (isPrimary) {
              primaryScrollListenerRef?.current?.(position)
            }
          }
        : undefined,
      editorFrame: activeEditorFrame,
      noteTrail: activeNoteTrail,
      onOpenTab: stableOpenTab,
      databaseBody:
        canRenderLayer && doc && attachedDatabase ? (
          databasesEnabled ? (
            <React.Suspense fallback={<LazyEditorFallback bare />}>
              <DatabaseWorkspace
                databaseId={attachedDatabase.databaseId}
                title={attachedDatabase.title}
                icon={treeItem?.icon ?? attachedDatabase.icon}
                hostKind="layer"
                hostId={doc.id}
                hostScopeKey={activeDatabaseHostScopeKey(paneId, doc.id)}
                onActiveHostKeyChange={setActiveDatabaseHostKey}
                isNavigationTarget={tab?.key === activeTabKey}
                isLocked={isLayerLocked(lockedFileIds, viewModes, doc.id, "database")}
                onToggleLock={() => handleToggleLayerLock(doc.id, "database")}
                contentWidth={
                  contentWidths[databaseContentWidthKey(attachedDatabase.databaseId)] ??
                  defaultDatabaseContentWidth
                }
                onContentWidthChange={(width: ContentWidth) =>
                  setContentWidth(databaseContentWidthKey(attachedDatabase.databaseId), width)
                }
                titleColumnName={
                  databaseTitleLabels[databaseContentWidthKey(attachedDatabase.databaseId)]
                }
                onTitleColumnNameChange={(name) =>
                  setDatabaseTitleLabel(databaseContentWidthKey(attachedDatabase.databaseId), name)
                }
                onRenameTitle={(name) => {
                  if (tab) handleRenameDatabaseTab(tab.key, name)
                }}
                onIconChange={(next) => handleSetIcon(doc.id, next)}
                onOpenInNewTab={() =>
                  openDatabaseTab(attachedDatabase.databaseId, attachedDatabase.title, true)
                }
                onOpenNote={(id) => handleSelect(id)}
                onOpenRowFullPage={(row) => handleOpenInNewTab(row.noteId)}
                rowActions={databaseRowActions}
                onRenameRow={handleRenameDatabaseRow}
                onLoadRowDocument={handleLoadRowDocument}
                onRowContentChange={handleContentChange}
                getPeekDocumentProps={(peekDoc) => {
                  const peekTreeItem = treeItemById.get(peekDoc.id) ?? null
                  const peekLayers = supernotesEnabled
                    ? peekTreeItem
                      ? treeItemLayers(peekTreeItem, linkedLayersByDoc[peekDoc.id])
                      : (linkedLayersByDoc[peekDoc.id] ?? EMPTY_LAYERS)
                    : EMPTY_LAYERS
                  const peekLayer = visibleDocumentLayer(
                    { kind: "document" },
                    peekDoc.path,
                    activeLayers[peekDoc.id] ?? "editor",
                    supernotesEnabled,
                    databasesEnabled,
                  )
                  const peekViewMode = getLayerViewMode(
                    viewModes,
                    peekDoc.id,
                    peekLayer,
                    defaultViewMode,
                  )
                  const peekWidthKey = peekDoc.id
                  return {
                    treeItems: displayTreeItems,
                    onOpenItem: handleSelect,
                    fileIcon: peekTreeItem?.icon ?? iconOverrides[peekDoc.id],
                    onFileIconChange: (emoji) => handleSetIcon(peekDoc.id, emoji),
                    activeLayer: peekLayer,
                    onLayerChange: (nextLayer) => {
                      useViewStateStore.getState().setActiveLayer(peekDoc.id, nextLayer)
                    },
                    linkedLayers: peekLayers,
                    supernotesEnabled,
                    databasesEnabled,
                    canvasEnabled,
                    sketchEnabled,
                    canCreateDatabaseLayer: DATABASE_LAYER_CREATION_AVAILABLE && databasesEnabled,
                    viewMode: peekViewMode,
                    onViewModeChange: (mode: DocumentViewMode) => {
                      const key = `${peekDoc.id}:${peekLayer}`
                      setViewMode(key, mode)
                      if (peekLayer === "editor") setViewMode(peekDoc.id, mode)
                      if (mode === "read") {
                        if (!lockedFileIds.has(key)) toggleLock(key)
                        if (peekLayer === "editor" && !lockedFileIds.has(peekDoc.id)) {
                          toggleLock(peekDoc.id)
                        }
                      } else {
                        if (lockedFileIds.has(key)) toggleLock(key)
                        if (peekLayer === "editor" && lockedFileIds.has(peekDoc.id)) {
                          toggleLock(peekDoc.id)
                        }
                      }
                    },
                    contentWidth: contentWidths[peekWidthKey] ?? defaultContentWidth,
                    onContentWidthChange: (width: ContentWidth) =>
                      setContentWidth(peekWidthKey, width),
                    isLocked: isLayerLocked(lockedFileIds, viewModes, peekDoc.id, peekLayer),
                    onToggleLock: () => handleToggleLayerLock(peekDoc.id, peekLayer),
                    isFavorite: favorites.has(peekDoc.id),
                    onToggleFavorite: () => handleToggleFavorite(peekDoc.id),
                    onOpenInNewTab: () => handleOpenInNewTab(peekDoc.id),
                    onMoveFile: !peekTreeItem?.bundleMember
                      ? (targetFolderId: string | null) =>
                          handleMoveItem([peekDoc.id], targetFolderId, "note")
                      : undefined,
                    onCreateFolder: vault
                      ? (parentId: string | null, name: string) => handleNewFolderIn(parentId, name)
                      : undefined,
                    onMergeFile: !peekTreeItem?.bundleMember
                      ? (targetId: string) => handleMergeFile(peekDoc.id, targetId)
                      : undefined,
                    onShowInExplorer: () => void showInFileManager(peekDoc.path),
                    recoveryHeld: peekTreeItem ? isHeld(peekTreeItem) : false,
                    // The peek closes first, so the database says a refusal.
                    onDeleteFile: (mode?: "archive") =>
                      databaseRowActions.onDelete?.(peekDoc.id, mode),
                    onTagClick: showTagInPanel,
                    onWikiLinkClick: handleWikiLinkClick,
                    resolveWikiLinkTarget: (target: string): string | null => {
                      if (!vault) return target
                      const item = findWikiLinkItem(treeItems, target, vault)
                      return item?.path
                        ? workspaceRelativePath(item.path, vault)
                        : (item?.name ?? target)
                    },
                    fetchTransclusion: async (target: string): Promise<string | null> => {
                      if (!vault) return null
                      const item = findWikiLinkItem(treeItems, target, vault)
                      if (!item) return null
                      try {
                        return (await readNote(vault, item.id)).content
                      } catch {
                        return null
                      }
                    },
                    canvasValue:
                      openCanvases[
                        peekDoc.path.endsWith(".canvas")
                          ? peekDoc.path
                          : canvasLayerPath(peekDoc.path)
                      ] ??
                      openCanvases[peekDoc.path] ??
                      CANONICAL_EMPTY_CANVAS,
                    onCanvasChange: (json: string) => {
                      const savePath = peekDoc.path.endsWith(".canvas")
                        ? peekDoc.path
                        : canvasLayerPath(peekDoc.path)
                      handleCanvasSave(savePath, json)
                    },
                    sketchValue:
                      openSketches[
                        isSketchPath(peekDoc.path) ? peekDoc.path : sketchLayerPath(peekDoc.path)
                      ] ??
                      openSketches[peekDoc.path] ??
                      defaultSketchJson(),
                    onSketchChange: (json: string) => {
                      const savePath = isSketchPath(peekDoc.path)
                        ? peekDoc.path
                        : sketchLayerPath(peekDoc.path)
                      handleSketchSave(savePath, json)
                    },
                    onOpenCanvasNote: handleOpenCanvasNote,
                    onEnableModule: (modId: string) => {
                      void setModuleEnabled(modId, true, { vault })
                    },
                    onContentDirty: (id) => handleContentDirty(id),
                  }
                }}
                vault={vault ?? undefined}
                onCatalogChanged={refreshDatabaseCatalog}
                onRowCreated={async (row) => {
                  await refreshTreePaths([row.notePath])
                  await loadDoc(row.noteId, row.title)
                }}
              />
            </React.Suspense>
          ) : (
            <ModuleRequiredFallback
              moduleId="amby.databases"
              moduleName={t("settings.modules.databases")}
              onEnableModule={() => {
                void setModuleEnabled("databases", true, { vault })
              }}
            />
          )
        ) : undefined,
    }
  }

  return { paneEditorProps }
}
