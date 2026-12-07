import { animate } from "motion/react"

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)"

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(REDUCED_MOTION_QUERY).matches
  )
}

/**
 * Tactile press feedback for tree rows and icon toggles, driven by Motion (GPU-only transforms on
 * vector icons + a crisp pressed surface on the row, never layout-thrashing font-size/padding and
 * never putting text on a transformed layer where Windows would drop ClearType).
 */
export function pressHold(
  element: Element | null | undefined,
  kind: "row" | "icon",
  iconElement?: Element | null,
) {
  if (!(element instanceof HTMLElement)) return
  const reduced = prefersReducedMotion()

  if (kind === "row") {
    element.classList.add("amby-tree-row--pressed")
    const icon =
      iconElement instanceof HTMLElement || iconElement instanceof SVGElement
        ? iconElement
        : element.querySelector<HTMLElement | SVGElement>(".amby-tree-main-icon")
    let pressAnim: ReturnType<typeof animate> | null = null
    if (icon && !reduced) {
      pressAnim = animate(icon, { scale: 0.86 }, { duration: 0.06, ease: [0.2, 0, 0, 1] })
    }
    const release = () => {
      window.removeEventListener("pointerup", release, true)
      window.removeEventListener("pointercancel", release, true)
      element.classList.remove("amby-tree-row--pressed")
      pressAnim?.stop()
      if (icon && !reduced) {
        animate(icon, { scale: 1 }, { duration: 0.14, ease: [0.22, 1, 0.36, 1] })
      }
    }
    window.addEventListener("pointerup", release, true)
    window.addEventListener("pointercancel", release, true)
    return
  }

  let pressAnim: ReturnType<typeof animate> | null = null
  if (!reduced) {
    pressAnim = animate(element, { scale: 0.82 }, { duration: 0.055, ease: [0.2, 0, 0, 1] })
  }
  const release = () => {
    window.removeEventListener("pointerup", release, true)
    window.removeEventListener("pointercancel", release, true)
    pressAnim?.stop()
    if (!reduced) {
      animate(element, { scale: 1 }, { duration: 0.12, ease: [0.22, 1, 0.36, 1] })
    }
  }
  window.addEventListener("pointerup", release, true)
  window.addEventListener("pointercancel", release, true)
}

/** Snappy GPU pop when an item's favorite star toggles on or off. */
export function pulseFavoriteIcon(element: Element | null | undefined, isFavorite: boolean) {
  if (!(element instanceof HTMLElement) || prefersReducedMotion()) return
  if (isFavorite) {
    animate(element, { scale: [0.78, 1.24, 1] }, { duration: 0.2, ease: [0.22, 1, 0.36, 1] })
  } else {
    animate(element, { scale: [1, 0.86, 1] }, { duration: 0.14, ease: [0.2, 0, 0, 1] })
  }
}
