import { listPaneLeaves, type PaneNode } from "./split-tree"
import type { Tab } from "@/lib/modules/host/tab-types"

/**
 * The tabs that have a document editor of their own. In one pane a file open in several tabs has
 * one editor: that of the active tab, else of the first one. Split panes give every tab its own.
 */
export function documentEditorTabs(tabs: Tab[], activeTabKey: string, isMultiPane: boolean): Tab[] {
  const openDocumentTabs = tabs.filter(
    (tab) =>
      tab.kind === "document" ||
      tab.kind === "canvas" ||
      tab.kind === "sketch" ||
      tab.kind === "database",
  )
  if (isMultiPane) return openDocumentTabs
  const representativeByFileId = new Map<string, Tab>()
  for (const tab of openDocumentTabs) {
    const current = representativeByFileId.get(tab.fileId)
    if (!current || tab.key === activeTabKey) representativeByFileId.set(tab.fileId, tab)
  }
  // Preserve the header tab order. Moving the active editor wrapper to the
  // front on every selection also moves its (potentially huge) DOM subtree,
  // which forces style/layout work before the newly selected tab can paint.
  return openDocumentTabs.filter((tab) => representativeByFileId.get(tab.fileId) === tab)
}

interface TabsLayout {
  tabs: Tab[]
  activeTabKey: string
  rootPane: PaneNode
}

/** Every editor of a layout by its place: another pane, tab or file is another editor. */
function editorsByPlace({ tabs, activeTabKey, rootPane }: TabsLayout): Map<string, string> {
  const leaves = listPaneLeaves(rootPane)
  const paneByTab = new Map(leaves.flatMap((leaf) => leaf.tabKeys.map((key) => [key, leaf.id])))
  return new Map(
    documentEditorTabs(tabs, activeTabKey, leaves.length > 1).map((tab) => [
      `${paneByTab.get(tab.key)}|${tab.key}:${tab.fileId}`,
      tab.key,
    ]),
  )
}

/** The keys of the tabs whose editor is unmounted when the layout changes from one to the other. */
export function tabsLosingEditor(from: TabsLayout, to: TabsLayout): string[] {
  const kept = editorsByPlace(to)
  return [...editorsByPlace(from)].filter(([place]) => !kept.has(place)).map(([, key]) => key)
}
