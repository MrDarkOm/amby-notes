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

/** Convert the released format in memory and report the original names of lost overrides. */
export function convertThemeV1(raw: unknown): ThemeValidation {
  const invalid = { theme: null, skippedTokens: [] }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return invalid
  const input = raw as Record<string, unknown>
  if (input.format !== "amby-theme" || input.version !== 1) return invalid
  if (!input.tokens || typeof input.tokens !== "object" || Array.isArray(input.tokens))
    return invalid

  const values = new Map<string, { token: string; value: string; canonical: boolean }>()
  const skipped = new Set<string>()
  const entries = Object.entries(input.tokens)
  for (const [token, rawValue] of entries) {
    const entry = mapping(token)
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
    // A rename or keep entry is canonical. When there's no canonical entry, use map order.
    const canonical = entry.action !== "merge"
    const previous = values.get(target)
    const preferCurrent =
      !previous ||
      (canonical && !previous.canonical) ||
      (canonical === previous.canonical && tokenOrder.get(token)! < tokenOrder.get(previous.token)!)
    if (previous && previous.value !== value) skipped.add(preferCurrent ? previous.token : token)
    if (preferCurrent) values.set(target, { token, value, canonical })
  }

  const skippedTokens = entries.map(([token]) => token).filter((token) => skipped.has(token))
  if (values.size === 0 && entries.length > 0) return { theme: null, skippedTokens }
  const { theme } = validateThemeDefinition({
    ...input,
    version: 2,
    plugins: undefined,
    tokens: Object.fromEntries([...values].map(([key, { value }]) => [key, value])),
  })
  return { theme, skippedTokens }
}

const tokenOrder = new Map(Object.keys(V1_TOKEN_MAP).map((token, index) => [token, index]))

/** Both generations of theme files enter the same format-2 validator. */
export function parseThemeImport(raw: unknown): ThemeValidation {
  return raw && typeof raw === "object" && "version" in raw && raw.version === 1
    ? convertThemeV1(raw)
    : validateThemeDefinition(raw)
}
