import * as React from "react"
import { useActivityDnD } from "./use-activity-dnd"
import type { ActionContext, PanelId, Side } from "./panel-registry"
import type { ActivityButton } from "./panel-registry"
import { findButtonDef, firstViewOnSide } from "./panel-definitions"
import { canHideButton, setButtonHidden } from "./activity-buttons"
import { isTauri } from "@/lib/storage"
import { getCurrentWindow } from "@tauri-apps/api/window"
import {
  DEFAULT_PANEL_WIDTH,
  PANEL_WIDTH_MAX,
  PANEL_WIDTH_MIN,
  type DockPreferences,
  type WindowPreferences,
} from "./app-config"

const COMPACT_LAYOUT_MAX_WIDTH = 960
/** Below this width the right panel steps aside, so the editor keeps a readable column. */
const NARROW_LAYOUT_MAX_WIDTH = 1100

type LayoutMode = "wide" | "narrow" | "compact"

function layoutModeFor(width: number): LayoutMode {
  return width < COMPACT_LAYOUT_MAX_WIDTH
    ? "compact"
    : width < NARROW_LAYOUT_MAX_WIDTH
      ? "narrow"
      : "wide"
}

function currentLayoutMode(): LayoutMode {
  return typeof window === "undefined" ? "wide" : layoutModeFor(window.innerWidth)
}
const SIDEBAR_HIDE_DELAY_MS = 1000
const SIDEBAR_MENU_POLL_MS = 150
const OPEN_FLOATING_MENU_SELECTOR = [
  '[data-slot="context-menu-content"][data-state="open"]',
  '[data-slot="dropdown-menu-content"][data-state="open"]',
  '[data-slot="popover-content"][data-state="open"]',
  '[data-slot="select-content"][data-state="open"]',
  '[role="menu"][data-state="open"]',
].join(", ")

function hasOpenFloatingMenu(): boolean {
  if (typeof document === "undefined") return false
  return document.querySelector(OPEN_FLOATING_MENU_SELECTOR) !== null
}

function isPointerOverSidebarOverlay(
  side: Side,
  pointer: { x: number; y: number } | null,
): boolean {
  if (typeof document === "undefined") return false
  const overlay = document.querySelector(`.amby-sidebar-overlay--${side}`)
  if (!overlay) return false
  try {
    if (overlay.matches(":hover")) return true
  } catch {
    // Some test DOM environments do not implement :hover matching.
  }
  if (!pointer) return false
  const rect = overlay.getBoundingClientRect()
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    pointer.x >= rect.left &&
    pointer.x <= rect.right &&
    pointer.y >= rect.top &&
    pointer.y <= rect.bottom
  )
}

interface UseSidebarLayoutParams {
  activityButtons: ActivityButton[]
  setActivityButtons: React.Dispatch<React.SetStateAction<ActivityButton[]>>
  activeBySide: Record<Side, PanelId | null>
  setActiveBySide: React.Dispatch<React.SetStateAction<Record<Side, PanelId | null>>>
  /** Action handlers invoked when an activity-bar *action* button is clicked. */
  actionContext: ActionContext
  dockPrefs: DockPreferences
  onDockPrefsChange: (patch: Partial<DockPreferences>) => void
  windowPrefs: WindowPreferences
  onWindowPrefsChange: (patch: Partial<WindowPreferences>) => void
  /** The right dock is switched off in the settings: it is never visible or toggled. */
  rightPanelEnabled?: boolean
}

/**
 * Sidebar + activity-bar layout: open/closed state, panel widths, drag-resize,
 * focus mode, and the activity-bar button move/reorder/activate logic.
 *
 * Owns the panel layout state; the button *registry* (activityButtons /
 * activeBySide) lives in usePresets and is passed in so preset switching and
 * this hook stay in sync.
 */
export function useSidebarLayout({
  activityButtons,
  setActivityButtons,
  activeBySide,
  setActiveBySide,
  actionContext,
  dockPrefs,
  onDockPrefsChange,
  windowPrefs,
  onWindowPrefsChange,
  rightPanelEnabled = true,
}: UseSidebarLayoutParams) {
  // The first paint already fits the window: no panel opens and then steps aside.
  const [initialLayoutMode] = React.useState(currentLayoutMode)
  const [isLeftSidebarOpen, setIsLeftSidebarOpen] = React.useState(
    () => initialLayoutMode !== "compact",
  )
  const [isRightSidebarOpen, setIsRightSidebarOpen] = React.useState(
    () => initialLayoutMode === "wide",
  )
  // The panels have the same minimum/default width, but their current widths
  // and resize gestures are intentionally independent.
  const [leftWidth, setLeftWidth] = React.useState(windowPrefs.leftPanelWidth)
  const [rightWidth, setRightWidth] = React.useState(windowPrefs.rightPanelWidth)
  const [resizingSide, setResizingSide] = React.useState<Side | null>(null)
  const [isLeftSidebarHover, setIsLeftSidebarHover] = React.useState(false)
  const [isRightSidebarHover, setIsRightSidebarHover] = React.useState(false)
  const [isFocusMode, setIsFocusMode] = React.useState(false)
  const [focusShowLeft, setFocusShowLeft] = React.useState(false)
  const [focusShowRight, setFocusShowRight] = React.useState(false)
  const [focusShowTop, setFocusShowTop] = React.useState(false)
  const [isCompactLayout, setIsCompactLayout] = React.useState(
    () => typeof window !== "undefined" && window.innerWidth < COMPACT_LAYOUT_MAX_WIDTH,
  )
  const preFocusSidebars = React.useRef<{ left: boolean; right: boolean } | null>(null)
  const layoutModeRef = React.useRef<LayoutMode>(initialLayoutMode)
  // Panel state before the window got too narrow for it; restored when it grows back.
  const preCompactSidebars = React.useRef<{ left: boolean; right: boolean } | null>(
    initialLayoutMode === "wide" ? null : { left: true, right: true },
  )
  const sidebarOpenRef = React.useRef({ left: isLeftSidebarOpen, right: isRightSidebarOpen })
  sidebarOpenRef.current = { left: isLeftSidebarOpen, right: isRightSidebarOpen }
  const hideTimersRef = React.useRef<Record<Side, ReturnType<typeof setTimeout> | null>>({
    left: null,
    right: null,
  })
  const lastPointerRef = React.useRef<{ x: number; y: number } | null>(null)

  const clearHideTimer = React.useCallback((side: Side) => {
    const timer = hideTimersRef.current[side]
    if (timer) clearTimeout(timer)
    hideTimersRef.current[side] = null
  }, [])

  const trackUnpinnedPointer =
    (!dockPrefs.leftPinned && isLeftSidebarHover) || (!dockPrefs.rightPinned && isRightSidebarHover)

  React.useEffect(() => {
    if (!trackUnpinnedPointer || typeof window === "undefined") return
    const onPointerMove = (event: PointerEvent) => {
      lastPointerRef.current = { x: event.clientX, y: event.clientY }
    }
    window.addEventListener("pointermove", onPointerMove, { capture: true, passive: true })
    return () => window.removeEventListener("pointermove", onPointerMove, { capture: true })
  }, [trackUnpinnedPointer])

  React.useEffect(
    () => () => {
      clearHideTimer("left")
      clearHideTimer("right")
    },
    [clearHideTimer],
  )

  // The panel and header both read this variable, including inside Motion's calc().
  // Keep the live drag out of workspace state and commit the width on release.
  const setPanelWidthVariable = React.useCallback((side: "left" | "right", width: number) => {
    if (typeof document === "undefined") return
    document.documentElement.style.setProperty(`--amby-${side}-panel-width`, `${width}px`)
  }, [])

  React.useLayoutEffect(() => {
    setPanelWidthVariable("left", leftWidth)
  }, [leftWidth, setPanelWidthVariable])

  React.useLayoutEffect(() => {
    setPanelWidthVariable("right", rightWidth)
  }, [rightWidth, setPanelWidthVariable])

  React.useEffect(
    () => () => {
      if (typeof document === "undefined") return
      document.documentElement.style.removeProperty("--amby-left-panel-width")
      document.documentElement.style.removeProperty("--amby-right-panel-width")
    },
    [],
  )

  React.useEffect(() => {
    function updateLayoutMode() {
      const mode = layoutModeFor(window.innerWidth)
      setIsCompactLayout(mode === "compact")
      const previous = layoutModeRef.current
      layoutModeRef.current = mode
      if (mode === previous) return
      if (mode === "wide") {
        if (!preCompactSidebars.current) return
        setIsLeftSidebarOpen(preCompactSidebars.current.left)
        setIsRightSidebarOpen(preCompactSidebars.current.right)
        preCompactSidebars.current = null
        return
      }
      if (!preCompactSidebars.current) preCompactSidebars.current = { ...sidebarOpenRef.current }
      if (mode === "compact") {
        setIsLeftSidebarOpen(false)
        setIsRightSidebarOpen(false)
      } else {
        // Narrow: the left panel stays as the person had it, the right one steps aside.
        setIsLeftSidebarOpen(preCompactSidebars.current.left)
        setIsRightSidebarOpen(false)
      }
    }

    updateLayoutMode()
    window.addEventListener("resize", updateLayoutMode)
    return () => window.removeEventListener("resize", updateLayoutMode)
  }, [])

  const stopResize = React.useRef<(() => void) | null>(null)
  React.useEffect(() => () => stopResize.current?.(), [])

  function startResize(side: Side) {
    return (e: React.MouseEvent) => {
      if (e.button !== 0 || stopResize.current) return
      e.preventDefault()
      setResizingSide(side)
      const startX = e.clientX
      const startW = side === "left" ? leftWidth : rightWidth
      const setWidth = side === "left" ? setLeftWidth : setRightWidth
      const sign = side === "left" ? 1 : -1

      function nearEdge(x: number) {
        // 48px activity bar + 20px threshold inside the panel.
        return side === "left" ? x < 48 + 20 : x > window.innerWidth - 48 - 20
      }

      // Overriding the inherited variable only on these subtrees keeps WebKit
      // from recalculating styles across the entire document on every frame.
      const targets = document.querySelectorAll<HTMLElement>(`[data-panel-resize="${side}"]`)
      const property = `--amby-${side}-panel-width`
      let frame = 0
      let pendingW = startW
      let paintedW = startW

      function widthAt(x: number) {
        return Math.max(PANEL_WIDTH_MIN, Math.min(PANEL_WIDTH_MAX, startW + sign * (x - startX)))
      }

      function onMove(ev: MouseEvent) {
        pendingW = widthAt(ev.clientX)
        if (frame || pendingW === paintedW) return
        frame = requestAnimationFrame(() => {
          frame = 0
          if (pendingW === paintedW) return
          targets.forEach((element) => element.style.setProperty(property, `${pendingW}px`))
          paintedW = pendingW
        })
      }

      function stop() {
        stopResize.current = null
        window.removeEventListener("blur", cancel)
        window.removeEventListener("mousemove", onMove)
        window.removeEventListener("mouseup", onUp)
        if (frame) cancelAnimationFrame(frame)
        targets.forEach((element) => element.style.removeProperty(property))
      }

      function cancel() {
        stop()
        setResizingSide(null)
      }

      function onUp(ev: MouseEvent) {
        const collapse = nearEdge(ev.clientX)
        const width = collapse ? DEFAULT_PANEL_WIDTH : widthAt(ev.clientX)
        stop()
        setWidth(width)
        setResizingSide(null)
        onWindowPrefsChange({
          [side === "left" ? "leftPanelWidth" : "rightPanelWidth"]: width,
        })
        if (collapse) {
          if (side === "left") setIsLeftSidebarOpen(false)
          else setIsRightSidebarOpen(false)
        }
      }

      stopResize.current = stop
      window.addEventListener("blur", cancel)
      window.addEventListener("mousemove", onMove)
      window.addEventListener("mouseup", onUp)
    }
  }

  const handleEnterFocusMode = React.useCallback(async () => {
    preFocusSidebars.current = { left: isLeftSidebarOpen, right: isRightSidebarOpen }
    setIsLeftSidebarOpen(false)
    setIsRightSidebarOpen(false)
    setFocusShowTop(false)
    setIsFocusMode(true)
    if (isTauri())
      await getCurrentWindow()
        .setFullscreen(true)
        // The full-screen change is refused by the system: the focus mode works in the window.
        .catch(() => {})
  }, [isLeftSidebarOpen, isRightSidebarOpen])

  const handleExitFocusMode = React.useCallback(async () => {
    setIsFocusMode(false)
    setFocusShowLeft(false)
    setFocusShowRight(false)
    setFocusShowTop(false)
    if (preFocusSidebars.current) {
      setIsLeftSidebarOpen(preFocusSidebars.current.left)
      setIsRightSidebarOpen(preFocusSidebars.current.right)
      preFocusSidebars.current = null
    }
    if (isTauri())
      await getCurrentWindow()
        .setFullscreen(false)
        // The full-screen change is refused by the system: the window stays as it is.
        .catch(() => {})
  }, [])

  // Move a button to the opposite side (appended to that side's end).
  function moveButtonToSide(defId: string, targetSide: Side) {
    setActivityButtons((prev) => {
      const button = prev.find((b) => b.defId === defId)
      if (!button) return prev
      if (button.side === targetSide) return prev
      const movingKind = findButtonDef(defId)?.kind
      const targetOrders = prev
        .filter(
          (candidate) =>
            candidate.side === targetSide && findButtonDef(candidate.defId)?.kind === movingKind,
        )
        .map((candidate) => candidate.order)
      const nextOrder = targetOrders.length ? Math.max(...targetOrders) + 1 : 0
      return prev.map((b) => (b.defId === defId ? { ...b, side: targetSide, order: nextOrder } : b))
    })
    setActiveBySide((prev) => {
      const next = { ...prev }
      // If this view was active on its old side, fall back.
      const def = findButtonDef(defId)
      if (def?.kind === "view") {
        const otherSide: Side = targetSide === "left" ? "right" : "left"
        if (prev[otherSide] === defId) {
          const remaining = activityButtons
            .filter((b) => b.side === otherSide && b.defId !== defId)
            .sort((a, b) => a.order - b.order)
          const firstView = remaining.find((b) => findButtonDef(b.defId)?.kind === "view")
          next[otherSide] = (firstView?.defId as PanelId | undefined) ?? null
        }
        // Optionally make the moved view active on its new side.
        next[targetSide] = def.id
      }
      return next
    })
  }

  // Hide or show a button on its dock. A hidden view that was open on its side gives way
  // to the first view still shown there.
  function setDockButtonHidden(defId: string, hidden: boolean) {
    setActivityButtons((prev) => setButtonHidden(prev, defId, hidden))
    const button = activityButtons.find((candidate) => candidate.defId === defId)
    if (!hidden || !button || !canHideButton(defId)) return
    if (findButtonDef(defId)?.kind !== "view") return
    setActiveBySide((prev) =>
      prev[button.side] === defId
        ? {
            ...prev,
            [button.side]: firstViewOnSide(
              setButtonHidden(activityButtons, defId, true),
              button.side,
            ),
          }
        : prev,
    )
  }

  // Drop handler: place defId on `targetSide` before `beforeDefId` (or at end).
  function reorderButton(defId: string, targetSide: Side, beforeDefId: string | "__end__") {
    setActivityButtons((prev) => {
      const moving = prev.find((b) => b.defId === defId)
      if (!moving) return prev
      const movingKind = findButtonDef(defId)?.kind
      // Build the target-side list without the moving button, sorted by current order.
      const others = prev
        .filter(
          (button) =>
            button.side === targetSide &&
            button.defId !== defId &&
            findButtonDef(button.defId)?.kind === movingKind,
        )
        .sort((a, b) => a.order - b.order)
      let insertAt = others.length
      if (beforeDefId !== "__end__") {
        const idx = others.findIndex((b) => b.defId === beforeDefId)
        if (idx >= 0) insertAt = idx
      }
      const reorderedTarget = [
        ...others.slice(0, insertAt),
        { ...moving, side: targetSide },
        ...others.slice(insertAt),
      ].map((b, i) => ({ ...b, order: i }))
      const untouched = prev.filter(
        (button) =>
          button.defId !== defId &&
          !(button.side === targetSide && findButtonDef(button.defId)?.kind === movingKind),
      )
      return [...untouched, ...reorderedTarget]
    })
    // Cross-side fallback for active view
    const movingDef = findButtonDef(defId)
    if (movingDef?.kind === "view") {
      const oldSide: Side = activityButtons.find((b) => b.defId === defId)?.side ?? targetSide
      if (oldSide !== targetSide) {
        setActiveBySide((prev) => {
          const next = { ...prev }
          if (prev[oldSide] === defId) {
            const remaining = activityButtons
              .filter((b) => b.side === oldSide && b.defId !== defId)
              .sort((a, b) => a.order - b.order)
            const firstView = remaining.find((b) => findButtonDef(b.defId)?.kind === "view")
            next[oldSide] = (firstView?.defId as PanelId | undefined) ?? null
          }
          next[targetSide] = movingDef.id as PanelId
          return next
        })
      }
    }
  }

  const zoneForButton = React.useCallback(
    (defId: string): "view" | "action" => findButtonDef(defId)?.kind ?? "view",
    [],
  )
  const dnd = useActivityDnD({ onDrop: reorderButton, zoneForButton })
  const hideSidebarHoverNow = React.useCallback(
    (side: Side) => {
      clearHideTimer(side)
      if (side === "left") setIsLeftSidebarHover(false)
      else setIsRightSidebarHover(false)
    },
    [clearHideTimer],
  )

  const closeOtherSidebarIfCompact = React.useCallback(
    (side: Side) => {
      if (!isCompactLayout) return
      const otherSide: Side = side === "left" ? "right" : "left"
      if (otherSide === "left") setIsLeftSidebarOpen(false)
      else setIsRightSidebarOpen(false)
      hideSidebarHoverNow(otherSide)
    },
    [hideSidebarHoverNow, isCompactLayout],
  )

  const scheduleHideSidebarHover = React.useCallback(
    (side: Side, delayMs: number, sawOpenMenu: boolean) => {
      clearHideTimer(side)
      hideTimersRef.current[side] = setTimeout(() => {
        hideTimersRef.current[side] = null
        if (hasOpenFloatingMenu()) {
          // Portaled menus live outside the sidebar DOM and trigger mouseleave.
          // Keep the unpinned sidebar visible until the menu closes.
          scheduleHideSidebarHover(side, SIDEBAR_MENU_POLL_MS, true)
          return
        }
        if (isPointerOverSidebarOverlay(side, lastPointerRef.current)) {
          return
        }
        if (sawOpenMenu) {
          scheduleHideSidebarHover(side, SIDEBAR_HIDE_DELAY_MS, false)
          return
        }
        if (side === "left") setIsLeftSidebarHover(false)
        else setIsRightSidebarHover(false)
      }, delayMs)
    },
    [clearHideTimer],
  )

  const setSidebarHover = React.useCallback(
    (side: Side, hovering: boolean) => {
      clearHideTimer(side)
      if (hovering) {
        closeOtherSidebarIfCompact(side)
        if (side === "left") setIsLeftSidebarHover(true)
        else setIsRightSidebarHover(true)
        return
      }
      scheduleHideSidebarHover(side, SIDEBAR_HIDE_DELAY_MS, hasOpenFloatingMenu())
    },
    [clearHideTimer, closeOtherSidebarIfCompact, scheduleHideSidebarHover],
  )

  function handleActivate(defId: string) {
    const def = findButtonDef(defId)
    if (!def) return
    if (def.kind === "action") {
      def.invoke?.(actionContext)
      return
    }
    const button = activityButtons.find((b) => b.defId === defId)
    if (!button) return
    const side = button.side
    const isOpen = side === "left" ? isLeftSidebarOpen : isRightSidebarOpen
    const setOpen = side === "left" ? setIsLeftSidebarOpen : setIsRightSidebarOpen
    const isVisible =
      side === "left"
        ? isOpen && (dockPrefs.leftPinned || isLeftSidebarHover)
        : isOpen && (dockPrefs.rightPinned || isRightSidebarHover)
    // Click on already-active view collapses the panel.
    if (isVisible && activeBySide[side] === def.id) {
      setOpen(false)
      hideSidebarHoverNow(side)
      return
    }
    setActiveBySide((prev) => ({ ...prev, [side]: def.id }))
    closeOtherSidebarIfCompact(side)
    setOpen(true)
    if (!dockPrefs[side === "left" ? "leftPinned" : "rightPinned"]) {
      setSidebarHover(side, true)
    }
  }

  function activatePanelAnywhere(panelId: PanelId) {
    const button = activityButtons.find((b) => b.defId === panelId)
    if (!button) return
    closeOtherSidebarIfCompact(button.side)
    if (button.side === "left") setIsLeftSidebarOpen(true)
    else setIsRightSidebarOpen(true)
    // Focus mode shows its panels from the edges and does not look at the open state above.
    if (isFocusMode) (button.side === "left" ? setFocusShowLeft : setFocusShowRight)(true)
    if (!dockPrefs[button.side === "left" ? "leftPinned" : "rightPinned"])
      setSidebarHover(button.side, true)
    setActiveBySide((prev) => ({ ...prev, [button.side]: panelId }))
  }

  const isDockPinned = React.useCallback(
    (side: Side) => dockPrefs[side === "left" ? "leftPinned" : "rightPinned"],
    [dockPrefs],
  )

  const setDockPinned = React.useCallback(
    (side: Side, pinned: boolean) => {
      onDockPrefsChange({ [side === "left" ? "leftPinned" : "rightPinned"]: pinned })
      if (!pinned) {
        hideSidebarHoverNow(side)
      }
    },
    [hideSidebarHoverNow, onDockPrefsChange],
  )

  // An unpinned panel is edge-triggered even after the user explicitly hid it
  // from the context menu. `isSidebarOpen` remains the manual/header state,
  // while hover is the source of truth for the temporary overlay visibility.
  const isLeftSidebarVisible = isDockPinned("left") ? isLeftSidebarOpen : isLeftSidebarHover
  const isRightSidebarVisible =
    rightPanelEnabled && (isDockPinned("right") ? isRightSidebarOpen : isRightSidebarHover)

  const toggleSidebar = React.useCallback(
    (side: Side) => {
      if (side === "right" && !rightPanelEnabled) return
      const open = side === "left" ? isLeftSidebarOpen : isRightSidebarOpen
      const visible = side === "left" ? isLeftSidebarVisible : isRightSidebarVisible
      const pinned = isDockPinned(side)
      const setOpen = side === "left" ? setIsLeftSidebarOpen : setIsRightSidebarOpen
      if (!open || (!pinned && !visible)) {
        closeOtherSidebarIfCompact(side)
        setOpen(true)
        if (!pinned) setSidebarHover(side, true)
        return
      }
      setOpen(false)
      hideSidebarHoverNow(side)
    },
    [
      closeOtherSidebarIfCompact,
      isDockPinned,
      isLeftSidebarOpen,
      isLeftSidebarVisible,
      isRightSidebarOpen,
      isRightSidebarVisible,
      rightPanelEnabled,
      hideSidebarHoverNow,
      setSidebarHover,
    ],
  )

  return {
    isLeftSidebarOpen,
    setIsLeftSidebarOpen,
    isRightSidebarOpen,
    setIsRightSidebarOpen,
    isLeftSidebarVisible,
    isRightSidebarVisible,
    setSidebarHover,
    toggleSidebar,
    leftWidth,
    rightWidth,
    resizingSide,
    startResize,
    isFocusMode,
    isCompactLayout,
    focusShowLeft,
    setFocusShowLeft,
    focusShowRight,
    setFocusShowRight,
    focusShowTop,
    setFocusShowTop,
    handleEnterFocusMode,
    handleExitFocusMode,
    moveButtonToSide,
    setDockButtonHidden,
    dnd,
    handleActivate,
    activatePanelAnywhere,
    isDockPinned,
    setDockPinned,
  }
}
