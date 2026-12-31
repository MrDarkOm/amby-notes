/** What a dock's section strip is made of, in pixels. */
interface StripMetrics {
  /** The height the strip may take: the bar without the action buttons. */
  available: number
  item: number
  gap: number
  /** The strip's own padding, top and bottom together. */
  padding: number
}

/** How many section buttons fit in the strip. */
export function sectionsThatFit({ available, item, gap, padding }: StripMetrics): number {
  return Math.max(0, Math.floor((available - padding + gap) / (item + gap)))
}

/**
 * The sections shown as buttons and the ones kept under "More". `slots` counts the places in the
 * strip; "More" takes one of them. `null` means the dock is not measured: everything is shown.
 * The active section always has a button, in the last place when its own one is under "More".
 */
export function splitSections<T extends string>(
  sections: readonly T[],
  slots: number | null,
  active: string | null,
): { shown: T[]; more: T[] } {
  if (slots === null || sections.length <= slots) return { shown: [...sections], more: [] }
  const places = Math.max(1, slots - 1)
  const shown = sections.slice(0, places)
  const open = sections.find((id) => id === active)
  if (open !== undefined && !shown.includes(open)) shown[places - 1] = open
  return { shown, more: sections.filter((id) => !shown.includes(id)) }
}
