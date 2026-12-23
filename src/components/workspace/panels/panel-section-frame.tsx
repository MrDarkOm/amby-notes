"use client"

import * as React from "react"
import type { PanelSectionId } from "./panel-sections-store"

/**
 * What a section heading of the file panel gets from the list it stands in: a drag by the heading
 * itself, and the panel's settings on a right click. A heading outside that list has neither.
 */
export interface PanelSectionFrame {
  id: PanelSectionId
  /** Starts dragging the section by its heading; absent when there is nowhere to move it. */
  onDragStart?: (event: React.PointerEvent<HTMLElement>) => void
  onOpenSettings?: () => void
}

export const PanelSectionFrameContext = React.createContext<PanelSectionFrame | null>(null)

export function usePanelSectionFrame() {
  return React.useContext(PanelSectionFrameContext)
}

/** How far the pointer moves before a press becomes a drag (a press alone stays a click). */
const DRAG_THRESHOLD = 4

/** A drag through a stack of rows of one height, each standing in a slot. */
export interface StackDrag {
  id: PanelSectionId
  /** The order the rows take now, the dragged one in the slot under the pointer. */
  order: PanelSectionId[]
  /** The dragged row's top, relative to the stack's container. */
  dragTop: number
  /** The top of the first slot, relative to the container. */
  stackTop: number
  rowHeight: number
  /** Where each row stood when the drag began, relative to the container: the rows move from there. */
  from: Partial<Record<PanelSectionId, number>>
}

export interface StackDragStart {
  id: PanelSectionId
  items: readonly PanelSectionId[]
  event: React.PointerEvent<HTMLElement>
  container: HTMLElement
  /** The row being dragged, measured for its height and where it was taken. */
  row: HTMLElement
  from?: Partial<Record<PanelSectionId, number>>
  /**
   * The first slot's top given where the dragged row stood: by default the rows start at the
   * container's top. Clamped so the stack stays inside the container.
   */
  stackTopFor?: (rowTop: number, index: number, rowHeight: number) => number
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

/**
 * Moving rows of a stack with the pointer. The dragged row follows the pointer; the others make
 * room in their slots. Release keeps the order (`onCommit`), Escape puts it back, and the click
 * that ends a drag does not reach the row as a click.
 */
export function useStackDrag(onCommit: (order: PanelSectionId[]) => void) {
  const [drag, setDrag] = React.useState<StackDrag | null>(null)
  const endRef = React.useRef<((commit: boolean) => void) | null>(null)
  const commitRef = React.useRef(onCommit)
  React.useLayoutEffect(() => {
    commitRef.current = onCommit
  })
  React.useEffect(() => () => endRef.current?.(false), [])

  const begin = React.useCallback((start: StackDragStart) => {
    const { event, id, items, container } = start
    if (event.button !== 0 || items.length < 2 || endRef.current) return
    // No text selection while dragging. The click of a press that never moved still happens.
    event.preventDefault()
    const startY = event.clientY
    const rowRect = start.row.getBoundingClientRect()
    const grabOffset = startY - rowRect.top
    const rowHeight = rowRect.height || 24
    const count = items.length
    let current: StackDrag | null = null
    let previousCursor = ""

    const onMove = (move: PointerEvent) => {
      const containerTop = container.getBoundingClientRect().top
      if (!current) {
        if (Math.abs(move.clientY - startY) < DRAG_THRESHOLD) return
        const rowTop = rowRect.top - containerTop
        const index = items.indexOf(id)
        const maxStackTop = Math.max(0, container.clientHeight - count * rowHeight)
        const stackTop = clamp(start.stackTopFor?.(rowTop, index, rowHeight) ?? 0, 0, maxStackTop)
        current = {
          id,
          order: [...items],
          dragTop: rowTop,
          stackTop,
          rowHeight,
          from: start.from ?? {},
        }
        previousCursor = document.body.style.cursor
        document.body.style.cursor = "grabbing"
      }
      const { stackTop } = current
      const dragTop = clamp(
        move.clientY - containerTop - grabOffset,
        stackTop - rowHeight / 2,
        stackTop + (count - 1) * rowHeight + rowHeight / 2,
      )
      const index = clamp(Math.round((dragTop - stackTop) / rowHeight), 0, count - 1)
      const order = current.order.filter((entry) => entry !== id)
      order.splice(index, 0, id)
      current = { ...current, order, dragTop }
      setDrag(current)
    }
    const onKey = (key: KeyboardEvent) => {
      if (key.key !== "Escape") return
      key.preventDefault()
      key.stopPropagation()
      end(false)
    }
    const onUp = () => end(true)
    const onCancel = () => end(false)
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onCancel)
    window.addEventListener("keydown", onKey, true)

    function end(commit: boolean) {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onCancel)
      window.removeEventListener("keydown", onKey, true)
      endRef.current = null
      if (!current) return
      const { order } = current
      if (commit && order.some((entry, index) => entry !== items[index])) {
        commitRef.current(order)
      }
      setDrag(null)
      document.body.style.cursor = previousCursor
      // The release of a drag is not a click on the row it ends over.
      const swallow = (click: MouseEvent) => {
        click.stopPropagation()
        click.preventDefault()
      }
      window.addEventListener("click", swallow, true)
      setTimeout(() => window.removeEventListener("click", swallow, true), 0)
    }
    endRef.current = end
  }, [])

  return { drag, begin }
}
