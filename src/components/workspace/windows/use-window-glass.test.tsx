// @vitest-environment happy-dom
import { renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const setEffects = vi.fn(() => Promise.resolve())
const clearEffects = vi.fn(() => Promise.resolve())

vi.mock("@tauri-apps/api/window", () => ({
  Effect: { HudWindow: "hudWindow", Mica: "mica" },
  EffectState: { Active: "active" },
  getCurrentWindow: () => ({ label: "main", setEffects, clearEffects }),
}))
vi.mock("@/lib/storage", () => ({ isTauri: () => true }))

import { useWindowGlass } from "./use-window-glass"

function setPlatform(platform: string) {
  Object.defineProperty(navigator, "platform", { value: platform, configurable: true })
}

beforeEach(() => {
  setEffects.mockClear()
  clearEffects.mockClear()
  setPlatform("MacIntel")
})

afterEach(() => {
  delete document.documentElement.dataset.nativeGlass
})

describe("useWindowGlass", () => {
  it("applies the macOS material and marks the page while enabled", async () => {
    renderHook(() => useWindowGlass(true, true))
    await waitFor(() => expect(document.documentElement.dataset.nativeGlass).toBe("true"))
    expect(setEffects).toHaveBeenCalledWith({ effects: ["hudWindow"], state: "active" })
  })

  it("clears the effect and the mark when switched off", async () => {
    const { rerender } = renderHook(({ on }) => useWindowGlass(on, true), {
      initialProps: { on: true },
    })
    await waitFor(() => expect(document.documentElement.dataset.nativeGlass).toBe("true"))
    rerender({ on: false })
    await waitFor(() => expect(clearEffects).toHaveBeenCalled())
    expect(document.documentElement.dataset.nativeGlass).toBeUndefined()
  })

  it("leaves a Linux window opaque", async () => {
    setPlatform("Linux x86_64")
    renderHook(() => useWindowGlass(true, true))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(setEffects).not.toHaveBeenCalled()
    expect(document.documentElement.dataset.nativeGlass).toBeUndefined()
  })
})
