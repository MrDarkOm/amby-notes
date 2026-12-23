import MarkdownIt, { type MarkdownIt as MarkdownItInstance, type StateInline } from "markdown-it"
import { INLINE_TOKEN_RE, SAFE_UNDERLINE_RE, parseSafeStyle, readInnerEmphasis } from "./constants"

// markdown-it 15 no longer exposes its rule modules, so the stock rule is read from a default instance.
const linkRule = new MarkdownIt().inline.ruler.__rules__.find((rule) => rule.name === "link")!.fn

const SPAN_OPEN_RE = /^<span\s+style=["']([^"']*)["']>([\s\S]*?)<\/span>/i
const U_OPEN_RE = /^<u>([\s\S]*?)<\/u>/i

const EQUALS = "=".charCodeAt(0)
const HIGHLIGHT_DELIMITER = "=="
const wikiEquals = new WeakMap<StateInline, Set<number>>()

function isWikiEquals(state: StateInline, pos: number): boolean {
  let positions = wikiEquals.get(state)
  if (!positions) {
    positions = new Set()
    // Wiki targets and aliases are decorated from their literal text.
    for (const match of state.src.matchAll(INLINE_TOKEN_RE)) {
      if (!match[2]) continue
      for (const run of match[0].matchAll(/==/g)) positions.add(match.index + run.index)
    }
    wikiEquals.set(state, positions)
  }
  return positions.has(pos)
}

function tokenizeHighlight(state: StateInline, silent: boolean): boolean {
  const { src, pos, posMax } = state
  if (silent || src.charCodeAt(pos) !== EQUALS || src.charCodeAt(pos + 1) !== EQUALS) return false

  const { length } = state.scanDelims(pos, true)
  // Consume a whole run so a longer delimiter cannot be interpreted as a pair.
  const token = state.push("text", "", 0)
  token.content = src.slice(pos, pos + length)
  state.pos += length
  if (length === 2 && !isWikiEquals(state, pos)) {
    state.delimiters.push({
      marker: EQUALS,
      length: 0,
      token: state.tokens.length - 1,
      end: -1,
      open: pos + length < posMax && /\S/u.test(src[pos + length]),
      close: pos > 0 && /\S/u.test(src[pos - 1]),
    })
  }
  return true
}

export function markdownHighlight(md: MarkdownItInstance): void {
  md.inline.ruler.before("emphasis", "highlight", tokenizeHighlight)
  md.inline.ruler2.before("fragments_join", "highlight", (state) => {
    // markdown-it balances delimiter pairs for the paragraph and each link label.
    const groups = [
      state.delimiters,
      ...state.tokens_meta.flatMap((meta) => (meta?.delimiters ? [meta.delimiters] : [])),
    ]
    for (const delimiters of groups) {
      for (const start of delimiters) {
        if (start.marker !== EQUALS || start.end === -1) continue
        const open = state.tokens[start.token]
        const close = state.tokens[delimiters[start.end].token]
        Object.assign(open, {
          type: "mark_open",
          tag: "mark",
          nesting: 1,
          markup: HIGHLIGHT_DELIMITER,
          content: "",
        })
        Object.assign(close, {
          type: "mark_close",
          tag: "mark",
          nesting: -1,
          markup: HIGHLIGHT_DELIMITER,
          content: "",
        })
      }
    }
  })
}

const INNER_TOKENS = {
  strike: ["s", "s", "~~"],
  bold: ["strong", "strong", "**"],
  italic: ["em", "em", "*"],
} as const

function pushInner(state: StateInline, content: string) {
  const { emphasis, text } = readInnerEmphasis(content)
  const tokens = emphasis.map((name) => INNER_TOKENS[name])
  for (const [type, tag, markup] of tokens) state.push(`${type}_open`, tag, 1).markup = markup
  state.push("text", "", 0).content = text
  for (const [type, tag, markup] of [...tokens].reverse())
    state.push(`${type}_close`, tag, -1).markup = markup
}

export function ambyInlineRule(state: StateInline, silent: boolean): boolean {
  if (state.src.charCodeAt(state.pos) !== 0x3c /* < */) return false
  const rest = state.src.slice(state.pos)

  const spanMatch = SPAN_OPEN_RE.exec(rest)
  if (spanMatch) {
    const attrs = parseSafeStyle(spanMatch[1])
    if (attrs.color || attrs.backgroundColor) {
      if (!silent) {
        const open = state.push("amby_span_open", "span", 1)
        open.meta = { color: attrs.color ?? null, backgroundColor: attrs.backgroundColor ?? null }
        const underline = SAFE_UNDERLINE_RE.exec(spanMatch[2])
        if (underline) {
          state.push("amby_u_open", "u", 1)
          pushInner(state, underline[1])
          state.push("amby_u_close", "u", -1)
        } else {
          pushInner(state, spanMatch[2])
        }
        state.push("amby_span_close", "span", -1)
      }
      state.pos += spanMatch[0].length
      return true
    }
  }

  const uMatch = U_OPEN_RE.exec(rest)
  if (uMatch) {
    if (!silent) {
      state.push("amby_u_open", "u", 1)
      pushInner(state, uMatch[1])
      state.push("amby_u_close", "u", -1)
    }
    state.pos += uMatch[0].length
    return true
  }

  return false
}

const TITLE_OPENERS: Record<string, string> = { '"': '"', "'": "'", ")": "(" }

// markdown-it keeps the text of a link title but not how it was quoted. An inline link
// ends with `)` and its title is the last thing before it, so the character that closes
// the title is read from the source and its opener is kept on the token.
export function linkWithTitleMarkup(state: StateInline, silent: boolean): boolean {
  const firstNew = state.tokens.length
  if (!linkRule(state, silent)) return false
  if (silent) return true
  const open = state.tokens.slice(firstNew).find((token) => token.type === "link_open")
  if (!open?.attrGet("title") || state.src[state.pos - 1] !== ")") return true
  let at = state.pos - 2
  while (at >= 0 && /\s/u.test(state.src[at])) at--
  const markup = TITLE_OPENERS[state.src[at]]
  if (markup) open.meta = { ...(open.meta ?? {}), titleMarkup: markup }
  return true
}
