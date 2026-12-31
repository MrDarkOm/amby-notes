// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest"
import { initFocusModality } from "./focus-modality"

let dispose: (() => void) | null = null

afterEach(() => {
  dispose?.()
  dispose = null
  vi.restoreAllMocks()
  delete document.documentElement.dataset.keyboardNav
})

describe("initFocusModality", () => {
  it("enables keyboard-nav mode only on Tab and clears it on pointer input", () => {
    dispose = initFocusModality()

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
    expect(document.documentElement.dataset.keyboardNav).toBeUndefined()

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }))
    expect(document.documentElement.dataset.keyboardNav).toBeUndefined()

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }))
    expect(document.documentElement.dataset.keyboardNav).toBe("true")

    window.dispatchEvent(new Event("pointerdown"))
    expect(document.documentElement.dataset.keyboardNav).toBeUndefined()
  })

  it("keeps the mark while another application is in front", () => {
    dispose = initFocusModality()
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }))
    window.dispatchEvent(new Event("blur"))
    expect(document.documentElement.dataset.keyboardNav).toBe("true")
  })

  it.each([
    ["MacIntel", { altKey: true }, "true"],
    ["MacIntel", { altKey: true, shiftKey: true }, "true"],
    ["MacIntel", { metaKey: true }, undefined],
    ["MacIntel", { ctrlKey: true }, undefined],
    ["Win32", { altKey: true }, undefined],
    ["Linux x86_64", { altKey: true }, undefined],
  ])("on %s, Tab with %o gives %s", (platform, modifiers, expected) => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(platform)
    dispose = initFocusModality()
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", ...modifiers }))
    expect(document.documentElement.dataset.keyboardNav).toBe(expected)
  })
})
