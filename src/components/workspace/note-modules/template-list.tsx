import * as React from "react"
import { Files } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { NoteTemplate } from "@/lib/storage"
import { cn } from "@/lib/utils"

/** The templates to choose one from; `children` follow the list. */
export function TemplateList({
  items,
  selected,
  disabled = false,
  onSelect,
  labelledBy,
  children,
}: {
  items: NoteTemplate[]
  selected: string | null
  disabled?: boolean
  onSelect: (name: string) => void
  labelledBy: string
  children?: React.ReactNode
}) {
  const buttons = React.useRef<Array<HTMLButtonElement | null>>([])
  const selectedIndex = items.findIndex((item) => item.name === selected)
  const focusIndex = selectedIndex >= 0 ? selectedIndex : 0

  const moveSelection = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (items.length === 0) return
    let next: number | null = null
    if (event.key === "ArrowDown" || event.key === "ArrowRight") next = (index + 1) % items.length
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft")
      next = (index - 1 + items.length) % items.length
    else if (event.key === "Home") next = 0
    else if (event.key === "End") next = items.length - 1
    if (next === null) return
    event.preventDefault()
    onSelect(items[next].name)
    buttons.current[next]?.focus()
  }

  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      className="grid max-h-60 gap-1 overflow-y-auto"
    >
      {items.map((item, index) => (
        <Button
          ref={(element) => {
            buttons.current[index] = element
          }}
          variant={null}
          size={null}
          key={item.path}
          type="button"
          role="radio"
          disabled={disabled}
          aria-checked={selected === item.name}
          tabIndex={index === focusIndex ? 0 : -1}
          onClick={() => onSelect(item.name)}
          onKeyDown={(event) => moveSelection(event, index)}
          className={cn(
            "gap-2 rounded-md border px-2.5 py-1.5 text-sm",
            selected === item.name
              ? "border-accent/60 bg-surface-hover/40"
              : "border-line hover:bg-surface-hover/30",
            "justify-start font-normal",
          )}
        >
          <Files className="size-3.5 shrink-0 text-fg-muted" />
          <span className="truncate">{item.name}</span>
        </Button>
      ))}
      {children}
    </div>
  )
}
