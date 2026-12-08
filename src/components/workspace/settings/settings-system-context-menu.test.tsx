// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import i18n from "@/lib/i18n"
import { DebugSettings } from "./settings-debug"

const settings = vi.hoisted(() => ({ on: false, setPrefs: vi.fn() }))

vi.mock("../use-settings-store", () => ({
  useSettingsStore: (select: (state: unknown) => unknown) =>
    select({
      prefs: {
        systemContextMenu: settings.on,
        debug: { enabled: false, logLevel: "info", logToFile: false },
      },
      setPrefs: settings.setPrefs,
    }),
}))
vi.mock("./use-debug-store", () => ({
  useDebugStore: Object.assign((select: (state: unknown) => unknown) => select({ status: {} }), {
    getState: () => ({ hydrate: vi.fn() }),
  }),
}))
vi.mock("./log-viewer-dialog", () => ({ LogViewerDialog: () => null }))

beforeEach(async () => {
  await i18n.changeLanguage("en")
  settings.on = false
  settings.setPrefs.mockReset().mockResolvedValue(undefined)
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
