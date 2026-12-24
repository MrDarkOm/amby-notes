/**
 * The element that took the place of another one. An editor that is rebuilt (a plugin added or
 * removed its nodes) has a new root: a dialog opened from the old one gives the focus to the new.
 */
const successors = new WeakMap<HTMLElement, HTMLElement>()

export function setFocusSuccessor(old: HTMLElement, next: HTMLElement) {
  if (old !== next) successors.set(old, next)
}

/** The element itself, or the latest one in its place. */
export function currentFocusTarget(element: HTMLElement | null): HTMLElement | null {
  let current = element
  for (let next = current; next; next = successors.get(next) ?? null) current = next
  return current
}
