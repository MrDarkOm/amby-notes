"use client"

import { Button } from "@/components/ui/button"
import type * as React from "react"
import { ChevronRight, Settings2 } from "lucide-react"
import { useTranslation } from "react-i18next"

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { treeRowInsetStyle } from "../tree/tree-metrics"
import { usePanelSectionFrame } from "./panel-section-frame"

/** As tall as a row of the tree (`tree-row.tsx`), so a heading is pressed and lit like a row. */
export const panelSectionHeadingClassName =
  "amby-panel-section-heading amby-density-inline-padding-left flex min-h-[30px] w-full items-center justify-start gap-1 py-1 pr-2 text-left text-xs/[inherit] font-medium text-fg-muted"

/**
 * The heading of a section of a panel list (bookmarks, files, the workshop). Its text stands
 * where the tree's icons stand. With `onToggle` it folds the section, showing the arrow only
 * while it is hovered or focused. `actions` are small buttons at the right end, shown while the
 * heading is hovered or one of them has focus. In the file panel's list (`PanelSectionFrame`) the
 * heading itself drags the section, and a right click offers the panel's settings.
 */
export function PanelSectionHeading({
  title,
  open,
  onToggle,
  actions,
}: {
  title: string
  open?: boolean
  onToggle?: () => void
  actions?: React.ReactNode
}) {
  const { t } = useTranslation()
  const frame = usePanelSectionFrame()
  const label = onToggle ? (
    <Button
      variant={null}
      size={null}
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      onPointerDown={frame?.onDragStart}
      style={treeRowInsetStyle()}
      className={`${panelSectionHeadingClassName} group rounded hover:bg-surface-hover/60 hover:text-fg focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-focus`}
    >
      <span className="truncate">{title}</span>
      <ChevronRight
        className={`size-3 shrink-0 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 ${
          open ? "rotate-90" : ""
        }`}
      />
    </Button>
  ) : (
    <div
      style={treeRowInsetStyle()}
      onPointerDown={frame?.onDragStart}
      className={panelSectionHeadingClassName}
    >
      {title}
    </div>
  )
  if (!actions && !frame) return label

  const heading = (
    // The actions cover the heading's right end only while shown, so the title keeps its width.
    <div data-panel-section={frame?.id} className="group/section relative min-w-0">
      {label}
      {actions && (
        <div className="pointer-events-none absolute inset-y-0 right-1 flex items-center rounded bg-panel-bg opacity-0 focus-within:pointer-events-auto focus-within:opacity-100 group-hover/section:pointer-events-auto group-hover/section:opacity-100">
          {actions}
        </div>
      )}
    </div>
  )
  if (!frame?.onOpenSettings) return heading
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{heading}</ContextMenuTrigger>
      <ContextMenuContent className="w-56 border-line bg-surface-overlay text-fg">
        <ContextMenuItem className="text-ui" onSelect={frame.onOpenSettings}>
          <Settings2 className="size-3.5 text-fg-muted" />
          {t("filesPanel.settings")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
