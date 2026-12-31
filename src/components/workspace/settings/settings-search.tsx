"use client"

import { Button } from "@/components/ui/button"
import { useTranslation } from "react-i18next"
import { ChevronRight } from "lucide-react"
import type { SettingsSectionId } from "../settings-navigation"
import { SettingsIntro } from "./settings-common"

export interface SearchResultItem {
  section: SettingsSectionId
  label: string
  description: string
  targetId?: string
}

export function SearchResults({
  query,
  results,
  onOpen,
}: {
  query: string
  results: SearchResultItem[]
  onOpen: (section: SettingsSectionId, targetId: string | undefined, label: string) => void
}) {
  const { t } = useTranslation()
  return (
    <div>
      <SettingsIntro
        title={t("settings.search.title", { query })}
        description={t("settings.search.count", { count: results.length })}
      />
      {results.length > 0 ? (
        <div className="mt-5 divide-y divide-line overflow-hidden rounded-lg border border-line">
          {results.map((result, index) => (
            <Button
              variant="row"
              size={null}
              key={`${result.section}-${result.label}-${index}`}
              type="button"
              onClick={() => onOpen(result.section, result.targetId, result.label)}
              className="h-auto min-w-0 shrink text-left whitespace-normal gap-3 rounded-none px-4 py-3 text-sm/[inherit] hover:bg-surface-raised focus-visible:ring-inset"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-ui text-fg">{result.label}</span>
                <span className="mt-0.5 block truncate text-2xs text-fg-muted">
                  {result.description}
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-fg-muted" />
            </Button>
          ))}
        </div>
      ) : (
        <div className="mt-5 rounded-lg border border-dashed border-line px-6 py-12 text-center text-ui text-fg-muted">
          {t("settings.search.empty")}
        </div>
      )}
    </div>
  )
}
