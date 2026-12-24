// @vitest-environment happy-dom
// With "Restore tabs and session" on, a restore that finds none of the saved tabs in the tree must
// never write an empty session over the saved one. With the option off, nothing is reopened.
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as appConfig from "./app-config"
import type { SessionTab } from "./app-config"
import * as storage from "@/lib/storage"
import { useVaultData } from "./use-vault-data"
import { useVaultStore } from "./use-vault-store"
import { useTabsStore, type TabKind } from "./use-tabs-store"
import { useSettingsStore } from "./use-settings-store"
import { useViewStateStore } from "./use-view-state-store"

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
  inspectIdMigrations: vi.fn(async () => []),
  loadVaultData: vi.fn(),
  loadActiveVaultData: vi.fn(),
  startVaultWatcher: vi.fn(async () => {}),
  stopVaultWatcher: vi.fn(async () => {}),
}))

const session = (tabs: SessionTab[]) => ({
  schemaVersion: 1,
  tabs,
  activeFileId: tabs[0]?.fileId ?? "",
  viewModes: {},
  nestedNotesPlacements: {},
  locked: [],
})
const file = (id: string) => ({ id, path: id, name: id, type: "file", icon: "file" })
const loaded = (tree: unknown[]) =>
  ({ vaultPath: "/new", tree, generation: 2, sync: { warnings: [] } }) as never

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

describe("tabs of canvases, sketches and databases", () => {
  const board = { ...file("/new/Board.canvas"), id: "canvas:/new/Board.canvas", type: "canvas" }
  const BASE = "01J00000000000000000000009"
  const base = { ...file("/new/Base"), id: `database:${BASE}`, type: "database" }

  it("come back with their kind, and the one in front stays in front", async () => {
    vi.mocked(storage.loadVaultData).mockResolvedValue(loaded([file("/new/a.md"), board, base]))
    vi.mocked(appConfig.loadSession).mockResolvedValue({
      ...session([
        { fileId: "/new/a.md", title: "a" },
        { fileId: "/new/Board.canvas", title: "Board", kind: "canvas" },
        { fileId: BASE, title: "Base", kind: "database" },
        { fileId: "/new/Gone.canvas", title: "Gone", kind: "canvas" },
      ]),
      activeFileId: "/new/Board.canvas",
    })
    await open()
    const { tabs, activeTabKey } = useTabsStore.getState()
    expect(tabs.map((tab) => [tab.kind, tab.fileId])).toEqual([
      ["document", "/new/a.md"],
      ["canvas", "/new/Board.canvas"],
      ["database", BASE],
    ])
    expect(tabs.find((tab) => tab.key === activeTabKey)?.kind).toBe("canvas")
  })

  it("are saved with their kind; the graph and plugin pages are not saved", async () => {
    vi.mocked(storage.loadVaultData).mockResolvedValue(loaded([file("/new/a.md"), board]))
    vi.mocked(appConfig.loadSession).mockResolvedValue(session([]))
    await open()
    vi.mocked(appConfig.saveSession).mockClear()
    const tab = (kind: TabKind, fileId: string) => ({
      key: fileId,
      kind,
      fileId,
      title: fileId,
      history: [fileId],
      historyIndex: 0,
    })
    await act(async () => {
      useTabsStore
        .getState()
        .setTabs([
          tab("document", "/new/a.md"),
          tab("canvas", "/new/Board.canvas"),
          tab("graph", "__graph__"),
          tab("test.plugin:report", "x"),
        ])
      useTabsStore.getState().setActiveTabKey("/new/Board.canvas")
      await new Promise<void>((resolve) => setTimeout(resolve, 600))
    })
    const saved = vi.mocked(appConfig.saveSession).mock.lastCall![0]
    expect(saved.tabs).toEqual([
      { fileId: "/new/a.md", title: "/new/a.md" },
      { fileId: "/new/Board.canvas", title: "/new/Board.canvas", kind: "canvas" },
    ])
    expect(saved.activeFileId).toBe("/new/Board.canvas")
  })
})

describe("restoring a session that names notes by their path", () => {
  const NOTE = "01J00000000000000000000001"
  const MAIN = "01J00000000000000000000002"
  const note = { id: NOTE, path: "/new/a.md", name: "a", type: "file", icon: "file" }
  const bundle = {
    id: MAIN,
    path: "/new/B/B.md",
    name: "B",
    type: "file",
    icon: "file",
    bundleMembers: [],
  }

  it("restores path tabs and a path layer key under the note ids", async () => {
    vi.mocked(storage.loadVaultData).mockResolvedValue(loaded([note, bundle]))
    vi.mocked(appConfig.loadSession).mockResolvedValue({
      ...session([
        { fileId: "/new/a.md", title: "a" },
        { fileId: "/new/B/B.md", title: "B" },
      ]),
      activeFileId: "/new/B/B.md",
      primaryLayers: { "/new/a.md": "canvas" },
    })
    await open()
    const { tabs, activeTabKey } = useTabsStore.getState()
    expect(tabs.map((tab) => tab.fileId)).toEqual([NOTE, MAIN])
    expect(tabs.find((tab) => tab.key === activeTabKey)?.fileId).toBe(MAIN)
    expect(useViewStateStore.getState().primaryLayers).toEqual({ [NOTE]: "canvas" })
  })

  it("opens the note that ?ambyFile names by path", async () => {
    window.history.replaceState(null, "", "?ambyFile=%2Fnew%2Fa.md")
    try {
      vi.mocked(storage.loadVaultData).mockResolvedValue(loaded([note]))
      vi.mocked(appConfig.loadSession).mockResolvedValue(session([]))
      await open()
      expect(useTabsStore.getState().tabs.map((tab) => tab.fileId)).toEqual([NOTE])
    } finally {
      window.history.replaceState(null, "", window.location.pathname)
    }
  })
})
