import { Button } from "@/components/ui/button"
import * as React from "react"
import { Check, ChevronRight } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"

/** A settings row: icon, label, current value, and a chevron when it opens a page. */
export function Row({
  icon,
  label,
  value,
  onClick,
  disabled,
  chevron,
  trailing,
  danger,
}: {
  /** Without an icon the row starts at the label (the pages of a grouped board). */
  icon?: React.ReactNode
  label: string
  value?: React.ReactNode
  onClick?: () => void
  disabled?: boolean
  chevron?: boolean
  trailing?: React.ReactNode
  danger?: boolean
}) {
  return (
    <Button
      variant="row"
      size={null}
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "h-8 gap-2.5 rounded-lg px-2.5 text-ui focus-visible:bg-surface-hover focus-visible:ring-focus",
        danger && "text-danger hover:bg-danger/10 focus-visible:bg-danger/10",
      )}
    >
      {icon !== undefined && (
        <span
          className={cn(
            "flex size-4 shrink-0 items-center justify-center text-fg-muted [&_svg]:size-4",
            danger && "text-danger",
          )}
        >
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {value !== undefined && (
        <span className="max-w-[45%] shrink-0 truncate text-xs text-fg-muted">{value}</span>
      )}
      {trailing}
      {chevron && <ChevronRight className="size-4 shrink-0 text-fg-muted/70" />}
    </Button>
  )
}

/** A group of rows; a divider line separates it from the group above. */
export function Section({ divider, children }: { divider?: boolean; children: React.ReactNode }) {
  return (
    <section
      className={cn("space-y-0.5 pb-1.5", divider && "mt-0.5 border-t border-line/60 pt-1.5")}
    >
      {children}
    </section>
  )
}

/** A choice in a list page: an optional icon, label, description and a check on the chosen one. */
export function ChoiceRow({
  icon,
  label,
  description,
  selected,
  disabled,
  onClick,
}: {
  icon?: React.ReactNode
  label: string
  description?: string
  selected: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <Button
      variant="row"
      size={null}
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "h-auto min-w-0 shrink gap-2.5 rounded-lg px-2.5 py-2 text-left whitespace-normal focus-visible:ring-focus",
        selected && "bg-accent/10",
      )}
    >
      {icon !== undefined && (
        <span className="flex size-4 shrink-0 items-center justify-center text-fg-muted [&_svg]:size-4">
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ui">{label}</span>
        {description && (
          <span className="block text-xs leading-snug text-fg-muted">{description}</span>
        )}
      </span>
      {selected && <Check className="size-4 shrink-0 text-accent" />}
    </Button>
  )
}

/** A property with an on/off switch. */
export function SwitchRow({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <div className="flex h-8 items-center gap-2.5 rounded-lg px-2.5 hover:bg-surface-hover">
      <span className="min-w-0 flex-1 truncate text-ui">{label}</span>
      <Switch checked={checked} disabled={disabled} aria-label={label} onCheckedChange={onChange} />
    </div>
  )
}
