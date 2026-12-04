"use client"

import type * as React from "react"
import { motion } from "motion/react"

import { motionTransition, motionTransitions } from "@/lib/motion-config"
import type { StackDrag } from "./panel-section-frame"
import type { PanelSectionId } from "./panel-sections-store"

/**
 * The rows of a stack, each in its slot, the dragged one under the pointer. Rows move by `top`, not
 * by a transform: a layer of its own would draw their text without ClearType on Windows.
 * With `enterFromStart` the rows first stand where they were (`drag.from`) and gather into the stack.
 */
export function StackRows({
  order,
  rowHeight,
  drag,
  enterFromStart = false,
  renderRow,
}: {
  order: readonly PanelSectionId[]
  rowHeight: number
  drag: StackDrag | null
  enterFromStart?: boolean
  renderRow: (id: PanelSectionId, dragged: boolean) => React.ReactNode
}) {
  const shown = drag?.order ?? order
  const stackTop = drag?.stackTop ?? 0
  const height = drag?.rowHeight ?? rowHeight
  const settle = motionTransition(motionTransitions.reorder)
  return (
    <>
      {shown.map((id, index) => {
        const dragged = drag?.id === id
        const top = dragged ? drag.dragTop : stackTop + index * height
        const from = drag?.from[id]
        return (
          <motion.div
            key={id}
            data-stack-row={id}
            className={`absolute inset-x-0 ${dragged ? "z-10" : ""}`}
            style={{ height }}
            initial={enterFromStart && from !== undefined ? { top: from } : false}
            animate={{ top }}
            transition={dragged ? { duration: 0 } : settle}
          >
            {renderRow(id, dragged)}
          </motion.div>
        )
      })}
    </>
  )
}
