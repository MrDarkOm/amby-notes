// @vitest-environment happy-dom
import { renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const setEffects = vi.fn(() => Promise.resolve())
const clearEffects = vi.fn(() => Promise.resolve())
const setTheme = vi.fn((_theme: string) => Promise.resolve())
let windowLabel = "main"

vi.mock("@tauri-apps/api/window", () => ({
  Effect: {
    HudWindow: "hudWindow",
    UnderWindowBackground: "underWindowBackground",
    Sidebar: "sidebar",
    Mica: "mica",
    Acrylic: "acrylic",
  },
  EffectState: { Active: "active" },
  getCurrentWindow: () => ({ label: windowLabel, setEffects, clearEffects, setTheme }),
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
  windowLabel = "main"
  Object.defineProperty(navigator, "userAgentData", { value: undefined, configurable: true })
})

afterEach(() => {
  delete document.documentElement.dataset.nativeGlass
})

describe("useWindowGlass", () => {
  it("applies the macOS material and marks the page while enabled", async () => {
    renderHook(() => useWindowGlass(true, true))
    await waitFor(() => expect(document.documentElement.dataset.nativeGlass).toBe("true"))
    expect(setEffects).toHaveBeenCalledWith({ effects: ["underWindowBackground"], state: "active" })
  })

  it("gives the window the page's appearance so the material is drawn in the same shade", async () => {
    setTheme.mockClear()
    renderHook(() => useWindowGlass(true, true, "liquid", "dark"))
    await waitFor(() => expect(document.documentElement.dataset.nativeGlass).toBe("true"))
    expect(setTheme).toHaveBeenCalledWith("dark")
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

  it("uses the same see-through material for every style on macOS", async () => {
    const { rerender } = renderHook(({ style }) => useWindowGlass(true, true, style), {
      initialProps: { style: "frosted" as "liquid" | "frosted" | "clear" },
    })
    await waitFor(() =>
      expect(setEffects).toHaveBeenLastCalledWith({
        effects: ["underWindowBackground"],
        state: "active",
      }),
    )
    setEffects.mockClear()
    rerender({ style: "clear" })
    await waitFor(() => expect(setEffects).toHaveBeenCalledTimes(1))
    expect(setEffects).toHaveBeenLastCalledWith({
      effects: ["underWindowBackground"],
      state: "active",
    })
    expect(document.documentElement.dataset.nativeGlass).toBe("true")
  })

  it("uses Acrylic for liquid and clear and Mica for frosted on Windows 11", async () => {
    setPlatform("Win32")
    Object.defineProperty(navigator, "userAgentData", {
      value: {
        platform: "Windows",
        getHighEntropyValues: async () => ({ platformVersion: "15.0.0" }),
      },
      configurable: true,
    })
    const { rerender } = renderHook(({ style }) => useWindowGlass(true, true, style), {
      initialProps: { style: "liquid" as "liquid" | "frosted" | "clear" },
    })
    await waitFor(() =>
      expect(setEffects).toHaveBeenLastCalledWith({ effects: ["acrylic"], state: "active" }),
    )
    rerender({ style: "frosted" })
    await waitFor(() =>
      expect(setEffects).toHaveBeenLastCalledWith({ effects: ["mica"], state: "active" }),
    )
    rerender({ style: "clear" })
    await waitFor(() =>
      expect(setEffects).toHaveBeenLastCalledWith({ effects: ["acrylic"], state: "active" }),
    )
  })

  it("also carries the glass in the settings window but not in note windows", async () => {
    windowLabel = "settings"
    renderHook(() => useWindowGlass(true, true, "liquid"))
    await waitFor(() => expect(document.documentElement.dataset.nativeGlass).toBe("true"))
  })

  it("leaves note windows opaque", async () => {
    windowLabel = "note-1"
    renderHook(() => useWindowGlass(true, true, "liquid"))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(setEffects).not.toHaveBeenCalled()
  })
})
