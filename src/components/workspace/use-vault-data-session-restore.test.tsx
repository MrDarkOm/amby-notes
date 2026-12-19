// @vitest-environment happy-dom
// With "Restore tabs and session" on, a restore that finds none of the saved tabs in the tree must
// never write an empty session over the saved one. With the option off, nothing is reopened.
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as appConfig from "./app-config"
import * as storage from "@/lib/storage"
import { useVaultData } from "./use-vault-data"
import { useVaultStore } from "./use-vault-store"
import { useTabsStore } from "./use-tabs-store"
import { useSettingsStore } from "./use-settings-store"

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
  emit: vi.fn(async () => {}),
}))
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    label: "main",
    onCloseRequested: async () => () => {},
    onFocusChanged: async () => () => {},
    destroy: async () => {},
  }),
}))
vi.mock("./app-config", async (original) => ({
  ...(await original<typeof import("./app-config")>()),
  loadSession: vi.fn(),
  saveSession: vi.fn(async () => {}),
}))
vi.mock("@/lib/storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage")>()),
  isTauri: () => true,
  preflightVault: vi.fn(async () => ({ unfinishedMigrations: [], plannedIdWrites: [] })),
  loadVaultData: vi.fn(),
  loadActiveVaultData: vi.fn(),
  startVaultWatcher: vi.fn(async () => {}),
  stopVaultWatcher: vi.fn(async () => {}),
}))

const session = (tabs: { fileId: string; title: string }[]) => ({
  schemaVersion: 1,
  tabs,
  activeFileId: tabs[0]?.fileId ?? "",
  viewModes: {},
  nestedNotesPlacements: {},
  locked: [],
})
const file = (id: string) => ({ id, path: id, name: id, type: "file", icon: "file" })
const loaded = (tree: unknown[]) =>
  ({ vaultPath: "/new", tree, generation: 2, sync: { pathToId: {}, warnings: [] } }) as never

async function open() {
  const hook = renderHook(() => useVaultData())
  await act(async () => {
    await hook.result.current.loadVault("/new")
  })
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 900)))
  return hook
}
const savedTabCounts = () =>
  vi.mocked(appConfig.saveSession).mock.calls.map(([saved]) => saved.tabs.length)

beforeEach(() => {
  window.localStorage.clear()
  vi.mocked(appConfig.saveSession).mockClear()
  useVaultStore.setState({ ...useVaultStore.getInitialState(), vault: null })
  useTabsStore.setState({ tabs: [], activeTabKey: "" })
})
afterEach(cleanup)

describe("restoring the tabs of the last session", () => {
  it("restores the saved tab when the tree has it", async () => {
    vi.mocked(storage.loadVaultData).mockResolvedValue(loaded([file("/new/a.md")]))
    vi.mocked(appConfig.loadSession).mockResolvedValue(
      session([{ fileId: "/new/a.md", title: "a" }]),
    )
    await open()
    expect(useTabsStore.getState().tabs.map((tab) => tab.fileId)).toEqual(["/new/a.md"])
    expect(savedTabCounts().every((count) => count === 1)).toBe(true)
  })

  it("does not overwrite the saved session with an empty one when no saved tab is in the tree", async () => {
    vi.mocked(storage.loadVaultData).mockResolvedValue(loaded([]))
    vi.mocked(appConfig.loadSession).mockResolvedValue(
      session([{ fileId: "/new/a.md", title: "a" }]),
    )
    await open()
    expect(useTabsStore.getState().tabs).toEqual([])
    expect(savedTabCounts()).not.toContain(0)
  })

  it("opens no tab and saves the empty tab list when Restore tabs and session is off", async () => {
    // This was the "tabs not restored on the emulator" report: the device's settings had the
    // option off. The empty-restore guard must not apply then: the person chose not to restore.
    const prefs = useSettingsStore.getState().prefs
    useSettingsStore.setState({
      prefs: { ...prefs, startup: { ...prefs.startup, restoreSession: false } },
    })
    try {
      vi.mocked(storage.loadVaultData).mockResolvedValue(loaded([file("/new/a.md")]))
      vi.mocked(appConfig.loadSession).mockResolvedValue(
        session([{ fileId: "/new/a.md", title: "a" }]),
      )
      await open()
      expect(useTabsStore.getState().tabs).toEqual([])
      expect(savedTabCounts()).toContain(0)
    } finally {
      useSettingsStore.setState({ prefs })
    }
  })

  it("saves an empty session when the person closes the last tab", async () => {
    vi.mocked(storage.loadVaultData).mockResolvedValue(loaded([file("/new/a.md")]))
    vi.mocked(appConfig.loadSession).mockResolvedValue(
      session([{ fileId: "/new/a.md", title: "a" }]),
    )
    await open()
    vi.mocked(appConfig.saveSession).mockClear()
    await act(async () => {
      useTabsStore.getState().setTabs([])
      await new Promise<void>((resolve) => setTimeout(resolve, 600))
    })
    expect(savedTabCounts()).toContain(0)
  })
})
