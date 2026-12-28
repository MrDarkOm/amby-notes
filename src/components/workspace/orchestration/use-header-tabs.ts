import * as React from "react"
import { moduleHost, useTabKindsVersion } from "@/lib/modules/host"
import type { HeaderTab } from "../header-tabs"
import type { Tab } from "../use-tabs-store"
import type { TreeItem } from "../sidebar-tree"

/** The tabs as the strips draw them: title and icon from the tab kind or the tree. */
export function useHeaderTabs(tabs: Tab[], treeItemById: ReadonlyMap<string, TreeItem>) {
  const tabKindsVersion = useTabKindsVersion()
  const headerTabs: HeaderTab[] = React.useMemo(
    () =>
      tabs.map((tab) => {
        const item = treeItemById.get(tab.fileId)
        const tabKindIcon = moduleHost.tabKinds.getTabIcon(tab)
        return {
          key: tab.key,
          fileId: tab.fileId,
          title: tab.title,
          icon:
            tab.kind === "folder"
              ? (item?.icon ?? "folder") // a known icon: drawn like note tabs, not as the 📁 emoji
              : tabKindIcon
                ? tabKindIcon.icon
                : item?.icon,
          Icon: tabKindIcon?.Icon,
          pinned: tab.pinned,
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tabKindsVersion tracks contributed tab icon changes
    [tabKindsVersion, tabs, treeItemById],
  )

  return headerTabs
}
