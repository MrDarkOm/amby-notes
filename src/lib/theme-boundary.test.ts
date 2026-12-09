import { readdirSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { __unstable__loadDesignSystem } from "@tailwindcss/node"
import { Scanner } from "@tailwindcss/oxide"
import postcss from "postcss"
import ts from "typescript"
import { describe, expect, it } from "vitest"
import { designRegressions, runAudit } from "../../scripts/design-audit.mjs"
import designAuditBaseline from "../../scripts/design-audit-baseline.json"

const REPO_ROOT = resolve(import.meta.dirname, "../..")
const colorLiteral = /(?:#[0-9a-f]{3,8}\b|rgba?\s*\(|hsla?\s*\()/iu

const paletteUtility =
  /(?:^|:)!?(?:bg|text|border|ring|ring-offset|outline|fill|stroke|from|to|via|divide|placeholder|decoration|caret|accent|shadow)-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d+|white|black)(?:\/(?:[\w.%]+|\[[^\]]+\]))?$/

const arbitraryColorUtility =
  /(?:^|:)!?[\w-]+-\[(?:#[\da-f]{3,8}|(?:rgb|hsl)a?\(.+\))\](?:\/(?:[\w.%]+|\[[^\]]+\]))?$/i

const utilityCandidatePattern =
  /^(?:(?:[a-z0-9-]+|\[[^\]]+\]|\*+):)*!?(?:bg|text|border|ring|ring-offset|outline|fill|stroke|from|via|to|divide|decoration|caret|placeholder|accent|rounded|shadow|drop-shadow|backdrop-blur|blur|font)-.+$/

/**
 * Non-class tokens extracted by Tailwind's raw text Scanner (SVG attributes, CSS property names
 * in comments/strings, or prose hyphenations). Never add real utility names here.
 */
const NON_CLASS_CANDIDATE_ALLOWLIST = new Set([
  "fill-opacity", // SVG attribute name
  "font-family", // CSS property name in style/comment text
  "font-scale", // data-font-scale / preference string
  "font-size", // CSS property name in style/comment text
  "font-size/padding", // JSDoc comment phrase
  "shadow-root", // DOM ShadowRoot comment phrase
  "text-anchor", // SVG attribute name
  "text-decoration", // CSS property name in comment/HTML
  "text-formatting", // i18n/UI key segment
  "text-only", // prose/mode identifier
  "to-read", // sample tag name in strings/comments
])

const STYLE_COLOR_PROPS = new Set([
  "color",
  "background",
  "backgroundColor",
  "borderColor",
  "fill",
  "stroke",
])

/**
 * Explicit allowlist of colour literals in non-token theme CSS declarations (`file :: prop: value`).
 * Each group is either data-bound user content, OS-specific window chrome, or an elevation/status
 * literal deferred to Stage 6. Adding any new literal anywhere else fails the guard.
 */
const ALLOWED_THEME_CSS_COLOR_DECLS = new Set([
  // Tailwind zero-ring reset
  "src/themes/base/reset.css :: --tw-ring-shadow: 0 0 #0000",

  // Data-bound light-theme contrast overrides for stored user icon/swatch hex values
  "src/themes/components/primitives.css :: color: #b45309",
  "src/themes/components/primitives.css :: background: #b45309",
  "src/themes/components/primitives.css :: color: #c2410c",
  "src/themes/components/primitives.css :: background: #c2410c",
  "src/themes/components/primitives.css :: color: #15803d",
  "src/themes/components/primitives.css :: background: #15803d",
  "src/themes/components/primitives.css :: color: #0e7490",
  "src/themes/components/primitives.css :: background: #0e7490",
  "src/themes/components/primitives.css :: color: #0369a1",
  "src/themes/components/primitives.css :: background: #0369a1",

  // Data-bound callout tint colours + drag preview elevation
  "src/themes/areas/editor-blocks.css :: background: rgba(20, 184, 166, 0.07)",
  "src/themes/areas/editor-blocks.css :: background: rgba(245, 158, 11, 0.08)",
  "src/themes/areas/editor-blocks.css :: background: rgba(14, 165, 233, 0.08)",
  "src/themes/areas/editor-blocks.css :: background: rgba(34, 197, 94, 0.08)",
  "src/themes/areas/editor-blocks.css :: background: rgba(239, 68, 68, 0.08)",
  "src/themes/areas/editor-blocks.css :: background: rgba(20, 184, 166, 0.12)",
  "src/themes/areas/editor-blocks.css :: background: rgba(245, 158, 11, 0.12)",
  "src/themes/areas/editor-blocks.css :: background: rgba(14, 165, 233, 0.12)",
  "src/themes/areas/editor-blocks.css :: background: rgba(34, 197, 94, 0.12)",
  "src/themes/areas/editor-blocks.css :: background: rgba(239, 68, 68, 0.12)",
  "src/themes/areas/editor-blocks.css :: background: rgba(168, 85, 247, 0.14)",
  "src/themes/areas/editor-blocks.css :: background: rgba(113, 113, 122, 0.18)",
  "src/themes/areas/editor-blocks.css :: box-shadow: 0 14px 36px rgba(15, 23, 42, 0.18), 0 3px 10px rgba(15, 23, 42, 0.1)",

  // OS window chrome (macOS traffic lights + Windows close button + tab bevels)
  "src/themes/areas/settings.css :: border: 1px solid rgb(0 0 0 / 10%)",
  "src/themes/areas/settings.css :: background: #ff5f57",
  "src/themes/areas/settings.css :: background: #febc2e",
  "src/themes/areas/settings.css :: background: #28c840",
  "src/themes/areas/settings.css :: color: rgb(0 0 0 / 60%)",
  "src/themes/areas/settings.css :: border-color: rgb(0 0 0 / 50%)",
  "src/themes/areas/window-chrome.css :: background: #c42b1c",
  "src/themes/areas/window-chrome.css :: color: #ffffff",
  "src/themes/areas/window-chrome.css :: background: color-mix(in srgb, var(--color-surface-sunken) 92%, #000)",
  "src/themes/areas/window-chrome.css :: color: color-mix(in srgb, var(--color-fg-muted) 88%, #000)",
  "src/themes/areas/window-chrome.css :: background: color-mix(in srgb, var(--color-surface-sunken) 96%, #fff)",
  "src/themes/areas/window-chrome.css :: background: color-mix(in srgb, var(--color-editor-bg) 80%, #000)",
  "src/themes/areas/window-chrome.css :: background: color-mix(in srgb, var(--color-editor-bg) 94%, #fff)",
  "src/themes/areas/window-chrome.css :: box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.16), inset 0 -1px 0 rgba(255, 255, 255, 0.34)",
  "src/themes/areas/window-chrome.css :: box-shadow: inset 0 1px 2px rgb(0 0 0 / 38%), inset 0 0 0 1px rgb(255 255 255 / 6%)",
  "src/themes/areas/window-chrome.css :: box-shadow: inset 0 0 0 2px rgba(56, 189, 248, 0.5)",
  "src/themes/areas/window-chrome.css :: box-shadow: 0 6px 24px rgba(0, 0, 0, 0.55)",

  // Database selection accent + shadows (Stage 6 consolidation)
  "src/themes/areas/database.css :: --database-row-bg: color-mix(in srgb, var(--color-editor-bg) 90%, #2383e2 10%)",
  "src/themes/areas/database.css :: border-color: #2383e2",
  "src/themes/areas/database.css :: background-color: #2383e2",
  "src/themes/areas/database.css :: box-shadow: 0 6px 20px hsl(0 0% 0% / 0.18)",
  "src/themes/areas/database.css :: box-shadow: 0 8px 24px hsl(0 0% 0% / 0.22)",
  "src/themes/areas/database.css :: box-shadow: 6px 0 8px -6px hsl(0 0% 0% / 0.22)",
  "src/themes/areas/database.css :: box-shadow: -6px 0 18px rgba(0, 0, 0, 0.18)",

  // Graph slider thumb & node-kind categorical fills
  "src/themes/areas/graph.css :: background: #fff",
  "src/themes/areas/graph.css :: box-shadow: 0 1px 3px rgb(0 0 0 / 0.25)",
  "src/themes/areas/graph.css :: fill: #10b981",
  "src/themes/areas/graph.css :: fill: #f59e0b",

  // Elevation shadows, scrims, and area status colours deferred to Stage 6
  "src/themes/components/overlays.css :: box-shadow: 0 16px 40px rgb(0 0 0 / 0.24), 0 3px 10px rgb(0 0 0 / 0.15)",
  "src/themes/areas/editor.css :: box-shadow: 0 1px 0 rgba(255, 255, 255, 0.05) inset",
  "src/themes/areas/editor-media.css :: box-shadow: 0 0 0 1px color-mix(in srgb, var(--color-surface) 30%, transparent), 0 1px 4px rgba(0, 0, 0, 0.25)",
  "src/themes/areas/editor-media.css :: box-shadow: 0 0 0 1px color-mix(in srgb, var(--color-surface) 40%, transparent), 0 1px 6px rgba(0, 0, 0, 0.35)",
  "src/themes/areas/editor-media.css :: box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2)",
  "src/themes/areas/editor-menus.css :: color: #f87171",
  "src/themes/areas/editor-menus.css :: background: rgba(239, 68, 68, 0.12)",
  "src/themes/areas/editor-menus.css :: color: #ef4444",
  "src/themes/areas/editor-menus.css :: color: #fafafa",
  "src/themes/areas/help.css :: fill: hsl(224 24% 8% / 0.48)",
  "src/themes/areas/help.css :: box-shadow: 0 6px 24px hsl(224 24% 8% / 0.1)",
  "src/themes/areas/help.css :: box-shadow: 0 24px 80px hsl(224 24% 8% / 0.24)",
  "src/themes/areas/help.css :: box-shadow: 0 1px 4px hsl(224 24% 8% / 0.08)",
  "src/themes/areas/help.css :: box-shadow: 0 2px 8px hsl(224 24% 8% / 0.1)",
  "src/themes/areas/sketch.css :: box-shadow: 0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)",
  "src/themes/areas/sketch.css :: box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15)",
  "src/themes/areas/debug.css :: border-color: hsl(142 55% 42% / 0.35)",
  "src/themes/areas/debug.css :: background: hsl(142 55% 42% / 0.06)",
  "src/themes/areas/debug.css :: border-color: hsl(142 55% 42% / 0.5)",
  "src/themes/areas/debug.css :: border-left: 2px solid #ef4444",
  "src/themes/areas/debug.css :: border-left: 2px solid #f59e0b",
  "src/themes/areas/debug.css :: color: #60a5fa",
  "src/themes/areas/debug.css :: color: #f87171",
  "src/themes/areas/debug.css :: color: #fbbf24",
  "src/themes/areas/debug.css :: background: hsl(0 72% 45% / 0.12)",
  "src/themes/areas/debug.css :: color: #ef4444",
  "src/themes/areas/debug.css :: background: hsl(142 72% 35% / 0.12)",
  "src/themes/areas/debug.css :: color: #22c55e",
])

const componentSources = import.meta.glob("../components/**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>

const allSrcSources = import.meta.glob("../**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/gu, " ").trim()
}

function collectInlineStyleColorViolations(
  file: string,
  parsed: ts.SourceFile,
  node: ts.Node,
  failures: string[],
): void {
  if (ts.isObjectLiteralExpression(node)) {
    for (const prop of node.properties) {
      if (
        prop.name &&
        (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) &&
        STYLE_COLOR_PROPS.has(prop.name.text)
      ) {
        const line = parsed.getLineAndCharacterOfPosition(prop.getStart(parsed)).line + 1
        failures.push(`${file}:${line} style.${prop.name.text}`)
      }
    }
    return
  }
  if (ts.isConditionalExpression(node)) {
    collectInlineStyleColorViolations(file, parsed, node.whenTrue, failures)
    collectInlineStyleColorViolations(file, parsed, node.whenFalse, failures)
    return
  }
  if (ts.isParenthesizedExpression(node)) {
    collectInlineStyleColorViolations(file, parsed, node.expression, failures)
    return
  }
  if (ts.isAsExpression(node)) {
    collectInlineStyleColorViolations(file, parsed, node.expression, failures)
  }
}

/** Static palette values, raw inline colours, and unbacked utility names belong out of components. */
describe("theme boundary", () => {
  it("keeps menu roles in the shared kit and ratchets styled buttons and arbitrary font sizes by file", () => {
    expect(designRegressions(runAudit().files, designAuditBaseline.files)).toEqual([])
  })

  it("keeps static color literals out of components", () => {
    const failures: string[] = []
    for (const [file, source] of Object.entries(componentSources)) {
      if (file.includes(".test.")) continue
      const parsed = ts.createSourceFile(
        file,
        source,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      )
      const inspect = (node: ts.Node) => {
        const literal =
          ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : null
        if (literal && colorLiteral.test(literal)) {
          const line = parsed.getLineAndCharacterOfPosition(node.getStart(parsed)).line + 1
          failures.push(`${file}:${line} ${JSON.stringify(literal)}`)
        }
        ts.forEachChild(node, inspect)
      }
      inspect(parsed)
    }
    expect(failures).toEqual([])
  })

  it("rejects unknown colour, radius, shadow, blur, font, or text utilities in src/", async () => {
    const indexCss = readFileSync(resolve(REPO_ROOT, "src/themes/index.css"), "utf8")
    const ds = await __unstable__loadDesignSystem(indexCss, {
      base: resolve(REPO_ROOT, "src/themes"),
    })
    const scanner = new Scanner({
      sources: [
        { base: resolve(REPO_ROOT, "src"), pattern: "**/*.{ts,tsx}", negated: false },
        { base: resolve(REPO_ROOT, "src"), pattern: "**/*.test.{ts,tsx}", negated: true },
        { base: resolve(REPO_ROOT, "src/themes"), pattern: "v1-token-map.ts", negated: true },
        { base: resolve(REPO_ROOT, "src/themes"), pattern: "index.ts", negated: true },
      ],
    })
    const candidates = scanner
      .scan()
      .filter((c) => utilityCandidatePattern.test(c) && !NON_CLASS_CANDIDATE_ALLOWLIST.has(c))
    const rendered = ds.candidatesToCss(candidates)
    const unknown = candidates.filter((_, index) => !rendered[index]).sort()
    expect(unknown).toEqual([])
  })

  it("forbids Tailwind palette and arbitrary colour utility classes in src/", () => {
    const failures: string[] = []
    for (const [file, source] of Object.entries(allSrcSources)) {
      if (file.includes(".test.") || file.includes("/themes/")) continue
      const parsed = ts.createSourceFile(
        file,
        source,
        ts.ScriptTarget.Latest,
        true,
        file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
      )
      const inspect = (node: ts.Node) => {
        if (
          ts.isStringLiteral(node) ||
          ts.isNoSubstitutionTemplateLiteral(node) ||
          ts.isTemplateHead(node) ||
          ts.isTemplateMiddle(node) ||
          ts.isTemplateTail(node)
        ) {
          for (const raw of node.text.split(/\s+/u)) {
            const token = raw.replace(/^["'`(<[{]+|["'`)>\]}.,;]+$/gu, "")
            if (!token) continue
            if (paletteUtility.test(token) || arbitraryColorUtility.test(token)) {
              const line = parsed.getLineAndCharacterOfPosition(node.getStart(parsed)).line + 1
              failures.push(`${file}:${line} ${token}`)
            }
          }
        }
        ts.forEachChild(node, inspect)
      }
      inspect(parsed)
    }
    expect(failures).toEqual([])
  })

  it("forbids inline style colour properties outside userColorStyle()", () => {
    const failures: string[] = []
    for (const [file, source] of Object.entries(allSrcSources)) {
      if (!file.endsWith(".tsx") || file.includes(".test.")) continue
      const parsed = ts.createSourceFile(
        file,
        source,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      )
      const inspect = (node: ts.Node) => {
        if (
          ts.isJsxAttribute(node) &&
          node.name.getText(parsed) === "style" &&
          node.initializer &&
          ts.isJsxExpression(node.initializer) &&
          node.initializer.expression
        ) {
          collectInlineStyleColorViolations(file, parsed, node.initializer.expression, failures)
        }
        ts.forEachChild(node, inspect)
      }
      inspect(parsed)
    }
    expect(failures).toEqual([])
  })

  it("forbids unallowlisted hex, rgb, or hsl literals in src/themes/{base,components,areas}", () => {
    const failures: string[] = []
    const dirs = ["src/themes/base", "src/themes/components", "src/themes/areas"]
    for (const dir of dirs) {
      for (const name of readdirSync(resolve(REPO_ROOT, dir)).sort()) {
        if (!name.endsWith(".css") || name === "prosemirror-base.css") continue
        const relPath = `${dir}/${name}`
        const source = readFileSync(resolve(REPO_ROOT, relPath), "utf8")
        const tree = postcss.parse(source, { from: relPath })
        tree.walkDecls((decl) => {
          if (!colorLiteral.test(decl.value)) return
          const key = `${relPath} :: ${decl.prop}: ${normalizeWhitespace(decl.value)}`
          if (!ALLOWED_THEME_CSS_COLOR_DECLS.has(key)) {
            const line = decl.source?.start?.line ?? 0
            failures.push(`${relPath}:${line} ${decl.prop}: ${normalizeWhitespace(decl.value)}`)
          }
        })
      }
    }
    expect(failures).toEqual([])
  })
})
