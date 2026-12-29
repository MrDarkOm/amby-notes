"use client"

import { MotionIconButton } from "@/components/ui/icon-button"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { motion } from "motion/react"
import { Plus } from "lucide-react"
import { cn } from "@/lib/utils"
import { motionTransitions } from "@/lib/motion-config"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { isTauri } from "@/lib/storage"
import type { HeaderTab } from "@/lib/modules/host/editor-types"
import { PaneTabs } from "./tabs/pane-tabs"
import { TabsMenu } from "./tabs/tabs-menu"
import { TabsMenuButton } from "./tabs/tabs-menu-button"
import type { ActivePaneHoverTarget, ActiveTabDragState } from "./pane-dnd"
import { paneStyle, dividerStyle } from "./split-style"
import { useResizePreview } from "./use-resize-preview"
import { useTabsStore } from "./use-tabs-store"
import { computeSplitLayout, updateSplitRatio, type PaneNode } from "./split-tree"
import type { LayoutLeafItem, LayoutSplitDivider, PaneEdgeFlags } from "./split-tree"

const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform)

export interface PaneTabBarProps {
  paneId: string
  tabs: HeaderTab[]
  activeTabKey: string
  activeFileId?: string
  isPaneFocused: boolean
  unsavedFileIds?: Set<string>
  favorites?: Set<string>
  edges: PaneEdgeFlags
  isLeftSidebarOpen: boolean
  isLeftDockPinned: boolean
  isRightSidebarOpen: boolean
  isRightDockPinned: boolean
  rightPanelEnabled: boolean
  onFocusPane: () => void
  onTabChange: (tabKey: string) => void
  onTabClose: (tabKey: string) => void
  onCloseOtherTabs: (tabKey: string) => void
  onCloseAllTabs: () => void
  onClosePane: () => void
  onSplitRight: (tabKey?: string) => void
  onSplitDown: (tabKey?: string) => void
  onUnsplitAll: () => void
  onOpenPlusModal: () => void
  onToggleFavorite?: (fileId: string) => void
}

export function PaneTabBar({
  paneId,
  tabs,
  activeTabKey,
  activeFileId,
  isPaneFocused,
  unsavedFileIds,
  favorites,
  edges,
  isLeftSidebarOpen,
  isLeftDockPinned,
  isRightSidebarOpen,
  isRightDockPinned,
  rightPanelEnabled,
  onFocusPane,
  onTabChange,
  onTabClose,
  onCloseOtherTabs,
  onCloseAllTabs,
  onClosePane,
  onSplitRight,
  onSplitDown,
  onUnsplitAll,
  onOpenPlusModal,
  onToggleFavorite,
}: PaneTabBarProps) {
  const { t } = useTranslation()
  const lastClickTimeRef = React.useRef(0)
  const [tabsOverflow, setTabsOverflow] = React.useState(false)

  function handleEmptySpaceMouseDown(e: React.MouseEvent) {
    onFocusPane()
    if (!edges.top || e.button !== 0 || !isTauri()) return
    if ((e.target as HTMLElement).closest("button, a, input, select, [role='button']")) return
    e.preventDefault()
    const now = Date.now()
    const since = now - lastClickTimeRef.current
    lastClickTimeRef.current = now
    if (since < 300) {
      lastClickTimeRef.current = 0
      getCurrentWindow()
        .toggleMaximize()
        // Window gesture of the system: if it is refused nothing is lost and the person can repeat
        // it.
        .catch(() => {})
    } else {
      getCurrentWindow()
        .startDragging()
        // Window gesture of the system: if it is refused nothing is lost and the person can repeat
        // it.
        .catch(() => {})
    }
  }

  // Top-left and top-right panes share the top 44px row with the window's sidebar toggles / native controls
  const leftInsetClass =
    edges.top && edges.left
      ? isMac
        ? isLeftSidebarOpen && isLeftDockPinned
          ? ""
          : isLeftDockPinned
            ? "pl-[72px]"
            : "pl-28"
        : !isLeftDockPinned
          ? "pl-12"
          : ""
      : ""
  const rightInsetClass =
    edges.top && edges.right
      ? isMac
        ? rightPanelEnabled && !isRightDockPinned
          ? "pr-11"
          : ""
        : !(rightPanelEnabled && isRightSidebarOpen && isRightDockPinned)
          ? "pr-48"
          : ""
      : ""

  return (
    <div
      data-pane-tab-bar={paneId}
      data-pane-edge-aligned={!leftInsetClass || undefined}
      onPointerDown={onFocusPane}
      className={cn(
        "relative flex h-11 shrink-0 select-none items-center gap-1 overflow-hidden px-0",
        leftInsetClass,
        rightInsetClass,
      )}
    >
      <PaneTabs
        tabs={tabs}
        activeTabKey={activeTabKey}
        paneId={paneId}
        isPaneFocused={isPaneFocused}
        unsavedFileIds={unsavedFileIds}
        onOverflowChange={setTabsOverflow}
        onTabChange={onTabChange}
        onTabClose={onTabClose}
        onCloseOtherTabs={onCloseOtherTabs}
        onCloseAllTabs={onCloseAllTabs}
        onClosePane={onClosePane}
        onSplitRight={onSplitRight}
        onSplitDown={onSplitDown}
      />

      <MotionIconButton
        // The full strip must not squeeze it.
        className="shrink-0"
        size="icon-sm"
        label={t("tabs.newTab")}
        data-spotlight-origin={isPaneFocused ? "new-tab" : undefined}
        onClick={(e) => {
          e.stopPropagation()
          onFocusPane()
          onOpenPlusModal()
        }}

        whileTap={{ scale: 0.92 }}
        transition={motionTransitions.fast}
      >
        <Plus className="size-4" />
      </MotionIconButton>

      <div className="h-full flex-1 cursor-default" onMouseDown={handleEmptySpaceMouseDown} />

      <div className="flex shrink-0 items-center gap-0.5">
        <TabsMenu
          trigger={<TabsMenuButton count={tabsOverflow ? tabs.length : undefined} />}
          tabs={tabs}
          activeTabKey={activeTabKey}
          activeFileId={activeFileId}
          favorites={favorites}
          onTabChange={onTabChange}
          onTabClose={onTabClose}
          onToggleFavorite={onToggleFavorite}
          onCloseOtherTabs={activeTabKey ? () => onCloseOtherTabs(activeTabKey) : undefined}
          onClosePane={onClosePane}
          onCloseAllTabs={onCloseAllTabs}
          onSplitRight={() => onSplitRight(activeTabKey)}
          onSplitDown={() => onSplitDown(activeTabKey)}
          onUnsplitAll={onUnsplitAll}
        />
      </div>
    </div>
  )
}

export function SplitResizeHandle({
  divider,
  containerRef,
  onResize,
}: {
  divider: LayoutSplitDivider
  containerRef: React.RefObject<HTMLElement | null>
  onResize: (splitId: string, ratio: number) => void
}) {
  const { begin, resizing } = useResizePreview()
  const isHorizontal = divider.direction === "horizontal"
  function handlePointerDown(e: React.PointerEvent) {
    const container = containerRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    const parent = divider.parentRect
    const origin = isHorizontal
      ? rect.left + (rect.width * parent.x) / 100
      : rect.top + (rect.height * parent.y) / 100
    const size = isHorizontal ? (rect.width * parent.w) / 100 : (rect.height * parent.h) / 100
    if (size <= 0) return
    const ratio = (position: number) => (position - origin) / size
    // Reuse the split tree geometry for nested panes. Keep the editors mounted
    // and avoid publishing intermediate ratios to every workspace subscriber.
    const panes = new Map(
      Array.from(container.querySelectorAll<HTMLElement>(":scope > [data-pane-id]"), (el) => [
        el.dataset.paneId,
        el,
      ]),
    )
    const handles = new Map(
      Array.from(container.querySelectorAll<HTMLElement>(":scope > [data-split-id]"), (el) => [
        el.dataset.splitId,
        el,
      ]),
    )
    function paint(root: PaneNode) {
      const layout = computeSplitLayout(root)
      for (const { leaf, rect } of layout.leaves) {
        const pane = panes.get(leaf.id)
        if (pane) Object.assign(pane.style, paneStyle(rect))
      }
      for (const item of layout.dividers) {
        const handle = handles.get(item.splitId)
        if (handle) Object.assign(handle.style, dividerStyle(item))
      }
    }
    begin(e, {
      axis: isHorizontal ? "x" : "y",
      preview: (position) =>
        paint(updateSplitRatio(useTabsStore.getState().rootPane, divider.splitId, ratio(position))),
      restore: () => paint(useTabsStore.getState().rootPane),
      commit: (position) => onResize(divider.splitId, ratio(position)),
    })
  }

  return (
    <div
      role="separator"
      aria-orientation={isHorizontal ? "vertical" : "horizontal"}
      data-resizing={resizing ? "true" : undefined}
      onPointerDown={handlePointerDown}
      onDoubleClick={() => onResize(divider.splitId, 0.5)}
      data-split-id={divider.splitId}
      style={dividerStyle(divider)}
      className={cn(
        "amby-resize-handle absolute z-30 flex items-center justify-center",
        isHorizontal ? "cursor-col-resize" : "cursor-row-resize",
      )}
    >
      <div
        className={cn("amby-resize-handle-line", isHorizontal ? "h-full w-0.5" : "h-0.5 w-full")}
      />
    </div>
  )
}

/**
 * Where the insertion line goes while a tab is dragged over a tab strip: in the gap before the
 * tab at `tabIndex` (after the last one when the index is past the end). Null when the drop
 * would leave the dragged tab where it is, so the line only shows for a real move.
 */
function tabSlotLine(
  target: ActivePaneHoverTarget,
  drag: ActiveTabDragState,
): { left: number; top: number; height: number } | null {
  const bar = document.querySelector<HTMLElement>(
    `[data-pane-tab-bar="${CSS.escape(target.paneId)}"]`,
  )
  if (!bar) return null
  const tabEls = Array.from(bar.querySelectorAll<HTMLElement>("[data-tab-item-key]"))
  if (tabEls.length === 0) return null
  const slot = Math.max(0, Math.min(tabEls.length, target.tabIndex ?? tabEls.length))
  const from = tabEls.findIndex((el) => el.dataset.tabItemKey === drag.tabKey)
  if (from !== -1 && (slot === from || slot === from + 1)) return null

  const before = tabEls[slot]?.getBoundingClientRect()
  const last = tabEls[tabEls.length - 1].getBoundingClientRect()
  // A slot beside a tab that is scrolled out of the strip is marked at the strip's edge.
  const strip = (tabEls[slot] ?? tabEls[tabEls.length - 1])
    .closest('[role="tablist"]')
    ?.getBoundingClientRect()
  const gap = before ? before.left - 3 : last.right + 1
  const left = strip ? Math.min(Math.max(gap, strip.left), strip.right) : gap
  const rect = before ?? last
  return { left, top: rect.top + 4, height: rect.height - 8 }
}

export function PaneDropOverlay({
  hoverTarget,
  leaves,
  tabDrag,
}: {
  hoverTarget: ActivePaneHoverTarget | null
  leaves: LayoutLeafItem[]
  tabDrag: ActiveTabDragState | null
}) {
  const targetLeaf = hoverTarget ? leaves.find((l) => l.leaf.id === hoverTarget.paneId) : null

  let previewRect: { left: string; top: string; width: string; height: string } | null = null
  if (targetLeaf && hoverTarget) {
    const { x, y, w, h } = targetLeaf.rect
    switch (hoverTarget.zone) {
      case "left":
        previewRect = { left: `${x}%`, top: `${y}%`, width: `${w / 2}%`, height: `${h}%` }
        break
      case "right":
        previewRect = {
          left: `${x + w / 2}%`,
          top: `${y}%`,
          width: `${w / 2}%`,
          height: `${h}%`,
        }
        break
      case "top":
        previewRect = { left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h / 2}%` }
        break
      case "bottom":
        previewRect = {
          left: `${x}%`,
          top: `${y + h / 2}%`,
          width: `${w}%`,
          height: `${h / 2}%`,
        }
        break
      case "center":
        previewRect = { left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%` }
        break
      case "tabbar":
        // Dropping on the tab strip is a reorder: a line marks the slot instead (below).
        break
    }
  }

  const slotLine =
    tabDrag?.active && hoverTarget?.zone === "tabbar" ? tabSlotLine(hoverTarget, tabDrag) : null

  return (
    <>
      {previewRect && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, ...previewRect }}
          transition={motionTransitions.fast}
          style={previewRect}
          className="pointer-events-none absolute z-sticky p-1.5"
        >
          <div className="h-full w-full rounded-xl border-2 border-accent/60 bg-accent/15 backdrop-blur-[1px]" />
        </motion.div>
      )}
      {slotLine && (
        <div
          aria-hidden="true"
          style={slotLine}
          className="pointer-events-none fixed z-drag w-0.5 rounded-full bg-accent"
        />
      )}
      {tabDrag?.active && (
        <motion.div
          style={{
            left: 12,
            top: 12,
            x: tabDrag.ghostX,
            y: tabDrag.ghostY,
          }}
          className="pointer-events-none fixed z-drag flex max-w-52 items-center gap-1.5 rounded-lg border border-line bg-surface-overlay/95 px-3 py-1.5 text-xs font-medium text-fg shadow-4 backdrop-blur-xs"
        >
          <span className="truncate">{tabDrag.title}</span>
        </motion.div>
      )}
    </>
  )
}
