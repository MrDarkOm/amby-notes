"use client"

import { IconButton } from "@/components/ui/icon-button"
import * as React from "react"
import { useTranslation } from "react-i18next"

import type { TreeItem } from "@/lib/storage"
import { TreeItemIcon, TreeItemStatusIcon } from "../tree/tree-icons"
import { treeRowInsetStyle } from "../tree/tree-metrics"
import { Fold } from "@/components/ui/fold"
import { pressHold } from "@/lib/press-hold"
import { PanelSectionHeading } from "./panel-section"

const FAVORITES_SECTION_STORAGE_KEY = "amby:favorites-section-open"

function readOpen(): boolean {
  try {
    return localStorage.getItem(FAVORITES_SECTION_STORAGE_KEY) !== "false"
  } catch {
    return true
  }
}

/** Bookmarked notes pinned above the file tree; hidden while there are none. */
export function FavoritesSection({
  items,
  selectedId,
  onSelect,
  onOpenInNewTab,
  onToggleFavorite,
}: {
  items: TreeItem[]
  selectedId?: string | null
  onSelect: (id: string) => void
  onOpenInNewTab?: (id: string) => void
  onToggleFavorite?: (id: string) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(readOpen)
  if (items.length === 0) return null

  function toggle() {
    setOpen((current) => {
      try {
        localStorage.setItem(FAVORITES_SECTION_STORAGE_KEY, String(!current))
      } catch {
        // Remembering the fold is a convenience only.
      }
      return !current
    })
  }

  const rowStyle = treeRowInsetStyle()

  return (
    <div data-help-target="favorites" className="shrink-0">
      <PanelSectionHeading title={t("panels.favorites")} open={open} onToggle={toggle} />
      <Fold open={open}>
        {/* The gap under the list folds with it (padding on the folding box would stay when shut). */}
        <ul className="pb-3">
          {items.map((item) => (
            <li
              key={item.id}
              style={rowStyle}
              className={`amby-density-inline-padding-left amby-tree-row group mb-px flex cursor-pointer items-center gap-1.5 rounded py-1 pr-[23px] text-ui ${
                item.id === selectedId ? "bg-surface-hover" : "hover:bg-surface-hover/60"
              }`}
              onClick={() => onSelect(item.id)}
              onPointerDown={(event) => {
                if (event.button !== 0) return
                const star = (event.target as Element).closest("button")
                if (star) pressHold(star, "icon")
                else pressHold(event.currentTarget, "row")
              }}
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
              <TreeItemIcon item={item} className="amby-tree-main-icon text-fg-muted" />
              <span data-press-name="" className="min-w-0 flex-1 truncate text-fg">
                {item.name}
              </span>
              <IconButton
                className="size-4 rounded hover:bg-transparent active:bg-transparent"
                variant={null}
                size="icon-xs"
                label={t("favoritesPanel.removeBookmark")}
                onClick={(event) => {
                  event.stopPropagation()
                  onToggleFavorite?.(item.id)
                }}
              >
                <TreeItemStatusIcon item={item} isFavorite />
              </IconButton>
            </li>
          ))}
        </ul>
      </Fold>
    </div>
  )
}
