"use client"

import * as React from "react"
import { Button } from "@/components/ui/button"

/** A toolbar toggle for the filter or sort panel, with a badge for active rules. */
export function QueryPanelButton({
  buttonRef,
  icon,
  label,
  count,
  active,
  onClick,
}: {
  buttonRef?: React.Ref<HTMLButtonElement>
  icon: React.ReactNode
  label: string
  count: number
  active: boolean
  onClick: React.MouseEventHandler<HTMLButtonElement>
}) {
  return (
    <Button
      ref={buttonRef}
      variant="ghost"
      size="sm"
      className="relative size-8 p-0 text-fg-muted hover:text-fg"
      aria-label={label}
      aria-pressed={active}
      title={label}
      onClick={onClick}
    >
      {icon}
      {count > 0 && (
        <span className="absolute -right-0.5 -top-0.5 flex min-w-3.5 items-center justify-center rounded-full bg-accent px-1 text-3xs font-medium leading-3.5 text-fg-on-accent">
          {count}
        </span>
      )}
    </Button>
  )
}
