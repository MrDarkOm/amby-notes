#!/usr/bin/env node
import console from "node:console"
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import process from "node:process"
import { pathToFileURL } from "node:url"
import postcss from "postcss"
import ts from "typescript"

export const TW_COLOR_UTILITY_PREFIXES = [
  "bg",
  "text",
  "border",
  "border-t",
  "border-r",
  "border-b",
  "border-l",
  "border-x",
  "border-y",
  "border-s",
  "border-e",
  "ring",
  "ring-offset",
  "inset-ring",
  "outline",
  "divide",
  "fill",
  "stroke",
  "placeholder",
  "caret",
  "decoration",
  "accent",
  "shadow",
  "inset-shadow",
  "from",
  "via",
  "to",
]

const TW_RADIUS_UTILITY_PREFIXES = [
  "rounded",
  "rounded-t",
  "rounded-r",
  "rounded-b",
  "rounded-l",
  "rounded-s",
  "rounded-e",
  "rounded-tl",
  "rounded-tr",
  "rounded-br",
  "rounded-bl",
  "rounded-ss",
  "rounded-se",
  "rounded-ee",
  "rounded-es",
]

const COLOR_PREFIX_RE = new RegExp(
  `^!?(?:${TW_COLOR_UTILITY_PREFIXES.join("|")})-(.+?)(?:\\/(?:\\d+(?:\\.\\d+)?|\\[[^\\]]+\\]))?!?$`,
  "u",
)

const RADIUS_PREFIX_RE = new RegExp(`^!?(?:${TW_RADIUS_UTILITY_PREFIXES.join("|")})-(.+?)!?$`, "u")

const ARBITRARY_VAR_SHORTHAND_RE =
  /^!?[a-z][a-z0-9-]*-\((--[A-Za-z0-9_-]+)\)(?:\/(?:\d+(?:\.\d+)?|\[[^\]]+\]))?!?$/u

function stripTailwindVariants(word) {
  let depthBracket = 0
  let depthParen = 0
  let lastColon = -1
  for (let i = 0; i < word.length; i += 1) {
    const ch = word[i]
    if (ch === "[") depthBracket += 1
    else if (ch === "]") depthBracket = Math.max(0, depthBracket - 1)
    else if (ch === "(") depthParen += 1
    else if (ch === ")") depthParen = Math.max(0, depthParen - 1)
    else if (ch === ":" && depthBracket === 0 && depthParen === 0) {
      lastColon = i
    }
  }
  return lastColon === -1 ? word : word.slice(lastColon + 1)
}

export function parseThemeBridge(themeCss) {
  const colorNameToVar = new Map()
  const radiusNameToVar = new Map()
  const root = postcss.parse(themeCss)

  root.walkAtRules("theme", (atRule) => {
    atRule.walkDecls((decl) => {
      const prop = decl.prop.trim()
      const varMatch = /var\(\s*(--[A-Za-z0-9_-]+)/u.exec(decl.value)
      if (!varMatch) return
      if (prop.startsWith("--color-")) {
        colorNameToVar.set(prop.slice("--color-".length), varMatch[1])
      } else if (prop.startsWith("--radius-")) {
        radiusNameToVar.set(prop.slice("--radius-".length), varMatch[1])
      }
    })
  })

  return { colorNameToVar, radiusNameToVar }
}

export function parseThemeTokensList(themesIndexSource) {
  const tokens = new Set()
  const sf = ts.createSourceFile("index.ts", themesIndexSource, ts.ScriptTarget.Latest, false)
  function visit(node) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "THEME_TOKENS" &&
      node.initializer
    ) {
      let expr = node.initializer
      while (ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)) {
        expr = expr.expression
      }
      if (ts.isArrayLiteralExpression(expr)) {
        for (const el of expr.elements) {
          if (ts.isStringLiteralLike(el)) tokens.add(el.text)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return tokens
}

function classifySelectorScope(selector) {
  const s = selector.replace(/\s+/gu, " ").trim()
  if (s === ":root" || s === "html") return "light"
  if (s === ".dark" || s === "html.dark") return "dark"
  if (s.includes("[data-accent")) return s.includes(".dark") ? "dark-accent" : "light-accent"
  if (s.includes("[data-density")) return "density"
  return "component"
}

function extractCssDefinitionsAndUses(cssFiles) {
  const defs = new Map()
  const cssVarUses = new Map()

  function ensureDef(name) {
    if (!defs.has(name)) {
      defs.set(name, {
        name,
        definitions: [],
      })
    }
    return defs.get(name)
  }

  for (const file of cssFiles) {
    const root = postcss.parse(file.content, { from: file.path })

    function walk(container, layerStack) {
      for (const node of container.nodes ?? []) {
        if (node.type === "atrule") {
          if (node.name.toLowerCase() === "layer" && node.nodes) {
            walk(node, [...layerStack, node.params.trim()])
          } else if (node.nodes) {
            walk(node, layerStack)
          }
          continue
        }
        if (node.type === "rule") {
          const layer = layerStack.join(".") || "unlayered"
          const selector = node.selector.replace(/\s+/gu, " ").trim()
          const scope = classifySelectorScope(selector)
          for (const child of node.nodes ?? []) {
            if (child.type !== "decl") continue
            const prop = child.prop.trim()
            const value = child.value.replace(/\s+/gu, " ").trim()
            if (prop.startsWith("--")) {
              ensureDef(prop).definitions.push({
                file: file.path,
                line: child.source?.start?.line ?? 0,
                layer,
                selector,
                scope,
                value,
              })
            }
            for (const match of value.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/gu)) {
              const ref = match[1]
              cssVarUses.set(ref, (cssVarUses.get(ref) ?? 0) + 1)
            }
          }
        }
      }
    }

    walk(root, [])
  }

  return { defs, cssVarUses }
}

function scanTsStringTokens(source, filePath, bridge, counters) {
  const isTest = /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(filePath)
  const sf = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    false,
    filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )

  function bump(map, key, amount = 1) {
    map.set(key, (map.get(key) ?? 0) + amount)
  }

  function visit(node) {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      const text = node.text

      // 1. Direct var(--x) references inside TS strings
      const varRanges = []
      for (const m of text.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/gu)) {
        const name = m[1]
        varRanges.push([m.index, m.index + m[0].length])
        bump(isTest ? counters.tsVarTest : counters.tsVar, name)
      }

      // 2. Direct "--x" custom property strings (not inside var(--x) or Tailwind -(--x))
      for (const m of text.matchAll(
        /(?<![A-Za-z0-9_-])(--[a-z][A-Za-z0-9_-]*)(?![A-Za-z0-9_-])/gu,
      )) {
        const idx = m.index
        const insideVar = varRanges.some(([s, e]) => idx >= s && idx < e)
        if (insideVar) continue
        // Skip arbitrary shorthand like bg-(--x) here; counted as twUtility below.
        if (idx >= 2 && text[idx - 1] === "(" && text[idx - 2] === "-") continue
        bump(isTest ? counters.tsStringTest : counters.tsString, m[1])
      }

      // 3. Tailwind utility tokens (split by whitespace, skipping open template edges)
      const startOpen =
        node.kind === ts.SyntaxKind.TemplateMiddle || node.kind === ts.SyntaxKind.TemplateTail
      const endOpen =
        node.kind === ts.SyntaxKind.TemplateHead || node.kind === ts.SyntaxKind.TemplateMiddle
      const words = text.split(/\s+/u).slice(startOpen ? 1 : 0, endOpen ? -1 : undefined)

      for (const rawWord of words) {
        if (!rawWord) continue
        const core = stripTailwindVariants(rawWord)

        // Tailwind 4 shorthand: bg-(--notice-danger-bg)
        const arbShort = ARBITRARY_VAR_SHORTHAND_RE.exec(core)
        if (arbShort) {
          bump(isTest ? counters.twUtilityTest : counters.twUtility, arbShort[1])
          continue
        }

        // Color utility via packages/plugin-api/theme.css bridge
        const colorMatch = COLOR_PREFIX_RE.exec(core)
        if (colorMatch) {
          const stem = colorMatch[1]
          const mappedVar = bridge.colorNameToVar.get(stem)
          if (mappedVar) {
            bump(isTest ? counters.twUtilityTest : counters.twUtility, mappedVar)
            if (!isTest) bump(counters.utilityByStem, stem)
            continue
          }
        }

        // Radius utility via packages/plugin-api/theme.css bridge
        const radiusMatch = RADIUS_PREFIX_RE.exec(core)
        if (radiusMatch) {
          const stem = radiusMatch[1]
          const mappedVar = bridge.radiusNameToVar.get(stem)
          if (mappedVar) {
            bump(isTest ? counters.twUtilityTest : counters.twUtility, mappedVar)
            if (!isTest) bump(counters.utilityByStem, `rounded-${stem}`)
          }
        }
      }
    }

    ts.forEachChild(node, visit)
  }

  visit(sf)
}

function pickWinningValue(definitions, targetSelector) {
  const matches = definitions.filter((d) => d.selector === targetSelector)
  if (matches.length === 0) return null
  const unlayered = matches.filter((d) => d.layer === "unlayered")
  if (unlayered.length > 0) return unlayered[unlayered.length - 1].value
  return matches[matches.length - 1].value
}

function checkDeadBase(definitions, targetSelector) {
  const baseMatches = definitions.filter((d) => d.selector === targetSelector && d.layer === "base")
  const unlayeredMatches = definitions.filter(
    (d) => d.selector === targetSelector && d.layer === "unlayered",
  )
  if (baseMatches.length === 0 || unlayeredMatches.length === 0) {
    return { duplicate: false, conflict: false, baseValue: null, winningValue: null }
  }
  const baseValue = baseMatches[baseMatches.length - 1].value
  const winningValue = unlayeredMatches[unlayeredMatches.length - 1].value
  return {
    duplicate: true,
    conflict: baseValue !== winningValue,
    baseValue,
    winningValue,
  }
}

export function analyzeInventory({ cssFiles, tsFiles, themeCss, themeTokens }) {
  const bridge = parseThemeBridge(themeCss)
  const { defs, cssVarUses } = extractCssDefinitionsAndUses(cssFiles)

  const counters = {
    tsVar: new Map(),
    tsVarTest: new Map(),
    tsString: new Map(),
    tsStringTest: new Map(),
    twUtility: new Map(),
    twUtilityTest: new Map(),
    utilityByStem: new Map(),
  }

  for (const file of tsFiles) {
    scanTsStringTokens(file.content, file.path, bridge, counters)
  }

  const tokens = []
  let deadBaseConflictCount = 0
  let deadBaseIdenticalCount = 0

  for (const name of [...defs.keys()].sort()) {
    const { definitions } = defs.get(name)
    const lightRoot =
      pickWinningValue(definitions, ":root") ?? pickWinningValue(definitions, "html")
    const darkRoot =
      pickWinningValue(definitions, ".dark") ?? pickWinningValue(definitions, "html.dark")

    const lightAccentDefs = definitions.filter((d) => d.scope === "light-accent")
    const darkAccentDefs = definitions.filter((d) => d.scope === "dark-accent")
    const componentDefs = definitions.filter(
      (d) => d.scope === "component" || d.scope === "density",
    )

    const lightWinner =
      lightRoot ??
      (lightAccentDefs.length > 0
        ? `(accent: ${lightAccentDefs[0].value})`
        : componentDefs.length > 0
          ? `(${componentDefs[0].selector}: ${componentDefs[0].value})`
          : null)

    const darkWinner =
      darkRoot ??
      (darkAccentDefs.length > 0
        ? `(accent: ${darkAccentDefs[0].value})`
        : lightRoot !== null
          ? "(inherits light)"
          : null)

    const deadLight = checkDeadBase(definitions, ":root")
    const deadDark = checkDeadBase(definitions, ".dark")
    if (deadLight.duplicate) {
      if (deadLight.conflict) deadBaseConflictCount += 1
      else deadBaseIdenticalCount += 1
    }
    if (deadDark.duplicate) {
      if (deadDark.conflict) deadBaseConflictCount += 1
      else deadBaseIdenticalCount += 1
    }

    const inTokensFolder = definitions.some((d) => d.file.startsWith("src/themes/tokens/"))
    const bridgeUtilities = []
    for (const [stem, target] of bridge.colorNameToVar) {
      if (target === name) bridgeUtilities.push(`*-${stem}`)
    }
    for (const [stem, target] of bridge.radiusNameToVar) {
      if (target === name) bridgeUtilities.push(`rounded-${stem}`)
    }

    const uses = {
      cssVar: cssVarUses.get(name) ?? 0,
      tsVar: counters.tsVar.get(name) ?? 0,
      tsVarTest: counters.tsVarTest.get(name) ?? 0,
      tsString: counters.tsString.get(name) ?? 0,
      tsStringTest: counters.tsStringTest.get(name) ?? 0,
      twUtility: counters.twUtility.get(name) ?? 0,
      twUtilityTest: counters.twUtilityTest.get(name) ?? 0,
    }
    const totalProdUses = uses.cssVar + uses.tsVar + uses.tsString + uses.twUtility

    tokens.push({
      name,
      inTokensFolder,
      inThemeTokens: themeTokens.has(name),
      bridgeUtilities,
      lightWinner,
      darkWinner,
      deadBaseDuplicateLight: deadLight.duplicate,
      deadBaseConflictLight: deadLight.conflict,
      deadBaseValueLight: deadLight.baseValue,
      deadBaseDuplicateDark: deadDark.duplicate,
      deadBaseConflictDark: deadDark.conflict,
      deadBaseValueDark: deadDark.baseValue,
      uses,
      totalProdUses,
      definitions: definitions.map((d) => ({
        file: d.file,
        line: d.line,
        layer: d.layer,
        selector: d.selector,
        value: d.value,
      })),
    })
  }

  const summary = {
    totalDefinedTokens: tokens.length,
    inTokensFolder: tokens.filter((t) => t.inTokensFolder).length,
    outsideTokensFolder: tokens.filter((t) => !t.inTokensFolder).length,
    inThemeTokens: tokens.filter((t) => t.inThemeTokens).length,
    deadBaseConflictDeclarations: deadBaseConflictCount,
    deadBaseIdenticalDeclarations: deadBaseIdenticalCount,
    totalDeadBaseDeclarations: deadBaseConflictCount + deadBaseIdenticalCount,
    zeroProdUses: tokens.filter((t) => t.totalProdUses === 0).length,
    totalTwUtilityUsesProd: [...counters.twUtility.values()].reduce((a, b) => a + b, 0),
    totalCssVarUses: [...cssVarUses.values()].reduce((a, b) => a + b, 0),
    utilityByStem: Object.fromEntries(
      [...counters.utilityByStem.entries()].sort((a, b) => b[1] - a[1]),
    ),
  }

  return { summary, tokens }
}

function escapeMd(val) {
  if (val === null || val === undefined) return "—"
  return String(val).replace(/\|/gu, "\\|").replace(/\n/gu, " ")
}

function trunc(val, max = 44) {
  if (!val) return "—"
  return val.length > max ? `${val.slice(0, max - 1)}…` : val
}

export function renderInventoryMarkdown(inventory) {
  const { summary, tokens } = inventory
  const lines = [
    "# CSS Custom Property Inventory",
    "",
    "Generated by `node scripts/token-inventory.mjs`.",
    "",
    "## Summary",
    "",
    `- Total custom properties defined under \`src/themes/\` (excluding \`emoji-mart-base.css\`): **${summary.totalDefinedTokens}**`,
    `  - Defined in \`src/themes/tokens/\`: **${summary.inTokensFolder}**`,
    `  - Defined only in \`base/\`, \`components/\`, or \`areas/\`: **${summary.outsideTokensFolder}**`,
    `- Exposed in \`THEME_TOKENS\` (\`src/themes/index.ts\`): **${summary.inThemeTokens}**`,
    `- Dead \`@layer base\` duplicate declarations (overridden by unlayered rules): **${summary.totalDeadBaseDeclarations}** (**${summary.deadBaseConflictDeclarations}** conflicting values + **${summary.deadBaseIdenticalDeclarations}** identical values)`,
    `- Tokens with 0 production uses (excluding tests): **${summary.zeroProdUses}**`,
    `- Total Tailwind utility uses resolving through \`packages/plugin-api/theme.css\` (production TS/TSX): **${summary.totalTwUtilityUsesProd}**`,
    `- Total \`var(--…)\` uses in \`src/themes/**/*.css\`: **${summary.totalCssVarUses}**`,
    "",
    "## Tailwind Utility Uses by Stem (Production TS/TSX)",
    "",
    "| Utility stem | Prod uses |",
    "| --- | ---: |",
    ...Object.entries(summary.utilityByStem).map(([stem, count]) => `| \`${stem}\` | ${count} |`),
    "",
    "## All Custom Properties",
    "",
    "| Token | Location | Selectors / Layers | Light winner | Dark winner | CSS `var()` | TS `var()` / str | TW util (prod / test) | `THEME_TOKENS` | Dead `@layer base` |",
    "| --- | --- | --- | --- | --- | ---: | ---: | ---: | :---: | --- |",
  ]

  for (const t of tokens) {
    const files = [
      ...new Set(t.definitions.map((d) => d.file.replace(/^src\/themes\//u, ""))),
    ].join(", ")
    const scopes = [...new Set(t.definitions.map((d) => `${d.layer}:${d.selector}`))]
      .slice(0, 4)
      .join("; ")
    const scopeSuffix =
      new Set(t.definitions.map((d) => `${d.layer}:${d.selector}`)).size > 4 ? "; …" : ""

    const deadFlags = []
    if (t.deadBaseConflictLight) deadFlags.push("light-conflict")
    else if (t.deadBaseDuplicateLight) deadFlags.push("light-same")
    if (t.deadBaseConflictDark) deadFlags.push("dark-conflict")
    else if (t.deadBaseDuplicateDark) deadFlags.push("dark-same")

    lines.push(
      `| \`${t.name}\` | \`${escapeMd(files)}\` | ${escapeMd(trunc(scopes + scopeSuffix, 50))} | \`${escapeMd(trunc(t.lightWinner, 36))}\` | \`${escapeMd(trunc(t.darkWinner, 36))}\` | ${t.uses.cssVar} | ${t.uses.tsVar} / ${t.uses.tsString} | ${t.uses.twUtility} / ${t.uses.twUtilityTest} | ${t.inThemeTokens ? "yes" : "no"} | ${deadFlags.length ? deadFlags.join(", ") : "—"} |`,
    )
  }

  lines.push("", "## Full JSON", "", "```json", JSON.stringify(inventory, null, 2), "```", "")
  return lines.join("\n")
}

export function loadRepoInventory(rootDir = process.cwd()) {
  const themesDir = resolve(rootDir, "src/themes")
  const cssPaths = readdirSync(themesDir, { recursive: true })
    .map((p) => String(p).replace(/\\/gu, "/"))
    .filter((p) => p.endsWith(".css") && p !== "emoji-mart-base.css" && p !== "index.css")
    .sort()

  const cssFiles = cssPaths.map((p) => ({
    path: `src/themes/${p}`,
    content: readFileSync(resolve(themesDir, p), "utf8"),
  }))

  const srcDir = resolve(rootDir, "src")
  const tsPaths = readdirSync(srcDir, { recursive: true })
    .map((p) => String(p).replace(/\\/gu, "/"))
    .filter((p) => (p.endsWith(".ts") || p.endsWith(".tsx")) && !p.endsWith(".d.ts"))
    .sort()

  const tsFiles = tsPaths.map((p) => ({
    path: `src/${p}`,
    content: readFileSync(resolve(srcDir, p), "utf8"),
  }))

  const themeCss = readFileSync(resolve(rootDir, "packages/plugin-api/theme.css"), "utf8")
  const themeIndexSource = readFileSync(resolve(rootDir, "src/themes/index.ts"), "utf8")
  const themeTokens = parseThemeTokensList(themeIndexSource)

  return analyzeInventory({ cssFiles, tsFiles, themeCss, themeTokens })
}

function parseArgs(argv) {
  const opts = { json: false, out: ".agent-artifacts/token-inventory.md" }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") opts.json = true
    else if (argv[i] === "--out" && argv[i + 1]) opts.out = argv[++i]
    else if (argv[i] === "--no-write") opts.out = null
  }
  return opts
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const opts = parseArgs(process.argv.slice(2))
  const inventory = loadRepoInventory(process.cwd())
  if (opts.out) {
    const absOut = resolve(process.cwd(), opts.out)
    mkdirSync(dirname(absOut), { recursive: true })
    writeFileSync(absOut, renderInventoryMarkdown(inventory), "utf8")
  }
  if (opts.json) {
    console.log(JSON.stringify(inventory, null, 2))
  } else {
    console.log(
      `Token inventory: ${inventory.summary.totalDefinedTokens} tokens (${inventory.summary.inTokensFolder} in tokens/, ${inventory.summary.outsideTokensFolder} outside), ${inventory.summary.inThemeTokens} in THEME_TOKENS, ${inventory.summary.deadBaseConflictDeclarations} dead @layer base conflicts (+${inventory.summary.deadBaseIdenticalDeclarations} identical), ${inventory.summary.totalTwUtilityUsesProd} prod TW color/radius utility uses.`,
    )
    if (opts.out) console.log(`Wrote ${opts.out}`)
  }
}
