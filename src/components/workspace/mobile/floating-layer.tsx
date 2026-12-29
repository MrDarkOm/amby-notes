import * as React from "react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { mobileTransition } from "@/lib/motion-config"

/**
 * The dimmed layer under floating pills and cards (menu, create, notices). A tap on the dim and
 * Escape (also Android Back) close it; focus returns to the button that opened it.
 */
export function FloatingLayer({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean
  title: string
  onClose: () => void
  children: React.ReactNode
}) {
  const reducedMotion = useReducedMotion()
  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          key={title}
          className="amby-mobile-float-backdrop z-dialog"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={mobileTransition("fast", reducedMotion)}
          onClick={(event) => {
            if (event.target === event.currentTarget) onClose()
          }}
        >
          <FloatingDialog title={title} onClose={onClose}>
            {children}
          </FloatingDialog>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}

function FloatingDialog({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: React.ReactNode
}) {
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    ref.current?.focus({ preventScroll: true })
    return () => opener?.focus({ preventScroll: true })
  }, [])
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      event.preventDefault()
      onClose()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [onClose])
  const reducedMotion = useReducedMotion()
  return (
    <motion.div
      initial={reducedMotion ? false : { y: 16 }}
      animate={{ y: 0 }}
      exit={reducedMotion ? undefined : { y: 16 }}
      transition={mobileTransition("std", reducedMotion)}
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="amby-mobile-float"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      {children}
    </motion.div>
  )
}
