import type { CheckboxProps } from "@amby/plugin-api"
import type { ComponentProps } from "react"
import { cn } from "@/lib/utils"

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      {...props}
      className={cn(
        "min-h-16 w-full min-w-0 rounded-md border border-line-strong bg-transparent px-3 py-2 text-sm shadow-xs outline-hidden placeholder:text-fg-muted focus-visible:border-focus focus-visible:ring-1 focus-visible:ring-focus/50 disabled:opacity-50 aria-invalid:border-danger",
        className,
      )}
    />
  )
}

export function Checkbox({ className, ...props }: CheckboxProps) {
  return (
    <input
      {...props}
      type="checkbox"
      className={cn(
        "size-4 shrink-0 rounded-sm accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-50",
        className,
      )}
    />
  )
}
