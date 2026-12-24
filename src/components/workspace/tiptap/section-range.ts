import type { Node as PMNode } from "@tiptap/pm/model"

// What a folded block hides. Folding is a way of looking at the note: it reads the
// document and never changes it.

export interface SectionRange {
  from: number
  to: number
}

const OPEN_DETAILS = /<details(?=[\s/>])/gi
const CLOSE_DETAILS = /<\/details\s*>/gi
const COMMENT = /<!--[\s\S]*?-->/g

/** How many `<details>` a block of raw HTML leaves open (negative: closes). */
function detailsBalance(node: PMNode): number {
  if (node.type.name !== "opaqueHtmlBlock") return 0
  const html = String(node.attrs.value).replace(COMMENT, "")
  return (html.match(OPEN_DETAILS)?.length ?? 0) - (html.match(CLOSE_DETAILS)?.length ?? 0)
}

export function isDetailsBlock(node: PMNode): boolean {
  return (
    node.type.name === "opaqueHtmlBlock" && /^\s*<details(?=[\s/>])/i.test(String(node.attrs.value))
  )
}

/** A `<details>` written without blank lines is one block of source text. */
export function isWholeDetails(node: PMNode): boolean {
  return isDetailsBlock(node) && detailsBalance(node) === 0
}

/** The text of `<summary>`, for showing only: tags are dropped, nothing is run. */
export function detailsSummary(node: PMNode): string {
  const inner = /<summary[^>]*>([\s\S]*?)<\/summary>/i.exec(String(node.attrs.value))?.[1]
  return (
    inner
      ?.replace(/<[^>]*>/g, "")
      .replace(/\s+/g, " ")
      .trim() || "<details>"
  )
}

export function isFoldable(node: PMNode): boolean {
  return node.type.name === "heading" || isDetailsBlock(node)
}

/**
 * The blocks under the top-level block `index` that folding it hides, or `null` when there is
 * nothing to hide. A heading hides everything up to the next heading of its level or higher;
 * a split `<details>` hides up to and including the block that closes it.
 */
export function sectionRange(doc: PMNode, index: number, pos: number): SectionRange | null {
  const node = doc.child(index)
  const from = pos + node.nodeSize
  let to = from
  if (node.type.name === "heading") {
    const level = Number(node.attrs.level)
    for (let i = index + 1; i < doc.childCount; i += 1) {
      const next = doc.child(i)
      if (next.type.name === "heading" && Number(next.attrs.level) <= level) break
      to += next.nodeSize
    }
  } else if (isDetailsBlock(node)) {
    let depth = detailsBalance(node)
    let closed = false
    for (let i = index + 1; depth > 0 && i < doc.childCount; i += 1) {
      const next = doc.child(i)
      depth += detailsBalance(next)
      to += next.nodeSize
      closed = depth <= 0
    }
    if (!closed) return null
  }
  return to > from ? { from, to } : null
}
