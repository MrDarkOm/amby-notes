import { isValidPackageModuleId } from "@/lib/modules/package-manager/validator"
import { TOKEN_BY_NAME } from "./tokens"
import { validateThemeValue } from "./theme-values"

const THEME_FORMAT = "amby-theme"
export const PORTABLE_THEME_ID = /^[a-z0-9][a-z0-9-]{0,63}$/u

export interface ThemeDefinitionV2 {
  format: typeof THEME_FORMAT
  version: 2
  id: string
  name: string
  author?: string
  description?: string
  mode: "light" | "dark"
  tokens: Partial<Record<string, string>>
  plugins?: Record<string, Record<string, string>>
}

export interface ThemeValidation {
  theme: ThemeDefinitionV2 | null
  skippedTokens: string[]
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function text(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.length <= max ? value.trim() || undefined : undefined
}

const pluginTokenNamespaces = [
  ["color", "color"],
  ["radius", "length"],
  ["shadow", "shadow"],
  ["font", "font-family"],
] as const

function pluginKind(pluginId: string, token: string) {
  const slug = pluginId.toLowerCase().replace(/[^a-z0-9-]/gu, "-")
  return pluginTokenNamespaces.find(([namespace]) => {
    const prefix = `--${namespace}-plugin-${slug}-`
    return (
      token.startsWith(prefix) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(token.slice(prefix.length))
    )
  })?.[1]
}

export function validateThemeDefinition(raw: unknown): ThemeValidation {
  const skippedTokens: string[] = []
  const invalid = { theme: null, skippedTokens }
  if (!record(raw) || raw.format !== THEME_FORMAT || raw.version !== 2) return invalid
  const id = typeof raw.id === "string" ? raw.id.trim().toLowerCase() : ""
  const name = text(raw.name, 80)
  if (
    !PORTABLE_THEME_ID.test(id) ||
    !name ||
    (raw.mode !== "light" && raw.mode !== "dark") ||
    !record(raw.tokens)
  )
    return invalid

  const tokens: Record<string, string> = {}
  for (const [token, rawValue] of Object.entries(raw.tokens)) {
    const spec = TOKEN_BY_NAME.get(token)
    const value = spec?.themable ? validateThemeValue(spec.kind, token, rawValue) : undefined
    if (value === undefined) skippedTokens.push(token)
    else tokens[token] = value
  }

  const inputPlugins = record(raw.plugins) ? raw.plugins : undefined
  const pluginSections: [string, Record<string, string>][] = []
  if (raw.plugins !== undefined && !inputPlugins) skippedTokens.push("plugins")
  for (const [id, section] of Object.entries(inputPlugins ?? {})) {
    if (!isValidPackageModuleId(id) || !record(section)) {
      skippedTokens.push(`plugins.${id}`)
      continue
    }
    const overrides: Record<string, string> = {}
    for (const [token, rawValue] of Object.entries(section)) {
      const kind = pluginKind(id, token)
      const value = kind ? validateThemeValue(kind, token, rawValue) : undefined
      if (value === undefined || typeof rawValue !== "string") {
        skippedTokens.push(`plugins.${id}.${token}`)
      } else {
        overrides[token] = rawValue
      }
    }
    pluginSections.push([id, overrides])
  }

  if (
    skippedTokens.length > 0 &&
    Object.keys(tokens).length === 0 &&
    pluginSections.every(([, overrides]) => Object.keys(overrides).length === 0)
  )
    return invalid

  const author = text(raw.author, 80)
  const description = text(raw.description, 280)
  return {
    theme: {
      format: THEME_FORMAT,
      version: 2,
      id,
      name,
      ...(author && { author }),
      ...(description && { description }),
      mode: raw.mode,
      tokens,
      ...(inputPlugins && { plugins: Object.fromEntries(pluginSections) }),
    },
    skippedTokens,
  }
}

/** Parse a format-2 theme, omitting unsupported or malformed overrides. */
export function parseThemeDefinition(raw: unknown): ThemeDefinitionV2 | null {
  return validateThemeDefinition(raw).theme
}
