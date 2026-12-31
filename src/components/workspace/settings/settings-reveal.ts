const FOUND = "data-settings-found"
const SHOWN_MS = 1200
/** A section may load its code and its values after the click. */
const WAIT_MS = 3000

function find(root: HTMLElement, label: string): HTMLElement | null {
  for (const element of root.querySelectorAll<HTMLElement>("*")) {
    if (element.textContent?.trim() !== label) continue
    // The innermost element with the text, in a section that is shown.
    if (Array.from(element.children).some((child) => child.textContent?.trim() === label)) continue
    if (element.closest('[data-state="inactive"], [hidden]')) continue
    const heading = element.closest("h3")
    return (
      element.closest<HTMLElement>(".settings-row") ??
      heading?.closest<HTMLElement>("section") ??
      element.closest<HTMLElement>("button") ??
      element
    )
  }
  return null
}

/**
 * Scrolls to the setting named `label` under `root` and marks it for a moment, so that a person
 * coming from the search sees what they looked for. Returns a function that stops waiting.
 */
export function revealSetting(root: HTMLElement, label: string): () => void {
  let waiting: MutationObserver | null = null
  let giveUp = 0
  let clearFound = 0
  let found: HTMLElement | null = null
  const stop = () => {
    waiting?.disconnect()
    window.clearTimeout(giveUp)
    window.clearTimeout(clearFound)
    // The timer that would take the mark off is gone, so it comes off now.
    found?.removeAttribute(FOUND)
  }
  const mark = () => {
    const target = find(root, label)
    if (!target) return false
    stop()
    target.scrollIntoView({ block: "center" })
    target.setAttribute(FOUND, "")
    found = target
    clearFound = window.setTimeout(() => target.removeAttribute(FOUND), SHOWN_MS)
    return true
  }
  if (!mark()) {
    waiting = new MutationObserver(mark)
    waiting.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden", "data-state"],
    })
    giveUp = window.setTimeout(stop, WAIT_MS)
  }
  return stop
}
