import type { PluginTokenDeclaration } from "../lib/modules/types.ts"
import { validateThemeValue } from "./theme-values.ts"

const namespaces = {
  color: "color",
  length: "radius",
  shadow: "shadow",
  "font-family": "font",
} as const

type PluginTokenKind = keyof typeof namespaces

function tokenPrefix(pluginId: string, kind: PluginTokenKind): string {
  const slug = pluginId.toLowerCase().replace(/[^a-z0-9-]/gu, "-")
  return `--${namespaces[kind]}-plugin-${slug}-`
}

export function pluginTokenKind(pluginId: string, token: string): PluginTokenKind | undefined {
  return (Object.keys(namespaces) as PluginTokenKind[]).find((kind) => {
    const prefix = tokenPrefix(pluginId, kind)
    return (
      token.startsWith(prefix) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(token.slice(prefix.length))
    )
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isKind(kind: unknown): kind is PluginTokenKind {
  return typeof kind === "string" && Object.prototype.hasOwnProperty.call(namespaces, kind)
}

/** The normalized declarations are safe to place in a stylesheet as CSS values. */
export function validatePluginTokens(
  id: string,
  raw: unknown,
): Record<string, PluginTokenDeclaration> | undefined {
  if (!isRecord(raw)) return undefined
  const entries = Object.entries(raw)
  if (entries.length > 64) return undefined

  const declarations = new Map<string, PluginTokenDeclaration>()
  for (const [name, spec] of entries) {
    if (
      name.length > 40 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(name) ||
      !isRecord(spec) ||
      !isKind(spec.kind) ||
      (spec.description !== undefined && typeof spec.description !== "string")
    )
      return undefined

    const token = tokenPrefix(id, spec.kind) + name
    const light = validateThemeValue(spec.kind, token, spec.light, true)
    const dark = validateThemeValue(spec.kind, token, spec.dark, true)
    if (light === undefined || dark === undefined) return undefined
    declarations.set(token, { kind: spec.kind, light, dark })
  }
  return Object.fromEntries(declarations)
}
