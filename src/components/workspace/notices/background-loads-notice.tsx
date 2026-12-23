import * as React from "react"
import { useTranslation } from "react-i18next"

import { Spinner } from "@/components/ui/primitives"
import { useBackgroundLoadsStore } from "@/lib/notices/use-background-loads-store"
import { useShownBackgroundLoad } from "./use-shown-background-load"

/** One notice for everything that still loads (docs/notices.md, section 6.1). It asks for nothing. */
export function BackgroundLoadsNotice() {
  const { t, i18n } = useTranslation()
  const load = useShownBackgroundLoad()
  const opening = useBackgroundLoadsStore((state) => state.opening)
  // Kept after the last count, so that the line does not lose its numbers just before it goes.
  const [counted, setCounted] = React.useState({ done: 0, total: 0 })
  if (opening?.stage === "notes" && opening !== counted) setCounted(opening)
  if (!load) return null
  const number = new Intl.NumberFormat(i18n.language)
  const text =
    load === "notes"
      ? t("backgroundLoads.notes", {
          done: number.format(counted.done),
          total: number.format(counted.total),
        })
      : t(`backgroundLoads.${load}`)
  return (
    <div
      // A count that changes ten times a second is a value, not news to read out each time.
      {...(load === "notes"
        ? {
            role: "progressbar",
            "aria-label": text,
            "aria-valuemin": 0,
            "aria-valuemax": counted.total,
            "aria-valuenow": counted.done,
          }
        : { role: "status" })}
      data-testid="background-loads"
      className="pointer-events-none fixed bottom-4 left-1/2 z-toast flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-lg border border-line bg-surface-overlay px-3 py-2 text-xs/[inherit] text-fg-muted shadow-3"
    >
      <Spinner className="shrink-0 [&_svg]:size-3.5" />
      <span className="min-w-0 tabular-nums">{text}</span>
    </div>
  )
}
