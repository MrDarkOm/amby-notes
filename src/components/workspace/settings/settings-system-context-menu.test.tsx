// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import i18n from "@/lib/i18n"
import { DebugSettings } from "./settings-debug"

const settings = vi.hoisted(() => ({
  on: false,
  devtools: false,
  setPrefs: vi.fn(),
  isTauri: vi.fn(),
  isMobileShell: vi.fn(),
  openDevtools: vi.fn(),
}))

vi.mock("../use-settings-store", () => ({
  useSettingsStore: (select: (state: unknown) => unknown) =>
    select({
      prefs: {
        systemContextMenu: settings.on,
        devtools: settings.devtools,
        debug: { enabled: false, logLevel: "info", logToFile: false },
      },
      setPrefs: settings.setPrefs,
    }),
}))
vi.mock("@/lib/storage", () => ({
  isTauri: settings.isTauri,
  openDebugLogFolder: vi.fn(),
  toggleDebugDevtools: settings.openDevtools,
}))
vi.mock("@/lib/platform", () => ({ isMobileShell: settings.isMobileShell }))
vi.mock("./use-debug-store", () => ({
  useDebugStore: Object.assign((select: (state: unknown) => unknown) => select({ status: {} }), {
    getState: () => ({ hydrate: vi.fn() }),
  }),
}))
vi.mock("./log-viewer-dialog", () => ({ LogViewerDialog: () => null }))

beforeEach(async () => {
  await i18n.changeLanguage("en")
  settings.on = false
  settings.devtools = false
  settings.setPrefs.mockReset().mockResolvedValue(undefined)
  settings.isTauri.mockReturnValue(false)
  settings.isMobileShell.mockReturnValue(false)
  settings.openDevtools.mockReset().mockResolvedValue(undefined)
})

describe("developer tools switch", () => {
  it("only offers to open developer tools after opting in", async () => {
    settings.isTauri.mockReturnValue(true)
    const { rerender } = render(<DebugSettings />)
    const toggle = () => screen.getByRole("switch", { name: "Developer Tools (DevTools)" })
    const openButton = () => screen.queryByRole("button", { name: "Open DevTools" })

    expect(toggle().getAttribute("aria-checked")).toBe("false")
    expect(openButton()).toBeNull()
    fireEvent.click(toggle())
    expect(settings.setPrefs).toHaveBeenLastCalledWith({ devtools: true })

    settings.devtools = true
    rerender(<DebugSettings />)
    expect(toggle().getAttribute("aria-checked")).toBe("true")
    fireEvent.click(await screen.findByRole("button", { name: "Open DevTools" }))
    expect(settings.openDevtools).toHaveBeenCalledOnce()

    fireEvent.click(toggle())
    expect(settings.setPrefs).toHaveBeenLastCalledWith({ devtools: false })
    settings.devtools = false
    rerender(<DebugSettings />)
    expect(openButton()).toBeNull()
    await waitFor(() => expect(toggle().hasAttribute("disabled")).toBe(false))
  })

  it.each([
    ["browser", false, false],
    ["mobile shell", true, true],
  ])("omits developer tools in the %s", (_host, tauri, mobile) => {
    settings.isTauri.mockReturnValue(tauri)
    settings.isMobileShell.mockReturnValue(mobile)
    settings.devtools = true
    render(<DebugSettings />)
    expect(screen.queryByText("Developer Tools (DevTools)")).toBeNull()
    expect(screen.queryByRole("button", { name: "Open DevTools" })).toBeNull()
  })
})
afterEach(cleanup)

describe("system context menu switch", () => {
  it("turns the preference on and off", () => {
    const { rerender } = render(<DebugSettings />)
    expect(screen.getByText("System context menu")).toBeTruthy()
    const toggle = () => screen.getAllByRole("switch")[2]
    fireEvent.click(toggle())
    expect(settings.setPrefs).toHaveBeenCalledWith({ systemContextMenu: true })
    settings.on = true
    rerender(<DebugSettings />)
    fireEvent.click(toggle())
    expect(settings.setPrefs).toHaveBeenLastCalledWith({ systemContextMenu: false })
  })
})
