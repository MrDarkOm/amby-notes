import * as React from "react"
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion } from "motion/react"
import { mobileTransition } from "@/lib/motion-config"

export interface MobileSheetProps {
  open: boolean
  title: string
  onClose: () => void
  footer?: React.ReactNode
  children: React.ReactNode
}

/**
 * Accessible mobile bottom sheet: backdrop click and Escape dismiss, restores focus to the
 * trigger that opened it, and respects reduced motion.
 */
export function MobileSheet({ open, title, onClose, footer, children }: MobileSheetProps) {
  const reducedMotion = useReducedMotion()
  const sheetRef = React.useRef<HTMLDivElement>(null)
  const y = useMotionValue(0)
  React.useLayoutEffect(() => {
    const sheet = sheetRef.current
    if (!sheet || !open) return
    y.jump(0)
    let start: Touch | null = null
    let dragging = false
    let time = 0
    function reset() {
      start = null
      dragging = false
      animate(y, 0, mobileTransition("sheet", reducedMotion))
    }
    function down(event: TouchEvent) {
      if (event.touches.length !== 1) {
        reset()
        return
      }
      const body =
        event.target instanceof Element ? event.target.closest(".amby-mobile-sheet-body") : null
      if (body && body.scrollTop > 0) return
      start = event.touches[0]
      time = event.timeStamp
    }
    function move(event: TouchEvent) {
      if (!start) return
      const touch = event.touches[0]
      if (!touch || touch.identifier !== start.identifier) return reset()
      const distance = touch.clientY - start.clientY
      if (!dragging) {
        if (Math.max(Math.abs(distance), Math.abs(touch.clientX - start.clientX)) < 5) return
        if (distance <= Math.abs(touch.clientX - start.clientX) || !event.cancelable) {
          start = null
          return
        }
        dragging = true
        y.stop()
      }
      if (event.cancelable) event.preventDefault()
      y.set(Math.max(0, distance))
    }
    function up(event: TouchEvent) {
      start = null
      if (!dragging) return
      dragging = false
      const distance = y.get()
      if (
        distance > Math.min(120, (sheetRef.current?.offsetHeight ?? 300) * 0.3) ||
        (distance > 30 && distance / Math.max(1, event.timeStamp - time) > 0.55)
      )
        onClose()
      else reset()
    }
    sheet.addEventListener("touchstart", down, { passive: true })
    sheet.addEventListener("touchmove", move, { passive: false })
    sheet.addEventListener("touchend", up)
    sheet.addEventListener("touchcancel", reset)
    return () => {
      sheet.removeEventListener("touchstart", down)
      sheet.removeEventListener("touchmove", move)
      sheet.removeEventListener("touchend", up)
      sheet.removeEventListener("touchcancel", reset)
    }
  }, [open, onClose, reducedMotion, y])
  const returnFocusRef = React.useRef<HTMLElement | null>(null)

  React.useEffect(() => {
    if (!open) return
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const raf = window.requestAnimationFrame(() => {
      sheetRef.current?.focus({ preventScroll: true })
    })
    const onKeyDown = (event: KeyboardEvent) => {
      // A dialog or menu above the sheet already took this Escape (or Android Back).
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => {
      window.cancelAnimationFrame(raf)
      window.removeEventListener("keydown", onKeyDown)
      returnFocusRef.current?.focus({ preventScroll: true })
      returnFocusRef.current = null
    }
  }, [open, onClose])

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="amby-mobile-sheet-backdrop z-dialog"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={mobileTransition("sheet", reducedMotion)}
          onClick={(event) => {
            if (event.target === event.currentTarget) onClose()
          }}
        >
          <motion.div
            ref={sheetRef}
            tabIndex={-1}
            style={{ y }}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className="amby-mobile-sheet"
            initial={reducedMotion ? { opacity: 0 } : { y: "100%", opacity: 1 }}
            animate={reducedMotion ? { opacity: 1 } : { y: 0, opacity: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { y: "100%", opacity: 1 }}
            transition={mobileTransition("sheet", reducedMotion)}
          >
            <div className="amby-mobile-sheet-handle" aria-hidden="true" />
            <div className="amby-mobile-sheet-body">{children}</div>
            {footer ?? null}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}
