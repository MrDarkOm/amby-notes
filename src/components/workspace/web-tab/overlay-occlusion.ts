/**
 * The one place that answers "is something of the application drawn over this rectangle?".
 * A native page view is above all HTML, so it has to be hidden while the answer is yes.
 *
 * The test is geometric and knows no list of menus or dialogs: any painted element that is not the
 * target, inside it or around it, and whose visible part reaches into its rectangle, covers it.
 * Not seen: pseudo elements, box shadows outside an element's box, and native drag images.
 */

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/** Less than this is a rounding sliver or a neighbour's border, not an overlap. */
const SLIVER = 1

const meet = (a: Box, b: Box): Box => ({
  left: Math.max(a.left, b.left),
  top: Math.max(a.top, b.top),
  right: Math.min(a.right, b.right),
  bottom: Math.min(a.bottom, b.bottom),
})

const hasArea = (box: Box) => box.right - box.left > SLIVER && box.bottom - box.top > SLIVER

const REPLACED = new Set(["img", "svg", "canvas", "video", "iframe", "input", "textarea", "select"])

const transparent = (color: string) =>
  color === "" || color === "transparent" || /^rgba\(.*,\s*0\)$|\/\s*0\)$/u.test(color)

/** Whether the element itself puts anything on the screen (its children are judged on their own). */
function paints(element: Element, style: CSSStyleDeclaration): boolean {
  if (REPLACED.has(element.localName)) return true
  if (!transparent(style.backgroundColor)) return true
  if (style.backgroundImage && style.backgroundImage !== "none") return true
  if (style.boxShadow && style.boxShadow !== "none") return true
  if (style.backdropFilter && style.backdropFilter !== "none") return true
  for (const side of ["Top", "Right", "Bottom", "Left"] as const) {
    if (
      parseFloat(style[`border${side}Width`]) > 0 &&
      style[`border${side}Style`] !== "none" &&
      !transparent(style[`border${side}Color`])
    )
      return true
  }
  return Array.from(element.childNodes).some(
    (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
  )
}

/** A fade that is still running counts: the element is about to be seen. A finished one does not. */
const fading = (element: Element) =>
  element.getAnimations?.().some((animation) => animation.playState !== "finished") ?? false

/** The part of `box` that the element's ancestors and their transparency leave on the screen. */
function visiblePart(element: Element, style: CSSStyleDeclaration, box: Box): Box | null {
  if (style.visibility === "hidden" || style.display === "none") return null
  let part = box
  let position = style.position
  let current: Element | null = element
  let currentStyle = style
  while (current && current !== document.body) {
    if (Number(currentStyle.opacity || 1) === 0 && !fading(current)) return null
    const parent: Element | null = current.parentElement
    if (!parent || parent === document.body) break
    const parentStyle = getComputedStyle(parent)
    // Positioned elements leave the clipping of the ancestors they are not placed in.
    const escapes =
      position === "fixed" || (position === "absolute" && parentStyle.position === "static")
    if (!escapes) {
      if (
        /hidden|clip|auto|scroll/u.test(
          `${parentStyle.overflow} ${parentStyle.overflowX} ${parentStyle.overflowY}`,
        )
      ) {
        part = meet(part, parent.getBoundingClientRect())
        if (!hasArea(part)) return null
      }
      position = parentStyle.position
    }
    current = parent
    currentStyle = parentStyle
  }
  return part
}

/**
 * Whether pointer interaction with `target` is blocked by itself or an ancestor (for example, when
 * a modal Radix dialog, dropdown menu or context menu sets `pointer-events: none` on `document.body`).
 * A native view floating above HTML ignores CSS `pointer-events`, so it must hide while the page
 * is inert behind a modal overlay — even when the floating menu sits beside the rectangle.
 */
function pointerBlocked(target: Element): boolean {
  for (let current: Element | null = target; current; current = current.parentElement) {
    const pointerEvents = getComputedStyle(current).pointerEvents
    if (pointerEvents === "none") return true
    if (pointerEvents && pointerEvents !== "inherit") return false
  }
  return false
}

/** The first painted element over `target` (or `document.body` while modal-locked), or `null` when free. */
export function findCovering(target: Element): Element | null {
  const area = target.getBoundingClientRect()
  if (!hasArea(area)) return null
  if (pointerBlocked(target)) return document.body
  for (const element of document.body.getElementsByTagName("*")) {
    const shared = meet(element.getBoundingClientRect(), area)
    if (!hasArea(shared)) continue
    if (element.contains(target) || target.contains(element)) continue
    const style = getComputedStyle(element)
    if (!paints(element, style)) continue
    if (visiblePart(element, style, shared)) return element
  }
  return null
}

const EVENTS = [
  "resize",
  "scroll",
  "pointerover",
  "pointerout",
  "pointerup",
  "focusin",
  "focusout",
  "transitionrun",
  "transitionend",
  "animationstart",
  "animationend",
] as const

/** Calls `check` once per frame after anything that could move the target or cover it. */
export function watchPlacement(target: Element, check: () => void): () => void {
  let frame = 0
  const schedule = () => {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      check()
    })
  }
  const mutations = new MutationObserver(schedule)
  mutations.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  })
  const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule)
  sizes?.observe(target)
  for (const name of EVENTS) window.addEventListener(name, schedule, true)
  schedule()
  return () => {
    cancelAnimationFrame(frame)
    mutations.disconnect()
    sizes?.disconnect()
    for (const name of EVENTS) window.removeEventListener(name, schedule, true)
  }
}
