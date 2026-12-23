import * as React from "react"
import {
  animate,
  type MotionValue,
  type Transition,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "motion/react"

import { motionTransitions } from "@/lib/motion-config"

/**
 * A length that goes from `closed` to `open` as the progress of a panel goes from 0 to 1. Motion
 * moves the progress; every width and offset that follows a panel (the panel, its overlay, the
 * header columns) is a `calc()` of it, written by Motion onto that element alone, so they move
 * together and nothing is animated by CSS. `closed` and `open` may change between renders (a
 * resize, a pin): the length is recomputed with them.
 */
export function usePanelLength(
  progress: MotionValue<number>,
  closed: string,
  open: string,
): MotionValue<string> {
  return useTransform(progress, (value) => panelLength(value, closed, open))
}

export function panelLength(value: number, closed: string, open: string): string {
  return `calc(${closed} + ${value} * (${open} - ${closed}))`
}

/**
 * A length that stays at `floor` while `value * open + offset` is smaller, and locks 1:1 to the
 * panel's moving edge as soon as it crosses `floor`. Prevents the header tab strip from drifting
 * ahead of or lagging behind the left panel during expand/collapse.
 */
export function useClampedPanelLength(
  progress: MotionValue<number>,
  floor: string,
  open: string,
  offset = "0px",
): MotionValue<string> {
  return useTransform(progress, (value) => panelClampedLength(value, floor, open, offset))
}

export function panelClampedLength(
  value: number,
  floor: string,
  open: string,
  offset = "0px",
): string {
  return offset === "0px"
    ? `max(${floor}, calc(${value} * ${open}))`
    : `max(${floor}, calc(${value} * ${open} + ${offset}))`
}

/** The progress given by the layout, or one that jumps with `open` when there is none. */
export function useEdgeProgress(
  given: MotionValue<number> | undefined,
  open: boolean,
): MotionValue<number> {
  const fallback = useMotionValue(open ? 1 : 0)
  React.useEffect(() => fallback.set(open ? 1 : 0), [fallback, open])
  return given ?? fallback
}

export interface PanelPresence {
  /** The panel is in the DOM: while open and while it slides away. */
  mounted: boolean
  /** Open and done moving: overflow clipping can be lifted for resize handles. */
  settled: boolean
  /** How far the panel is open, 0 to 1, moved by Motion. */
  progress: MotionValue<number>
}

/**
 * Drives a side panel's mount lifecycle and Motion progress (0 to 1) so the panel,
 * central stage, and header columns animate in lockstep.
 */
export function usePanelPresence(
  open: boolean,
  transition: Transition = motionTransitions.panel,
): PanelPresence {
  const reduced = useReducedMotion()
  const progress = useMotionValue(open ? 1 : 0)
  const [mounted, setMounted] = React.useState(open)
  const [settled, setSettled] = React.useState(open)

  React.useEffect(() => {
    const target = open ? 1 : 0
    if (progress.get() === target) {
      setMounted(open)
      setSettled(open)
      return
    }
    const needsMount = open && !mounted
    if (open) setMounted(true)
    setSettled(false)
    let live = true
    let rafId: number | null = null
    let controls: ReturnType<typeof animate> | null = null

    const start = () => {
      if (!live) return
      controls = animate(progress, target, reduced ? { duration: 0 } : transition)
      void controls.then(() => {
        if (!live) return
        if (open) setSettled(true)
        else setMounted(false)
      })
    }

    // When opening from unmounted, let React commit the panel at progress=0 before starting the
    // clock; otherwise a heavy sidebar mount consumes the entire animation duration before frame 1.
    if (needsMount && !reduced && typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(start)
    } else {
      start()
    }

    return () => {
      live = false
      if (rafId !== null) cancelAnimationFrame(rafId)
      controls?.stop()
    }
    // `mounted` is intentionally read only when `open` transitions so mounting does not restart.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, progress, reduced, transition])

  return { mounted, settled, progress }
}
