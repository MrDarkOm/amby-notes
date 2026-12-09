// The default accent is rose. Only the default moved: a stored accent, violet included, is kept,
// and the stylesheet's fallbacks (before `data-accent` is set) paint the same accent as the default.
import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { ACCENTS, DEFAULT_PREFS, normalizeAppPreferences } from "@/components/workspace/app-config"

const paletteCss = readFileSync(join(import.meta.dirname, "../themes/tokens/palette.css"), "utf8")
const themeCss = readFileSync(
  join(import.meta.dirname, "../../packages/plugin-api/theme.css"),
  "utf8",
)
const colorCss = readFileSync(join(import.meta.dirname, "../themes/tokens/color.css"), "utf8")

/** The declarations of every block matching `selector` in `source`, joined. */
function declarationsOf(source: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")
  const rule = new RegExp(`(?:^|[}\\s,{])${escaped}\\s*\\{([^{}]*)\\}`, "gu")
  return [...source.matchAll(rule)].map((match) => match[1]).join("\n")
}

const paletteDefaults = [":root", "@theme static"]
  .map((selector) => declarationsOf(paletteCss, selector))
  .join("\n")

function valueOf(block: string, token: string): string | null {
  const found = new RegExp(`${token}\\s*:\\s*([^;]+);`, "u").exec(block)
  return found ? found[1].trim() : null
}

/** Resolve one level of `var(--palette-*)` (with optional fallback) to its literal colour. */
function resolveColor(raw: string | null): string | null {
  if (!raw) return null
  const varMatch = /^var\(\s*(--palette-[a-z0-9-]+)(?:\s*,\s*([\s\S]+))?\)$/u.exec(raw.trim())
  if (varMatch) {
    return valueOf(paletteDefaults, varMatch[1]) ?? varMatch[2]?.trim() ?? raw
  }
  return raw.trim()
}

function colorToRgb(value: string): number[] {
  const trimmed = value.trim()
  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1)
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
  }
  const inner = trimmed.replace(/^hsl\(\s*|\s*\)$/gu, "")
  const [h, s, l] = inner.replace(/%/gu, "").split(/\s+/u).map(Number)
  const sat = s / 100
  const light = l / 100
  const k = (n: number) => (n + h / 30) % 12
  const a = sat * Math.min(light, 1 - light)
  return [0, 8, 4].map((n) => light - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))))
}

function luminance(rgb: number[]): number {
  const [r, g, b] = rgb.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(colorToRgb(a)), luminance(colorToRgb(b))].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe("default accent", () => {
  it("is rose for settings that never chose one", () => {
    expect(DEFAULT_PREFS.accent).toBe("rose")
    expect(normalizeAppPreferences({}).accent).toBe("rose")
    expect(normalizeAppPreferences({ accent: "nonsense" }).accent).toBe("rose")
  })

  it("keeps every stored accent, violet included", () => {
    for (const accent of ACCENTS) {
      expect(normalizeAppPreferences({ accent }).accent).toBe(accent)
    }
  })

  it("is the accent the stylesheet falls back to before data-accent is set", () => {
    const lightDefault = declarationsOf(themeCss, "@theme")
    const lightRose = declarationsOf(colorCss, `html[data-accent="${DEFAULT_PREFS.accent}"]`)
    expect(resolveColor(valueOf(lightDefault, "--color-accent"))).toBe(
      resolveColor(valueOf(lightRose, "--color-accent")),
    )
    expect(resolveColor(valueOf(lightDefault, "--color-focus"))).toBe(
      resolveColor(valueOf(lightRose, "--color-focus")),
    )

    for (const scope of ["html", "html.dark"]) {
      const base = declarationsOf(colorCss, scope)
      const accent = declarationsOf(colorCss, `${scope}[data-accent="${DEFAULT_PREFS.accent}"]`)
      expect(resolveColor(valueOf(base, "--color-tree-gradient-start"))).toBe(
        resolveColor(valueOf(accent, "--color-tree-gradient-start")),
      )
      expect(resolveColor(valueOf(base, "--color-tree-gradient-end"))).toBe(
        resolveColor(valueOf(accent, "--color-tree-gradient-end")),
      )
    }
  })

  it("reads as text and as a button label in the light and the dark theme", () => {
    const light = declarationsOf(colorCss, `html[data-accent="rose"]`)
    const dark = declarationsOf(colorCss, `html.dark[data-accent="rose"]`)
    const lightAccent = resolveColor(valueOf(light, "--color-accent"))!
    const darkAccent = resolveColor(valueOf(dark, "--color-accent"))!
    // Accent text on the light surface and the label on an accent button (WCAG AA, 4.5:1).
    expect(contrast(lightAccent, "hsl(0 0% 100%)")).toBeGreaterThanOrEqual(4.5)
    expect(
      contrast(lightAccent, resolveColor(valueOf(light, "--color-fg-on-accent"))!),
    ).toBeGreaterThanOrEqual(4.5)
    // Accent text on the dark surface and the dark label on an accent button.
    expect(contrast(darkAccent, "hsl(0 0% 18%)")).toBeGreaterThanOrEqual(4.5)
    expect(
      contrast(darkAccent, resolveColor(valueOf(dark, "--color-fg-on-accent"))!),
    ).toBeGreaterThanOrEqual(4.5)
    // The focus ring against either surface (non-text contrast, 3:1).
    expect(
      contrast(resolveColor(valueOf(light, "--color-focus"))!, "hsl(0 0% 100%)"),
    ).toBeGreaterThanOrEqual(3)
    expect(
      contrast(resolveColor(valueOf(dark, "--color-focus"))!, "hsl(0 0% 18%)"),
    ).toBeGreaterThanOrEqual(3)
  })
})

describe("accent ink (links, inline code, tags)", () => {
  it("follows the accent in the light and the dark theme", () => {
    const lightBlock = declarationsOf(themeCss, "@theme")
    for (const token of ["--color-editor-link", "--color-code-fg", "--color-tag-fg"]) {
      expect(valueOf(lightBlock, token), `@theme ${token}`).toBe("var(--color-accent-fg)")
    }
  })

  it("is readable on the note and the workspace for every accent", () => {
    // Light: the note (#ffffff) and the workspace (220 20% 97%); dark: the note (#1c1c1c) and the
    // workspace (#2e2e2e).
    const surfaces = {
      html: ["hsl(0 0% 100%)", "hsl(220 20% 97%)"],
      "html.dark": ["hsl(0 0% 11%)", "hsl(0 0% 18%)"],
    } as const
    for (const accent of ACCENTS) {
      for (const [scope, backgrounds] of Object.entries(surfaces)) {
        const ink = resolveColor(
          valueOf(
            declarationsOf(colorCss, `${scope}[data-accent="${accent}"]`),
            "--color-accent-fg",
          ),
        )
        expect(ink, `${scope} ${accent}`).not.toBeNull()
        for (const background of backgrounds) {
          expect(
            contrast(ink!, background),
            `${scope} ${accent} on ${background}`,
          ).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })
})
