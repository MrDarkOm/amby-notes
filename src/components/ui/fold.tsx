import type * as React from "react"
import { AnimatePresence, motion } from "motion/react"
import { motionTransition, motionTransitions } from "@/lib/motion-config"

/**
 * A body that folds open and shut by its height. Only an open body is mounted. It moves by
 * height alone: opacity or transform would put it on a layer of its own, where Windows draws
 * text without ClearType and icons blur until the movement ends. Overflow is clipped only while it moves, so focus rings are not cut.
 */
export function Fold({
  open,
  children,
  className,
}: {
  open: boolean
  children: React.ReactNode
  className?: string
}) {
  const transition = motionTransition(motionTransitions.default)
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          key="fold"
          className={className}
          style={{ overflow: "hidden" }}
          initial={{ height: 0 }}
          animate={{ height: "auto", transitionEnd: { overflow: "visible" } }}
          exit={{ height: 0, overflow: "hidden" }}
          transition={transition}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  )
}
