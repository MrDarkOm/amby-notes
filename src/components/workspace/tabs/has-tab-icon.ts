import { isRichIconValue } from "../icon-values"
import { KNOWN_ICONS } from "../tree/tree-types"
import type { HeaderTab } from "@/lib/modules/host/editor-types"

function tabEmoji(icon?: string) {
  return Boolean(icon && (isRichIconValue(icon) || !KNOWN_ICONS.has(icon)))
}

export function hasTabIcon(tab: HeaderTab) {
  return Boolean(tab.Icon) || tabEmoji(tab.icon)
}
