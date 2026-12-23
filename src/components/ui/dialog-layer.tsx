"use client"

import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { motion } from "motion/react"
import { useDialogFocus } from "@/lib/use-dialog-focus"
import { cn } from "@/lib/utils"
import { dialogOverlayClassName } from "./dialog-styles"

import type { DialogLayerProps } from "@amby/plugin-api"

/**
 * In-place modal for editors whose own popups render into other portal targets.
 * Keep Tab in the frame and leave those external popup targets operable.
 */
export function DialogLayer({ label, closing, onDismiss, children, className }: DialogLayerProps) {
  const panelRef = React.useRef<HTMLElement>(null)
  useDialogFocus(panelRef, true)

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !closing) onDismiss()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [closing, onDismiss])

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: closing ? 0 : 1 }}
      transition={{ duration: closing ? 0.15 : 0.17, ease: closing ? "easeIn" : "easeOut" }}
      data-slot="dialog-overlay"
      data-closing={closing ? "true" : undefined}
      className={cn(dialogOverlayClassName, className)}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !closing) onDismiss()
      }}
    >
      <Slot ref={panelRef} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        {children}
      </Slot>
    </motion.div>
  )
}
