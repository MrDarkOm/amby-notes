import { readdirSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import tailwind from "@tailwindcss/postcss"
import postcss from "postcss"
import { describe, expect, it } from "vitest"
import { cn } from "@/lib/utils"
import { TOKEN_REGISTRY, TOKEN_BY_NAME } from "./tokens"

const themesDir = resolve(import.meta.dirname)
const tokensDir = resolve(themesDir, "tokens")
const pluginThemeCss = resolve(themesDir, "../../packages/plugin-api/theme.css")

function collectDefinedTokens() {
  const lightDefs = new Set<string>()
  const darkDefs = new Set<string>()
  const allGlobalDefs = new Set<string>()
  const baseLayerTokenDecls: string[] = []

  const files = [
    { label: "packages/plugin-api/theme.css", path: pluginThemeCss },
    ...readdirSync(tokensDir)
      .filter((f) => f.endsWith(".css"))
      .sort()
      .map((f) => ({ label: `src/themes/tokens/${f}`, path: resolve(tokensDir, f) })),
  ]

  for (const file of files) {
    const root = postcss.parse(readFileSync(file.path, "utf8"), { from: file.path })
    const walk = (container: postcss.Container, layer = "", inTheme = false) => {
      for (const node of container.nodes ?? []) {
        if (node.type === "atrule") {
          const name = node.name.toLowerCase()
          if (name === "theme" && node.nodes) {
            walk(node, layer, true)
          } else if (name === "layer" && node.nodes) {
            walk(node, node.params.trim(), inTheme)
          } else if (node.nodes) {
            walk(node, layer, inTheme)
          }
          continue
        }
        if (inTheme && node.type === "decl") {
          const prop = node.prop.trim()
          if (
            prop.startsWith("--") &&
            !prop.startsWith("--palette-") &&
            !prop.endsWith("-*") &&
            !prop.includes("--line-height")
          ) {
            lightDefs.add(prop)
            allGlobalDefs.add(prop)
            if (file.label === "src/themes/tokens/component-color.css") darkDefs.add(prop)
          }
          continue
        }
        if (node.type === "rule") {
          const sel = node.selector.replace(/\s+/gu, " ").trim()
          for (const child of node.nodes ?? []) {
            if (child.type !== "decl") continue
            const prop = child.prop.trim()
            if (!prop.startsWith("--")) continue
            if (prop.startsWith("--palette-")) continue
            if (layer === "base") {
              baseLayerTokenDecls.push(`${file.label}:${child.source?.start?.line ?? 0} ${prop}`)
            }
            allGlobalDefs.add(prop)
            if (sel === ":root" || sel === "html") lightDefs.add(prop)
            if (sel === ".dark" || sel === "html.dark") darkDefs.add(prop)
          }
        }
      }
    }
    walk(root)
  }

  return { lightDefs, darkDefs, allGlobalDefs, baseLayerTokenDecls }
}

describe("design token registry <-> CSS parity", () => {
  const { lightDefs, darkDefs, allGlobalDefs, baseLayerTokenDecls } = collectDefinedTokens()

  it("has zero dead @layer base token duplicates remaining in tokens/", () => {
    expect(baseLayerTokenDecls).toEqual([])
  })

  it("defines every registered token in theme.css / tokens/*.css", () => {
    const missingLight = TOKEN_REGISTRY.filter((t) => !lightDefs.has(t.name)).map((t) => t.name)
    expect(missingLight).toEqual([])
  })

  it("defines a dark-mode value for every theme-sensitive colour token", () => {
    // Tokens whose values are pure var() references or identical across light/dark may inherit light.
    const inheritsLight = new Set([
      "--color-fg-inverse",
      "--color-fg-on-danger",
      "--color-backdrop",
      "--color-selection",
      "--color-accent-soft",
      "--color-accent-hover",
      "--color-code-fg",
      "--color-editor-blockquote-line",
      "--color-editor-link",
      "--color-editor-underline",
      "--color-editor-caret",
      "--color-tag-fg",
      "--color-wikilink-fg",
      "--color-editor-handle-hover-fg",
      "--color-editor-drop-line",
    ])
    const missingDark = TOKEN_REGISTRY.filter(
      (t) => t.category === "color" && !inheritsLight.has(t.name) && !darkDefs.has(t.name),
    ).map((t) => t.name)
    expect(missingDark).toEqual([])
  })

  it("registers every global token defined in theme.css / tokens/*.css (excluding --palette-* and Tailwind defaults)", () => {
    const tailwindInternal = new Set([
      "--blur-xs",
      "--blur-sm",
      "--blur-md",
      "--default-transition-duration",
      "--default-transition-timing-function",
      "--default-font-family",
      "--default-mono-font-family",
    ])
    const unregistered = [...allGlobalDefs]
      .filter((name) => !TOKEN_BY_NAME.has(name) && !tailwindInternal.has(name))
      .sort()
    expect(unregistered).toEqual([])
  })

  it("preserves opacity in compiled fallbacks for engines without color-mix", async () => {
    const from = resolve(themesDir, "index.css")
    const { root } = await postcss([tailwind({ optimize: true })]).process(
      readFileSync(from, "utf8"),
      { from },
    )
    const fallbacks = new Map<string, string>()
    root.walkDecls((decl) => {
      if (decl.parent?.type !== "rule" || decl.parent.parent?.type === "atrule") return
      const { selector } = decl.parent
      if (selector === ".amby-callout-inner" && decl.prop === "background") {
        fallbacks.set("callout", decl.value)
      }
      if (decl.prop === "--shadow-database-frozen-edge") {
        fallbacks.set("frozen edge", decl.value)
      }
    })
    expect(Object.fromEntries(fallbacks)).toEqual({
      callout: "#14b8a612",
      "frozen edge": "6px 0 8px -6px #00000038",
    })
  })
})

describe("compact UI text sizes", () => {
  const theme = postcss.parse(readFileSync(pluginThemeCss, "utf8"))
  const declarations = new Map<string, string>()
  theme.walkAtRules("theme", (rule) => {
    rule.walkDecls((decl) => {
      declarations.set(decl.prop, decl.value)
    })
  })

  it.each([
    ["3xs", "0.625rem"],
    ["2xs", "0.6875rem"],
    ["ui", "0.8125rem"],
    ["md", "0.9375rem"],
  ])("exposes text-%s without a line-height and merges it as a font size", (step, size) => {
    expect(declarations.get(`--text-${step}`)).toBe(size)
    expect(declarations.has(`--text-${step}--line-height`)).toBe(false)
    expect(cn("text-sm", `text-${step}`, "text-fg-muted")).toBe(`text-${step} text-fg-muted`)
  })
})
