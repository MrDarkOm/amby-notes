#!/usr/bin/env node
import console from "node:console"
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import process from "node:process"
import { pathToFileURL } from "node:url"
import postcss from "postcss"
import ts from "typescript"

import {
  V1_ARBITRARY_VAR_UTILITY_MAP,
  V1_TOKEN_MAP,
  V1_UTILITY_COLOR_MAP,
} from "../src/themes/v1-token-map.ts"
import { TW_COLOR_UTILITY_PREFIXES } from "./token-inventory.mjs"

const HSL_TRIPLET_RE = /^\d+(?:\.\d+)?\s+\d+(?:\.\d+)?%\s+\d+(?:\.\d+)?%$/u
const COLOR_PREFIX_ALT = TW_COLOR_UTILITY_PREFIXES.join("|")
const TW_COLOR_CANDIDATE_RE = new RegExp(
  `^(!?)(${COLOR_PREFIX_ALT})-([a-z0-9-]+)((?:\\/(?:\\d+(?:\\.\\d+)?|\\[[^\\]]+\\]))?)(!?)$`,
  "u",
)
const TW_ARB_PAREN_VAR_RE = new RegExp(
  `^(!?)(${COLOR_PREFIX_ALT})-\\((--[A-Za-z0-9_-]+)\\)((?:\\/(?:\\d+(?:\\.\\d+)?|\\[[^\\]]+\\]))?)(!?)$`,
  "u",
)
const TW_ARB_BRACKET_VAR_RE = new RegExp(
  `^(!?)(${COLOR_PREFIX_ALT})-\\[var\\((--[A-Za-z0-9_-]+)\\)\\]((?:\\/(?:\\d+(?:\\.\\d+)?|\\[[^\\]]+\\]))?)(!?)$`,
  "u",
)
const TW_ARB_PROP_VAR_RE =
  /^(!?)\[(color|background-color|background|border-color|fill|stroke):var\((--[A-Za-z0-9_-]+)\)\](!?)$/u

const ARB_PROP_TO_PREFIX = {
  color: "text",
  "background-color": "bg",
  background: "bg",
  "border-color": "border",
  fill: "fill",
  stroke: "stroke",
}

const SKIP_FILES = new Set([
  "src/themes/v1-token-map.ts",
  "src/themes/tokens.ts",
  "src/themes/index.ts",
  "src/themes/emoji-mart-base.css",
  "src/themes/base/prosemirror-base.css",
  "src/lib/themes.test.ts",
  "src/lib/notice-tokens.test.ts",
  "src/lib/default-accent.test.ts",
  "tests/design-audit.test.ts",
])

const NON_CLASS_CALLEES = new Set([
  "t",
  "i18n",
  "describe",
  "it",
  "test",
  "addEventListener",
  "removeEventListener",
  "emit",
  "listen",
  "once",
  "querySelector",
  "querySelectorAll",
  "getElementById",
  "matches",
  "closest",
])

const NON_CLASS_JSX_ATTRS = new Set([
  "id",
  "name",
  "href",
  "src",
  "alt",
  "title",
  "placeholder",
  "aria-label",
  "aria-describedby",
  "aria-labelledby",
  "data-testid",
  "data-slot",
  "role",
  "type",
  "value",
])

function formatAlphaPercent(rawAlpha) {
  const trimmed = rawAlpha.trim()
  if (trimmed.endsWith("%")) return trimmed
  const num = Number(trimmed)
  if (!Number.isFinite(num)) return trimmed
  const pct = Math.round(num * 10000) / 100
  return `${pct}%`
}

function splitTailwindVariants(word) {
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
  if (lastColon === -1) return { variants: "", core: word }
  return { variants: word.slice(0, lastColon + 1), core: word.slice(lastColon + 1) }
}

function isValidVariantPrefix(variants) {
  if (!variants) return true
  const raw = variants.slice(0, -1)
  // Reject URLs (`https:`), CSS selectors, or prose with spaces/punctuation.
  if (/^https?$/iu.test(raw)) return false
  // Every colon-separated segment must look like a Tailwind variant.
  const segments = []
  let depthBracket = 0
  let depthParen = 0
  let start = 0
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]
    if (ch === "[") depthBracket += 1
    else if (ch === "]") depthBracket = Math.max(0, depthBracket - 1)
    else if (ch === "(") depthParen += 1
    else if (ch === ")") depthParen = Math.max(0, depthParen - 1)
    else if (ch === ":" && depthBracket === 0 && depthParen === 0) {
      segments.push(raw.slice(start, i))
      start = i + 1
    }
  }
  segments.push(raw.slice(start))
  return segments.every(
    (seg) =>
      /^[a-z0-9-]+(?:\/[a-z0-9_-]+)?$/u.test(seg) ||
      /^(?:[a-z0-9-]+-)?\[[^\]]+\](?:\/[a-z0-9_-]+)?$/u.test(seg) ||
      /^(?:not|has|in|peer|group|aria|data|supports|min|max|@)-.+$/u.test(seg),
  )
}

function rewriteCssValueExpressions(value, changes, filePath, line) {
  let out = value

  // 1. hsl(var(--old) / alpha) -> color-mix(in srgb, var(--new) pct%, transparent)
  out = out.replace(
    /hsl\(\s*var\(\s*(--[A-Za-z0-9_-]+)\s*\)\s*\/\s*([^)]+)\)/gu,
    (full, oldVar, alpha) => {
      const entry = V1_TOKEN_MAP[oldVar]
      if (!entry || !entry.newName || entry.format !== "hsl-triplet") return full
      const pct = formatAlphaPercent(alpha)
      const replacement = `color-mix(in srgb, var(${entry.newName}) ${pct}, transparent)`
      changes.push({
        rule: "css-hsl-alpha-to-color-mix",
        file: filePath,
        line,
        from: full,
        to: replacement,
      })
      return replacement
    },
  )

  // 2. hsl(var(--old)) or hsl(var(--old, fallback)) -> var(--new)
  out = out.replace(
    /hsl\(\s*var\(\s*(--[A-Za-z0-9_-]+)\s*(?:,\s*([^)]+))?\)\s*\)/gu,
    (full, oldVar, fallback) => {
      const entry = V1_TOKEN_MAP[oldVar]
      if (!entry || !entry.newName || entry.format !== "hsl-triplet") return full
      const nextFallback =
        fallback && HSL_TRIPLET_RE.test(fallback.trim())
          ? `hsl(${fallback.trim()})`
          : fallback?.trim()
      const replacement = nextFallback
        ? `var(${entry.newName}, ${nextFallback})`
        : `var(${entry.newName})`
      changes.push({
        rule: "css-hsl-unwrap",
        file: filePath,
        line,
        from: full,
        to: replacement,
      })
      return replacement
    },
  )

  // 3. Remaining var(--old) references (including fallbacks)
  out = out.replace(
    /var\(\s*(--[A-Za-z0-9_-]+)(\s*,\s*var\(\s*(--[A-Za-z0-9_-]+)\s*\))?\s*\)/gu,
    (full, oldVar, _fbGroup, fbVar) => {
      const entry = V1_TOKEN_MAP[oldVar]
      const fbEntry = fbVar ? V1_TOKEN_MAP[fbVar] : null
      const nextPrimary = entry?.newName ?? oldVar
      const nextFb = fbVar ? (fbEntry?.newName ?? fbVar) : null

      // Collapse redundant fallback like var(--editor-caret-color, var(--caret-color))
      if (nextFb && nextPrimary === nextFb) {
        const replacement = `var(${nextPrimary})`
        changes.push({
          rule: "css-var-collapse-fallback",
          file: filePath,
          line,
          from: full,
          to: replacement,
        })
        return replacement
      }

      if (nextPrimary === oldVar && (!fbVar || nextFb === fbVar)) return full
      const replacement = nextFb ? `var(${nextPrimary}, var(${nextFb}))` : `var(${nextPrimary})`
      changes.push({
        rule: "css-var-rename",
        file: filePath,
        line,
        from: full,
        to: replacement,
      })
      return replacement
    },
  )

  return out
}

export function transformCss(source, filePath) {
  const changes = []
  const skipped = []
  if (SKIP_FILES.has(filePath)) return { output: source, changes, skipped }

  const isTokenFile = filePath.startsWith("src/themes/tokens/")
  const root = postcss.parse(source, { from: filePath })

  root.walkRules((rule) => {
    const seenPropsInRule = new Set()
    const toRemove = []

    for (const node of rule.nodes ?? []) {
      if (node.type !== "decl") continue
      const line = node.source?.start?.line ?? 0
      const prop = node.prop.trim()

      // Rewrite value expressions first so we can check for self-cycles.
      const valueChanges = []
      const nextValue = rewriteCssValueExpressions(node.value, valueChanges, filePath, line)

      if (prop.startsWith("--") && isTokenFile && prop in V1_TOKEN_MAP) {
        const entry = V1_TOKEN_MAP[prop]
        if (entry.action === "drop" || !entry.newName) {
          changes.push({
            rule: "css-def-drop",
            file: filePath,
            line,
            from: `${prop}: ${node.value}`,
            to: "(removed)",
          })
          toRemove.push(node)
          continue
        }

        if (seenPropsInRule.has(entry.newName)) {
          changes.push({
            rule: "css-def-merge-dedup",
            file: filePath,
            line,
            from: `${prop}: ${node.value}`,
            to: `(merged into ${entry.newName})`,
          })
          toRemove.push(node)
          continue
        }
        seenPropsInRule.add(entry.newName)

        let finalValue = nextValue
        if (entry.format === "hsl-triplet" && HSL_TRIPLET_RE.test(finalValue.trim())) {
          const wrapped = `hsl(${finalValue.trim()})`
          changes.push({
            rule: "css-def-wrap-hsl",
            file: filePath,
            line,
            from: finalValue,
            to: wrapped,
          })
          finalValue = wrapped
        }

        if (entry.newName !== prop) {
          changes.push({
            rule: "css-def-rename",
            file: filePath,
            line,
            from: prop,
            to: entry.newName,
          })
          node.prop = entry.newName
        }
        if (finalValue !== node.value) {
          changes.push(...valueChanges)
          node.value = finalValue
        }
        continue
      }

      // Non-token-file custom property (e.g. amby-emoji-picker): check for self-cycle!
      if (prop.startsWith("--") && nextValue.includes(`var(${prop})`)) {
        skipped.push({
          file: filePath,
          line,
          text: `${prop}: ${node.value}`,
          reason: `self-cycle: rewriting would emit "${prop}: ${nextValue}" (remove declaration manually so it inherits from :root)`,
        })
        continue
      }

      if (nextValue !== node.value) {
        changes.push(...valueChanges)
        node.value = nextValue
      }
    }

    for (const node of rule.nodes ?? []) {
      if (node.type !== "atrule" || node.name.toLowerCase() !== "apply") continue
      const line = node.source?.start?.line ?? 0
      const parts = node.params.split(/(\s+)/u)
      let changed = false
      for (let i = 0; i < parts.length; i += 1) {
        const tok = parts[i]
        if (!tok || /^\s+$/u.test(tok)) continue
        const rewritten = rewriteTailwindToken(tok)
        if (rewritten) {
          changes.push({
            rule: "css-apply-utility",
            file: filePath,
            line,
            from: tok,
            to: rewritten.replacement,
          })
          parts[i] = rewritten.replacement
          changed = true
        }
      }
      if (changed) node.params = parts.join("")
    }

    for (const dead of toRemove) dead.remove()
  })

  return { output: root.toString(), changes, skipped }
}

function getSkipReasonForTsString(node) {
  let cur = node.parent
  while (cur) {
    if (ts.isImportDeclaration(cur) || ts.isExportDeclaration(cur)) {
      return "import/export module specifier"
    }
    if (ts.isJsxAttribute(cur) && ts.isIdentifier(cur.name)) {
      const attr = cur.name.text
      if (NON_CLASS_JSX_ATTRS.has(attr)) return `non-class JSX attribute (${attr})`
      if (attr === "className" || attr === "class" || attr === "style") return null
    }
    if (ts.isCallExpression(cur)) {
      const callee = cur.expression
      const name = ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : null
      if (name && NON_CLASS_CALLEES.has(name) && cur.arguments[0] === node) {
        return `non-class call argument (${name})`
      }
      if (
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "logger" &&
        cur.arguments[0] === node
      ) {
        return "logger event code"
      }
    }
    if (ts.isPropertyAssignment(cur) && cur.name === node) {
      return "object property key"
    }
    cur = cur.parent
  }
  return null
}

function isInsideStyleOrCssVarApi(node) {
  let cur = node.parent
  while (cur) {
    if (ts.isJsxAttribute(cur) && ts.isIdentifier(cur.name) && cur.name.text === "style") {
      return true
    }
    if (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(cur.expression)) {
      const method = cur.expression.name.text
      if (
        method === "setProperty" ||
        method === "getPropertyValue" ||
        method === "removeProperty"
      ) {
        return true
      }
    }
    cur = cur.parent
  }
  return false
}

function rewriteTailwindToken(rawWord) {
  const { variants, core } = splitTailwindVariants(rawWord)
  if (!isValidVariantPrefix(variants)) return null

  // 1. Named shadcn utility color: bg-muted, hover:text-muted-foreground/80, border-border
  const named = TW_COLOR_CANDIDATE_RE.exec(core)
  if (named) {
    const [, leadBang, prefix, stem, opacity, trailBang] = named
    const mapped = V1_UTILITY_COLOR_MAP[stem]
    if (mapped) {
      return {
        rule: "tw-color-utility",
        replacement: `${variants}${leadBang}${prefix}-${mapped}${opacity}${trailBang}`,
      }
    }
  }

  // 2. Tailwind 4 arbitrary-var shorthand: bg-(--notice-danger-bg), bg-(--note-surface)
  const arbParen = TW_ARB_PAREN_VAR_RE.exec(core)
  if (arbParen) {
    const [, leadBang, prefix, oldVar, opacity, trailBang] = arbParen
    const nativeStem = V1_ARBITRARY_VAR_UTILITY_MAP[oldVar]
    if (nativeStem) {
      return {
        rule: "tw-arb-var-to-utility",
        replacement: `${variants}${leadBang}${prefix}-${nativeStem}${opacity}${trailBang}`,
      }
    }
    const entry = V1_TOKEN_MAP[oldVar]
    if (entry?.newName && entry.newName !== oldVar) {
      if (entry.newName.startsWith("--color-")) {
        const stem = entry.newName.slice("--color-".length)
        return {
          rule: "tw-arb-var-to-utility",
          replacement: `${variants}${leadBang}${prefix}-${stem}${opacity}${trailBang}`,
        }
      }
      return {
        rule: "tw-arb-var-rename",
        replacement: `${variants}${leadBang}${prefix}-(${entry.newName})${opacity}${trailBang}`,
      }
    }
  }

  // 3. Bracket arbitrary var: bg-[var(--note-surface)]
  const arbBracket = TW_ARB_BRACKET_VAR_RE.exec(core)
  if (arbBracket) {
    const [, leadBang, prefix, oldVar, opacity, trailBang] = arbBracket
    const nativeStem = V1_ARBITRARY_VAR_UTILITY_MAP[oldVar]
    if (nativeStem) {
      return {
        rule: "tw-bracket-var-to-utility",
        replacement: `${variants}${leadBang}${prefix}-${nativeStem}${opacity}${trailBang}`,
      }
    }
    const entry = V1_TOKEN_MAP[oldVar]
    if (entry?.newName && entry.newName.startsWith("--color-")) {
      const stem = entry.newName.slice("--color-".length)
      return {
        rule: "tw-bracket-var-to-utility",
        replacement: `${variants}${leadBang}${prefix}-${stem}${opacity}${trailBang}`,
      }
    }
  }

  // 4. Arbitrary property syntax: [color:var(--editor-fg)]
  const arbProp = TW_ARB_PROP_VAR_RE.exec(core)
  if (arbProp) {
    const [, leadBang, cssProp, oldVar, trailBang] = arbProp
    const prefix = ARB_PROP_TO_PREFIX[cssProp]
    const entry = V1_TOKEN_MAP[oldVar]
    if (prefix && entry?.newName && entry.newName.startsWith("--color-")) {
      const stem = entry.newName.slice("--color-".length)
      return {
        rule: "tw-arb-prop-to-utility",
        replacement: `${variants}${leadBang}${prefix}-${stem}${trailBang}`,
      }
    }
  }

  return null
}

function hasAnyV1Mention(text) {
  for (const w of text.split(/\s+/u)) {
    if (rewriteTailwindToken(w)) return true
  }
  for (const m of text.matchAll(/(?<![A-Za-z0-9_-])(--[a-z][A-Za-z0-9_-]*)(?![A-Za-z0-9_-])/gu)) {
    const entry = V1_TOKEN_MAP[m[1]]
    if (entry && entry.action !== "keep") return true
  }
  return false
}

export function transformTs(source, filePath) {
  const changes = []
  const skipped = []
  if (SKIP_FILES.has(filePath)) return { output: source, changes, skipped }

  const sf = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )

  const edits = []

  function lineOf(pos) {
    return sf.getLineAndCharacterOfPosition(pos).line + 1
  }

  function visit(node) {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      const rawStart = node.getStart(sf)
      const rawEnd = node.getEnd()
      const line = lineOf(rawStart)
      const isTemplatePart =
        ts.isTemplateLiteralToken(node) && !ts.isNoSubstitutionTemplateLiteral(node)

      // Determine exact text span inside quotes/backticks/template delimiters
      const contentStart = rawStart + 1
      const contentEnd =
        node.kind === ts.SyntaxKind.TemplateHead || node.kind === ts.SyntaxKind.TemplateMiddle
          ? rawEnd - 2
          : rawEnd - 1
      const rawContent = source.slice(contentStart, contentEnd)

      const skipReason = getSkipReasonForTsString(node)
      if (skipReason) {
        if (hasAnyV1Mention(rawContent)) {
          skipped.push({
            file: filePath,
            line,
            text: rawContent.slice(0, 100),
            reason: skipReason,
          })
        }
        return
      }

      let nextContent = rawContent

      // (a) Standalone "--old" strings: only rewrite in style / setProperty / getPropertyValue APIs;
      // otherwise skip & report so test assertions and theme-format-1 data are never mangled silently.
      if (/^--[a-z][A-Za-z0-9_-]*$/u.test(nextContent.trim())) {
        const tokenName = nextContent.trim()
        const entry = V1_TOKEN_MAP[tokenName]
        if (entry && entry.action !== "keep") {
          if (isInsideStyleOrCssVarApi(node) && entry.newName) {
            changes.push({
              rule: "ts-style-prop-rename",
              file: filePath,
              line,
              from: tokenName,
              to: entry.newName,
            })
            nextContent = nextContent.replace(tokenName, entry.newName)
          } else {
            skipped.push({
              file: filePath,
              line,
              text: tokenName,
              reason: "standalone custom-property string outside style/setProperty API",
            })
          }
        }
      } else {
        // (b) Rewrite Tailwind utility tokens first (including bg-[var(--x)] and [color:var(--x)]),
        // preserving exact whitespace and skipping open template edges.
        const startOpen =
          isTemplatePart &&
          (node.kind === ts.SyntaxKind.TemplateMiddle || node.kind === ts.SyntaxKind.TemplateTail)
        const endOpen =
          isTemplatePart &&
          (node.kind === ts.SyntaxKind.TemplateHead || node.kind === ts.SyntaxKind.TemplateMiddle)

        const tokens = nextContent.split(/(\s+)/u)
        const nonEmptyIndices = []
        for (let i = 0; i < tokens.length; i += 1) {
          if (tokens[i] && !/^\s+$/u.test(tokens[i])) nonEmptyIndices.push(i)
        }
        const firstIdx = startOpen ? nonEmptyIndices[0] : -1
        const lastIdx = endOpen ? nonEmptyIndices[nonEmptyIndices.length - 1] : -1

        for (let i = 0; i < tokens.length; i += 1) {
          const tok = tokens[i]
          if (!tok || /^\s+$/u.test(tok)) continue
          if (i === firstIdx || i === lastIdx) continue
          const rewritten = rewriteTailwindToken(tok)
          if (rewritten) {
            changes.push({
              rule: rewritten.rule,
              file: filePath,
              line,
              from: tok,
              to: rewritten.replacement,
            })
            tokens[i] = rewritten.replacement
          }
        }
        nextContent = tokens.join("")

        // (c) Rewrite remaining CSS var(--x) / hsl(var(--x)) expressions (e.g. inline style strings).
        if (nextContent.includes("var(--")) {
          const cssChanges = []
          nextContent = rewriteCssValueExpressions(nextContent, cssChanges, filePath, line)
          changes.push(...cssChanges)
        }
      }

      if (nextContent !== rawContent) {
        edits.push({ start: contentStart, end: contentEnd, text: nextContent })
      }
    }

    ts.forEachChild(node, visit)
  }

  visit(sf)

  if (edits.length === 0) return { output: source, changes, skipped }

  // Apply edits from end to start so offsets remain valid.
  edits.sort((a, b) => b.start - a.start)
  let output = source
  for (const edit of edits) {
    output = output.slice(0, edit.start) + edit.text + output.slice(edit.end)
  }
  return { output, changes, skipped }
}

export function runCodemodRepo({
  rootDir = process.cwd(),
  dirs = ["src"],
  write = false,
  includeTests = false,
} = {}) {
  const filePaths = []
  for (const dirRel of dirs) {
    const absDir = resolve(rootDir, dirRel)
    const entries = readdirSync(absDir, { recursive: true })
      .map((p) => String(p).replace(/\\/gu, "/"))
      .filter((p) => {
        if (p.endsWith(".d.ts") || p.includes("node_modules/") || p.includes("dist/")) return false
        const isCode = p.endsWith(".css") || p.endsWith(".ts") || p.endsWith(".tsx")
        if (!isCode) return false
        if (!includeTests && /\.(?:test|spec)\.[jt]sx?$/u.test(p)) return false
        return true
      })
      .sort()
    for (const rel of entries) {
      filePaths.push(`${dirRel.replace(/\/+$/u, "")}/${rel}`)
    }
  }

  const perFile = []
  const ruleCounts = new Map()
  const allSkipped = []
  let totalChanges = 0

  for (const filePath of filePaths) {
    if (SKIP_FILES.has(filePath)) continue
    const absPath = resolve(rootDir, filePath)
    const source = readFileSync(absPath, "utf8")
    const result = filePath.endsWith(".css")
      ? transformCss(source, filePath)
      : transformTs(source, filePath)

    if (result.changes.length > 0) {
      totalChanges += result.changes.length
      perFile.push({
        file: filePath,
        count: result.changes.length,
        byRule: result.changes.reduce((acc, c) => {
          acc[c.rule] = (acc[c.rule] ?? 0) + 1
          return acc
        }, {}),
      })
      for (const c of result.changes) {
        ruleCounts.set(c.rule, (ruleCounts.get(c.rule) ?? 0) + 1)
      }
      if (write) writeFileSync(absPath, result.output, "utf8")
    }
    for (const s of result.skipped) allSkipped.push(s)
  }

  return {
    mode: write ? "write" : "dry-run",
    filesScanned: filePaths.length,
    filesChanged: perFile.length,
    totalChanges,
    ruleCounts: Object.fromEntries([...ruleCounts.entries()].sort((a, b) => b[1] - a[1])),
    perFile: perFile.sort((a, b) => b.count - a.count),
    skipped: allSkipped,
  }
}

export function formatDryRunReport(report) {
  const lines = [
    `Token codemod (${report.mode})`,
    `============================================================`,
    `Files scanned: ${report.filesScanned}`,
    `Files changed: ${report.filesChanged}`,
    `Total rewrites: ${report.totalChanges}`,
    `Skipped ambiguous occurrences: ${report.skipped.length}`,
    "",
    "Rewrites by rule:",
    ...Object.entries(report.ruleCounts).map(([rule, count]) => `  ${rule.padEnd(28)} ${count}`),
    "",
    "Rewrites by file:",
    ...report.perFile.map((entry) => {
      const breakdown = Object.entries(entry.byRule)
        .map(([r, c]) => `${r}=${c}`)
        .join(", ")
      return `  ${String(entry.count).padStart(4)}  ${entry.file}  (${breakdown})`
    }),
    "",
    `Skipped occurrences (${report.skipped.length}):`,
    ...(report.skipped.length === 0
      ? ["  (none)"]
      : report.skipped.map(
          (s) => `  ${s.file}:${s.line}  [${s.reason}]  ${JSON.stringify(s.text)}`,
        )),
    "",
  ]
  return lines.join("\n")
}

function parseCliArgs(argv) {
  const opts = { write: false, includeTests: false, out: null, root: process.cwd(), dirs: ["src"] }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--write") opts.write = true
    else if (argv[i] === "--dry-run") opts.write = false
    else if (argv[i] === "--include-tests") opts.includeTests = true
    else if (argv[i] === "--out" && argv[i + 1]) opts.out = argv[++i]
    else if (argv[i] === "--root" && argv[i + 1]) opts.root = resolve(argv[++i])
    else if (argv[i] === "--dirs" && argv[i + 1]) {
      opts.dirs = argv[++i]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    }
  }
  return opts
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const opts = parseCliArgs(process.argv.slice(2))
  const report = runCodemodRepo({
    rootDir: opts.root,
    dirs: opts.dirs,
    write: opts.write,
    includeTests: opts.includeTests,
  })
  const text = formatDryRunReport(report)
  if (opts.out) {
    const absOut = resolve(process.cwd(), opts.out)
    mkdirSync(dirname(absOut), { recursive: true })
    writeFileSync(absOut, text, "utf8")
  }
  console.log(
    `Codemod (${report.mode}): ${report.totalChanges} rewrites across ${report.filesChanged}/${report.filesScanned} files, ${report.skipped.length} skipped occurrences.`,
  )
  if (opts.out) console.log(`Wrote ${opts.out}`)
}
