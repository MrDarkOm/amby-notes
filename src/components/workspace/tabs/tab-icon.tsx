import { IconValue } from "../icon-value"
import type { HeaderTab } from "@/lib/modules/host/editor-types"

export function TabIcon({ tab }: { tab: HeaderTab }) {
  return tab.Icon ? (
    <tab.Icon className="size-4" />
  ) : (
    <IconValue value={tab.icon} className="size-4" />
  )
}
