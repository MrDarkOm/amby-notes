"use client"

import * as React from "react"
import { useTranslation } from "react-i18next"
import { Hand, Shield, ShieldAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { MenuItem, MenuSurface } from "@/components/ui/menu"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import type { ApprovalMode } from "./use-proposal-store"

const MODES: ApprovalMode[] = ["manual", "auto", "turbo"]

export function ApprovalIcon({ mode, className }: { mode: ApprovalMode; className?: string }) {
  if (mode === "manual") return <Hand aria-hidden="true" className={className} />
  if (mode === "auto") return <Shield aria-hidden="true" className={className} />
  return <ShieldAlert aria-hidden="true" className={cn("text-danger", className)} />
}

/** How the AI's changes to notes are approved: by hand, automatically, or without any stop. */
export function ApprovalModeButton({
  mode,
  disabled,
  onChange,
}: {
  mode: ApprovalMode
  disabled?: boolean
  onChange: (mode: ApprovalMode) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="toolbar"
          size="icon-compact"
          type="button"
          disabled={disabled}
          title={t(`ai.approval.${mode}.label`)}
          aria-label={t("ai.approval.title")}
          aria-haspopup="menu"
          aria-expanded={open}
          className="disabled:opacity-40"
        >
          <ApprovalIcon mode={mode} className="size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        side="top"
        sideOffset={6}
        className="w-64 border-0 bg-transparent p-0 shadow-none"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <MenuSurface aria-label={t("ai.approval.title")} restoreFocus={false}>
          {MODES.map((candidate) => (
            <MenuItem
              key={candidate}
              role="menuitemradio"
              aria-checked={candidate === mode}
              onClick={() => {
                setOpen(false)
                onChange(candidate)
              }}
              className={cn(
                "items-start rounded-md text-xs",
                candidate === mode && "bg-surface-hover/60",
              )}
            >
              <ApprovalIcon mode={candidate} className="mt-0.5 size-3.5 shrink-0" />
              <span className="flex min-w-0 flex-col">
                <span className="font-medium text-fg">{t(`ai.approval.${candidate}.label`)}</span>
                <span className="text-fg-muted">{t(`ai.approval.${candidate}.hint`)}</span>
              </span>
            </MenuItem>
          ))}
        </MenuSurface>
      </PopoverContent>
    </Popover>
  )
}
