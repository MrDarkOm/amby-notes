// The default accent is rose. Only the default moved: a stored accent, violet included, is kept,
// and the stylesheet's fallbacks (before `data-accent` is set) paint the same accent as the default.
import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { ACCENTS, DEFAULT_PREFS, normalizeAppPreferences } from "@/components/workspace/app-config"

// Vitest turns a `?raw` import of a stylesheet into an empty string, so the file is read from disk.
const css = readFileSync(join(import.meta.dirname, "../themes/tokens/color.css"), "utf8")

/** The declarations of every rule whose selector is exactly `selector`, joined. */
function declarationsOf(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")
  const rule = new RegExp(`(?:^|[}\\s,{])${escaped}\\s*\\{([^{}]*)\\}`, "gu")
  return [...css.matchAll(rule)].map((match) => match[1]).join("\n")
}

function valueOf(block: string, token: string): string | null {
  const found = new RegExp(`${token}\\s*:\\s*([^;]+);`, "u").exec(block)
  return found ? found[1].trim() : null
}

function hslToRgb(value: string): number[] {
  const [h, s, l] = value.replace(/%/gu, "").split(/\s+/u).map(Number)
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
  const [hi, lo] = [luminance(hslToRgb(a)), luminance(hslToRgb(b))].sort((x, y) => y - x)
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
    const fallback = /:root,\s*\[data-accent="(\w+)"\]\s*\{/u.exec(css)
    expect(fallback?.[1]).toBe(DEFAULT_PREFS.accent)
    for (const scope of ["html", "html.dark"]) {
      const selected = scope === "html" ? "html" : "html.dark"
      const base = declarationsOf(scope)
      const accent = declarationsOf(`${selected}[data-accent="${DEFAULT_PREFS.accent}"]`)
      expect(valueOf(base, "--tree-gradient-start")).toBe(valueOf(accent, "--tree-gradient-start"))
      expect(valueOf(base, "--tree-gradient-end")).toBe(valueOf(accent, "--tree-gradient-end"))
    }
  })

  it("reads as text and as a button label in the light and the dark theme", () => {
    const light = declarationsOf(`html[data-accent="rose"]`)
    const dark = declarationsOf(`html.dark[data-accent="rose"]`)
    const lightPrimary = valueOf(light, "--primary")!
    const darkPrimary = valueOf(dark, "--primary")!
    // Accent text on the light surface and the label on an accent button (WCAG AA, 4.5:1).
    expect(contrast(lightPrimary, "0 0% 100%")).toBeGreaterThanOrEqual(4.5)
    expect(contrast(lightPrimary, valueOf(light, "--primary-foreground")!)).toBeGreaterThanOrEqual(
      4.5,
    )
    // Accent text on the dark surface and the dark label on an accent button.
    expect(contrast(darkPrimary, "0 0% 18%")).toBeGreaterThanOrEqual(4.5)
    expect(contrast(darkPrimary, valueOf(dark, "--primary-foreground")!)).toBeGreaterThanOrEqual(
      4.5,
    )
    // The focus ring against either surface (non-text contrast, 3:1).
    expect(contrast(valueOf(light, "--ring")!, "0 0% 100%")).toBeGreaterThanOrEqual(3)
    expect(contrast(valueOf(dark, "--ring")!, "0 0% 18%")).toBeGreaterThanOrEqual(3)
  })
})

/** The last value a token gets in `block` (later rules win). */
function lastValueOf(block: string, token: string): string | null {
  const all = [...block.matchAll(new RegExp(`${token}\\s*:\\s*([^;]+);`, "gu"))]
  return all.length ? all[all.length - 1][1].trim() : null
}

describe("accent ink (links, inline code, tags)", () => {
  it("follows the accent in the light and the dark theme", () => {
    for (const scope of [":root", ".dark"]) {
      const block = declarationsOf(scope)
      for (const token of ["--link-color", "--code-fg", "--tag-fg"]) {
        expect(lastValueOf(block, token), `${scope} ${token}`).toBe("hsl(var(--accent-ink))")
      }
    }
  })

  it("is readable on the note and the workspace for every accent", () => {
    // Light: the note (#ffffff) and the workspace (220 20% 97%); dark: the note (#1c1c1c) and the
    // workspace (#2e2e2e).
    const surfaces = {
      html: ["0 0% 100%", "220 20% 97%"],
      "html.dark": ["0 0% 11%", "0 0% 18%"],
    } as const
    for (const accent of ACCENTS) {
      for (const [scope, backgrounds] of Object.entries(surfaces)) {
        const ink = valueOf(declarationsOf(`${scope}[data-accent="${accent}"]`), "--accent-ink")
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
