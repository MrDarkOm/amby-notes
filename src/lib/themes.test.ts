import { describe, expect, it } from "vitest"
import {
  BUILTIN_THEME_FAMILIES,
  BUILTIN_THEMES,
  builtinThemeFamilyForId,
  migrateThemeId,
  parseThemeDefinition,
  resolveThemePalette,
  themeById,
  withUniqueThemeId,
} from "./themes"

const validTheme = {
  format: "amby-theme",
  version: 1,
  id: "forest-night",
  name: "Forest Night",
  author: "Example author",
  mode: "dark",
  tokens: {
    "--background": "150 20% 8%",
    "--note-surface": "#102018",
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

  it("rejects CSS values that could load or inject external content", () => {
    expect(
      parseThemeDefinition({
        ...validTheme,
        tokens: { "--background": "url(https://example.com/pixel)" },
      }),
    ).toBeNull()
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
