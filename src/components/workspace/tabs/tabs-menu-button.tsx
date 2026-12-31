import type * as React from "react"
import { useTranslation } from "react-i18next"
import { ChevronDown } from "lucide-react"
import { IconButton } from "@/components/ui/icon-button"
import { cn } from "@/lib/utils"

/** Opens the tabs menu. With tabs hidden past the strip's edges it also says how many are open. */
export function TabsMenuButton({
  count,
  className,
  ...props
}: Omit<React.ComponentProps<typeof IconButton>, "label" | "size" | "children"> & {
  /** Given only while the tabs do not fit. */
  count?: number
}) {
  const { t } = useTranslation()
  return (
    <IconButton
      size="icon-sm"
      label={t("tabs.tabMenu")}
      aria-description={
        count === undefined ? undefined : t("mobile.navigation.openTabsCount", { count })
      }
      // Pressed by CSS: Motion turns Enter into a pointer press, and the menu would open and close.
      className={cn(
        "active:scale-92",
        count !== undefined && "w-14 gap-1 border border-line text-fg",
        className,
      )}
      {...props}
    >
      {count !== undefined && (
        <span data-tab-count="" className="text-xs font-semibold tabular-nums">
          {count}
        </span>
      )}
      <ChevronDown className={count === undefined ? "size-4" : "size-3.5"} />
    </IconButton>
  )
}
