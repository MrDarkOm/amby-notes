import console from "node:console"
import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import process from "node:process"
import { resolve } from "node:path"
import { fileURLToPath, URL } from "node:url"
import { parseArgs } from "node:util"
import postcss from "postcss"
import ts from "typescript"

const root = new URL("../", import.meta.url)
const excludedThemeCss = new Set(["emoji-mart-base.css", "base/prosemirror-base.css"])
const paletteUtility =
  /(?:^|:)!?(?:bg|text|border|ring|outline|fill|stroke|from|to|via|divide|placeholder|decoration|shadow)-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d+|white|black)(?:\/(?:[\w.%]+|\[[^\]]+\]))?$/
const arbitraryColorUtility =
  /(?:^|:)!?[\w-]+-\[(?:#[\da-f]{3,8}|(?:rgb|hsl)a?\(.+\))\](?:\/(?:[\w.%]+|\[[^\]]+\]))?$/i
const arbitraryFontUtility =
  /(?:^|:)!?text-\[(?:\d*\.)?\d+(?:px|rem)\](?:\/(?:[\w.%]+|\[[^\]]+\]))?$/
const zIndexUtility = /(?:^|:)!?(-?z-(?:[\w-]+|\[[^\]]+\]))$/
const arbitraryZIndexUtility = /^-?z-\[[+-]?\d+\]$/
const styleColors = new Set([
  "color",
  "background",
  "backgroundColor",
  "borderColor",
  "fill",
  "stroke",
])

function emptyTsxCounts() {
  return {
    paletteColors: 0,
    arbitraryColors: 0,
    inlineStyleColors: 0,
    arbitraryFontSizes: 0,
    arbitraryZIndices: 0,
    zIndexValues: [],
    rawButtons: 0,
    sharedButtons: 0,
    menuRolesOutsideUi: 0,
  }
}

function countStyleColors(node) {
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.filter(
      ({ name }) =>
        name && (ts.isIdentifier(name) || ts.isStringLiteral(name)) && styleColors.has(name.text),
    ).length
  }
  if (ts.isConditionalExpression(node)) {
    return countStyleColors(node.whenTrue) + countStyleColors(node.whenFalse)
  }
  if (ts.isParenthesizedExpression(node)) return countStyleColors(node.expression)
  return 0
}

export function auditTsx(source, path = "source.tsx") {
  const counts = emptyTsxCounts()
  const zIndexValues = new Set()
  const outsideUi = !path.startsWith("src/components/ui/")

  function visit(node) {
    // Scan static strings, including cva/cn arguments and template fragments.
    // Ignore open fragment edges where interpolation can change a utility.
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      const start =
        node.kind === ts.SyntaxKind.TemplateMiddle || node.kind === ts.SyntaxKind.TemplateTail
      const end =
        node.kind === ts.SyntaxKind.TemplateHead || node.kind === ts.SyntaxKind.TemplateMiddle
      const words = node.text.split(/\s+/).slice(start ? 1 : 0, end ? -1 : undefined)
      for (const word of words) {
        counts.paletteColors += Number(paletteUtility.test(word))
        counts.arbitraryColors += Number(arbitraryColorUtility.test(word))
        counts.arbitraryFontSizes += Number(arbitraryFontUtility.test(word))
        const zIndex = zIndexUtility.exec(word)?.[1]
        if (zIndex) {
          counts.arbitraryZIndices += Number(arbitraryZIndexUtility.test(zIndex))
          zIndexValues.add(zIndex)
        }
      }
    }

    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (ts.isIdentifier(node.tagName)) {
        counts.rawButtons += Number(node.tagName.text === "button")
        counts.sharedButtons += Number(node.tagName.text === "Button")
      }
    }

    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && node.initializer) {
      const value = ts.isJsxExpression(node.initializer)
        ? node.initializer.expression
        : node.initializer
      if (value && node.name.text === "style") counts.inlineStyleColors += countStyleColors(value)
      if (value && outsideUi && node.name.text === "role" && ts.isStringLiteralLike(value)) {
        counts.menuRolesOutsideUi += Number(value.text === "menu")
      }
    }

    ts.forEachChild(node, visit)
  }

  visit(ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX))
  return { ...counts, zIndexValues: [...zIndexValues].sort() }
}

const ignoredCssValues = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\burl\([^)]*\)/gi
// Only literal channels count. A function can also wrap variables or a relative color.
const cssColors =
  /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{4}|[\da-f]{3})(?![\w-])|\b(?:rgb|hsl)a?\((?:[\d.%,+/\s-]|deg|grad|rad|turn|none|e)+\)/gi

export function auditCss(source) {
  const counts = { customPropertyColors: 0, declarationColors: 0, boxShadows: 0 }
  postcss.parse(source).walkDecls(({ prop, value }) => {
    const literals = value.replace(ignoredCssValues, "").match(cssColors)?.length ?? 0
    const category = prop.startsWith("--") ? "customPropertyColors" : "declarationColors"
    counts[category] += literals
    counts.boxShadows += Number(prop.toLowerCase() === "box-shadow")
  })
  return counts
}

function runAudit() {
  const files = {}
  const totals = { ...emptyTsxCounts(), ...auditCss("") }
  const zIndexValues = new Set()
  const paths = readdirSync(new URL("src/", root), { recursive: true })
    .map((path) => path.replaceAll("\\", "/"))
    .filter(
      (path) =>
        path.endsWith(".tsx") &&
        !/\.(?:test|spec)\.tsx$|(?:^|\/)(?:__tests__|__mocks__)\//.test(path),
    )
    .sort()

  const themePaths = readdirSync(new URL("src/themes/", root), { recursive: true })
    .map((path) => String(path).replaceAll("\\", "/"))
    .filter((path) => path.endsWith(".css") && !excludedThemeCss.has(path))
    .sort()
    .map((path) => `src/themes/${path}`)

  for (const path of [...paths.map((path) => `src/${path}`), ...themePaths]) {
    const source = readFileSync(new URL(path, root), "utf8")
    const counts = path.endsWith(".css") ? auditCss(source) : auditTsx(source, path)
    for (const [name, count] of Object.entries(counts)) {
      if (name === "zIndexValues") {
        for (const value of count) zIndexValues.add(value)
      } else {
        totals[name] += count
      }
    }
    const nonzero = Object.fromEntries(
      Object.entries(counts).filter(([, count]) =>
        Array.isArray(count) ? count.length > 0 : count > 0,
      ),
    )
    files[path] = nonzero
  }

  totals.zIndexValues = [...zIndexValues].sort()
  return { files, totals }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: { json: { type: "boolean" }, baseline: { type: "string" } },
  })
  const { files, totals } = runAudit()
  const json = JSON.stringify({ files, totals }, null, 2) + "\n"
  if (values.baseline) writeFileSync(values.baseline, json)

  if (values.json) {
    process.stdout.write(json)
  } else {
    for (const [path, counts] of Object.entries(files)) {
      const entries = Object.entries(counts).map(([name, count]) => `${name}=${count}`)
      console.log(path, entries.join(" "))
    }
    console.log("Total", totals)
  }
}
