import type { Transition } from "motion/react"

export const motionTransitions = {
  instant: { duration: 0.01 },
  fast: { duration: 0.08, ease: [0.2, 0, 0, 1] },
  default: { duration: 0.12, ease: [0.2, 0, 0, 1] },
  enter: { duration: 0.14, ease: [0.16, 1, 0.3, 1] },
  panel: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
  slow: { duration: 0.24, ease: [0.22, 1, 0.36, 1] },
  reorder: { type: "spring", stiffness: 620, damping: 42, mass: 0.5 },
} satisfies Record<string, Transition>

/** A press on a menu or list item gives way a little, as buttons do. */
export const menuItemPress = {
  whileTap: { scale: 0.97 },
  transition: motionTransitions.fast,
} as const

export const floatingSurfaceInitial = {
  opacity: 0,
  scale: 0.96,
  y: -4,
}

export const floatingSurfaceAnimate = {
  opacity: 1,
  scale: 1,
  y: 0,
}

export function motionTransition(transition: Transition): Transition {
  if (typeof window === "undefined") return transition
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? motionTransitions.instant
    : transition
}
