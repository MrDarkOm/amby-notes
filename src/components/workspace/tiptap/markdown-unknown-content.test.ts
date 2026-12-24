// @vitest-environment happy-dom
// A plugin may add its own node or mark. It has no Markdown form, so it is saved as ordinary
// text; the serializer must never throw on it, or the note is never saved and the text is lost.
import { Editor, Mark, Node, type AnyExtension, type JSONContent } from "@tiptap/core"
import { afterEach, describe, expect, it } from "vitest"
import "@/lib/i18n"
import { buildExtensions } from "./extensions"
import { composeMarkdown, docToNormalizedMarkdown, editorSchema, markdownToDoc } from "./markdown"
import { serializerNames } from "./markdown-serializer"

const ReviewBox = Node.create({
  name: "reviewBox",
  group: "block",
  content: "text*",
  parseHTML: () => [{ tag: "div[data-review]" }],
  renderHTML: () => ["div", { "data-review": "" }, 0],
})
const ReviewGroup = Node.create({
  name: "reviewGroup",
  group: "block",
  content: "block+",
  renderHTML: () => ["section", 0],
})
const Flag = Mark.create({ name: "flag", renderHTML: () => ["ins", 0] })
const Chip = Node.create({
  name: "chip",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => ({ who: { default: "bob" } }),
  renderHTML: ({ node }) => ["span", { "data-chip": node.attrs.who as string }, "@bob"],
})
const Stamp = Node.create({
  name: "stamp",
  group: "block",
  atom: true,
  renderHTML: () => ["div", { "data-stamp": "7" }],
})
const Bare = Node.create({
  name: "bare",
  group: "inline",
  inline: true,
  atom: true,
  renderText: () => "plain words",
  renderHTML: () => ["span", {}, "*not html-safe*"],
})

const PLUGIN: AnyExtension[] = [ReviewBox, ReviewGroup, Flag, Chip, Stamp, Bare]
const editors: Editor[] = []
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy()
})

function pluginDoc(content: JSONContent[]) {
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: [
      ...buildExtensions({ placeholder: "", callbacks: { current: {} as never } }),
      ...PLUGIN,
    ],
    content: { type: "doc", content },
  })
  editors.push(editor)
  return editor.state.doc
}

const text = (value: string, marks?: JSONContent["marks"]): JSONContent => ({
  type: "text",
  text: value,
  marks,
})
const paragraph = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content })
const box = (value: string): JSONContent => ({ type: "reviewBox", content: [text(value)] })

/** What is saved reads back without the plugin, and saving it again changes nothing. */
function expectStable(markdown: string) {
  const again = composeMarkdown(editorSchema.nodeFromJSON(markdownToDoc(markdown))).markdown
  expect(again).toBe(markdown)
}

describe("a plugin node or mark is saved as ordinary text", () => {
  it("writes a textblock as a paragraph between its neighbours", () => {
    const doc = pluginDoc([paragraph(text("before")), box("inside"), paragraph(text("after"))])
    expect(composeMarkdown(doc).markdown).toBe("before\n\ninside\n\nafter")
    expect(docToNormalizedMarkdown(doc)).toBe("before\n\ninside\n\nafter")
  })

  it.each([
    [
      "a list item",
      { type: "bulletList", content: [{ type: "listItem", content: [box("inside")] }] },
      "- inside",
    ],
    ["a quote", { type: "blockquote", content: [box("inside")] }, "> inside"],
    [
      "a table cell",
      {
        type: "table",
        content: [
          { type: "tableRow", content: [{ type: "tableHeader", content: [box("inside")] }] },
        ],
      },
      "| inside |\n| --- |",
    ],
  ])("writes it inside %s", (_name, block, expected) => {
    expect(composeMarkdown(pluginDoc([block as JSONContent])).markdown.trim()).toBe(expected)
  })

  it("unwraps a container of blocks and drops an unknown mark, keeping the text", () => {
    const doc = pluginDoc([
      {
        type: "reviewGroup",
        content: [paragraph(text("one")), paragraph(text("two ", [{ type: "flag" }]), text("x"))],
      },
    ])
    expect(composeMarkdown(doc).markdown).toBe("one\n\ntwo x")
  })

  it("keeps a leaf as its HTML when Markdown reads that back unchanged", () => {
    const doc = pluginDoc([
      paragraph(text("hi "), { type: "chip" }, text(" there")),
      { type: "stamp" },
    ])
    const { markdown } = composeMarkdown(doc)
    expect(markdown).toBe(
      'hi <span data-chip="bob">@bob</span> there\n\n<div data-stamp="7"></div>',
    )
    expectStable(markdown)
  })

  it("keeps a leaf as its text when its HTML would not survive", () => {
    const doc = pluginDoc([paragraph(text("a "), { type: "bare" }, text(" b"))])
    expect(composeMarkdown(doc).markdown).toBe("a plain words b")
  })

  it("leaves the unedited blocks of a note as they were read", () => {
    const read = markdownToDoc("Title\n=====\n\n* a\n* b")
    const doc = pluginDoc([...(read.content as JSONContent[]), box("new")])
    expect(composeMarkdown(doc).markdown).toBe("Title\n=====\n\n* a\n* b\n\nnew")
  })

  it("has a Markdown form for every node and mark of the editor itself", () => {
    // Anything the editor's own schema holds and the serializer cannot write would be lowered to
    // plain text by mistake, or throw: each is written by its own name.
    for (const name of Object.keys(editorSchema.nodes)) {
      expect(serializerNames.nodes, name).toContain(name)
    }
    for (const name of Object.keys(editorSchema.marks)) {
      expect(serializerNames.marks, name).toContain(name)
    }
  })
})
