import type * as React from "react"
import { Files } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { NoteTemplate } from "@/lib/storage"
import { cn } from "@/lib/utils"

/** The templates to choose one from; `children` follow the list. */
export function TemplateList({
  items,
  selected,
  onSelect,
  labelledBy,
  children,
}: {
  items: NoteTemplate[]
  selected: string | null
  onSelect: (name: string) => void
  labelledBy: string
  children?: React.ReactNode
}) {
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      className="grid max-h-60 gap-1 overflow-y-auto"
    >
      {items.map((item) => (
        <Button
          variant={null}
          size={null}
          key={item.path}
          type="button"
          role="radio"
          aria-checked={selected === item.name}
          onClick={() => onSelect(item.name)}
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
