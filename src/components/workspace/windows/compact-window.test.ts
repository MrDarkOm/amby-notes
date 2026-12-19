import { DEFAULT_PREFS } from "../app-config"
import { beforeEach, describe, expect, it, vi } from "vitest"

const native = vi.hoisted(() => ({
  isTauri: vi.fn(() => true),
  isMobileShell: vi.fn(() => false),
  win: {
    label: "main",
    isMaximized: vi.fn(),
    unmaximize: vi.fn(),
    maximize: vi.fn(),
    setSize: vi.fn(),
    center: vi.fn(),
  },
  warn: vi.fn(),
}))

vi.mock("@/lib/storage", () => ({ isTauri: native.isTauri }))
vi.mock("@/lib/platform", () => ({ isMobileShell: native.isMobileShell }))
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => native.win }))
vi.mock("@tauri-apps/api/dpi", () => ({
  LogicalSize: class {
    constructor(
      public width: number,
      public height: number,
    ) {}
  },
}))
vi.mock("@/lib/logger", () => ({
  logger: { warn: native.warn },
  errorType: (error: unknown) => (error instanceof Error ? error.name : "UnknownError"),
}))

const saved = { ...DEFAULT_PREFS.window, width: 1200, height: 800, maximized: false }

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  native.isTauri.mockReturnValue(true)
  native.isMobileShell.mockReturnValue(false)
  native.win.isMaximized.mockResolvedValue(false)
  native.win.unmaximize.mockResolvedValue(undefined)
  native.win.maximize.mockResolvedValue(undefined)
  native.win.setSize.mockResolvedValue(undefined)
  native.win.center.mockResolvedValue(undefined)
})

describe("compact main window", () => {
  it("shrinks and centres the window on desktop, then restores the saved size", async () => {
    const { compactWindow, expandWindow, isWindowCompact } = await import("./compact-window")
    await compactWindow()
    expect(native.win.isMaximized).toHaveBeenCalledOnce()
    expect(native.win.setSize).toHaveBeenCalledOnce()
    expect(native.win.center).toHaveBeenCalledOnce()
    expect(isWindowCompact()).toBe(true)
    await expandWindow(saved)
    expect(native.win.setSize).toHaveBeenCalledTimes(2)
    expect(isWindowCompact()).toBe(false)
  })

  it("makes no window calls and logs no warning in a mobile shell", async () => {
    native.isMobileShell.mockReturnValue(true)
    const { compactWindow, expandWindow, isWindowCompact } = await import("./compact-window")
    await compactWindow()
    await expandWindow(saved)
    expect(native.win.isMaximized).not.toHaveBeenCalled()
    expect(native.win.setSize).not.toHaveBeenCalled()
    expect(native.win.center).not.toHaveBeenCalled()
    expect(native.warn).not.toHaveBeenCalled()
    expect(isWindowCompact()).toBe(false)
  })
})
