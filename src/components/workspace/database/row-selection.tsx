import { IconButton } from "@/components/ui/icon-button"
import { Button } from "@/components/ui/button"
import { Check, Trash2, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"

/** A row's checkbox. Hidden until the row is hovered, unless something is selected. */
export function RowCheckbox({
  checked,
  onToggle,
  label,
  className,
}: {
  checked: boolean
  onToggle: () => void
  label: string
  className?: string
}) {
  return (
    <IconButton
      variant={null}
      size="icon-xs"
      label={label}
      role="checkbox"
      aria-checked={checked}
      data-no-drag=""
      className={cn(
        "database-row-checkbox size-4 rounded-[4px] border border-fg-muted/50 text-fg-on-accent focus-visible:opacity-100 focus-visible:ring-focus",
        className,
      )}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
    >
      {checked && <Check className="size-3" strokeWidth={3} />}
    </IconButton>
  )
}

/** What can be done to all ticked rows at once. */
export function RowSelectionBar({
  count,
  top,
  onClear,
  onDelete,
}: {
  count: number
  /** Distance from the top of the table: the bar sits on its header line, at the left. */
  top: number
  onClear: () => void
  onDelete?: () => void
}) {
  const { t } = useTranslation()
  if (count === 0) return null
  return (
    <div
      role="toolbar"
      aria-label={t("databaseRowMenu.selected", { count })}
      className="absolute left-2 z-30 flex h-8 items-center gap-0.5 rounded-lg border border-line bg-surface-overlay px-1 text-sm text-fg shadow-md"
      style={{ top }}
    >
      <span className="px-2 text-ui font-medium">{t("databaseRowMenu.selected", { count })}</span>
      {onDelete && (
        <Button
          variant="danger"
          size={null}
          type="button"
          className="h-6 gap-1.5 px-2 text-ui font-normal focus-visible:ring-focus"
          onClick={onDelete}
        >
          <Trash2 className="size-3.5" />
          {t("databaseRowMenu.delete")}
        </Button>
      )}
      <IconButton
        size="icon-xs"
        label={t("databaseRowMenu.clearSelection")}
        className="focus-visible:ring-focus"
        onClick={onClear}
      >
        <X className="size-4" />
      </IconButton>
    </div>
  )
}
