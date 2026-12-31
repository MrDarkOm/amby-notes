import type { Editor } from "@tiptap/core"
import { Fragment, type Node as PMNode } from "@tiptap/pm/model"
import { docToMarkdown, editorSchema, roundTripCheck } from "./markdown"
import { parseMarkdown, sameDocument } from "./markdown-block-source"
import { asNewBlocks } from "./markdown-paste"
import { addNotePage, newNotePageLevel } from "./note-pages"

const DEEPEST_HEADING = 6

/**
 * The template's blocks as the content of one page. A first heading that repeats the page's name
 * is dropped, because the page has that heading itself. Headings that would start further pages go
 * below the page's level together with the rest, so one template is always one page. Every other
 * block keeps the text it was read from, unknown Markdown included. `null`: the editor could not
 * write the template back as it reads it.
 */
function templatePageContent(markdown: string, name: string, level: number): Fragment | null {
  const normalized = markdown.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n")
  if (!normalized.trim()) return Fragment.empty
  // Drop only blank lines at the edges so trailing significant spaces (e.g. a hard break) stay.
  const text = normalized.replace(/^\n+/u, "").replace(/(?:\n[ \t]*)+$/u, "")
  if (!roundTripCheck(text).ok) return null
  const blocks: PMNode[] = []
  parseMarkdown(text).forEach((block) => blocks.push(block))
  const first = blocks[0]
  if (first?.type.name === "heading" && first.textContent.trim() === name.trim()) blocks.shift()
  const top = Math.min(
    ...blocks
      .filter((block) => block.type.name === "heading")
      .map((block) => Number(block.attrs.level)),
  )
  if (level === DEEPEST_HEADING && top <= level) return null
  const shift = top <= level ? level + 1 - top : 0
  const content = blocks.map((block) => {
    if (shift === 0 || block.type.name !== "heading") return block
    const heading = asNewBlocks(block)
    return heading.type.create(
      { ...heading.attrs, level: Math.min(DEEPEST_HEADING, Number(block.attrs.level) + shift) },
      heading.content,
      heading.marks,
    )
  })
  const page = editorSchema.topNodeType.create(null, [
    editorSchema.nodes.heading.create({ level }, editorSchema.text(name.trim())),
    ...content,
  ])
  return sameDocument(parseMarkdown(docToMarkdown(page)), page) ? Fragment.from(content) : null
}

/**
 * Adds a page filled from a template after the last page, as one undo step. Refuses, changing
 * nothing, when the template cannot be written back exactly or the text already in the note would
 * be written differently because of it.
 */
export function addNotePageFromTemplate(editor: Editor, title: string, markdown: string): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false
  const name = title.trim()
  if (!name) return false
  const level = newNotePageLevel(editor)
  const parsed = templatePageContent(markdown, name, level)
  if (!parsed) return false
  const { doc, schema } = editor.state
  // The parser has a schema of its own; an editor only takes nodes of its own schema.
  const body = Fragment.fromJSON(schema, parsed.toJSON())
  const heading = schema.nodes.heading.create({ level }, schema.text(name))
  const last = doc.lastChild
  // Match `addNotePage`: replace a trailing empty paragraph instead of keeping it.
  const prefix =
    last && last.type.name === "paragraph" && last.content.size === 0
      ? doc.content.cut(0, doc.content.size - last.nodeSize)
      : doc.content
  const expected = doc.copy(prefix.append(Fragment.from(heading)).append(body))
  const before = docToMarkdown(doc).replace(/\n+$/u, "")
  const after = docToMarkdown(expected)
  if (!after.startsWith(before)) return false
  const reread = parseMarkdown(after)
  const addedCount = 1 + body.childCount
  if (reread.childCount < addedCount) return false
  const offset = reread.childCount - addedCount
  if (!sameDocument(reread.child(offset), heading)) return false
  for (let index = 0; index < body.childCount; index += 1) {
    if (!sameDocument(reread.child(offset + 1 + index), body.child(index))) return false
  }
  return addNotePage(editor, name, body)
}
