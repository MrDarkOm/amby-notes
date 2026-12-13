import { describe, expect, it } from "vitest"
import {
  DEFAULT_SHORTCUTS,
  formatShortcut,
  matchesShortcut,
  normalizeShortcutBindings,
  shortcutFromEvent,
} from "./keyboard-shortcuts"

function keyEvent(
  key: string,
  code: string,
  modifiers: Partial<Pick<KeyboardEvent, "altKey" | "ctrlKey" | "metaKey" | "shiftKey">> = {},
) {
  return {
    key,
    code,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...modifiers,
  }
}

describe("keyboard shortcuts", () => {
  it("captures the platform primary modifier as a portable Mod binding", () => {
    expect(shortcutFromEvent(keyEvent("p", "KeyP", { metaKey: true }), true)).toEqual({
      status: "captured",
      binding: "Mod+P",
    })
    expect(shortcutFromEvent(keyEvent("p", "KeyP", { ctrlKey: true }), false)).toEqual({
      status: "captured",
      binding: "Mod+P",
    })
  })

  it("requires a modifier for typing keys but permits function keys", () => {
    expect(shortcutFromEvent(keyEvent("a", "KeyA"), false)).toEqual({
      status: "needs-modifier",
    })
    expect(shortcutFromEvent(keyEvent("F2", "F2"), false)).toEqual({
      status: "captured",
      binding: "F2",
    })
  })

  it("matches exact modifiers and punctuation keys", () => {
    expect(matchesShortcut(keyEvent(",", "Comma", { metaKey: true }), "Mod+Comma", true)).toBe(true)
    expect(matchesShortcut(keyEvent("f", "KeyF", { ctrlKey: true }), "Mod+Shift+F", false)).toBe(
      false,
    )
    expect(
      matchesShortcut(
        keyEvent("f", "KeyF", { ctrlKey: true, shiftKey: true }),
        "Mod+Shift+F",
        false,
      ),
    ).toBe(true)
    expect(matchesShortcut(keyEvent("s", "KeyS", { metaKey: true }), "Mod+S", true)).toBe(true)
    expect(matchesShortcut(keyEvent("s", "KeyS", { ctrlKey: true }), "Mod+S", false)).toBe(true)
    expect(matchesShortcut(keyEvent("s", "KeyS"), "Mod+S", true)).toBe(false)
  })

  it("matches and captures letter shortcuts on non-ASCII keyboard layouts via physical key code", () => {
    expect(matchesShortcut(keyEvent("з", "KeyP", { ctrlKey: true }), "Mod+P", false)).toBe(true)
    expect(matchesShortcut(keyEvent("н", "KeyY", { ctrlKey: true }), "Mod+Y", false)).toBe(true)
    expect(matchesShortcut(keyEvent("я", "KeyZ", { ctrlKey: true }), "Mod+Z", false)).toBe(true)
    expect(
      matchesShortcut(
        keyEvent("Я", "KeyZ", { ctrlKey: true, shiftKey: true }),
        "Mod+Shift+Z",
        false,
      ),
    ).toBe(true)
    expect(shortcutFromEvent(keyEvent("з", "KeyP", { ctrlKey: true }), false)).toEqual({
      status: "captured",
      binding: "Mod+P",
    })
  })

  it("fills missing persisted commands with defaults", () => {
    expect(normalizeShortcutBindings({ quickOpen: "F2" })).toEqual({
      ...DEFAULT_SHORTCUTS,
      quickOpen: "F2",
    })
  })

  it("formats portable bindings for the current platform", () => {
    expect(formatShortcut("Mod+Shift+F", true)).toBe("⌘ + ⇧ + F")
    expect(formatShortcut("Mod+Comma", false)).toBe("Ctrl + ,")
  })
})

it("defaults reopening a closed tab to Shift+Cmd/Ctrl+T and accepts a custom binding", () => {
  const binding = DEFAULT_SHORTCUTS.reopenClosedTab
  expect(binding).toBe("Mod+Shift+T")
  expect(
    matchesShortcut(keyEvent("T", "KeyT", { shiftKey: true, metaKey: true }), binding, true),
  ).toBe(true)
  expect(
    matchesShortcut(keyEvent("T", "KeyT", { shiftKey: true, ctrlKey: true }), binding, false),
  ).toBe(true)
  expect(normalizeShortcutBindings({ reopenClosedTab: "F2" }).reopenClosedTab).toBe("F2")
})
