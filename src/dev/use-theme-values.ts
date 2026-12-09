import * as React from "react"
import { applyThemeTokensToElement } from "@/components/workspace/theme-application"
import { DEFAULT_PREFS } from "@/components/workspace/app-config"
import type { BuiltinTheme } from "@/lib/themes"
import { TOKEN_REGISTRY } from "@/themes/tokens"

export type ThemeValues = Readonly<Record<string, Readonly<Record<string, string>>>>

/**
 * What every registry token resolves to under each theme: a detached probe element per theme gets the
 * theme's mode class and its inline overrides (the path the app uses), and the computed custom
 * properties are read back. Values that are references (`var(--palette-...)`) come back resolved.
 */
export function useThemeValues(themes: readonly BuiltinTheme[]): ThemeValues {
  const [values, setValues] = React.useState<ThemeValues>({})
  React.useLayoutEffect(() => {
    const result: Record<string, Record<string, string>> = {}
    for (const theme of themes) {
      const probe = document.createElement("div")
      probe.className = theme.mode === "dark" ? "dark" : "light"
      probe.hidden = true
      applyThemeTokensToElement(probe.style, theme, { accent: DEFAULT_PREFS.accent })
      document.body.append(probe)
      const computed = getComputedStyle(probe)
      const themeValues: Record<string, string> = {}
      for (const spec of TOKEN_REGISTRY) {
        const value = computed.getPropertyValue(spec.name).trim()
        if (value) themeValues[spec.name] = value
      }
      result[theme.id] = themeValues
      probe.remove()
    }
    setValues(result)
  }, [themes])
  return values
}
