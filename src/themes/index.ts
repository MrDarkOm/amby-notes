/**
 * Portable Amby theme format. Themes are data, not executable CSS: only a
 * small, reviewed set of visual tokens can be changed. This makes downloaded
 * theme files safe to inspect, share, import and delete.
 */
import {
  PORTABLE_THEME_ID,
  parseThemeDefinition,
  type ThemeDefinitionV2 as ThemeDefinition,
} from "./theme-definition"

import dark from "./builtin/dark.json"
import light from "./builtin/light.json"
import catppuccin from "./builtin/catppuccin.json"
import gruvbox from "./builtin/gruvbox.json"
import catppuccinLight from "./builtin/catppuccin-light.json"
import gruvboxLight from "./builtin/gruvbox-light.json"

export { parseThemeDefinition, validateThemeDefinition } from "./theme-definition"
export type { ThemeDefinitionV2, ThemeDefinitionV2 as ThemeDefinition } from "./theme-definition"

type ThemeMode = "light" | "dark"

export interface BuiltinTheme {
  id:
    | "dark"
    | "light"
    | "system"
    | "catppuccin"
    | "catppuccin-light"
    | "catppuccin:system"
    | "gruvbox"
    | "gruvbox-light"
    | "gruvbox:system"
  name: string
  mode: ThemeMode | "system"
  builtin: true
  tokens: Partial<Record<string, string>>
}

function builtinTheme(id: BuiltinTheme["id"], bundled: unknown): BuiltinTheme {
  const definition = parseThemeDefinition(bundled)
  if (!definition || definition.id !== id) throw new Error(`Invalid bundled theme: ${id}`)
  return { ...definition, id, builtin: true }
}

export const BUILTIN_THEMES: BuiltinTheme[] = [
  builtinTheme("dark", dark),
  builtinTheme("light", light),
  { id: "system", name: "System", mode: "system", builtin: true, tokens: {} },
  { id: "catppuccin:system", name: "Catppuccin", mode: "system", builtin: true, tokens: {} },
  { id: "gruvbox:system", name: "Material Gruvbox", mode: "system", builtin: true, tokens: {} },
  builtinTheme("catppuccin", catppuccin),
  builtinTheme("gruvbox", gruvbox),
  builtinTheme("catppuccin-light", catppuccinLight),
  builtinTheme("gruvbox-light", gruvboxLight),
]

export type ThemeModePreference = "light" | "dark" | "system"

export interface BuiltinThemeFamily {
  id: "amby" | "catppuccin" | "gruvbox"
  variants: Partial<Record<ThemeModePreference, BuiltinTheme["id"]>>
}

/** Built-in palettes grouped by family for the two-level theme picker. */
export const BUILTIN_THEME_FAMILIES: BuiltinThemeFamily[] = [
  { id: "amby", variants: { light: "light", dark: "dark", system: "system" } },
  {
    id: "catppuccin",
    variants: { light: "catppuccin-light", dark: "catppuccin", system: "catppuccin:system" },
  },
  {
    id: "gruvbox",
    variants: { light: "gruvbox-light", dark: "gruvbox", system: "gruvbox:system" },
  },
]

export function builtinThemeFamilyForId(id: string): BuiltinThemeFamily | undefined {
  return BUILTIN_THEME_FAMILIES.find((family) =>
    Object.values(family.variants).includes(id as BuiltinTheme["id"]),
  )
}

/** IDs used by the previous built-in themes, kept as one-way migrations. */
const LEGACY_THEME_IDS: Record<string, BuiltinTheme["id"]> = {
  midnight: "catppuccin",
  paper: "gruvbox",
}

export function migrateThemeId(id: string): string {
  return LEGACY_THEME_IDS[id] ?? id
}

export function isThemeId(value: unknown): value is string {
  // Family system IDs use a colon so existing portable theme IDs cannot collide.
  return (
    typeof value === "string" &&
    (PORTABLE_THEME_ID.test(value) || BUILTIN_THEMES.some((theme) => theme.id === value))
  )
}

export function themeById(
  id: string,
  installed: ThemeDefinition[],
): BuiltinTheme | ThemeDefinition {
  const resolvedId = migrateThemeId(id)
  return (
    BUILTIN_THEMES.find((theme) => theme.id === resolvedId) ??
    installed.find((theme) => theme.id === resolvedId) ??
    BUILTIN_THEMES[0]
  )
}

/** Get the palette to apply while keeping the selected theme ID and mode intact. */
export function resolveThemePalette(
  theme: BuiltinTheme | ThemeDefinition,
  systemMode: ThemeMode | undefined,
): BuiltinTheme | ThemeDefinition {
  if (theme.mode !== "system" || !systemMode) return theme
  const variant = builtinThemeFamilyForId(theme.id)?.variants[systemMode]
  return BUILTIN_THEMES.find((item) => item.id === variant) ?? theme
}

/** Never overwrite a built-in or an already imported theme during import. */
export function withUniqueThemeId(
  theme: ThemeDefinition,
  installed: ThemeDefinition[],
): ThemeDefinition {
  const unavailable = new Set([
    ...BUILTIN_THEMES.map((item) => item.id),
    ...BUILTIN_THEME_FAMILIES.map((family) => family.id),
    ...installed.map((item) => item.id),
  ])
  if (!unavailable.has(theme.id)) return theme
  for (let number = 2; number < 10_000; number += 1) {
    const suffix = `-${number}`
    const id = `${theme.id.slice(0, 64 - suffix.length)}${suffix}`
    if (!unavailable.has(id)) return { ...theme, id }
  }
  return { ...theme, id: `theme-${crypto.randomUUID().slice(0, 8)}` }
}

export * from "./palettes"
export * from "./preferences"
