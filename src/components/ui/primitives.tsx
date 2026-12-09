import type { BadgeProps, EmptyStateProps, SpinnerProps, SeparatorProps } from "@amby/plugin-api"
import type { ComponentProps } from "react"
import { LoaderCircle } from "lucide-react"
import { buttonVariants } from "./button-styles"
import { MotionSpinner } from "@/lib/motion"
import { cn } from "@/lib/utils"

const badgeTones = {
  neutral: "bg-surface-sunken text-fg-muted",
  accent: "bg-accent-soft text-accent-fg",
  danger: "bg-danger-soft text-danger-fg",
}

export function Badge({ className, tone = "neutral", ...props }: BadgeProps) {
  return (
    <span
      {...props}
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
        badgeTones[tone],
        className,
      )}
    />
  )
}

export function Chip({ className, type = "button", ...props }: ComponentProps<"button">) {
  return (
    <button
      {...props}
      type={type}
      className={cn(
        buttonVariants({ variant: "ghost", size: null }),
        "gap-1 rounded-full border border-line px-2 py-0.5 text-xs text-fg-muted aria-pressed:border-accent/40 aria-pressed:bg-accent-soft aria-pressed:text-accent-fg",
        className,
      )}
    />
  )
}

export function Kbd({ className, ...props }: ComponentProps<"kbd">) {
  return (
    <kbd
      {...props}
      className={cn(
        "inline-flex rounded-sm border border-line bg-surface-sunken px-1 font-mono text-xs leading-tight whitespace-nowrap text-fg-muted",
        className,
      )}
    />
  )
}

export function Panel({ className, ...props }: ComponentProps<"div">) {
  return <div {...props} className={cn("min-w-0 bg-panel-bg text-panel-fg", className)} />
}

export function Card({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      {...props}
      className={cn(
        "min-w-0 rounded-lg border border-line bg-surface-raised text-fg shadow-xs",
        className,
      )}
    />
  )
}

export function ListRow({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      {...props}
      className={cn("flex min-h-7 min-w-0 items-center gap-2 rounded-md px-2 text-sm", className)}
    />
  )
}

export function EmptyState({ title, hint, action, className, ...props }: EmptyStateProps) {
  return (
    <div {...props} className={cn("flex flex-col items-center gap-2 p-4 text-center", className)}>
      <h3 className="text-sm font-medium text-fg">{title}</h3>
      {hint != null && <p className="text-xs text-fg-muted">{hint}</p>}
      {action}
    </div>
  )
}

export function Spinner({ className, label, ...props }: SpinnerProps) {
  return (
    <span
      {...props}
      role={label ? "status" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("inline-flex text-fg-muted", className)}
    >
      <MotionSpinner>
        <LoaderCircle aria-hidden="true" className="size-4" />
      </MotionSpinner>
    </span>
  )
}

export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return (
    <div {...props} aria-hidden="true" className={cn("rounded-md bg-surface-sunken", className)} />
  )
}

export function Separator({
  className,
  orientation = "horizontal",
  decorative,
  ...props
}: SeparatorProps) {
  return (
    <div
      {...props}
      role={decorative ? "none" : "separator"}
      aria-orientation={decorative ? undefined : orientation}
      className={cn(
        "shrink-0 bg-line",
        orientation === "vertical" ? "w-px self-stretch" : "h-px w-full",
        className,
      )}
    />
  )
}
