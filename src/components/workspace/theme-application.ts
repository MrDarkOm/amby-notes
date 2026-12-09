/**
 * Stage 3 runtime theme application helper (temporary format-1 bridge, removed in Stage 4).
 *
 * - Built-in themes (`BUILTIN_THEMES`) already use v2 token names and full CSS colours.
 * - Installed user themes (format 1) are translated at application time through `V1_TOKEN_MAP`
 *   without rewriting persisted settings.
 * - An explicit non-default user accent choice (`prefs.accent !== DEFAULT_PREFS.accent`) wins
 *   over theme-supplied accent tokens so user accent selection is never silently overridden.
 */

import { DEFAULT_PREFS, type AppPreferences } from "./app-config"
import { THEME_TOKENS } from "@/themes"
import { THEMABLE_TOKENS } from "@/themes/tokens"
import { V1_TOKEN_MAP, type V1TokenName } from "@/themes/v1-token-map"

const HSL_TRIPLET_RE = /^\d+(?:\.\d+)?\s+\d+(?:\.\d+)?%\s+\d+(?:\.\d+)?%$/u

const ACCENT_TOKEN_NAMES = new Set<string>([
  "--color-accent",
  "--color-accent-hover",
  "--color-accent-soft",
  "--color-accent-fg",
  "--color-fg-on-accent",
  "--color-focus",
])

/**
 * Translates a single v1 token value to its v2 CSS value (wrapping bare HSL triplets as
 * `hsl(...)` and rewriting `hsl(var(--old))` references inside built-in/user themes).
 */
function translateV1Value(raw: string, format: "hsl-triplet" | "color" | "other"): string {
  const trimmed = raw.trim()
  if (format === "hsl-triplet" && HSL_TRIPLET_RE.test(trimmed)) {
    return `hsl(${trimmed})`
  }
  return trimmed
    .replace(/hsl\(\s*var\(\s*(--[A-Za-z0-9_-]+)\s*\)\s*\)/gu, (full, ref: string) => {
      const target = V1_TOKEN_MAP[ref as V1TokenName]?.newName
      return target ? `var(${target})` : full
    })
    .replace(/var\(\s*(--[A-Za-z0-9_-]+)\s*\)/gu, (full, ref: string) => {
      const target = V1_TOKEN_MAP[ref as V1TokenName]?.newName
      return target ? `var(${target})` : full
    })
}

export function resolveAppliedThemeTokens(
  palette: { tokens: Partial<Record<string, string>> },
  prefs: Pick<AppPreferences, "accent">,
): Record<string, string> {
  const out: Record<string, string> = {}
  const explicitUserAccent = prefs.accent !== DEFAULT_PREFS.accent

  for (const [rawKey, rawValue] of Object.entries(palette.tokens)) {
    if (!rawValue) continue

    let targetKey = rawKey
    let value = rawValue
    let isMergeAlias = false

    if (rawKey in V1_TOKEN_MAP) {
      const entry = V1_TOKEN_MAP[rawKey as V1TokenName]
      if (entry.action === "drop" || !entry.newName) continue
      targetKey = entry.newName
      value = translateV1Value(rawValue, entry.format)
      isMergeAlias = entry.action === "merge"
    }

    if (explicitUserAccent && ACCENT_TOKEN_NAMES.has(targetKey)) {
      continue
    }

    // Do not let a merged v1 alias (e.g. --card-foreground) overwrite the primary key (--foreground).
    if (isMergeAlias && targetKey in out) {
      continue
    }

    out[targetKey] = value
  }

  return out
}

export interface StylePropertyTarget {
  setProperty(name: string, value: string): void
  removeProperty(name: string): string
}

export function applyThemeTokensToElement(
  style: StylePropertyTarget,
  palette: { tokens: Partial<Record<string, string>> },
  prefs: Pick<AppPreferences, "accent">,
): Record<string, string> {
  // Clear both legacy v1 keys and v2 themable keys before applying the next theme.
  for (const token of THEME_TOKENS) style.removeProperty(token)
  for (const spec of THEMABLE_TOKENS) style.removeProperty(spec.name)

  const resolved = resolveAppliedThemeTokens(palette, prefs)
  for (const [token, value] of Object.entries(resolved)) {
    style.setProperty(token, value)
  }
  return resolved
}
