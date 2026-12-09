"use client"

import { IconButton } from "@/components/ui/icon-button"
import { Button } from "@/components/ui/button"
import { useTranslation } from "react-i18next"
import { LocateFixed, MoreVertical, Play, RefreshCw, RotateCcw, Settings2 } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { GraphSettings } from "./graph-settings"

type ToggleKey = "showTags" | "showAttachments" | "existingOnly" | "showOrphans" | "showArrows"

const TOGGLES: Array<{ key: ToggleKey; label: string }> = [
  { key: "showTags", label: "graph.settings.tags" },
  { key: "showAttachments", label: "graph.settings.attachments" },
  { key: "existingOnly", label: "graph.settings.existingOnly" },
  { key: "showOrphans", label: "graph.settings.orphans" },
  { key: "showArrows", label: "graph.settings.arrows" },
]

interface GraphMoreMenuProps {
  settings: GraphSettings
  locked: boolean
  onChange: (patch: Partial<GraphSettings>) => void
  onFit: () => void
  onRefresh?: () => void
  onAnimate: () => void
  onOpenSettings: () => void
  onReset: () => void
}

/** The "⋮" menu at the top right of the graph, where every note keeps its own. */
export function GraphMoreMenu({
  settings,
  locked,
  onChange,
  onFit,
  onRefresh,
  onAnimate,
  onOpenSettings,
  onReset,
}: GraphMoreMenuProps) {
  const { t } = useTranslation()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          size="icon-compact"
          type="button"
          label={t("graph.more")}
          className="data-[state=open]:bg-surface-hover data-[state=open]:text-fg"
        >
          <MoreVertical className="size-3.5" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60 border-line bg-surface-overlay text-fg">
        <DropdownMenuLabel className="text-2xs text-fg-muted">
          {t("graph.settings.filters")}
        </DropdownMenuLabel>
        {TOGGLES.map(({ key, label }) => (
          <DropdownMenuCheckboxItem
            key={key}
            checked={settings[key]}
            // Keep the menu open so several switches can be flipped in a row.
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(checked) => onChange({ [key]: checked === true })}
            className="text-ui"
          >
            {t(label)}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onFit} className="text-ui">
          <LocateFixed className="size-3.5" />
          {t("graph.fit")}
        </DropdownMenuItem>
        {onRefresh ? (
          <DropdownMenuItem onSelect={onRefresh} className="text-ui">
            <RefreshCw className="size-3.5" />
            {t("graph.refresh")}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem disabled={locked} onSelect={onAnimate} className="text-ui">
          <Play className="size-3.5" />
          {t("graph.settings.animate")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onOpenSettings} className="text-ui">
          <Settings2 className="size-3.5" />
          {t("graph.allSettings")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onReset} className="text-ui text-danger focus:text-danger">
          <RotateCcw className="size-3.5" />
          {t("graph.settings.reset")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Asks before every graph setting returns to its default. */
export function GraphResetDialog({
  open,
  onCancel,
  onConfirm,
}: {
  open: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation()
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel()
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="w-80 border-line bg-surface-overlay p-4 text-fg sm:max-w-sm"
      >
        <DialogTitle className="text-sm/[inherit] font-semibold">
          {t("graph.resetConfirm.title")}
        </DialogTitle>
        <DialogDescription className="text-ui leading-snug text-fg-muted">
          {t("graph.resetConfirm.body")}
        </DialogDescription>
        <div className="mt-1 flex justify-end gap-2">
          <Button
            variant="outline"
            size={null}
            type="button"
            className="h-auto min-w-0 shrink text-left whitespace-normal border-line bg-transparent px-3 py-1.5 text-xs font-normal shadow-none dark:border-line dark:bg-transparent dark:hover:bg-surface-hover"
            onClick={onCancel}
          >
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            size={null}
            type="button"
            autoFocus
            className="h-auto min-w-0 shrink text-left whitespace-normal px-3 py-1.5 text-xs dark:bg-danger"
            onClick={onConfirm}
          >
            {t("graph.resetConfirm.confirm")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
