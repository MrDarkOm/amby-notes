import { useRef, useState, type TouchEvent } from "react"
import { animate, useMotionValue, useReducedMotion } from "motion/react"
import { mobileTransition } from "@/lib/motion-config"
import type { Side } from "../panel-registry"

export function swipeSide(dx: number, dy: number): Side | null {
  if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(dy) * 1.5) return null
  return dx > 0 ? "left" : "right"
}

/**
 * Selected text keeps the gesture: its handles are dragged sideways. A selected picture or block has no
 * handles, and a photo stays selected after it is added, so it must not take the panels away.
 */
export function textIsSelected(): boolean {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed) return false
  const block = document.querySelector(".ProseMirror-selectednode")
  if (block && selection.containsNode(block, true)) return false
  return selection.toString() !== ""
}

// Velocity is signed towards the open position, in CSS pixels per millisecond.
export function settleOpen(progress: number, velocity: number, wasOpen: boolean) {
  if (Math.abs(velocity) >= 0.45) return velocity > 0
  return wasOpen ? progress > 0.68 : progress >= 0.32
}

type Drag = {
  id: number
  x: number
  y: number
  time: number
  lastX: number
  velocity: number
  side: Side | null
  initial: number
  width: number
  moving: boolean
  wasOpen: boolean
}

export function usePanelSwipe(available: (side: Side) => boolean, onStart: () => void) {
  const [side, setSide] = useState<Side | null>(null)
  const progress = useMotionValue(0)
  const reduced = useReducedMotion()
  const drag = useRef<Drag | null>(null)

  function settle(open: boolean) {
    progress.stop()
    animate(progress, open ? 1 : 0, {
      ...mobileTransition("sheet", reduced),
      onComplete: () => {
        if (!open) setSide(null)
      },
    })
  }
  function open(next: Side) {
    if (!available(next)) return
    onStart()
    setSide(next)
    settle(true)
  }
  function cancel() {
    const d = drag.current
    drag.current = null
    if (d?.moving) settle(d.wasOpen)
  }
  function start(event: TouchEvent) {
    cancel()
    const t = event.touches[0]
    if (event.touches.length !== 1 || t.clientX < 20 || t.clientX > window.innerWidth - 20) return
    if (
      event.target instanceof Element &&
      event.target.closest("[data-hscroll],pre,table,input,textarea,[role=slider],canvas,video")
    )
      return
    // Source wraps lines. Only reserve the gesture when CodeMirror really can pan.
    const source = event.target instanceof Element ? event.target.closest(".cm-scroller") : null
    if (source && source.scrollWidth > source.clientWidth + 1) return
    if (!side && textIsSelected()) return
    drag.current = {
      id: t.identifier,
      x: t.clientX,
      y: t.clientY,
      lastX: t.clientX,
      time: event.timeStamp,
      velocity: 0,
      side,
      wasOpen: !!side,
      initial: progress.get(),
      width: Math.min(window.innerWidth * 0.86, 320),
      moving: false,
    }
  }
  function move(event: TouchEvent) {
    const d = drag.current
    if (!d) return
    const t = event.changedTouches[0]
    if (!t || t.identifier !== d.id) return cancel()
    const dx = t.clientX - d.x,
      dy = t.clientY - d.y
    if (!d.moving) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return
      const direction = swipeSide(dx, dy)
      if (
        !direction ||
        direction === d.side ||
        (!d.side && (!available(direction) || textIsSelected()))
      )
        return cancel()
      progress.stop()
      d.initial = progress.get()
      if (!d.side) {
        d.side = direction
        onStart()
        setSide(direction)
      }
      d.moving = true
    }
    const sign = d.side === "left" ? 1 : -1
    const dt = event.timeStamp - d.time
    if (dt > 0 && (t.clientX !== d.lastX || dt > 80)) {
      d.velocity = (sign * (t.clientX - d.lastX)) / dt
      d.time = event.timeStamp
      d.lastX = t.clientX
    }
    progress.set(Math.min(1, Math.max(0, d.initial + (sign * dx) / d.width)))
  }
  function end(event: TouchEvent) {
    move(event)
    const d = drag.current
    drag.current = null
    if (d?.moving) settle(settleOpen(progress.get(), d.velocity, d.wasOpen))
  }
  return {
    side,
    progress,
    open,
    close: () => {
      drag.current = null
      settle(false)
    },
    handlers: { onTouchStart: start, onTouchMove: move, onTouchCancel: cancel, onTouchEnd: end },
  }
}
