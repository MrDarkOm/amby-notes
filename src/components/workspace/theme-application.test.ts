import { describe, expect, it } from "vitest"
import { DEFAULT_PREFS } from "./app-config"
import { BUILTIN_THEMES } from "@/themes"
import { applyThemeTokensToElement, resolveAppliedThemeTokens } from "./theme-application"

describe("runtime theme application", () => {
  it("applies built-in themes using v2 token names and full colours directly", () => {
    const catppuccin = BUILTIN_THEMES.find((t) => t.id === "catppuccin")!
    const resolved = resolveAppliedThemeTokens(catppuccin, { ...DEFAULT_PREFS })
    expect(resolved["--color-surface"]).toMatch(/^hsl\(/u)
    expect(resolved["--color-editor-bg"]).toBe("#181825")
  })

  it("lets an explicit non-default user accent override theme accent tokens", () => {
    const themedAccent = {
      tokens: {
        "--color-surface": "#0f1a14",
        "--color-accent": "#86efac",
        "--color-accent-hover": "#4ade80",
        "--color-accent-soft": "rgba(134, 239, 172, 0.14)",
        "--color-accent-fg": "#86efac",
        "--color-fg-on-accent": "#052e16",
        "--color-focus": "#86efac",
      },
    }

    // Default accent ("rose") allows the theme's accent tokens to apply.
    const withDefault = resolveAppliedThemeTokens(themedAccent, {
      ...DEFAULT_PREFS,
      accent: DEFAULT_PREFS.accent,
    })
    expect(withDefault["--color-accent"]).toBe("#86efac")
    expect(withDefault["--color-focus"]).toBe("#86efac")
    expect(withDefault["--color-surface"]).toBe("#0f1a14")

    // Explicit non-default accent ("teal") wins: theme's accent tokens are not applied inline.
    const withExplicit = resolveAppliedThemeTokens(themedAccent, {
      ...DEFAULT_PREFS,
      accent: "teal",
    })
    expect(withExplicit["--color-surface"]).toBe("#0f1a14")
    expect(withExplicit["--color-accent"]).toBeUndefined()
    expect(withExplicit["--color-accent-hover"]).toBeUndefined()
    expect(withExplicit["--color-accent-soft"]).toBeUndefined()
    expect(withExplicit["--color-accent-fg"]).toBeUndefined()
    expect(withExplicit["--color-fg-on-accent"]).toBeUndefined()
    expect(withExplicit["--color-focus"]).toBeUndefined()
  })

  it("clears overrides from the previous theme before applying the next theme", () => {
    const props = new Map<string, string>([
      ["--color-surface", "#111111"],
      ["--color-editor-bg", "#222222"],
    ])
    const fakeStyle = {
      setProperty(k: string, v: string) {
        props.set(k, v)
      },
      removeProperty(k: string) {
        props.delete(k)
        return ""
      },
    }
    applyThemeTokensToElement(
      fakeStyle,
      { tokens: { "--color-surface": "#fafafa" } },
      DEFAULT_PREFS,
    )
    expect(props.get("--color-editor-bg")).toBeUndefined()
    expect(props.get("--color-surface")).toBe("#fafafa")
  })
})
