"use client"

import { IS_SITE_DEMO } from "@/lib/site-demo"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { AnimatePresence, motion, type MotionValue } from "motion/react"
import {
  Calendar,
  Columns2,
  Database,
  FileText,
  Files,
  FolderPlus,
  LayoutGrid,
  PenLine,
  Rows2,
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
  Star,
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
import { isComposingKeyEvent, isEnterKey } from "@/lib/keyboard"
import { motionTransition, motionTransitions } from "@/lib/motion-config"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { isTauri } from "@/lib/storage"
import { adoptAsyncDisposer } from "@/lib/async-disposable"
import { WorkspacePicker, type VaultRecord } from "./workspace-picker"
import { IconValue } from "./icon-value"
import { isRichIconValue } from "./icon-values"
import { KNOWN_ICONS } from "./tree/tree-types"
import { handleDragStart } from "./editor/document-header-utils"
import {
  useClampedPanelLength,
  useEdgeProgress,
  usePanelLength,
} from "./orchestration/use-panel-presence"
import { usePanelSectionsStore } from "./panels/panel-sections-store"
import { useNoteModulesStore } from "./note-modules/note-modules-store"
import { beginTabPointerDown } from "./pane-dnd"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"

export interface HeaderTab {
  key: string
  fileId: string
  title: string
  icon?: string
  /** A vector icon shown instead of `icon`; set when the tab has no emoji of its own. */
  Icon?: React.ComponentType<{ className?: string }>
}

function tabEmoji(icon?: string) {
  return Boolean(icon && (isRichIconValue(icon) || !KNOWN_ICONS.has(icon)))
}

function hasTabIcon(tab: HeaderTab) {
  return Boolean(tab.Icon) || tabEmoji(tab.icon)
}

function TabIcon({ tab }: { tab: HeaderTab }) {
  return tab.Icon ? (
    <tab.Icon className="size-4" />
  ) : (
    <IconValue value={tab.icon} className="size-4" />
  )
}

export interface TabsMenuProps {
  trigger: React.ReactNode
  tabs: HeaderTab[]
  activeTabKey: string
  activeFileId?: string
  favorites?: Set<string>
  onTabChange: (key: string) => void
  onToggleFavorite?: (id: string) => void
  onCloseAllTabs?: () => void
  onCloseOtherTabs?: () => void
  onSplitRight?: () => void
  onSplitDown?: () => void
  onClosePane?: () => void
  onUnsplitAll?: () => void
  align?: "start" | "center" | "end"
}

/** Shared tabs menu used by both the normal header, split panes, and focus mode. */
export function TabsMenu({
  trigger,
  tabs,
  activeTabKey,
  activeFileId,
  favorites,
  onTabChange,
  onToggleFavorite,
  onCloseAllTabs,
  onCloseOtherTabs,
  onSplitRight,
  onSplitDown,
  onClosePane,
  onUnsplitAll,
  align = "end",
}: TabsMenuProps) {
  const { t } = useTranslation()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="w-56 border-border bg-popover text-foreground">
        <DropdownMenuItem
          disabled={!activeFileId}
          className="flex items-center gap-2 text-[13px] focus:bg-accent focus:text-white"
          onSelect={() => activeFileId && onToggleFavorite?.(activeFileId)}
        >
          {activeFileId && favorites?.has(activeFileId) ? (
            <>
              <Star className="size-3.5 fill-current text-primary" />
              {t("tabs.removeBookmark")}
            </>
          ) : (
            <>
              <Star className="size-3.5 text-muted-foreground" />
              {t("tabs.addBookmark")}
            </>
          )}
        </DropdownMenuItem>
        {(onSplitRight || onSplitDown) && (
          <>
            <DropdownMenuSeparator className="bg-accent" />
            {onSplitRight && (
              <DropdownMenuItem
                className="flex items-center gap-2 text-[13px] focus:bg-accent focus:text-white"
                onSelect={onSplitRight}
              >
                <Columns2 className="size-3.5 text-muted-foreground" />
                {t("tabs.splitRight")}
              </DropdownMenuItem>
            )}
            {onSplitDown && (
              <DropdownMenuItem
                className="flex items-center gap-2 text-[13px] focus:bg-accent focus:text-white"
                onSelect={onSplitDown}
              >
                <Rows2 className="size-3.5 text-muted-foreground" />
                {t("tabs.splitDown")}
              </DropdownMenuItem>
            )}
            {onUnsplitAll && (
              <DropdownMenuItem
                className="flex items-center gap-2 text-[13px] focus:bg-accent focus:text-white"
                onSelect={onUnsplitAll}
              >
                <X className="size-3.5 text-muted-foreground" />
                {t("tabs.unsplitAll")}
              </DropdownMenuItem>
            )}
          </>
        )}
        <DropdownMenuSeparator className="bg-accent" />
        {onCloseOtherTabs && tabs.length > 1 && (
          <DropdownMenuItem
            className="flex items-center gap-2 text-[13px] focus:bg-accent focus:text-white"
            onSelect={onCloseOtherTabs}
          >
            <X className="size-3.5 text-muted-foreground" />
            {t("tabs.closeOthers")}
          </DropdownMenuItem>
        )}
        {onClosePane && (
          <DropdownMenuItem
            className="flex items-center gap-2 text-[13px] focus:bg-accent focus:text-white"
            onSelect={onClosePane}
          >
            <X className="size-3.5 text-muted-foreground" />
            {t("tabs.closePane")}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          className="flex items-center gap-2 text-[13px] focus:bg-accent focus:text-white"
          onSelect={onCloseAllTabs}
        >
          <X className="size-3.5 text-muted-foreground" />
          {t("tabs.closeAll")}
        </DropdownMenuItem>
        {tabs.length > 0 && (
          <>
            <DropdownMenuSeparator className="bg-accent" />
            {tabs.map((tab) => (
              <DropdownMenuItem
                key={tab.key}
                className={cn(
                  "flex items-center gap-2 text-[13px] focus:bg-accent focus:text-white",
                  activeTabKey === tab.key && "bg-accent text-foreground",
                )}
                onSelect={() => onTabChange(tab.key)}
              >
                {hasTabIcon(tab) && (
                  <span className="flex size-4 items-center justify-center" aria-hidden="true">
                    <TabIcon tab={tab} />
                  </span>
                )}
                <span className="truncate">{tab.title}</span>
              </DropdownMenuItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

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

// Shared style for header toolbar icon buttons (sidebar toggles, dropdown,
// plus) — keeps a uniform 32×32 hit area, rounding and hover highlight.
export const HEADER_ICON_BTN =
  "flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground"

export interface TabItemProps {
  tab: HeaderTab
  paneId?: string
  isSelected: boolean
  /** The one tab of the strip that is in the Tab order; defaults to the selected one. */
  isTabStop?: boolean
  isPaneFocused?: boolean
  isUnsaved?: boolean
  showDivider?: boolean
  totalTabsInPane?: number
  onTabChange: (key: string) => void
  onTabClose: (key: string) => void
  onCloseOtherTabs?: (key: string) => void
  onCloseAllTabs?: () => void
  onSplitRight?: (key: string) => void
  onSplitDown?: (key: string) => void
  onClosePane?: () => void
}

/** The strip that holds the tabs of one pane. */
export function TabList({
  className,
  children,
}: {
  className?: string
  children: React.ReactNode
}) {
  const { t } = useTranslation()

  // Arrows, Home and End only move focus; Enter or Space on the focused tab activates it.
  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    const current = (e.target as HTMLElement).closest<HTMLElement>('[role="tab"]')
    if (!current || current !== e.target) return
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]'))
    const index = items.indexOf(current)
    if (index < 0) return
    let next: number
    if (e.key === "ArrowRight") next = (index + 1) % items.length
    else if (e.key === "ArrowLeft") next = (index - 1 + items.length) % items.length
    else if (e.key === "Home") next = 0
    else if (e.key === "End") next = items.length - 1
    else return
    e.preventDefault()
    items[next]?.focus()
  }

  return (
    <div
      role="tablist"
      aria-label={t("tabs.tabList")}
      onKeyDown={handleKeyDown}
      className={className}
    >
      {children}
    </div>
  )
}

export function TabItem({
  tab,
  paneId = "pane-root",
  isSelected,
  isTabStop = isSelected,
  isPaneFocused = true,
  isUnsaved,
  showDivider,
  totalTabsInPane = 1,
  onTabChange,
  onTabClose,
  onCloseOtherTabs,
  onCloseAllTabs,
  onSplitRight,
  onSplitDown,
  onClosePane,
}: TabItemProps) {
  const { t } = useTranslation()
  const [isHovered, setIsHovered] = React.useState(false)

  return (
    <motion.div
      key={tab.key}
      data-tab-item-key={tab.key}
      data-active-tab={isSelected || undefined}
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      // A closing tab folds its width away in the normal flow, so its neighbours slide over at
      // once and stay in the flow; nothing is lifted out with absolute positioning.
      exit={{
        opacity: 0,
        width: 0,
        minWidth: 0,
        paddingLeft: 0,
        paddingRight: 0,
        marginRight: -4,
        transition: motionTransitions.default,
      }}
      transition={motionTransitions.fast}
      role="tab"
      aria-selected={isSelected}
      tabIndex={isTabStop ? 0 : -1}
      onKeyDown={(e) => {
        // Keys pressed inside the tab (the close button) belong to that control.
        if (e.target !== e.currentTarget || e.defaultPrevented) return
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
        if (isEnterKey(e) || e.key === " ") {
          if (e.key === " " && isComposingKeyEvent(e)) return
          e.preventDefault()
          onTabChange(tab.key)
        } else if (e.key === "Delete" || e.key === "Backspace") {
          e.preventDefault()
          // Keep the keyboard place: focus the neighbour before this tab goes away.
          const items = Array.from(
            e.currentTarget
              .closest('[role="tablist"]')
              ?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [],
          )
          const index = items.indexOf(e.currentTarget)
          items[index + 1 < items.length ? index + 1 : index - 1]?.focus()
          onTabClose(tab.key)
        }
      }}
      onClick={() => onTabChange(tab.key)}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onPointerDown={(e) => {
        if (e.button === 0 && !(e.target as HTMLElement).closest("button")) {
          beginTabPointerDown({
            tabKey: tab.key,
            title: tab.title,
            sourcePaneId: paneId,
            startX: e.clientX,
            startY: e.clientY,
          })
        }
      }}
      onMouseDown={(e) => {
        if (e.button === 1) {
          e.preventDefault()
          onTabClose(tab.key)
        }
      }}
      title={tab.title}
      className={cn(
        "amby-tab-item group relative flex w-48 shrink min-w-10 cursor-pointer items-center justify-between self-center rounded-lg border px-2.5 text-sm select-none",
        isSelected
          ? "h-10 self-end text-foreground border-0"
          : "h-8 text-muted-foreground border-transparent hover:bg-accent/40 hover:text-foreground",
      )}
    >
      {isSelected && (
        <motion.div
          initial={{ scaleY: 0.35, opacity: 0.6 }}
          animate={{ scaleY: 1, opacity: 1 }}
          transition={motionTransition(motionTransitions.fast)}
          style={{ originY: 1 }}
          className={cn(
            "amby-active-tab-surface absolute inset-0 border",
            isPaneFocused ? "border-border/80" : "border-border/50",
          )}
        />
      )}
      {showDivider && !isHovered && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -right-[2.5px] inset-y-0 my-auto h-3.5 w-px bg-border/60 rounded-full"
        />
      )}
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div className="relative z-10 flex min-w-0 flex-1 items-center justify-between gap-1">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden pr-1">
              {isUnsaved && <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground" />}
              {hasTabIcon(tab) && (
                <span
                  className="flex size-4 shrink-0 items-center justify-center"
                  aria-hidden="true"
                >
                  <TabIcon tab={tab} />
                </span>
              )}
              <span className="min-w-0 flex-1 truncate">{tab.title}</span>
            </div>
            <motion.button
              type="button"
              title={t("tabs.closeTab")}
              aria-label={t("tabs.closeTab")}
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation()
                onTabClose(tab.key)
              }}
              className="relative z-10 flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground"
              whileTap={{ scale: 0.9 }}
              animate={{
                opacity: isSelected ? 1 : isHovered ? 1 : 0,
                scale: isSelected ? 1 : isHovered ? 1 : 0.8,
              }}
              transition={motionTransitions.fast}
              style={{
                pointerEvents: isSelected || isHovered ? "auto" : "none",
              }}
            >
              <X className="size-3.5" />
            </motion.button>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-52 border-border bg-popover text-foreground">
          {onSplitRight && (
            <ContextMenuItem onSelect={() => onSplitRight(tab.key)}>
              <Columns2 className="size-3.5 text-muted-foreground" />
              {t("tabs.splitRight")}
            </ContextMenuItem>
          )}
          {onSplitDown && (
            <ContextMenuItem onSelect={() => onSplitDown(tab.key)}>
              <Rows2 className="size-3.5 text-muted-foreground" />
              {t("tabs.splitDown")}
            </ContextMenuItem>
          )}
          {(onSplitRight || onSplitDown) && <ContextMenuSeparator />}
          <ContextMenuItem onSelect={() => onTabClose(tab.key)}>
            <X className="size-3.5 text-muted-foreground" />
            {t("tabs.closeTab")}
          </ContextMenuItem>
          {onCloseOtherTabs && totalTabsInPane > 1 && (
            <ContextMenuItem onSelect={() => onCloseOtherTabs(tab.key)}>
              <X className="size-3.5 text-muted-foreground" />
              {t("tabs.closeOthers")}
            </ContextMenuItem>
          )}
          {onClosePane && (
            <ContextMenuItem onSelect={onClosePane}>
              <X className="size-3.5 text-muted-foreground" />
              {t("tabs.closePane")}
            </ContextMenuItem>
          )}
          {onCloseAllTabs && (
            <ContextMenuItem onSelect={onCloseAllTabs}>
              <X className="size-3.5 text-muted-foreground" />
              {t("tabs.closeAll")}
            </ContextMenuItem>
          )}
        </ContextMenuContent>
      </ContextMenu>
    </motion.div>
  )
}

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
        <ContextMenuContent className="w-56 border-border bg-popover text-foreground">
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
    <motion.button
      type="button"
      onClick={onToggleLeftSidebar}
      onMouseDown={(e) => e.stopPropagation()}
      title={isLeftSidebarOpen ? t("tabs.closeLeftSidebar") : t("tabs.openLeftSidebar")}
      className={HEADER_ICON_BTN}
      whileTap={{ scale: 0.92 }}
      transition={motionTransitions.fast}
    >
      {isLeftSidebarOpen ? (
        <PanelLeftClose className="size-4" />
      ) : (
        <PanelLeftOpen className="size-4 text-foreground" />
      )}
    </motion.button>,
    "left",
    isLeftSidebarOpen,
    isLeftDockPinned,
    onToggleLeftSidebar,
    onSetLeftDockPinned,
  )

  const rightSidebarToggle = withVisibilityMenu(
    <motion.button
      type="button"
      onClick={onToggleRightSidebar}
      onMouseDown={(e) => e.stopPropagation()}
      title={isRightSidebarOpen ? t("tabs.closeRightSidebar") : t("tabs.openRightSidebar")}
      className={HEADER_ICON_BTN}
      whileTap={{ scale: 0.92 }}
      transition={motionTransitions.fast}
    >
      {isRightSidebarOpen ? (
        <PanelRightClose className="size-4" />
      ) : (
        <PanelRightOpen className="size-4 text-foreground" />
      )}
    </motion.button>,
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
          <motion.button
            type="button"
            title={t("tabs.tabMenu")}
            className={HEADER_ICON_BTN}
            whileTap={{ scale: 0.92 }}
            transition={motionTransitions.fast}
          >
            <ChevronDown className="size-4" />
          </motion.button>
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
      className={cn(
        "relative z-30 flex h-11 select-none items-stretch",
        hideCenterStrip ? "pointer-events-none bg-transparent" : "bg-background",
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
          className="pointer-events-auto w-[80px] shrink-0 bg-background"
          onMouseDown={handleDragStart}
        />
      ) : (
        <div
          data-sidebar-toggle-slot="left"
          className="pointer-events-auto flex shrink-0 items-center justify-center bg-background"
          style={{ width: ACTIVITY_BAR_WIDTH }}
          onMouseDown={handleDragStart}
        >
          {leftSidebarToggle}
        </div>
      )}

      {/* Workspace switcher (left panel header column, only when panel open) */}
      <motion.div
        className="pointer-events-auto flex shrink-0 items-center overflow-hidden bg-background"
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
              <motion.button
                type="button"
                title={t("filesPanel.create")}
                aria-label={t("filesPanel.create")}
                className={HEADER_ICON_BTN}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => {
                  usePanelSectionsStore.getState().requestCreate("dialog")
                }}
              >
                <SquarePen className="size-4" />
              </motion.button>
            </ContextMenuTrigger>
            <ContextMenuContent className="w-56 border-border bg-popover text-foreground">
              <ContextMenuItem
                className="flex items-center gap-2 text-[13px]"
                onSelect={() => usePanelSectionsStore.getState().requestCreate("note")}
              >
                <FileText className="size-3.5 text-muted-foreground" />
                {t("newItem.note")}
              </ContextMenuItem>
              {templatesEnabled && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-[13px]"
                  onSelect={() => usePanelSectionsStore.getState().requestCreate("template")}
                >
                  <Files className="size-3.5 text-muted-foreground" />
                  {t("newItem.template")}
                </ContextMenuItem>
              )}
              {openDaily && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-[13px]"
                  onSelect={() => usePanelSectionsStore.getState().requestCreate("daily")}
                >
                  <Calendar className="size-3.5 text-muted-foreground" />
                  {t("newItem.daily")}
                </ContextMenuItem>
              )}
              <ContextMenuSeparator />
              <ContextMenuItem
                className="flex items-center gap-2 text-[13px]"
                onSelect={() => usePanelSectionsStore.getState().requestCreate("folder")}
              >
                <FolderPlus className="size-3.5 text-muted-foreground" />
                {t("newItem.folder")}
              </ContextMenuItem>
              {canCreateCanvas && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-[13px]"
                  onSelect={() => usePanelSectionsStore.getState().requestCreate("canvas")}
                >
                  <LayoutGrid className="size-3.5 text-muted-foreground" />
                  {t("newItem.canvas")}
                </ContextMenuItem>
              )}
              {canCreateSketch && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-[13px]"
                  onSelect={() => usePanelSectionsStore.getState().requestCreate("sketch")}
                >
                  <PenLine className="size-3.5 text-muted-foreground" />
                  {t("newItem.sketch")}
                </ContextMenuItem>
              )}
              {canCreateDatabase && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-[13px]"
                  onSelect={() => usePanelSectionsStore.getState().requestCreate("database")}
                >
                  <Database className="size-3.5 text-muted-foreground" />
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
              <motion.button
                type="button"
                title={t("vaultPicker.vaults")}
                className="flex min-w-0 items-center gap-2 rounded px-2 py-1 text-left outline-none hover:bg-accent"
                onMouseDown={(e) => e.stopPropagation()}
                whileTap={{ scale: 0.98 }}
                transition={motionTransitions.fast}
              >
                <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block whitespace-nowrap text-[8px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                    {t("vaultPicker.workspaceLabel")}
                  </span>
                  <span className="block truncate text-sm font-medium text-foreground">
                    {vaultName ?? t("workspace.name")}
                  </span>
                </span>
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
              </motion.button>
            </WorkspacePicker>
          )}
        </div>
      </motion.div>

      {/* Editor area (flex-1). Tabs share the width and shrink with the window;
          the strip ends right where the view-controls cluster begins. */}
      {hideCenterStrip ? (
        <div className="pointer-events-none flex min-w-0 flex-1" />
      ) : (
        <div
          data-pane-tab-bar={paneId}
          // When the left dock is pinned, `--amby-edge-join` (driven by leftPanel.progress on the
          // workspace root) smoothly morphs the main surface's top-left corner and the first tab's
          // concave foot between rounded (panel closed, 0) and flush (panel open, 1).
          data-pane-edge-aligned={isLeftDockPinned && leftTreeWidth > 0 ? true : undefined}
          className="pointer-events-auto flex min-w-0 flex-1 items-center gap-1 pl-0 pr-1"
        >
          <TabList className="flex h-full min-w-0 max-w-full shrink items-center gap-1 overflow-hidden px-2 -mx-2">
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

          <motion.button
            type="button"
            title={t("tabs.newTab")}
            data-spotlight-origin="new-tab"
            onClick={onOpenPlusModal}
            className={HEADER_ICON_BTN}
            whileTap={{ scale: 0.92 }}
            transition={motionTransitions.fast}
          >
            <Plus className="size-4" />
          </motion.button>

          <div className="h-full flex-1 cursor-default" onMouseDown={handleEmptySpaceMouseDown} />
        </div>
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
        style={{ width: rightColumnWidth }}
        className="pointer-events-auto shrink-0 bg-background"
        onMouseDown={handleDragStart}
      />

      {/* macOS and Web: right panel toggle aligned with the right activity rail. */}
      {controlsSide !== "right" && rightPanelEnabled && (
        <div
          data-sidebar-toggle-slot="right"
          className="pointer-events-auto flex shrink-0 items-center justify-center bg-background"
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
            "amby-window-controls pointer-events-auto absolute right-0 top-0 z-20 flex h-11 items-center justify-end bg-background",
            rightPanelEnabled ? "w-48" : "w-36",
          )}
        >
          {rightPanelEnabled && (
            <div className="flex h-11 w-12 shrink-0 items-center justify-center">
              {rightSidebarToggle}
            </div>
          )}
          <button
            type="button"
            aria-label={t("settings.window.minimize")}
            onClick={() => isTauri() && getCurrentWindow().minimize()}
            className="amby-window-control"
          >
            <Minus className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={isMaximized ? t("settings.window.restore") : t("settings.window.maximize")}
            onClick={() => isTauri() && getCurrentWindow().toggleMaximize()}
            className="amby-window-control"
          >
            {isMaximized ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
          </button>
          <button
            type="button"
            aria-label={t("settings.window.close")}
            onClick={() => isTauri() && getCurrentWindow().close()}
            className="amby-window-control amby-window-control--close"
          >
            <X className="size-4" />
          </button>
        </div>
      )}
    </header>
  )
}
