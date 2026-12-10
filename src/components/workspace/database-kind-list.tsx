import * as React from "react"
import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import type { DatabaseKind } from "@/lib/storage"
import { DATABASE_KINDS } from "./database-kinds"

interface DatabaseKindListProps {
  value: DatabaseKind
  onChange: (kind: DatabaseKind) => void
}

/** What a new database starts as: a small list of choices, one of them always chosen. */
export function DatabaseKindList({ value, onChange }: DatabaseKindListProps) {
  const { t } = useTranslation()
  const refs = React.useRef<(HTMLButtonElement | null)[]>([])
  const move = (from: number, step: number) => {
    const next = (from + step + DATABASE_KINDS.length) % DATABASE_KINDS.length
    onChange(DATABASE_KINDS[next].kind)
    refs.current[next]?.focus()
  }
  return (
    <div role="radiogroup" aria-label={t("databaseKinds.group")} className="grid gap-2">
      {DATABASE_KINDS.map((entry, index) => {
        const checked = entry.kind === value
        return (
          <button
            key={entry.kind}
            ref={(node) => {
              refs.current[index] = node
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            data-database-kind={entry.kind}
            onClick={() => onChange(entry.kind)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowRight") {
                event.preventDefault()
                move(index, 1)
              } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
                event.preventDefault()
                move(index, -1)
              }
            }}
            className={
              /* The radio card is the hit area for both the kind and its description. */ cn(
                "flex min-w-0 flex-col gap-0.5 rounded-lg border p-3 text-left hover:border-accent/40 hover:bg-surface-hover/30",
                checked ? "border-accent bg-surface-hover/30" : "border-line",
              )
            }
          >
            <span className="truncate text-sm font-medium">{t(entry.titleKey)}</span>
            <span className="truncate text-xs text-fg-muted">{t(entry.descriptionKey)}</span>
          </button>
        )
      })}
    </div>
  )
}
