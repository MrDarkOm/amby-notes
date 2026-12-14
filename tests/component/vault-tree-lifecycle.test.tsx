// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { useVaultData } from "@/components/workspace/use-vault-data"
import {
  beginLocalTreeMutation,
  recordLocalTreePaths,
} from "@/components/workspace/watcher-tree-reconciliation"
import { useVaultStore } from "@/components/workspace/use-vault-store"
import { useDocStore } from "@/components/workspace/use-doc-store"
import { useTabsStore } from "@/components/workspace/use-tabs-store"
import { useViewStateStore } from "@/components/workspace/use-view-state-store"
import { useSettingsStore } from "@/components/workspace/use-settings-store"
import {
  loadSession,
  loadWorkspaces,
  saveSession,
  saveWorkspaces,
  type SessionFile,
} from "@/components/workspace/app-config"
import {
  isTauri,
  loadActiveVaultData,
  loadIconsFavorites,
  setVaultFavorite,
  loadVaultData,
  readNote,
  listArchive,
  writeNote,
  writeFile,
  getNoteProperties,
  refreshVaultPaths,
  type TreeItem,
} from "@/lib/storage"
import { listen } from "@tauri-apps/api/event"

const currentWindow = vi.hoisted(() => ({
  label: "main",
  onCloseRequested: async () => () => {},
}))

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  isTauri: vi.fn(() => false),
  loadVaultData: vi.fn(),
  loadActiveVaultData: vi.fn(),
  loadIconsFavorites: vi.fn(async () => ({ icons: {}, favorites: [] })),
  setVaultFavorite: vi.fn(async () => {}),
  readFile: vi.fn(async () => ""),
  readNote: vi.fn(),
  listArchive: vi.fn(async () => []),
  writeNote: vi.fn(),
  writeFile: vi.fn(),
  getNoteProperties: vi.fn(),
  refreshVaultPaths: vi.fn(async () => null),
  getLinkGraph: vi.fn(async () => ({ nodes: [], edges: [] })),
  startVaultWatcher: vi.fn(async () => {}),
  stopVaultWatcher: vi.fn(async () => {}),
}))
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(async () => {}),
  listen: vi.fn(async () => () => {}),
}))
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => currentWindow,
}))
vi.mock("@/components/workspace/app-config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/workspace/app-config")>()),
  loadSession: vi.fn(),
  loadWorkspaces: vi.fn(),
  saveSession: vi.fn(async () => {}),
  saveWorkspaces: vi.fn(async () => {}),
}))

const tree: TreeItem[] = [
  {
    id: "folder",
    path: "/vault/Folder",
    name: "Folder",
    type: "folder",
    children: [{ id: "note", path: "/vault/Folder/Note.md", name: "Note", type: "file" }],
  },
]
const loaded = {
  vaultPath: "/vault",
  generation: 7,
  tree,
  notes: [],
  sync: { inserted: 0, updated: 0, deleted: 0, warnings: [], pathToId: {} },
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(listen)
    .mockReset()
    .mockResolvedValue(() => {})
  window.history.replaceState({}, "", "/")
  currentWindow.label = "main"
  vi.mocked(isTauri).mockReturnValue(false)
  useVaultStore.setState(useVaultStore.getInitialState())
  useDocStore.getState().clearDocs()
  useTabsStore.setState({ tabs: [], activeTabKey: "" })
  useViewStateStore.getState().hydrateFromSession({ viewModes: {}, lockedFileIds: [] })
  useSettingsStore.setState({ ...useSettingsStore.getInitialState(), hydrated: true })
  vi.mocked(loadWorkspaces).mockResolvedValue({
    schemaVersion: 1,
    recent: [],
    lastOpened: "/vault",
  })
  vi.mocked(loadSession).mockResolvedValue({
    schemaVersion: 1,
    tabs: [],
    activeFileId: "",
    locked: [],
    viewModes: {},
    nestedNotesPlacements: {},
  })
  vi.mocked(loadVaultData).mockResolvedValue(loaded)
  vi.mocked(loadActiveVaultData).mockResolvedValue(loaded)
})
afterEach(() => {
  cleanup()
  window.history.replaceState({}, "", "/")
})

describe("explicit rewritten note notifications", () => {
  it("ignores events for another vault generation or this window", async () => {
    const listeners = new Map<string, (event: { payload: unknown }) => void>()
    vi.mocked(listen).mockImplementation(async (name, handler) => {
      listeners.set(name, handler as (event: { payload: unknown }) => void)
      return () => {
        listeners.delete(name)
      }
    })
    vi.mocked(isTauri).mockReturnValue(true)
    useVaultStore.setState({ vault: "/vault", backendGeneration: 7 })
    const view = renderHook(() => useVaultData())
    await waitFor(() => expect(view.result.current.treeItems).toEqual(tree))
    await waitFor(() => expect(listeners.has("amby:files-changed")).toBe(true))
    vi.mocked(readNote).mockClear()
    act(() => {
      const send = listeners.get("amby:files-changed")!
      send({ payload: { generation: 6, paths: ["/vault/Folder/Note.md"] } })
      send({ payload: { generation: 7, originWindow: "main", paths: ["/vault/Folder/Note.md"] } })
    })
    await act(() => new Promise((resolve) => setTimeout(resolve, 350)))
    expect(readNote).not.toHaveBeenCalled()
  })

  it("applies moved paths only from another window of the current vault", async () => {
    const listeners = new Map<string, (event: { payload: unknown }) => void>()
    vi.mocked(listen).mockImplementation(async (name, handler) => {
      listeners.set(name, handler as (event: { payload: unknown }) => void)
      return () => {
        listeners.delete(name)
      }
    })
    vi.mocked(isTauri).mockReturnValue(true)
    useVaultStore.setState({ vault: "/vault", backendGeneration: 7 })
    const onPathsMoved = vi.fn()
    renderHook(() => useVaultData({ onPathsMoved }))
    await waitFor(() => expect(listeners.has("amby:paths-moved")).toBe(true))
    const pathChanges = [{ oldPath: "/vault/old.canvas", newPath: "/vault/new.canvas" }]
    act(() => {
      const send = listeners.get("amby:paths-moved")!
      send({ payload: { generation: 6, originWindow: "other", pathChanges } })
      send({ payload: { generation: 7, originWindow: "main", pathChanges } })
      send({ payload: { generation: 7, originWindow: "other", pathChanges } })
    })
    expect(onPathsMoved).toHaveBeenCalledExactlyOnceWith(pathChanges)
  })

  for (const eventName of ["amby:files-changed", "amby:database-written"]) {
    for (const dirty of [false, true]) {
      it(`${eventName}: ${dirty ? "preserves dirty text as a conflict" : "reloads a clean open note"}`, async () => {
        const listeners = new Map<string, (event: { payload: unknown }) => void>()
        vi.mocked(listen).mockImplementation(async (name, handler) => {
          listeners.set(name, handler as (event: { payload: unknown }) => void)
          return () => {
            listeners.delete(name)
          }
        })
        vi.mocked(isTauri).mockReturnValue(true)
        vi.mocked(refreshVaultPaths).mockResolvedValue(null)
        vi.mocked(readNote).mockResolvedValue({
          content: "new link",
          source: "new link",
          revision: "r2",
        })
        useVaultStore.setState({ vault: "/vault", backendGeneration: 7 })
        const view = renderHook(() => useVaultData())
        await waitFor(() => expect(view.result.current.treeItems).toEqual(tree))
        act(() => {
          useDocStore.getState().setDoc("note", {
            id: "note",
            path: "/vault/Folder/Note.md",
            title: "Note",
            content: "local text",
            source: "old source",
            revision: "r1",
            created: "",
            modified: "",
            wordCount: 2,
          })
          if (dirty) useDocStore.getState().markUnsaved("note")
        })
        await waitFor(() => expect(listeners.has(eventName)).toBe(true))
        const finish = beginLocalTreeMutation()
        recordLocalTreePaths(["/vault/Folder/Note.md"])
        act(() => {
          listeners.get(eventName)!({
            payload: {
              generation: 7,
              paths: eventName === "amby:files-changed" ? ["/vault/Folder/Note.md"] : [],
              noteIds: ["note"],
            },
          })
          listeners.get("vault-file-changed")!({
            payload: { kind: "modify", path: "/vault/Folder/Note.md" },
          })
        })
        finish()
        if (dirty) {
          await waitFor(() =>
            expect(useDocStore.getState().externalConflicts.note?.externalContent).toBe("new link"),
          )
          expect(useDocStore.getState().openDocs.note.content).toBe("local text")
          expect(useDocStore.getState().unsavedFileIds.has("note")).toBe(true)
        } else {
          await waitFor(() => expect(useDocStore.getState().openDocs.note.content).toBe("new link"))
          expect(useDocStore.getState().openDocs.note.revision).toBe("r2")
        }
      })
    }
  }
})

describe("externally moved layers", () => {
  it.each(["canvas", "excalidraw"])(
    "keeps an open dirty %s buffer when its path disappears",
    async (extension) => {
      const listeners = new Map<string, (event: { payload: unknown }) => void>()
      vi.mocked(listen).mockImplementation(async (name, handler) => {
        listeners.set(name, handler as (event: { payload: unknown }) => void)
        return () => {
          listeners.delete(name)
        }
      })
      vi.mocked(isTauri).mockReturnValue(true)
      vi.mocked(refreshVaultPaths).mockResolvedValue(null)
      useVaultStore.setState({ vault: "/vault", backendGeneration: 7 })
      const view = renderHook(() => useVaultData())
      await waitFor(() => expect(view.result.current.treeItems).toEqual(tree))
      const path = `/vault/Folder/Board.${extension}`
      act(() => {
        useDocStore.getState().setDoc(path, {
          id: path,
          path,
          title: "Board",
          content: "unsaved layer",
          source: "old",
          revision: "r1",
          created: "",
          modified: "",
          wordCount: 0,
        })
        useDocStore.getState().markUnsaved(path)
        useTabsStore.getState().openItem({
          kind: extension === "canvas" ? "canvas" : "sketch",
          fileId: path,
          title: "Board",
        })
      })
      await waitFor(() => expect(listeners.has("vault-file-changed")).toBe(true))
      act(() => listeners.get("vault-file-changed")!({ payload: { kind: "rename", path } }))
      await new Promise((resolve) => setTimeout(resolve, 400))
      expect(useDocStore.getState().openDocs[path]?.content).toBe("unsaved layer")
      expect(useDocStore.getState().unsavedFileIds.has(path)).toBe(true)
      expect(useTabsStore.getState().tabs.some((tab) => tab.fileId === path)).toBe(true)
    },
  )
})

describe("a note deleted on another computer while open", () => {
  it.each([
    ["clean", false, false],
    ["dirty", true, false],
    ["clean, patched tree", false, true],
    ["dirty, patched tree", true, true],
  ])(
    "keeps the tab and the text of a %s note and marks it deleted",
    async (_name, dirty, patched) => {
      const listeners = new Map<string, (event: { payload: unknown }) => void>()
      vi.mocked(listen).mockImplementation(async (name, handler) => {
        listeners.set(name, handler as (event: { payload: unknown }) => void)
        return () => {
          listeners.delete(name)
        }
      })
      vi.mocked(isTauri).mockReturnValue(true)
      vi.mocked(refreshVaultPaths).mockResolvedValue(
        patched
          ? {
              generation: 7,
              patch: {
                ops: [
                  { kind: "remove", parentPath: "/vault/Folder", paths: ["/vault/Folder/Note.md"] },
                ],
              },
              sync: { inserted: 0, updated: 0, deleted: 0, warnings: [], pathToId: {} },
            }
          : null,
      )
      vi.mocked(readNote).mockRejectedValue(new Error("gone"))
      useVaultStore.setState({ vault: "/vault", backendGeneration: 7 })
      const view = renderHook(() => useVaultData())
      await waitFor(() => expect(view.result.current.treeItems).toEqual(tree))
      act(() => {
        useDocStore.getState().setDoc("note", {
          id: "note",
          path: "/vault/Folder/Note.md",
          title: "Note",
          content: "open text",
          source: "open text",
          revision: "r1",
          created: "",
          modified: "",
          wordCount: 2,
        })
        if (dirty) useDocStore.getState().markUnsaved("note")
        useTabsStore.getState().openItem({ kind: "document", fileId: "note", title: "Note" })
      })
      const gone = { ...loaded, tree: [{ ...tree[0], children: [] }] }
      vi.mocked(loadActiveVaultData).mockResolvedValue(gone)
      await waitFor(() => expect(listeners.has("vault-file-changed")).toBe(true))
      act(() =>
        listeners.get("vault-file-changed")!({
          payload: { kind: "remove", path: "/vault/Folder/Note.md" },
        }),
      )
      await new Promise((resolve) => setTimeout(resolve, 500))
      expect(useDocStore.getState().openDocs.note?.content).toBe("open text")
      expect(useDocStore.getState().openDocs.note?.externallyDeleted).toBe(true)
      expect(useTabsStore.getState().tabs.some((tab) => tab.fileId === "note")).toBe(true)
      expect(useDocStore.getState().externalConflicts.note?.externalContent).toBeNull()
    },
  )
})

describe("a note archived on another computer while open (К13)", () => {
  // The sync moves the file into `.amby/archive/` (К1): the tab stays with its text, the file is not
  // followed into the hidden archive and nothing is written, neither there nor at the old path.
  it.each([
    ["clean, gone from the tree", false, "gone"],
    ["dirty, gone from the tree", true, "gone"],
    ["clean, found in the archive by id", false, "found"],
    ["dirty, found in the archive by id", true, "found"],
  ])("keeps the tab and the text of a %s note and marks it archived", async (_n, dirty, where) => {
    const listeners = new Map<string, (event: { payload: unknown }) => void>()
    vi.mocked(listen).mockImplementation(async (name, handler) => {
      listeners.set(name, handler as (event: { payload: unknown }) => void)
      return () => {
        listeners.delete(name)
      }
    })
    vi.mocked(isTauri).mockReturnValue(true)
    vi.mocked(refreshVaultPaths).mockResolvedValue(null)
    vi.mocked(readNote).mockRejectedValue(new Error("gone"))
    vi.mocked(listArchive).mockResolvedValue([
      { id: "Folder/Note.md", originalPath: "Folder/Note.md", archivedAtMs: 1, name: "Note.md" },
    ])
    useVaultStore.setState({ vault: "/vault", backendGeneration: 7 })
    const view = renderHook(() => useVaultData())
    await waitFor(() => expect(view.result.current.treeItems).toEqual(tree))
    act(() => {
      useDocStore.getState().setDoc("note", {
        id: "note",
        path: "/vault/Folder/Note.md",
        title: "Note",
        content: "open text",
        source: "open text",
        revision: "r1",
        created: "",
        modified: "",
        wordCount: 2,
      })
      if (dirty) useDocStore.getState().markUnsaved("note")
      useTabsStore.getState().openItem({ kind: "document", fileId: "note", title: "Note" })
    })
    const moved = {
      id: "note",
      path: "/vault/.amby/archive/Folder/Note.md",
      name: "Note",
      type: "file" as const,
    }
    vi.mocked(loadActiveVaultData).mockResolvedValue({
      ...loaded,
      tree: [{ ...tree[0], children: where === "found" ? [moved] : [] }],
    })
    await waitFor(() => expect(listeners.has("vault-file-changed")).toBe(true))
    act(() =>
      listeners.get("vault-file-changed")!({
        payload: { kind: "remove", path: "/vault/Folder/Note.md" },
      }),
    )
    await new Promise((resolve) => setTimeout(resolve, 500))
    const doc = useDocStore.getState().openDocs.note
    expect(doc?.content).toBe("open text")
    expect(doc?.path).toBe("/vault/Folder/Note.md")
    expect(doc?.externallyDeleted).toBe(true)
    expect(doc?.externallyArchived).toBe(true)
    expect(useTabsStore.getState().tabs.some((tab) => tab.fileId === "note")).toBe(true)
    expect(writeNote).not.toHaveBeenCalled()
    expect(writeFile).not.toHaveBeenCalled()
  })
})

describe("property changes from another window", () => {
  it("rereads open properties without replacing the note text", async () => {
    const listeners = new Map<string, (event: { payload: unknown }) => void>()
    vi.mocked(listen).mockImplementation(async (name, handler) => {
      listeners.set(name, handler as (event: { payload: unknown }) => void)
      return () => {
        listeners.delete(name)
      }
    })
    vi.mocked(isTauri).mockReturnValue(true)
    const fresh = { hasFrontmatter: true, properties: [], customProperties: [] }
    vi.mocked(getNoteProperties).mockResolvedValue(fresh)
    useVaultStore.setState({ vault: "/vault", backendGeneration: 7 })
    const view = renderHook(() => useVaultData())
    await waitFor(() => expect(view.result.current.treeItems).toEqual(tree))
    act(() =>
      useDocStore.getState().setDoc("note", {
        id: "note",
        path: "/vault/Folder/Note.md",
        title: "Note",
        content: "local text",
        source: "old source",
        revision: "r1",
        created: "",
        modified: "",
        wordCount: 2,
        noteProperties: { hasFrontmatter: false, properties: [], customProperties: [] },
      }),
    )
    await waitFor(() => expect(listeners.has("amby:properties-written")).toBe(true))
    act(() => listeners.get("amby:properties-written")!({ payload: 7 }))
    await waitFor(() => expect(useDocStore.getState().openDocs.note.noteProperties).toEqual(fresh))
    expect(useDocStore.getState().openDocs.note.content).toBe("local text")
    expect(useDocStore.getState().openDocs.note.revision).toBe("r1")
  })
})

describe("vault tree component lifecycle", () => {
  it("restores the active tree on remount without replacing live documents or view state", async () => {
    const first = renderHook(() => useVaultData())
    await waitFor(() => expect(first.result.current.treeItems).toEqual(tree))
    act(() => {
      useDocStore.getState().setDoc("note", {
        id: "note",
        path: "/vault/Folder/Note.md",
        title: "Note",
        content: "Unsaved text",
        created: "",
        modified: "",
        wordCount: 2,
        source: "Unsaved text",
      })
      useDocStore.getState().markUnsaved("note")
      useTabsStore.getState().openItem({ kind: "document", fileId: "note", title: "Note" })
      useViewStateStore.getState().toggleTreeItem("folder")
    })
    const tabs = useTabsStore.getState().tabs
    first.unmount()
    // The persisted last-opened path can lag behind the live workspace.
    vi.mocked(loadWorkspaces).mockResolvedValue({
      schemaVersion: 1,
      recent: [],
      lastOpened: "/stale-vault",
    })

    const second = renderHook(() => useVaultData())
    await waitFor(() => expect(second.result.current.treeItems).toEqual(tree))
    expect(useTabsStore.getState().tabs).toBe(tabs)
    expect(useDocStore.getState().openDocs.note.content).toBe("Unsaved text")
    expect(useDocStore.getState().unsavedFileIds.has("note")).toBe(true)
    expect(useViewStateStore.getState().closedTreeIds.has("folder")).toBe(true)
    expect(loadVaultData).toHaveBeenCalledTimes(1)
    expect(loadSession).toHaveBeenCalledTimes(1)
    expect(loadActiveVaultData).toHaveBeenCalledTimes(1)

    act(() => useViewStateStore.getState().toggleFavorite("note"))
    await waitFor(() => expect(setVaultFavorite).toHaveBeenCalledWith("note", true, 7))
    expect(saveSession).not.toHaveBeenCalled()
  })

  it("reloads the existing desktop vault without reactivating it or restoring a session", async () => {
    vi.mocked(isTauri).mockReturnValue(true)
    useVaultStore.setState({ vault: "/vault", backendGeneration: 7 })
    const view = renderHook(() => useVaultData())
    await waitFor(() => expect(view.result.current.treeItems).toEqual(tree))
    expect(loadActiveVaultData).toHaveBeenCalledTimes(1)
    expect(loadVaultData).not.toHaveBeenCalled()
    expect(loadSession).not.toHaveBeenCalled()
    expect(useVaultStore.getState().backendGeneration).toBe(7)
  })

  it("closes the current vault only after preserving its session", async () => {
    const view = renderHook(() => useVaultData())
    await waitFor(() => expect(view.result.current.treeItems).toEqual(tree))
    act(() => {
      useTabsStore.getState().openItem({ kind: "document", fileId: "note", title: "Note" })
      useDocStore.getState().setDoc("note", {
        id: "note",
        path: "/vault/Folder/Note.md",
        title: "Note",
        content: "Saved text",
        source: "Saved text",
        created: "",
        modified: "",
        wordCount: 2,
      })
    })
    let finishSave: (() => void) | undefined
    vi.mocked(saveSession).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSave = resolve
        }),
    )
    let closing!: Promise<void>
    act(() => {
      closing = view.result.current.loadVault(null)
    })
    await waitFor(() => expect(finishSave).toBeDefined())
    expect(useVaultStore.getState().vault).toBe("/vault")
    expect(useDocStore.getState().openDocs.note.content).toBe("Saved text")
    await act(async () => {
      finishSave!()
      await closing
    })
    expect(saveSession).toHaveBeenCalledWith(
      expect.objectContaining({ tabs: [{ fileId: "note", title: "Note" }] }),
    )
    expect(useVaultStore.getState().vault).toBeNull()
    expect(useVaultStore.getState().backendGeneration).toBeNull()
    expect(useDocStore.getState().openDocs).toEqual({})
    expect(useTabsStore.getState().tabs).toEqual([])
    expect(view.result.current.treeItems).toEqual([])
    await waitFor(() =>
      expect(saveWorkspaces).toHaveBeenCalledWith(expect.objectContaining({ lastOpened: null })),
    )
  })

  it("keeps the loaded tree if refreshing the same vault fails, and permits a retry", async () => {
    const view = renderHook(() => useVaultData())
    await waitFor(() => expect(view.result.current.treeItems).toEqual(tree))
    vi.mocked(loadActiveVaultData).mockRejectedValueOnce(new Error("temporarily unavailable"))
    await act(() => view.result.current.loadVault("/vault"))
    expect(view.result.current.treeItems).toEqual(tree)
    const updated = [
      ...tree,
      { id: "new-note", path: "/vault/New.md", name: "New", type: "file" as const },
    ]
    vi.mocked(loadActiveVaultData).mockResolvedValueOnce({ ...loaded, tree: updated })
    await act(() => view.result.current.loadVault("/vault"))
    expect(view.result.current.treeItems).toEqual(updated)
  })
})

describe("note window session isolation", () => {
  const session: SessionFile = {
    schemaVersion: 1,
    tabs: [
      { fileId: "other", title: "Other" },
      { fileId: "note", title: "Note" },
    ],
    activeFileId: "other",
    locked: ["note"],
    viewModes: { note: "source" },
    nestedNotesPlacements: {},
    closedTreeIds: ["folder"],
  }
  const windowTree: TreeItem[] = [
    ...tree,
    { id: "other", name: "Other", path: "/vault/Other.md", type: "file" },
  ]

  beforeEach(() => {
    vi.mocked(loadIconsFavorites).mockResolvedValue({ icons: { note: "📓" }, favorites: ["note"] })
    vi.mocked(loadSession).mockResolvedValue(session)
    vi.mocked(loadActiveVaultData).mockResolvedValue({ ...loaded, tree: windowTree })
    vi.mocked(loadVaultData).mockResolvedValue({ ...loaded, tree: windowTree })
  })

  it.each([
    { desktop: true, restoreSession: true },
    { desktop: true, restoreSession: false },
    { desktop: false, restoreSession: true },
  ])(
    "opens only the requested note after delayed hydration ($desktop, $restoreSession)",
    async ({ desktop, restoreSession }) => {
      vi.mocked(isTauri).mockReturnValue(desktop)
      currentWindow.label = "note-test"
      window.history.replaceState({}, "", "/?ambyFile=note")
      const prefs = useSettingsStore.getState().prefs
      useSettingsStore.setState({
        prefs: { ...prefs, startup: { ...prefs.startup, restoreSession } },
      })
      let finishSession!: (value: SessionFile) => void
      vi.mocked(loadSession).mockReturnValueOnce(
        new Promise((resolve) => {
          finishSession = resolve
        }),
      )

      const view = renderHook(() => useVaultData())
      await waitFor(() => expect(loadSession).toHaveBeenCalled())
      expect(useTabsStore.getState().tabs).toEqual([])
      await act(async () => finishSession(session))

      const tabs = useTabsStore.getState().tabs
      expect(tabs).toEqual([
        expect.objectContaining({ kind: "document", fileId: "note", title: "Note" }),
      ])
      expect(useTabsStore.getState().activeTabKey).toBe(tabs[0].key)
      expect(useViewStateStore.getState().iconOverrides.note).toBe("📓")
      expect(useViewStateStore.getState().favorites.has("note")).toBe(true)
      expect(useViewStateStore.getState().closedTreeIds.has("folder")).toBe(true)
      expect(view.result.current.treeItems).toEqual(windowTree)
      if (desktop) expect(loadVaultData).not.toHaveBeenCalled()

      // A watcher refresh and rerender must not append or replace the launch tab.
      await act(() => view.result.current.refreshTree())
      expect(useTabsStore.getState().tabs).toHaveLength(1)
      expect(useTabsStore.getState().activeTabKey).toBe(tabs[0].key)
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 450))
      })
      expect(saveSession).not.toHaveBeenCalled()
      expect(saveWorkspaces).not.toHaveBeenCalled()
    },
  )

  it("does not fall back to the main session when the requested note is missing", async () => {
    vi.mocked(isTauri).mockReturnValue(true)
    currentWindow.label = "note-missing"
    window.history.replaceState({}, "", "/?ambyFile=missing")
    const view = renderHook(() => useVaultData())
    await waitFor(() => expect(view.result.current.treeItems).toEqual(windowTree))
    expect(useViewStateStore.getState().favorites.has("note")).toBe(true)
    expect(useTabsStore.getState().tabs).toEqual([])
  })

  it("still restores the saved tabs and active selection in the main workspace", async () => {
    renderHook(() => useVaultData())
    await waitFor(() => expect(useTabsStore.getState().tabs).toHaveLength(2))
    const { tabs, activeTabKey } = useTabsStore.getState()
    expect(tabs.map((tab) => tab.fileId)).toEqual(["other", "note"])
    expect(tabs.find((tab) => tab.key === activeTabKey)?.fileId).toBe("other")
  })
})
