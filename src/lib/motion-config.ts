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

/**
 * Phone shell motion: the approved prototype's tokens (`--dur-fast/std/sheet` and `--ease-out`).
 * Kept apart from `motionTransitions` so desktop timings stay as they are; reduced motion is
 * resolved by `mobileTransition` and by the components' own `useReducedMotion`.
 */
const mobileEase = [0.22, 1, 0.36, 1] as const
export const mobileTransitions = {
  fast: { duration: 0.16, ease: mobileEase },
  std: { duration: 0.21, ease: mobileEase },
  sheet: { duration: 0.27, ease: mobileEase },
} satisfies Record<string, Transition>

/** The prototype's `fadeSlideUp`: a screen or list that appears rises 6px while it fades in. */
export const mobileFadeSlideUp = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
} as const

/** The prototype's island entrance and exit (`scale(0.86)` plus a nudge sideways). */
export function mobileIslandMotion(side: "left" | "right" | "none" = "none") {
  const x = side === "left" ? 8 : side === "right" ? -8 : 0
  return {
    initial: { opacity: 0, scale: 0.86, x },
    animate: { opacity: 1, scale: 1, x: 0 },
    exit: { opacity: 0, scale: 0.86, x },
    transition: mobileTransitions.std,
  } as const
}

/** The mobile preset, or the instant one under reduced motion. */
export function mobileTransition(kind: keyof typeof mobileTransitions, reduced: boolean | null) {
  return reduced ? motionTransitions.instant : mobileTransitions[kind]
}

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
