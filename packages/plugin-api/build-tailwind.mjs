import autoprefixer from "autoprefixer"
import postcss from "postcss"
import tailwindcss from "tailwindcss"
import preset from "./tailwind-preset.mjs"

/**
 * @param {{ pluginId: string, content: import("tailwindcss").Config["content"] }} options
 */
export async function buildTailwindUtilities({ pluginId, content }) {
  if (!/^[a-z0-9._+-]+$/i.test(pluginId)) {
    throw new Error(`Invalid Tailwind layer plugin ID: ${pluginId}`)
  }

  const result = await postcss([
    tailwindcss({ content, presets: [preset], corePlugins: { preflight: false } }),
    autoprefixer(),
  ]).process("@tailwind utilities;", { from: undefined })

  result.root.walkDecls((decl) => {
    // Important declarations reverse layer precedence. Tailwind can also
    // extract these candidates from expressions such as `!visible`.
    decl.important = false
  })

  if (!result.css.trim()) return ""
  // One sublayer per plugin under the shared `plugin` layer: `amby.creative` → `plugin.amby-creative`.
  const layerId = pluginId
    .replaceAll(".", "-")
    .replaceAll("+", "\\+")
    .replace(/^\d/, (digit) => `\\3${digit} `)
  return `@layer plugin.${layerId} {\n${result.css}\n}\n`
}
