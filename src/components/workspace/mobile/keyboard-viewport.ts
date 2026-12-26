import * as React from "react"
import { useMobileKeyboardStore } from "./keyboard-store"

/** A window this much shorter than its full height has a keyboard in it, not a browser bar. */
export const KEYBOARD_MIN_SHRINK_PX = 100

export interface KeyboardViewportMemory {
  /** The tallest height seen with no editor focused (or after a rotation). */
  baseline: number
  width: number
}

export interface KeyboardViewportReading extends KeyboardViewportMemory {
  shrunk: boolean
}

/**
 * Pure step of the keyboard detector. While no editor is focused the current height is the full
 * height. A rotation with an editor focused swaps the old width in as the new full height; any other
 * width change (split screen) with no focus re-learns it.
 */
export function evaluateKeyboardViewport(
  memory: KeyboardViewportMemory,
  size: { width: number; height: number },
  editorFocused: boolean,
): KeyboardViewportReading {
  let baseline = memory.baseline
  if (size.width !== memory.width) {
    // With the IME open even portrait can be wider than its visible height.
    // A return to the previous short edge still swaps the full viewport axes.
    const rotated =
      memory.width < memory.baseline !== size.width < size.height || size.width === memory.baseline
    baseline = editorFocused && rotated ? memory.width : size.height
  } else if (!editorFocused) {
    baseline = size.height
  }
  const shrunk = editorFocused && baseline - size.height >= KEYBOARD_MIN_SHRINK_PX
  return { baseline, width: size.width, shrunk }
}

function viewportSize(): { width: number; height: number } {
  const vv = window.visualViewport
  return {
    width: window.innerWidth,
    height: vv && vv.height > 0 ? Math.min(window.innerHeight, vv.height) : window.innerHeight,
  }
}

/** Mount once in the mobile shell: keeps {@link useMobileKeyboardStore}'s `shrunk` current. */
export function useKeyboardViewport(): void {
  React.useEffect(() => {
    const first = viewportSize()
    let memory: KeyboardViewportMemory = { baseline: first.height, width: first.width }
    const update = () => {
      const store = useMobileKeyboardStore.getState()
      const reading = evaluateKeyboardViewport(memory, viewportSize(), store.editor !== null)
      memory = { baseline: reading.baseline, width: reading.width }
      store.setHeight(viewportSize().height)
      store.setShrunk(reading.shrunk)
    }
    const vv = window.visualViewport
    window.addEventListener("resize", update)
    window.addEventListener("orientationchange", update)
    vv?.addEventListener("resize", update)
    const unsubscribe = useMobileKeyboardStore.subscribe((state, prev) => {
      if (state.editor !== prev.editor) update()
    })
    return () => {
      window.removeEventListener("resize", update)
      window.removeEventListener("orientationchange", update)
      vv?.removeEventListener("resize", update)
      unsubscribe()
      useMobileKeyboardStore.getState().setShrunk(false)
    }
  }, [])
}
