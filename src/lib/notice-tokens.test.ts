// The colours of the five levels of a notice are theme tokens (docs/notices.md, section 11): a
// soft background, a text colour and a border line for each level, in the light theme and in the
// dark one, readable, and open to portable themes. Patterned after themes.test.ts and
// theme-boundary.test.ts.
import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parseThemeDefinition } from "./themes"
import { THEMABLE_TOKENS } from "@/themes/tokens"

// Light defaults live in @theme (packages/plugin-api/theme.css); dark overrides in tokens/color.css.
const lightCss = readFileSync(
  join(import.meta.dirname, "../../packages/plugin-api/theme.css"),
  "utf8",
)
const darkCss = readFileSync(join(import.meta.dirname, "../themes/tokens/color.css"), "utf8")

const LEVELS = ["danger", "decision", "warning", "info", "success"] as const
const PARTS = ["soft", "fg", "line"] as const
const V2_TOKENS = LEVELS.flatMap((level) => PARTS.map((part) => `--color-${level}-${part}`))
/** The declarations of every block matching `selector` in `source`, joined. */
function declarationsOf(source: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")
  const rule = new RegExp(`(?:^|[}\\s,{])${escaped}\\s*\\{([^{}]*)\\}`, "gu")
  return [...source.matchAll(rule)].map((match) => match[1]).join("\n")
}

function valueOf(block: string, token: string): string | null {
  const found = new RegExp(`${token}\\s*:\\s*([^;]+);`, "u").exec(block)
  return found ? found[1].trim() : null
}

const BASES = LEVELS.map((level) => `--color-${level}`)

describe.each([
  ["the light theme", lightCss, "@theme"],
  ["the dark theme", darkCss, ".dark"],
])("notice tokens in %s", (_name, source, selector) => {
  const block = declarationsOf(source, selector)

  it.each(BASES)("defines the base colour %s", (token) => {
    expect(valueOf(block, token)).toMatch(/^oklch\(/u)
  })

  it("gives every level its own base colour", () => {
    const bases = BASES.map((token) => valueOf(block, token))
    expect(new Set(bases).size).toBe(LEVELS.length)
  })
})

describe("notice tokens derived from the base colours", () => {
  // The soft, text and line colours are mixed from the base once for both themes, so a theme that
  // changes a base colour changes the whole level (palette contrast is checked by design:audit).
  const block = declarationsOf(lightCss, "@theme")

  it.each(V2_TOKENS)("computes %s from its level", (token) => {
    const level = LEVELS.find((name) => token.startsWith(`--color-${name}-`))!
    expect(valueOf(block, token)).toMatch(
      new RegExp(`^color-mix\\(in okl(?:ch|ab), var\\(--color-${level}\\)`, "u"),
    )
  })
})

describe("notice tokens in portable themes", () => {
  it("are registered as themable in tokens.ts", () => {
    const themableNames = new Set(THEMABLE_TOKENS.map((t) => t.name))
    for (const token of V2_TOKENS) expect(themableNames.has(token as `--${string}`)).toBe(true)
  })

  it("are accepted from a format-2 theme file with a plain colour", () => {
    const theme = parseThemeDefinition({
      format: "amby-theme",
      version: 2,
      id: "forest-night",
      name: "Forest Night",
      mode: "dark",
      tokens: { "--color-danger-soft": "#2c1618", "--color-danger-fg": "#f87171" },
    })
    expect(theme?.tokens).toEqual({
      "--color-danger-soft": "#2c1618",
      "--color-danger-fg": "#f87171",
    })
  })
})
