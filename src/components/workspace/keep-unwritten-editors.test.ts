// A tab action must not unmount an editor whose text cannot be written as Markdown (D14).
import { afterEach, beforeEach, expect, it } from "vitest"
import { registerEditorSerialization } from "./tiptap/editor-serialization-lifecycle"
import { listPaneLeaves } from "./split-tree"
import { useTabActions } from "./use-tab-actions"
import { useTabsStore, type Tab } from "./use-tabs-store"

const tab = (key: string, fileId = key, history = [fileId]): Tab => ({
  key,
  kind: "document",
  fileId,
  title: fileId,
  history,
  historyIndex: history.indexOf(fileId),
})
const target = (fileId: string) => ({ kind: "document" as const, fileId, title: fileId })
const store = () => useTabsStore.getState()
const keys = () => store().tabs.map((item) => item.key)
const paneOf = (key: string) =>
  listPaneLeaves(store().rootPane).find((leaf) => leaf.tabKeys.includes(key))!

let broken = true
let unregister = () => {}

function open(tabs: Tab[], activeTabKey: string, brokenTab = "bad") {
  useTabsStore.setState({ tabs, activeTabKey, recentlyClosed: [] })
  unregister = registerEditorSerialization({ tabKey: brokenTab, flush: () => !broken })
}

const actions = () => {
  const { tabs, activeTabKey } = store()
  const activeTab = tabs.find((item) => item.key === activeTabKey) ?? null
  // eslint-disable-next-line react-hooks/rules-of-hooks -- it holds no React state
  return useTabActions({
    activeTab,
    activeTabKey,
    tabs,
    treeItems: ["one", "two"].map((id) => ({ id, path: `/${id}.md`, name: id, type: "file" })),
    canGoBack: (activeTab?.historyIndex ?? 0) > 0,
    canGoForward: false,
    navigateToFile: async () => {},
  })
}

beforeEach(() => {
  broken = true
  store().unsplitAll()
  useTabsStore.setState({ tabs: [], activeTabKey: "" })
})
afterEach(() => unregister())

it("keeps the last tab until its text can be written", () => {
  open([tab("bad")], "bad")
  actions().handleTabClose("bad")
  expect(keys()).toEqual(["bad"])
  expect(store().recentlyClosed).toEqual([])
  broken = false
  actions().handleTabClose("bad")
  expect(keys()).toEqual([])
})

it("closes nothing on close all, and shows the tab that stops it", () => {
  open([tab("bad"), tab("good")], "good")
  actions().handleCloseAllTabs()
  expect(keys()).toEqual(["bad", "good"])
  expect(store().activeTabKey).toBe("bad")
  broken = false
  actions().handleCloseAllTabs()
  expect(keys()).toEqual([])
})

it("closes another tab and switches tabs freely", () => {
  open([tab("bad"), tab("good"), tab("more")], "bad")
  actions().handleTabChange("good")
  expect(store().activeTabKey).toBe("good")
  actions().handleTabClose("good")
  expect(keys()).toEqual(["bad", "more"])
})

it("opens a note beside the unwritten one instead of over it", () => {
  open([tab("bad")], "bad")
  store().openItem(target("two"))
  expect(store().tabs.map((item) => item.fileId)).toEqual(["bad", "two"])
  expect(store().activeTabKey).not.toBe("bad")
})

it("does not step back over unwritten text", async () => {
  open([tab("bad", "two", ["one", "two"])], "bad")
  await actions().handleBack()
  expect(store().tabs[0]).toMatchObject({ fileId: "two", historyIndex: 1 })
  broken = false
  await actions().handleBack()
  expect(store().tabs[0]).toMatchObject({ fileId: "one", historyIndex: 0 })
})

it("keeps the one editor that two tabs of a note share", () => {
  // In one pane a note open twice has one editor: the active tab's, else the first tab's.
  open([tab("first", "same"), tab("other"), tab("bad", "same")], "bad")
  actions().handleTabChange("other")
  expect(store().activeTabKey).toBe("bad")
  actions().handleTabClose("first")
  expect(keys()).toEqual(["other", "bad"])
  actions().handleTabChange("other")
  expect(store().activeTabKey).toBe("other")
})

it("scopes a split to the pane that would lose the editor", () => {
  open([tab("bad"), tab("good")], "good")
  store().splitPane("horizontal", { tabKey: "good", moveTab: true })
  const badPane = paneOf("bad").id
  const goodPane = paneOf("good").id
  expect(goodPane).not.toBe(badPane)

  store().moveTabToPane("bad", goodPane)
  expect(paneOf("bad").id).toBe(badPane)
  store().closePane(badPane)
  expect(keys()).toEqual(["bad", "good"])
  store().closePane(goodPane)
  expect(keys()).toEqual(["bad"])
})

it("does not move an unwritten editor into a new split, but opens a copy beside it", () => {
  open([tab("bad"), tab("good")], "bad")
  expect(store().splitPane("horizontal", { tabKey: "bad", moveTab: true })).toBeNull()
  expect(listPaneLeaves(store().rootPane)).toHaveLength(1)
  expect(store().splitPane("horizontal", { tabKey: "bad" })).not.toBeNull()
  expect(paneOf("bad").tabKeys).toContain("good")
})

it("closes the other tabs of a pane only when none of them holds unwritten text", () => {
  open([tab("bad"), tab("good")], "good")
  store().closeOtherTabsInPane(paneOf("good").id, "good")
  expect(keys()).toEqual(["bad", "good"])
  store().closeOtherTabsInPane(paneOf("bad").id, "bad")
  expect(keys()).toEqual(["bad"])
})
