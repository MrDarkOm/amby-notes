"use client"

import { IconButton, MotionIconButton } from "@/components/ui/icon-button"
import { Button } from "@/components/ui/button"
import { IS_SITE_DEMO } from "@/lib/site-demo"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { AnimatePresence, motion, type MotionStyle, type MotionValue } from "motion/react"
import {
  Calendar,
  Database,
  FileText,
  Files,
  FolderPlus,
  LayoutGrid,
  PenLine,
  ChevronDown,
  SquarePen,
  FolderOpen,
  Maximize2,
  Minimize2,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  X,
} from "lucide-react"

export type WindowControlsSide = "left" | "right" | "none"

// eslint-disable-next-line react-refresh/only-export-components
export function detectWindowControlsSide(options?: {
  isTauriEnv?: boolean
  isSiteDemo?: boolean
  platform?: string
}): WindowControlsSide {
  const isSiteDemo = options?.isSiteDemo ?? IS_SITE_DEMO
  const isTauriEnv = options?.isTauriEnv ?? isTauri()
  if (isSiteDemo || !isTauriEnv) return "none"
  const platform = options?.platform ?? (typeof navigator !== "undefined" ? navigator.platform : "")
  return /Mac/i.test(platform) ? "left" : "right"
}
import { cn } from "@/lib/utils"
import { motionTransitions } from "@/lib/motion-config"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { isTauri } from "@/lib/storage"
import { adoptAsyncDisposer } from "@/lib/async-disposable"
import { WorkspacePicker, type VaultRecord } from "./workspace-picker"
import { handleDragStart } from "./editor/document-header-utils"
import {
  useClampedPanelLength,
  useEdgeProgress,
  usePanelLength,
} from "./orchestration/use-panel-presence"
import { usePanelSectionsStore } from "./panels/panel-sections-store"
import { useNoteModulesStore } from "./note-modules/note-modules-store"
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { TabItem } from "./tabs/tab-item"
import { TabList } from "./tabs/tab-list"
import { TabsMenu } from "./tabs/tabs-menu"

import type { HeaderTab } from "@/lib/modules/host/editor-types"
export type { HeaderTab } from "@/lib/modules/host/editor-types"
export { TabItem, type TabItemProps } from "./tabs/tab-item"
export { TabList } from "./tabs/tab-list"
export { TabsMenu, type TabsMenuProps } from "./tabs/tabs-menu"

interface HeaderTabsProps {
  tabs: HeaderTab[]
  activeTabKey: string
  unsavedFileIds?: Set<string>
  onTabChange: (key: string) => void
  onTabClose: (key: string) => void
  onToggleLeftSidebar?: () => void
  onToggleRightSidebar?: () => void
  /** False removes the right toggle and the space kept for the right dock. */
  rightPanelEnabled?: boolean
  isLeftSidebarOpen?: boolean
  isRightSidebarOpen?: boolean
  isLeftDockPinned?: boolean
  isRightDockPinned?: boolean
  onSetLeftDockPinned?: (pinned: boolean) => void
  onSetRightDockPinned?: (pinned: boolean) => void
  onOpenPlusModal?: () => void
  vaultName?: string
  vaults: VaultRecord[]
  currentVaultPath: string | null
  onSwitchVault: (path: string) => void
  onAddVault: () => void
  onManageVaults: () => void
  onCloseAllTabs?: () => void
  leftTreeWidth?: number
  rightPanelWidth?: number
  activeFileId?: string
  favorites?: Set<string>
  onToggleFavorite?: (id: string) => void
  showWorkspacePicker?: boolean
  isSplit?: boolean
  paneId?: string
  onSplitRight?: (tabKey?: string) => void
  onSplitDown?: (tabKey?: string) => void
  onCloseOtherTabs?: (tabKey: string) => void
  onUnsplitAll?: () => void
  /** When true and `isSplit` is active, each pane renders its own tab bar and HeaderTabs hides the center strip. */
  hideCenterTabsWhenSplit?: boolean
  /** How far each side panel is open (Motion); the header columns follow it. */
  leftPanelProgress?: MotionValue<number>
  rightPanelProgress?: MotionValue<number>
  /** Shared with the page card to morph the first tab's left foot. */
  leftEdgeJoin?: MotionValue<number>
  /** Where native window controls live. Defaults to platform + Tauri detection. */
  windowControlsSide?: WindowControlsSide
  /** Enabled item types for the header "Create" button's right-click context menu. */
  createMenuCapabilities?: {
    canvasEnabled?: boolean
    sketchEnabled?: boolean
    canCreateDatabase?: boolean
  }
}

// Keep the title-bar controls aligned with the activity rails.
// Using an approximate width here makes the sidebar toggles jump when a panel
// opens or closes.
const ACTIVITY_BAR_WIDTH = "var(--amby-dock-width, 48px)"
const MACOS_TRAFFIC_LIGHTS_WIDTH = 80
// Clears the 32px left-sidebar toggle at left-[80px] plus a 4px breathing gap.
const MACOS_LEFT_TOGGLE_CLEARANCE = 36
// The "Create" button opens the left header column, right beside the left panel's toggle whether the
// panel is open or closed; the column never folds narrower than it.
const CREATE_SLOT = 36
// Windows/Linux places the three 48px window buttons on the right, with the
// right-sidebar toggle immediately to their left when the right panel is enabled.
const WINDOW_CONTROLS_BASE_WIDTH = 144
const WINDOW_CONTROLS_WITH_TOGGLE_WIDTH = 192

export function HeaderTabs({
  tabs,
  activeTabKey,
  unsavedFileIds,
  onTabChange,
  onTabClose,
  onToggleLeftSidebar,
  onToggleRightSidebar,
  rightPanelEnabled = true,
  isLeftSidebarOpen = true,
  isRightSidebarOpen = true,
  isLeftDockPinned = true,
  isRightDockPinned = true,
  onSetLeftDockPinned,
  onSetRightDockPinned,
  onOpenPlusModal,
  vaultName,
  vaults,
  currentVaultPath,
  onSwitchVault,
  onAddVault,
  onManageVaults,
  onCloseAllTabs,
  leftTreeWidth = 300,
  rightPanelWidth = 300,
  activeFileId,
  favorites,
  onToggleFavorite,
  showWorkspacePicker = true,
  isSplit = false,
  paneId = "pane-root",
  onSplitRight,
  onSplitDown,
  onCloseOtherTabs,
  onUnsplitAll,
  hideCenterTabsWhenSplit = false,
  leftPanelProgress,
  leftEdgeJoin,
  rightPanelProgress,
  windowControlsSide,
  createMenuCapabilities,
}: HeaderTabsProps) {
  const { t } = useTranslation()
  const templatesEnabled = useNoteModulesStore((state) => state.templatesEnabled)
  const openDaily = useNoteModulesStore((state) => state.openDaily)
  const canCreateCanvas = createMenuCapabilities?.canvasEnabled ?? true
  const canCreateSketch = createMenuCapabilities?.sketchEnabled ?? true
  const canCreateDatabase = createMenuCapabilities?.canCreateDatabase ?? false
  const controlsSide = windowControlsSide ?? detectWindowControlsSide()
  const hideCenterStrip = isSplit && hideCenterTabsWhenSplit
  const hasSelectedTab = tabs.some((tab) => tab.key === activeTabKey)
  // The left header dock ends on the same divider as the left body panel.
  // When native window controls sit on the left (macOS Tauri), account for the
  // traffic-light region and keep enough clearance for the shifted toggle even
  // while the left panel is closed or animating.
  const rightDockWidth = rightPanelEnabled && isRightDockPinned ? ACTIVITY_BAR_WIDTH : "0px"
  const rightPinned = rightPanelEnabled && isRightDockPinned
  // In compact/overlay layout the layout passes width 0 so floating panels do not
  // push the header columns; checking > 0 prevents the global CSS panel-width
  // variables from overriding the 0 fallback.
  const leftShiftsHeader = isLeftDockPinned && leftTreeWidth > 0
  const rightShiftsHeader = rightPinned && rightPanelWidth > 0
  const leftHeaderClosed =
    controlsSide === "left" ? `${MACOS_LEFT_TOGGLE_CLEARANCE + CREATE_SLOT}px` : `${CREATE_SLOT}px`
  const leftHeaderOpenWidth = leftShiftsHeader
    ? `var(--amby-left-panel-width, ${leftTreeWidth}px)`
    : "0px"
  const leftHeaderOffset =
    controlsSide === "left" && leftShiftsHeader
      ? `(${ACTIVITY_BAR_WIDTH} - ${MACOS_TRAFFIC_LIGHTS_WIDTH}px)`
      : "0px"
  // The header columns follow the progress of the side panels they line up with
  // (orchestration/use-panel-presence.ts): Motion moves it, the lengths are calc()s of it.
  const edgeControlsWidth =
    controlsSide === "right"
      ? `${rightPanelEnabled ? WINDOW_CONTROLS_WITH_TOGGLE_WIDTH : WINDOW_CONTROLS_BASE_WIDTH}px`
      : rightPanelEnabled
        ? ACTIVITY_BAR_WIDTH
        : "8px"
  const leftProgress = useEdgeProgress(leftPanelProgress, isLeftSidebarOpen)
  const rightProgress = useEdgeProgress(
    rightPanelProgress,
    Boolean(rightPanelEnabled && isRightSidebarOpen),
  )
  // Clamping at `leftHeaderClosed` keeps the tabs parked beside the Create button until the
  // opening left panel reaches them, then locks the tab edge 1:1 to the panel divider.
  const leftHeaderWidth = useClampedPanelLength(
    leftProgress,
    leftHeaderClosed,
    leftHeaderOpenWidth,
    leftHeaderOffset,
  )
  const rightHeaderInset = usePanelLength(
    rightProgress,
    edgeControlsWidth,
    rightShiftsHeader
      ? controlsSide === "right"
        ? `max(${edgeControlsWidth}, calc(var(--amby-right-panel-width, ${rightPanelWidth}px) + ${rightDockWidth}))`
        : `calc(var(--amby-right-panel-width, ${rightPanelWidth}px) + ${ACTIVITY_BAR_WIDTH})`
      : edgeControlsWidth,
  )
  const rightColumnLength = usePanelLength(
    rightProgress,
    "0px",
    rightShiftsHeader ? `var(--amby-right-panel-width, ${rightPanelWidth}px)` : "0px",
  )
  const rightColumnWidth = controlsSide === "right" ? rightHeaderInset : rightColumnLength
  const [isMaximized, setIsMaximized] = React.useState(false)
  const lastClickTimeRef = React.useRef(0)

  React.useEffect(() => {
    if (!isTauri()) return
    const win = getCurrentWindow()
    win
      .isMaximized()
      .then(setIsMaximized)
      // The window state is only for the icon of the button; it is read again on the next resize.
      .catch(() => {})
    return adoptAsyncDisposer(
      win.onResized(() => {
        win
          .isMaximized()
          .then(setIsMaximized)
          // The window state is only for the icon of the button; it is read again on the next
          // resize.
          .catch(() => {})
      }),
    )
  }, [])

  function handleEmptySpaceMouseDown(e: React.MouseEvent) {
    if (e.button !== 0 || !isTauri()) return
    if ((e.target as HTMLElement).closest("button, a, input, select, [role='button']")) return
    e.preventDefault()
    const now = Date.now()
    const since = now - lastClickTimeRef.current
    lastClickTimeRef.current = now
    if (since < 300) {
      lastClickTimeRef.current = 0
      getCurrentWindow().toggleMaximize()
    } else {
      getCurrentWindow()
        .startDragging()
        // Window gesture of the system: if it is refused nothing is lost and the person can repeat
        // it.
        .catch(() => {})
    }
  }

  function withVisibilityMenu(
    trigger: React.ReactNode,
    side: "left" | "right",
    sidebarOpen: boolean,
    dockPinned: boolean,
    onToggleSidebar?: () => void,
    onSetDockPinned?: (pinned: boolean) => void,
  ) {
    return (
      <ContextMenu>
        <ContextMenuTrigger asChild>{trigger}</ContextMenuTrigger>
        <ContextMenuContent className="w-56 border-line bg-surface-overlay text-fg">
          <ContextMenuCheckboxItem
            checked={sidebarOpen}
            indicatorPosition="right"
            onCheckedChange={(visible) => {
              if (visible !== sidebarOpen) onToggleSidebar?.()
            }}
          >
            {t("tabs.showSidebar")}
          </ContextMenuCheckboxItem>
          <ContextMenuCheckboxItem
            checked={dockPinned}
            indicatorPosition="right"
            onCheckedChange={onSetDockPinned}
          >
            {t(side === "left" ? "dock.pinLeft" : "dock.pinRight")}
          </ContextMenuCheckboxItem>
        </ContextMenuContent>
      </ContextMenu>
    )
  }

  const leftSidebarToggle = withVisibilityMenu(
    <MotionIconButton
      size="icon-sm"
      label={isLeftSidebarOpen ? t("tabs.closeLeftSidebar") : t("tabs.openLeftSidebar")}
      onClick={onToggleLeftSidebar}
      onMouseDown={(e) => e.stopPropagation()}

      whileTap={{ scale: 0.92 }}
      transition={motionTransitions.fast}
    >
      {isLeftSidebarOpen ? (
        <PanelLeftClose className="size-4" />
      ) : (
        <PanelLeftOpen className="size-4" />
      )}
    </MotionIconButton>,
    "left",
    isLeftSidebarOpen,
    isLeftDockPinned,
    onToggleLeftSidebar,
    onSetLeftDockPinned,
  )

  const rightSidebarToggle = withVisibilityMenu(
    <MotionIconButton
      size="icon-sm"
      label={isRightSidebarOpen ? t("tabs.closeRightSidebar") : t("tabs.openRightSidebar")}
      onClick={onToggleRightSidebar}
      onMouseDown={(e) => e.stopPropagation()}

      whileTap={{ scale: 0.92 }}
      transition={motionTransitions.fast}
    >
      {isRightSidebarOpen ? (
        <PanelRightClose className="size-4" />
      ) : (
        <PanelRightOpen className="size-4" />
      )}
    </MotionIconButton>,
    "right",
    isRightSidebarOpen,
    isRightDockPinned,
    onToggleRightSidebar,
    onSetRightDockPinned,
  )

  const viewControls = hideCenterStrip ? null : (
    <motion.div
      className="absolute top-1.5 z-10 flex items-center gap-1"
      style={{ right: rightHeaderInset }}
    >
      <TabsMenu
        trigger={
          <MotionIconButton
            size="icon-sm"
            label={t("tabs.tabMenu")}

            whileTap={{ scale: 0.92 }}
            transition={motionTransitions.fast}
          >
            <ChevronDown className="size-4" />
          </MotionIconButton>
        }
        tabs={tabs}
        activeTabKey={activeTabKey}
        activeFileId={activeFileId}
        favorites={favorites}
        onTabChange={onTabChange}
        onToggleFavorite={onToggleFavorite}
        onCloseAllTabs={onCloseAllTabs}
        onCloseOtherTabs={
          onCloseOtherTabs && activeTabKey ? () => onCloseOtherTabs(activeTabKey) : undefined
        }
        onSplitRight={onSplitRight ? () => onSplitRight(activeTabKey) : undefined}
        onSplitDown={onSplitDown ? () => onSplitDown(activeTabKey) : undefined}
        onUnsplitAll={isSplit ? onUnsplitAll : undefined}
      />
    </motion.div>
  )

  return (
    <header
      data-glass-frame=""
      className={cn(
        "relative z-30 flex h-11 select-none items-stretch",
        hideCenterStrip ? "pointer-events-none bg-transparent" : "bg-surface",
      )}
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest("button, a, input, select, [role='button']"))
          return
        if (isTauri())
          getCurrentWindow()
            .toggleMaximize()
            // Window gesture of the system: if it is refused nothing is lost and the person can
            // repeat it.
            .catch(() => {})
      }}
    >
      {/* Left edge: macOS native traffic-light spacer, or the left sidebar toggle
          aligned with the left activity rail on Windows, Linux and Web. */}
      {controlsSide === "left" ? (
        <div
          data-window-controls-spacer="left"
          data-glass-frame=""
          className="pointer-events-auto w-[80px] shrink-0 bg-surface"
          onMouseDown={handleDragStart}
        />
      ) : (
        <div
          data-sidebar-toggle-slot="left"
          data-glass-frame=""
          className="pointer-events-auto flex shrink-0 items-center justify-center bg-surface"
          style={{ width: ACTIVITY_BAR_WIDTH }}
          onMouseDown={handleDragStart}
        >
          {leftSidebarToggle}
        </div>
      )}

      {/* Workspace switcher (left panel header column, only when panel open) */}
      <motion.div
        data-glass-frame=""
        className="pointer-events-auto flex shrink-0 items-center overflow-hidden bg-surface"
        style={{ width: leftHeaderWidth }}
        onMouseDown={handleDragStart}
      >
        {/* "Create", first in the column: right beside the left panel's toggle, open or closed
            (on macOS past the toggle, which stands over the column's start). */}
        <div
          className="flex shrink-0 justify-start"
          style={{
            width: CREATE_SLOT,
            marginLeft: controlsSide === "left" ? MACOS_LEFT_TOGGLE_CLEARANCE : 0,
          }}
        >
          <ContextMenu>
            <ContextMenuTrigger asChild>
              <MotionIconButton
                size="icon-sm"
                label={t("filesPanel.create")}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => {
                  usePanelSectionsStore.getState().requestCreate("dialog")
                }}
              >
                <SquarePen className="size-4" />
              </MotionIconButton>
            </ContextMenuTrigger>
            <ContextMenuContent className="w-56 border-line bg-surface-overlay text-fg">
              <ContextMenuItem
                className="flex items-center gap-2 text-ui"
                onSelect={() => usePanelSectionsStore.getState().requestCreate("note")}
              >
                <FileText className="size-3.5 text-fg-muted" />
                {t("newItem.note")}
              </ContextMenuItem>
              {templatesEnabled && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-ui"
                  onSelect={() => usePanelSectionsStore.getState().requestCreate("template")}
                >
                  <Files className="size-3.5 text-fg-muted" />
                  {t("newItem.template")}
                </ContextMenuItem>
              )}
              {openDaily && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-ui"
                  onSelect={() => usePanelSectionsStore.getState().requestCreate("daily")}
                >
                  <Calendar className="size-3.5 text-fg-muted" />
                  {t("newItem.daily")}
                </ContextMenuItem>
              )}
              <ContextMenuSeparator />
              <ContextMenuItem
                className="flex items-center gap-2 text-ui"
                onSelect={() => usePanelSectionsStore.getState().requestCreate("folder")}
              >
                <FolderPlus className="size-3.5 text-fg-muted" />
                {t("newItem.folder")}
              </ContextMenuItem>
              {canCreateCanvas && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-ui"
                  onSelect={() => usePanelSectionsStore.getState().requestCreate("canvas")}
                >
                  <LayoutGrid className="size-3.5 text-fg-muted" />
                  {t("newItem.canvas")}
                </ContextMenuItem>
              )}
              {canCreateSketch && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-ui"
                  onSelect={() => usePanelSectionsStore.getState().requestCreate("sketch")}
                >
                  <PenLine className="size-3.5 text-fg-muted" />
                  {t("newItem.sketch")}
                </ContextMenuItem>
              )}
              {canCreateDatabase && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-ui"
                  onSelect={() => usePanelSectionsStore.getState().requestCreate("database")}
                >
                  <Database className="size-3.5 text-fg-muted" />
                  {t("newItem.database")}
                </ContextMenuItem>
              )}
            </ContextMenuContent>
          </ContextMenu>
        </div>
        <div
          className="flex min-w-0 flex-1 items-center overflow-hidden pl-1"
          aria-hidden={!isLeftSidebarOpen || undefined}
        >
          {showWorkspacePicker && (
            <WorkspacePicker
              vaults={vaults}
              currentPath={currentVaultPath}
              onSelect={onSwitchVault}
              onAdd={onAddVault}
              onManage={onManageVaults}
            >
              <Button
                variant="row"
                size={null}
                type="button"
                title={t("vaultPicker.vaults")}
                className="w-auto gap-2 rounded px-2 py-1 whitespace-normal focus-visible:bg-surface-hover"
                onMouseDown={(e) => e.stopPropagation()}
                whileTap={{ scale: 0.98 }}
                transition={motionTransitions.fast}
              >
                <FolderOpen className="size-3.5 shrink-0 text-fg-muted" />
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block whitespace-nowrap text-3xs font-medium uppercase tracking-widest text-fg-muted">
                    {t("vaultPicker.workspaceLabel")}
                  </span>
                  <span className="block truncate text-sm font-medium text-fg">
                    {vaultName ?? t("workspace.name")}
                  </span>
                </span>
                <ChevronDown className="size-3.5 shrink-0 text-fg-muted" />
              </Button>
            </WorkspacePicker>
          )}
        </div>
      </motion.div>

      {/* Editor area (flex-1). Tabs share the width and shrink with the window;
          the strip ends right where the view-controls cluster begins. */}
      {hideCenterStrip ? (
        <div className="pointer-events-none flex min-w-0 flex-1" />
      ) : (
        <motion.div
          data-pane-tab-bar={paneId}
          style={{ "--amby-edge-join": leftEdgeJoin } as MotionStyle}
          data-pane-edge-aligned={isLeftDockPinned && leftTreeWidth > 0 ? true : undefined}
          className="pointer-events-auto flex min-w-0 flex-1 items-center gap-1 pl-0 pr-1"
        >
          <TabList className="flex h-full min-w-0 max-w-full shrink items-center gap-1 px-2 -mx-2">
            <AnimatePresence initial={false}>
              {tabs.map((tab, index) => {
                const isSelected = activeTabKey === tab.key
                const nextTab = tabs[index + 1]
                const isNextSelected = nextTab && activeTabKey === nextTab.key
                const showDivider = !isSelected && index < tabs.length - 1 && !isNextSelected

                return (
                  <TabItem
                    key={tab.key}
                    tab={tab}
                    paneId={paneId}
                    isSelected={isSelected}
                    isTabStop={isSelected || (index === 0 && !hasSelectedTab)}
                    isUnsaved={unsavedFileIds?.has(tab.fileId)}
                    showDivider={showDivider}
                    totalTabsInPane={tabs.length}
                    onTabChange={onTabChange}
                    onTabClose={onTabClose}
                    onCloseOtherTabs={onCloseOtherTabs}
                    onCloseAllTabs={onCloseAllTabs}
                    onSplitRight={onSplitRight}
                    onSplitDown={onSplitDown}
                  />
                )
              })}
            </AnimatePresence>
          </TabList>

          <MotionIconButton
            // The full strip must not squeeze it.
            className="shrink-0"
            size="icon-sm"
            label={t("tabs.newTab")}
            data-spotlight-origin="new-tab"
            onClick={onOpenPlusModal}

            whileTap={{ scale: 0.92 }}
            transition={motionTransitions.fast}
          >
            <Plus className="size-4" />
          </MotionIconButton>

          {/* Never narrower than the tab list button, which is drawn over this end. */}
          <div
            className="h-full min-w-8 flex-1 cursor-default"
            onMouseDown={handleEmptySpaceMouseDown}
          />
        </motion.div>
      )}

      {/* View controls cluster — kept in the flex flow, so the editor strip
          (tabs + plus) ends exactly at its left edge. It still lands on the
          panel divider because the window controls below are absolutely
          positioned and don't consume flow width. */}
      {viewControls}

      {/* Sidebar toggles are window-edge controls: unlike panel content they
          never move when a sidebar opens, closes, or is resized. */}
      {controlsSide === "left" && (
        <div
          data-sidebar-toggle-slot="left-shifted"
          className="pointer-events-auto absolute left-[80px] top-1.5 z-20"
        >
          {leftSidebarToggle}
        </div>
      )}
      {/* Match the exact body panel width so tabs end on the panel divider. */}
      <motion.div
        data-glass-frame=""
        style={{ width: rightColumnWidth }}
        className="pointer-events-auto shrink-0 bg-surface"
        onMouseDown={handleDragStart}
      />

      {/* macOS and Web: right panel toggle aligned with the right activity rail. */}
      {controlsSide !== "right" && rightPanelEnabled && (
        <div
          data-sidebar-toggle-slot="right"
          data-glass-frame=""
          className="pointer-events-auto flex shrink-0 items-center justify-center bg-surface"
          style={{ width: ACTIVITY_BAR_WIDTH }}
          onMouseDown={handleDragStart}
        >
          {rightSidebarToggle}
        </div>
      )}

      {/* Windows/Linux: the right toggle shifts immediately left of the native-style
          window controls. */}
      {controlsSide === "right" && (
        <div
          data-window-controls="right"
          className={cn(
            "amby-window-controls pointer-events-auto absolute right-0 top-0 z-20 flex h-11 items-center justify-end bg-surface",
            rightPanelEnabled ? "w-48" : "w-36",
          )}
        >
          {rightPanelEnabled && (
            <div className="flex h-11 w-12 shrink-0 items-center justify-center">
              {rightSidebarToggle}
            </div>
          )}
          <IconButton
            variant={null}
            size="icon-lg"
            label={t("settings.window.minimize")}
            onClick={() => isTauri() && getCurrentWindow().minimize()}
            className="amby-window-control rounded-none"
          >
            <Minus className="size-3.5" />
          </IconButton>
          <IconButton
            variant={null}
            size="icon-lg"
            label={isMaximized ? t("settings.window.restore") : t("settings.window.maximize")}
            onClick={() => isTauri() && getCurrentWindow().toggleMaximize()}
            className="amby-window-control rounded-none"
          >
            {isMaximized ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
          </IconButton>
          <IconButton
            variant={null}
            size="icon-lg"
            label={t("common.close")}
            onClick={() => isTauri() && getCurrentWindow().close()}
            className="amby-window-control amby-window-control--close rounded-none"
          >
            <X className="size-4" />
          </IconButton>
        </div>
      )}
    </header>
  )
}
