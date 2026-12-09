import { DEFAULT_PREFS, type AppPreferences } from "./app-config"
import { TOKEN_BY_NAME, THEMABLE_TOKENS } from "@/themes/tokens"

const ACCENT_TOKEN_NAMES = new Set<string>([
  "--color-accent",
  "--color-accent-hover",
  "--color-accent-soft",
  "--color-accent-fg",
  "--color-fg-on-accent",
  "--color-focus",
])

export function resolveAppliedThemeTokens(
  palette: { tokens: Partial<Record<string, string>> },
  prefs: Pick<AppPreferences, "accent">,
): Record<string, string> {
  const explicitUserAccent = prefs.accent !== DEFAULT_PREFS.accent
  const resolved: Record<string, string> = {}
  for (const [token, value] of Object.entries(palette.tokens)) {
    if (!value || !TOKEN_BY_NAME.get(token)?.themable) continue
    if (explicitUserAccent && ACCENT_TOKEN_NAMES.has(token)) continue
    resolved[token] = value
  }
  return resolved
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
  for (const spec of THEMABLE_TOKENS) style.removeProperty(spec.name)

  const resolved = resolveAppliedThemeTokens(palette, prefs)
  for (const [token, value] of Object.entries(resolved)) {
    style.setProperty(token, value)
  }
  return resolved
}
