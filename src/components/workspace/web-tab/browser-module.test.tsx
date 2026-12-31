// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ModuleHost } from "@/lib/modules/host/module-host"
import { useTabsStore } from "../use-tabs-store"

const mocks = vi.hoisted(() => ({
  isTauri: vi.fn(() => true),
  windowLabel: "main",
  closeWebView: vi.fn(async () => {}),
  openWebView: vi.fn(async () => {}),
  placeWebView: vi.fn(async () => {}),
  navigateWebView: vi.fn(async () => {}),
  readWebViewStatus: vi.fn(async () => null),
}))

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  isTauri: () => mocks.isTauri(),
}))
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ label: mocks.windowLabel }),
}))
vi.mock("@/lib/storage/web-view", () => ({
  openWebView: mocks.openWebView,
  placeWebView: mocks.placeWebView,
  navigateWebView: mocks.navigateWebView,
  closeWebView: mocks.closeWebView,
  readWebViewStatus: mocks.readWebViewStatus,
}))

import { BROWSER_MODULE_DEFINITION } from "./browser-module"
import { useWebTabStore } from "./web-tab-store"
import { WEB_TAB_PREFIX } from "./web-tab"

beforeEach(() => {
  vi.clearAllMocks()
  mocks.isTauri.mockReturnValue(true)
  mocks.windowLabel = "main"
  vi.stubEnv("AMBY_SHELL_PLATFORM", "darwin")
  useWebTabStore.setState({ openWebPage: null })
  useTabsStore.setState({ tabs: [], activeTabKey: "", recentlyClosed: [] })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("built-in browser module lifecycle", () => {
  it("follows the workspace preset and tears down its tab kind, create action, tabs and views", async () => {
    const host = new ModuleHost()
    host.registerModule(BROWSER_MODULE_DEFINITION)

    expect(host.tabKinds.get("web")).toBeUndefined()
    expect(useWebTabStore.getState().openWebPage).toBeNull()
    expect(mocks.closeWebView).not.toHaveBeenCalled()

    await host.syncWithWorkspace(["browser"], "/vault")
    expect(host.tabKinds.get("web")).toBeDefined()
    expect(useWebTabStore.getState().openWebPage).toEqual(expect.any(Function))

    // Open a note tab, an empty web tab, and a pinned web tab.
    useTabsStore.getState().openItem({ kind: "document", fileId: "/vault/a.md", title: "a" }, true)
    useWebTabStore.getState().openWebPage?.("")
    const emptyKey = useTabsStore.getState().activeTabKey
    const emptyTab = useTabsStore.getState().tabs.find((t) => t.key === emptyKey)
    expect(emptyTab?.kind).toBe("web")
    expect(emptyTab?.fileId).toBe(WEB_TAB_PREFIX)

    useWebTabStore.getState().openWebPage?.("")
    const pinnedKey = useTabsStore.getState().activeTabKey
    useTabsStore.getState().setTabPinned(pinnedKey, true)

    // Closing a web tab must immediately forget its address.
    useWebTabStore.getState().openWebPage?.("")
    const closedKey = useTabsStore.getState().activeTabKey
    useTabsStore.getState().closeTab(closedKey)
    expect(useTabsStore.getState().recentlyClosed.some((entry) => entry.tab.kind === "web")).toBe(
      false,
    )

    mocks.closeWebView.mockClear()
    await host.syncWithWorkspace([], "/vault")

    expect(host.tabKinds.get("web")).toBeUndefined()
    expect(useWebTabStore.getState().openWebPage).toBeNull()
    expect(useTabsStore.getState().tabs.map((t) => t.kind)).toEqual(["document"])
    expect(useTabsStore.getState().recentlyClosed.some((entry) => entry.tab.kind === "web")).toBe(
      false,
    )
    expect(mocks.closeWebView).toHaveBeenCalledWith(null)

    // Re-activating works cleanly.
    await host.syncWithWorkspace(["browser"], "/vault")
    expect(host.tabKinds.get("web")).toBeDefined()
    expect(useWebTabStore.getState().openWebPage).toEqual(expect.any(Function))
    await host.syncWithWorkspace([], "/vault")
  })

  it("leaves no pane, active key or history entry pointing at a closed web tab", async () => {
    const host = new ModuleHost()
    host.registerModule(BROWSER_MODULE_DEFINITION)
    await host.syncWithWorkspace(["browser"], "/vault")

    const note = { kind: "document" as const, fileId: "/vault/a.md", title: "a" }
    useTabsStore.getState().openItem(note, true)
    const noteKey = useTabsStore.getState().activeTabKey
    // A web tab that navigated on to a note keeps the web page in its history.
    useWebTabStore.getState().openWebPage?.("")
    const movedKey = useTabsStore.getState().activeTabKey
    useTabsStore.getState().openItem({ ...note, fileId: "/vault/b.md", title: "b" })
    useWebTabStore.getState().openWebPage?.("")

    await host.syncWithWorkspace([], "/vault")

    const state = useTabsStore.getState()
    const keys = state.tabs.map((tab) => tab.key)
    expect(keys).toEqual([noteKey, movedKey])
    expect(keys).toContain(state.activeTabKey)
    expect(state.rootPane).toMatchObject({ type: "leaf", tabKeys: keys })
    const moved = state.tabs.find((tab) => tab.key === movedKey)
    expect(moved?.history).toEqual(["/vault/b.md"])
    expect(moved?.historyIndex).toBe(0)
  })

  it.each([
    ["linux", true, "main"],
    ["android", true, "main"],
    ["ios", true, "main"],
    ["macos", false, "main"],
    ["macos", true, "note-1"],
  ] as const)(
    "stays completely inactive on unsupported host (platform=%s, tauri=%s, window=%s)",
    async (platform, tauri, windowLabel) => {
      vi.stubEnv("AMBY_SHELL_PLATFORM", platform)
      mocks.isTauri.mockReturnValue(tauri)
      mocks.windowLabel = windowLabel

      const host = new ModuleHost()
      host.registerModule(BROWSER_MODULE_DEFINITION)
      await host.activateModule("amby.browser", "/vault")

      expect(host.tabKinds.get("web")).toBeUndefined()
      expect(useWebTabStore.getState().openWebPage).toBeNull()
      expect(mocks.closeWebView).not.toHaveBeenCalled()
      await host.deactivateModule("amby.browser")
    },
  )
})
