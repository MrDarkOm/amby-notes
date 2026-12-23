import { useTranslation } from "react-i18next"

import { Spinner } from "@/components/ui/primitives"
import { useShownBackgroundLoad } from "./use-shown-background-load"

/** One notice for everything that still loads (docs/notices.md, section 6.1). It asks for nothing. */
export function BackgroundLoadsNotice() {
  const { t } = useTranslation()
  const load = useShownBackgroundLoad()
  if (!load) return null
  return (
    <div
      role="status"
      data-testid="background-loads"
      className="pointer-events-none fixed bottom-4 left-1/2 z-toast flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-lg border border-line bg-surface-overlay px-3 py-2 text-xs/[inherit] text-fg-muted shadow-3"
    >
      <Spinner className="shrink-0 [&_svg]:size-3.5" />
      <span className="min-w-0">{t(`backgroundLoads.${load}`)}</span>
    </div>
  )
}
