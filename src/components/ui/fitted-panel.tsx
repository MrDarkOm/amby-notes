import * as React from "react"
import { EDGE, fitVertically } from "./fit-vertically"

/** Calls `place` after every render of its owner, when the panel changes size and with the window. */
function usePlacement(place: (panel: HTMLElement) => void) {
  const ref = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const panel = ref.current
    if (!panel) return
    const update = () => place(panel)
    update()
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update)
    observer?.observe(panel)
    window.addEventListener("resize", update)
    return () => {
      observer?.disconnect()
      window.removeEventListener("resize", update)
    }
  })
  return ref
}

type PanelProps = Omit<React.ComponentProps<"div">, "ref" | "style">

/**
 * A panel hanging off its positioned parent (a toolbar, an icon): below it, or above it when there
 * is no room below. Taller than either side, it scrolls; it never leaves the window.
 */
export function AnchoredPanel({
  gap = 4,
  align = "start",
  ...props
}: PanelProps & { gap?: number; align?: "start" | "end" }) {
  const ref = usePlacement((panel) => {
    const anchor = panel.parentElement?.getBoundingClientRect()
    if (!anchor) return
    const { side, room } = fitVertically(anchor, panel.scrollHeight, gap, window.innerHeight)
    const width = panel.offsetWidth
    const wanted = align === "end" ? anchor.right - width : anchor.left
    const left = Math.max(EDGE, Math.min(wanted, window.innerWidth - EDGE - width))
    const scrolls = panel.scrollHeight > room && room > 0
    panel.dataset.side = side
    panel.style.top = side === "bottom" ? `calc(100% + ${gap}px)` : "auto"
    panel.style.bottom = side === "top" ? `calc(100% + ${gap}px)` : "auto"
    panel.style.left = `${left - anchor.left}px`
    panel.style.maxHeight = scrolls ? `${room}px` : ""
    panel.style.overflowY = scrolls ? "auto" : ""
  })
  return <div ref={ref} {...props} />
}

/** A menu opened at a point: its corner is at the point, on the side where the menu fits. */
export function PointPanel({ x, y, ...props }: PanelProps & { x: number; y: number }) {
  const ref = usePlacement((panel) => {
    const { side, room } = fitVertically(
      { top: y, bottom: y },
      panel.scrollHeight,
      0,
      window.innerHeight,
    )
    const height = Math.min(panel.scrollHeight, room)
    const scrolls = panel.scrollHeight > room && room > 0
    panel.dataset.side = side
    panel.style.left = `${Math.max(EDGE, Math.min(x, window.innerWidth - EDGE - panel.offsetWidth))}px`
    panel.style.top = `${side === "bottom" ? y : y - height}px`
    panel.style.maxHeight = scrolls ? `${room}px` : ""
    panel.style.overflowY = scrolls ? "auto" : ""
  })
  return <div ref={ref} {...props} />
}
