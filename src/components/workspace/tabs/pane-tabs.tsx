import { useTranslation } from "react-i18next"
import { AnimatePresence } from "motion/react"
import type { HeaderTab } from "@/lib/modules/host/editor-types"
import { useTabsStore } from "../use-tabs-store"
import { TabItem, type TabItemProps } from "./tab-item"
import { TabList } from "./tab-list"

const LIST_CLASS = "flex h-full min-w-0 items-center gap-1 px-2 -mx-2"

interface PaneTabsProps extends Omit<
  TabItemProps,
  "tab" | "isSelected" | "isTabStop" | "isUnsaved" | "showDivider" | "totalTabsInPane"
> {
  tabs: HeaderTab[]
  activeTabKey: string
  unsavedFileIds?: ReadonlySet<string>
  /** Whether tabs are hidden past an edge of the strip. */
  onOverflowChange: (overflowing: boolean) => void
}

/** The tabs of one pane: the pinned ones, which stay in place, then the strip that scrolls. */
export function PaneTabs({
  tabs,
  activeTabKey,
  unsavedFileIds,
  onOverflowChange,
  ...item
}: PaneTabsProps) {
  const { t } = useTranslation()
  const pinned = tabs.filter((tab) => tab.pinned)
  const others = tabs.filter((tab) => !tab.pinned)
  const tabStop = tabs.some((tab) => tab.key === activeTabKey) ? activeTabKey : tabs[0]?.key

  const renderTabs = (list: HeaderTab[]) => (
    <AnimatePresence initial={false}>
      {list.map((tab, index) => {
        const isSelected = activeTabKey === tab.key
        const next = list[index + 1]
        return (
          <TabItem
            key={tab.key}
            {...item}
            tab={tab}
            isSelected={isSelected}
            isTabStop={tab.key === tabStop}
            isUnsaved={unsavedFileIds?.has(tab.fileId)}
            showDivider={!tab.pinned && !isSelected && !!next && next.key !== activeTabKey}
            totalTabsInPane={tabs.length}
            onTogglePinned={(key) => useTabsStore.getState().setTabPinned(key, !tab.pinned)}
          />
        )
      })}
    </AnimatePresence>
  )

  return (
    <>
      {pinned.length > 0 && (
        <>
          {/* Many pinned tabs scroll among themselves and leave half of the row to the others. */}
          <TabList label={t("tabs.pinnedTabs")} className={`${LIST_CLASS} max-w-1/2 shrink-0`}>
            {renderTabs(pinned)}
          </TabList>
          <span aria-hidden="true" className="mx-1.5 h-5 w-px shrink-0 bg-fg-muted/40" />
        </>
      )}
      <TabList
        label={t("tabs.tabList")}
        afterPinned={pinned.length > 0}
        onOverflowChange={onOverflowChange}
        className={`${LIST_CLASS} max-w-full shrink`}
      >
        {renderTabs(others)}
      </TabList>
    </>
  )
}
