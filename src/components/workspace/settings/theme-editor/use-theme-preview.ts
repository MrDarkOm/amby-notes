import * as React from "react"
import { useTheme } from "next-themes"
import { moduleHost } from "@/lib/modules"
import { THEMABLE_TOKENS } from "@/themes/tokens"
import type { AppPreferences } from "../../app-config"
import { applyPluginThemeOverrides, applyThemeTokensToElement } from "../../theme-application"

interface PreviewDraft {
  tokens: Record<string, string>
  plugins: Record<string, Record<string, string>>
  mode: "light" | "dark"
}

/**
 * Live preview of a theme draft on the real document. It applies the draft through the same
 * functions the settings store uses, so what the editor shows is what saving produces. The
 * inline custom properties it touches are snapshotted on mount and put back on unmount unless
 * `keepApplied()` was called (after a successful save the settings store applies the saved theme).
 *
 * Returns the values the CSS gives each token without any theme override ("base"), read once.
 */
export function useThemePreview(
  draft: PreviewDraft,
  prefs: Pick<AppPreferences, "accent">,
): { base: Readonly<Record<string, string>>; keepApplied: () => void } {
  const { theme: previousMode, setTheme } = useTheme()
  const [base, setBase] = React.useState<Record<string, string>>({})
  const keep = React.useRef(false)
  const modeRef = React.useRef(previousMode)
  const setThemeRef = React.useRef(setTheme)
  setThemeRef.current = setTheme

  React.useLayoutEffect(() => {
    const style = document.documentElement.style
    const names = new Set<string>(THEMABLE_TOKENS.map((spec) => spec.name))
    for (const tokens of moduleHost.getActivePluginTokens().values())
      for (const name of Object.keys(tokens)) names.add(name)
    const snapshot = new Map([...names].map((name) => [name, style.getPropertyValue(name)]))
    const previous = modeRef.current
    keep.current = false

    // Read what the stylesheet gives each token with every theme override removed.
    for (const name of names) style.removeProperty(name)
    const computed = getComputedStyle(document.documentElement)
    const values: Record<string, string> = {}
    for (const name of names) {
      const value = computed.getPropertyValue(name).trim()
      if (value) values[name] = value
    }
    setBase(values)

    return () => {
      if (keep.current) return
      for (const [name, value] of snapshot) {
        if (value) style.setProperty(name, value)
        else style.removeProperty(name)
      }
      if (previous) setThemeRef.current(previous)
    }
  }, [])

  React.useLayoutEffect(() => {
    setThemeRef.current(draft.mode)
  }, [draft.mode])

  React.useLayoutEffect(() => {
    const style = document.documentElement.style
    applyThemeTokensToElement(style, { tokens: draft.tokens }, prefs)
    applyPluginThemeOverrides(style, { plugins: draft.plugins }, moduleHost.getActivePluginTokens())
  }, [draft.tokens, draft.plugins, prefs])

  return { base, keepApplied: () => void (keep.current = true) }
}
