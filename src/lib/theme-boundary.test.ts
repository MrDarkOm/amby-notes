import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { __unstable__loadDesignSystem } from "@tailwindcss/node"
import { Scanner } from "@tailwindcss/oxide"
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
  // A CSS property in the pasted Word markup of tiptap/fixtures/word-structure.ts.
  "font-weight",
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
  it("enforces hard CSS literal limits and keeps styled button and font-size ratchets by file", () => {
    expect(designRegressions(runAudit().files, designAuditBaseline.files)).toEqual([])
  })

  it("keeps elevation on shadow-1..4 and app-level stacking on the named z layers", () => {
    const offenders = Object.entries(runAudit().files).flatMap(([file, counts]) =>
      counts.rawShadows || counts.rawZIndices
        ? [`${file}: shadows ${counts.rawShadows ?? 0}, z ${counts.rawZIndices ?? 0}`]
        : [],
    )
    expect(offenders).toEqual([])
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
        // Mirror index.css: generated icon data, not class usage.
        {
          base: resolve(REPO_ROOT, "src/components/workspace/icons"),
          pattern: "lucide-names.ts",
          negated: true,
        },
        {
          base: resolve(REPO_ROOT, "src/components/workspace/icons"),
          pattern: "lucide-catalog-data.ts",
          negated: true,
        },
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
})
