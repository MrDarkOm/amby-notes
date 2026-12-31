// The editors of the open notes tell the outline what headings they hold. Nothing is read
// until somebody asks, so a keystroke costs nothing while the outline is not shown.

export interface OutlineHeading {
  level: number
  text: string
}

export interface OutlineSource {
  /** Headings in the order of the note; their positions in this list are what `reveal` takes. */
  headings(): OutlineHeading[]
  /** Opens what hides the heading, puts the caret there and scrolls to it. */
  reveal(index: number): void
  /** Where each heading is on the screen, from the top of the window; `null` when it is hidden. */
  tops(): (number | null)[]
}

const sources = new Map<HTMLElement, OutlineSource>()
const listeners = new Set<() => void>()

export function notifyOutlineChanged(): void {
  for (const listener of listeners) listener()
}

export function subscribeOutline(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function registerOutlineSource(element: HTMLElement, source: OutlineSource): () => void {
  sources.set(element, source)
  notifyOutlineChanged()
  return () => {
    if (sources.get(element) !== source) return
    sources.delete(element)
    notifyOutlineChanged()
  }
}

/** The editor that shows this note on screen; hidden cached editors do not answer. */
export function findOutlineSource(noteId: string): OutlineSource | null {
  for (const [element, source] of sources) {
    const area = element.closest<HTMLElement>("[data-note-id]")
    if (area?.dataset.noteId === noteId && !area.closest('[aria-hidden="true"]')) return source
  }
  return null
}

/** The editor inside this element, for an outline that stands in the same note. */
export function outlineSourceIn(area: Element): OutlineSource | null {
  for (const [element, source] of sources) if (area.contains(element)) return source
  return null
}
