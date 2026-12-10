import { validateThemeValue } from "@/themes/theme-values"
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

const appliedPluginOverrides = new WeakMap<StylePropertyTarget, Set<string>>()

export function applyPluginThemeOverrides(
  style: StylePropertyTarget,
  palette: { plugins?: Record<string, Record<string, string>> },
  activeTokens: ReadonlyMap<string, Readonly<Record<string, { kind: string }>>>,
): void {
  for (const token of appliedPluginOverrides.get(style) ?? []) style.removeProperty(token)

  const applied = new Set<string>()
  for (const [id, tokens] of activeTokens) {
    const overrides = palette.plugins?.[id]
    if (!overrides) continue
    for (const [name, spec] of Object.entries(tokens)) {
      const rawValue = overrides[name]
      const value =
        validateThemeValue(spec.kind, name, rawValue, true) ??
        validateThemeValue(spec.kind, name, rawValue)
      if (value === undefined) continue
      style.setProperty(name, value)
      applied.add(name)
    }
  }
  appliedPluginOverrides.set(style, applied)
}
