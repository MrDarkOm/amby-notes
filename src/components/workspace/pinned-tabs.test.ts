import { beforeEach, describe, expect, it, vi } from "vitest"

const saveSession = vi.hoisted(() => vi.fn(async (_session: unknown) => undefined))
vi.mock("./app-config", () => ({ saveSession, SESSION_SCHEMA_VERSION: 1 }))

import { listPaneLeaves } from "./split-tree"
import { useTabsStore, type Tab } from "./use-tabs-store"
import { saveOpenSession } from "./vault/use-session-persistence"

const tab = (key: string, pinned?: boolean): Tab => ({
  key,
  kind: "document",
  fileId: `${key}.md`,
  title: key,
  history: [`${key}.md`],
  historyIndex: 0,
  ...(pinned ? { pinned } : {}),
})

const store = () => useTabsStore.getState()
const keys = () => store().tabs.map((item) => item.key)
const paneKeys = () => listPaneLeaves(store().rootPane).map((leaf) => leaf.tabKeys)

beforeEach(() => {
  store().setTabs([])
  store().unsplitAll()
  useTabsStore.setState({ recentlyClosed: [] })
  store().setTabs([tab("a"), tab("b"), tab("c"), tab("d")])
  store().setActiveTabKey("a")
})

describe("pinned tabs", () => {
  it("stand first, in the order they were pinned, and go back behind them when unpinned", () => {
    store().setTabPinned("c", true)
    store().setTabPinned("d", true)
    expect(keys()).toEqual(["c", "d", "a", "b"])
    expect(paneKeys()).toEqual([["c", "d", "a", "b"]])
    expect(store().activeTabKey).toBe("a")
    store().setTabPinned("c", false)
    expect(keys()).toEqual(["d", "c", "a", "b"])
    expect(store().tabs[1].pinned).toBeUndefined()
  })

  it("keep their place when another tab is dropped among them", () => {
    store().setTabPinned("c", true)
    const pane = store().activePaneId
    store().moveTabToPane("b", pane, 0)
    expect(keys()).toEqual(["c", "b", "a", "d"])
    store().moveTabToPane("c", pane, 4)
    expect(keys()[0]).toBe("c")
    expect(paneKeys()[0][0]).toBe("c")
  })

  it("stay when the others are closed, and all others can still be closed", () => {
    store().setTabPinned("c", true)
    store().closeOtherTabsInPane(store().activePaneId, "a")
    expect(keys()).toEqual(["c", "a"])
    store().closeAllTabs()
    expect(keys()).toEqual(["c"])
    expect(store().activeTabKey).toBe("c")
    // Asked for by name, a pinned tab closes, and comes back pinned.
    store().closeTab("c")
    expect(keys()).toEqual([])
    store().reopenClosedTab(() => true)
    expect(store().tabs[0]).toMatchObject({ title: "c", pinned: true })
  })

  it("keep their page: another one opens in a tab of its own", () => {
    store().setTabPinned("a", true)
    store().openItem({ kind: "document", fileId: "new.md", title: "new" })
    expect(store().tabs.find((item) => item.key === "a")?.fileId).toBe("a.md")
    expect(store().tabs).toHaveLength(5)
    expect(store().tabs.find((item) => item.key === store().activeTabKey)?.fileId).toBe("new.md")
    // A page that is open already is shown, not opened twice.
    store().setActiveTabKey("a")
    store().openItem({ kind: "document", fileId: "b.md", title: "b" })
    expect(store().activeTabKey).toBe("b")
    store().setActiveTabKey("a")
    store().openItem({ kind: "document", fileId: "b.md", title: "b" }, false, { inPlace: true })
    expect(store().tabs).toHaveLength(5)
  })

  it("are pinned in one pane: a split shows an ordinary copy", () => {
    store().setTabPinned("a", true)
    store().splitPane("horizontal", { tabKey: "a" })
    expect(
      store()
        .tabs.filter((item) => item.fileId === "a.md")
        .map((t) => !!t.pinned),
    ).toEqual([true, false])
  })

  it("are written to the session", async () => {
    store().setTabPinned("b", true)
    await saveOpenSession(() => false)
    expect(saveSession.mock.lastCall?.[0]).toMatchObject({
      tabs: [
        { fileId: "b.md", title: "b", pinned: true },
        { fileId: "a.md", title: "a" },
        { fileId: "c.md", title: "c" },
        { fileId: "d.md", title: "d" },
      ],
    })
  })
})
