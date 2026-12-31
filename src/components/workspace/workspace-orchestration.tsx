"use client"

import { refusalError } from "./file-actions/delete-refusal"
import { moveRefusalError, type MoveRefusal } from "./file-actions/move-refusal"
import { isMobileShell } from "@/lib/platform"
import { visibleDocumentLayer } from "./layer-documents"
import { projectBundleFolders } from "./tree/bundle-folders"

import { activateNoteTab } from "./notices/activate-note-tab"
import { remapExternalLayers } from "./orchestration/remap-external-layers"

import { useTagFocusStore } from "./tags/tag-focus-store"
import { GRAPH_TAB_FILE_ID, useTabsStore, type TabTarget } from "./use-tabs-store"
import type { ActionContext } from "./panel-registry"
import { computeSplitLayout } from "./split-tree"
import { applyIconOverrides, flattenFileItems, nextAvailableNoteName } from "./workspace-tree-utils"
import { flushEditorSerializations } from "./tiptap/editor-serialization-lifecycle"
import {
  rebuildDatabaseProjection,
  revealVaultFolder,
  type DatabaseRow,
  type FsMutationResult,
} from "@/lib/storage"
import { IS_SITE_DEMO } from "@/lib/site-demo"
import { registerDatabaseNavigation } from "./database/database-navigation"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { useRefreshSync } from "./sync/use-refresh-sync"
import {
  EMPTY_CONTENT_WIDTHS,
  EMPTY_DATABASE_TITLE_LABELS,
} from "./orchestration/workspace-constants"
import { buttonsForSide } from "./panel-definitions"
import { usePresets } from "./use-presets"
import { reloadOpenNotes } from "./reload-open-notes"
import { useVaultStore } from "./use-vault-store"
import { TemplateNoteDialog } from "./note-modules/template-note-dialog"
import { useNoteModulesStore } from "./note-modules/note-modules-store"
import { type WindowPreferences } from "./app-config"
import { spotlightCreateActions } from "./spotlight-create-actions"
import type { HelpContext } from "./help-modal"
import { useVaultSyncOffer } from "./welcome/use-vault-sync-offer"
import { useWhatsNew } from "./whats-new/whats-new-tab"
import { useWebTabPrototype } from "./web-tab/use-web-tab-prototype"
import { useCompactWindow } from "./windows/use-compact-window"
import { MAIN_WINDOW_LABEL } from "./windows/vault-window-lifecycle"
import { PresetResetOverlay } from "./orchestration/preset-reset-overlay"
import { WorkspaceSettingsOverlay } from "./orchestration/workspace-settings-overlay"
import { useOpenPanelRequests } from "./panel-navigation"
import { usePluginNoteOpened } from "./plugins/plugin-note-events"
import { useCliOpenRequests } from "./windows/use-cli-open-requests"
import { useOpenNoteRequests } from "./notices/note-open-request"
import { relativeToVault } from "./editor/document-breadcrumbs-utils"
import { useOpenWorkspaceSettings } from "./windows/use-open-workspace-settings"
import { useSettingsStore } from "./use-settings-store"
import { useOverlaysStore } from "./use-overlays-store"
import { useLinkSuggestionSources } from "./orchestration/use-link-suggestion-sources"
import { useRefreshTreeOnArchiveChange } from "./use-archive-tree-refresh"
import { useViewStateStore } from "./use-view-state-store"
import { useVaultData } from "./use-vault-data"
import { useFileActions } from "./use-file-actions"
import { useLayers } from "./use-layers"
import { useTabActions } from "./use-tab-actions"
import { watcherChangeAffectsDocument } from "./watcher-tree-reconciliation"
import { flushAutosaveGeneration } from "./autosave/autosave-lifecycle"
import { errorType, logger } from "@/lib/logger"
import type { TreeItem } from "./sidebar-tree"
import { useDatabaseController } from "./database/use-database-controller"
import { moduleHost, useDecoratedTree } from "@/lib/modules/host"
import { useDatabaseStore } from "./database/database-store"
import type { DatabaseRowActions } from "./database/use-row-menu"
import { useActiveDocument } from "./orchestration/use-active-document"
import { useCanvasWorkspace } from "./orchestration/use-canvas-workspace"
import { useSketchWorkspace } from "./orchestration/use-sketch-workspace"
import { usePropertyActions } from "./orchestration/use-property-actions"
import { useVaultActions } from "./orchestration/use-vault-actions"
import { WorkspaceLayout } from "./workspace-layout"
import { StartScreen } from "./vault/start-screen"
import { useNoteWindows } from "./windows/use-note-windows"
import { usePaneRenderers } from "./orchestration/use-pane-renderers"
import { WorkspaceNormalLayout } from "./orchestration/workspace-normal-layout"
import { WorkspaceFocusLayout } from "./orchestration/workspace-focus-layout"
import { LazyEditorFallback, WorkspaceMobileLayout } from "./orchestration/lazy-surfaces"
import { EditorWarmup } from "./editor-warmup"
import { usePanelRenderProps } from "./orchestration/use-panel-render-props"
import { useWorkspaceSplits } from "./orchestration/use-workspace-splits"
import { moduleFlags } from "./orchestration/module-flags"
import { usePresetMenu } from "./orchestration/use-preset-menu"
import { applyMutationToWorkspace } from "./orchestration/apply-mutation-result"
import { useHistoryRestored, useRestoreDeletedNote } from "./orchestration/use-document-restore"
import { useViewLock } from "./orchestration/use-view-lock"
import { useInspectedDocument } from "./orchestration/use-inspected-document"
import { useHeaderTabs } from "./orchestration/use-header-tabs"
import { useWorkspaceShortcuts } from "./orchestration/use-workspace-shortcuts"
import { useLayerLoadEffects } from "./orchestration/use-layer-load-effects"
import { useWorkspaceDock } from "./orchestration/use-workspace-dock"

export function WorkspaceOrchestration() {
  const { t } = useTranslation()
  const vault = useVaultStore((s) => s.vault)
  const autosaveGeneration = useVaultStore((s) => s.generation)
  const backendGeneration = useVaultStore((s) => s.backendGeneration)
  const recoveryScope = React.useMemo(
    () => ({ vault, generation: backendGeneration }),
    [backendGeneration, vault],
  )
  const vaults = useVaultStore((s) => s.vaults)
  const startupResolved = useVaultStore((s) => s.startupResolved)
  const { setVaults } = useVaultStore.getState()

  const {
    autosave: canvasAutosave,
    autosaveKey: canvasAutosaveKey,
    discardDeleted: discardDeletedCanvases,
    fileRevisions: canvasRevisions,
    handleCanvasSave,
    loadCanvasBuffer,
    openCanvases,
    reloadExternalCanvas,
    setOpenCanvases,
  } = useCanvasWorkspace(autosaveGeneration, t, recoveryScope)

  const {
    autosave: sketchAutosave,
    autosaveKey: sketchAutosaveKey,
    discardDeleted: discardDeletedSketches,
    fileRevisions: sketchRevisions,
    handleSketchSave,
    loadSketchBuffer,
    openSketches,
    reloadExternalSketch,
    setOpenSketches,
  } = useSketchWorkspace(autosaveGeneration, t, recoveryScope)

  const onExternalChange = React.useCallback(
    async (changes: Array<{ kind: string; path: string }>) => {
      for (const change of changes) {
        for (const canvasPath of Object.keys(openCanvases)) {
          if (watcherChangeAffectsDocument(canvasPath, change.path, vault)) {
            await reloadExternalCanvas(canvasPath)
          }
        }
        for (const sketchPath of Object.keys(openSketches)) {
          if (watcherChangeAffectsDocument(sketchPath, change.path, vault)) {
            await reloadExternalSketch(sketchPath)
          }
        }
      }
    },
    [openCanvases, openSketches, reloadExternalCanvas, reloadExternalSketch, vault],
  )

  const onPathsMoved = React.useCallback(
    (changes: Array<{ oldPath: string; newPath: string }>) => {
      if (vault) moduleHost.workspaceEvents.emitPathsMoved(vault, changes)
      remapExternalLayers(
        changes,
        [
          {
            kind: "canvas",
            setBuffers: setOpenCanvases,
            autosave: canvasAutosave,
            key: canvasAutosaveKey,
            revisions: canvasRevisions,
          },
          {
            kind: "sketch",
            setBuffers: setOpenSketches,
            autosave: sketchAutosave,
            key: sketchAutosaveKey,
            revisions: sketchRevisions,
          },
        ],
        recoveryScope,
      )
    },
    [
      setOpenCanvases,
      canvasAutosave,
      canvasAutosaveKey,
      canvasRevisions,
      setOpenSketches,
      sketchAutosave,
      sketchAutosaveKey,
      sketchRevisions,
      recoveryScope,
      vault,
    ],
  )

  const {
    treeItems,
    setTreeItems,
    displayTreeItems: bundledTreeItems,
    refreshLinkGraph,
    loadVault,
    refreshTree,
    refreshTreePaths,
    patchTree,
    reloadVaultData,
    windowLabel,
  } = useVaultData({ onExternalChange, onPathsMoved })
  useLinkSuggestionSources(vault, treeItems)
  useRefreshTreeOnArchiveChange(refreshTree, refreshTreePaths)

  const tabs = useTabsStore((s) => s.tabs)
  const activeTabKey = useTabsStore((s) => s.activeTabKey)
  const rootPane = useTabsStore((s) => s.rootPane)
  const activePaneId = useTabsStore((s) => s.activePaneId)
  const splitLayout = React.useMemo(() => computeSplitLayout(rootPane), [rootPane])
  const isMultiPane = splitLayout.leaves.length > 1
  const mainStageRef = React.useRef<HTMLElement | null>(null)
  const activeTab = tabs.find((tab) => tab.key === activeTabKey) ?? null
  // Stable setters (value-or-updater, like setState); see use-tabs-store.
  const { setTabs } = useTabsStore.getState()
  // Keep editor scroll offsets outside the keyed editor components so a tab can
  // be temporarily hidden or remounted without losing the user's position.
  const scrollPositionsRef = React.useRef<Record<string, number>>({})
  const primaryScrollListenerRef = React.useRef<((scrollTop: number) => void) | null>(null)
  const registerScrollListener = React.useCallback(
    (listener: ((scrollTop: number) => void) | null) => {
      primaryScrollListenerRef.current = listener
    },
    [],
  )

  // Per-document view state (favorites, viewModes, lockedFileIds, iconOverrides,
  // activeLayers, linkedLayersByDoc) lives in useViewStateStore.
  const favorites = useViewStateStore((s) => s.favorites)
  const viewModes = useViewStateStore((s) => s.viewModes)
  const nestedNotesPlacements = useViewStateStore((s) => s.nestedNotesPlacements)
  const contentWidths = useViewStateStore((s) => s.contentWidths ?? EMPTY_CONTENT_WIDTHS)
  const databaseTitleLabels = useViewStateStore(
    (s) => s.databaseTitleLabels ?? EMPTY_DATABASE_TITLE_LABELS,
  )
  const lockedFileIds = useViewStateStore((s) => s.lockedFileIds)
  const iconOverrides = useViewStateStore((s) => s.iconOverrides)
  const activeLayers = useViewStateStore((s) => s.activeLayers)
  const primaryLayers = useViewStateStore((s) => s.primaryLayers)
  const linkedLayersByDoc = useViewStateStore((s) => s.linkedLayersByDoc)

  // Stable store actions (never change reference).
  const {
    toggleFavorite,
    setIcon: setIconInStore,
    setViewMode,
    setContentWidth,
    setDatabaseTitleLabel,
    setNestedNotesPlacement,
    toggleLock,
  } = useViewStateStore.getState()

  const handleToggleFavorite = React.useCallback(
    (id: string) => toggleFavorite(id),
    [toggleFavorite],
  )

  // Which dialogs are open lives in useOverlaysStore: the root only calls its actions, never
  // subscribes, so opening a dialog does not render the root (SHELL-04).
  React.useEffect(() => {
    if (!vault) useOverlaysStore.getState().setVaultManagerOpen(false)
  }, [vault])
  React.useEffect(() => () => useOverlaysStore.getState().reset(), [])
  const defaultViewMode = useSettingsStore((s) => s.prefs.editor.defaultViewMode)
  const defaultContentWidth = useSettingsStore((s) => s.prefs.editor.contentWidth)
  const defaultDatabaseContentWidth = useSettingsStore((s) => s.prefs.editor.databaseContentWidth)
  const dockPrefs = useSettingsStore((s) => s.prefs.docks)
  const windowPrefs = useSettingsStore((s) => s.prefs.window)
  const shortcuts = useSettingsStore((s) => s.prefs.shortcuts)
  const experimental = useSettingsStore((s) => s.experimental)
  const setPrefs = useSettingsStore((s) => s.setPrefs)

  // Merged from the settings as they are now, not from this render's snapshot.
  const updateDockPrefs = useSettingsStore((s) => s.setDockPrefs)

  const updateWindowPrefs = React.useCallback(
    (patch: Partial<WindowPreferences>) => {
      const current = useSettingsStore.getState().prefs.window
      // The failed save is already reported by the settings window (emitSettingsSaveError); nothing
      // more to do here.
      void setPrefs({ window: { ...current, ...patch } }).catch(() => {})
    },
    [setPrefs],
  )

  const openSettings = useOpenWorkspaceSettings(windowLabel, !IS_SITE_DEMO)

  const [pendingRenameId, setPendingRenameId] = React.useState<string | null>(null)
  const {
    activityButtons,
    setActivityButtons,
    activeBySide,
    setActiveBySide,
    activePresetId,
    activeModules,
    presets,
    panelScope,
    setPanelScope,
    setModuleEnabled,
    switchPreset,
    adoptPreset,
    importPreset,
    exportPreset,
    modified: presetModified,
    canSaveActive: canSaveActivePreset,
    savePresetAs,
    saveActivePreset,
    resetActivePreset,
    resetPresetTo,
  } = usePresets(vault, experimental)
  const {
    databasesEnabled,
    supernotesEnabled,
    canvasEnabled,
    sketchEnabled,
    templatesEnabled,
    dailyEnabled,
    favoritesModuleOn,
    graphEnabled,
    creativeEnabled,
  } = moduleFlags(activeModules)
  const bundleFolders = React.useMemo(() => projectBundleFolders(treeItems), [treeItems])
  const displayTreeItems = React.useMemo(
    () => (supernotesEnabled ? bundledTreeItems : applyIconOverrides(bundleFolders, iconOverrides)),
    [supernotesEnabled, bundledTreeItems, bundleFolders, iconOverrides],
  )
  React.useEffect(() => {
    useNoteModulesStore.getState().setTemplatesEnabled(templatesEnabled)
  }, [templatesEnabled])
  const favoritesInTreePref = useSettingsStore((s) => s.prefs.favoritesInTree)
  const favoritesPanelPref = useSettingsStore((s) => s.prefs.favoritesPanel)
  const favoritesEnabled = favoritesModuleOn && favoritesInTreePref
  const databases = useDatabaseStore((state) => state.databases)
  const { refreshCatalog: refreshDatabaseCatalog } = useDatabaseController({
    enabled: databasesEnabled,
    vaultGeneration: backendGeneration,
  })
  // Tree decoration providers (contributed by active plugins) may project/decorate the file panel's tree.
  const fileTreeItems = useDecoratedTree(displayTreeItems, vault)
  const { presetOptions, handleExportPreset, handleImportPreset } = usePresetMenu({
    presets,
    activePresetId,
    exportPreset,
    importPreset,
    vault,
  })

  const canGoBack = (activeTab?.historyIndex ?? 0) > 0
  const canGoForward = activeTab ? activeTab.historyIndex < activeTab.history.length - 1 : false

  /** Opens the tags panel with the tag searched and unfolded. */
  function showTagInPanel(tag: string) {
    useTagFocusStore.getState().focusTag(tag)
    activatePanelAnywhere("tags")
  }

  // The graph opens in the current tab like a note, so Back and Forward pass through it.
  function openGraphTab() {
    flushEditorSerializations()
    useTabsStore
      .getState()
      .openItem({ kind: "graph", fileId: GRAPH_TAB_FILE_ID, title: t("workspace.graphTab") })
  }

  const openTab = React.useCallback(
    (target: TabTarget, options?: { newTab?: boolean; inPlace?: boolean }) => {
      flushEditorSerializations()
      useTabsStore
        .getState()
        .openItem(
          target,
          options?.newTab ?? false,
          options?.inPlace ? { inPlace: true } : undefined,
        )
    },
    [],
  )
  const openTabRef = React.useRef(openTab)
  openTabRef.current = openTab
  const stableOpenTab = React.useCallback(
    (target: TabTarget, options?: { newTab?: boolean; inPlace?: boolean }) =>
      openTabRef.current(target, options),
    [],
  )
  const openDatabaseTab = React.useCallback(
    (databaseId: string, title: string, inNewTab = false) => {
      const target = { kind: "database" as const, fileId: databaseId, title }
      useTabsStore.getState().openItem(target, inNewTab)
    },
    [],
  )

  const openCanvasesRef = React.useRef(openCanvases)
  openCanvasesRef.current = openCanvases
  const openSketchesRef = React.useRef(openSketches)
  openSketchesRef.current = openSketches
  const loadCanvas = React.useCallback(
    async (path: string) => {
      if (openCanvasesRef.current[path] === undefined) {
        const content = await loadCanvasBuffer(path)
        setOpenCanvases((p) => (p[path] !== undefined ? p : { ...p, [path]: content }))
      }
    },
    [loadCanvasBuffer, setOpenCanvases],
  )

  const loadSketch = React.useCallback(
    async (path: string) => {
      if (openSketchesRef.current[path] === undefined) {
        const content = await loadSketchBuffer(path)
        setOpenSketches((p) => (p[path] !== undefined ? p : { ...p, [path]: content }))
      }
    },
    [loadSketchBuffer, setOpenSketches],
  )

  async function refreshLocalVault() {
    try {
      await flushAutosaveGeneration(useVaultStore.getState().generation)
    } catch (e) {
      logger.warn("refresh_vault.flush_failed", { errorType: errorType(e) })
    }

    try {
      await reloadVaultData()

      if (vault) await reloadOpenNotes(vault)

      for (const path of Object.keys(openCanvases)) {
        await reloadExternalCanvas(path)
      }

      for (const path of Object.keys(openSketches)) {
        await reloadExternalSketch(path)
      }

      if (databasesEnabled) {
        try {
          await rebuildDatabaseProjection()
          if (refreshDatabaseCatalog) {
            await refreshDatabaseCatalog()
          }
          useDatabaseStore.getState().invalidateHosts()
        } catch (e) {
          logger.warn("refresh_vault.database_sync_failed", { errorType: errorType(e) })
        }
      }
    } catch (error) {
      logger.error("refresh_vault.failed", { errorType: errorType(error) })
      throw error
    }
  }

  const refreshSync = useRefreshSync(refreshLocalVault)

  const actionContext: ActionContext = {
    openGraphTab,
    refreshVault: refreshSync.refresh,
    openSearch: () => useOverlaysStore.getState().setSearchOpen(true),
    openSettings,
    openHelp: () => useOverlaysStore.getState().setHelpOpen(true),
    openDailyNote: () => void handleOpenDailyNote(),
    activatePanel: (panelId) => activatePanelAnywhere(panelId),
    openTab,
  }

  const {
    activatePanelAnywhere,
    toggleSidebar,
    shownButtons,
    isDockPinned,
    handleExitFocusMode,
    handleEnterFocusMode,
    isFocusMode,
    isLeftSidebarVisible,
    isRightSidebarVisible,
    rightPanelEnabled,
    setFocusShowLeft,
    setFocusShowRight,
    focusShowLeft,
    handleActivate,
    moveButtonToSide,
    dnd,
    activityBarPresetProps,
    activityDockProps,
    focusShowRight,
    setDockPinned,
    isCompactLayout,
    leftWidth,
    rightWidth,
    resizingSide,
    setSidebarHover,
    startResize,
  } = useWorkspaceDock({
    refreshSync,
    presetOptions,
    activePresetId,
    switchPreset,
    vault,
    handleImportPreset,
    handleExportPreset,
    presetModified,
    canSaveActivePreset,
    saveActivePreset,
    resetActivePreset,
    panelScope,
    setPanelScope,
    openSettings,
    dockPrefs,
    activityButtons,
    setActivityButtons,
    activeBySide,
    setActiveBySide,
    actionContext,
    updateDockPrefs,
    windowPrefs,
    updateWindowPrefs,
    favoritesPanelPref,
    setPrefs,
  })
  // A card of a note that says a version went to the history asks for the panel with this event.
  useOpenPanelRequests(activatePanelAnywhere)

  const vaultName = vault?.replace(/\\/g, "/").split("/").pop() ?? undefined

  // Header tabs and cached editors both look up tree metadata on every
  // workspace render. Index the recursive tree once so switching tabs is not
  // multiplied by the number of open tabs and tree nodes.
  const treeItemById = React.useMemo(() => {
    const result = new Map<string, TreeItem>()
    const visit = (items: TreeItem[]) => {
      for (const item of items) {
        result.set(item.id, item)
        if (item.path) result.set(item.path, item)
        if (item.children) visit(item.children)
      }
    }
    // Keep tabs opened from the folder view addressable after switching the module back on.
    if (supernotesEnabled) visit(bundleFolders)
    visit(displayTreeItems)
    return result
  }, [bundleFolders, displayTreeItems, supernotesEnabled])
  const findNavigationFallback = React.useCallback(
    (id: string) => treeItemById.get(id),
    [treeItemById],
  )

  // The document of the active tab: the root takes its identity, not its text (SHELL-04).
  const { currentDoc, currentDocId, currentDocPath, currentDocDefaultLayer } = useActiveDocument(
    activeTab,
    treeItemById,
  )

  usePluginNoteOpened(currentDoc, vault)

  const currentPageLayer = visibleDocumentLayer(
    activeTab,
    currentDocPath,
    (currentDocId ? activeLayers[currentDocId] : undefined) ?? currentDocDefaultLayer,
    supernotesEnabled,
    databasesEnabled,
  )
  const currentHelpContext: HelpContext =
    !activeTab || !["document", "canvas", "sketch", "database"].includes(activeTab.kind)
      ? "workspace"
      : currentPageLayer === "editor"
        ? "note"
        : currentPageLayer

  // Canvas and sketch tabs hold the file path while their tree rows are `canvas:`/`sketch:`
  // prefixed, so resolve the tab to its row to highlight it.
  const selectedId =
    activeTab &&
    (activeTab.kind === "document" ||
      activeTab.kind === "folder" ||
      activeTab.kind === "database" ||
      activeTab.kind === "canvas" ||
      activeTab.kind === "sketch")
      ? ((treeItemById.get(activeTab.fileId) ?? treeItemById.get(currentDoc?.noteId ?? ""))?.id ??
        activeTab.fileId)
      : ""

  // Current file icon (from iconOverrides or tree)
  const activeFileId = activeTab?.fileId ?? null
  const activeTreeItem = activeFileId ? (treeItemById.get(activeFileId) ?? null) : null
  const currentFileIcon =
    activeTreeItem?.icon ?? (activeFileId ? iconOverrides[activeFileId] : undefined)

  const handleSetIcon = React.useCallback(
    (id: string, icon: string) => setIconInStore(id, icon),
    [setIconInStore],
  )

  const handleRenameDatabaseTab = React.useCallback(
    (tabKey: string, title: string) => {
      setTabs((previous) => previous.map((tab) => (tab.key === tabKey ? { ...tab, title } : tab)))
    },
    [setTabs],
  )
  // A page tells its tab the name it has now; an unchanged name leaves the tabs as they are.
  const retitleTab = React.useCallback(
    (tabKey: string, title: string) => {
      setTabs((previous) =>
        previous.some((tab) => tab.key === tabKey && tab.title !== title)
          ? previous.map((tab) => (tab.key === tabKey ? { ...tab, title } : tab))
          : previous,
      )
    },
    [setTabs],
  )

  function applyMutationResult(result: FsMutationResult): boolean {
    return applyMutationToWorkspace(
      {
        vault,
        recoveryScope,
        activeTabKey,
        patchTree,
        setTreeItems,
        canvas: {
          autosave: canvasAutosave,
          autosaveKey: canvasAutosaveKey,
          discardDeleted: discardDeletedCanvases,
          fileRevisions: canvasRevisions,
          setOpenCanvases,
        },
        sketch: {
          autosave: sketchAutosave,
          autosaveKey: sketchAutosaveKey,
          discardDeleted: discardDeletedSketches,
          fileRevisions: sketchRevisions,
          setOpenSketches,
        },
      },
      result,
    )
  }

  const handleRestoreDeleted = useRestoreDeletedNote({
    vault,
    backendGeneration,
    windowLabel,
    refreshTreePaths,
  })

  const {
    handleLayerChange,
    handleAttachLayerToFile,
    handleUnlinkLayer,
    handleDeleteLayer,
    handleNewDatabase,
  } = useLayers({
    vault,
    currentDoc,
    treeItems,
    refreshTreePaths,
    applyMutationResult,
    databasesEnabled,
    supernotesEnabled,
    backendGeneration,
    refreshDatabaseCatalog,
    onOpenDatabase: openDatabaseTab,
  })

  const {
    handleSelect,
    handleOpenInNewTab,
    handleCloneFile,
    navigateToFile,
    handleWikiLinkClick,
    handleOpenDailyNote,
    handleNewFromTemplate,
    handleNewTemplate,
    handleRenameFile,
    handleDeleteFile,
    handleDeleteFiles,
    handleNewFileIn,
    handleConvertFolderToNote,
    handleNewFolderIn,
    handleNewCanvasIn,
    handleAttachCanvasToNote,
    handleNewSketchIn,
    handleAttachSketchToNote,
    handleMoveItem,
    handleMergeFile,
    handleContentChange,
    handleContentDirty,
    loadDoc,
    releaseUnusedDocumentBuffers,
    deleteConfirmationDialog,
    propertyMigrationDialog,
  } = useFileActions({
    vault,
    treeItems: displayTreeItems,
    findNavigationFallback,
    setTreeItems,
    refreshTree,
    refreshTreePaths,
    applyMutationResult,
    loadCanvas,
    setOpenCanvases,
    loadSketch,
    setOpenSketches,
    setPendingRenameId,
    autosaveGeneration,
    backendGeneration,
    windowLabel,
    refreshDatabaseCatalog,
  })

  // The creation dialog opens today's note through the same action as the activity bar.
  const openDailyRef = React.useRef(handleOpenDailyNote)
  openDailyRef.current = handleOpenDailyNote
  React.useEffect(() => {
    useNoteModulesStore
      .getState()
      .setOpenDaily(dailyEnabled ? () => void openDailyRef.current() : null)
  }, [dailyEnabled])

  // The file dialogs of both layouts: deletion and, with the Templates module, a note from a
  // template.
  const fileDialogs = (
    <>
      {deleteConfirmationDialog}
      <EditorWarmup items={treeItems} />
      {templatesEnabled && (
        <TemplateNoteDialog onCreate={handleNewFromTemplate} onCreateTemplate={handleNewTemplate} />
      )}
    </>
  )

  function openNotePath(path: string) {
    const wanted = path.normalize("NFC")
    const item = flattenFileItems(displayTreeItems).find(
      (candidate) =>
        vault !== null && relativeToVault(candidate.path, vault).normalize("NFC") === wanted,
    )
    if (item) void handleSelect(item.id)
  }

  // The notification centre and its toasts lead to a note by its id (an open note) or by its path in the vault
  // (the journal remembers only that).
  useOpenNoteRequests((request) => {
    if (request.id !== undefined) {
      // An open note has its tab, even when its file is gone and the tree no longer knows it.
      if (!activateNoteTab(request.id)) void handleSelect(request.id)
      return
    }
    openNotePath(request.path)
  })

  useCliOpenRequests(windowLabel, startupResolved, loadVault, openNotePath)
  useCompactWindow(vault, startupResolved)

  // Embedded database views open pages and databases through the app, not on their own.
  React.useEffect(
    () =>
      registerDatabaseNavigation({
        openNote: (noteId) => handleSelect(noteId),
        openDatabase: (databaseId, title) => openDatabaseTab(databaseId, title, true),
      }),
    [handleSelect, openDatabaseTab],
  )

  // A plugin write may create folders and databases without a watcher echo, so tree and databases re-read.
  const refreshAfterWorkspaceWrite = React.useCallback(async () => {
    await refreshTree()
    await refreshDatabaseCatalog()
  }, [refreshDatabaseCatalog, refreshTree])

  const handleRenameDatabaseRow = React.useCallback(
    async (rowId: string, name: string) => {
      const outcome = await handleRenameFile(rowId, name)
      await refreshDatabaseCatalog()
      return outcome
    },
    [handleRenameFile, refreshDatabaseCatalog],
  )

  const handleLoadRowDocument = React.useCallback(
    (row: DatabaseRow) => loadDoc(row.noteId, row.title),
    [loadDoc],
  )

  const { handleOpenInNewWindow } = useNoteWindows(treeItems)
  // What the row menu of a database view needs from the workspace: the pages are ordinary notes.
  const databaseRowActions = React.useMemo<DatabaseRowActions>(
    () => ({
      favorites,
      onToggleFavorite: handleToggleFavorite,
      onOpenInNewTab: handleOpenInNewTab,
      onOpenInNewWindow: handleOpenInNewWindow,
      // A refusal goes back to the database, which says it where the person asked.
      onDelete: async (noteId, mode) => {
        const refusal = await handleDeleteFile(noteId, mode, "caller")
        if (refusal) throw refusalError(refusal)
      },
      onDeleteMany: async (noteIds) => {
        const refusal = await handleDeleteFiles(noteIds, "delete", "caller")
        if (refusal) throw refusalError(refusal)
      },
      // An attached database is the folder of its note; a standalone one is its own folder item.
      onMoveToDatabase: async (noteId, target) => {
        let refusal: MoveRefusal | undefined
        await handleMoveItem([noteId], target.attachedNoteId ?? target.databaseId, (failed) => {
          refusal = failed
        })
        if (refusal) throw moveRefusalError(refusal)
      },
    }),
    [
      favorites,
      handleDeleteFile,
      handleDeleteFiles,
      handleMoveItem,
      handleOpenInNewTab,
      handleOpenInNewWindow,
      handleToggleFavorite,
    ],
  )

  // Freeing the buffers of a closed note re-renders the workspace; it waits until the tab
  // animation has played instead of stalling it. The release re-checks unsaved edits and
  // recovery drafts when it runs, so the delay only postpones freeing memory.
  const releaseBuffersRef = React.useRef(releaseUnusedDocumentBuffers)
  releaseBuffersRef.current = releaseUnusedDocumentBuffers
  const releaseTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  React.useEffect(
    () => () => {
      if (releaseTimerRef.current) clearTimeout(releaseTimerRef.current)
    },
    [],
  )
  const handleTabUsageChanged = React.useCallback(() => {
    if (releaseTimerRef.current) clearTimeout(releaseTimerRef.current)
    releaseTimerRef.current = setTimeout(() => {
      releaseTimerRef.current = null
      void releaseBuffersRef.current()
    }, 400)
  }, [])

  const {
    handleBack,
    handleForward,
    handleTabChange,
    handleTabClose,
    handleCloseAllTabs,
    handleReopenClosedTab,
    handleSplitRight,
    handleSplitDown,
  } = useTabActions({
    activeTab,
    activeTabKey,
    tabs,
    treeItems,
    canGoBack,
    canGoForward,
    navigateToFile,
    onTabUsageChanged: handleTabUsageChanged,
  })

  // useTabActions is also a plain helper used directly by unit tests. Stable
  // delegates here keep its navigation callbacks from invalidating cached
  // editors on unrelated workspace renders.
  const handleTabChangeRef = React.useRef(handleTabChange)
  const handleCloseAllTabsRef = React.useRef(handleCloseAllTabs)
  handleTabChangeRef.current = handleTabChange
  handleCloseAllTabsRef.current = handleCloseAllTabs
  const stableHandleTabChange = React.useCallback(
    (key: string) => handleTabChangeRef.current(key),
    [],
  )
  const stableHandleCloseAllTabs = React.useCallback(() => handleCloseAllTabsRef.current(), [])

  useWorkspaceShortcuts({
    vault,
    shortcuts,
    handleBack,
    handleForward,
    handleNewFileIn,
    handleReopenClosedTab,
    openSettings,
    toggleSidebar,
  })

  const openSyncSettings = React.useCallback(
    () => openSettings({ section: "sync" }),
    [openSettings],
  )
  useVaultSyncOffer(windowLabel === MAIN_WINDOW_LABEL ? vault : null, openSyncSettings)
  useWhatsNew(windowLabel === MAIN_WINDOW_LABEL && !isMobileShell())
  useWebTabPrototype(windowLabel === MAIN_WINDOW_LABEL && !isMobileShell())

  const { handleDeleteVault, handleMoveVault, handleOpenVault, handleRenameVault } =
    useVaultActions({
      loadVault,
      setVaults,
      vault,
      vaults,
      onOpenRestored: () => useOverlaysStore.getState().setSettingsOpen(false),
    })

  const { handleViewModeChange, handleToggleLayerLock, handleToggleLock } = useViewLock({
    currentDoc,
    currentPageLayer,
    lockedFileIds,
  })

  const handleHistoryRestored = useHistoryRestored({
    vault,
    currentDocId,
    refreshTree,
    refreshTreePaths,
  })

  const { handleOpenCanvasNote } = useLayerLoadEffects({
    currentDocId,
    currentDocPath,
    currentLayer: currentPageLayer,
    openCanvases,
    loadCanvasBuffer,
    setOpenCanvases,
    openSketches,
    loadSketchBuffer,
    setOpenSketches,
    treeItems,
    handleOpenInNewTab,
  })

  const { isInspectingPeek, inspectedDoc, inspectedTab, inspectedSelectedId, inspectedFileIcon } =
    useInspectedDocument({
      activeTab,
      currentDoc,
      currentPageLayer,
      treeItemById,
      iconOverrides,
      selectedId,
      currentFileIcon,
    })

  const {
    currentProperties,
    propertyError,
    attachments,
    attachmentImages,
    handleUpsertCustomProperty,
    handleDeleteCustomProperty,
    handleReorderCustomProperties,
    handleCreateProperty,
    handleSetPropertyIcon,
    handleSetPropertySettings,
    handleRenameProperty,
    handleChangePropertyType,
    handleSetPropertyValue,
    handleSetPropertyList,
    handleSetNotePagesFlag,
  } = usePropertyActions({
    activeTab: inspectedTab,
    currentDoc: inspectedDoc,
    treeItemById,
    t,
    vault,
    includeAttachmentImages:
      activeBySide.left === "attachments" || activeBySide.right === "attachments",
  })

  const selectedDatabase = React.useMemo(() => {
    if (!databasesEnabled || currentPageLayer !== "database") return null
    if (activeTab?.kind === "database") {
      const treeItem = treeItemById.get(activeTab.fileId)
      return (
        databases.find(
          (database) =>
            database.databaseId === activeTab.fileId ||
            database.attachedNoteId === activeTab.fileId ||
            (treeItem?.id &&
              (database.databaseId === treeItem.id || database.attachedNoteId === treeItem.id)) ||
            (treeItem?.path &&
              (database.databaseId === treeItem.path || database.attachedNoteId === treeItem.path)),
        ) ?? null
      )
    }
    if (activeTab?.kind === "document" && currentDoc) {
      return (
        databases.find(
          (database) =>
            database.attachedNoteId === currentDoc.id || database.databaseId === currentDoc.id,
        ) ?? null
      )
    }
    return null
  }, [activeTab, currentDoc, currentPageLayer, databases, databasesEnabled, treeItemById])

  const headerTabs = useHeaderTabs(tabs, treeItemById)

  // Shown as icons next to "Create a new note" in the Spotlight window.
  const quickOpenCreateActions = spotlightCreateActions({
    t,
    databasesEnabled,
    canvasEnabled,
    sketchEnabled,
    onNewFolder: () => handleNewFolderIn(null),
    onNewDatabase: () =>
      void handleNewDatabase(
        null,
        // Made without asking for a name, so it must not collide with what is at the root.
        nextAvailableNoteName(displayTreeItems, vault ?? "", t("defaults.untitled")),
      ),
    onNewCanvas: () => handleNewCanvasIn(null),
    onNewSketch: () => handleNewSketchIn(null),
  })

  const handleTreeSelect = React.useCallback(
    (id: string) => {
      const item = treeItemById.get(id)
      if (
        item &&
        moduleHost.treeDecorations.handleSelectItem(item, {
          vault,
          activatePanel: activatePanelAnywhere,
          openTab,
        })
      ) {
        return
      }
      void handleSelect(id)
    },
    [activatePanelAnywhere, handleSelect, openTab, treeItemById, vault],
  )
  const { handleOpenSplitRight, handleOpenSplitDown, paneDnd } = useWorkspaceSplits({
    displayTreeItems,
    vault,
    loadDoc,
    handleTabUsageChanged,
    splitLayout,
    handleOpenInNewTab,
    handleTreeSelect,
  })

  const { panelRenderProps } = usePanelRenderProps({
    displayTreeItems,
    fileTreeItems,
    selectedId: inspectedSelectedId,
    vault,
    handleTreeSelect,
    handleOpenVault,
    handleRenameFile,
    handleDeleteFile,
    handleDeleteFiles,
    handleNewFileIn,
    handleConvertFolderToNote,
    handleNewFolderIn,
    handleNewCanvasIn,
    handleNewSketchIn,
    handleNewDatabase,
    handleAttachCanvasToNote,
    handleAttachSketchToNote,
    handleOpenInNewTab,
    handleOpenSplitRight,
    handleOpenSplitDown,
    handleOpenInNewWindow,
    handleCloneFile,
    handleMoveItem,
    handleSetIcon,
    pendingRenameId,
    favorites,
    handleToggleFavorite,
    handleAttachLayerToFile,
    linkedLayersByDoc,
    supernotesEnabled,
    databasesEnabled,
    canvasEnabled,
    sketchEnabled,
    favoritesEnabled,
    creativeEnabled,
    openDatabaseTab,
    openTab,
    refreshAfterWorkspaceWrite,
    openSettings,
    currentProperties,
    propertyError,
    attachments,
    attachmentImages,
    selectedDatabase: isInspectingPeek ? null : selectedDatabase,
    activeTab: inspectedTab,
    currentFileIcon: inspectedFileIcon,
    currentDoc: inspectedDoc,
    handleSelect,
    handleUpsertCustomProperty,
    handleDeleteCustomProperty,
    handleReorderCustomProperties,
    handleCreateProperty,
    handleSetPropertyIcon,
    handleSetPropertySettings,
    handleRenameProperty,
    handleChangePropertyType,
    handleSetPropertyValue,
    handleSetPropertyList,
    handleHistoryRestored,
    vaults,
    loadVault,
    vaultName,
  })

  const leftButtons = buttonsForSide(shownButtons, "left")
  const rightButtons = buttonsForSide(shownButtons, "right")

  const leftDockPinned = isDockPinned("left")
  const rightDockPinned = isDockPinned("right")
  const {
    renderContributedTab,
    activeFolder,
    activeFolderMissing,
    renderCachedTabSurfaces,
    renderPaneLeaf,
  } = usePaneRenderers({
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
    databasesEnabled,
    supernotesEnabled,
    creativeEnabled,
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
    handleConvertFolderToNote: supernotesEnabled ? handleConvertFolderToNote : undefined,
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
    openTab,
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
    activeTab,
    tabs,
    handleExitFocusMode,
    handleEnterFocusMode,
    headerTabs,
    stableHandleTabChange,
    stableHandleCloseAllTabs,
    retitleTab,
    refreshAfterWorkspaceWrite,
    isFocusMode,
    graphEnabled,
    activePaneId,
    isLeftSidebarVisible,
    leftDockPinned,
    isRightSidebarVisible,
    rightDockPinned,
    rightPanelEnabled,
    navigateToFile,
    handleTabUsageChanged,
    handleCloseAllTabs,
    refreshLinkGraph,
  })

  const withSettings = (layout: React.ReactNode) => (
    <>
      {layout}
      <WorkspaceSettingsOverlay
        activeModules={activeModules}
        setModuleEnabled={setModuleEnabled}
        adoptPreset={adoptPreset}
      />
      <PresetResetOverlay
        presetName={presetOptions.find((preset) => preset.id === activePresetId)?.label ?? ""}
        resetPresetTo={resetPresetTo}
      />
    </>
  )

  if (!vault) {
    return withSettings(
      <WorkspaceLayout
        deleteConfirmationDialog={null}
        dialogs={null}
        focusContent={null}
        focusLeftOverlay={null}
        focusRightOverlay={null}
        header={null}
        isFocusMode={false}
        leftActivityBar={null}
        leftSidebar={null}
        noVault={
          <StartScreen
            loading={!startupResolved}
            vaults={vaults}
            onSelect={loadVault}
            onOpenVault={handleOpenVault}
            onRename={handleRenameVault}
            onDelete={handleDeleteVault}
            onMove={handleMoveVault}
            onRevealVault={revealVaultFolder}
          />
        }
        normalContent={null}
        notice={null}
        onFocusPointerMove={() => {}}
        rightActivityBar={null}
        rightSidebar={null}
      />,
    )
  }

  const singlePaneId = splitLayout.leaves[0]?.leaf.id ?? "pane-root"

  // ── Mobile shell layout ────────────────────────────────────────
  if (isMobileShell()) {
    return withSettings(
      <React.Suspense fallback={<LazyEditorFallback bare />}>
        <WorkspaceMobileLayout
          panels={{
            leftButtons,
            rightButtons,
            rightPanelEnabled,
            activeBySide,
            setActiveBySide,
            moveButtonToSide,
            panelRenderProps,
            openGraphTab,
          }}
          vaultName={vaultName}
          headerTabs={headerTabs}
          handleTabChange={handleTabChange}
          handleTabClose={handleTabClose}
          handleCloseOtherTabs={(tabKey) => {
            flushEditorSerializations()
            useTabsStore.getState().closeOtherTabsInPane(singlePaneId, tabKey)
            handleTabUsageChanged()
          }}
          handleCloseAllTabs={handleCloseAllTabs}
          refreshSync={refreshSync}
          openSettings={openSettings}
          registerScrollListener={registerScrollListener}
          graphEnabled={graphEnabled}
          handleSelect={handleSelect}
          treeItems={treeItems}
          treeItemById={treeItemById}
          handleBack={handleBack}
          handleForward={handleForward}
          canGoBack={canGoBack}
          canGoForward={canGoForward}
          handleOpenInNewTab={handleOpenInNewTab}
          showTagInPanel={showTagInPanel}
          refreshLinkGraph={refreshLinkGraph}
          handleExitFocusMode={handleExitFocusMode}
          handleEnterFocusMode={handleEnterFocusMode}
          setModuleEnabled={setModuleEnabled}
          activeModules={activeModules}
          adoptPreset={adoptPreset}
          creativeEnabled={creativeEnabled}
          renderContributedTab={renderContributedTab}
          activeFolder={activeFolder}
          activeFolderMissing={activeFolderMissing}
          handleRenameFile={handleRenameFile}
          handleNewFileIn={handleNewFileIn}
          handleNewFolderIn={handleNewFolderIn}
          handleConvertFolderToNote={supernotesEnabled ? handleConvertFolderToNote : undefined}
          handleSetIcon={handleSetIcon}
          renderCachedTabSurfaces={renderCachedTabSurfaces}
          displayTreeItems={displayTreeItems}
          quickOpenCreateActions={quickOpenCreateActions}
          loadVault={loadVault}
          handleOpenVault={handleOpenVault}
          handleRenameVault={handleRenameVault}
          handleDeleteVault={handleDeleteVault}
          handleMoveVault={handleMoveVault}
          currentHelpContext={currentHelpContext}
          deleteConfirmationDialog={fileDialogs}
          propertyMigrationDialog={propertyMigrationDialog}
        />
      </React.Suspense>,
    )
  }

  // ── Focus mode layout ──────────────────────────────────────────
  if (isFocusMode) {
    return withSettings(
      <WorkspaceFocusLayout
        setFocusShowLeft={setFocusShowLeft}
        setFocusShowRight={setFocusShowRight}
        graphEnabled={graphEnabled}
        handleSelect={handleSelect}
        treeItems={treeItems}
        handleBack={handleBack}
        handleOpenInNewTab={handleOpenInNewTab}
        showTagInPanel={showTagInPanel}
        refreshLinkGraph={refreshLinkGraph}
        isFocusMode={isFocusMode}
        handleExitFocusMode={handleExitFocusMode}
        handleEnterFocusMode={handleEnterFocusMode}
        handleForward={handleForward}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        setModuleEnabled={setModuleEnabled}
        creativeEnabled={creativeEnabled}
        renderContributedTab={renderContributedTab}
        activeFolder={activeFolder}
        activeFolderMissing={activeFolderMissing}
        handleRenameFile={handleRenameFile}
        handleNewFileIn={handleNewFileIn}
        handleNewFolderIn={handleNewFolderIn}
        handleConvertFolderToNote={supernotesEnabled ? handleConvertFolderToNote : undefined}
        handleSetIcon={handleSetIcon}
        renderCachedTabSurfaces={renderCachedTabSurfaces}
        focusShowLeft={focusShowLeft}
        leftButtons={leftButtons}
        activeBySide={activeBySide}
        handleActivate={handleActivate}
        rightPanelEnabled={rightPanelEnabled}
        moveButtonToSide={moveButtonToSide}
        dnd={dnd}
        activityBarPresetProps={activityBarPresetProps}
        activityDockProps={activityDockProps}
        currentHelpContext={currentHelpContext}
        panelRenderProps={panelRenderProps}
        focusShowRight={focusShowRight}
        rightButtons={rightButtons}
        displayTreeItems={displayTreeItems}
        quickOpenCreateActions={quickOpenCreateActions}
        loadVault={loadVault}
        handleOpenVault={handleOpenVault}
        handleRenameVault={handleRenameVault}
        handleDeleteVault={handleDeleteVault}
        handleMoveVault={handleMoveVault}
        deleteConfirmationDialog={fileDialogs}
        propertyMigrationDialog={propertyMigrationDialog}
      />,
    )
  }

  // ── Normal layout ──────────────────────────────────────────────
  return withSettings(
    <WorkspaceNormalLayout
      headerTabs={headerTabs}
      handleTabChange={handleTabChange}
      handleTabClose={handleTabClose}
      toggleSidebar={toggleSidebar}
      isLeftSidebarVisible={isLeftSidebarVisible}
      isRightSidebarVisible={isRightSidebarVisible}
      leftDockPinned={leftDockPinned}
      rightDockPinned={rightDockPinned}
      setDockPinned={setDockPinned}
      loadVault={loadVault}
      handleOpenVault={handleOpenVault}
      handleCloseAllTabs={handleCloseAllTabs}
      isCompactLayout={isCompactLayout}
      leftWidth={leftWidth}
      rightPanelEnabled={rightPanelEnabled}
      rightWidth={rightWidth}
      handleToggleFavorite={handleToggleFavorite}
      singlePaneId={singlePaneId}
      isMultiPane={isMultiPane}
      handleSplitRight={handleSplitRight}
      handleSplitDown={handleSplitDown}
      handleTabUsageChanged={handleTabUsageChanged}
      deleteConfirmationDialog={fileDialogs}
      propertyMigrationDialog={propertyMigrationDialog}
      leftButtons={leftButtons}
      activeBySide={activeBySide}
      handleActivate={handleActivate}
      moveButtonToSide={moveButtonToSide}
      dnd={dnd}
      activityBarPresetProps={activityBarPresetProps}
      activityDockProps={activityDockProps}
      currentHelpContext={currentHelpContext}
      resizingSide={resizingSide}
      setSidebarHover={setSidebarHover}
      panelRenderProps={panelRenderProps}
      startResize={startResize}
      mainStageRef={mainStageRef}
      splitLayout={splitLayout}
      renderPaneLeaf={renderPaneLeaf}
      paneDnd={paneDnd}
      rightButtons={rightButtons}
      displayTreeItems={displayTreeItems}
      handleOpenInNewTab={handleOpenInNewTab}
      handleSelect={handleSelect}
      handleNewFileIn={handleNewFileIn}
      quickOpenCreateActions={quickOpenCreateActions}
      handleRenameVault={handleRenameVault}
      handleDeleteVault={handleDeleteVault}
      handleMoveVault={handleMoveVault}
      savePresetAs={savePresetAs}
    />,
  )
}
