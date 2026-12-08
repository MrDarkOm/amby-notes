// @vitest-environment happy-dom
import { renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_PREFS } from "../app-config"
import { useSettingsStore } from "../use-settings-store"
import { useCompactWindow } from "./use-compact-window"
import { compactWindow, expandWindow } from "./compact-window"

vi.mock("./compact-window", () => ({
  compactWindow: vi.fn(async () => {}),
  expandWindow: vi.fn(async () => {}),
}))

beforeEach(() => {
  vi.mocked(compactWindow).mockClear()
  vi.mocked(expandWindow).mockClear()
  useSettingsStore.setState({ prefs: DEFAULT_PREFS })
})

describe("the main window size around the start screens", () => {
  it("keeps the restored size until startup has decided", () => {
    renderHook(() => useCompactWindow(null, false))
    expect(compactWindow).not.toHaveBeenCalled()
    expect(expandWindow).not.toHaveBeenCalled()
  })

  it("is compact with no vault and takes the saved size when one opens", () => {
    const { rerender } = renderHook(
      ({ vault }: { vault: string | null }) => useCompactWindow(vault, true),
      { initialProps: { vault: null as string | null } },
    )
    expect(compactWindow).toHaveBeenCalledTimes(1)
    rerender({ vault: "/notes" })
    expect(expandWindow).toHaveBeenCalledWith(DEFAULT_PREFS.window)
    rerender({ vault: null })
    expect(compactWindow).toHaveBeenCalledTimes(2)
  })
})
