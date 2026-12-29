import { create } from "zustand"

export type KeyboardToolId = "attach" | "commands" | "link" | "undo" | "redo" | "format" | "gamepad"

export interface KeyboardToolItem {
  id: KeyboardToolId
  enabled: boolean
}

const DEFAULT_KEYBOARD_TOOLS: readonly KeyboardToolItem[] = [
  { id: "attach", enabled: true },
  { id: "commands", enabled: true },
  { id: "link", enabled: true },
  { id: "undo", enabled: true },
  { id: "redo", enabled: true },
  { id: "format", enabled: true },
  { id: "gamepad", enabled: true },
]

// A new key with the new set of tools: an order saved for the old strip does not carry over.
const STORAGE_KEY = "amby.mobile.keyboardTools.v2"

function readStoredTools(): KeyboardToolItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_KEYBOARD_TOOLS.map((t) => ({ ...t }))
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return DEFAULT_KEYBOARD_TOOLS.map((t) => ({ ...t }))
    const validIds = new Set<string>(DEFAULT_KEYBOARD_TOOLS.map((t) => t.id))
    const seen = new Set<string>()
    const result: KeyboardToolItem[] = []
    for (const entry of parsed) {
      if (
        entry &&
        typeof entry === "object" &&
        "id" in entry &&
        typeof entry.id === "string" &&
        validIds.has(entry.id) &&
        !seen.has(entry.id)
      ) {
        seen.add(entry.id)
        result.push({
          id: entry.id as KeyboardToolId,
          enabled: "enabled" in entry ? Boolean(entry.enabled) : true,
        })
      }
    }
    for (const def of DEFAULT_KEYBOARD_TOOLS) {
      if (!seen.has(def.id)) result.push({ ...def })
    }
    return result
  } catch {
    return DEFAULT_KEYBOARD_TOOLS.map((t) => ({ ...t }))
  }
}

function writeStoredTools(items: KeyboardToolItem[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items))
  } catch {
    // Ignore storage quota or privacy errors.
  }
}

interface KeyboardToolbarConfigState {
  tools: KeyboardToolItem[]
  toggleTool: (id: KeyboardToolId) => void
  moveTool: (id: KeyboardToolId, targetIndex: number) => void
  resetTools: () => void
}

export const useKeyboardToolbarConfig = create<KeyboardToolbarConfigState>((set) => ({
  tools: readStoredTools(),
  toggleTool: (id) =>
    set((state) => {
      const tools = state.tools.map((t) => (t.id === id ? { ...t, enabled: !t.enabled } : t))
      writeStoredTools(tools)
      return { tools }
    }),
  moveTool: (id, targetIndex) =>
    set((state) => {
      const fromIndex = state.tools.findIndex((t) => t.id === id)
      if (fromIndex < 0 || targetIndex < 0 || targetIndex >= state.tools.length) return state
      if (fromIndex === targetIndex) return state
      const tools = [...state.tools]
      const [moved] = tools.splice(fromIndex, 1)
      tools.splice(targetIndex, 0, moved)
      writeStoredTools(tools)
      return { tools }
    }),
  resetTools: () => {
    const tools = DEFAULT_KEYBOARD_TOOLS.map((t) => ({ ...t }))
    writeStoredTools(tools)
    set({ tools })
  },
}))
