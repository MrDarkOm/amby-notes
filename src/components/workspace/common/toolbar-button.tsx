"use client"

import { IconButton } from "@/components/ui/icon-button"
import * as React from "react"
import { cn } from "@/lib/utils"

export interface ToolbarButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  title: string
  active?: boolean
  disabled?: boolean
  children: React.ReactNode
  className?: string
  onMouseDown?: (e: React.MouseEvent<HTMLButtonElement>) => void
}

export function ToolbarButton({
  title,
  onClick,
  active,
  disabled,
  children,
  className,
  onMouseDown,
  "aria-label": accessibleName,
  ...props
}: ToolbarButtonProps) {
  return (
    <IconButton
      variant={active ? "default" : "toolbar"}
      size="icon-compact"
      type="button"
      label={accessibleName ?? title}
      disabled={disabled}
      onClick={onClick}
      onMouseDown={onMouseDown}
      {...props}
      className={cn(
        "rounded-lg select-none",
        active ? "shadow-2xs" : "text-fg",
        disabled &&
          "disabled:pointer-events-auto disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent",
        className,
      )}
    >
      {children}
    </IconButton>
  )
}
