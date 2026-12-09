import * as React from "react"
import { applyThemeTokensToElement } from "@/components/workspace/theme-application"
import { DEFAULT_PREFS } from "@/components/workspace/app-config"
import type { BuiltinTheme } from "@/lib/themes"
import { TOKEN_REGISTRY } from "@/themes/tokens"

export type ThemeValues = Readonly<Record<string, Readonly<Record<string, string>>>>

export function applyReferenceTheme(root: HTMLElement, theme: BuiltinTheme) {
  root.classList.toggle("dark", theme.mode === "dark")
  root.classList.toggle("light", theme.mode === "light")
  root.dataset.accent = DEFAULT_PREFS.accent
  applyThemeTokensToElement(root.style, theme, { accent: DEFAULT_PREFS.accent })
}

export function preserveReferenceTheme(root: HTMLElement) {
  const attributes = ["class", "style", "data-accent"].map(
    (name) => [name, root.getAttribute(name)] as const,
  )
  return () => {
    for (const [name, value] of attributes) {
      if (value === null) root.removeAttribute(name)
      else root.setAttribute(name, value)
    }
  }
}

/** Resolve aliases on the same element as their overrides and restore the active theme before paint. */
export function useThemeValues(themes: readonly BuiltinTheme[]): ThemeValues {
  const [values, setValues] = React.useState<ThemeValues>({})
  React.useLayoutEffect(() => {
    const root = document.documentElement
    const restore = preserveReferenceTheme(root)
    const result: Record<string, Record<string, string>> = {}
    try {
      for (const theme of themes) {
        applyReferenceTheme(root, theme)
        const computed = getComputedStyle(root)
        const themeValues: Record<string, string> = {}
        for (const spec of TOKEN_REGISTRY) {
          const value = computed.getPropertyValue(spec.name).trim()
          if (value) themeValues[spec.name] = value
        }
        result[theme.id] = themeValues
      }
    } finally {
      restore()
    }
    setValues(result)
  }, [themes])
  return values
}
