"use client"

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
  ...props
}: ToolbarButtonProps) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      onMouseDown={onMouseDown}
      {...props}
      className={cn(
        "flex size-7 items-center justify-center rounded-lg select-none",
        active
          ? "bg-accent text-fg-on-accent shadow-2xs font-medium"
          : "text-fg hover:bg-surface-hover hover:text-fg",
        disabled && "opacity-40 cursor-not-allowed hover:bg-transparent",
        className,
      )}
    >
      {children}
    </button>
  )
}
