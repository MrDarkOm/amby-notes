"use client"

import * as React from "react"
import { useTranslation } from "react-i18next"
import { Check, EyeOff, FileText, PanelBottom, PanelTop, SquareArrowOutUpRight } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import type { TreeItem } from "../sidebar-tree"
import { TreeIcon } from "../tree/tree-icons"
import { KNOWN_ICONS } from "../tree/tree-types"
import { stripMdExt } from "./document-breadcrumbs-utils"

/** How many buttons are drawn at once: 10,000 of them took 400 MB and closed the app on a phone. */
const PART = 100

type Placement = "top" | "bottom" | "hidden"

/** The notes inside a note, as buttons above or below its text. */
export function NestedNotesBar({
  notes,
  placement,
  onPlacementChange,
  onOpen,
  onOpenInNewTab,
}: {
  notes: TreeItem[]
  placement: Placement
  onPlacementChange?: (placement: Placement) => void
  onOpen?: (id: string) => void
  onOpenInNewTab?: (id: string) => void
}) {
  const { t } = useTranslation()
  const [limit, setLimit] = React.useState(PART)
  const shown = notes.slice(0, limit)
  return (
    <div
      role="group"
      aria-label={t("docEditor.nestedNotes")}
      className={
        placement === "bottom" ? "mt-8 border-t border-line pt-4" : "amby-nested-notes-top"
      }
    >
      <div className="flex flex-wrap gap-1.5">
        {shown.map((note) => {
          const icon =
            note.icon && !KNOWN_ICONS.has(note.icon)
              ? note.icon
              : note.type === "canvas"
                ? "canvas"
                : note.type === "sketch"
                  ? "sketch"
                  : note.type === "database"
                    ? "database"
                    : "file"
          return (
            <ContextMenu key={note.id}>
              <ContextMenuTrigger asChild>
                <Button
                  variant={null}
                  size={null}
                  type="button"
                  className="amby-nested-note-button max-w-full gap-1.5 justify-start text-xs font-normal"
                  onClick={() => onOpen?.(note.id)}
                >
                  <span className="flex shrink-0" aria-hidden="true">
                    <TreeIcon icon={icon} className="size-3.5 text-fg-muted" />
                  </span>
                  <span className="truncate">{stripMdExt(note.name)}</span>
                </Button>
              </ContextMenuTrigger>
              <ContextMenuContent className="w-56">
                <ContextMenuItem onSelect={() => onOpen?.(note.id)}>
                  <FileText className="mr-2 size-4" />
                  {t("docEditor.openNestedNote")}
                </ContextMenuItem>
                <ContextMenuItem onSelect={() => onOpenInNewTab?.(note.id)}>
                  <SquareArrowOutUpRight className="mr-2 size-4" />
                  {t("tree.openInNewTab")}
                </ContextMenuItem>
                <ContextMenuSeparator />
                {(["top", "bottom", "hidden"] as const).map((placement) => (
                  <ContextMenuItem key={placement} onSelect={() => onPlacementChange?.(placement)}>
                    {placement === "top" ? (
                      <PanelTop className="mr-2 size-4" />
                    ) : placement === "bottom" ? (
                      <PanelBottom className="mr-2 size-4" />
                    ) : (
                      <EyeOff className="mr-2 size-4" />
                    )}
                    <span className="flex-1">{t(`docEditor.nestedNotes_${placement}`)}</span>
                    {placement === placement && <Check className="size-4" />}
                  </ContextMenuItem>
                ))}
              </ContextMenuContent>
            </ContextMenu>
          )
        })}
        {notes.length > shown.length ? (
          <Button
            variant="ghost"
            size="sm"
            type="button"
            onClick={() => setLimit((current) => current + PART)}
          >
            {t("historyPanel.showMore", { count: notes.length - shown.length })}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
