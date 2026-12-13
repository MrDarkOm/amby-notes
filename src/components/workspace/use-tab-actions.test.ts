import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { collectDocumentBufferUsage } from "./document-buffer-lifecycle"
import { useTabActions } from "./use-tab-actions"
import { moduleHost } from "@/lib/modules/host"
import { GRAPH_TAB_FILE_ID, useTabsStore, type Tab } from "./use-tabs-store"
import { findPaneLeaf } from "./split-tree"
import { useVaultStore } from "./use-vault-store"
import type { TreeItem } from "./sidebar-tree"

const tab = (key: string, fileId: string): Tab => ({
  key,
  kind: "document",
  fileId,
  title: fileId,
  history: [fileId],
  historyIndex: 0,
})

describe("useTabActions buffer ownership", () => {
  beforeEach(() => {
    useTabsStore.setState({ tabs: [], activeTabKey: "" })
  })

  it("re-evaluates usage after closing a tab", async () => {
    const tabs = [tab("first", "one"), tab("second", "two")]
    useTabsStore.setState({ tabs, activeTabKey: "first" })
    let usageAfterClose: ReturnType<typeof collectDocumentBufferUsage> = new Map()
    const actions = useTabActions({
      activeTab: tabs[0],
      activeTabKey: "first",
      tabs,
      treeItems: [],
      canGoBack: false,
      canGoForward: false,
      navigateToFile: async () => {},
      onTabUsageChanged: () => {
        const state = useTabsStore.getState()
        usageAfterClose = collectDocumentBufferUsage(state.tabs, state.activeTabKey)
      },
    })

    actions.handleTabClose("second")

    expect(useTabsStore.getState()).toMatchObject({
      activeTabKey: "first",
      tabs: [tabs[0]],
    })
    expect(usageAfterClose.has("two")).toBe(false)
  })

  it("restores the correct view type while going back and forward through mixed history", async () => {
    const treeItems: TreeItem[] = [
      { id: "note", path: "/vault/Note.md", name: "Note", type: "file" },
      { id: "folder", path: "/vault/Folder", name: "Folder", type: "folder", children: [] },
      {
        id: "canvas:/vault/Board.canvas",
        path: "/vault/Board.canvas",
        name: "Board",
        type: "canvas",
      },
    ]
    const history = ["note", "folder", "/vault/Board.canvas"]
    useTabsStore.setState({
      tabs: [
        {
          key: "active",
          kind: "canvas",
          fileId: history[2],
          title: "Board",
          history,
          historyIndex: 2,
        },
      ],
      activeTabKey: "active",
    })
    const loaded: string[] = []
    function useHistoryActions() {
      const state = useTabsStore.getState()
      return useTabActions({
        ...state,
        activeTab: state.tabs[0],
        treeItems,
        canGoBack: state.tabs[0].historyIndex > 0,
        canGoForward: state.tabs[0].historyIndex < 2,
        navigateToFile: async (id) => {
          loaded.push(id)
        },
      })
    }
    await useHistoryActions().handleBack()
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      kind: "folder",
      fileId: "folder",
      title: "Folder",
    })
    await useHistoryActions().handleBack()
    expect(useTabsStore.getState().tabs[0]).toMatchObject({ kind: "document", fileId: "note" })
    await useHistoryActions().handleForward()
    await useHistoryActions().handleForward()
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      kind: "canvas",
      fileId: history[2],
      title: "Board",
    })
    expect(useTabsStore.getState().tabs).toHaveLength(1)
    expect(loaded).toEqual(["folder", "note", "folder", history[2]])
  })

  it("goes back and forward when a header hands its click event in place of a tab key", async () => {
    const treeItems: TreeItem[] = [
      { id: "first", path: "/vault/First.md", name: "First", type: "file" },
      { id: "second", path: "/vault/Second.md", name: "Second", type: "file" },
    ]
    useTabsStore.setState({
      tabs: [{ ...tab("active", "second"), history: ["first", "second"], historyIndex: 1 }],
      activeTabKey: "active",
    })
    function useHistoryActions() {
      const state = useTabsStore.getState()
      return useTabActions({
        ...state,
        activeTab: state.tabs[0],
        treeItems,
        canGoBack: state.tabs[0].historyIndex > 0,
        canGoForward: state.tabs[0].historyIndex < state.tabs[0].history.length - 1,
        navigateToFile: async () => undefined,
      })
    }
    // `onClick={onBack}` passes the event: the active tab must still go back.
    const click = { type: "click" } as unknown as string
    await useHistoryActions().handleBack(click)
    expect(useTabsStore.getState().tabs[0]).toMatchObject({ fileId: "first", historyIndex: 0 })
    await useHistoryActions().handleForward(click)
    expect(useTabsStore.getState().tabs[0]).toMatchObject({ fileId: "second", historyIndex: 1 })
  })

  it("turns the tab back only once the earlier note is read, so no empty page shows", async () => {
    const treeItems: TreeItem[] = [
      { id: "first", path: "/vault/First.md", name: "First", type: "file" },
      { id: "second", path: "/vault/Second.md", name: "Second", type: "file" },
    ]
    useTabsStore.setState({
      tabs: [{ ...tab("active", "second"), history: ["first", "second"], historyIndex: 1 }],
      activeTabKey: "active",
    })
    let finishRead = () => {}
    const state = useTabsStore.getState()
    const pending = useTabActions({
      ...state,
      activeTab: state.tabs[0],
      treeItems,
      canGoBack: true,
      canGoForward: false,
      navigateToFile: () =>
        new Promise<void>((resolve) => {
          finishRead = resolve
        }),
    }).handleBack()
    expect(useTabsStore.getState().tabs[0]).toMatchObject({ fileId: "second", historyIndex: 1 })
    finishRead()
    await pending
    expect(useTabsStore.getState().tabs[0]).toMatchObject({ fileId: "first", historyIndex: 0 })
  })

  it("passes through the link graph: note → graph → note and back again", async () => {
    const treeItems: TreeItem[] = [
      { id: "first", path: "/vault/First.md", name: "First", type: "file" },
      { id: "second", path: "/vault/Second.md", name: "Second", type: "file" },
    ]
    useTabsStore.setState({ tabs: [tab("active", "first")], activeTabKey: "active" })
    const { openItem } = useTabsStore.getState()
    openItem({ kind: "graph", fileId: GRAPH_TAB_FILE_ID, title: "Graph" })
    openItem({ kind: "document", fileId: "second", title: "Second" })
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      history: ["first", GRAPH_TAB_FILE_ID, "second"],
      historyIndex: 2,
    })

    const loaded: string[] = []
    function useHistoryActions() {
      const state = useTabsStore.getState()
      const active = state.tabs[0]
      return useTabActions({
        ...state,
        activeTab: active,
        treeItems,
        canGoBack: active.historyIndex > 0,
        canGoForward: active.historyIndex < active.history.length - 1,
        navigateToFile: async (id) => {
          loaded.push(id)
        },
      })
    }
    await useHistoryActions().handleBack()
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      kind: "graph",
      fileId: GRAPH_TAB_FILE_ID,
      historyIndex: 1,
    })
    await useHistoryActions().handleBack()
    expect(useTabsStore.getState().tabs[0]).toMatchObject({ kind: "document", fileId: "first" })
    await useHistoryActions().handleForward()
    expect(useTabsStore.getState().tabs[0]).toMatchObject({ kind: "graph" })
    await useHistoryActions().handleForward()
    expect(useTabsStore.getState().tabs[0]).toMatchObject({ kind: "document", fileId: "second" })
    expect(useTabsStore.getState().tabs).toHaveLength(1)
    // The graph has no file to load.
    expect(loaded).toEqual(["first", "second"])
  })
})

describe("contributed virtual tab kinds in the tab history", () => {
  const TEST_PLUGIN_ID = "amby.test-tab-kind"
  const treeItems: TreeItem[] = [{ id: "note", path: "/vault/Note.md", name: "Note", type: "file" }]
  const titles: Record<string, string> = { w1: "Мастерская", hills: "Холмы" }
  const creativeFileId = (projectId: string, sectionId?: string) =>
    sectionId ? `creative:${projectId}#${sectionId}` : `creative:${projectId}`
  const target = (projectId: string, sectionId?: string) => ({
    kind: "creative" as const,
    fileId: creativeFileId(projectId, sectionId),
    title: titles[projectId] ?? projectId,
  })

  beforeEach(() => {
    useTabsStore.setState({ tabs: [], activeTabKey: "" })
    moduleHost.tabKinds.register(
      {
        kind: "creative",
        isVirtual: true,
        resolveHistoryTarget: (fileId) => {
          if (!fileId.startsWith("creative:")) return null
          const [projectId] = fileId.slice("creative:".length).split("#")
          return { kind: "creative", fileId, title: titles[projectId] ?? projectId }
        },
        render: () => null,
      },
      TEST_PLUGIN_ID,
    )
  })
  afterEach(() => {
    moduleHost.tabKinds.unregisterAllForModule(TEST_PLUGIN_ID)
  })

  function stepper() {
    const loaded: string[] = []
    const useActions = () => {
      const state = useTabsStore.getState()
      const active = state.tabs[0]
      return useTabActions({
        ...state,
        activeTab: active,
        treeItems,
        canGoBack: active.historyIndex > 0,
        canGoForward: active.historyIndex < active.history.length - 1,
        navigateToFile: async (id) => {
          loaded.push(id)
        },
      })
    }
    return { loaded, useActions }
  }

  it("walks workshop → story → section → note in one tab, and back through every step", async () => {
    const { openItem } = useTabsStore.getState()
    openItem(target("w1"))
    openItem(target("hills"))
    // A section tab is a step of the history and never jumps to another tab.
    openItem(target("hills", "characters"), false, { inPlace: true })
    openItem({ kind: "document", fileId: "note", title: "Note" })
    const tab = useTabsStore.getState().tabs
    expect(tab).toHaveLength(1)
    expect(tab[0]).toMatchObject({
      history: ["creative:w1", "creative:hills", "creative:hills#characters", "note"],
      historyIndex: 3,
      kind: "document",
    })

    const { useActions, loaded } = stepper()
    await useActions().handleBack()
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      kind: "creative",
      fileId: "creative:hills#characters",
      title: "Холмы",
    })
    await useActions().handleBack()
    expect(useTabsStore.getState().tabs[0]).toMatchObject({ fileId: "creative:hills" })
    await useActions().handleBack()
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      fileId: "creative:w1",
      title: "Мастерская",
      historyIndex: 0,
    })
    await useActions().handleForward()
    await useActions().handleForward()
    await useActions().handleForward()
    expect(useTabsStore.getState().tabs[0]).toMatchObject({ kind: "document", fileId: "note" })
    // Only the note has a file to load; a workshop page has none.
    expect(loaded).toEqual(["note"])
    expect(useTabsStore.getState().tabs).toHaveLength(1)
  })

  it("keeps a section step in the active tab although another tab shows that section", async () => {
    const { openItem } = useTabsStore.getState()
    openItem(target("hills", "notes"))
    openItem(target("hills"), true)
    const [first, second] = useTabsStore.getState().tabs
    expect(useTabsStore.getState().activeTabKey).toBe(second.key)
    openItem(target("hills", "notes"), false, { inPlace: true })
    const tabs = useTabsStore.getState().tabs
    expect(tabs).toHaveLength(2)
    expect(useTabsStore.getState().activeTabKey).toBe(second.key)
    expect(tabs[1].history).toEqual(["creative:hills", "creative:hills#notes"])
    expect(tabs[0]).toEqual(first)
  })

  it("does not repeat a page the tab shows already", async () => {
    const { openItem } = useTabsStore.getState()
    openItem(target("hills", "notes"))
    openItem(target("hills", "notes"), false, { inPlace: true })
    expect(useTabsStore.getState().tabs[0].history).toEqual(["creative:hills#notes"])
  })

  it("opens a tab of an earlier version, which has the overview entry and no history", async () => {
    // What every tab of an earlier version holds: `creative:<project>`, no history to step through.
    useTabsStore.setState({
      tabs: [
        {
          key: "old",
          kind: "creative",
          fileId: "creative:hills",
          title: "Холмы",
          history: [],
          historyIndex: 0,
        },
      ],
      activeTabKey: "old",
    })
    const { openItem } = useTabsStore.getState()
    openItem(target("hills", "characters"), false, { inPlace: true })
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      fileId: creativeFileId("hills", "characters"),
      history: ["creative:hills", "creative:hills#characters"],
      historyIndex: 1,
    })
    stepper().useActions().handleBack()
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      kind: "creative",
      fileId: "creative:hills",
      historyIndex: 0,
    })
  })

  it("steps back from a note opened on a page of an earlier version", async () => {
    useTabsStore.setState({
      tabs: [
        {
          key: "old",
          kind: "creative",
          fileId: "creative:w1",
          title: "Мастерская",
          history: [],
          historyIndex: 0,
        },
      ],
      activeTabKey: "old",
    })
    useTabsStore.getState().openItem({ kind: "document", fileId: "note", title: "Note" })
    expect(useTabsStore.getState().tabs[0].history).toEqual(["creative:w1", "note"])
    stepper().useActions().handleBack()
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      kind: "creative",
      fileId: "creative:w1",
    })
  })
})

describe("reopening closed tabs", () => {
  const tree = ["one", "two", "three", "before", "after"].map((id): TreeItem => ({
    id,
    path: `/vault/${id}.md`,
    name: id,
    type: "file",
  }))
  const navigateToFile = vi.fn(async (_id: string) => {})
  const state = useTabsStore.getState
  const active = () => state().tabs.find((item) => item.key === state().activeTabKey)
  const open = (id: string) => state().openItem({ kind: "document", fileId: id, title: id }, true)
  const useActions = (treeItems = tree) =>
    useTabActions({
      ...state(),
      activeTab: active() ?? null,
      treeItems,
      canGoBack: true,
      canGoForward: true,
      navigateToFile,
    })

  beforeEach(() => {
    useTabsStore.setState(useTabsStore.getInitialState(), true)
    useVaultStore.getState().setVault("/vault")
    navigateToFile.mockClear()
  })

  it("reads a reopened note that is no longer in memory", () => {
    open("one")
    const key = state().activeTabKey
    useActions().handleTabClose(key)
    useActions().handleReopenClosedTab()

    expect(active()?.fileId).toBe("one")
    expect(navigateToFile).toHaveBeenCalledWith("one")
  })

  it("reopens a single tab at its original pane and index with back and forward history", async () => {
    open("one")
    const originalPane = state().activePaneId
    const saved = { ...tab("saved", "two"), history: ["before", "two", "after"], historyIndex: 1 }
    state().setTabs([...state().tabs, saved])
    open("three")
    const otherPane = state().splitPane("horizontal", {
      target: { kind: "graph", fileId: GRAPH_TAB_FILE_ID, title: "Graph" },
    })
    expect(otherPane).not.toBe(originalPane)

    useActions().handleTabClose(saved.key)
    useActions().handleReopenClosedTab()

    expect(active()).toEqual({ ...saved, key: expect.any(String) })
    expect(active()?.key).not.toBe(saved.key)
    expect(state().activePaneId).toBe(originalPane)
    expect(findPaneLeaf(state().rootPane, originalPane)?.tabKeys[1]).toBe(active()?.key)
    expect(state().tabs.map((item) => item.fileId)).toEqual([
      "one",
      "two",
      "three",
      GRAPH_TAB_FILE_ID,
    ])

    await useActions().handleBack()
    expect(active()?.fileId).toBe("before")
    await useActions().handleForward()
    await useActions().handleForward()
    expect(active()?.fileId).toBe("after")
  })

  it.each(["close all", "close others", "close pane"] as const)(
    "reopens tabs in reverse closing order after %s",
    (path) => {
      if (path === "close pane") {
        open("before")
        state().splitPane("horizontal", {
          target: { kind: "document", fileId: "one", title: "one" },
        })
      } else {
        open("one")
      }
      open("two")
      open("three")
      const { activePaneId, activeTabKey } = state()
      const actions = useActions()
      if (path === "close all") actions.handleCloseAllTabs()
      if (path === "close others") state().closeOtherTabsInPane(activePaneId, activeTabKey)
      if (path === "close pane") state().closePane(activePaneId)
      const fallbackPane = state().activePaneId

      for (const id of path === "close others" ? ["one", "two"] : ["one", "two", "three"]) {
        actions.handleReopenClosedTab()
        expect(active()?.fileId).toBe(id)
        expect(state().activePaneId).toBe(fallbackPane)
      }
      const tabs = state().tabs
      actions.handleReopenClosedTab()
      expect(state().tabs).toBe(tabs)
    },
  )

  it("keeps the newest 20 entries and pops the newest first", () => {
    const items = Array.from({ length: 22 }, (_, index): TreeItem => ({
      id: String(index),
      name: String(index),
      path: `/vault/${index}.md`,
      type: "file",
    }))
    const actions = useActions(items)
    for (const { id } of items) {
      open(id)
      actions.handleTabClose(state().activeTabKey)
    }
    for (const item of items.slice(2).reverse()) {
      actions.handleReopenClosedTab()
      expect(active()?.fileId).toBe(item.id)
    }
    actions.handleReopenClosedTab()
    expect(state().tabs).toHaveLength(20)
  })

  it("clears closed tabs on a vault change and on closing the vault", () => {
    const actions = useActions()
    for (const nextVault of ["/other", null]) {
      open("one")
      actions.handleTabClose(state().activeTabKey)
      useVaultStore.getState().setVault(nextVault)
      actions.handleReopenClosedTab()
      expect(state().tabs).toEqual([])
    }
  })

  it("does not record tabs replaced by restore, deletion or reconciliation", () => {
    open("one")
    useActions().handleTabClose(state().activeTabKey)
    useTabsStore.setState({ tabs: [tab("restored", "two")], activeTabKey: "restored" })
    state().setTabs([])
    useActions().handleReopenClosedTab()
    expect(state().tabs.map((item) => item.fileId)).toEqual(["one"])
  })

  it("skips missing files and a tab whose plugin kind was unregistered", () => {
    const actions = useActions()
    open("one")
    actions.handleTabClose(state().activeTabKey)
    for (const [kind, fileId] of [
      ["document", "missing-note"],
      ["canvas", "/vault/Missing.canvas"],
      ["sketch", "/vault/Missing.excalidraw"],
      ["database", "database:missing"],
    ] as const) {
      state().openItem({ kind, fileId, title: "Missing" }, true)
      actions.handleTabClose(state().activeTabKey)
    }
    const unregister = moduleHost.tabKinds.register(
      { kind: "creative", isVirtual: true, render: () => null },
      "test.reopen",
    )
    try {
      state().openItem({ kind: "creative", fileId: "creative:missing", title: "Workshop" }, true)
      actions.handleTabClose(state().activeTabKey)
    } finally {
      unregister()
    }

    actions.handleReopenClosedTab()
    expect(state().tabs.map((item) => item.fileId)).toEqual(["one"])
  })

  it.each([
    ["canvas", "/vault/Board.canvas"],
    ["sketch", "/vault/Sketch.excalidraw"],
  ] as const)("reopens a %s tab whose path is stored under a prefixed tree ID", (kind, path) => {
    const target = { kind, fileId: path, title: "Drawing" }
    state().openItem(target)
    const actions = useActions([{ type: kind, id: `${kind}:${path}`, path, name: "Drawing" }])

    actions.handleTabClose(state().activeTabKey)
    actions.handleReopenClosedTab()

    expect(active()).toMatchObject(target)
  })

  it("activates a matching target in another pane and consumes the entry", () => {
    open("one")
    state().openItem({ kind: "database", fileId: "database:db", title: "DB" }, true)
    useActions().handleTabClose(state().activeTabKey)
    const pane = state().splitPane("horizontal", {
      target: { kind: "document", fileId: "db", title: "DB" },
    })
    const existing = active()
    state().setActiveTabKey(state().tabs[0].key)
    const items = [
      ...tree,
      { id: "db", path: "/vault/db.amby", name: "DB", type: "database" } as const,
    ]

    useActions(items).handleReopenClosedTab()
    expect(state().tabs).toHaveLength(2)
    expect(active()).toBe(existing)
    expect(state().activePaneId).toBe(pane)

    state().setTabs((tabs) => tabs.filter((item) => item.key !== existing?.key))
    useActions(items).handleReopenClosedTab()
    expect(state().tabs.map((item) => item.fileId)).toEqual(["one"])
  })
})
