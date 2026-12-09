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
        negated ? `@source not ${JSON.stringify(resolved)};` : `@source ${JSON.stringify(resolved)};`,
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

const stripImportantPlugin = {
  postcssPlugin: "amby-plugin-strip-important",
  OnceExit(root) {
    root.walkDecls((decl) => {
      // Important declarations reverse layer precedence. Tailwind can also
      // extract these candidates from expressions such as `!visible` or `visible!`.
      decl.important = false
    })
  },
}

/**
 * @param {{
 *   pluginId: string,
 *   content: Array<string | { raw: string, extension?: string }> | { files: Array<string | { raw: string, extension?: string }> }
 * }} options
 */
export async function buildTailwindUtilities({ pluginId, content }) {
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

  const input = [
    '@import "tailwindcss/theme.css" theme(reference);',
    '@import "./theme.css" theme(reference);',
    `@import "tailwindcss/utilities.css" layer(plugins.${layerId}) source(none);`,
    ...sources,
  ].join("\n")

  const result = await postcss([
    tailwindcss({ base: pluginApiDir }),
    stripImportantPlugin,
  ]).process(input, { from: virtualEntry })

  let hasRules = false
  result.root.walkRules(() => {
    hasRules = true
  })
  if (!hasRules) return ""

  return result.css.endsWith("\n") ? result.css : `${result.css}\n`
}
