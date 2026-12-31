import { create } from "zustand"

/** Settings, Editor: the note text size in CSS pixels on this phone. */
export const NOTE_TEXT_SIZE = { min: 13, max: 24, standard: 16 } as const

const STORAGE_KEY = "amby.mobile.noteTextSize"

function readStoredSize(): number | null {
  try {
    const size = Number(localStorage.getItem(STORAGE_KEY))
    return size >= NOTE_TEXT_SIZE.min && size <= NOTE_TEXT_SIZE.max ? size : null
  } catch {
    return null
  }
}

/** `null` until the person chooses one, so a theme's own editor size stays in force. */
export const useNoteTextSize = create<{ size: number | null; setSize: (size: number) => void }>(
  (set) => ({
    size: readStoredSize(),
    setSize: (size) => {
      try {
        localStorage.setItem(STORAGE_KEY, String(size))
      } catch {
        // Ignore storage quota or privacy errors.
      }
      set({ size })
    },
  }),
)
