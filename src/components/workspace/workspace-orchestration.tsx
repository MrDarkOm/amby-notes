"use client"

import { isMobileShell } from "@/lib/platform"
import { isSketchPath } from "@/lib/sketch-format"
import { visibleDocumentLayer } from "./layer-documents"
import { projectBundleFolders } from "./tree/bundle-folders"

import { activateNoteTab } from "./notices/activate-note-tab"
import { remapExternalLayers } from "./orchestration/remap-external-layers"
import { remapLayerAutosave } from "./autosave/remap-layer-autosave"

import { useTagFocusStore } from "./tags/tag-focus-store"
import { findModule } from "./modules"
import { GRAPH_TAB_FILE_ID, useTabsStore, type TabTarget } from "./use-tabs-store"
import type { ActionContext } from "./panel-registry"
import { computeSplitLayout } from "./split-tree"
import {
  applyIconOverrides,
  flattenFileItems,
  nextAvailableNoteName,
  noteLayerPath,
} from "./workspace-tree-utils"
import { flushEditorSerializations } from "./tiptap/editor-serialization-lifecycle"
import {
  rebuildDatabaseProjection,
  readNote,
  restoreDeletedNote,
  revealVaultFolder,
  exportTextFile,
  importTextFile,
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
import { useDocStore } from "./use-doc-store"
import { reloadOpenNotes } from "./reload-open-notes"
import { useVaultStore } from "./use-vault-store"
import type { DocumentViewMode } from "./document-editor"
import { TemplateNoteDialog } from "./note-modules/template-note-dialog"
import { useNoteModulesStore } from "./note-modules/note-modules-store"
import { type WindowPreferences } from "./app-config"
import type { HeaderTab } from "./header-tabs"
import { spotlightCreateActions } from "./spotlight-create-actions"
import type { HelpContext } from "./help-modal"
import { useVaultSyncOffer } from "./welcome/use-vault-sync-offer"
import { useWhatsNew } from "./whats-new/whats-new-tab"
import { useCompactWindow } from "./windows/use-compact-window"
import { MAIN_WINDOW_LABEL } from "./windows/vault-window-lifecycle"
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
import { applyTreePatch, filterDeletedTabs, planMutation } from "./workspace-mutations"
import { useViewStateStore, type EditorLayer, isLayerLocked } from "./use-view-state-store"
import { useVaultData } from "./use-vault-data"
import { useFileActions } from "./use-file-actions"
import { useLayers } from "./use-layers"
import { useTabActions } from "./use-tab-actions"
import {
  recordLocalTreeMutation,
  watcherChangeAffectsDocument,
} from "./watcher-tree-reconciliation"
import { flushAutosaveGeneration } from "./autosave/autosave-lifecycle"
import { emitAutosaveConflictResolution } from "./autosave/conflict-events"
import { errorType, logger } from "@/lib/logger"
import type { TreeItem } from "./sidebar-tree"
import { useDatabaseController } from "./database/use-database-controller"
import { moduleHost, useDecoratedTree, useTabKindsVersion } from "@/lib/modules/host"
import { useDatabaseStore } from "./database/database-store"
import type { DatabaseRowActions } from "./database/use-row-menu"
import { remapRecoveryDraft } from "@/lib/recovery-drafts"
import { useActiveDocument } from "./orchestration/use-active-document"
import { useCanvasWorkspace } from "./orchestration/use-canvas-workspace"
import { useSketchWorkspace } from "./orchestration/use-sketch-workspace"
import { usePropertyActions } from "./orchestration/use-property-actions"
import { useVaultActions } from "./orchestration/use-vault-actions"
import { WorkspaceLayout } from "./workspace-layout"
import { matchesShortcut } from "./keyboard-shortcuts"
import { handlePluginShortcut } from "./plugins/plugin-commands"
import {
  clearWorkspaceUndo,
  hasWorkspaceUndo,
  undoLastWorkspaceAction,
} from "./file-actions/undo-operation"
import { StartScreen } from "./vault/start-screen"
import { useNoteWindows } from "./windows/use-note-windows"
import { usePaneRenderers } from "./orchestration/use-pane-renderers"
import { WorkspaceNormalLayout } from "./orchestration/workspace-normal-layout"
import { WorkspaceFocusLayout } from "./orchestration/workspace-focus-layout"
import { LazyEditorFallback, WorkspaceMobileLayout } from "./orchestration/lazy-surfaces"
import { usePanelRenderProps } from "./orchestration/use-panel-render-props"
import { useWorkspaceSplits } from "./orchestration/use-workspace-splits"
import { useLayerLoadEffects } from "./orchestration/use-layer-load-effects"
import { useWorkspaceDock } from "./orchestration/use-workspace-dock"

export const AMBY_MANUAL_SAVE_EVENT = "amby:manual-save"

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

  // Action is stable in zustand, so read it once without subscribing.
  const { applyMutation, patchDoc, markSaved, clearExternalConflict } = useDocStore.getState()
  const tabs = useTabsStore((s) => s.tabs)
  const activeTabKey = useTabsStore((s) => s.activeTabKey)
  const rootPane = useTabsStore((s) => s.rootPane)
  const activePaneId = useTabsStore((s) => s.activePaneId)
  const splitLayout = React.useMemo(() => computeSplitLayout(rootPane), [rootPane])
  const isMultiPane = splitLayout.leaves.length > 1
  const mainStageRef = React.useRef<HTMLElement | null>(null)
  const activeTab = tabs.find((tab) => tab.key === activeTabKey) ?? null
  // Stable setters (value-or-updater, like setState); see use-tabs-store.
  const { setTabs, setActiveTabKey } = useTabsStore.getState()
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
    applyMutation: applyViewMutation,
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
  } = usePresets(vault, experimental)
  const databasesEnabled =
    activeModules.includes("databases") || activeModules.includes("amby.databases")
  const supernotesEnabled =
    activeModules.includes("supernotes") || activeModules.includes("amby.supernotes")
  const bundleFolders = React.useMemo(() => projectBundleFolders(treeItems), [treeItems])
  const displayTreeItems = React.useMemo(
    () => (supernotesEnabled ? bundledTreeItems : applyIconOverrides(bundleFolders, iconOverrides)),
    [supernotesEnabled, bundledTreeItems, bundleFolders, iconOverrides],
  )
  const canvasEnabled = activeModules.includes("canvas") || activeModules.includes("amby.canvas")
  const sketchEnabled =
    activeModules.includes("excalidraw") || activeModules.includes("amby.excalidraw")
  const templatesEnabled =
    activeModules.includes("templates") || activeModules.includes("amby.templates")
  const dailyEnabled = activeModules.includes("daily") || activeModules.includes("amby.daily")
  React.useEffect(() => {
    useNoteModulesStore.getState().setTemplatesEnabled(templatesEnabled)
  }, [templatesEnabled])
  const favoritesModuleOn =
    activeModules.includes("favorites") || activeModules.includes("amby.favorites")
  const favoritesInTreePref = useSettingsStore((s) => s.prefs.favoritesInTree)
  const favoritesPanelPref = useSettingsStore((s) => s.prefs.favoritesPanel)
  const favoritesEnabled = favoritesModuleOn && favoritesInTreePref
  const graphEnabled = activeModules.includes("graph") || activeModules.includes("amby.graph")
  const creativeEnabled =
    activeModules.includes("creative") || activeModules.includes("amby.creative")
  const databases = useDatabaseStore((state) => state.databases)
  const { refreshCatalog: refreshDatabaseCatalog } = useDatabaseController({
    enabled: databasesEnabled,
    vaultGeneration: backendGeneration,
  })
  // Tree decoration providers (contributed by active plugins) may project/decorate the file panel's tree.
  const fileTreeItems = useDecoratedTree(displayTreeItems, vault)
  const tabKindsVersion = useTabKindsVersion()
  const presetOptions = React.useMemo(
    () =>
      presets.map((p) => {
        const names = p.activeModules
          .map((id) => findModule(id))
          .filter((module): module is NonNullable<typeof module> => Boolean(module))
          .map((module) => t(module.labelKey))
        return {
          id: p.id,
          label: p.label ?? t(p.labelKey ?? "presets.standard"),
          // What a preset holds is told in a tooltip only.
          hint:
            names.length > 0
              ? t("activityBar.presetModules", { modules: names.join(", ") })
              : t("activityBar.presetNoModules"),
        }
      }),
    [presets, t],
  )

  async function handleExportPreset() {
    const json = exportPreset(activePresetId)
    if (!json) return
    try {
      await exportTextFile(json, `${activePresetId}.amby-preset.json`)
    } catch {
      /* dialog cancelled / write failed */
    }
  }

  async function handleImportPreset() {
    try {
      const text = await importTextFile()
      if (text) importPreset(text, { vault })
    } catch {
      /* dialog cancelled / unreadable file */
    }
  }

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

  async function loadCanvas(path: string) {
    if (openCanvases[path] === undefined) {
      const content = await loadCanvasBuffer(path)
      setOpenCanvases((p) => (p[path] !== undefined ? p : { ...p, [path]: content }))
    }
  }

  async function loadSketch(path: string) {
    if (openSketches[path] === undefined) {
      const content = await loadSketchBuffer(path)
      setOpenSketches((p) => (p[path] !== undefined ? p : { ...p, [path]: content }))
    }
  }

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

  /**
   * Apply a mutation to the stores and the tree. `true` when the tree was brought up to date by
   * the patch the backend built from the disk; `false` when it only got the optimistic
   * approximation, and the caller should ask the backend to refresh the touched paths.
   */
  function applyMutationResult(result: FsMutationResult): boolean {
    recordLocalTreeMutation(result)
    const { deletedIds, remapFn, hasChanges } = planMutation(result)
    const patched = result.treePatch
      ? patchTree(result.treePatch, [
          ...result.pathChanges.map((change) => change.oldPath).filter(Boolean),
          ...result.deletedPaths,
        ])
      : false
    if (!patched) setTreeItems((prev) => applyTreePatch(prev, result))
    if (!hasChanges) return patched
    if (vault) moduleHost.workspaceEvents.emitPathsMoved(vault, result.pathChanges)

    const deleted = new Set(deletedIds)
    // Fan out to each store with the same deletedIds.
    applyMutation(deletedIds, remapFn) // doc store: remaps content paths + drops deleted
    applyViewMutation(deletedIds, remapFn)

    const openDocs = useDocStore.getState().openDocs
    for (const [id, doc] of Object.entries(openDocs)) {
      if (!deleted.has(id)) {
        const nextPath = remapFn(doc.path)
        if (nextPath !== doc.path) {
          void remapRecoveryDraft(id, id, "markdown", nextPath, recoveryScope)
          void remapRecoveryDraft(doc.path, nextPath, "markdown", nextPath, recoveryScope)
        }
      }
    }

    // Deleted by Amby: no later save of the closing editor may reach the missing file.
    discardDeletedCanvases(result.deletedPaths)
    setOpenCanvases((previous) => {
      const next: Record<string, string> = {}
      for (const [path, json] of Object.entries(previous)) {
        const nextPath = remapFn(path)
        if (nextPath !== path) {
          remapLayerAutosave(
            canvasAutosave,
            canvasRevisions,
            canvasAutosaveKey(path),
            canvasAutosaveKey(nextPath),
          )
          void remapRecoveryDraft(path, nextPath, "canvas", nextPath, recoveryScope)
        }
        next[nextPath] = json
      }
      return next
    })

    discardDeletedSketches(result.deletedPaths)
    setOpenSketches((previous) => {
      const next: Record<string, string> = {}
      for (const [path, json] of Object.entries(previous)) {
        const nextPath = remapFn(path)
        if (nextPath !== path) {
          remapLayerAutosave(
            sketchAutosave,
            sketchRevisions,
            sketchAutosaveKey(path),
            sketchAutosaveKey(nextPath),
          )
          void remapRecoveryDraft(path, nextPath, "sketch", nextPath, recoveryScope)
        }
        next[nextPath] = json
      }
      return next
    })

    setTabs((prev) => {
      const next = filterDeletedTabs(prev, deletedIds, openDocs, remapFn)
      if (next.length !== prev.length && activeTabKey) {
        const stillExists = next.find((tab) => tab.key === activeTabKey)
        if (!stillExists) setActiveTabKey(next[next.length - 1]?.key ?? "")
      }
      return next
    })
    return patched
  }

  const handleRestoreDeleted = React.useCallback(
    async (fileId: string) => {
      if (!vault) return
      const document = useDocStore.getState().openDocs[fileId]
      if (!document?.externallyDeleted) return
      if (fileId.endsWith(".canvas") || isSketchPath(fileId) || isSketchPath(document.path)) return
      // К15: the tab of a database holds the text of its note; "Вернуть" writes that note back.
      const isDatabase = fileId.startsWith("database:")
      if (isDatabase && !document.noteId) return
      const noteId = isDatabase ? (document.noteId ?? fileId) : fileId
      const notePath = isDatabase ? noteLayerPath(document.path) : document.path
      try {
        const conflict = useDocStore.getState().externalConflicts[fileId]
        const outcome = await restoreDeletedNote(
          vault,
          noteId,
          notePath,
          document.content,
          conflict?.sourceTemplate ?? document.source,
          backendGeneration,
          windowLabel,
        )
        patchDoc(fileId, {
          revision: outcome.revision,
          source: conflict?.sourceTemplate ?? document.source,
          externallyDeleted: false,
        })
        // Text typed while the file was being written is still unsaved: autosave takes it up.
        const hasNewerEdits = useDocStore.getState().openDocs[fileId]?.content !== document.content
        if (!hasNewerEdits) markSaved(fileId)
        clearExternalConflict(fileId)
        emitAutosaveConflictResolution(fileId, hasNewerEdits ? "resume" : "discard")
        await refreshTreePaths([notePath], vault)
      } catch (error) {
        logger.warn("document.restore_deleted_failed", { errorType: errorType(error) })
        throw error
      }
    },
    [
      backendGeneration,
      clearExternalConflict,
      markSaved,
      patchDoc,
      refreshTreePaths,
      vault,
      windowLabel,
    ],
  )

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
      onDelete: (noteId) => handleDeleteFile(noteId),
      onDeleteMany: (noteIds) => handleDeleteFiles(noteIds),
      // An attached database is the folder of its note; a standalone one is its own folder item.
      onMoveToDatabase: async (noteId, target) => {
        await handleMoveItem([noteId], target.attachedNoteId ?? target.databaseId)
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

  const handleManualSave = React.useCallback(async () => {
    try {
      window.dispatchEvent(new CustomEvent(AMBY_MANUAL_SAVE_EVENT))
      await flushAutosaveGeneration(useVaultStore.getState().generation)
    } catch (error) {
      logger.error("manual_save.failed", { errorType: errorType(error) })
    }
  }, [])

  React.useEffect(() => {
    clearWorkspaceUndo()
  }, [vault])

  // Workspace-wide shortcuts deliberately leave plain typing alone. Native editing
  // shortcuts still belong to the focused editor; these only invoke app navigation
  // and (outside editable surfaces) workspace-level undo.
  React.useEffect(() => {
    const isEditableSurface = (node: EventTarget | null): boolean => {
      if (!(node instanceof HTMLElement)) return false
      if (node.isContentEditable) return true
      return Boolean(
        node.closest(
          "input, textarea, select, [contenteditable='true'], [contenteditable=''], .ProseMirror, .cm-editor, .excalidraw, .react-flow, [data-database-workspace]",
        ),
      )
    }

    const onKey = (event: KeyboardEvent) => {
      if (matchesShortcut(event, shortcuts.save)) {
        event.preventDefault()
        void handleManualSave()
        return
      }
      if (event.defaultPrevented) return

      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.code === "KeyZ" &&
        !isEditableSurface(event.target) &&
        !isEditableSurface(document.activeElement) &&
        !document.querySelector('[role="dialog"], [role="alertdialog"]') &&
        hasWorkspaceUndo()
      ) {
        event.preventDefault()
        void undoLastWorkspaceAction()
        return
      }

      if (matchesShortcut(event, shortcuts.quickOpen)) {
        event.preventDefault()
        useOverlaysStore.getState().setQuickOpenMode("current")
      } else if (matchesShortcut(event, shortcuts.search)) {
        event.preventDefault()
        useOverlaysStore.getState().setSearchOpen(true)
      } else if (matchesShortcut(event, shortcuts.newNote)) {
        event.preventDefault()
        handleNewFileIn(null)
      } else if (matchesShortcut(event, shortcuts.toggleLeftSidebar)) {
        event.preventDefault()
        toggleSidebar("left")
      } else if (matchesShortcut(event, shortcuts.toggleRightSidebar)) {
        event.preventDefault()
        toggleSidebar("right")
      } else if (matchesShortcut(event, shortcuts.settings)) {
        event.preventDefault()
        openSettings()
      } else if (matchesShortcut(event, shortcuts.back)) {
        event.preventDefault()
        handleBack()
      } else if (matchesShortcut(event, shortcuts.forward)) {
        event.preventDefault()
        handleForward()
      } else if (matchesShortcut(event, shortcuts.reopenClosedTab)) {
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
        if (useVaultStore.getState().switching) return
        event.preventDefault()
        handleReopenClosedTab()
      } else if (matchesShortcut(event, "Mod+P")) {
        // Printing is removed from Amby; prevent the host WebView from opening a browser print dialog even if quickOpen is rebound.
        event.preventDefault()
      } else {
        handlePluginShortcut(event)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [
    handleBack,
    handleForward,
    handleManualSave,
    handleNewFileIn,
    handleReopenClosedTab,
    openSettings,
    shortcuts,
    toggleSidebar,
  ])

  const openSyncSettings = React.useCallback(
    () => openSettings({ section: "sync" }),
    [openSettings],
  )
  useVaultSyncOffer(windowLabel === MAIN_WINDOW_LABEL ? vault : null, openSyncSettings)
  useWhatsNew(windowLabel === MAIN_WINDOW_LABEL && !isMobileShell())

  const { handleDeleteVault, handleMoveVault, handleOpenVault, handleRenameVault } =
    useVaultActions({
      loadVault,
      setVaults,
      vault,
      vaults,
      onOpenRestored: () => useOverlaysStore.getState().setSettingsOpen(false),
    })

  const handleViewModeChange = (mode: DocumentViewMode) => {
    if (!currentDoc) return
    const activeLayer = currentPageLayer
    const key = `${currentDoc.id}:${activeLayer}`
    setViewMode(key, mode)
    if (activeLayer === "editor") setViewMode(currentDoc.id, mode)
    if (mode === "read") {
      if (!lockedFileIds.has(key)) toggleLock(key)
      if (activeLayer === "editor" && !lockedFileIds.has(currentDoc.id)) toggleLock(currentDoc.id)
    } else {
      if (lockedFileIds.has(key)) toggleLock(key)
      if (activeLayer === "editor" && lockedFileIds.has(currentDoc.id)) toggleLock(currentDoc.id)
    }
  }

  const handleToggleLayerLock = React.useCallback((docId: string, layer: EditorLayer) => {
    const key = `${docId}:${layer}`
    const isCurrentlyLocked = isLayerLocked(
      useViewStateStore.getState().lockedFileIds,
      useViewStateStore.getState().viewModes,
      docId,
      layer,
    )
    const { toggleLock, setViewMode } = useViewStateStore.getState()
    const currentLocked = useViewStateStore.getState().lockedFileIds
    if (isCurrentlyLocked) {
      if (currentLocked.has(key)) toggleLock(key)
      if (currentLocked.has(docId)) toggleLock(docId)
      setViewMode(key, "live")
      if (layer === "editor") setViewMode(docId, "live")
    } else {
      if (!currentLocked.has(key)) toggleLock(key)
      if (layer === "editor" && !currentLocked.has(docId)) toggleLock(docId)
      setViewMode(key, "read")
      if (layer === "editor") setViewMode(docId, "read")
    }
  }, [])

  const handleToggleLock = React.useCallback(() => {
    if (!currentDoc) return
    const activeLayer = currentPageLayer
    handleToggleLayerLock(currentDoc.id, activeLayer)
  }, [currentDoc, currentPageLayer, handleToggleLayerLock])

  const handleHistoryRestored = React.useCallback(
    async (path?: string) => {
      if (!vault) return
      // A restore of one note changes that note; with no path (a restore of the whole vault state)
      // anything may have changed.
      await (path ? refreshTreePaths([path], vault) : refreshTree(vault))
      if (useVaultStore.getState().vault !== vault) return
      const openDocs = useDocStore.getState().openDocs
      const targetId = path
        ? Object.values(openDocs).find((doc) => doc.path === path)?.id
        : currentDocId
      if (!targetId) return
      const beforeRead = openDocs[targetId]
      const note = await readNote(vault, targetId)
      // Never replace edits that arrived while the restored note was being reloaded.
      const state = useDocStore.getState()
      if (
        useVaultStore.getState().vault !== vault ||
        state.openDocs[targetId] !== beforeRead ||
        state.unsavedFileIds.has(targetId) ||
        state.externalConflicts[targetId]
      )
        return
      patchDoc(targetId, {
        content: note.content,
        revision: note.revision,
        source: note.source,
      })
      markSaved(targetId)
    },
    [vault, currentDocId, patchDoc, markSaved, refreshTree, refreshTreePaths],
  )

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

  const activePeekNoteId = useDatabaseStore((state) => state.activePeekNoteId)
  const peekDocLoaded = useDocStore((state) =>
    activePeekNoteId ? Boolean(state.openDocs[activePeekNoteId]) : false,
  )
  const isInspectingPeek = Boolean(
    activePeekNoteId && peekDocLoaded && currentPageLayer === "database",
  )
  const inspectedDoc = React.useMemo(() => {
    if (isInspectingPeek && activePeekNoteId) {
      return useDocStore.getState().openDocs[activePeekNoteId] ?? currentDoc
    }
    return currentDoc
  }, [activePeekNoteId, currentDoc, isInspectingPeek])
  const inspectedTab = React.useMemo(() => {
    if (isInspectingPeek && inspectedDoc) {
      return {
        key: `peek:${inspectedDoc.id}`,
        kind: "document" as const,
        fileId: inspectedDoc.id,
        title: inspectedDoc.title,
        history: [inspectedDoc.id],
        historyIndex: 0,
      }
    }
    return activeTab
  }, [activeTab, inspectedDoc, isInspectingPeek])
  const inspectedSelectedId =
    isInspectingPeek && inspectedDoc
      ? (treeItemById.get(inspectedDoc.id)?.id ?? inspectedDoc.id)
      : selectedId
  const inspectedFileIcon =
    isInspectingPeek && inspectedDoc
      ? (treeItemById.get(inspectedDoc.id)?.icon ?? iconOverrides[inspectedDoc.id])
      : currentFileIcon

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

  const headerTabs: HeaderTab[] = React.useMemo(
    () =>
      tabs.map((tab) => {
        const item = treeItemById.get(tab.fileId)
        const tabKindIcon = moduleHost.tabKinds.getTabIcon(tab)
        return {
          key: tab.key,
          fileId: tab.fileId,
          title: tab.title,
          icon:
            tab.kind === "folder"
              ? (item?.icon ?? "folder") // a known icon: drawn like note tabs, not as the 📁 emoji
              : tabKindIcon
                ? tabKindIcon.icon
                : item?.icon,
          Icon: tabKindIcon?.Icon,
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tabKindsVersion tracks contributed tab icon changes
    [tabKindsVersion, tabs, treeItemById],
  )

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
