/**
 * Tracks whether the user is actively navigating focus with Tab so colored focus
 * rings appear only during keyboard focus traversal, never after mouse clicks,
 * typing, Escape, or programmatic focus restoration when menus/dialogs close.
 */
export function initFocusModality(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return () => {}
  }

  const root = document.documentElement

  const enableKeyboardNav = (event: KeyboardEvent) => {
    if (event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) {
      root.dataset.keyboardNav = "true"
    }
  }

  const clearKeyboardNav = () => {
    if ("keyboardNav" in root.dataset) {
      delete root.dataset.keyboardNav
    }
  }

  window.addEventListener("keydown", enableKeyboardNav, true)
  window.addEventListener("pointerdown", clearKeyboardNav, true)
  window.addEventListener("mousedown", clearKeyboardNav, true)
  window.addEventListener("touchstart", clearKeyboardNav, true)
  window.addEventListener("blur", clearKeyboardNav)

  return () => {
    window.removeEventListener("keydown", enableKeyboardNav, true)
    window.removeEventListener("pointerdown", clearKeyboardNav, true)
    window.removeEventListener("mousedown", clearKeyboardNav, true)
    window.removeEventListener("touchstart", clearKeyboardNav, true)
    window.removeEventListener("blur-sm", clearKeyboardNav)
  }
}
