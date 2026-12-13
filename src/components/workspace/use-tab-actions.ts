import i18n from "@/lib/i18n"
import {
  GRAPH_TAB_FILE_ID,
  useTabsStore,
  type SplitPaneOptions,
  type Tab,
  type TabTarget,
} from "./use-tabs-store"
import { findTabTreeItem, treeItemTabTarget } from "./tab-target"
import { projectBundleFolders } from "./tree/bundle-folders"
import { collectRestorableTabFileIds, hasRestorableTabFile } from "./workspace-mutations"
import type { TreeItem } from "./sidebar-tree"
import { flushEditorSerializations } from "./tiptap/editor-serialization-lifecycle"
import { logger } from "@/lib/logger"
import { moduleHost } from "@/lib/modules/host"
import { useDocStore } from "./use-doc-store"

/** The last back/forward step asked of each tab: a slower read never overrides a later step. */
const historyRequests = new Map<string, number>()

interface UseTabActionsParams {
  activeTab: Tab | null
  activeTabKey: string
  tabs: Tab[]
  treeItems: TreeItem[]
  canGoBack: boolean
  canGoForward: boolean
  /** Loads a note or Canvas buffer without changing tab structure. */
  navigateToFile: (fileId: string) => Promise<void>
  /** Re-evaluate document-buffer lifetime after tab ownership changes. */
  onTabUsageChanged?: () => void
}

/**
 * Tab navigation + lifecycle: back/forward through a tab's history, switch the
 * active tab, split panes horizontally/vertically, close one or all tabs.
 *
 * Opening items is owned by useFileActions and the tabs store.
 */
export function useTabActions({
  activeTab,
  activeTabKey,
  tabs,
  treeItems,
  canGoBack,
  canGoForward,
  navigateToFile,
  onTabUsageChanged,
}: UseTabActionsParams) {
  const { setTabs, setActiveTabKey, splitPane, closeTab, closeAllTabs, reopenClosedTab } =
    useTabsStore.getState()

  /** A history entry is a file of the tree, a built-in virtual page (graph), or a plugin tab. */
  function historyTarget(fileId: string): TabTarget | null {
    if (fileId === GRAPH_TAB_FILE_ID)
      return { kind: "graph", fileId, title: i18n.t("workspace.graphTab") }
    const contributed = moduleHost.tabKinds.resolveHistoryTarget(fileId, i18n.t)
    if (contributed) return contributed
    // When a plugin is disabled or removed, a previously recorded creative history entry still
    // resolves to a creative tab so the tab displays the plugin-required fallback screen.
    if (fileId.startsWith("creative:")) {
      return { kind: "creative", fileId, title: i18n.t("settings.modules.creative") }
    }
    const item = findTabTreeItem(treeItems, fileId)
    return item ? treeItemTabTarget(item) : null
  }

  async function goToHistoryIndexForTab(targetTab: Tab, newIndex: number) {
    flushEditorSerializations()
    const fileId = targetTab.history[newIndex]
    const target = fileId ? historyTarget(fileId) : null
    if (!target) return
    const step = () => {
      setTabs((prev) =>
        prev.map((t) =>
          t.key !== targetTab.key ? t : { ...t, ...target, historyIndex: newIndex },
        ),
      )
      onTabUsageChanged?.()
    }
    // A page without a file, or a note still in memory, is shown at once. Any other file is read
    // first and the tab turns to it only then, as opening from the tree does, so the tab never
    // shows an empty page while the file loads. Every step outdates a read still on its way.
    const request = (historyRequests.get(targetTab.key) ?? 0) + 1
    historyRequests.set(targetTab.key, request)
    const isVirtual =
      target.kind === "graph" ||
      target.kind === "creative" ||
      moduleHost.tabKinds.isVirtualKind(target.kind)
    if (isVirtual || useDocStore.getState().openDocs[fileId]) {
      step()
      if (!isVirtual) void navigateToFile(fileId)
      return
    }
    try {
      await navigateToFile(fileId)
    } catch {
      // Navigation is best effort: the tab still turns, as it did before the read came first.
    }
    // A later step of this tab, or the tab having moved on meanwhile, wins over this one.
    if (historyRequests.get(targetTab.key) !== request) return
    const current = useTabsStore.getState().tabs.find((t) => t.key === targetTab.key)
    if (!current || current.historyIndex !== targetTab.historyIndex) return
    step()
  }

  // A header may hand its click event straight in (`onClick={onBack}`): only a string names a tab.
  function handleBack(key?: unknown) {
    const tabKey = typeof key === "string" ? key : undefined
    const targetTab = tabKey ? (tabs.find((t) => t.key === tabKey) ?? null) : activeTab
    if (!targetTab) return
    const tabCanGoBack = tabKey ? targetTab.historyIndex > 0 : canGoBack
    if (!tabCanGoBack) return
    return goToHistoryIndexForTab(targetTab, targetTab.historyIndex - 1)
  }

  function handleForward(key?: unknown) {
    const tabKey = typeof key === "string" ? key : undefined
    const targetTab = tabKey ? (tabs.find((t) => t.key === tabKey) ?? null) : activeTab
    if (!targetTab) return
    const tabCanGoForward = tabKey
      ? targetTab.historyIndex < targetTab.history.length - 1
      : canGoForward
    if (!tabCanGoForward) return
    return goToHistoryIndexForTab(targetTab, targetTab.historyIndex + 1)
  }

  const handleTabChange = (key: string) => {
    flushEditorSerializations()
    setActiveTabKey(key)
  }

  function handleSplitRight(options?: SplitPaneOptions) {
    flushEditorSerializations()
    logger.info("tab.split_right", { activeTabKey, ...options })
    return splitPane("horizontal", options)
  }

  function handleSplitDown(options?: SplitPaneOptions) {
    flushEditorSerializations()
    logger.info("tab.split_down", { activeTabKey, ...options })
    return splitPane("vertical", options)
  }

  const handleTabClose = (key: string) => {
    flushEditorSerializations()
    const state = useTabsStore.getState()
    const closingTab = state.tabs.find((t) => t.key === key)
    logger.info("tab.close", {
      key,
      title: closingTab?.title,
      fileId: closingTab?.fileId,
      kind: closingTab?.kind,
    })
    // Keep a pending autosave alive when a tab closes. The open document buffer
    // remains available until the queued write finishes, and cancelling here
    // could discard the last edit made just before closing the tab.
    closeTab(key)
    onTabUsageChanged?.()
  }

  function handleCloseAllTabs() {
    flushEditorSerializations()
    logger.info("tab.close_all", { count: tabs.length })
    closeAllTabs()
    onTabUsageChanged?.()
  }

  function handleReopenClosedTab() {
    if (useTabsStore.getState().recentlyClosed.length === 0) return
    flushEditorSerializations()
    let fileIds: Set<string> | undefined
    const restored = reopenClosedTab(({ kind, fileId }) => {
      if (kind === "graph") return fileId === GRAPH_TAB_FILE_ID
      const contribution = moduleHost.tabKinds.get(kind)
      if (contribution?.isVirtual) return true
      if (
        !contribution &&
        kind !== "document" &&
        kind !== "folder" &&
        kind !== "canvas" &&
        kind !== "sketch" &&
        kind !== "database"
      ) {
        return false
      }
      fileIds ??= collectRestorableTabFileIds(treeItems, projectBundleFolders(treeItems))
      return hasRestorableTabFile(fileId, fileIds, kind)
    })
    if (!restored) return
    // A note dropped from memory meanwhile (deleted, then restored from the trash) is read again,
    // as a history step does, so the reopened tab does not stay empty.
    const reopened = useTabsStore
      .getState()
      .tabs.find((tab) => tab.key === useTabsStore.getState().activeTabKey)
    if (
      reopened &&
      reopened.kind === "document" &&
      !useDocStore.getState().openDocs[reopened.fileId]
    ) {
      void navigateToFile(reopened.fileId).catch(() => {})
    }
    onTabUsageChanged?.()
  }

  return {
    handleBack,
    handleForward,
    handleTabChange,
    handleSplitRight,
    handleSplitDown,
    handleTabClose,
    handleCloseAllTabs,
    handleReopenClosedTab,
  }
}
