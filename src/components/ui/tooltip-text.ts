const normalizeText = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase()

/** True when any part of the element clips its own text (an ellipsis or a cut-off line). */
function clipsText(element: HTMLElement): boolean {
  const parts = [element, ...Array.from(element.querySelectorAll<HTMLElement>("*")).slice(0, 60)]
  return parts.some(
    (part) =>
      part.textContent?.trim() &&
      (part.scrollWidth > part.clientWidth + 1 || part.scrollHeight > part.clientHeight + 1) &&
      getComputedStyle(part).overflow !== "visible",
  )
}

/**
 * A tooltip that only repeats the text already shown in full tells nothing: it is shown only
 * when it adds something (a description, a shortcut) or when the text is cut off.
 */
export function tooltipRepeatsVisibleText(target: HTMLElement, content: string): boolean {
  if (target.dataset.ambyTooltipShortcut) return false
  const visible = normalizeText(target.innerText ?? target.textContent ?? "")
  if (!visible || visible !== normalizeText(content)) return false
  return !clipsText(target)
}
