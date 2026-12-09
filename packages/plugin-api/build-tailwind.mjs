import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import tailwindcss from "@tailwindcss/postcss"
import postcss from "postcss"

const pluginApiDir = path.dirname(fileURLToPath(import.meta.url))
const virtualEntry = path.join(pluginApiDir, "__amby-plugin-tailwind__.css")

function normalizePosix(value) {
  return value.replaceAll("\\", "/")
}

function toSourceDirectives(content) {
  const entries = Array.isArray(content)
    ? content
    : content && Array.isArray(content.files)
      ? content.files
      : []

  const directives = []
  for (const entry of entries) {
    if (typeof entry === "string") {
      const trimmed = entry.trim()
      if (!trimmed) continue
      const negated = trimmed.startsWith("!")
      const pattern = negated ? trimmed.slice(1) : trimmed
      const resolved = normalizePosix(path.resolve(process.cwd(), pattern))
      directives.push(
        negated
          ? `@source not ${JSON.stringify(resolved)};`
          : `@source ${JSON.stringify(resolved)};`,
      )
    } else if (entry && typeof entry === "object" && typeof entry.raw === "string") {
      const normalized = entry.raw.replace(/\s+/g, " ").trim()
      if (normalized) {
        directives.push(`@source inline(${JSON.stringify(normalized)});`)
      }
    }
  }
  return directives
}

function scopeSelector(selector, scope) {
  // Ignore quoted/escaped text and functional pseudo-classes when locating a
  // pseudo-element. The scope belongs to the selector's final subject.
  const tokens =
    /\\(?:[\da-f]{1,6}\s?|.)|"[^"\\]*(?:\\.[^"\\]*)*"|'[^'\\]*(?:\\.[^'\\]*)*'|::|:(?:before|after|first-line|first-letter)(?![\w-])|[()[\]\s>+~]/giu
  let depth = 0
  let pseudoElement
  for (const match of selector.matchAll(tokens)) {
    const [token] = match
    if (token === "(" || token === "[") depth++
    else if (token === ")" || token === "]") depth--
    else if (depth === 0 && token.startsWith(":")) pseudoElement ??= match.index
    else if (depth === 0 && /^[\s>+~]$/u.test(token)) pseudoElement = undefined
  }
  const index = pseudoElement ?? selector.length
  return selector.slice(0, index) + scope + selector.slice(index)
}

function scopeUtilities(pluginId) {
  const selector = `[data-amby-plugin="${pluginId}"]`
  const scope = `:where(${selector}, ${selector} *)`
  return {
    postcssPlugin: "amby-plugin-scope-utilities",
    OnceExit(root) {
      root.walkDecls((decl) => {
        // Important declarations reverse layer precedence.
        decl.important = false
      })
      root.walkRules((rule) => {
        for (let parent = rule.parent; parent; parent = parent.parent) {
          if (parent.type === "atrule" && /(?:^|-)keyframes$/u.test(parent.name)) return
        }
        rule.selectors = rule.selectors.map((candidate) => scopeSelector(candidate, scope))
      })
    },
  }
}

function referenceTheme(themeCss) {
  if (!themeCss) return ""
  const root = postcss.parse(themeCss)
  for (const node of root.nodes) {
    if (node.type === "comment") continue
    if (node.type !== "atrule" || node.name !== "theme" || node.params) {
      throw new Error("Plugin theme CSS must contain plain @theme blocks")
    }
    node.params = "reference"
  }
  return root.toString()
}

/**
 * @param {{
 *   pluginId: string,
 *   themeCss?: string,
 *   content: Array<string | { raw: string, extension?: string }> | { files: Array<string | { raw: string, extension?: string }> }
 * }} options
 */
export async function buildTailwindUtilities({ pluginId, content, themeCss }) {
  if (!/^[a-z0-9._+-]+$/i.test(pluginId)) {
    throw new Error(`Invalid Tailwind layer plugin ID: ${pluginId}`)
  }

  const sources = toSourceDirectives(content)
  if (sources.length === 0) return ""

  // One sublayer per plugin under the host's declared `plugins` layer:
  // `amby.creative` → `plugins.amby-creative`.
  const layerId = pluginId
    .replaceAll(".", "-")
    .replaceAll("+", "\\+")
    .replace(/^\d/, (digit) => `\\3${digit} `)

  const layer = `plugins.${layerId}`
  const input = [
    '@import "tailwindcss/theme.css" theme(reference);',
    '@import "./theme.css" theme(reference);',
    `@import "tailwindcss/utilities.css" layer(${layer}) source(none);`,
    '@import "./z-layers.css";',
    referenceTheme(themeCss),
    ...sources,
  ].join("\n")

  const result = await postcss([
    tailwindcss({ base: pluginApiDir, optimize: { minify: false } }),
    scopeUtilities(pluginId),
  ]).process(input, { from: virtualEntry })

  let hasRules = false
  result.root.walkRules(() => {
    hasRules = true
  })
  if (!hasRules) return ""

  return result.css.endsWith("\n") ? result.css : `${result.css}\n`
}
