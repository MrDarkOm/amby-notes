// A plugin may add its own node or mark. It has no Markdown form yet, and the serializer throws on
// what it does not know, so before a document is written such content is turned into what the
// editor itself holds: a block of text becomes a paragraph, a container gives up its children, a
// mark is dropped from its text. Nothing the person typed is left out.

import { DOMSerializer, Fragment, type Node as PMNode } from "@tiptap/pm/model"
import MarkdownIt from "markdown-it"
import { editorSchema } from "./schema"

const htmlProbe = new MarkdownIt({ html: true })

const knownMarks = (node: PMNode) =>
  node.marks.filter((mark) => mark.type.name in editorSchema.marks)

/** The HTML the node draws itself with, when it draws any. */
function htmlOf(node: PMNode): string | null {
  const spec = node.type.spec.toDOM?.(node)
  if (!spec || typeof document === "undefined") return null
  const { dom } = DOMSerializer.renderSpec(document, spec)
  return dom instanceof HTMLElement ? dom.outerHTML : null
}

/** Whether Markdown reads this HTML back as it is, so that opaque HTML keeps it from then on. */
function readsBackAsHtml(html: string, inline: boolean): boolean {
  if (!inline) {
    const tokens = htmlProbe.parse(html, {})
    return (
      tokens.length === 1 && tokens[0].type === "html_block" && tokens[0].content.trim() === html
    )
  }
  if (html.includes("\n")) return false
  const children = htmlProbe.parseInline(html, {})[0]?.children ?? []
  return (
    children.some((token) => token.type === "html_inline") &&
    children.every((token) => token.type === "html_inline" || token.type === "text") &&
    children.map((token) => token.content).join("") === html
  )
}

function textOf(node: PMNode): string {
  const spec = node.type.spec as {
    leafText?: (node: PMNode) => string
    toText?: (props: { node: PMNode }) => string
  }
  return spec.leafText?.(node) ?? spec.toText?.({ node }) ?? ""
}

/** A node without content: its HTML when that survives Markdown, otherwise its text. */
function lowerLeaf(node: PMNode): PMNode[] {
  const marks = knownMarks(node)
  const html = htmlOf(node)
  if (html && readsBackAsHtml(html, node.isInline)) {
    const { ambyHtml, opaqueHtmlBlock } = editorSchema.nodes
    const type = node.isInline ? ambyHtml : opaqueHtmlBlock
    return [type.create({ value: html }, null, node.isInline ? marks : undefined)]
  }
  const text = textOf(node)
  if (!text) return []
  const content = editorSchema.text(text, marks)
  return [node.isInline ? content : editorSchema.nodes.paragraph.create(null, content)]
}

// Blocks keep their identity between editor states, so each is examined once.
const lowered = new WeakMap<PMNode, PMNode[]>()

function lower(node: PMNode): PMNode[] {
  const cached = lowered.get(node)
  if (cached) return cached
  const result = lowerNode(node)
  lowered.set(node, result)
  return result
}

function lowerNode(node: PMNode): PMNode[] {
  if (node.isText) {
    const marks = knownMarks(node)
    return [marks.length === node.marks.length ? node : node.mark(marks)]
  }
  const known = node.type.name in editorSchema.nodes
  if (!known && node.isLeaf) return lowerLeaf(node)

  const children: PMNode[] = []
  let changed = false
  node.forEach((child) => {
    const next = lower(child)
    if (next.length !== 1 || next[0] !== child) changed = true
    children.push(...next)
  })
  if (known) {
    const marks = knownMarks(node)
    if (!changed && marks.length === node.marks.length) return [node]
    return [node.type.create(node.attrs, Fragment.fromArray(children), marks)]
  }
  // An inline node with content, and a container of blocks, give up what they hold.
  if (node.isInline || !node.inlineContent) return children
  if (node.type.spec.code) {
    const code = node.textBetween(0, node.content.size, undefined, textOf)
    return [editorSchema.nodes.codeBlock.create(null, code ? editorSchema.text(code) : null)]
  }
  return [editorSchema.nodes.paragraph.create(null, Fragment.fromArray(children))]
}

/** The document with everything the editor itself does not know turned into what it does. */
export function lowerUnknownContent(doc: PMNode): PMNode {
  return lower(doc)[0]
}
