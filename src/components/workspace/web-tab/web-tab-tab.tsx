import { Globe } from "lucide-react"
import i18n from "@/lib/i18n"
import type { ExtensionApi } from "@/lib/modules/host"
import { flushEditorSerializations } from "../tiptap/editor-serialization-lifecycle"
import { useTabsStore, type Tab } from "../use-tabs-store"
import { WEB_TAB_PREFIX, webTabAddress, webTabTitle } from "./web-tab"
import { WebTabPage } from "./web-tab-page"
import { useWebTabStore } from "./web-tab-store"
import { destroyAllWebViews, watchWebViewOwners } from "./web-view-sessions"

const target = (address: string) => ({
  kind: "web" as const,
  fileId: `${WEB_TAB_PREFIX}${address}`,
  title: webTabTitle(address, i18n.t("webTab.tab")),
})

function openWebTab(address: string): void {
  flushEditorSerializations()
  useTabsStore.getState().openItem(target(address), true)
}

/** Drops web pages from a tab's history: Back could not pass an entry whose tab kind is gone. */
function withoutWebHistory<T extends Pick<Tab, "history" | "historyIndex">>(tab: T): T {
  if (!tab.history.some((entry) => entry.startsWith(WEB_TAB_PREFIX))) return tab
  const kept = (entry: string) => !entry.startsWith(WEB_TAB_PREFIX)
  const history = tab.history.filter(kept)
  const before = tab.history.slice(0, tab.historyIndex + 1).filter(kept).length
  return { ...tab, history, historyIndex: Math.max(0, before - 1) }
}

function closeAllWebTabs(): void {
  // A pane that held only web tabs collapses, which mounts the other editors anew.
  flushEditorSerializations()
  useTabsStore.setState((state) => ({
    tabs: state.tabs.filter((tab) => tab.kind !== "web").map(withoutWebHistory),
    recentlyClosed: state.recentlyClosed.map((entry) => ({
      ...entry,
      tab: withoutWebHistory(entry.tab),
    })),
    activePaneId: state.activePaneId,
  }))
}

/**
 * Registers the `"web"` tab kind, exposes the create-menu action, and watches tab/vault lifecycle.
 * The returned disposer tears everything down when the Browser module is switched off.
 */
export async function installWebTabModule(api: ExtensionApi): Promise<() => Promise<void>> {
  // Views of an earlier load of the application window have no owner any more.
  await destroyAllWebViews()
  const unregister = api.tabKinds.register({
    kind: "web",
    isVirtual: true,
    resolveHistoryTarget: (fileId) =>
      fileId.startsWith(WEB_TAB_PREFIX) ? target(webTabAddress(fileId)) : null,
    getTabIcon: () => ({ Icon: Globe }),
    render: ({ tab }) => <WebTabPage key={`${tab.key} ${tab.fileId}`} tab={tab} />,
  })
  const unwatch = watchWebViewOwners()
  useWebTabStore.getState().setOpenWebPage(openWebTab)
  return async () => {
    useWebTabStore.getState().setOpenWebPage(null)
    unwatch()
    closeAllWebTabs()
    unregister()
    await destroyAllWebViews()
  }
}
