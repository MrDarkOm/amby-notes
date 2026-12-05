"use client"

import { useTranslation } from "react-i18next"
import { Check, Feather, FileText, Layers } from "lucide-react"
import { cn } from "@/lib/utils"
import { STARTER_PRESETS, type StarterId } from "../starter-presets"

const STARTER_ICONS: Record<StarterId, typeof FileText> = {
  minimal: FileText,
  standard: Layers,
  writer: Feather,
}

export interface StarterPickerProps {
  selectedId: StarterId
  onSelect: (id: StarterId) => void
  className?: string
}

/** The starting sets of modules as cards; the welcome wizard and a new vault both use it. */
export function StarterPicker({ selectedId, onSelect, className }: StarterPickerProps) {
  const { t } = useTranslation()
  return (
    <div role="radiogroup" className={cn("flex flex-col gap-2", className)}>
      {STARTER_PRESETS.map((starter) => {
        const isSelected = selectedId === starter.id
        const Icon = STARTER_ICONS[starter.id]
        return (
          <button
            key={starter.id}
            type="button"
            role="radio"
            aria-checked={isSelected}
            onClick={() => onSelect(starter.id)}
            className={cn(
              "flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
              isSelected
                ? "border-primary bg-primary/5 text-foreground ring-1 ring-primary"
                : "border-border bg-card text-muted-foreground hover:bg-accent/40",
            )}
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Icon className="size-5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-foreground">
                {t(starter.labelKey)}
              </span>
              <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                {t(starter.descriptionKey)}
              </span>
            </span>
            <span
              className={cn(
                "flex size-5 shrink-0 items-center justify-center rounded-full border",
                isSelected ? "border-primary bg-primary text-primary-foreground" : "border-border",
              )}
            >
              {isSelected && <Check className="size-3" aria-hidden />}
            </span>
          </button>
        )
      })}
    </div>
  )
}
