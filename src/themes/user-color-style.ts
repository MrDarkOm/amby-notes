import type * as React from "react"

export interface UserColorStyleInput {
  color?: string
  background?: string
  backgroundColor?: string
  borderColor?: string
  fill?: string
  stroke?: string
}

/**
 * Allowlisted inline-style helper for user-data and swatch colours (canvas card accents,
 * database lane/option chips, graph groups, icon/marker pickers, and theme accent swatches).
 *
 * UI chrome must use semantic design tokens (`bg-surface*`, `text-fg*`, `border-line*`, etc.)
 * and never call this helper.
 */
export function userColorStyle(
  colors: UserColorStyleInput,
  extra?: React.CSSProperties,
): React.CSSProperties {
  return extra ? { ...extra, ...colors } : { ...colors }
}
