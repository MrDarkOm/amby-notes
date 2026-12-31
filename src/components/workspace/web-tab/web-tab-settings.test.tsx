// @vitest-environment happy-dom
// Card 36: the Browser module's page in Settings → Modules.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { useConfirmStore } from "@/lib/confirm"
import { chooseOption } from "@/lib/test-utils/amby-select"
import { useOverlaysStore } from "../use-overlays-store"
import { useSettingsStore } from "../use-settings-store"
import { useWebTabStore } from "./web-tab-store"
import { BrowserModuleSettings } from "./web-tab-settings"

const port = vi.hoisted(() => ({
  listWebHistory: vi.fn(),
  setWebHistoryRecording: vi.fn(),
  removeWebHistory: vi.fn(),
  clearWebData: vi.fn(),
}))
vi.mock("@/lib/storage/web-view", () => port)

const entry = {
  id: "one",
  address: "https://example.com/page",
  title: "Example page",
  visitedAt: Date.UTC(2026, 11, 31, 12),
}

async function answer(yes: boolean) {
  await waitFor(() => expect(useConfirmStore.getState().queue).toHaveLength(1))
  await act(async () =>
    useConfirmStore.getState().settle(useConfirmStore.getState().queue[0].id, yes),
  )
}

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }))

beforeEach(async () => {
  await i18n.changeLanguage("en")
  port.listWebHistory.mockReset().mockResolvedValue({ record: true, entries: [entry] })
  port.setWebHistoryRecording.mockReset().mockResolvedValue(undefined)
  port.removeWebHistory.mockReset().mockResolvedValue(undefined)
  port.clearWebData.mockReset().mockResolvedValue(undefined)
  useWebTabStore.getState().setOpenWebPage(null)
  useConfirmStore.setState({ queue: [] })
})

afterEach(cleanup)

describe("Browser module settings", () => {
  it("lists visited pages, opens one in a web tab and closes the settings", async () => {
    const open = vi.fn()
    useWebTabStore.getState().setOpenWebPage(open)
    useOverlaysStore.setState({ settingsOpen: true })
    render(<BrowserModuleSettings />)
    fireEvent.click(await screen.findByText("Example page"))
    expect(open).toHaveBeenCalledWith(entry.address)
    expect(useOverlaysStore.getState().settingsOpen).toBe(false)
    expect(screen.getByText(entry.address, { exact: false })).toBeTruthy()
  })

  it("removes one page, and clears all of them only after a question", async () => {
    render(<BrowserModuleSettings />)
    await screen.findByText("Example page")
    press("Remove “Example page” from history")
    await waitFor(() => expect(port.removeWebHistory).toHaveBeenCalledWith("one"))

    port.removeWebHistory.mockClear()
    press("Clear history")
    await answer(false)
    expect(port.removeWebHistory).not.toHaveBeenCalled()
    press("Clear history")
    port.listWebHistory.mockResolvedValue({ record: true, entries: [] })
    await answer(true)
    expect(port.removeWebHistory).toHaveBeenCalledWith(null)
    expect(await screen.findByText("No visited pages yet.")).toBeTruthy()
  })

  it("stops recording", async () => {
    render(<BrowserModuleSettings />)
    await screen.findByText("Example page")
    port.listWebHistory.mockResolvedValue({ record: false, entries: [entry] })
    fireEvent.click(screen.getByRole("switch"))
    expect(port.setWebHistoryRecording).toHaveBeenCalledWith(false)
    await waitFor(() =>
      expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("false"),
    )
  })

  it.each([
    ["Clear cookies and site data", "siteData"],
    ["Clear cache", "cache"],
  ])("%s asks first and says what happened", async (name, what) => {
    render(<BrowserModuleSettings />)
    await screen.findByText("Example page")
    press(name)
    await answer(false)
    expect(port.clearWebData).not.toHaveBeenCalled()
    press(name)
    await answer(true)
    expect(port.clearWebData).toHaveBeenCalledWith(what)
    expect(await screen.findByText("Cleared")).toBeTruthy()

    port.clearWebData.mockRejectedValue(new Error("WebViewFailed"))
    press(name)
    await answer(true)
    expect((await screen.findByRole("alert")).textContent).toContain("Could not clear")
    expect(screen.queryByText("Cleared")).toBeNull()
    expect(document.body.textContent).not.toContain("WebViewFailed")
  })

  it("says when the history cannot be read, and can still clear it", async () => {
    port.listWebHistory.mockRejectedValue(new Error("WebHistoryFailed"))
    render(<BrowserModuleSettings />)
    expect((await screen.findByRole("alert")).textContent).toContain("could not be read")
    press("Clear history")
    await answer(true)
    expect(port.removeWebHistory).toHaveBeenCalledWith(null)
  })

  it("saves the chosen search engine", async () => {
    const setPrefs = vi.fn(async () => {})
    useSettingsStore.setState({ setPrefs })
    render(<BrowserModuleSettings />)
    await screen.findByText("Example page")
    await chooseOption("Search engine", "DuckDuckGo")
    expect(setPrefs).toHaveBeenCalledWith({ webSearchEngine: "duckduckgo" })
  })
})
