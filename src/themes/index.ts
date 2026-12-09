/**
 * Portable Amby theme format. Themes are data, not executable CSS: only a
 * small, reviewed set of visual tokens can be changed. This makes downloaded
 * theme files safe to inspect, share, import and delete.
 */
const THEME_FORMAT = "amby-theme" as const
const THEME_VERSION = 1 as const

type ThemeMode = "light" | "dark"

export const THEME_TOKENS = [
  "--background",
  "--foreground",
  "--secondary",
  "--secondary-foreground",
  "--muted",
  "--muted-foreground",
  "--accent",
  "--accent-foreground",
  "--destructive",
  "--destructive-foreground",
  "--notice-danger-bg",
  "--notice-danger-fg",
  "--notice-danger-border",
  "--notice-decision-bg",
  "--notice-decision-fg",
  "--notice-decision-border",
  "--notice-warning-bg",
  "--notice-warning-fg",
  "--notice-warning-border",
  "--notice-info-bg",
  "--notice-info-fg",
  "--notice-info-border",
  "--notice-success-bg",
  "--notice-success-fg",
  "--notice-success-border",
  "--border",
  "--input",
  "--popover",
  "--popover-foreground",
  "--card",
  "--card-foreground",
  "--workspace-bg",
  "--note-surface",
  "--note-surface-shadow",
  "--editor-fg",
  "--editor-heading",
  "--editor-heading-h2",
  "--editor-heading-h3",
  "--editor-heading-h4",
  "--editor-heading-muted",
  "--editor-strong",
  "--editor-em",
  "--editor-del",
  "--code-bg",
  "--code-fg",
  "--code-border",
  "--pre-bg",
  "--pre-border",
  "--pre-fg",
  "--blockquote-border-color",
  "--blockquote-bg",
  "--blockquote-fg",
  "--rule-color",
  "--table-header-bg",
  "--table-header-fg",
  "--table-border",
  "--table-cell-border",
  "--table-row-even",
  "--link-color",
  "--link-hover-color",
  "--tag-bg",
  "--tag-fg",
  "--wikilink-bg",
  "--wikilink-fg",
  "--menu-bg",
  "--menu-border",
  "--menu-item-fg",
  "--menu-item-hover-bg",
  "--menu-item-hover-fg",
  "--panel-bg",
  "--panel-border",
  "--panel-input-bg",
  "--panel-input-border",
  "--panel-row-fg",
  "--panel-row-hover-bg",
  "--panel-row-active-bg",
  "--scrollbar-thumb",
  "--scrollbar-thumb-hover",
] as const

type ThemeToken = (typeof THEME_TOKENS)[number]

export interface ThemeDefinition {
  format: typeof THEME_FORMAT
  version: typeof THEME_VERSION
  id: string
  name: string
  author?: string
  description?: string
  mode: ThemeMode
  tokens: Partial<Record<ThemeToken, string>>
}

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

export const BUILTIN_THEMES: BuiltinTheme[] = [
  { id: "dark", name: "Dark", mode: "dark", builtin: true, tokens: {} },
  { id: "light", name: "Light", mode: "light", builtin: true, tokens: {} },
  { id: "system", name: "System", mode: "system", builtin: true, tokens: {} },
  { id: "catppuccin:system", name: "Catppuccin", mode: "system", builtin: true, tokens: {} },
  { id: "gruvbox:system", name: "Material Gruvbox", mode: "system", builtin: true, tokens: {} },
  {
    id: "catppuccin",
    name: "Catppuccin",
    mode: "dark",
    builtin: true,
    tokens: {
      // Keep the workspace slightly lighter than the surfaces placed on it.
      // This mirrors the light theme hierarchy while preserving Catppuccin's
      // deep blue-violet contrast.
      "--color-surface": "hsl(240 17% 18%)",
      "--color-fg": "hsl(227 68% 88%)",
      "--color-surface-sunken": "hsl(237 16% 17%)",
      "--color-fg-muted": "hsl(232 12% 56%)",
      "--color-surface-hover": "hsl(237 16% 24%)",
      "--color-danger": "hsl(343 81% 75%)",
      "--color-fg-on-danger": "hsl(240 17% 18%)",
      "--color-line": "hsl(237 16% 24%)",
      "--color-line-strong": "hsl(237 16% 24%)",
      "--color-surface-overlay": "hsl(240 17% 11%)",
      "--color-surface-raised": "hsl(240 17% 14%)",
      "--color-editor-bg": "#181825",
      "--shadow-editor-surface":
        "0 1px 0 rgba(255, 255, 255, 0.03) inset, 0 8px 24px rgba(17, 17, 27, 0.45)",
      "--color-editor-fg": "#cdd6f4",
      "--color-editor-heading": "#f5e0e0",
      "--color-editor-heading-h2": "#cba6f7",
      "--color-editor-heading-h3": "#b4befe",
      "--color-editor-heading-h4": "#89b4fa",
      "--color-editor-heading-muted": "#a6adc8",
      "--color-editor-strong": "#f5e0e0",
      "--color-editor-em": "#bac2de",
      "--color-editor-del": "#f38ba8",
      "--color-code-bg": "#181825",
      "--color-code-fg": "#f5c2e7",
      "--color-code-line": "#313244",
      "--color-pre-bg": "#181825",
      "--color-pre-line": "#45475a",
      "--color-pre-fg": "#cdd6f4",
      "--color-editor-blockquote-line": "#89b4fa",
      "--color-editor-blockquote-bg": "rgba(137, 180, 250, 0.1)",
      "--color-editor-blockquote-fg": "#bac2de",
      "--color-editor-rule": "#45475a",
      "--color-table-header-bg": "#313244",
      "--color-table-header-fg": "#cdd6f4",
      "--color-table-line": "#45475a",
      "--color-table-cell-line": "#313244",
      "--color-table-row-even": "#292c3c",
      "--color-editor-link": "#89b4fa",
      "--color-editor-link-hover": "#b4befe",
      "--color-tag-bg": "rgba(203, 166, 247, 0.16)",
      "--color-tag-fg": "#cba6f7",
      "--color-wikilink-bg": "rgba(148, 226, 213, 0.12)",
      "--color-wikilink-fg": "#94e2d5",
      "--color-menu-bg": "#181825",
      "--color-menu-line": "#313244",
      "--color-menu-fg": "#cdd6f4",
      "--color-menu-hover-bg": "#313244",
      "--color-menu-hover-fg": "#f5e0e0",
      "--color-panel-bg": "#181825",
      "--color-panel-line": "#313244",
      "--color-panel-input-bg": "#1e1e2e",
      "--color-panel-input-line": "#45475a",
      "--color-panel-fg": "#cdd6f4",
      "--color-panel-hover-bg": "#24243a",
      "--color-surface-selected": "rgba(203, 166, 247, 0.16)",
      "--color-scrollbar-thumb": "#45475a",
      "--color-scrollbar-thumb-hover": "#585b70",
    },
  },
  {
    id: "gruvbox",
    name: "Material Gruvbox",
    mode: "dark",
    builtin: true,
    tokens: {
      // Gruvbox's soft dark base gives the chrome a little lift while the
      // editor, sidebars and dialogs stay on the darker dark0 surfaces.
      "--color-surface": "hsl(27 7% 19%)",
      "--color-fg": "hsl(42 43% 81%)",
      "--color-surface-sunken": "hsl(27 8% 22%)",
      "--color-fg-muted": "hsl(34 17% 59%)",
      "--color-surface-hover": "hsl(27 9% 28%)",
      "--color-danger": "hsl(6 94% 59%)",
      "--color-fg-on-danger": "hsl(27 7% 19%)",
      "--color-line": "hsl(27 8% 25%)",
      "--color-line-strong": "hsl(27 8% 25%)",
      "--color-surface-overlay": "hsl(27 8% 11%)",
      "--color-surface-raised": "hsl(27 8% 14%)",
      "--color-editor-bg": "var(--color-surface-overlay)",
      "--shadow-editor-surface":
        "0 1px 0 rgba(235, 219, 178, 0.04) inset, 0 8px 24px rgba(29, 32, 33, 0.5)",
      "--color-editor-fg": "#ebdbb2",
      "--color-editor-heading": "#fbf1c7",
      "--color-editor-heading-h2": "#fabd2f",
      "--color-editor-heading-h3": "#b8bb26",
      "--color-editor-heading-h4": "#83a598",
      "--color-editor-heading-muted": "#a89984",
      "--color-editor-strong": "#fbf1c7",
      "--color-editor-em": "#d5c4a1",
      "--color-editor-del": "#fb4934",
      "--color-code-bg": "var(--color-surface-overlay)",
      "--color-code-fg": "#fe8019",
      "--color-code-line": "#504945",
      "--color-pre-bg": "var(--color-surface-overlay)",
      "--color-pre-line": "#3c3836",
      "--color-pre-fg": "#ebdbb2",
      "--color-editor-blockquote-line": "#83a598",
      "--color-editor-blockquote-bg": "rgba(131, 165, 152, 0.12)",
      "--color-editor-blockquote-fg": "#d5c4a1",
      "--color-editor-rule": "#665c54",
      "--color-table-header-bg": "#3c3836",
      "--color-table-header-fg": "#fbf1c7",
      "--color-table-line": "#504945",
      "--color-table-cell-line": "#3c3836",
      "--color-table-row-even": "#32302f",
      "--color-editor-link": "#83a598",
      "--color-editor-link-hover": "#8ec07c",
      "--color-tag-bg": "rgba(250, 189, 47, 0.16)",
      "--color-tag-fg": "#fabd2f",
      "--color-wikilink-bg": "rgba(142, 192, 124, 0.13)",
      "--color-wikilink-fg": "#8ec07c",
      "--color-menu-bg": "var(--color-surface-overlay)",
      "--color-menu-line": "#504945",
      "--color-menu-fg": "#ebdbb2",
      "--color-menu-hover-bg": "#3c3836",
      "--color-menu-hover-fg": "#fbf1c7",
      "--color-panel-bg": "var(--color-surface-overlay)",
      "--color-panel-line": "#3c3836",
      "--color-panel-input-bg": "#282828",
      "--color-panel-input-line": "#504945",
      "--color-panel-fg": "#ebdbb2",
      "--color-panel-hover-bg": "#32302f",
      "--color-surface-selected": "rgba(250, 189, 47, 0.16)",
      "--color-scrollbar-thumb": "#665c54",
      "--color-scrollbar-thumb-hover": "#7c6f64",
    },
  },
  {
    id: "catppuccin-light",
    name: "Catppuccin",
    mode: "light",
    builtin: true,
    tokens: {
      "--color-surface": "hsl(250 35% 95%)",
      "--color-fg": "hsl(234 16% 30%)",
      "--color-surface-sunken": "hsl(250 24% 91%)",
      "--color-fg-muted": "hsl(233 13% 48%)",
      "--color-surface-hover": "hsl(250 28% 87%)",
      "--color-danger": "hsl(347 87% 47%)",
      "--color-fg-on-danger": "hsl(0 0% 100%)",
      "--color-line": "hsl(250 18% 81%)",
      "--color-line-strong": "hsl(250 18% 81%)",
      "--color-surface-overlay": "hsl(250 40% 99%)",
      "--color-surface-raised": "hsl(250 40% 99%)",
      "--color-editor-bg": "#fffaff",
      "--shadow-editor-surface":
        "0 1px 2px rgba(76, 79, 105, 0.08), 0 8px 24px rgba(76, 79, 105, 0.06)",
      "--color-editor-fg": "#4c4f69",
      "--color-editor-heading": "#1e1e2e",
      "--color-editor-heading-h2": "#8839ef",
      "--color-editor-heading-h3": "#1e66f5",
      "--color-editor-heading-h4": "#179299",
      "--color-editor-heading-muted": "#6c6f85",
      "--color-editor-strong": "#1e1e2e",
      "--color-editor-em": "#6c6f85",
      "--color-editor-del": "#d20f39",
      "--color-code-bg": "#eeeafa",
      "--color-code-fg": "#8839ef",
      "--color-code-line": "#d6d0e8",
      "--color-pre-bg": "#faf8ff",
      "--color-pre-line": "#e1dced",
      "--color-pre-fg": "#4c4f69",
      "--color-editor-blockquote-line": "#1e66f5",
      "--color-editor-blockquote-bg": "rgba(30, 102, 245, 0.07)",
      "--color-editor-blockquote-fg": "#5c5f77",
      "--color-editor-rule": "#e1dced",
      "--color-table-header-bg": "#eeeafa",
      "--color-table-header-fg": "#4c4f69",
      "--color-table-line": "#d6d0e8",
      "--color-table-cell-line": "#e1dced",
      "--color-table-row-even": "#faf8ff",
      "--color-editor-link": "#1e66f5",
      "--color-editor-link-hover": "#7287fd",
      "--color-tag-bg": "rgba(136, 57, 239, 0.1)",
      "--color-tag-fg": "#8839ef",
      "--color-wikilink-bg": "rgba(23, 146, 153, 0.1)",
      "--color-wikilink-fg": "#179299",
      "--color-menu-bg": "#fffaff",
      "--color-menu-line": "#d6d0e8",
      "--color-menu-fg": "#4c4f69",
      "--color-menu-hover-bg": "#eeebf8",
      "--color-menu-hover-fg": "#1e1e2e",
      "--color-panel-bg": "#fffaff",
      "--color-panel-line": "#d6d0e8",
      "--color-panel-input-bg": "#f5f1fb",
      "--color-panel-input-line": "#d6d0e8",
      "--color-panel-fg": "#4c4f69",
      "--color-panel-hover-bg": "#eeebf8",
      "--color-surface-selected": "rgba(136, 57, 239, 0.1)",
      "--color-scrollbar-thumb": "#c8c2d8",
      "--color-scrollbar-thumb-hover": "#aca5c0",
    },
  },
  {
    id: "gruvbox-light",
    name: "Material Gruvbox",
    mode: "light",
    builtin: true,
    tokens: {
      "--color-surface": "hsl(40 33% 94%)",
      "--color-fg": "hsl(28 14% 24%)",
      "--color-surface-sunken": "hsl(39 26% 89%)",
      "--color-fg-muted": "hsl(30 9% 43%)",
      "--color-surface-hover": "hsl(38 30% 85%)",
      "--color-danger": "hsl(6 63% 45%)",
      "--color-fg-on-danger": "hsl(0 0% 100%)",
      "--color-line": "hsl(37 24% 76%)",
      "--color-line-strong": "hsl(37 24% 76%)",
      "--color-surface-overlay": "hsl(42 42% 98%)",
      "--color-surface-raised": "hsl(42 42% 98%)",
      "--color-editor-bg": "#fffdf7",
      "--shadow-editor-surface":
        "0 1px 2px rgba(60, 56, 54, 0.08), 0 8px 24px rgba(60, 56, 54, 0.06)",
      "--color-editor-fg": "#3c3836",
      "--color-editor-heading": "#282828",
      "--color-editor-heading-h2": "#b57614",
      "--color-editor-heading-h3": "#79740e",
      "--color-editor-heading-h4": "#427b58",
      "--color-editor-heading-muted": "#7c6f64",
      "--color-editor-strong": "#282828",
      "--color-editor-em": "#7c6f64",
      "--color-editor-del": "#9d0006",
      "--color-code-bg": "#f2e5bc",
      "--color-code-fg": "#af3a03",
      "--color-code-line": "#d5c4a1",
      "--color-pre-bg": "#f9f5d7",
      "--color-pre-line": "#ebdbb2",
      "--color-pre-fg": "#3c3836",
      "--color-editor-blockquote-line": "#076678",
      "--color-editor-blockquote-bg": "rgba(7, 102, 120, 0.07)",
      "--color-editor-blockquote-fg": "#665c54",
      "--color-editor-rule": "#d5c4a1",
      "--color-table-header-bg": "#ebdbb2",
      "--color-table-header-fg": "#3c3836",
      "--color-table-line": "#d5c4a1",
      "--color-table-cell-line": "#ebdbb2",
      "--color-table-row-even": "#f9f5d7",
      "--color-editor-link": "#076678",
      "--color-editor-link-hover": "#427b58",
      "--color-tag-bg": "rgba(181, 118, 20, 0.12)",
      "--color-tag-fg": "#9d6500",
      "--color-wikilink-bg": "rgba(66, 123, 88, 0.1)",
      "--color-wikilink-fg": "#427b58",
      "--color-menu-bg": "#fffdf7",
      "--color-menu-line": "#d5c4a1",
      "--color-menu-fg": "#3c3836",
      "--color-menu-hover-bg": "#f2e5bc",
      "--color-menu-hover-fg": "#282828",
      "--color-panel-bg": "#fffdf7",
      "--color-panel-line": "#d5c4a1",
      "--color-panel-input-bg": "#f9f5d7",
      "--color-panel-input-line": "#d5c4a1",
      "--color-panel-fg": "#3c3836",
      "--color-panel-hover-bg": "#f2e5bc",
      "--color-surface-selected": "rgba(181, 118, 20, 0.12)",
      "--color-scrollbar-thumb": "#d5c4a1",
      "--color-scrollbar-thumb-hover": "#bdae93",
    },
  },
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

const portableIdPattern = /^[a-z0-9][a-z0-9-]{0,63}$/u
const forbiddenCss = /(?:url\s*\(|@import|expression\s*\(|javascript:|[;{}])/iu

export function isThemeId(value: unknown): value is string {
  // Family system IDs use a colon so existing portable theme IDs cannot collide.
  return (
    typeof value === "string" &&
    (portableIdPattern.test(value) || BUILTIN_THEMES.some((theme) => theme.id === value))
  )
}

function text(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.trim() && value.length <= max ? value.trim() : undefined
}

/** Parse untrusted JSON from a theme file. Unknown tokens are dropped. */
export function parseThemeDefinition(raw: unknown): ThemeDefinition | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const input = raw as Record<string, unknown>
  const id = typeof input.id === "string" ? input.id.trim().toLowerCase() : ""
  const name = text(input.name, 80)
  if (
    input.format !== THEME_FORMAT ||
    input.version !== THEME_VERSION ||
    !portableIdPattern.test(id) ||
    !name ||
    (input.mode !== "light" && input.mode !== "dark") ||
    !input.tokens ||
    typeof input.tokens !== "object" ||
    Array.isArray(input.tokens)
  ) {
    return null
  }
  const tokens: Partial<Record<ThemeToken, string>> = {}
  for (const token of THEME_TOKENS) {
    const value = (input.tokens as Record<string, unknown>)[token]
    const normalized = typeof value === "string" ? value.trim() : ""
    if (normalized && normalized.length <= 240 && !forbiddenCss.test(normalized)) {
      tokens[token] = normalized
    }
  }
  if (Object.keys(tokens).length === 0) return null
  return {
    format: THEME_FORMAT,
    version: THEME_VERSION,
    id,
    name,
    author: text(input.author, 80),
    description: text(input.description, 280),
    mode: input.mode,
    tokens,
  }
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
