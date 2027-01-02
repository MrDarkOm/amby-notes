import { beforeEach, describe, expect, it } from "vitest"

import { useTabsStore, type Tab, type TabTarget } from "./use-tabs-store"

function canvasTab(key: string): Tab {
  return {
    key,
    kind: "canvas",
    fileId: "/vault/board.canvas",
    title: "board",
    history: [],
    historyIndex: 0,
  }
}

describe("useTabsStore singleton tabs", () => {
  beforeEach(() => {
    useTabsStore.setState({ tabs: [], activeTabKey: "" })
  })

  it("atomically opens one Canvas tab across repeated calls", () => {
    const store = useTabsStore.getState()

    expect(store.openOrActivateSingletonTab(canvasTab("first"))).toBe("first")
    expect(store.openOrActivateSingletonTab(canvasTab("second"))).toBe("first")

    expect(useTabsStore.getState()).toMatchObject({
      activeTabKey: "first",
      tabs: [canvasTab("first")],
    })
  })
})

const targets: TabTarget[] = [
  { kind: "document", fileId: "note-id", title: "Note" },
  { kind: "folder", fileId: "folder:/vault/folder", title: "Folder" },
  { kind: "canvas", fileId: "/vault/board.canvas", title: "Board" },
  { kind: "database", fileId: "database-id", title: "Database" },
]

describe("ordinary item navigation", () => {
  beforeEach(() => useTabsStore.setState({ tabs: [], activeTabKey: "" }))

  it.each(targets)("replaces an active $kind tab with any other item type", (initial) => {
    const { openItem } = useTabsStore.getState()
    openItem(initial)
    const key = useTabsStore.getState().activeTabKey
    for (const target of targets.filter((item) => item.kind !== initial.kind)) {
      openItem(target)
      expect(useTabsStore.getState().tabs).toHaveLength(1)
      expect(useTabsStore.getState().tabs[0]).toMatchObject({ ...target, key })
      expect(useTabsStore.getState().activeTabKey).toBe(key)
    }
  })

  it.each(targets)(
    "activates the existing $kind tab without changing either tab's history",
    (target) => {
      const { openItem } = useTabsStore.getState()
      openItem(target)
      const existingKey = useTabsStore.getState().activeTabKey
      openItem({ kind: "document", fileId: "other", title: "Other" }, true)
      const originalTabs = useTabsStore.getState().tabs
      openItem(target)
      openItem(target)
      expect(useTabsStore.getState().tabs).toBe(originalTabs)
      expect(useTabsStore.getState().activeTabKey).toBe(existingKey)
    },
  )

  it.each(targets)("opens an extra $kind tab only when explicitly requested", (target) => {
    const { openItem } = useTabsStore.getState()
    openItem(target)
    openItem(target, true)
    const secondKey = useTabsStore.getState().activeTabKey
    expect(useTabsStore.getState().tabs).toHaveLength(2)
    openItem(target)
    expect(useTabsStore.getState().tabs).toHaveLength(2)
    expect(useTabsStore.getState().activeTabKey).toBe(secondKey)
  })

  it("drops forward history when navigating to a different item", () => {
    const { openItem } = useTabsStore.getState()
    openItem(targets[0])
    openItem(targets[1])
    useTabsStore.getState().setTabs((tabs) => [{ ...tabs[0], ...targets[0], historyIndex: 0 }])
    openItem(targets[2])
    expect(useTabsStore.getState().tabs[0].history).toEqual([targets[0].fileId, targets[2].fileId])
    expect(useTabsStore.getState().tabs[0].historyIndex).toBe(1)
  })

  it("keeps the graph in the tab history when a graph node is selected", () => {
    useTabsStore.setState({
      tabs: [
        {
          key: "graph",
          kind: "graph",
          fileId: "__graph__",
          title: "Graph",
          history: [],
          historyIndex: 0,
        },
      ],
      activeTabKey: "graph",
    })
    useTabsStore.getState().openItem(targets[0])
    expect(useTabsStore.getState().tabs).toEqual([
      { ...targets[0], key: "graph", history: ["__graph__", targets[0].fileId], historyIndex: 1 },
    ])
  })

  it("can create an explicit second database tab while normal opens stay singleton", () => {
    const { openItem } = useTabsStore.getState()
    const target = targets[3]
    openItem(target)
    const firstKey = useTabsStore.getState().activeTabKey
    openItem(target)
    expect(useTabsStore.getState().activeTabKey).toBe(firstKey)
    openItem(target, true)
    expect(useTabsStore.getState().tabs).toHaveLength(2)
    expect(useTabsStore.getState().activeTabKey).not.toBe(firstKey)
  })
})

describe("moving a tab within its pane", () => {
  function openThree() {
    const tab = (key: string): Tab => ({
      key,
      kind: "document",
      fileId: `note-${key}`,
      title: key,
      history: [],
      historyIndex: 0,
    })
    useTabsStore.getState().setTabs([tab("a"), tab("b"), tab("c")])
    useTabsStore.getState().setActiveTabKey("a")
  }
  const order = () => useTabsStore.getState().tabs.map((t) => t.key)
  const paneOrder = () => {
    const root = useTabsStore.getState().rootPane
    return root.type === "leaf" ? root.tabKeys : []
  }

  beforeEach(() => {
    useTabsStore.setState({ tabs: [], activeTabKey: "" })
    openThree()
  })

  it("moves a tab to a later slot, counting slots with the dragged tab still in place", () => {
    const paneId = useTabsStore.getState().activePaneId
    // Slot 2 is the gap between b and c.
    useTabsStore.getState().moveTabToPane("a", paneId, 2)
    expect(order()).toEqual(["b", "a", "c"])
    expect(paneOrder()).toEqual(["b", "a", "c"])
  })

  it("moves a tab to the end and to the start", () => {
    const paneId = useTabsStore.getState().activePaneId
    useTabsStore.getState().moveTabToPane("a", paneId, 3)
    expect(order()).toEqual(["b", "c", "a"])
    useTabsStore.getState().moveTabToPane("a", paneId, 0)
    expect(order()).toEqual(["a", "b", "c"])
    expect(paneOrder()).toEqual(["a", "b", "c"])
  })

  it("leaves the order alone when the tab is dropped on its own slot", () => {
    const paneId = useTabsStore.getState().activePaneId
    const before = useTabsStore.getState().tabs
    useTabsStore.getState().moveTabToPane("b", paneId, 1)
    useTabsStore.getState().moveTabToPane("b", paneId, 2)
    expect(order()).toEqual(["a", "b", "c"])
    expect(useTabsStore.getState().tabs).toBe(before)
  })
})

describe("closing a tab", () => {
  beforeEach(() => useTabsStore.setState({ tabs: [], activeTabKey: "" }))

  const openFour = () => {
    const { openItem } = useTabsStore.getState()
    for (const target of targets) openItem(target, true)
    return useTabsStore.getState().tabs.map((tab) => tab.key)
  }
  const closeActive = (key: string) => {
    const store = useTabsStore.getState()
    store.setActiveTabKey(key)
    store.closeTab(key)
    return useTabsStore.getState().activeTabKey
  }

  it("selects the next tab, so the strip does not jump to its end", () => {
    const [, second, third] = openFour()
    expect(closeActive(second)).toBe(third)
  })

  it("selects the previous tab when the last one is closed", () => {
    const [, , third, fourth] = openFour()
    expect(closeActive(fourth)).toBe(third)
  })
})
