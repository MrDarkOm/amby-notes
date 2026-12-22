// Shared constants and helpers for the Tiptap editor, the CodeMirror source
// editor, and the markdown conversion layer.

// Unicode-aware Obsidian tags (including nested tags) and wiki links. The
// non-numeric lookahead follows Obsidian's rule that `#1984` is not a tag.
export const INLINE_TOKEN_RE =
  /(?<=^|[\s([{>])#((?=[\p{L}\p{N}_/-]*[\p{L}_-])[\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*)|\[\[([^\]\r\n]+)\]\]/gu

export const HEX_RE = /^#[0-9a-fA-F]{6}$/
export const SAFE_SPAN_RE = /^<span\s+style=["']([^"']*)["']>(.*?)<\/span>$/is
export const SAFE_UNDERLINE_RE = /^<u>(.*?)<\/u>$/is

export const EMOJIS = ["✨", "✅", "🔥", "💡", "📌", "⭐", "❤️", "🚀", "🧠", "🎯", "⚠️", "📝"]

import type { AppendHeadingsResult } from "@/lib/modules/host/editor-types"
export type { AppendHeadingsResult } from "@/lib/modules/host/editor-types"

export interface EditorHandle {
  /** Append headings still missing from the current, possibly unpublished editor text. */
  appendMissingHeadings: (titles: readonly string[]) => AppendHeadingsResult
  undo: () => void
  redo: () => void
  flush: () => void
  getMarkdownSelection: () => { from: number; to: number } | null
  focus?: (position?: "start" | "end") => void
  /** Put the cursor on the line nearest to a click in the empty page (viewport coordinates). */
  focusAtPoint?: (x: number, y: number) => void
}

export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

export function escapeHtml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

// Reverses escapeHtml. Only the three entities escapeHtml produces are handled,
// so this stays DOM-free (usable outside the browser, e.g. in tests).
export function unescapeHtml(text: string) {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
}

/** The marks that can stand inside `<u>` or a colour `<span>`, in the order they are opened. */
export const INNER_EMPHASIS = [
  ["strike", "~~"],
  ["bold", "**"],
  ["italic", "*"],
] as const

export type InnerEmphasis = (typeof INNER_EMPHASIS)[number][0]

const INNER_EMPHASIS_RE = /^(\s*)([*~]+)((?!\s)[^*~]+(?<!\s))([*~]+)(\s*)$/u
const INNER_CHARACTER_RE = /&#(42|126|91|93);/g

/**
 * Reads the content of `<u>` or of a colour `<span>`. It is literal text, except that emphasis around
 * all of it is emphasis (`<u>**text**</u>`): next to a letter it can only be written there, because
 * `a**<u>b</u>**` is not bold in Markdown.
 */
export function readInnerEmphasis(content: string): { emphasis: InnerEmphasis[]; text: string } {
  const match = INNER_EMPHASIS_RE.exec(content)
  const emphasis: InnerEmphasis[] = []
  let rest = match?.[2] ?? ""
  for (const [name, marker] of INNER_EMPHASIS) {
    if (!rest.startsWith(marker)) continue
    emphasis.push(name)
    rest = rest.slice(marker.length)
  }
  const whole = match && !rest && [...match[2]].reverse().join("") === match[4]
  const text = whole ? match[1] + match[3] + match[5] : content
  return {
    emphasis: whole ? emphasis : [],
    // The characters `writeInnerEmphasis` writes as references, then what `escapeHtml` escaped.
    text: unescapeHtml(text.replace(INNER_CHARACTER_RE, (_, code) => String.fromCharCode(code))),
  }
}

/** The reverse of `readInnerEmphasis`; `inLink` also keeps brackets from ending the link text. */
export function writeInnerEmphasis(
  text: string,
  emphasis: readonly InnerEmphasis[],
  inLink = false,
): string {
  const [, before, core, after] = /^(\s*)([\s\S]*?)(\s*)$/u.exec(text)!
  const reference = (char: string) => `&#${char.charCodeAt(0)};`
  const open = core
    ? INNER_EMPHASIS.filter(([name]) => emphasis.includes(name)).map(([, marker]) => marker)
    : []
  let inner = escapeHtml(core)
  if (inLink) inner = inner.replace(/[[\]]/g, reference)
  // Literal characters that would be read as the emphasis itself.
  if (open.length > 0 || readInnerEmphasis(inner).emphasis.length > 0)
    inner = inner.replace(/[*~]/g, reference)
  return before + open.join("") + inner + [...open].reverse().join("") + after
}

export function parseSafeStyle(style: string): { color?: string; backgroundColor?: string } {
  const result: { color?: string; backgroundColor?: string } = {}
  for (const part of style.split(";")) {
    const [rawKey, rawValue] = part.split(":")
    const key = rawKey?.trim().toLowerCase()
    const value = rawValue?.trim()
    if (!value || !HEX_RE.test(value)) continue
    if (key === "color") result.color = value
    if (key === "background-color") result.backgroundColor = value
  }
  return result
}

export function styleAttrsToCss(attrs: { color?: string | null; backgroundColor?: string | null }) {
  const parts: string[] = []
  if (attrs.color && HEX_RE.test(attrs.color)) parts.push(`color:${attrs.color}`)
  if (attrs.backgroundColor && HEX_RE.test(attrs.backgroundColor)) {
    parts.push(`background-color:${attrs.backgroundColor}`)
  }
  return parts.join(";")
}

/**
 * Parse the inner content of a wiki-link (`[[…]]` without the brackets).
 *
 * Handles the three modifier forms used by Obsidian / Amby:
 *   - alias:      `Note|Alias`          → target="Note",  anchor=null,    label="Alias"
 *   - heading:    `Note#Heading`        → target="Note",  anchor="#Heading"
 *   - block:      `Note^block-id`       → target="Note",  anchor="^block-id"
 *   - combined:   `Note#Heading|Alias`  → target="Note",  anchor="#Heading", label="Alias"
 */
export function getWikiLinkParts(raw: string) {
  const [targetPart, aliasPart] = raw.split("|")
  const clean = (targetPart ?? "").trim()
  // Find the first anchor marker: '#' (heading) or '^' (block-id).
  const hashIdx = clean.indexOf("#")
  const caretIdx = clean.indexOf("^")
  const anchorStart =
    hashIdx !== -1 && caretIdx !== -1
      ? Math.min(hashIdx, caretIdx)
      : hashIdx !== -1
        ? hashIdx
        : caretIdx !== -1
          ? caretIdx
          : -1
  const target = anchorStart !== -1 ? clean.slice(0, anchorStart).trim() : clean
  const anchor: string | null = anchorStart !== -1 ? clean.slice(anchorStart) : null
  const label = (aliasPart ?? targetPart ?? "").trim()
  return { target, anchor, label: label || target }
}
