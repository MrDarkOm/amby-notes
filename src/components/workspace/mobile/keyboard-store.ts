import { create } from "zustand"
import type { Editor } from "@tiptap/react"

/** Height of the keyboard toolbar in CSS pixels; the editor keeps the caret this far (plus a gap) above it. */
export const KEYBOARD_TOOLBAR_HEIGHT = 56

/**
 * One source of truth for "the on-screen keyboard is up": a touch editor is focused (it registers
 * itself here) and the window is much shorter than its full height (the IME pads the content view).
 */
export interface MobileKeyboardState {
  /** The focused touch editor, or null when none has the focus. */
  editor: Editor | null
  /** The window is shorter than its learned full height by more than a keyboard's worth. */
  shrunk: boolean
  /** Window height in CSS pixels as last measured while the detector runs. */
  height: number
  setEditor: (editor: Editor | null) => void
  setShrunk: (shrunk: boolean) => void
  setHeight: (height: number) => void
  reset: () => void
}

export const useMobileKeyboardStore = create<MobileKeyboardState>((set) => ({
  editor: null,
  shrunk: false,
  height: Number.POSITIVE_INFINITY,
  setEditor: (editor) => set((s) => (s.editor === editor ? s : { editor })),
  setShrunk: (shrunk) => set((s) => (s.shrunk === shrunk ? s : { shrunk })),
  setHeight: (height) => set((s) => (s.height === height ? s : { height })),
  reset: () => set({ editor: null, shrunk: false, height: Number.POSITIVE_INFINITY }),
}))

export function selectKeyboardOpen(state: Pick<MobileKeyboardState, "editor" | "shrunk">): boolean {
  return state.editor !== null && state.shrunk
}

/** Above the keyboard there is less room than this: header, tab strip and spacing give way to the text. */
export const KEYBOARD_COMPACT_MAX_HEIGHT = 480

/** Keyboard open in a short window (landscape): only the text and the toolbar stay on screen. */
export function selectKeyboardCompact(
  state: Pick<MobileKeyboardState, "editor" | "shrunk" | "height">,
): boolean {
  return selectKeyboardOpen(state) && state.height < KEYBOARD_COMPACT_MAX_HEIGHT
}

/** Whether the keyboard (and so the formatting toolbar) is up. */
export function useKeyboardOpen(): boolean {
  return useMobileKeyboardStore(selectKeyboardOpen)
}
