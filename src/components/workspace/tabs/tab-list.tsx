import * as React from "react"
import { useTranslation } from "react-i18next"
import { motion } from "motion/react"
import { cn } from "@/lib/utils"

/** Kept free beside the selected tab: its feet, and the faded edge of a strip with more tabs. */
const REVEAL_ROOM = 20

/** Scrolls the strip, only as far as needed, so the selected tab is completely inside it. */
function revealSelectedTab(list: HTMLElement) {
  const tab = list.querySelector<HTMLElement>(
    '[role="tab"][aria-selected="true"]:not([data-closing])',
  )
  if (!tab) return
  // Offsets, not client rects: a tab that is opening is scaled down for a moment.
  const start = tab.offsetLeft - REVEAL_ROOM
  const end = tab.offsetLeft + tab.offsetWidth + REVEAL_ROOM
  if (end > list.scrollLeft + list.clientWidth) list.scrollLeft = end - list.clientWidth
  // Last, so that in a strip narrower than the tab its start wins.
  if (start < list.scrollLeft) list.scrollLeft = start
}

/**
 * Keeps the selected tab in view when the selection, the set of tabs or any size changes. A
 * scroll made by hand is left alone until then.
 */
function useSelectedTabInView(ref: React.RefObject<HTMLDivElement | null>) {
  React.useLayoutEffect(() => {
    const list = ref.current
    if (!list) return
    const reveal = () => revealSelectedTab(list)
    const sizes = new ResizeObserver(reveal)
    const watchSizes = () => {
      for (const element of [list, ...list.children]) sizes.observe(element)
    }
    const changes = new MutationObserver((records) => {
      // Changes inside a tab (its title, the unsaved mark) do not move the selection.
      if (!records.some((record) => record.type === "attributes" || record.target === list)) return
      watchSizes()
      reveal()
    })
    changes.observe(list, { childList: true, subtree: true, attributeFilter: ["aria-selected"] })
    watchSizes()
    reveal()
    return () => {
      sizes.disconnect()
      changes.disconnect()
    }
  }, [ref])
}

/**
 * Marks the edges tabs are hidden past, for the theme to fade them, and tells when tabs are
 * hidden at all. Written to the element: scrolling must not render the strip.
 */
function useHiddenTabs(
  ref: React.RefObject<HTMLDivElement | null>,
  onOverflowChange?: (overflowing: boolean) => void,
) {
  const report = React.useRef(onOverflowChange)
  React.useLayoutEffect(() => {
    report.current = onOverflowChange
  }, [onOverflowChange])
  React.useLayoutEffect(() => {
    const list = ref.current
    if (!list) return
    const update = () => {
      // Offsets, not `scrollWidth`: the surface of the active tab may still be sliding outside.
      const last = list.lastElementChild as HTMLElement | null
      const end = last ? last.offsetLeft + last.offsetWidth : 0
      const hidden =
        end + (Number.parseFloat(getComputedStyle(list).paddingRight) || 0) - list.clientWidth
      list.toggleAttribute("data-fade-start", hidden > 1 && list.scrollLeft > 1)
      list.toggleAttribute("data-fade-end", hidden > 1 && list.scrollLeft < hidden - 1)
      report.current?.(hidden > 1)
    }
    const sizes = new ResizeObserver(update)
    const watchSizes = () => {
      for (const element of [list, ...list.children]) sizes.observe(element)
      update()
    }
    const changes = new MutationObserver(watchSizes)
    changes.observe(list, { childList: true })
    list.addEventListener("scroll", update, { passive: true })
    watchSizes()
    return () => {
      sizes.disconnect()
      changes.disconnect()
      list.removeEventListener("scroll", update)
    }
  }, [ref])
}

/** A mouse wheel has no sideways axis, so its turn scrolls the strip. A trackpad already does. */
function scrollTabsWithWheel(e: React.WheelEvent<HTMLDivElement>) {
  if (e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
  const lineHeight = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1
  e.currentTarget.scrollLeft += e.deltaY * lineHeight
}

/**
 * A strip of tabs: a pane has one, and one more before it while it has pinned tabs. When they do not fit at their smallest width it
 * scrolls sideways, without a scrollbar.
 */
export function TabList({
  label,
  className,
  afterPinned,
  onOverflowChange,
  children,
}: {
  label?: string
  className?: string
  /** The pinned tabs stand before this strip. */
  afterPinned?: boolean
  onOverflowChange?: (overflowing: boolean) => void
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  const listRef = React.useRef<HTMLDivElement>(null)
  useSelectedTabInView(listRef)
  useHiddenTabs(listRef, onOverflowChange)

  // Arrows, Home and End only move focus; Enter or Space on the focused tab activates it.
  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    const current = (e.target as HTMLElement).closest<HTMLElement>('[role="tab"]')
    if (!current || current !== e.target) return
    // The pinned tabs and the others are one row for the keyboard.
    const row = e.currentTarget.closest("[data-pane-tab-bar]") ?? e.currentTarget
    const items = Array.from(row.querySelectorAll<HTMLElement>('[role="tab"]'))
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
    <motion.div
      ref={listRef}
      // Tells Motion to allow for the scroll offset when it slides the active surface.
      layoutScroll
      role="tablist"
      aria-label={label ?? t("tabs.tabList")}
      data-after-pinned={afterPinned || undefined}
      onKeyDown={handleKeyDown}
      onWheel={scrollTabsWithWheel}
      // How it scrolls is in the window chrome theme, which owns the overflow of this row.
      className={cn("relative", className)}
    >
      {children}
    </motion.div>
  )
}
