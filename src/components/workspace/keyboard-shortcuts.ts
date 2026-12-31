export const SHORTCUT_DEFINITIONS = [
  {
    id: "quickOpen",
    labelKey: "settings.shortcuts.quickOpen",
    defaultBinding: "Mod+P",
  },
  {
    id: "search",
    labelKey: "settings.shortcuts.search",
    defaultBinding: "Mod+Shift+F",
  },
  {
    id: "newNote",
    labelKey: "settings.shortcuts.newNote",
    defaultBinding: "Mod+N",
  },
  {
    id: "toggleLeftSidebar",
    labelKey: "settings.shortcuts.toggleLeftSidebar",
    defaultBinding: "Mod+B",
  },
  {
    id: "toggleRightSidebar",
    labelKey: "settings.shortcuts.toggleRightSidebar",
    defaultBinding: "Mod+Shift+B",
  },
  {
    id: "settings",
    labelKey: "settings.shortcuts.settings",
    defaultBinding: "Mod+Comma",
  },
  {
    id: "save",
    labelKey: "settings.shortcuts.save",
    defaultBinding: "Mod+S",
  },
  {
    id: "back",
    labelKey: "settings.shortcuts.back",
    defaultBinding: "Mod+BracketLeft",
  },
  {
    id: "forward",
    labelKey: "settings.shortcuts.forward",
    defaultBinding: "Mod+BracketRight",
  },
  {
    id: "reopenClosedTab",
    labelKey: "settings.shortcuts.reopenClosedTab",
    defaultBinding: "Mod+Shift+T",
  },
] as const

export type ShortcutActionId = (typeof SHORTCUT_DEFINITIONS)[number]["id"]
export type ShortcutBindings = Record<ShortcutActionId, string>

export const DEFAULT_SHORTCUTS = Object.fromEntries(
  SHORTCUT_DEFINITIONS.map(({ id, defaultBinding }) => [id, defaultBinding]),
) as ShortcutBindings

interface KeyboardEventLike {
  key: string
  code: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}

const MODIFIER_KEYS = new Set(["Alt", "AltGraph", "Control", "Meta", "Shift"])
const NAMED_KEYS: Record<string, string> = {
  " ": "Space",
  ArrowUp: "ArrowUp",
  ArrowDown: "ArrowDown",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  Escape: "Escape",
  Enter: "Enter",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Insert: "Insert",
}

const PUNCTUATION_CODES: Record<string, string> = {
  Backquote: "Backquote",
  Backslash: "Backslash",
  BracketLeft: "BracketLeft",
  BracketRight: "BracketRight",
  Comma: "Comma",
  Equal: "Equal",
  Minus: "Minus",
  Period: "Period",
  Quote: "Quote",
  Semicolon: "Semicolon",
  Slash: "Slash",
}

function eventKey(event: KeyboardEventLike): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null
  if (NAMED_KEYS[event.key]) return NAMED_KEYS[event.key]
  if (/^F(?:[1-9]|1[0-2])$/u.test(event.key)) return event.key
  if (PUNCTUATION_CODES[event.code]) return PUNCTUATION_CODES[event.code]
  if (event.key.length === 1 && event.key.charCodeAt(0) > 0x7f && /^Key[A-Z]$/.test(event.code)) {
    return event.code.slice(3)
  }
  return event.key.length === 1 ? event.key.toLocaleUpperCase() : event.key
}

export type ShortcutCaptureResult =
  | { status: "captured"; binding: string }
  | { status: "modifier-only" }
  | { status: "needs-modifier" }

export function shortcutFromEvent(
  event: KeyboardEventLike,
  mac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform),
): ShortcutCaptureResult {
  const key = eventKey(event)
  if (!key) return { status: "modifier-only" }

  const parts: string[] = []
  if (mac ? event.metaKey : event.ctrlKey) parts.push("Mod")
  if (event.ctrlKey && mac) parts.push("Ctrl")
  if (event.metaKey && !mac) parts.push("Meta")
  if (event.altKey) parts.push("Alt")
  if (event.shiftKey) parts.push("Shift")

  const isFunctionKey = /^F(?:[1-9]|1[0-2])$/u.test(key)
  if (parts.length === 0 && !isFunctionKey) return { status: "needs-modifier" }
  return { status: "captured", binding: [...parts, key].join("+") }
}

export function matchesShortcut(
  event: KeyboardEventLike,
  binding: string,
  mac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform),
): boolean {
  const parts = binding.split("+")
  const key = parts[parts.length - 1]
  if (!key || eventKey(event) !== key) return false

  const wantsMod = parts.includes("Mod")
  const wantsCtrl = parts.includes("Ctrl") || (wantsMod && !mac)
  const wantsMeta = parts.includes("Meta") || (wantsMod && mac)
  return (
    event.ctrlKey === wantsCtrl &&
    event.metaKey === wantsMeta &&
    event.altKey === parts.includes("Alt") &&
    event.shiftKey === parts.includes("Shift")
  )
}

export function formatShortcut(
  binding: string,
  mac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform),
): string {
  const labels: Record<string, string> = {
    Mod: mac ? "⌘" : "Ctrl",
    Meta: mac ? "⌘" : "Meta",
    Ctrl: "Ctrl",
    Alt: mac ? "⌥" : "Alt",
    Shift: mac ? "⇧" : "Shift",
    BracketLeft: "[",
    BracketRight: "]",
    Backquote: "`",
    Backslash: "\\",
    Comma: ",",
    Equal: "=",
    Minus: "−",
    Period: ".",
    Quote: "'",
    Semicolon: ";",
    Slash: "/",
    ArrowUp: "↑",
    ArrowDown: "↓",
    ArrowLeft: "←",
    ArrowRight: "→",
  }
  return binding
    .split("+")
    .map((part) => labels[part] ?? part)
    .join(" + ")
}

/** The editor's redo key as people expect it: ⇧⌘Z on a Mac, Ctrl+Y elsewhere. */
export function formatRedoShortcut(
  mac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform),
): string {
  return formatShortcut(mac ? "Mod+Shift+Z" : "Mod+Y", mac)
}

/** Whether the binding is one people can record: with a modifier, or a function key alone. */
export function isCommandShortcut(binding: string): boolean {
  const parts = binding.split("+")
  return parts.length > 1 || /^F(?:[1-9]|1[0-2])$/u.test(binding)
}

/** Shortcuts of plugin commands by `<pluginId>:<commandId>`; those of missing plugins are kept. */
export function normalizePluginShortcuts(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {}
  return Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  )
}

export function normalizeShortcutBindings(raw: unknown): ShortcutBindings {
  const stored = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  return Object.fromEntries(
    SHORTCUT_DEFINITIONS.map(({ id, defaultBinding }) => [
      id,
      typeof stored[id] === "string" && stored[id] ? stored[id] : defaultBinding,
    ]),
  ) as ShortcutBindings
}
