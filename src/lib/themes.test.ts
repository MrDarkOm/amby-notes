import { describe, expect, it } from "vitest"
import {
  BUILTIN_THEME_FAMILIES,
  BUILTIN_THEMES,
  builtinThemeFamilyForId,
  migrateThemeId,
  parseThemeDefinition,
  validateThemeDefinition,
  resolveThemePalette,
  themeById,
  withUniqueThemeId,
} from "./themes"

const validTheme = {
  format: "amby-theme",
  version: 2,
  id: "forest-night",
  name: "Forest Night",
  author: "Example author",
  mode: "dark",
  tokens: {
    "--color-surface": "hsl(150 20% 8%)",
    "--color-editor-bg": "#102018",
  },
}

describe("portable themes", () => {
  it("accepts only the portable schema and known visual tokens", () => {
    const theme = parseThemeDefinition({
      ...validTheme,
      tokens: { ...validTheme.tokens, "--made-up": "red" },
    })

    expect(theme).toEqual({ ...validTheme, tokens: validTheme.tokens })
  })

  it("rejects version 1 and reports discarded overrides", () => {
    expect(parseThemeDefinition({ ...validTheme, version: 1 })).toBeNull()
    const result = validateThemeDefinition({
      ...validTheme,
      tokens: { ...validTheme.tokens, "--made-up": "red", "--spacing": "1rem" },
    })
    expect(result).toMatchObject({
      theme: validTheme,
      skippedTokens: ["--made-up", "--spacing"],
    })
  })

  it("validates each themable kind and preserves a missing plugin's valid overrides", () => {
    const tokens = {
      "--color-surface": "oklch(42% 0.1 270 / 80%)",
      "--radius-md": "0.5rem",
      "--shadow-editor-surface": "inset 0 1px 5px rgba(0, 0, 0, 0.2), 0 1px #abc",
      "--font-sans": '"Iowan Old Style", serif',
    }
    const plugins = {
      "amby.creative": {
        "--color-plugin-amby-creative-card-bg": " rebeccapurple ",
        "--color-plugin-other-card-bg": "#abc",
        "--radius-plugin-amby-creative-card": "6px",
      },
      "missing.plugin": {},
      "../invalid": { "--color-plugin-invalid-bg": "blue" },
    }
    const result = validateThemeDefinition({ ...validTheme, tokens, plugins })
    expect(result.theme?.tokens).toEqual(tokens)
    expect(result.theme?.plugins).toEqual({
      "amby.creative": {
        "--color-plugin-amby-creative-card-bg": " rebeccapurple ",
        "--radius-plugin-amby-creative-card": "6px",
      },
      "missing.plugin": {},
    })
    expect(result.skippedTokens).toHaveLength(2)
  })

  it.each([
    ["--color-surface", "url(https://example.com/pixel)"],
    ["--color-surface", "#12345"],
    ["--color-surface", "hsl(150 garbage 8%)"],
    ["--color-surface", "150 20% 8%"],
    ["--color-surface", "rgb(0, 10% 20)"],
    ["--radius-md", "-4px"],
    ["--radius-md", "999"],
    ["--shadow-editor-surface", "0 1px garbage"],
    ["--shadow-editor-surface", "0 0 -3px black"],
    ["--font-sans", 'url("https://example.com/font")'],
    ["--font-sans", "var(--unknown)"],
  ])("rejects %s with %s", (key, value) => {
    expect(parseThemeDefinition({ ...validTheme, tokens: { [key]: value } })).toBeNull()
  })

  it("does not let an import replace a bundled or installed theme", () => {
    const reserved = parseThemeDefinition({ ...validTheme, id: BUILTIN_THEMES[0].id })!
    const first = withUniqueThemeId(reserved, [])
    const second = withUniqueThemeId(reserved, [first])

    expect(first.id).toBe("dark-2")
    expect(second.id).toBe("dark-3")
  })

  it("migrates the retired built-in theme ids", () => {
    expect(migrateThemeId("midnight")).toBe("catppuccin")
    expect(migrateThemeId("paper")).toBe("gruvbox")
    expect(migrateThemeId("custom-theme")).toBe("custom-theme")
  })

  it.each(["catppuccin-system", "gruvbox-system"])("preserves imported theme ID %s", (id) => {
    const theme = parseThemeDefinition({ ...validTheme, id })!
    expect(withUniqueThemeId(theme, [])).toBe(theme)
    expect(themeById(id, [theme])).toBe(theme)
  })

  it.each(["catppuccin:system", "gruvbox:system"])("reserves theme ID %s for Amby", (id) => {
    expect(parseThemeDefinition({ ...validTheme, id })).toBeNull()
  })

  it.each([
    ["amby", "light", "dark", "system"],
    ["catppuccin", "catppuccin-light", "catppuccin", "catppuccin:system"],
    ["gruvbox", "gruvbox-light", "gruvbox", "gruvbox:system"],
  ])("provides all three modes for %s", (id, light, dark, system) => {
    const family = BUILTIN_THEME_FAMILIES.find((item) => item.id === id)
    expect(family).toEqual({ id, variants: { light, dark, system } })
    for (const variant of [light, dark, system]) {
      expect(builtinThemeFamilyForId(variant)).toBe(family)
    }

    const systemTheme = themeById(system, [])
    expect(systemTheme).toMatchObject({ id: system, mode: "system" })
    expect(resolveThemePalette(systemTheme, "light")).toBe(themeById(light, []))
    expect(resolveThemePalette(systemTheme, "dark")).toBe(themeById(dark, []))
    expect(resolveThemePalette(themeById(light, []), "dark")).toBe(themeById(light, []))
  })
})

const bundledPalettes = import.meta.glob<{ default: typeof validTheme }>(
  "../themes/builtin/*.json",
  { eager: true },
)
it.each(Object.values(bundledPalettes).map(({ default: raw }) => [raw.id, raw] as const))(
  "bundles the complete %s format-2 palette",
  (id, raw) => {
    expect(validateThemeDefinition(raw)).toEqual({ theme: raw, skippedTokens: [] })
    expect(BUILTIN_THEMES.find((theme) => theme.id === id)).toEqual({ ...raw, builtin: true })
  },
)
