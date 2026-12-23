import type { OutlineHeading } from "./outline-registry"

export interface SourceHeading extends OutlineHeading {
  /** Zero-based line of the heading text. */
  line: number
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/
/** A line that cannot be the text of a setext heading. */
const NOT_PARAGRAPH = /^(?: {4}|\t| {0,3}(?:[>#<|]|[-+*](?:\s|$)|\d{1,9}[.)](?:\s|$)))/

/** Raw HTML runs to the next empty line, and takes a heading written right after it with it. */
const HTML_BLOCK =
  /^ {0,3}<\/?(?:address|article|aside|blockquote|caption|center|dd|details|dialog|div|dl|dt|fieldset|figure|footer|form|h[1-6]|header|hr|iframe|li|main|menu|nav|ol|p|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)(?=[\s/>]|$)/i

/** The heading text as it is read: without link brackets and emphasis marks. */
export function plainHeadingText(source: string): string {
  return source
    .replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~|==|`)/g, "")
    .replace(/(^|[\s(])[*_]([^*_]+)[*_](?=$|[\s).,:;!?])/g, "$1$2")
    .trim()
}

/** Top-level headings of Markdown source: not the ones in code, quotes, lists or comments. */
export function markdownHeadings(source: string): SourceHeading[] {
  const lines = source.split(/\r\n?|\n/u)
  const headings: SourceHeading[] = []
  let fence = ""
  let comment = false
  let html = false
  let paragraph = -1
  let index = 0
  if (lines[0]?.replace(/^\uFEFF/, "") === "---") {
    const end = lines.indexOf("---", 1)
    if (end > 0) index = end + 1
  }
  for (; index < lines.length; index += 1) {
    const line = index === 0 ? lines[0]!.replace(/^\uFEFF/, "") : lines[index]!
    if (fence) {
      const close = FENCE.exec(line)?.[1]
      if (close && close[0] === fence[0] && close.length >= fence.length && line.trim() === close) {
        fence = ""
      }
      continue
    }
    if (comment) {
      comment = !line.includes("-->")
      continue
    }
    if (html || HTML_BLOCK.test(line)) {
      html = Boolean(line.trim())
      paragraph = -1
      continue
    }
    const opened = FENCE.exec(line)?.[1]
    if (opened) {
      fence = opened
      paragraph = -1
      continue
    }
    if (/^ {0,3}<!--/.test(line)) {
      comment = !line.includes("-->")
      paragraph = -1
      continue
    }
    const atx = ATX.exec(line)
    if (atx) {
      const text = (atx[2] ?? "").replace(/(^|[ \t]+)#+$/, "")
      headings.push({ level: atx[1]!.length, text: plainHeadingText(text), line: index })
      paragraph = -1
      continue
    }
    const underline = SETEXT.exec(line)
    if (underline && paragraph >= 0) {
      const text = lines.slice(paragraph, index).join(" ")
      headings.push({
        level: underline[1]![0] === "=" ? 1 : 2,
        text: plainHeadingText(text),
        line: paragraph,
      })
      paragraph = -1
      continue
    }
    if (!line.trim() || NOT_PARAGRAPH.test(line) || underline) paragraph = -1
    else if (paragraph < 0) paragraph = index
  }
  return headings
}

/** How deep each heading sits: under the nearest heading above it of a higher level. */
export function outlineDepths(headings: readonly OutlineHeading[]): number[] {
  const open: number[] = []
  return headings.map(({ level }) => {
    while (open.length && open[open.length - 1]! >= level) open.pop()
    open.push(level)
    return open.length - 1
  })
}
