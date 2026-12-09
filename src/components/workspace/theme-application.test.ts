import { describe, expect, it } from "vitest"
import { DEFAULT_PREFS } from "./app-config"
import { BUILTIN_THEMES, type ThemeDefinition } from "@/themes"
import { applyThemeTokensToElement, resolveAppliedThemeTokens } from "./theme-application"

describe("Stage 3 runtime theme application (v1 bridge + accent precedence)", () => {
  it("translates installed format-1 user themes through V1_TOKEN_MAP and wraps HSL triplets", () => {
    const v1UserTheme: ThemeDefinition = {
      format: "amby-theme",
      version: 1,
      id: "custom-forest",
      name: "Forest",
      mode: "dark",
      tokens: {
        "--background": "150 20% 8%",
        "--foreground": "150 15% 92%",
        "--muted-foreground": "150 10% 60%",
        "--accent": "150 16% 18%",
        "--note-surface": "#102018",
        "--notice-danger-bg": "#2c1618",
        "--workspace-bg": "#0a120e",
      },
    }

    const resolved = resolveAppliedThemeTokens(v1UserTheme, { ...DEFAULT_PREFS })
    expect(resolved["--color-surface"]).toBe("hsl(150 20% 8%)")
    expect(resolved["--color-fg"]).toBe("hsl(150 15% 92%)")
    expect(resolved["--color-fg-muted"]).toBe("hsl(150 10% 60%)")
    expect(resolved["--color-surface-hover"]).toBe("hsl(150 16% 18%)")
    expect(resolved["--color-editor-bg"]).toBe("#102018")
    expect(resolved["--color-danger-soft"]).toBe("#2c1618")
    expect(resolved["--workspace-bg"]).toBeUndefined()
    expect(resolved["--background"]).toBeUndefined()
  })

  it("applies built-in themes using v2 token names and full colours directly", () => {
    const catppuccin = BUILTIN_THEMES.find((t) => t.id === "catppuccin")!
    const resolved = resolveAppliedThemeTokens(catppuccin, { ...DEFAULT_PREFS })
    expect(resolved["--color-surface"]).toMatch(/^hsl\(/u)
    expect(resolved["--color-editor-bg"]).toBe("#181825")
    expect(resolved["--background"]).toBeUndefined()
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

  it("clears both v1 and v2 inline properties before applying the next theme", () => {
    const props = new Map<string, string>([
      ["--background", "0 0% 0%"],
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
    expect(props.get("--background")).toBeUndefined()
    expect(props.get("--color-editor-bg")).toBeUndefined()
    expect(props.get("--color-surface")).toBe("#fafafa")
  })
})
