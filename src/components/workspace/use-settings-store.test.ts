// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const loadSettings = vi.fn()
const saveSettingsPatch = vi.fn()
const loadWorkspaces = vi.fn()
const isTauri = vi.fn(() => false)
const mockWindow = {
  label: "main",
  isMaximized: vi.fn(),
  maximize: vi.fn(),
  unmaximize: vi.fn(),
  setSize: vi.fn(),
  center: vi.fn(),
  onResized: vi.fn(),
  innerSize: vi.fn(),
  scaleFactor: vi.fn(),
}
const getCurrentWindow = vi.fn(() => mockWindow)

vi.mock("@/lib/storage", () => ({
  isTauri: () => isTauri(),
}))

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => getCurrentWindow(),
}))

vi.mock("./app-config", async (importOriginal) => {
  const original = await importOriginal<typeof import("./app-config")>()
  return {
    ...original,
    loadSettings: (...args: unknown[]) => loadSettings(...args),
    saveSettingsPatch: (...args: unknown[]) => saveSettingsPatch(...args),
    loadWorkspaces: (...args: unknown[]) => loadWorkspaces(...args),
  }
})

import { DEFAULT_EXPERIMENTAL, DEFAULT_PREFS } from "./app-config"
import { useSettingsStore, useWindowStatePersistence } from "./use-settings-store"

const saved = {
  prefs: { ...DEFAULT_PREFS, theme: "light", rainbowTree: true },
  experimental: DEFAULT_EXPERIMENTAL,
  themes: [],
}

describe("settings store writes", () => {
  beforeEach(() => {
    loadSettings.mockReset().mockResolvedValue(saved)
    saveSettingsPatch.mockReset().mockResolvedValue(undefined)
    useSettingsStore.setState({
      prefs: DEFAULT_PREFS,
      experimental: DEFAULT_EXPERIMENTAL,
      themes: [],
      hydrated: false,
    })
  })

  it("reads the file before a change, so defaults are never written over the author's settings", async () => {
    // A panel drag lands before (or without) the store having read the file.
    await useSettingsStore
      .getState()
      .setPrefs({ window: { ...DEFAULT_PREFS.window, leftPanelWidth: 333 } })

    expect(loadSettings).toHaveBeenCalledTimes(1)
    const written = saveSettingsPatch.mock.calls[0][0].prefs
    expect(written.theme).toBe("light")
    expect(written.rainbowTree).toBe(true)
    expect(written.window.leftPanelWidth).toBe(333)
  })

  it("does not read the file again once the store holds it", async () => {
    await useSettingsStore.getState().hydrate()
    await useSettingsStore.getState().setPrefs({ accent: "teal" })
    expect(loadSettings).toHaveBeenCalledTimes(1)
    expect(saveSettingsPatch.mock.calls[0][0].prefs).toMatchObject({
      theme: "light",
      accent: "teal",
    })
  })

  it("keeps both of two quick dock changes to different fields", async () => {
    await useSettingsStore.getState().hydrate()
    // Two changes before any render: the second must start from the first.
    const first = useSettingsStore.getState().setDockPrefs({ leftPinned: false })
    const second = useSettingsStore.getState().setDockPrefs({ rightPinned: false })
    await Promise.all([first, second])

    expect(useSettingsStore.getState().prefs.docks).toMatchObject({
      leftPinned: false,
      rightPinned: false,
    })
    expect(
      saveSettingsPatch.mock.calls[saveSettingsPatch.mock.calls.length - 1][0].prefs.docks,
    ).toMatchObject({
      leftPinned: false,
      rightPinned: false,
    })
  })

  it("writes nothing when the file cannot be read", async () => {
    loadSettings.mockRejectedValue(new Error("unreadable"))
    await expect(useSettingsStore.getState().setPrefs({ accent: "teal" })).rejects.toThrow()
    expect(saveSettingsPatch).not.toHaveBeenCalled()
  })

  it("restores the saved developer tools setting when a change fails", async () => {
    loadSettings.mockResolvedValue({ ...saved, prefs: { ...saved.prefs, devtools: true } })
    saveSettingsPatch.mockRejectedValue(new Error("unwritable"))

    await expect(useSettingsStore.getState().setPrefs({ devtools: false })).rejects.toThrow()
    expect(useSettingsStore.getState().prefs.devtools).toBe(true)
  })
})

describe("useWindowStatePersistence in a mobile shell", () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    isTauri.mockReset().mockReturnValue(true)
    loadWorkspaces.mockReset().mockResolvedValue({ lastOpened: "/vault", recent: [] })
    getCurrentWindow.mockReset().mockReturnValue(mockWindow)
    mockWindow.isMaximized.mockReset().mockResolvedValue(false)
    mockWindow.maximize.mockReset().mockResolvedValue(undefined)
    mockWindow.unmaximize.mockReset().mockResolvedValue(undefined)
    mockWindow.setSize.mockReset().mockResolvedValue(undefined)
    mockWindow.center.mockReset().mockResolvedValue(undefined)
    mockWindow.onResized.mockReset().mockResolvedValue(() => {})
    mockWindow.innerSize.mockReset().mockResolvedValue({ width: 1200, height: 800 })
    mockWindow.scaleFactor.mockReset().mockResolvedValue(1)
    useSettingsStore.setState({
      prefs: {
        ...DEFAULT_PREFS,
        onboarding: { ...DEFAULT_PREFS.onboarding, completed: true },
        startup: { ...DEFAULT_PREFS.startup, reopenLastVault: true },
      },
      experimental: DEFAULT_EXPERIMENTAL,
      themes: [],
      hydrated: true,
    })
  })

  it("reports restored immediately and calls no window API with a mobile user agent", async () => {
    vi.stubGlobal("navigator", {
      userAgent:
        "Mozilla/5.0 (Linux; Android 14; sdk_gphone64_arm64 Build/UE1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/133.0.0.0 Mobile Safari/537.36",
    })

    const { result } = renderHook(() => useWindowStatePersistence(true))
    expect(result.current).toBe(true)

    await act(async () => {
      await Promise.resolve()
    })

    expect(result.current).toBe(true)
    expect(getCurrentWindow).not.toHaveBeenCalled()
    expect(mockWindow.isMaximized).not.toHaveBeenCalled()
    expect(mockWindow.setSize).not.toHaveBeenCalled()
    expect(mockWindow.center).not.toHaveBeenCalled()
    expect(mockWindow.onResized).not.toHaveBeenCalled()
  })
})
