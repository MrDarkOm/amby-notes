import { Globe } from "lucide-react"
import i18n from "@/lib/i18n"
import { moduleHost } from "@/lib/modules/host/module-host"
import { flushEditorSerializations } from "../tiptap/editor-serialization-lifecycle"
import { useTabsStore } from "../use-tabs-store"
import { typedAddress, WEB_TAB_PREFIX, webTabAddress } from "./web-tab"
import { WebTabPage } from "./web-tab-page"
import { destroyAllWebViews, watchWebViewOwners } from "./web-view-sessions"

const target = (address: string) => ({
  kind: "web" as const,
  fileId: `${WEB_TAB_PREFIX}${address}`,
  title: new URL(address).host || i18n.t("webTab.tab"),
})

/** Opens a page in a new tab. An address that is not a web page is ignored. */
export function openWebTab(text = "https://example.com/"): boolean {
  const address = typedAddress(text)
  if (!address) return false
  flushEditorSerializations()
  useTabsStore.getState().openItem(target(address), true)
  return true
}

/**
 * Registers the tab kind and returns how to undo it. There is no button or menu item: a
 * development build offers `window.ambyOpenWebTab(address)` in the developer tools.
 */
export function installWebTabPrototype(): () => void {
  // Views of an earlier load of the application window have no owner any more.
  void destroyAllWebViews()
  const unregister = moduleHost.tabKinds.register(
    {
      kind: "web",
      isVirtual: true,
      resolveHistoryTarget: (fileId) =>
        fileId.startsWith(WEB_TAB_PREFIX) ? target(webTabAddress(fileId)) : null,
      getTabIcon: () => ({ Icon: Globe }),
      render: ({ tab }) => <WebTabPage key={`${tab.key} ${tab.fileId}`} tab={tab} />,
    },
    "amby.web-tab",
  )
  const unwatch = watchWebViewOwners()
  const scope = window as typeof window & { ambyOpenWebTab?: typeof openWebTab }
  scope.ambyOpenWebTab = openWebTab
  return () => {
    delete scope.ambyOpenWebTab
    unwatch()
    unregister()
    void destroyAllWebViews()
  }
}
