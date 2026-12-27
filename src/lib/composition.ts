/**
 * How long an editor stays as it is after a word is composed (Japanese, Chinese and so on).
 * WebKit sends the key that accepted the word after `compositionend`, in a task of its own, and
 * only the editor that saw the composition knows that this Enter is not a new line.
 */
export const COMPOSITION_SETTLE_MS = 150

/**
 * When the focus leaves an editor in the middle of a word, WebKit on a Mac keeps the word but
 * sends `compositionend` elsewhere, and the editor goes on waiting for it. This sends the
 * missing event. Switching to another app keeps the focused element, so the word stays open.
 */
export function endCompositionOnBlur(dom: HTMLElement): () => void {
  let composing = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const onStart = () => {
    composing = true
  }
  const onEnd = () => {
    composing = false
  }
  const onFocusOut = () => {
    if (!composing) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (!composing || dom.contains(document.activeElement)) return
      dom.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }))
    }, 0)
  }
  dom.addEventListener("compositionstart", onStart)
  dom.addEventListener("compositionend", onEnd)
  dom.addEventListener("focusout", onFocusOut)
  return () => {
    clearTimeout(timer)
    dom.removeEventListener("compositionstart", onStart)
    dom.removeEventListener("compositionend", onEnd)
    dom.removeEventListener("focusout", onFocusOut)
  }
}
