"use client"

import { Button } from "@/components/ui/button"
import { useTranslation } from "react-i18next"
import { Sparkles } from "lucide-react"

const SUGGESTIONS = ["ai.suggestSummarize", "ai.suggestLinks", "ai.suggestTasks"] as const

/** Shown before the first message: what the assistant sees, and three ways to start. */
export function EmptyChat({
  hasModel,
  searchOn,
  onOpenModels,
  onPick,
}: {
  hasModel: boolean
  searchOn: boolean
  onOpenModels: () => void
  onPick: (text: string) => void
}) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col items-start gap-3 px-1 py-8">
      <Sparkles className="size-5 text-fg-muted" aria-hidden="true" />
      <div>
        <p className="text-md font-medium text-fg">{t("ai.emptyTitle")}</p>
        <p className="mt-1 text-xs leading-relaxed text-fg-muted">
          {t(searchOn ? "ai.emptyHintSearch" : "ai.emptyHint")}
        </p>
      </div>
      {hasModel ? (
        <div className="flex w-full flex-col gap-1.5">
          {SUGGESTIONS.map((key) => (
            <Button
              variant="outline"
              size={null}
              key={key}
              type="button"
              onClick={() => onPick(t(key))}
              className="rounded-lg border-line px-3 py-1.5 text-left text-xs text-fg hover:bg-surface-hover h-auto min-w-0 shrink whitespace-normal bg-transparent font-normal shadow-none dark:border-line dark:bg-transparent dark:hover:bg-surface-hover"
            >
              {t(key)}
            </Button>
          ))}
        </div>
      ) : (
        <Button
          variant="outline"
          size={null}
          type="button"
          className="rounded-lg border-line px-3 py-1.5 text-xs text-fg hover:bg-surface-hover h-auto min-w-0 shrink text-left whitespace-normal bg-transparent font-normal shadow-none dark:border-line dark:bg-transparent dark:hover:bg-surface-hover"
          onClick={onOpenModels}
        >
          {t("ai.noModelsOpenSettings")}
        </Button>
      )}
    </div>
  )
}
