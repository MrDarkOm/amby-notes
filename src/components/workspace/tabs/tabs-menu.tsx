import type * as React from "react"
import { useTranslation } from "react-i18next"
import { Columns2, Rows2, Star, X } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { HeaderTab } from "@/lib/modules/host/editor-types"
import { TabsMenuList } from "./tabs-menu-list"

export interface TabsMenuProps {
  trigger: React.ReactNode
  tabs: HeaderTab[]
  activeTabKey: string
  activeFileId?: string
  favorites?: Set<string>
  onTabChange: (key: string) => void
  onTabClose?: (key: string) => void
  onToggleFavorite?: (id: string) => void
  onCloseAllTabs?: () => void
  onCloseOtherTabs?: () => void
  onSplitRight?: () => void
  onSplitDown?: () => void
  onClosePane?: () => void
  onUnsplitAll?: () => void
  align?: "start" | "center" | "end"
}

/** The open tabs with a search, then what can be done with them. Used by both the normal header, split panes, and focus mode. */
export function TabsMenu({
  trigger,
  tabs,
  activeTabKey,
  activeFileId,
  favorites,
  onTabChange,
  onTabClose,
  onToggleFavorite,
  onCloseAllTabs,
  onCloseOtherTabs,
  onSplitRight,
  onSplitDown,
  onClosePane,
  onUnsplitAll,
  align = "end",
}: TabsMenuProps) {
  const { t } = useTranslation()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="w-64 border-line bg-surface-overlay text-fg">
        {tabs.length > 0 && (
          <>
            <TabsMenuList
              tabs={tabs}
              activeTabKey={activeTabKey}
              onTabChange={onTabChange}
              onTabClose={onTabClose}
            />
            <DropdownMenuSeparator className="bg-surface-hover" />
          </>
        )}
        <DropdownMenuItem
          disabled={!activeFileId}
          className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
          onSelect={() => activeFileId && onToggleFavorite?.(activeFileId)}
        >
          {activeFileId && favorites?.has(activeFileId) ? (
            <>
              <Star className="size-3.5 fill-current text-accent" />
              {t("tabs.removeBookmark")}
            </>
          ) : (
            <>
              <Star className="size-3.5 text-fg-muted" />
              {t("tabs.addBookmark")}
            </>
          )}
        </DropdownMenuItem>
        {(onSplitRight || onSplitDown) && (
          <>
            <DropdownMenuSeparator className="bg-surface-hover" />
            {onSplitRight && (
              <DropdownMenuItem
                className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                onSelect={onSplitRight}
              >
                <Columns2 className="size-3.5 text-fg-muted" />
                {t("tabs.splitRight")}
              </DropdownMenuItem>
            )}
            {onSplitDown && (
              <DropdownMenuItem
                className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                onSelect={onSplitDown}
              >
                <Rows2 className="size-3.5 text-fg-muted" />
                {t("tabs.splitDown")}
              </DropdownMenuItem>
            )}
            {onUnsplitAll && (
              <DropdownMenuItem
                className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                onSelect={onUnsplitAll}
              >
                <X className="size-3.5 text-fg-muted" />
                {t("tabs.unsplitAll")}
              </DropdownMenuItem>
            )}
          </>
        )}
        <DropdownMenuSeparator className="bg-surface-hover" />
        {onCloseOtherTabs && tabs.length > 1 && (
          <DropdownMenuItem
            className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
            onSelect={onCloseOtherTabs}
          >
            <X className="size-3.5 text-fg-muted" />
            {t("tabs.closeOthers")}
          </DropdownMenuItem>
        )}
        {onClosePane && (
          <DropdownMenuItem
            className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
            onSelect={onClosePane}
          >
            <X className="size-3.5 text-fg-muted" />
            {t("tabs.closePane")}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
          onSelect={onCloseAllTabs}
        >
          <X className="size-3.5 text-fg-muted" />
          {t("tabs.closeAll")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
