#!/usr/bin/env node
import { execFileSync } from "node:child_process"
import console from "node:console"
import { readFileSync } from "node:fs"
import { dirname, relative, resolve } from "node:path"
import process from "node:process"
import { pathToFileURL } from "node:url"
import postcss from "postcss"

const SHORTHAND_FAMILIES = new Map([
  [
    "margin",
    [
      "margin-top",
      "margin-right",
      "margin-bottom",
      "margin-left",
      "margin-inline",
      "margin-inline-start",
      "margin-inline-end",
      "margin-block",
      "margin-block-start",
      "margin-block-end",
    ],
  ],
  ["margin-inline", ["margin-inline-start", "margin-inline-end", "margin-left", "margin-right"]],
  ["margin-block", ["margin-block-start", "margin-block-end", "margin-top", "margin-bottom"]],
  [
    "padding",
    [
      "padding-top",
      "padding-right",
      "padding-bottom",
      "padding-left",
      "padding-inline",
      "padding-inline-start",
      "padding-inline-end",
      "padding-block",
      "padding-block-start",
      "padding-block-end",
    ],
  ],
  [
    "padding-inline",
    ["padding-inline-start", "padding-inline-end", "padding-left", "padding-right"],
  ],
  ["padding-block", ["padding-block-start", "padding-block-end", "padding-top", "padding-bottom"]],
  [
    "border",
    [
      "border-width",
      "border-style",
      "border-color",
      "border-top",
      "border-right",
      "border-bottom",
      "border-left",
      "border-top-width",
      "border-top-style",
      "border-top-color",
      "border-right-width",
      "border-right-style",
      "border-right-color",
      "border-bottom-width",
      "border-bottom-style",
      "border-bottom-color",
      "border-left-width",
      "border-left-style",
      "border-left-color",
      "border-inline",
      "border-block",
    ],
  ],
  [
    "border-width",
    ["border-top-width", "border-right-width", "border-bottom-width", "border-left-width"],
  ],
  [
    "border-style",
    ["border-top-style", "border-right-style", "border-bottom-style", "border-left-style"],
  ],
  [
    "border-color",
    ["border-top-color", "border-right-color", "border-bottom-color", "border-left-color"],
  ],
  ["border-top", ["border-top-width", "border-top-style", "border-top-color"]],
  ["border-right", ["border-right-width", "border-right-style", "border-right-color"]],
  ["border-bottom", ["border-bottom-width", "border-bottom-style", "border-bottom-color"]],
  ["border-left", ["border-left-width", "border-left-style", "border-left-color"]],
  [
    "border-radius",
    [
      "border-top-left-radius",
      "border-top-right-radius",
      "border-bottom-right-radius",
      "border-bottom-left-radius",
    ],
  ],
  [
    "background",
    [
      "background-color",
      "background-image",
      "background-position",
      "background-size",
      "background-repeat",
      "background-origin",
      "background-clip",
      "background-attachment",
    ],
  ],
  [
    "font",
    [
      "font-style",
      "font-variant",
      "font-weight",
      "font-stretch",
      "font-size",
      "line-height",
      "font-family",
    ],
  ],
  ["outline", ["outline-color", "outline-style", "outline-width"]],
  ["inset", ["top", "right", "bottom", "left", "inset-inline", "inset-block"]],
  ["inset-inline", ["left", "right", "inset-inline-start", "inset-inline-end"]],
  ["inset-block", ["top", "bottom", "inset-block-start", "inset-block-end"]],
  ["gap", ["row-gap", "column-gap"]],
  ["overflow", ["overflow-x", "overflow-y"]],
  [
    "transition",
    [
      "transition-property",
      "transition-duration",
      "transition-timing-function",
      "transition-delay",
    ],
  ],
  [
    "animation",
    [
      "animation-name",
      "animation-duration",
      "animation-timing-function",
      "animation-delay",
      "animation-iteration-count",
      "animation-direction",
      "animation-fill-mode",
      "animation-play-state",
    ],
  ],
  ["flex", ["flex-grow", "flex-shrink", "flex-basis"]],
  ["flex-flow", ["flex-direction", "flex-wrap"]],
  [
    "grid",
    [
      "grid-template",
      "grid-template-rows",
      "grid-template-columns",
      "grid-template-areas",
      "grid-auto-rows",
      "grid-auto-columns",
      "grid-auto-flow",
    ],
  ],
  ["grid-template", ["grid-template-rows", "grid-template-columns", "grid-template-areas"]],
  ["place-items", ["align-items", "justify-items"]],
  ["place-content", ["align-content", "justify-content"]],
  ["place-self", ["align-self", "justify-self"]],
  [
    "text-decoration",
    [
      "text-decoration-line",
      "text-decoration-style",
      "text-decoration-color",
      "text-decoration-thickness",
    ],
  ],
  ["list-style", ["list-style-type", "list-style-position", "list-style-image"]],
  [
    "scroll-margin",
    ["scroll-margin-top", "scroll-margin-right", "scroll-margin-bottom", "scroll-margin-left"],
  ],
  [
    "scroll-padding",
    ["scroll-padding-top", "scroll-padding-right", "scroll-padding-bottom", "scroll-padding-left"],
  ],
])

const LONGHAND_TO_SHORTHANDS = new Map()
for (const [shorthand, longhands] of SHORTHAND_FAMILIES) {
  for (const longhand of longhands) {
    if (!LONGHAND_TO_SHORTHANDS.has(longhand)) {
      LONGHAND_TO_SHORTHANDS.set(longhand, new Set())
    }
    LONGHAND_TO_SHORTHANDS.get(longhand).add(shorthand)
  }
}

const LEGACY_PSEUDO_ELEMENTS = new Set(["before", "after", "first-line", "first-letter"])

function stripCssComments(input) {
  return input.replace(/\/\*[\s\S]*?\*\//gu, "")
}

function normalizeWhitespace(input) {
  return stripCssComments(input).replace(/\s+/gu, " ").trim()
}

function normalizePropName(prop) {
  const trimmed = prop.trim()
  return trimmed.startsWith("--") ? trimmed : trimmed.toLowerCase()
}

function normalizeValue(value) {
  return normalizeWhitespace(value).replace(/\s*,\s*/gu, ", ")
}

function splitTopLevel(input, delimiter) {
  const parts = []
  let depthParen = 0
  let depthBracket = 0
  let quote = null
  let escaped = false
  let start = 0

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (ch === "\\") {
      escaped = true
      continue
    }
    if (quote) {
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === "(") depthParen += 1
    else if (ch === ")") depthParen = Math.max(0, depthParen - 1)
    else if (ch === "[") depthBracket += 1
    else if (ch === "]") depthBracket = Math.max(0, depthBracket - 1)
    else if (ch === delimiter && depthParen === 0 && depthBracket === 0) {
      parts.push(input.slice(start, i).trim())
      start = i + 1
    }
  }
  const tail = input.slice(start).trim()
  if (tail) parts.push(tail)
  return parts
}

function normalizeSingleSelector(sel) {
  // Collapse whitespace outside strings and normalize spaces around top-level combinators.
  let out = ""
  let quote = null
  let escaped = false
  let depthBracket = 0
  let prevSpace = false

  const cleaned = stripCssComments(sel).trim()
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i]
    if (escaped) {
      out += ch
      escaped = false
      prevSpace = false
      continue
    }
    if (ch === "\\") {
      out += ch
      escaped = true
      prevSpace = false
      continue
    }
    if (quote) {
      if (ch === quote) {
        out += '"'
        quote = null
      } else {
        out += ch
      }
      prevSpace = false
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      out += '"'
      prevSpace = false
      continue
    }
    if (ch === "[") depthBracket += 1
    else if (ch === "]") depthBracket = Math.max(0, depthBracket - 1)

    if (/\s/u.test(ch)) {
      if (!prevSpace && out.length > 0) {
        out += " "
        prevSpace = true
      }
      continue
    }
    if (depthBracket === 0 && (ch === ">" || ch === "+" || ch === "~")) {
      out = out.trimEnd() + ` ${ch} `
      prevSpace = true
      continue
    }
    out += ch
    prevSpace = false
  }
  return out.trim()
}

function normalizeSelectorList(selector) {
  return splitTopLevel(stripCssComments(selector), ",")
    .map(normalizeSingleSelector)
    .filter(Boolean)
    .join(", ")
}

function maxSpecificity(list) {
  let best = [0, 0, 0]
  for (const s of list) {
    if (
      s[0] > best[0] ||
      (s[0] === best[0] && s[1] > best[1]) ||
      (s[0] === best[0] && s[1] === best[1] && s[2] > best[2])
    ) {
      best = s
    }
  }
  return best
}

function findMatchingClose(str, openIdx, openChar, closeChar) {
  let depth = 0
  let quote = null
  let escaped = false
  for (let i = openIdx; i < str.length; i += 1) {
    const ch = str[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (ch === "\\") {
      escaped = true
      continue
    }
    if (quote) {
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === openChar) depth += 1
    else if (ch === closeChar) {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return str.length - 1
}

function readIdent(str, start) {
  let i = start
  while (i < str.length) {
    const ch = str[i]
    if (ch === "\\") {
      i += 2
      continue
    }
    if (/[A-Za-z0-9_-]/u.test(ch)) {
      i += 1
      continue
    }
    break
  }
  return { ident: str.slice(start, i), end: i }
}

export function computeSpecificity(selector) {
  let a = 0
  let b = 0
  let c = 0
  let i = 0
  const s = selector.trim()

  while (i < s.length) {
    const ch = s[i]
    if (/\s/u.test(ch) || ch === ">" || ch === "+" || ch === "~" || ch === "*" || ch === "&") {
      i += 1
      continue
    }
    if (ch === "#") {
      const { end } = readIdent(s, i + 1)
      a += 1
      i = Math.max(end, i + 1)
      continue
    }
    if (ch === ".") {
      const { end } = readIdent(s, i + 1)
      b += 1
      i = Math.max(end, i + 1)
      continue
    }
    if (ch === "[") {
      const close = findMatchingClose(s, i, "[", "]")
      b += 1
      i = close + 1
      continue
    }
    if (ch === ":") {
      if (s[i + 1] === ":") {
        const { end } = readIdent(s, i + 2)
        c += 1
        i = Math.max(end, i + 2)
        if (s[i] === "(") {
          i = findMatchingClose(s, i, "(", ")") + 1
        }
        continue
      }
      const { ident, end } = readIdent(s, i + 1)
      const lower = ident.toLowerCase()
      i = Math.max(end, i + 1)
      if (s[i] === "(") {
        const close = findMatchingClose(s, i, "(", ")")
        const inner = s.slice(i + 1, close).trim()
        i = close + 1
        if (lower === "where") {
          // :where() always contributes 0 specificity.
          continue
        }
        if (lower === "is" || lower === "not" || lower === "has") {
          const specs = splitTopLevel(inner, ",").map(computeSpecificity)
          const best = maxSpecificity(specs)
          a += best[0]
          b += best[1]
          c += best[2]
          continue
        }
        if (lower === "nth-child" || lower === "nth-last-child") {
          b += 1
          const ofMatch = /\bof\s+([\s\S]+)$/iu.exec(inner)
          if (ofMatch) {
            const specs = splitTopLevel(ofMatch[1], ",").map(computeSpecificity)
            const best = maxSpecificity(specs)
            a += best[0]
            b += best[1]
            c += best[2]
          }
          continue
        }
        b += 1
        continue
      }
      if (LEGACY_PSEUDO_ELEMENTS.has(lower)) {
        c += 1
      } else {
        b += 1
      }
      continue
    }
    if (/[A-Za-z_-]/u.test(ch)) {
      const { end } = readIdent(s, i)
      c += 1
      i = Math.max(end, i + 1)
      continue
    }
    i += 1
  }
  return [a, b, c]
}

function extractRightmostCompound(selector) {
  let depthParen = 0
  let depthBracket = 0
  let quote = null
  let escaped = false
  let lastSplit = -1

  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (ch === "\\") {
      escaped = true
      continue
    }
    if (quote) {
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === "(") depthParen += 1
    else if (ch === ")") depthParen = Math.max(0, depthParen - 1)
    else if (ch === "[") depthBracket += 1
    else if (ch === "]") depthBracket = Math.max(0, depthBracket - 1)
    else if (
      depthParen === 0 &&
      depthBracket === 0 &&
      (/\s/u.test(ch) || ch === ">" || ch === "+" || ch === "~")
    ) {
      lastSplit = i
    }
  }
  return selector.slice(lastSplit + 1).trim()
}

export function extractRightmostInfo(selector) {
  const compound = extractRightmostCompound(selector)
  const tokens = new Set()
  let pseudoElement = ""

  function collectFromCompound(str) {
    let i = 0
    while (i < str.length) {
      const ch = str[i]
      if (ch === "#") {
        const { ident, end } = readIdent(str, i + 1)
        if (ident) tokens.add(`#${ident}`)
        i = Math.max(end, i + 1)
        continue
      }
      if (ch === ".") {
        const { ident, end } = readIdent(str, i + 1)
        if (ident) tokens.add(`.${ident}`)
        i = Math.max(end, i + 1)
        continue
      }
      if (ch === "[") {
        const close = findMatchingClose(str, i, "[", "]")
        const inner = str.slice(i + 1, close).trim()
        const attrMatch = /^([A-Za-z0-9_-]+)/u.exec(inner)
        if (attrMatch) tokens.add(`[${attrMatch[1].toLowerCase()}]`)
        i = close + 1
        continue
      }
      if (ch === ":") {
        if (str[i + 1] === ":") {
          const { ident, end } = readIdent(str, i + 2)
          pseudoElement = `::${ident.toLowerCase()}`
          i = Math.max(end, i + 2)
          if (str[i] === "(") {
            i = findMatchingClose(str, i, "(", ")") + 1
          }
          continue
        }
        const { ident, end } = readIdent(str, i + 1)
        const lower = ident.toLowerCase()
        i = Math.max(end, i + 1)
        if (lower === "root") {
          tokens.add("html")
        }
        if (LEGACY_PSEUDO_ELEMENTS.has(lower)) {
          pseudoElement = `::${lower}`
        }
        if (str[i] === "(") {
          const close = findMatchingClose(str, i, "(", ")")
          const inner = str.slice(i + 1, close).trim()
          i = close + 1
          if (lower === "is" || lower === "where") {
            for (const branch of splitTopLevel(inner, ",")) {
              collectFromCompound(extractRightmostCompound(branch))
            }
          }
          continue
        }
        continue
      }
      if (/[A-Za-z_-]/u.test(ch)) {
        const { ident, end } = readIdent(str, i)
        if (ident) tokens.add(ident.toLowerCase())
        i = Math.max(end, i + 1)
        continue
      }
      i += 1
    }
  }

  collectFromCompound(compound)
  return { tokens, pseudoElement }
}

function propertiesOverlap(propsA, propsB) {
  const shared = []
  for (const propA of propsA) {
    if (propA === "all" || propA === "@apply") {
      if (propsB.size > 0) shared.push(propA)
      continue
    }
    if (propsB.has(propA)) {
      shared.push(propA)
      continue
    }
    if (propsB.has("all") || propsB.has("@apply")) {
      shared.push(propA)
      continue
    }
    const longhands = SHORTHAND_FAMILIES.get(propA)
    if (longhands) {
      for (const lh of longhands) {
        if (propsB.has(lh)) {
          shared.push(`${propA}/${lh}`)
          break
        }
      }
      continue
    }
    const shorthands = LONGHAND_TO_SHORTHANDS.get(propA)
    if (shorthands) {
      for (const sh of shorthands) {
        if (propsB.has(sh)) {
          shared.push(`${propA}/${sh}`)
          break
        }
      }
    }
  }
  return shared
}

function extractRecords(sources) {
  const regularRules = []
  const customPropDecls = []
  const specialAtRules = []
  const orderedEntries = []
  let orderCounter = 0

  function walkContainer(container, file, layerStack, atStack) {
    for (const node of container.nodes ?? []) {
      if (node.type === "comment") continue

      if (node.type === "atrule") {
        const name = node.name.toLowerCase()
        if (name === "import" || name === "source" || name === "charset") {
          continue
        }
        if (name === "layer") {
          if (!node.nodes || node.nodes.length === 0) {
            // Layer order declaration (@layer a, b, c;)
            continue
          }
          const layerName = normalizeWhitespace(node.params)
          walkContainer(node, file, [...layerStack, layerName], atStack)
          continue
        }
        if (name === "keyframes" || name === "-webkit-keyframes" || name === "font-face") {
          const body = normalizeWhitespace(node.toString())
          specialAtRules.push({
            kind: name,
            layerPath: layerStack.join("."),
            atRuleContext: atStack.join(" / "),
            signature: body,
            file,
            line: node.source?.start?.line ?? 0,
          })
          continue
        }
        if (node.nodes) {
          const ctx = `@${name} ${normalizeWhitespace(node.params)}`
          walkContainer(node, file, layerStack, [...atStack, ctx])
        }
        continue
      }

      if (node.type === "rule") {
        const layerPath = layerStack.join(".")
        const atRuleContext = atStack.join(" / ")
        const selector = normalizeSelectorList(node.selector)
        const decls = []

        for (const child of node.nodes ?? []) {
          if (child.type === "decl") {
            decls.push({
              prop: normalizePropName(child.prop),
              value: normalizeValue(child.value),
              important: Boolean(child.important),
              line: child.source?.start?.line ?? node.source?.start?.line ?? 0,
            })
          } else if (child.type === "atrule" && child.name.toLowerCase() === "apply") {
            decls.push({
              prop: "@apply",
              value: normalizeWhitespace(child.params),
              important: false,
              line: child.source?.start?.line ?? node.source?.start?.line ?? 0,
            })
          }
        }

        const isCustomPropOnly = decls.length > 0 && decls.every((d) => d.prop.startsWith("--"))

        if (isCustomPropOnly) {
          for (const decl of decls) {
            const idx = orderCounter++
            const rec = {
              type: "custom-prop",
              order: idx,
              layerPath,
              atRuleContext,
              selector,
              prop: decl.prop,
              value: decl.value,
              important: decl.important,
              props: new Set([decl.prop]),
              file,
              line: decl.line,
              key: JSON.stringify([
                "cp",
                layerPath,
                atRuleContext,
                selector,
                decl.prop,
                decl.value,
                decl.important,
              ]),
              slotKey: JSON.stringify([layerPath, atRuleContext, selector, decl.prop]),
            }
            customPropDecls.push(rec)
            orderedEntries.push(rec)
          }
        } else {
          const idx = orderCounter++
          const declSignature = decls.map((d) => [d.prop, d.value, d.important])
          const rec = {
            type: "rule",
            order: idx,
            layerPath,
            atRuleContext,
            selector,
            decls: declSignature,
            props: new Set(decls.map((d) => d.prop)),
            file,
            line: node.source?.start?.line ?? 0,
            key: JSON.stringify(["rule", layerPath, atRuleContext, selector, declSignature]),
          }
          regularRules.push(rec)
          orderedEntries.push(rec)
        }
      }
    }
  }

  for (const source of sources) {
    const root = postcss.parse(source.css, { from: source.file })
    walkContainer(root, source.file, [], [])
  }

  return { regularRules, customPropDecls, specialAtRules, orderedEntries }
}

function diffMultiset(oldItems, newItems, keyFn) {
  const newBuckets = new Map()
  for (const item of newItems) {
    const k = keyFn(item)
    if (!newBuckets.has(k)) newBuckets.set(k, [])
    newBuckets.get(k).push(item)
  }

  const missing = []
  const matchedPairs = []
  for (const item of oldItems) {
    const k = keyFn(item)
    const bucket = newBuckets.get(k)
    if (bucket && bucket.length > 0) {
      matchedPairs.push([item, bucket.shift()])
    } else {
      missing.push(item)
    }
  }

  const extra = []
  for (const bucket of newBuckets.values()) {
    for (const item of bucket) extra.push(item)
  }

  return { missing, extra, matchedPairs }
}

function parseSelectorsMeta(selector) {
  return splitTopLevel(selector, ",").map((single) => {
    const spec = computeSpecificity(single)
    const { tokens, pseudoElement } = extractRightmostInfo(single)
    return { single, spec, tokens, pseudoElement }
  })
}

export function compareCss(oldInput, newInput) {
  const oldSources =
    typeof oldInput === "string" ? [{ file: "old:app.css", css: oldInput }] : oldInput
  const newSources =
    typeof newInput === "string" ? [{ file: "new:index.css", css: newInput }] : newInput

  const oldData = extractRecords(oldSources)
  const newData = extractRecords(newSources)

  // (a1) Regular rules multiset equivalence.
  const ruleDiff = diffMultiset(oldData.regularRules, newData.regularRules, (r) => r.key)

  // (a2) Special at-rules (@keyframes, @font-face) multiset equivalence.
  const specialDiff = diffMultiset(oldData.specialAtRules, newData.specialAtRules, (r) =>
    JSON.stringify([r.kind, r.layerPath, r.atRuleContext, r.signature]),
  )

  // (a3) Pure custom-property declarations: compare effective final values and detect overrides.
  const oldBySlot = new Map()
  for (const rec of oldData.customPropDecls) {
    if (!oldBySlot.has(rec.slotKey)) oldBySlot.set(rec.slotKey, [])
    oldBySlot.get(rec.slotKey).push(rec)
  }
  const newBySlot = new Map()
  for (const rec of newData.customPropDecls) {
    if (!newBySlot.has(rec.slotKey)) newBySlot.set(rec.slotKey, [])
    newBySlot.get(rec.slotKey).push(rec)
  }

  const missingCustomProps = []
  const extraCustomProps = []
  const changedCustomProps = []
  const overriddenCustomProps = []
  const customPropMatchedPairs = []

  const allSlots = new Set([...oldBySlot.keys(), ...newBySlot.keys()])
  for (const slot of allSlots) {
    const oldList = oldBySlot.get(slot) ?? []
    const newList = newBySlot.get(slot) ?? []

    if (oldList.length > 0 && newList.length === 0) {
      missingCustomProps.push(oldList[oldList.length - 1])
      continue
    }
    if (oldList.length === 0 && newList.length > 0) {
      extraCustomProps.push(...newList)
      continue
    }

    const oldWinner = oldList[oldList.length - 1]
    const newWinner = newList[newList.length - 1]
    if (oldWinner.value !== newWinner.value || oldWinner.important !== newWinner.important) {
      changedCustomProps.push({
        layerPath: oldWinner.layerPath,
        atRuleContext: oldWinner.atRuleContext,
        selector: oldWinner.selector,
        prop: oldWinner.prop,
        oldValue: oldWinner.value,
        newValue: newWinner.value,
        oldImportant: oldWinner.important,
        newImportant: newWinner.important,
      })
      continue
    }

    if (newList.length > oldList.length) {
      extraCustomProps.push(...newList.slice(oldList.length))
    }

    if (oldList.length > newList.length) {
      // Earlier duplicate declarations were collapsed into the later winner.
      const droppedCount = oldList.length - newList.length
      for (let i = 0; i < droppedCount; i += 1) {
        overriddenCustomProps.push({
          layerPath: oldList[i].layerPath,
          atRuleContext: oldList[i].atRuleContext,
          selector: oldList[i].selector,
          prop: oldList[i].prop,
          overriddenValue: oldList[i].value,
          keptValue: newWinner.value,
          oldLine: oldList[i].line,
          winnerOldLine: oldWinner.line,
          newFile: newWinner.file,
          newLine: newWinner.line,
        })
      }
      // Match surviving winners from the tail so order comparison checks the active definition.
      for (let i = 0; i < newList.length; i += 1) {
        customPropMatchedPairs.push([oldList[droppedCount + i], newList[i]])
      }
    } else {
      for (let i = 0; i < oldList.length; i += 1) {
        customPropMatchedPairs.push([oldList[i], newList[i]])
      }
    }
  }

  // (b) Detect order-sensitive inverted pairs within the same (layerPath, atRuleContext).
  const allMatched = [...ruleDiff.matchedPairs, ...customPropMatchedPairs]
  const byContext = new Map()
  for (const [oldRec, newRec] of allMatched) {
    const ctxKey = JSON.stringify([oldRec.layerPath, oldRec.atRuleContext])
    if (!byContext.has(ctxKey)) byContext.set(ctxKey, [])
    byContext.get(ctxKey).push({
      oldRec,
      newRec,
      selectors: parseSelectorsMeta(oldRec.selector),
    })
  }

  const orderSensitivePairs = []
  for (const bucket of byContext.values()) {
    bucket.sort((x, y) => x.oldRec.order - y.oldRec.order)
    for (let i = 0; i < bucket.length; i += 1) {
      const a = bucket[i]
      for (let j = i + 1; j < bucket.length; j += 1) {
        const b = bucket[j]
        if (a.newRec.order <= b.newRec.order) continue

        const sharedProperties = propertiesOverlap(a.oldRec.props, b.oldRec.props)
        if (sharedProperties.length === 0) continue

        const sharedTokensSet = new Set()
        let matchedSpecificity = null
        let matchedPairSelectors = null

        for (const selA of a.selectors) {
          for (const selB of b.selectors) {
            if (
              selA.spec[0] !== selB.spec[0] ||
              selA.spec[1] !== selB.spec[1] ||
              selA.spec[2] !== selB.spec[2]
            ) {
              continue
            }
            if (selA.pseudoElement !== selB.pseudoElement) continue

            const overlap = []
            for (const tok of selA.tokens) {
              if (selB.tokens.has(tok)) overlap.push(tok)
            }
            if (overlap.length > 0) {
              for (const tok of overlap) sharedTokensSet.add(tok)
              if (!matchedSpecificity) {
                matchedSpecificity = selA.spec
                matchedPairSelectors = [selA.single, selB.single]
              }
            }
          }
        }

        if (sharedTokensSet.size > 0) {
          orderSensitivePairs.push({
            layerPath: a.oldRec.layerPath,
            atRuleContext: a.oldRec.atRuleContext,
            firstSelector: matchedPairSelectors[0],
            secondSelector: matchedPairSelectors[1],
            specificity: matchedSpecificity,
            sharedProperties,
            sharedTokens: [...sharedTokensSet].sort(),
            firstOldLocation: `${a.oldRec.file}:${a.oldRec.line}`,
            secondOldLocation: `${b.oldRec.file}:${b.oldRec.line}`,
            firstNewLocation: `${a.newRec.file}:${a.newRec.line}`,
            secondNewLocation: `${b.newRec.file}:${b.newRec.line}`,
          })
        }
      }
    }
  }

  const ok =
    ruleDiff.missing.length === 0 &&
    ruleDiff.extra.length === 0 &&
    specialDiff.missing.length === 0 &&
    specialDiff.extra.length === 0 &&
    missingCustomProps.length === 0 &&
    extraCustomProps.length === 0 &&
    changedCustomProps.length === 0 &&
    orderSensitivePairs.length === 0

  return {
    ok,
    counts: {
      oldRegularRules: oldData.regularRules.length,
      newRegularRules: newData.regularRules.length,
      oldCustomPropDecls: oldData.customPropDecls.length,
      newCustomPropDecls: newData.customPropDecls.length,
      oldSpecialAtRules: oldData.specialAtRules.length,
      newSpecialAtRules: newData.specialAtRules.length,
    },
    missingRules: ruleDiff.missing,
    extraRules: ruleDiff.extra,
    missingSpecialAtRules: specialDiff.missing,
    extraSpecialAtRules: specialDiff.extra,
    missingCustomProps,
    extraCustomProps,
    changedCustomProps,
    overriddenCustomProps,
    orderSensitivePairs,
  }
}

function parseImportTarget(params) {
  const trimmed = params.trim()
  const urlMatch = /^url\(\s*(['"]?)([^'")]+)\1\s*\)/iu.exec(trimmed)
  if (urlMatch) return urlMatch[2]
  const strMatch = /^(['"])([^'"]+)\1/u.exec(trimmed)
  if (strMatch) return strMatch[2]
  return null
}

export function resolveCssEntry(entryPath, rootDir = process.cwd()) {
  const visited = new Set()
  const sources = []

  function loadFile(absPath) {
    const resolved = resolve(absPath)
    if (visited.has(resolved)) return
    visited.add(resolved)

    const css = readFileSync(resolved, "utf8")
    const root = postcss.parse(css, { from: resolved })
    const dir = dirname(resolved)

    let hasNonImportNodes = false
    for (const node of root.nodes ?? []) {
      if (node.type === "comment") continue
      if (node.type === "atrule" && node.name.toLowerCase() === "import") {
        const target = parseImportTarget(node.params)
        if (target && target.startsWith("./")) {
          loadFile(resolve(dir, target))
        }
        continue
      }
      if (
        node.type === "atrule" &&
        (node.name.toLowerCase() === "source" ||
          (node.name.toLowerCase() === "layer" && (!node.nodes || node.nodes.length === 0)))
      ) {
        continue
      }
      hasNonImportNodes = true
    }

    if (hasNonImportNodes) {
      sources.push({
        file: relative(rootDir, resolved).replace(/\\/gu, "/"),
        css,
      })
    }
  }

  loadFile(entryPath)
  return sources
}

function parseCliArgs(argv) {
  const args = {
    base: "chore/tailwind-4:src/themes/app.css",
    entry: "src/themes/index.css",
    json: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === "--base" && argv[i + 1]) {
      args.base = argv[++i]
    } else if (arg === "--entry" && argv[i + 1]) {
      args.entry = argv[++i]
    } else if (arg === "--json") {
      args.json = true
    }
  }
  return args
}

function runCli() {
  const args = parseCliArgs(process.argv.slice(2))
  const oldCss = execFileSync("git", ["show", args.base], {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  })
  const newSources = resolveCssEntry(resolve(args.entry))
  const result = compareCss([{ file: args.base, css: oldCss }], newSources)

  if (args.json) {
    console.log(JSON.stringify(result, null, 2))
    process.exit(result.ok ? 0 : 1)
  }

  console.log(
    `CSS split check (${args.base} -> ${args.entry}, ${newSources.length} resolved files):`,
  )
  console.log(
    `  Regular rules: old=${result.counts.oldRegularRules}, new=${result.counts.newRegularRules} (missing=${result.missingRules.length}, extra=${result.extraRules.length})`,
  )
  console.log(
    `  Custom props:  old=${result.counts.oldCustomPropDecls}, new=${result.counts.newCustomPropDecls} (missing=${result.missingCustomProps.length}, extra=${result.extraCustomProps.length}, changed=${result.changedCustomProps.length}, deduplicated=${result.overriddenCustomProps.length})`,
  )
  console.log(`  Order-sensitive inverted pairs: ${result.orderSensitivePairs.length}`)

  if (result.overriddenCustomProps.length > 0) {
    console.log("\nDeduplicated/overridden custom properties (kept later winner):")
    for (const item of result.overriddenCustomProps) {
      console.log(
        `  [${item.layerPath || "unlayered"}] ${item.selector} { ${item.prop}: ${item.overriddenValue} -> ${item.keptValue} } (old L${item.oldLine} overridden by L${item.winnerOldLine}; kept in ${item.newFile}:${item.newLine})`,
      )
    }
  }

  if (result.missingRules.length > 0) {
    console.error("\nMissing rules:")
    for (const r of result.missingRules.slice(0, 30)) {
      console.error(
        `  - [${r.layerPath || "unlayered"}] ${r.atRuleContext} ${r.selector} (${r.file}:${r.line})`,
      )
    }
  }
  if (result.extraRules.length > 0) {
    console.error("\nExtra/edited rules:")
    for (const r of result.extraRules.slice(0, 30)) {
      console.error(
        `  + [${r.layerPath || "unlayered"}] ${r.atRuleContext} ${r.selector} (${r.file}:${r.line})`,
      )
    }
  }
  if (result.missingCustomProps.length > 0) {
    console.error("\nMissing custom properties:")
    for (const c of result.missingCustomProps) {
      console.error(
        `  - [${c.layerPath || "unlayered"}] ${c.selector} { ${c.prop}: ${c.value} } (${c.file}:${c.line})`,
      )
    }
  }
  if (result.extraCustomProps.length > 0) {
    console.error("\nExtra custom properties:")
    for (const c of result.extraCustomProps) {
      console.error(
        `  + [${c.layerPath || "unlayered"}] ${c.selector} { ${c.prop}: ${c.value} } (${c.file}:${c.line})`,
      )
    }
  }
  if (result.changedCustomProps.length > 0) {
    console.error("\nChanged custom properties:")
    for (const c of result.changedCustomProps) {
      console.error(
        `  ~ [${c.layerPath || "unlayered"}] ${c.selector} { ${c.prop}: ${c.oldValue} -> ${c.newValue} }`,
      )
    }
  }
  if (result.orderSensitivePairs.length > 0) {
    console.error("\nOrder-sensitive inverted pairs:")
    for (const p of result.orderSensitivePairs) {
      console.error(
        `  ! [${p.layerPath || "unlayered"}${p.atRuleContext ? ` | ${p.atRuleContext}` : ""}] spec=(${p.specificity.join(",")}) props=[${p.sharedProperties.join(", ")}] tokens=[${p.sharedTokens.join(", ")}]`,
      )
      console.error(
        `      was 1st: ${p.firstSelector} (${p.firstOldLocation} -> ${p.firstNewLocation})`,
      )
      console.error(
        `      was 2nd: ${p.secondSelector} (${p.secondOldLocation} -> ${p.secondNewLocation})`,
      )
    }
  }

  process.exit(result.ok ? 0 : 1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli()
}
