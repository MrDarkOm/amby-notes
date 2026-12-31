import type { ViewSettings } from "./view-config"
import type { SettingsPatch } from "./view-config"
import type { ViewCondition } from "./view-config"
import { EMPTY_PROPERTIES } from "./empty-collections"
import type { DatabaseSummary } from "@/lib/storage"
import * as React from "react"
import { createPortal } from "react-dom"
import { SlidersHorizontal } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"

import { cn } from "@/lib/utils"

import { ViewFilterEditor } from "./view-filter-editor"
import { ViewSortEditor } from "./view-sort-editor"
import { conditionsToFilter } from "./view-config"

interface DatabaseSettingsToggleProps {
  toolbarHost: HTMLElement | null
  queryPanel: "filter" | "sort" | null
  setQueryPanel: React.Dispatch<React.SetStateAction<"filter" | "sort" | null>>
  onQueryPanelCloseAutoFocus: (restoreFocus: boolean) => void
  actionsRef: React.RefObject<HTMLDivElement | null>
  settingsButtonRef: React.RefObject<HTMLButtonElement | null>
  settingsOpen: boolean
  toggleSettings: () => void
  filterCount: number
  viewSettings: ViewSettings
  savedConditions: ViewCondition[] | null
  database: DatabaseSummary | undefined
  titleColumnName: string | undefined
  requestedFilterField: string | null
  setRequestedFilterField: React.Dispatch<React.SetStateAction<string | null>>
  updateViewSettings: (patch: SettingsPatch) => void
}

export function DatabaseSettingsToggle({
  toolbarHost,
  queryPanel,
  setQueryPanel,
  onQueryPanelCloseAutoFocus,
  actionsRef,
  settingsButtonRef,
  settingsOpen,
  toggleSettings,
  filterCount,
  viewSettings,
  savedConditions,
  database,
  titleColumnName,
  requestedFilterField,
  setRequestedFilterField,
  updateViewSettings,
}: DatabaseSettingsToggleProps) {
  const { t } = useTranslation()
  const escapedRef = React.useRef(false)
  return (
    toolbarHost &&
    createPortal(
      <Popover
        open={queryPanel !== null}
        onOpenChange={(open) => {
          if (!open) setQueryPanel(null)
        }}
      >
        <PopoverAnchor asChild>
          <div ref={actionsRef} className="flex shrink-0 items-center">
            <Button
              ref={settingsButtonRef}
              variant="ghost"
              size="icon-sm"
              className={cn(
                "relative text-fg-muted hover:text-fg",
                settingsOpen && "bg-surface-hover text-fg",
              )}
              aria-label={t("databaseWorkspace.settings")}
              aria-pressed={settingsOpen}
              title={t("databaseWorkspace.settings")}
              onClick={toggleSettings}
            >
              <SlidersHorizontal className="size-4" />
              {(filterCount > 0 || viewSettings.sorts.length > 0) && (
                <span className="absolute right-1 top-1 size-1.5 rounded-full bg-accent" />
              )}
            </Button>
          </div>
        </PopoverAnchor>
        <PopoverContent
          align="end"
          className="w-md max-w-[calc(100vw-2rem)] p-3"
          aria-label={queryPanel === "sort" ? t("databaseSort.title") : t("databaseFilter.title")}
          onEscapeKeyDown={() => {
            escapedRef.current = true
          }}
          onCloseAutoFocus={(event) => {
            const restoreFocus = escapedRef.current
            escapedRef.current = false
            event.preventDefault()
            onQueryPanelCloseAutoFocus(restoreFocus)
          }}
        >
          {queryPanel === "filter" && (
            <ViewFilterEditor
              conditions={savedConditions ?? []}
              complex={savedConditions === null}
              properties={database?.properties ?? EMPTY_PROPERTIES}
              titleName={titleColumnName ?? t("databaseTable.title")}
              requestedField={requestedFilterField}
              onRequestedFieldHandled={() => setRequestedFilterField(null)}
              onChange={(conditions) =>
                updateViewSettings({ filter: conditionsToFilter(conditions) })
              }
              onResetComplex={() => updateViewSettings({ filter: null })}
            />
          )}
          {queryPanel === "sort" && (
            <ViewSortEditor
              sorts={viewSettings.sorts}
              properties={database?.properties ?? EMPTY_PROPERTIES}
              titleName={titleColumnName ?? t("databaseTable.title")}
              onChange={(sorts) => updateViewSettings({ sorts })}
            />
          )}
        </PopoverContent>
      </Popover>,
      toolbarHost,
    )
  )
}
