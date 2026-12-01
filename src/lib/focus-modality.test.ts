// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from "vitest"
import { initFocusModality } from "./focus-modality"

let dispose: (() => void) | null = null

afterEach(() => {
  dispose?.()
  dispose = null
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
})
