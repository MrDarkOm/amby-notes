/**
 * Pure model of the theme editor: which registry tokens are editable, how they are grouped,
 * how a typed value is validated and how the edited draft becomes a saved format-2 theme.
 * The editor UI only renders this model; nothing here touches the DOM or storage.
 */
import type { PluginTokenDeclaration } from "../lib/modules/types.ts"
import type { ThemeDefinitionV2 } from "./theme-definition.ts"
import { validateThemeValue } from "./theme-values.ts"
import { THEMABLE_TOKENS, type TokenSpec } from "./tokens.ts"

export type EditorCategoryId = "color" | "type" | "shape" | "elevation" | "plugins"
export type EditorGroupId =
  | "surfaces"
  | "text"
  | "lines"
  | "accent"
  | "status"
  | "component"
  | "fonts"
  | "radii"
  | "shadows"
  | "plugin"

export type EditorTokenKind = "color" | "length" | "shadow" | "font-family"

export interface EditorToken {
  name: string
  kind: EditorTokenKind
  description: string
  groupId: EditorGroupId
  /** Set for tokens declared by a plugin; the theme stores them in `plugins[pluginId]`. */
  pluginId?: string
}

export interface EditorGroup {
  id: EditorGroupId
  /** The plugin id, for the one group per plugin in the Plugins category. */
  pluginId?: string
  tokens: EditorToken[]
}

export interface EditorCategory {
  id: EditorCategoryId
  groups: EditorGroup[]
}

const COLOR_GROUPS: EditorGroupId[] = ["surfaces", "text", "lines", "accent", "status", "component"]

function colorGroup(spec: TokenSpec): EditorGroupId {
  if (spec.tier === "component") return "component"
  const name = spec.name
  if (
    /^--color-(?:danger|decision|warning|info|success)/u.test(name) ||
    name === "--color-fg-on-danger"
  )
    return "status"
  if (/^--color-(?:accent|focus|selection|backdrop)/u.test(name) || name === "--color-fg-on-accent")
    return "accent"
  if (name.startsWith("--color-fg")) return "text"
  if (name.startsWith("--color-line")) return "lines"
  return "surfaces"
}

function editorKind(spec: TokenSpec): EditorTokenKind | null {
  return spec.kind === "color" ||
    spec.kind === "length" ||
    spec.kind === "shadow" ||
    spec.kind === "font-family"
    ? spec.kind
    : null
}

/** Build the editor's categories from the registry (themable tokens only) and the active plugins. */
export function buildEditorCategories(
  pluginTokens: ReadonlyMap<string, Readonly<Record<string, PluginTokenDeclaration>>>,
): EditorCategory[] {
  const colors = new Map<EditorGroupId, EditorToken[]>(COLOR_GROUPS.map((id) => [id, []]))
  const fonts: EditorToken[] = []
  const radii: EditorToken[] = []
  const shadows: EditorToken[] = []
  for (const spec of THEMABLE_TOKENS) {
    const kind = editorKind(spec)
    if (!kind) continue
    const base = { name: spec.name, kind, description: spec.description }
    if (kind === "color") {
      const groupId = colorGroup(spec)
      colors.get(groupId)!.push({ ...base, groupId })
    } else if (kind === "font-family") fonts.push({ ...base, groupId: "fonts" })
    else if (kind === "length") radii.push({ ...base, groupId: "radii" })
    else shadows.push({ ...base, groupId: "shadows" })
  }
  const plugins: EditorGroup[] = [...pluginTokens]
    .filter(([, tokens]) => Object.keys(tokens).length > 0)
    .map(([pluginId, tokens]) => ({
      id: "plugin" as const,
      pluginId,
      tokens: Object.entries(tokens).map(([name, declaration]) => ({
        name,
        kind: declaration.kind,
        description: declaration.description ?? "",
        groupId: "plugin" as const,
        pluginId,
      })),
    }))
  return [
    { id: "color", groups: COLOR_GROUPS.map((id) => ({ id, tokens: colors.get(id)! })) },
    { id: "type", groups: [{ id: "fonts", tokens: fonts }] },
    { id: "shape", groups: [{ id: "radii", tokens: radii }] },
    { id: "elevation", groups: [{ id: "shadows", tokens: shadows }] },
    { id: "plugins", groups: plugins },
  ]
}

/** "--color-surface-raised" becomes "Color surface raised". */
export function tokenLabel(name: string): string {
  const words = name.replace(/^--/u, "").replace(/-/gu, " ")
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export type EditorValue = { ok: true; value: string } | { ok: false }

/** The same validators as theme import, so what the editor accepts can always be exported. */
export function validateEditorValue(token: EditorToken, raw: string): EditorValue {
  const value =
    token.pluginId === undefined
      ? validateThemeValue(token.kind, token.name, raw)
      : (validateThemeValue(token.kind, token.name, raw, true) ??
        validateThemeValue(token.kind, token.name, raw))
  return value === undefined ? { ok: false } : { ok: true, value }
}

export type ThemeNameProblem = "required" | "taken"

/** A name is required and unique among user themes; the theme being edited may keep its own. */
export function validateThemeName(
  name: string,
  themes: readonly Pick<ThemeDefinitionV2, "id" | "name">[],
  ownId: string | undefined,
): ThemeNameProblem | null {
  const trimmed = name.trim()
  if (!trimmed) return "required"
  const key = trimmed.toLocaleLowerCase()
  return themes.some((theme) => theme.id !== ownId && theme.name.trim().toLocaleLowerCase() === key)
    ? "taken"
    : null
}

/** A portable id from a display name; the caller makes it unique. */
export function themeIdFromName(name: string): string {
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 48)
  return slug || "theme"
}

export interface SavedThemeInput {
  /** The stored theme being edited; its unknown fields, author and plugin sections are kept. */
  original?: ThemeDefinitionV2
  id: string
  name: string
  mode: "light" | "dark"
  tokens: Record<string, string>
  /** Overrides of installed plugins, by plugin id. Other plugin sections stay as stored. */
  plugins: Record<string, Record<string, string>>
}

export function buildSavedTheme(input: SavedThemeInput): ThemeDefinitionV2 {
  const { original, plugins: edited } = input
  const merged: Record<string, Record<string, string>> = { ...original?.plugins }
  for (const [pluginId, overrides] of Object.entries(edited)) {
    if (Object.keys(overrides).length > 0 || merged[pluginId]) merged[pluginId] = overrides
  }
  const theme: ThemeDefinitionV2 = {
    ...original,
    format: "amby-theme",
    version: 2,
    id: input.id,
    name: input.name.trim(),
    mode: input.mode,
    tokens: input.tokens,
  }
  if (original?.plugins !== undefined || Object.keys(merged).length > 0) theme.plugins = merged
  else delete theme.plugins
  return theme
}
