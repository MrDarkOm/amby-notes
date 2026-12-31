// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"

const mocks = vi.hoisted(() => ({
  openWebView: vi.fn(async () => {}),
  placeWebView: vi.fn(async () => {}),
  navigateWebView: vi.fn(async () => {}),
  closeWebView: vi.fn(async () => {}),
  readWebViewStatus: vi.fn(async () => null),
}))

vi.mock("@/lib/storage/web-view", () => ({
  openWebView: mocks.openWebView,
  placeWebView: mocks.placeWebView,
  navigateWebView: mocks.navigateWebView,
  closeWebView: mocks.closeWebView,
  readWebViewStatus: mocks.readWebViewStatus,
}))

import { useTabsStore } from "../use-tabs-store"
import { useVaultStore } from "../use-vault-store"
import { WEB_TAB_PREFIX } from "./web-tab"
import { WebTabPage } from "./web-tab-page"
import { destroyAllWebViews } from "./web-view-sessions"

beforeEach(async () => {
  vi.clearAllMocks()
  await i18n.changeLanguage("en")
  await destroyAllWebViews()
  useVaultStore.setState({ vault: "/vault", switching: false })
  useTabsStore.setState({ tabs: [], activeTabKey: "" })
  const measure = HTMLElement.prototype.getBoundingClientRect
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains("amby-web-tab-frame")
      ? new DOMRect(20, 80, 600, 400)
      : measure.call(this)
  })
})

afterEach(async () => {
  cleanup()
  await destroyAllWebViews()
  vi.restoreAllMocks()
})

describe("WebTabPage", () => {
  it("focuses the address bar on an empty web tab without creating a native view until a URL is submitted", async () => {
    const tab = {
      key: "tab-empty",
      kind: "web" as const,
      fileId: WEB_TAB_PREFIX,
      title: "Web page",
      history: [WEB_TAB_PREFIX],
      historyIndex: 0,
    }
    useTabsStore.setState({ tabs: [tab], activeTabKey: tab.key })

    const { unmount } = render(<WebTabPage tab={tab} />)

    const input = screen.getByRole("textbox", { name: "Address" })
    expect(document.activeElement).toBe(input)
    expect((input as HTMLInputElement).value).toBe("")
    expect(mocks.openWebView).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Reload" })).toHaveProperty("disabled", true)
    expect(screen.getByRole("button", { name: "Open in browser" })).toHaveProperty("disabled", true)
    expect(screen.queryByRole("alert")).toBeNull()

    fireEvent.change(input, { target: { value: "example.com" } })
    fireEvent.keyDown(input, { key: "Enter" })

    await waitFor(() =>
      expect(mocks.openWebView).toHaveBeenCalledWith(
        tab.key,
        "https://example.com/",
        { x: 20, y: 80, width: 600, height: 400 },
        true,
      ),
    )
    await waitFor(() =>
      expect(useTabsStore.getState().tabs.find((item) => item.key === tab.key)?.title).toBe(
        "example.com",
      ),
    )

    unmount()
    await waitFor(() => expect(mocks.placeWebView).toHaveBeenLastCalledWith(tab.key, null))
    render(<WebTabPage tab={tab} />)
    await waitFor(() =>
      expect(mocks.placeWebView).toHaveBeenLastCalledWith(tab.key, {
        x: 20,
        y: 80,
        width: 600,
        height: 400,
      }),
    )
    expect(screen.getByRole("textbox", { name: "Address" })).toHaveProperty(
      "value",
      "https://example.com/",
    )
    expect(mocks.openWebView).toHaveBeenCalledTimes(1)
  })
})
