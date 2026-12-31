"use client"

import { isMobileShell } from "@/lib/platform"
import { MotionIconButton } from "@/components/ui/icon-button"
import * as React from "react"
import { Bookmark, Star } from "lucide-react"
import { PanelEmpty } from "./panel-empty"
import { useTranslation } from "react-i18next"
import { motion } from "motion/react"

import { ScrollArea } from "@/components/ui/scroll-area"
import { motionTransitions } from "@/lib/motion-config"
import type { TreeItem } from "@/lib/storage"
import type { PanelRenderProps } from "../panel-registry"
import { PanelHeader, PanelSearch } from "./panel-header"
import { TreeItemIcon, TreeItemStatusIcon } from "../tree/tree-icons"

function flattenTreeItems(items: TreeItem[]): TreeItem[] {
  const result: TreeItem[] = []
  function walk(list: TreeItem[]) {
    for (const item of list) {
      result.push(item)
      if (item.children) walk(item.children)
    }
  }
  walk(items)
  return result
}

export function FavoritesPanel({
  treeItems,
  favorites,
  onSelect,
  onOpenInNewTab,
  onToggleFavorite,
}: PanelRenderProps) {
  const { t } = useTranslation()
  const [query, setQuery] = React.useState("")
  const all = flattenTreeItems(treeItems)
  const favItems = all.filter((i) => favorites?.has(i.id))
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const visibleItems = favItems.filter((item) =>
    item.name.toLocaleLowerCase().includes(normalizedQuery),
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title={t("panels.favorites")} />
      {favItems.length > 0 && (
        <PanelSearch
          value={query}
          onChange={setQuery}
          ariaLabel={t("favoritesPanel.search")}
          placeholder={t("favoritesPanel.search")}
        />
      )}
      {favItems.length === 0 && isMobileShell() ? (
        <PanelEmpty
          icon={Star}
          title={t("mobile.empty.favoritesTitle")}
          hint={t("mobile.empty.favoritesHint")}
        />
      ) : favItems.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 text-center">
          <Bookmark className="size-8 text-fg-muted" />
          <p className="text-xs/[inherit] text-fg-muted">{t("favoritesPanel.empty")}</p>
          <p className="text-2xs text-fg-muted">{t("favoritesPanel.emptyHint")}</p>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-4 text-center">
          <p className="text-xs/[inherit] text-fg-muted">{t("favoritesPanel.noResults")}</p>
        </div>
      ) : (
        <ScrollArea className="flex-1">
          <div className="flex flex-col gap-px px-4 pb-4">
            {visibleItems.map((item) => (
              <motion.div
                key={item.id}
                className="group flex cursor-pointer items-start gap-2 rounded px-2 py-1.5 hover:bg-surface-hover"
                initial="rest"
                whileHover="hover"
                onClick={() => onSelect(item.id)}
                onMouseDown={(event) => {
                  if (event.button === 1 && onOpenInNewTab) event.preventDefault()
                }}
                onAuxClick={(event) => {
                  if (event.button !== 1 || !onOpenInNewTab) return
                  event.preventDefault()
                  event.stopPropagation()
                  onOpenInNewTab(item.id)
                }}
              >
                <TreeItemIcon item={item} className="mt-0.5 text-fg-muted" />
                <span className="min-w-0 flex-1 whitespace-normal text-ui leading-4 text-fg wrap-anywhere">
                  {item.name}
                </span>
                <MotionIconButton
                  className="size-4 rounded hover:bg-transparent active:bg-transparent"
                  variant={null}
                  size="icon-xs"
                  label={t("favoritesPanel.removeBookmark")}
                  onClick={(e) => {
                    e.stopPropagation()
                    onToggleFavorite?.(item.id)
                  }}
                  variants={{ rest: { opacity: 1 }, hover: { opacity: 1 } }}
                  whileFocus={{ opacity: 1 }}
                  transition={motionTransitions.fast}
                >
                  <TreeItemStatusIcon item={item} isFavorite />
                </MotionIconButton>
              </motion.div>
            ))}
          </div>
        </ScrollArea>
      )}
    </div>
  )
}
