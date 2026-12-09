"use client"

import { Button } from "@/components/ui/button"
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

/** The starting sets of modules shown as cards in the welcome wizard. */
export function StarterPicker({ selectedId, onSelect, className }: StarterPickerProps) {
  const { t } = useTranslation()
  return (
    <div role="radiogroup" className={cn("flex flex-col gap-2", className)}>
      {STARTER_PRESETS.map((starter) => {
        const isSelected = selectedId === starter.id
        const Icon = STARTER_ICONS[starter.id]
        return (
          <Button
            variant={null}
            size={null}
            key={starter.id}
            type="button"
            role="radio"
            aria-checked={isSelected}
            onClick={() => onSelect(starter.id)}
            className={cn(
              "h-auto min-w-0 shrink text-left whitespace-normal w-full justify-start gap-3 rounded-xl border px-4 py-3 font-normal focus-visible:ring-2 focus-visible:ring-focus",
              isSelected
                ? "border-accent bg-accent/5 text-fg ring-1 ring-accent"
                : "border-line bg-surface-raised text-fg-muted hover:bg-surface-hover/40",
            )}
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-sunken text-fg-muted">
              <Icon className="size-5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-fg">{t(starter.labelKey)}</span>
              <span className="mt-0.5 block text-xs leading-snug text-fg-muted">
                {t(starter.descriptionKey)}
              </span>
            </span>
            <span
              className={cn(
                "flex size-5 shrink-0 items-center justify-center rounded-full border",
                isSelected ? "border-accent bg-accent text-fg-on-accent" : "border-line",
              )}
            >
              {isSelected && <Check className="size-3" aria-hidden />}
            </span>
          </Button>
        )
      })}
    </div>
  )
}
