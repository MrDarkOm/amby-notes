import { Badge } from "@/components/ui/primitives"
import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import { userColorStyle } from "@/themes/user-color-style"
import type { DisplayChip, DisplayProperty } from "./value-format"

/** Option label tinted with the option's own color; neutral without one. */
export function StatusBadge({ chip, className }: { chip: DisplayChip; className?: string }) {
  const { t } = useTranslation()
  const label = chip.label ?? t("databaseValue.unknownOption")
  return (
    <Badge
      className={cn(
        "h-[22px] max-w-full shrink-0 gap-1.5 truncate rounded-md py-0 text-fg",
        chip.color ? undefined : "bg-surface-sunken",
        chip.state === "missing" && "italic text-fg-muted",
        className,
      )}
      style={
        chip.color
          ? userColorStyle({
              backgroundColor: `color-mix(in srgb, ${chip.color} 22%, transparent)`,
            })
          : undefined
      }
    >
      {chip.color && (
        <span
          aria-hidden="true"
          className="size-1.5 shrink-0 rounded-full"
          style={userColorStyle({ backgroundColor: chip.color })}
        />
      )}
      <span className="truncate">{label}</span>
    </Badge>
  )
}

function ValueChip({ chip }: { chip: DisplayChip }) {
  const { t } = useTranslation()
  if (chip.kind === "option") return <StatusBadge chip={chip} />
  const pending = chip.state === "pending"
  return (
    <span
      className={cn("max-w-full truncate text-xs text-fg/80", pending && "italic")}
      aria-busy={pending || undefined}
    >
      {chip.label ?? t("databaseValue.loading")}
    </span>
  )
}

/** One property of a card: just its value; the property's name is the tooltip. */
export function PropertyValue({
  property,
  className,
}: {
  property: DisplayProperty
  className?: string
}) {
  return (
    <span
      className={cn("flex min-w-0 flex-wrap items-center gap-1", className)}
      title={property.name}
    >
      {property.chips.map((chip) => (
        <ValueChip key={chip.key} chip={chip} />
      ))}
    </span>
  )
}
