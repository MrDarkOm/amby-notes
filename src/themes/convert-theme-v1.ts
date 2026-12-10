import { validateThemeDefinition, type ThemeValidation } from "./theme-definition"
import { TOKEN_BY_NAME } from "./tokens"
import { validateThemeValue } from "./theme-values"
import { V1_TOKEN_MAP, type V1TokenMapEntry, type V1TokenName } from "./v1-token-map"

function mapping(token: string): V1TokenMapEntry | undefined {
  return Object.prototype.hasOwnProperty.call(V1_TOKEN_MAP, token)
    ? V1_TOKEN_MAP[token as V1TokenName]
    : undefined
}

function translateValue(raw: string, entry: V1TokenMapEntry): string {
  const value = raw.trim()
  const ref =
    /^hsl\(\s*var\(\s*(--[a-z0-9-]+)\s*\)\s*\)$/iu.exec(value)?.[1] ??
    /^var\(\s*(--[a-z0-9-]+)\s*\)$/iu.exec(value)?.[1]
  if (ref) {
    const target = mapping(ref)?.newName
    if (target) return `var(${target})`
  }
  if (entry.format === "hsl-triplet" && /^[\d.+%\s,/-]+$/u.test(value)) return `hsl(${value})`
  return value
}

interface ThemeV1Conversion extends ThemeValidation {
  byDesign: string[]
}

interface Override {
  token: string
  value: string
  canonical: boolean
}

/** Convert the released format and distinguish map decisions from unusable overrides. */
export function convertThemeV1(raw: unknown): ThemeV1Conversion {
  const invalid = { theme: null, skippedTokens: [], byDesign: [] }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return invalid
  const input = raw as Record<string, unknown>
  if (input.format !== "amby-theme" || input.version !== 1) return invalid
  if (!input.tokens || typeof input.tokens !== "object" || Array.isArray(input.tokens))
    return invalid

  const overrides = new Map<string, Override[]>()
  const skipped = new Set<string>()
  const planned = new Set<string>()
  const entries = Object.entries(input.tokens)
  for (const [token, rawValue] of entries) {
    const entry = mapping(token)
    if (entry?.action === "drop") {
      planned.add(token)
      continue
    }
    const target = entry?.newName
    const spec = target ? TOKEN_BY_NAME.get(target) : undefined
    if (
      !target ||
      !entry ||
      !spec?.themable ||
      typeof rawValue !== "string" ||
      rawValue.length > 240
    ) {
      skipped.add(token)
      continue
    }
    const value = validateThemeValue(spec.kind, target, translateValue(rawValue, entry))
    if (value === undefined) {
      skipped.add(token)
      continue
    }
    const candidate = { token, value, canonical: entry.action !== "merge" }
    const candidates = overrides.get(target)
    if (candidates) candidates.push(candidate)
    else overrides.set(target, [candidate])
  }

  const values = new Map<string, string>()
  for (const [target, candidates] of overrides) {
    // When the canonical override is missing, use map order among the aliases.
    const [winner, ...others] = candidates.sort(
      (left, right) =>
        Number(right.canonical) - Number(left.canonical) ||
        tokenOrder.get(left.token)! - tokenOrder.get(right.token)!,
    )
    values.set(target, winner.value)
    for (const other of others) {
      if (other.value === winner.value) continue
      if (winner.canonical && !other.canonical) planned.add(other.token)
      else skipped.add(other.token)
    }
  }

  const names = entries.map(([token]) => token)
  const skippedTokens = names.filter((token) => skipped.has(token))
  const byDesign = names.filter((token) => planned.has(token))
  if (values.size === 0 && skippedTokens.length > 0) return { theme: null, skippedTokens, byDesign }
  const { theme } = validateThemeDefinition({
    ...input,
    version: 2,
    plugins: undefined,
    tokens: Object.fromEntries(values),
  })
  return { theme, skippedTokens, byDesign }
}

const tokenOrder = new Map(Object.keys(V1_TOKEN_MAP).map((token, index) => [token, index]))

/** Both generations of theme files enter the same format-2 validator. */
export function parseThemeImport(raw: unknown): ThemeValidation {
  return raw && typeof raw === "object" && "version" in raw && raw.version === 1
    ? convertThemeV1(raw)
    : validateThemeDefinition(raw)
}
