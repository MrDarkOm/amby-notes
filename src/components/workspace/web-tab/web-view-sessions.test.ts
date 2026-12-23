import { beforeEach, describe, expect, it, vi } from "vitest"

const calls = vi.hoisted(() => [] as unknown[][])
vi.mock("@/lib/storage/web-view", () => {
  const record =
    (name: string) =>
    async (...args: unknown[]) => {
      calls.push([name, ...args])
    }
  return {
    openWebView: record("open"),
    placeWebView: record("place"),
    navigateWebView: record("navigate"),
    closeWebView: record("close"),
    readWebViewStatus: record("status"),
  }
})

import { useTabsStore, type Tab } from "../use-tabs-store"
import { useVaultStore } from "../use-vault-store"
import { typedAddress, webTabSupported } from "./web-tab"
import {
  destroyAllWebViews,
  hasWebView,
  hideWebView,
  showWebView,
  watchWebViewOwners,
} from "./web-view-sessions"

const tab = (key: string): Tab => ({
  key,
  kind: "web",
  fileId: `__web__:https://${key}.example/`,
  title: key,
  history: [],
  historyIndex: 0,
})
const bounds = { x: 1, y: 2, width: 300, height: 200 }
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const show = (key: string, at: typeof bounds | null = bounds) =>
  showWebView(tab(key), `https://${key}.example/`, at)

beforeEach(async () => {
  await destroyAllWebViews()
  useTabsStore.setState({ tabs: [tab("a"), tab("b")] })
  useVaultStore.setState({ vault: "/one", switching: false })
  calls.length = 0
})

describe("web view sessions", () => {
  it("creates once, sends a placement only when it changes, and hides instead of destroying", async () => {
    await show("a", null)
    expect(calls).toEqual([])
    await show("a")
    await show("a")
    hideWebView(tab("a"))
    await settle()
    await show("a")
    expect(calls.map((call) => call[0])).toEqual(["open", "place", "place"])
    expect(calls[1]).toEqual(["place", "a", null])
  })

  it("gives two panes their own views and rectangles", async () => {
    await show("a")
    await show("b", { ...bounds, x: 400 })
    expect(calls.map((call) => [call[1], (call[3] as typeof bounds).x])).toEqual([
      ["a", 1],
      ["b", 400],
    ])
  })

  it("destroys the view of a closed tab and of a tab that shows something else", async () => {
    const stop = watchWebViewOwners()
    await show("a")
    await show("b")
    useTabsStore.setState({ tabs: [{ ...tab("b"), kind: "document", fileId: "/one/n.md" }] })
    await settle()
    expect(calls.filter((call) => call[0] === "close")).toEqual([
      ["close", "a"],
      ["close", "b"],
    ])
    expect(hasWebView("a") || hasWebView("b")).toBe(false)
    stop()
  })

  it("destroys every view when the vault is switched", async () => {
    const stop = watchWebViewOwners()
    await show("a")
    useVaultStore.setState({ switching: true })
    await settle()
    expect(calls[calls.length - 1]).toEqual(["close", null])
    expect(hasWebView("a")).toBe(false)
    stop()
  })
})

describe("web tab addresses", () => {
  it("completes a host name and refuses what is not a web page", () => {
    expect(typedAddress("example.com/a")).toBe("https://example.com/a")
    expect(typedAddress("example.com:8080")).toBe("https://example.com:8080/")
    for (const text of [
      "",
      "two words",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "tauri://localhost",
      "https://user:secret@example.com",
    ])
      expect(typedAddress(text), text).toBeNull()
  })

  it("is offered on macOS and Windows only", () => {
    expect(webTabSupported("MacIntel")).toBe(true)
    expect(webTabSupported("Win32")).toBe(true)
    expect(webTabSupported("Linux x86_64")).toBe(false)
    expect(webTabSupported("Linux armv8l")).toBe(false)
  })
})
