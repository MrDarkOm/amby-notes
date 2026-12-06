"use client"

import * as React from "react"
import { fileManagerPlace } from "../show-in-file-manager"
import {
  ArrowDownUp,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  Database,
  FileText,
  Files,
  FolderOpen,
  Feather,
  FolderTree,
  FolderPlus,
  History,
  LayoutGrid,
  ListFilter,
  ListOrdered,
  LocateFixed,
  PenLine,
  Settings2,
  SquarePen,
  Star,
} from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { errorType, logger } from "@/lib/logger"
import { NoticeLine } from "../notices/notice-line"
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { databaseKindsSupported, type DatabaseKind, type TreeItem } from "@/lib/storage"
import { useTreeFileDrop } from "../tree/use-tree-file-drop"
import { useCreativeNavStore } from "../creative/creative-nav-store"
import { SidebarTree } from "../sidebar-tree"
import {
  TREE_ORDER_STORAGE_PREFIX,
  TREE_SORT_STORAGE_KEY,
  writeManualTreeOrder,
  writeTreeSortSelection,
} from "./tree-view-storage"
import {
  applyManualTreeOrder,
  collectManualTreeOrder,
  reorderTreeItems,
  sortTreeItems,
  type ManualTreeOrder,
  type TreeReorderPosition,
  type TreeSortDirection,
  type TreeSortKey,
} from "../tree-sort"
import {
  TREE_TYPE_KINDS,
  filterTreeByType,
  isTreeTypeKind,
  type TreeTypeKind,
} from "../tree-type-filter"
import { useSettingsStore } from "../use-settings-store"
import { useViewStateStore } from "../use-view-state-store"
import { NewItemModal } from "../new-item-modal"
import { DatabaseKindList } from "../database-kind-list"
import { nameAfterKindChange } from "../database-kinds"
import { useNoteModulesStore } from "../note-modules/note-modules-store"
import type { PanelRenderProps } from "../panel-registry"
import { collectFavoriteItems, collectFavoriteRoots } from "./favorites-items"
import { FavoritesSection } from "./favorites-section"
import { pushWorkspaceUndoAction } from "../file-actions/undo-operation"
import { PanelHeader, PanelSearch } from "./panel-header"
import { PanelSectionHeading, panelSectionHeadingClassName } from "./panel-section"
import { useCreativeSurfacesStore } from "@/lib/modules/host/creative-surfaces"
import { DEV_CREATIVE_SURFACES } from "@/lib/modules/host/dev-creative-source"

function ResolvedCreativePanel(props: PanelRenderProps) {
  const CreativePanel =
    useCreativeSurfacesStore((state) => state.CreativePanel) ??
    DEV_CREATIVE_SURFACES?.CreativePanel ??
    null
  return CreativePanel ? <CreativePanel {...props} /> : null
}
import {
  PanelSectionFrameContext,
  useStackDrag,
  type PanelSectionFrame,
} from "./panel-section-frame"
import { PanelSettingsView } from "./panel-settings-view"
import { StackRows } from "./panel-stack-rows"
import { useWorkshopPlacementStore } from "../creative/creative-placement-store"
import { TreeMessage } from "../tree/tree-message"
import { TreeScrollbar } from "../tree/tree-scrollbar"
import { ROOT_DROP_TARGET } from "../tree/tree-types"
import { treeRowInsetStyle } from "../tree/tree-metrics"
import { usePanelSectionsStore, type PanelSectionId } from "./panel-sections-store"

const TREE_SORT_OPTIONS: Array<{
  key: TreeSortKey
  direction: TreeSortDirection
  labelKey: string
  icon: React.ElementType
}> = [
  { key: "name", direction: "asc", labelKey: "filesPanel.sortNameAsc", icon: FileText },
  { key: "name", direction: "desc", labelKey: "filesPanel.sortNameDesc", icon: FileText },
  { key: "modified", direction: "desc", labelKey: "filesPanel.sortModifiedDesc", icon: History },
  { key: "modified", direction: "asc", labelKey: "filesPanel.sortModifiedAsc", icon: History },
  { key: "created", direction: "desc", labelKey: "filesPanel.sortCreatedDesc", icon: Clock },
  { key: "created", direction: "asc", labelKey: "filesPanel.sortCreatedAsc", icon: Clock },
  { key: "manual", direction: "asc", labelKey: "filesPanel.sortManual", icon: ListOrdered },
]

const TREE_TYPE_FILTER_STORAGE_KEY = "amby:tree-type-filter"
const FILES_SECTION_OPEN_STORAGE_KEY = "amby:files-section-open"

function readFilesSectionOpen(): boolean {
  try {
    return localStorage.getItem(FILES_SECTION_OPEN_STORAGE_KEY) !== "false"
  } catch {
    return true
  }
}

function writeFilesSectionOpen(open: boolean) {
  try {
    localStorage.setItem(FILES_SECTION_OPEN_STORAGE_KEY, String(open))
  } catch {
    // Remembering the fold is a convenience only.
  }
}

function readTreeTypeFilter(): TreeTypeKind[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(TREE_TYPE_FILTER_STORAGE_KEY) ?? "[]")
    return Array.isArray(saved) ? saved.filter(isTreeTypeKind) : []
  } catch {
    return []
  }
}

const TYPE_FILTER_LABELS: Record<TreeTypeKind, { key: string; icon: typeof FileText }> = {
  file: { key: "filesPanel.filterNotes", icon: FileText },
  database: { key: "filesPanel.filterDatabases", icon: Database },
  canvas: { key: "filesPanel.filterCanvases", icon: LayoutGrid },
  sketch: { key: "filesPanel.filterSketches", icon: PenLine },
}

function readTreeSortSelection(): { key: TreeSortKey; direction: TreeSortDirection } {
  if (typeof window === "undefined") return { key: "name", direction: "asc" }
  try {
    const saved = JSON.parse(localStorage.getItem(TREE_SORT_STORAGE_KEY) ?? "{}") as {
      key?: string
      direction?: string
    }
    return {
      key:
        saved.key === "manual" ||
        saved.key === "created" ||
        saved.key === "modified" ||
        saved.key === "name"
          ? saved.key
          : "name",
      direction: saved.direction === "desc" ? "desc" : "asc",
    }
  } catch {
    return { key: "name", direction: "asc" }
  }
}

function readManualTreeOrder(vault: string | null): ManualTreeOrder {
  if (!vault || typeof window === "undefined") return {}
  try {
    const saved = JSON.parse(
      localStorage.getItem(`${TREE_ORDER_STORAGE_PREFIX}${vault}`) ?? "{}",
    ) as Record<string, unknown>
    return Object.fromEntries(
      Object.entries(saved).filter(
        ([, value]) => Array.isArray(value) && value.every((id) => typeof id === "string"),
      ),
    ) as ManualTreeOrder
  } catch {
    return {}
  }
}

function filterTreeItems(items: TreeItem[], query: string): TreeItem[] {
  const normalized = query.trim().toLocaleLowerCase()
  if (!normalized) return items
  return items.flatMap((item) => {
    const children = item.children ? filterTreeItems(item.children, normalized) : []
    const matches = item.name.toLocaleLowerCase().includes(normalized)
    if (!matches && children.length === 0) return []
    return [{ ...item, children: item.children ? children : item.children }]
  })
}

export function FilesPanel(props: PanelRenderProps) {
  const { t } = useTranslation()
  const {
    treeItems: vaultTreeItems,
    fileTreeItems,
    selectedId,
    vault,
    onSelect,
    onOpenVault,
    onRename,
    onDelete,
    onDeleteMany,
    onNewFile,
    onNewFolder,
    onNewCanvas,
    onNewSketch,
    onNewDatabase,
    onAttachCanvas,
    onAttachSketch,
    onOpenInNewTab,
    onOpenSplitRight,
    onOpenSplitDown,
    onOpenInNewWindow,
    onCloneFile,
    onConvertFolderToNote,
    onOpenInExplorer,
    onMoveItem,
    onSetIcon,
    triggerRenameId,
    favorites,
    onToggleFavorite,
    onAttachLayer,
    supernotesEnabled,
    canCreateDatabaseLayer,
    databaseRuntimeEnabled,
    linkedLayersByDoc,
    workspaceSwitcher,
    canvasEnabled = true,
    sketchEnabled = true,
    favoritesEnabled = false,
    creativeEnabled = false,
  } = props
  // A module may present the tree differently here; the other panels keep the vault's own.
  const treeItems = fileTreeItems ?? vaultTreeItems
  const reveal = useCreativeNavStore((state) =>
    state.revealedWorkshop?.vault === vault ? state.revealedWorkshop : null,
  )
  const canCreateDatabase = Boolean(databaseRuntimeEnabled ?? canCreateDatabaseLayer)
  const [newItemModalOpen, setNewItemModalOpen] = React.useState(false)
  const templatesEnabled = useNoteModulesStore((state) => state.templatesEnabled)
  const showTemplateDialog = useNoteModulesStore((state) => state.show)
  const openDaily = useNoteModulesStore((state) => state.openDaily)
  const [databaseDialogOpen, setDatabaseDialogOpen] = React.useState(false)
  const [databaseParentId, setDatabaseParentId] = React.useState<string | null>(null)
  const [databaseName, setDatabaseName] = React.useState("")
  const [databaseKind, setDatabaseKind] = React.useState<DatabaseKind>("empty")
  // The choice is offered only where the storage can make a ready database.
  const kindsOffered = databaseKindsSupported()
  const [databaseNameError, setDatabaseNameError] = React.useState(false)
  const [databaseCreateFailed, setDatabaseCreateFailed] = React.useState(false)
  // Only whether every folder is open: folding one must not re-render the panel.
  const allOpen = useViewStateStore((s) => s.closedTreeIds.size === 0)
  const setTreeExpanded = useViewStateStore((s) => s.setTreeExpanded)
  const autoReveal = useSettingsStore((s) => s.prefs.autoRevealFile)
  const setPrefs = useSettingsStore((s) => s.setPrefs)
  const [sortSelection, setSortSelection] = React.useState(readTreeSortSelection)
  const [manualOrder, setManualOrder] = React.useState<ManualTreeOrder>(() =>
    readManualTreeOrder(vault),
  )
  const { key: sortKey, direction: sortDirection } = sortSelection
  // The workshop is a button of this panel, or has a panel of its own in the dock.
  const workshopButton = useWorkshopPlacementStore((state) => state.placement === "button")
  const workshopShown = creativeEnabled && workshopButton
  const [search, setSearchState] = React.useState("")
  const query = reveal ? "" : search
  // One search for the whole panel: it filters the files and looks through the workshop, where the
  // workshop is a view of this panel (in the dock it is another panel's, and keeps its own).
  const setSearch = React.useCallback(
    (value: string) => {
      setSearchState(value)
      if (workshopShown) useCreativeNavStore.getState().setSearch(value)
    },
    [workshopShown],
  )
  const workshopSearch = useCreativeNavStore((state) => state.search)
  React.useEffect(() => {
    // The workshop clears the search when it starts making something: the files follow.
    if (workshopSearch === "") setSearchState("")
  }, [workshopSearch])
  const [filesOpen, setFilesOpen] = React.useState(readFilesSectionOpen)
  const toggleFilesOpen = () => {
    setFilesOpen((open) => {
      writeFilesSectionOpen(!open)
      return !open
    })
  }
  const searching = query.trim() !== ""
  const filesShown = filesOpen || searching
  // The sections of the tree view scroll as one column: this is its scroller. It is also kept as
  // state, so the tree (virtualized) learns of it once it is mounted.
  const sectionsAreaRef = React.useRef<HTMLDivElement | null>(null)
  const [sectionsScroller, setSectionsScroller] = React.useState<HTMLDivElement | null>(null)
  const setSectionsArea = React.useCallback((element: HTMLDivElement | null) => {
    sectionsAreaRef.current = element
    setSectionsScroller(element)
  }, [])
  useTreeFileDrop({ containerRef: sectionsAreaRef, vault, treeItems: vaultTreeItems })
  React.useEffect(() => {
    writeTreeSortSelection(sortKey, sortDirection)
  }, [sortKey, sortDirection])
  React.useEffect(() => {
    setManualOrder(readManualTreeOrder(vault))
  }, [vault])
  React.useEffect(() => {
    if (!vault || sortKey !== "manual") return
    writeManualTreeOrder(vault, manualOrder)
  }, [manualOrder, sortKey, vault])
  const [typeFilter, setTypeFilter] = React.useState<TreeTypeKind[]>(readTreeTypeFilter)
  React.useEffect(() => {
    try {
      localStorage.setItem(TREE_TYPE_FILTER_STORAGE_KEY, JSON.stringify(typeFilter))
    } catch {
      // The filter is a convenience; the tree works without remembering it.
    }
  }, [typeFilter])
  // Only the kinds of file whose module is on can be chosen, and only those narrow the tree.
  const availableKinds = React.useMemo(
    () =>
      TREE_TYPE_KINDS.filter(
        (kind) =>
          kind === "file" ||
          (kind === "database" && canCreateDatabase) ||
          (kind === "canvas" && canvasEnabled) ||
          (kind === "sketch" && sketchEnabled),
      ),
    [canCreateDatabase, canvasEnabled, sketchEnabled],
  )
  const activeKinds = React.useMemo(
    () => new Set(typeFilter.filter((kind) => availableKinds.includes(kind))),
    [typeFilter, availableKinds],
  )
  const typeFilteredItems = React.useMemo(
    () => filterTreeByType(treeItems, activeKinds),
    [activeKinds, treeItems],
  )
  const sortedTreeItems = React.useMemo(
    () =>
      sortKey === "manual"
        ? applyManualTreeOrder(typeFilteredItems, manualOrder)
        : sortTreeItems(typeFilteredItems, sortKey, sortDirection),
    [manualOrder, sortDirection, sortKey, typeFilteredItems],
  )
  const visibleTreeItems = React.useMemo(
    () => filterTreeItems(sortedTreeItems, query),
    [query, sortedTreeItems],
  )
  // Favorites come from the vault's whole tree, so a type filter never hides a bookmark.
  const favoriteItems = React.useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase()
    const all = collectFavoriteItems(vaultTreeItems, favorites)
    return normalized
      ? all.filter((item) => item.name.toLocaleLowerCase().includes(normalized))
      : all
  }, [favorites, query, vaultTreeItems])
  // Which sections the list shows, in the order the author arranged them (`panel-sections-store`).
  const sectionOrder = usePanelSectionsStore((state) => state.order)
  const hiddenSections = usePanelSectionsStore((state) => state.hidden)
  const createButtonShown = usePanelSectionsStore((state) => state.createButton)
  const settingsOpen = usePanelSectionsStore((state) => state.settingsOpen)
  const storedView = usePanelSectionsStore((state) => state.view)
  const toggleView = usePanelSectionsStore((state) => state.toggleView)
  const showTree = usePanelSectionsStore((state) => state.showTree)
  // "Show in tree" of a creative folder needs the tree itself, not the bookmarks or the workshop.
  React.useEffect(() => {
    if (reveal) showTree()
  }, [reveal, showTree])
  // A view that is not available (its module is off, the workshop is in the dock) falls back to the tree.
  const panelView =
    (storedView === "favorites" && !favoritesEnabled) ||
    (storedView === "workshop" && !workshopShown)
      ? "tree"
      : storedView
  const setSettingsOpen = usePanelSectionsStore((state) => state.setSettingsOpen)
  const availableSections = React.useMemo(
    () => sectionOrder.filter((id) => id === "files" || (id === "favorites" && favoritesEnabled)),
    [favoritesEnabled, sectionOrder],
  )
  const hasFavorites = favoriteItems.length > 0
  const shownSections = React.useMemo(() => {
    const shown = availableSections.filter(
      (id) => !hiddenSections.includes(id) && (id !== "favorites" || hasFavorites),
    )
    // The panel is never left empty: with nothing else to show, it shows the files.
    return shown.length > 0 ? shown : (["files"] as PanelSectionId[])
  }, [availableSections, hasFavorites, hiddenSections])
  const favoriteRoots = React.useMemo(
    () =>
      panelView === "favorites"
        ? filterTreeItems(collectFavoriteRoots(vaultTreeItems, favorites), query)
        : [],
    [favorites, panelView, query, vaultTreeItems],
  )
  const sectionTitles: Record<PanelSectionId, string> = {
    favorites: t("panels.favorites"),
    files: t("filesPanel.sectionFiles"),
  }
  const headerTitle = settingsOpen
    ? t("filesPanel.settings")
    : panelView === "favorites"
      ? sectionTitles.favorites
      : panelView === "workshop"
        ? t("filesPanel.sectionWorkshop")
        : t("panels.files")
  // A section is dragged by its heading. While it moves, the sections are covered by their
  // headings alone, gathered round the one dragged: it stays under the pointer and the others make
  // room. The sections beneath keep their folds, so each opens again as it was on release.
  const setVisibleOrder = usePanelSectionsStore((state) => state.setVisibleOrder)
  const { drag: sectionDrag, begin: beginSectionDrag } = useStackDrag(setVisibleOrder)
  const openPanelSettings = React.useCallback(() => setSettingsOpen(true), [setSettingsOpen])
  const frameFor = (id: PanelSectionId): PanelSectionFrame => ({
    id,
    onOpenSettings: openPanelSettings,
    onDragStart:
      shownSections.length > 1
        ? (event) => {
            const area = sectionsAreaRef.current
            const row = event.currentTarget.closest<HTMLElement>("[data-panel-section]")
            if (!area || !row) return
            const areaTop = area.getBoundingClientRect().top
            const from: Partial<Record<PanelSectionId, number>> = {}
            for (const section of shownSections) {
              const heading = area.querySelector(`[data-panel-section="${section}"]`)
              // Relative to the visible part of the column; a section scrolled out of sight
              // gathers in from the nearest edge.
              if (heading) {
                from[section] = Math.min(
                  Math.max(heading.getBoundingClientRect().top - areaTop, 0),
                  area.clientHeight,
                )
              }
            }
            beginSectionDrag({
              id,
              items: shownSections,
              event,
              container: area,
              row,
              from,
              stackTopFor: (rowTop, index, rowHeight) => rowTop - index * rowHeight,
            })
          }
        : undefined,
  })

  function handleNewButtonClick() {
    if (!vault) {
      onOpenVault()
      return
    }
    setNewItemModalOpen(true)
  }

  // Stable, so the memoized tree is not re-rendered when a section of the panel folds.
  const handleNewDatabaseClick = React.useCallback(
    (parentId: string | null = null) => {
      if (!vault) {
        onOpenVault()
        return
      }
      setDatabaseParentId(parentId)
      setDatabaseName(t("defaults.untitled"))
      setDatabaseKind("empty")
      setDatabaseNameError(false)
      setDatabaseCreateFailed(false)
      setDatabaseDialogOpen(true)
    },
    [onOpenVault, t, vault],
  )

  async function handleCreateDatabase(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = databaseName.trim()
    if (!name) {
      setDatabaseNameError(true)
      return
    }
    setDatabaseCreateFailed(false)
    try {
      await onNewDatabase?.(databaseParentId, name, databaseKind)
    } catch (error) {
      // The dialog stays open with an inline error next to the action (notice rules).
      logger.warn("database.create_failed", { errorType: errorType(error) })
      setDatabaseCreateFailed(true)
      return
    }
    setDatabaseDialogOpen(false)
  }

  function handleDatabaseKindChange(kind: DatabaseKind) {
    setDatabaseName(nameAfterKindChange(databaseName, databaseKind, kind, t))
    setDatabaseKind(kind)
    setDatabaseCreateFailed(false)
  }

  function handleToggleFolders() {
    setTreeExpanded(treeItems, !allOpen)
  }

  function handleToggleAutoReveal() {
    void setPrefs({ autoRevealFile: !autoReveal })
  }

  const handleReorderItems = React.useCallback(
    (sourceIds: string[], targetId: string | null, position: TreeReorderPosition) => {
      if (sortKey !== "manual") return
      const reorderedTree = reorderTreeItems(sortedTreeItems, sourceIds, targetId, position)
      if (reorderedTree === sortedTreeItems) return
      const previousOrder = collectManualTreeOrder(sortedTreeItems)
      setManualOrder(collectManualTreeOrder(reorderedTree))
      pushWorkspaceUndoAction(() => {
        setManualOrder(previousOrder)
      })
    },
    [sortKey, sortedTreeItems],
  )

  const filesExpanded = filesShown
  const handleTreeSelect = React.useCallback(
    (id: string) => {
      if (useCreativeNavStore.getState().revealedWorkshop?.vault === vault) {
        useCreativeNavStore.setState({ revealedWorkshop: null })
      }
      onSelect(id)
    },
    [onSelect, vault],
  )

  return (
    <div data-help-scope="files" className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title={headerTitle}
        actions={
          <div className="flex shrink-0 items-center gap-1">
            {favoritesEnabled && (
              <Button
                variant="ghost"
                size="icon"
                className="size-7 text-muted-foreground hover:bg-accent hover:text-white"
                // The button names where it goes: the bookmarks, or back to the files.
                title={
                  panelView === "favorites"
                    ? t("filesPanel.viewFiles")
                    : t("filesPanel.viewFavorites")
                }
                aria-label={
                  panelView === "favorites"
                    ? t("filesPanel.viewFiles")
                    : t("filesPanel.viewFavorites")
                }
                onClick={() => toggleView("favorites")}
              >
                {panelView === "favorites" ? (
                  <FolderTree className="size-3.5" />
                ) : (
                  <Star className="size-3.5" />
                )}
              </Button>
            )}
            {workshopShown && (
              <Button
                variant="ghost"
                size="icon"
                className="size-7 text-muted-foreground hover:bg-accent hover:text-white"
                title={
                  panelView === "workshop"
                    ? t("filesPanel.viewFiles")
                    : t("filesPanel.viewWorkshop")
                }
                aria-label={
                  panelView === "workshop"
                    ? t("filesPanel.viewFiles")
                    : t("filesPanel.viewWorkshop")
                }
                onClick={() => toggleView("workshop")}
              >
                {panelView === "workshop" ? (
                  <FolderTree className="size-3.5" />
                ) : (
                  <Feather className="size-3.5" />
                )}
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              className={`size-7 hover:bg-accent hover:text-white ${
                settingsOpen ? "bg-accent text-primary" : "text-muted-foreground"
              }`}
              title={t("filesPanel.settings")}
              aria-label={t("filesPanel.settings")}
              aria-pressed={settingsOpen}
              onClick={() => setSettingsOpen(!settingsOpen)}
            >
              <Settings2 className="size-3.5" />
            </Button>
          </div>
        }
      />
      {settingsOpen && (
        <PanelSettingsView
          available={availableSections}
          titles={sectionTitles}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {/* Hidden, not unmounted, behind the settings: the tree and the workshop keep their state. */}
      <div className={settingsOpen ? "hidden" : "contents"}>
        <PanelSearch
          value={query}
          onChange={(value) => {
            if (reveal) useCreativeNavStore.setState({ revealedWorkshop: null })
            setSearch(value)
          }}
          ariaLabel={t("filesPanel.search")}
          placeholder={t("filesPanel.search")}
          trailing={
            panelView === "tree" ? (
              // The tree's tools, beside the search they work with: one menu for how the tree is
              // shown. Its dot says the tree is not shown whole or in the usual order. "Create" is in
              // the window's header, above this panel.
              <div className="flex shrink-0 items-center gap-0.5">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="relative size-7 text-muted-foreground hover:bg-accent hover:text-white"
                      title={t("filesPanel.viewOptions")}
                      aria-label={t("filesPanel.viewOptions")}
                    >
                      <ListFilter className="size-3.5" />
                      {(activeKinds.size > 0 || sortKey !== "name" || sortDirection !== "asc") && (
                        <span
                          aria-hidden="true"
                          className="absolute right-1 top-1 size-1.5 rounded-full bg-primary"
                        />
                      )}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    className="w-64 border-border bg-popover text-foreground"
                  >
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger className="gap-2 text-[13px]">
                        <ArrowDownUp className="size-3.5 text-muted-foreground" />
                        {t("filesPanel.sortOrder")}
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="w-72 border-border bg-popover text-foreground">
                        {TREE_SORT_OPTIONS.map(
                          ({ key, direction, labelKey, icon: Icon }, index) => (
                            <React.Fragment key={`${key}:${direction}`}>
                              {index > 0 && index % 2 === 0 && (
                                <DropdownMenuSeparator className="bg-accent" />
                              )}
                              <DropdownMenuItem
                                className="relative flex items-start gap-2 pr-9 text-[13px] whitespace-normal break-words focus:bg-accent focus:text-white"
                                onSelect={() => setSortSelection({ key, direction })}
                              >
                                <Icon className="size-3.5 text-muted-foreground" />
                                <span className="flex-1">{t(labelKey)}</span>
                                {sortKey === key && sortDirection === direction && (
                                  <Check className="absolute right-2 size-3.5 text-primary" />
                                )}
                              </DropdownMenuItem>
                            </React.Fragment>
                          ),
                        )}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger className="gap-2 text-[13px]">
                        <ListFilter className="size-3.5 text-muted-foreground" />
                        <span className="flex-1">{t("filesPanel.filter")}</span>
                        {activeKinds.size > 0 && (
                          <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
                        )}
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="w-56 border-border bg-popover text-foreground">
                        {availableKinds.map((kind) => {
                          const { key, icon: Icon } = TYPE_FILTER_LABELS[kind]
                          const checked = activeKinds.has(kind)
                          return (
                            <DropdownMenuItem
                              key={kind}
                              className="relative flex items-center gap-2 pr-8 text-[13px] focus:bg-accent focus:text-white"
                              // Several kinds can be chosen in a row, so the menu stays open.
                              onSelect={(event) => {
                                event.preventDefault()
                                setTypeFilter((current) =>
                                  current.includes(kind)
                                    ? current.filter((entry) => entry !== kind)
                                    : [...current, kind],
                                )
                              }}
                            >
                              <Icon className="size-3.5 text-muted-foreground" />
                              <span className="flex-1">{t(key)}</span>
                              {checked && (
                                <Check className="absolute right-2 size-3.5 text-primary" />
                              )}
                            </DropdownMenuItem>
                          )
                        })}
                        {activeKinds.size > 0 && (
                          <>
                            <DropdownMenuSeparator className="bg-accent" />
                            <DropdownMenuItem
                              className="text-[13px] focus:bg-accent focus:text-white"
                              onSelect={() => setTypeFilter([])}
                            >
                              {t("filesPanel.filterReset")}
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                    <DropdownMenuSeparator className="bg-accent" />
                    <DropdownMenuCheckboxItem
                      className="text-[13px]"
                      checked={autoReveal}
                      onSelect={(event) => event.preventDefault()}
                      onCheckedChange={handleToggleAutoReveal}
                    >
                      {t("filesPanel.autoReveal")}
                    </DropdownMenuCheckboxItem>
                    <DropdownMenuItem className="gap-2 text-[13px]" onSelect={handleToggleFolders}>
                      {allOpen ? (
                        <ChevronsDownUp className="size-3.5 text-muted-foreground" />
                      ) : (
                        <ChevronsUpDown className="size-3.5 text-muted-foreground" />
                      )}
                      {allOpen ? t("filesPanel.collapseAll") : t("filesPanel.expandAll")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ) : undefined
          }
        />
        {panelView === "favorites" && (
          <div className="flex min-h-0 flex-1 flex-col">
            {favoriteRoots.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 text-center">
                <Star className="size-8 text-muted-foreground" />
                <p className="text-[12px] text-muted-foreground">
                  {query.trim() ? t("favoritesPanel.noResults") : t("favoritesPanel.empty")}
                </p>
                {!query.trim() && (
                  <p className="text-[11px] text-muted-foreground">
                    {t("favoritesPanel.emptyHint")}
                  </p>
                )}
              </div>
            ) : (
              <SidebarTree
                items={favoriteRoots}
                selectedId={selectedId}
                onSelect={handleTreeSelect}
                onRename={onRename}
                onDelete={onDelete}
                onDeleteMany={onDeleteMany}
                onNewFile={onNewFile}
                onNewFolder={onNewFolder}
                onOpenInNewTab={onOpenInNewTab}
                onOpenSplitRight={onOpenSplitRight}
                onOpenSplitDown={onOpenSplitDown}
                onOpenInNewWindow={onOpenInNewWindow}
                onOpenInExplorer={onOpenInExplorer}
                onSetIcon={onSetIcon}
                favorites={favorites}
                onToggleFavorite={onToggleFavorite}
                canvasEnabled={canvasEnabled}
                sketchEnabled={sketchEnabled}
              />
            )}
          </div>
        )}
        {panelView === "workshop" && <ResolvedCreativePanel {...props} />}
        {/* Hidden, not unmounted, behind another view: the tree keeps its folds and scroll. */}
        <div className={panelView === "tree" ? "relative min-h-0 flex-1" : "hidden"}>
          {/* One scroll for every section: bookmarks and files flow as one long list, none
              scrolls inside itself. */}
          <div
            ref={setSectionsArea}
            className="amby-tree-scroll flex h-full min-h-0 flex-col overflow-y-auto"
          >
            {shownSections.map((id) => (
              <PanelSectionFrameContext.Provider key={id} value={frameFor(id)}>
                {id === "favorites" ? (
                  <FavoritesSection
                    items={favoriteItems}
                    selectedId={selectedId}
                    onSelect={onSelect}
                    onOpenInNewTab={onOpenInNewTab}
                    onToggleFavorite={onToggleFavorite}
                  />
                ) : (
                  <>
                    {shownSections.length > 1 && (
                      <PanelSectionHeading
                        title={t("filesPanel.sectionFiles")}
                        open={filesExpanded}
                        onToggle={toggleFilesOpen}
                      />
                    )}
                    <ContextMenu>
                      <ContextMenuTrigger asChild>
                        <div
                          // The tree takes the height of its rows; the column around it scrolls.
                          className="flex shrink-0 flex-col"
                        >
                          <div className={filesExpanded ? undefined : "hidden"}>
                            {visibleTreeItems.length === 0 ? (
                              <p className="px-4 py-3 text-[12px] text-muted-foreground">
                                {query.trim() ? t("filesPanel.noResults") : t("filesPanel.empty")}
                              </p>
                            ) : (
                              <div>
                                <SidebarTree
                                  items={visibleTreeItems}
                                  selectedId={reveal?.folderId ?? selectedId}
                                  onSelect={handleTreeSelect}
                                  onRename={onRename}
                                  onDelete={onDelete}
                                  onDeleteMany={onDeleteMany}
                                  onNewFile={onNewFile}
                                  onNewFolder={onNewFolder}
                                  onNewSketch={onNewSketch}
                                  onNewDatabase={onNewDatabase ? handleNewDatabaseClick : undefined}
                                  onAttachCanvas={onAttachCanvas}
                                  onAttachSketch={onAttachSketch}
                                  onOpenInNewTab={onOpenInNewTab}
                                  onOpenSplitRight={onOpenSplitRight}
                                  onOpenSplitDown={onOpenSplitDown}
                                  onOpenInNewWindow={onOpenInNewWindow}
                                  onCloneFile={onCloneFile}
                                  onConvertFolderToNote={onConvertFolderToNote}
                                  onOpenInExplorer={onOpenInExplorer}
                                  onMoveItem={onMoveItem}
                                  onReorderItems={
                                    sortKey === "manual" ? handleReorderItems : undefined
                                  }
                                  onSetIcon={onSetIcon}
                                  triggerRenameId={triggerRenameId}
                                  favorites={favorites}
                                  onToggleFavorite={onToggleFavorite}
                                  onAttachLayer={onAttachLayer}
                                  supernotesEnabled={supernotesEnabled}
                                  canCreateDatabaseLayer={canCreateDatabaseLayer}
                                  linkedLayersByDoc={linkedLayersByDoc}
                                  canvasEnabled={canvasEnabled}
                                  sketchEnabled={sketchEnabled}
                                  autoReveal={autoReveal || Boolean(reveal)}
                                  scrollElement={sectionsScroller}
                                />
                              </div>
                            )}
                          </div>
                        </div>
                      </ContextMenuTrigger>
                      <ContextMenuContent className="w-72 border-border bg-popover text-foreground">
                        <ContextMenuItem
                          className="flex items-center gap-2 text-[13px] focus:bg-accent focus:text-white"
                          onSelect={() => {
                            if (!vault) onOpenVault()
                            else window.setTimeout(() => void onNewFile?.(null), 80)
                          }}
                        >
                          <FileText className="size-3.5 text-muted-foreground" />
                          {t("filesPanel.newNote")}
                        </ContextMenuItem>
                        {templatesEnabled && (
                          <ContextMenuItem
                            className="flex items-center gap-2 text-[13px] focus:bg-accent focus:text-white"
                            onSelect={() => {
                              if (!vault) onOpenVault()
                              else window.setTimeout(() => showTemplateDialog(null), 80)
                            }}
                          >
                            <Files className="size-3.5 text-muted-foreground" />
                            {t("filesPanel.newFromTemplate")}
                          </ContextMenuItem>
                        )}
                        <ContextMenuItem
                          className="flex items-center gap-2 text-[13px] focus:bg-accent focus:text-white"
                          onSelect={() => {
                            if (!vault) onOpenVault()
                            else onNewFolder?.(null)
                          }}
                        >
                          <FolderPlus className="size-3.5 text-muted-foreground" />
                          {t("filesPanel.newFolder")}
                        </ContextMenuItem>
                        {canvasEnabled && (
                          <ContextMenuItem
                            className="flex items-center gap-2 text-[13px] focus:bg-accent focus:text-white"
                            onSelect={() => {
                              if (!vault) onOpenVault()
                              else onNewCanvas?.(null)
                            }}
                          >
                            <LayoutGrid className="size-3.5 text-muted-foreground" />
                            {t("filesPanel.newCanvas")}
                          </ContextMenuItem>
                        )}
                        {sketchEnabled && (
                          <ContextMenuItem
                            className="flex items-center gap-2 text-[13px] focus:bg-accent focus:text-white"
                            onSelect={() => {
                              if (!vault) onOpenVault()
                              else onNewSketch?.(null)
                            }}
                          >
                            <PenLine className="size-3.5 text-muted-foreground" />
                            {t("filesPanel.newSketch")}
                          </ContextMenuItem>
                        )}
                        <ContextMenuItem
                          disabled={!canCreateDatabase}
                          className="flex items-center gap-2 text-[13px] focus:bg-accent focus:text-white disabled:opacity-50"
                          onSelect={() => handleNewDatabaseClick()}
                        >
                          <Database className="size-3.5" />
                          {t("filesPanel.database")}
                        </ContextMenuItem>
                        <ContextMenuSeparator />
                        <ContextMenuSub>
                          <ContextMenuSubTrigger className="gap-2 text-[13px]">
                            <ArrowDownUp className="size-3.5 text-muted-foreground" />
                            {t("filesPanel.sortOrder")}
                          </ContextMenuSubTrigger>
                          <ContextMenuSubContent className="w-80 border-border bg-popover text-foreground">
                            <ContextMenuRadioGroup
                              value={`${sortKey}:${sortDirection}`}
                              onValueChange={(value) => {
                                const option = TREE_SORT_OPTIONS.find(
                                  ({ key, direction }) => `${key}:${direction}` === value,
                                )
                                if (option)
                                  setSortSelection({
                                    key: option.key,
                                    direction: option.direction,
                                  })
                              }}
                            >
                              {TREE_SORT_OPTIONS.map(
                                ({ key, direction, labelKey, icon: Icon }, index) => (
                                  <React.Fragment key={`${key}:${direction}`}>
                                    {index > 0 && index % 2 === 0 && <ContextMenuSeparator />}
                                    <ContextMenuRadioItem
                                      value={`${key}:${direction}`}
                                      className="items-start text-[13px] whitespace-normal break-words"
                                    >
                                      <Icon className="size-3.5 text-muted-foreground" />
                                      {t(labelKey)}
                                    </ContextMenuRadioItem>
                                  </React.Fragment>
                                ),
                              )}
                            </ContextMenuRadioGroup>
                          </ContextMenuSubContent>
                        </ContextMenuSub>
                        <ContextMenuSub>
                          <ContextMenuSubTrigger className="gap-2 text-[13px]">
                            <ListFilter className="size-3.5 text-muted-foreground" />
                            {t("filesPanel.filter")}
                          </ContextMenuSubTrigger>
                          <ContextMenuSubContent className="w-56 border-border bg-popover text-foreground">
                            {availableKinds.map((kind) => {
                              const { key, icon: Icon } = TYPE_FILTER_LABELS[kind]
                              return (
                                <ContextMenuCheckboxItem
                                  key={kind}
                                  checked={activeKinds.has(kind)}
                                  indicatorPosition="right"
                                  className="text-[13px]"
                                  onSelect={(event) => event.preventDefault()}
                                  onCheckedChange={(checked) => {
                                    setTypeFilter((current) =>
                                      checked
                                        ? [...current.filter((entry) => entry !== kind), kind]
                                        : current.filter((entry) => entry !== kind),
                                    )
                                  }}
                                >
                                  <Icon className="size-3.5 text-muted-foreground" />
                                  {t(key)}
                                </ContextMenuCheckboxItem>
                              )
                            })}
                            {activeKinds.size > 0 && (
                              <>
                                <ContextMenuSeparator />
                                <ContextMenuItem
                                  className="text-[13px]"
                                  onSelect={() => setTypeFilter([])}
                                >
                                  {t("filesPanel.filterReset")}
                                </ContextMenuItem>
                              </>
                            )}
                          </ContextMenuSubContent>
                        </ContextMenuSub>
                        <ContextMenuCheckboxItem
                          checked={autoReveal}
                          indicatorPosition="right"
                          className="text-[13px]"
                          onCheckedChange={handleToggleAutoReveal}
                        >
                          <LocateFixed className="size-3.5 text-muted-foreground" />
                          {t("filesPanel.autoReveal")}
                        </ContextMenuCheckboxItem>
                        <ContextMenuSeparator />
                        <ContextMenuItem
                          disabled={!vault || treeItems.length === 0}
                          className="text-[13px]"
                          onSelect={() => setTreeExpanded(treeItems, true)}
                        >
                          <ChevronsUpDown className="size-3.5 text-muted-foreground" />
                          {t("filesPanel.expandAll")}
                        </ContextMenuItem>
                        <ContextMenuItem
                          disabled={!vault || treeItems.length === 0}
                          className="text-[13px]"
                          onSelect={() => setTreeExpanded(treeItems, false)}
                        >
                          <ChevronsDownUp className="size-3.5 text-muted-foreground" />
                          {t("filesPanel.collapseAll")}
                        </ContextMenuItem>
                        {vault && onOpenInExplorer && (
                          <>
                            <ContextMenuSeparator />
                            <ContextMenuItem
                              className="text-[13px]"
                              onSelect={() => onOpenInExplorer(vault)}
                            >
                              <FolderOpen className="size-3.5 text-muted-foreground" />
                              {t("tree.showInExplorer", { place: fileManagerPlace() })}
                            </ContextMenuItem>
                          </>
                        )}
                      </ContextMenuContent>
                    </ContextMenu>
                  </>
                )}
              </PanelSectionFrameContext.Provider>
            ))}
            {/* Empty room under the last section: a drop there lands in the vault root. */}
            <div
              aria-hidden="true"
              className="min-h-3 flex-1"
              data-drag-target={ROOT_DROP_TARGET}
            />
          </div>
          <TreeScrollbar scrollRef={sectionsAreaRef} />
          <TreeMessage />
          {sectionDrag && (
            <div className="absolute inset-0 z-20 bg-[var(--panel-bg)]">
              <StackRows
                order={shownSections}
                rowHeight={sectionDrag.rowHeight}
                drag={sectionDrag}
                enterFromStart
                renderRow={(id, dragged) => (
                  <div
                    style={treeRowInsetStyle()}
                    className={`${panelSectionHeadingClassName} h-full rounded ${
                      dragged ? "cursor-grabbing bg-accent text-foreground shadow-sm" : ""
                    }`}
                  >
                    <span className="truncate">{sectionTitles[id]}</span>
                  </div>
                )}
              />
            </div>
          )}
        </div>
      </div>
      {/* Pinned to the bottom however tall the sections above are. */}
      {(createButtonShown || workspaceSwitcher) && (
        <div className="mt-auto shrink-0 p-3">
          {createButtonShown && (
            <Button
              data-help-target="create"
              className="w-full gap-2 border border-foreground/10 bg-foreground/10 font-medium text-foreground shadow-sm hover:bg-foreground/15 hover:shadow-md active:shadow-sm focus-visible:ring-1 focus-visible:ring-foreground/20"
              whileTap={{ y: 1, scale: 0.99 }}
              onClick={handleNewButtonClick}
            >
              <SquarePen className="size-4" />
              {t("filesPanel.create")}
            </Button>
          )}
          {workspaceSwitcher && (
            <div className={createButtonShown ? "mt-2" : undefined} data-workspace-switcher="">
              {workspaceSwitcher}
            </div>
          )}
        </div>
      )}

      <NewItemModal
        open={newItemModalOpen}
        onClose={() => setNewItemModalOpen(false)}
        onCreateNote={() => onNewFile?.(null)}
        onCreateFolder={() => onNewFolder?.(null)}
        onCreateCanvas={() => onNewCanvas?.(null)}
        onCreateSketch={() => onNewSketch?.(null)}
        onCreateDatabase={handleNewDatabaseClick}
        onCreateFromTemplate={templatesEnabled ? () => showTemplateDialog(null) : undefined}
        onCreateDaily={openDaily ?? undefined}
        canCreateDatabase={canCreateDatabase}
        canvasEnabled={canvasEnabled}
        sketchEnabled={sketchEnabled}
        creativeEnabled={creativeEnabled}
      />

      <Dialog open={databaseDialogOpen} onOpenChange={setDatabaseDialogOpen}>
        <DialogContent className="max-w-sm border-border bg-background text-foreground">
          <DialogHeader>
            <DialogTitle>{t("newItem.databaseTitle")}</DialogTitle>
            <DialogDescription>
              {t(
                kindsOffered
                  ? "newItem.databaseDescription"
                  : "newItem.databaseDescriptionNameOnly",
              )}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateDatabase} className="space-y-4">
            {kindsOffered && (
              <DatabaseKindList value={databaseKind} onChange={handleDatabaseKindChange} />
            )}
            <div className="space-y-2">
              <label htmlFor="new-database-name" className="text-sm font-medium">
                {t("newItem.databaseName")}
              </label>
              <Input
                id="new-database-name"
                autoFocus
                // The default name is selected, so typing replaces it.
                onFocus={(event) => event.currentTarget.select()}
                value={databaseName}
                onChange={(event) => {
                  setDatabaseName(event.target.value)
                  setDatabaseNameError(false)
                  setDatabaseCreateFailed(false)
                }}
                placeholder={t("newItem.databaseNamePlaceholder")}
                aria-invalid={databaseNameError}
              />
              {databaseNameError && (
                <p className="text-xs text-destructive">{t("newItem.databaseNameRequired")}</p>
              )}
              {databaseCreateFailed && (
                <NoticeLine role="alert" text={t("newItem.databaseCreateFailed")} />
              )}
            </div>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  {t("newItem.cancel")}
                </Button>
              </DialogClose>
              <Button type="submit">{t("newItem.createDatabase")}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
