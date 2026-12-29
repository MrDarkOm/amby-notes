import * as React from "react"

import { Badge } from "@/components/ui/primitives"

export function Row({
  label,
  hint,
  badge,
  children,
}: {
  label: string
  hint?: React.ReactNode
  /** A short tag after the title, such as "Experimental". */
  badge?: string
  children: React.ReactNode
}) {
  // The row title names its control (select, switch) for screen readers.
  const labelId = React.useId()
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="settings-row flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4"
    >
      {/* A control too wide to leave this much room for the text moves under it. */}
      <div className="min-w-0 flex-[1_1_13rem]">
        <div id={labelId} className="flex items-center gap-2 text-ui text-fg">
          {label}
          {badge && <Badge className="shrink-0 rounded px-1.5 text-3xs">{badge}</Badge>}
        </div>
        {hint && <div className="mt-0.5 text-2xs text-fg-muted">{hint}</div>}
      </div>
      {/* A switch is inline: as a flex box it leaves no line gap and stands level with the title. */}
      <div className="max-w-full shrink-0 *:data-[slot=switch]:flex">{children}</div>
    </div>
  )
}

// `data-[size=default]:h-8` beats the trigger's own 36px default, so settings selects match
// AmbySelect (32px, 14px chevron); a long value truncates instead of pushing the chevron out.
export const selectTrigger =
  "h-8 data-[size=default]:h-8 w-fit min-w-44 max-w-72 bg-surface-raised border-line text-ui text-fg [&>svg]:size-3.5 *:data-[slot=select-value]:block *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:truncate"

export function SettingsIntro({ title, description }: { title: string; description: string }) {
  return (
    <div>
      <h2 className="text-lg font-semibold text-fg">{title}</h2>
      <p className="mt-1 max-w-2xl text-xs leading-5 text-fg-muted">{description}</p>
    </div>
  )
}

export function SettingsGroup({
  title,
  icon: Icon,
  children,
}: {
  title: string
  icon: React.ComponentType<{ className?: string }>
  children: React.ReactNode
}) {
  return (
    <section>
      <h3 className="mb-2 flex items-center gap-2 text-xs/[inherit] font-medium text-fg-muted">
        <Icon className="size-4" />
        {title}
      </h3>
      <div className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface-raised/30">
        {children}
      </div>
    </section>
  )
}
