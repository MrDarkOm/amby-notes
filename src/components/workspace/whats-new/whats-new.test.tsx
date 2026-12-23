// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react"
import i18n from "@/lib/i18n"
import { RELEASES_URL } from "@/lib/app-release-page"
import { SUPPORTED_LANGUAGES } from "@/locales/resources"
import { moduleHost } from "@/lib/modules/host/module-host"

const env = vi.hoisted(() => ({ version: "0.1.10", openWeb: vi.fn() }))
vi.mock("@/lib/app-updater", () => ({ getCurrentAppVersion: async () => env.version }))
vi.mock("../tiptap/external-open", () => ({ openWebAddressInBrowser: env.openWeb }))
vi.mock("@/lib/storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage")>()),
  isTauri: () => true,
}))

import { DEFAULT_PREFS } from "../app-config"
import { AboutSettings } from "../settings/settings-about"
import { OPEN_SETTINGS_REQUEST_EVENT } from "../settings-navigation"
import { useSettingsStore } from "../use-settings-store"
import { useTabsStore } from "../use-tabs-store"
import { useVaultStore } from "../use-vault-store"
import { WhatsNewPage } from "./whats-new-page"
import { WHATS_NEW_TAB_FILE_ID, openWhatsNew, useWhatsNew } from "./whats-new-tab"

const setPrefs = vi.fn(async (patch: object) => {
  useSettingsStore.setState((s) => ({ prefs: { ...s.prefs, ...patch } }))
})
const note = {
  key: "note",
  kind: "document" as const,
  fileId: "a",
  title: "A",
  history: ["a"],
  historyIndex: 0,
}
const seen = (seenVersion: string | null, previousVersion: string | null = null) =>
  useSettingsStore.setState({
    hydrated: true,
    setPrefs,
    prefs: { ...DEFAULT_PREFS, whatsNew: { seenVersion, previousVersion } },
  })
const kinds = () => useTabsStore.getState().tabs.map((tab) => tab.kind)

beforeEach(() => {
  env.version = "0.1.10"
  vi.clearAllMocks()
  useTabsStore.getState().closeAllTabs()
  useTabsStore.getState().setTabs([note])
  useTabsStore.getState().setActiveTabKey("note")
  useVaultStore.setState({ vault: "/vault", switching: false })
  seen("0.1.10")
})
afterEach(async () => {
  cleanup()
  await i18n.changeLanguage("ru")
})

describe("opening after an update", () => {
  it("adds one tab after the restored ones, once, and remembers it", async () => {
    seen("0.1.9")
    useVaultStore.setState({ switching: true })
    const { unmount } = renderHook(() => useWhatsNew(true))
    await act(async () => {})
    expect(kinds()).toEqual(["document"])
    await act(async () => useVaultStore.setState({ switching: false }))
    await waitFor(() => expect(kinds()).toEqual(["document", "whatsNew"]))
    expect(setPrefs).toHaveBeenCalledWith({
      whatsNew: { seenVersion: "0.1.10", previousVersion: "0.1.9" },
    })
    unmount()
    renderHook(() => useWhatsNew(true))
    await act(async () => {})
    expect(kinds()).toEqual(["document", "whatsNew"])
    expect(setPrefs).toHaveBeenCalledTimes(1)
  })

  it("opens nothing in a new installation or in another window", async () => {
    seen(null)
    renderHook(() => useWhatsNew(true))
    await waitFor(() => expect(setPrefs).toHaveBeenCalledTimes(1))
    seen("0.1.9")
    renderHook(() => useWhatsNew(false))
    await act(async () => {})
    expect(kinds()).toEqual(["document"])
  })

  it("turns to the open page, and is found by history and the header", () => {
    const { unmount } = renderHook(() => useWhatsNew(false))
    openWhatsNew()
    const page = useTabsStore.getState().activeTabKey
    useTabsStore.getState().setActiveTabKey("note")
    openWhatsNew()
    expect(kinds()).toEqual(["document", "whatsNew"])
    expect(useTabsStore.getState().activeTabKey).toBe(page)
    expect(moduleHost.tabKinds.resolveHistoryTarget(WHATS_NEW_TAB_FILE_ID, i18n.t)?.kind).toBe(
      "whatsNew",
    )
    expect(moduleHost.tabKinds.isVirtualKind("whatsNew")).toBe(true)
    unmount()
    expect(moduleHost.tabKinds.get("whatsNew")).toBeUndefined()
  })
})

describe("the page", () => {
  it.each(SUPPORTED_LANGUAGES.map(({ code }) => code))("has every word in %s", async (code) => {
    await i18n.changeLanguage(code)
    render(<WhatsNewPage />)
    const page = await screen.findByRole("article")
    expect(page.textContent).not.toMatch(/(?:settings|whatsNew)\.\w|\{\{|`/u)
  })

  it("names the release, unfolds the skipped ones and leads to plugins and all changes", async () => {
    seen("0.1.10", "0.1.8")
    const asked = vi.fn()
    window.addEventListener(OPEN_SETTINGS_REQUEST_EVENT, asked)
    const { container } = render(<WhatsNewPage />)
    const page = await screen.findByRole("article", { name: "Что нового в Amby" })
    expect(page.getAttribute("tabindex")).toBe("0")
    expect(page.textContent).toContain("13 декабря 2026")
    expect(page.textContent).not.toContain("Установлена версия")
    expect([...container.querySelectorAll("details")].map((item) => item.open)).toEqual([
      true,
      false,
    ])
    expect(container.querySelector("code")?.textContent).toBe("/")
    fireEvent.click(screen.getByRole("button", { name: "Открыть плагины" }))
    expect((asked.mock.calls[0][0] as CustomEvent).detail).toEqual({ section: "plugins" })
    fireEvent.click(screen.getByRole("button", { name: "Все изменения на GitHub" }))
    expect(env.openWeb).toHaveBeenCalledWith(RELEASES_URL)
    window.removeEventListener(OPEN_SETTINGS_REQUEST_EVENT, asked)
  })

  it("follows the language and names a build that has no notes yet", async () => {
    env.version = "0.1.11-dev.1"
    await i18n.changeLanguage("en")
    render(<WhatsNewPage />)
    await screen.findByRole("heading", { level: 1, name: "What's new in Amby" })
    expect(screen.getByText("Version 0.1.11-dev.1 is installed")).toBeTruthy()
    expect(screen.getByRole("heading", { name: "Plugins from the store" })).toBeTruthy()
  })
})

it("Settings → About has the button only when there is a vault to show the page in", () => {
  const open = vi.fn()
  const { rerender } = render(<AboutSettings />)
  expect(screen.queryByRole("button", { name: "Что нового" })).toBeNull()
  rerender(<AboutSettings onOpenWhatsNew={open} />)
  fireEvent.click(screen.getByRole("button", { name: "Что нового" }))
  expect(open).toHaveBeenCalledTimes(1)
})
