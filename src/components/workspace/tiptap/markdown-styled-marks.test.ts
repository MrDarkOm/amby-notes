import MarkdownIt from "markdown-it"
import type { Mark, Node as PMNode } from "@tiptap/pm/model"
import { describe, expect, it } from "vitest"
import { composeMarkdown, parseMarkdown } from "./markdown-block-source"
import { docToNormalizedMarkdown } from "./markdown-serializer"
import { editorSchema as schema } from "./schema"

// Card D06: text with underline or colour lost its link, bold, italic and strike on save.
const mark = (name: string, attrs = {}) => schema.marks[name].create(attrs)
const link = mark("link", { href: "https://example.com/a" })
const underline = mark("ambyUnderline")
const colour = mark("ambyTextStyle", { color: "#ff0000" })
const paragraph = (...pieces: [string, ...Mark[]][]) =>
  schema.nodes.doc.create(
    null,
    schema.nodes.paragraph.create(
      null,
      pieces.map(([text, ...marks]) => schema.text(text, marks)),
    ),
  )

/** Every character with its marks. Emphasis on whitespace is not visible and may move. */
function characters(doc: PMNode): string[] {
  const out: string[] = []
  doc.descendants((node) => {
    if (!node.isText) {
      if (node.isLeaf || node.type.name.startsWith("opaque")) out.push(node.type.name)
      return
    }
    const names = node.marks.map((m) => m.type.name + (m.attrs.href ?? m.attrs.color ?? ""))
    for (const char of node.text ?? "") {
      const kept = /\s/u.test(char)
        ? names.filter((name) => !/^(?:bold|italic|strike|highlight)/u.test(name))
        : names
      out.push([char, ...kept.sort()].join(" "))
    }
  })
  return out
}

/** The emphasis and links another Markdown program sees, per character. */
function seenElsewhere(markdown: string): string[] {
  const names: Record<string, string> = { strong: "bold", em: "italic", s: "strike", link: "link" }
  const active: string[] = []
  const out: string[] = []
  for (const token of new MarkdownIt({ html: true }).parseInline(markdown, {})[0].children ?? []) {
    const name = names[token.type.replace(/_(?:open|close)$/u, "")]
    if (token.nesting === 1) active.push(name)
    else if (token.nesting === -1) active.splice(active.lastIndexOf(name), 1)
    else if (token.type.startsWith("text"))
      for (const char of token.content)
        if (!/\s/u.test(char)) out.push([char, ...[...active].sort()].join(" "))
  }
  return out
}
const expectedElsewhere = (doc: PMNode) =>
  characters(doc)
    .filter((entry) => !/^\s/u.test(entry))
    .map((entry) => {
      const [char, ...marks] = entry.split(" ")
      return [
        char,
        ...marks
          .filter((name) => !/^(?:amby|highlight)/u.test(name))
          .map((name) => name.replace(/^link.*/u, "link"))
          .sort(),
      ].join(" ")
    })

describe("text with underline or colour keeps its other marks", () => {
  it.each([
    ["link + underline", [link, underline], "[<u>text</u>](https://example.com/a)"],
    [
      "link + colour",
      [link, colour],
      '[<span style="color:#ff0000">text</span>](https://example.com/a)',
    ],
    ["bold + underline", [mark("bold"), underline], "**<u>text</u>**"],
    ["italic + colour", [mark("italic"), colour], '*<span style="color:#ff0000">text</span>*'],
    ["strike + underline", [mark("strike"), underline], "~~<u>text</u>~~"],
    ["highlight + underline", [mark("highlight"), underline], "==<u>text</u>=="],
  ])("%s", (_name, marks, written) => {
    const doc = paragraph(["see "], ["text", ...marks], [" here"])
    expect(docToNormalizedMarkdown(doc)).toBe(`see ${written} here`)
    expect(characters(parseMarkdown(`see ${written} here`))).toEqual(characters(doc))
  })

  it("writes emphasis inside the tag where Markdown would not read it outside", () => {
    const doc = paragraph(["un"], ["bold", mark("bold"), underline], ["ed"])
    expect(docToNormalizedMarkdown(doc)).toBe("un<u>**bold**</u>ed")
  })

  it("survives every combination of marks and neighbours, here and in another reader", () => {
    const emphasis = ["bold", "italic", "strike", "highlight"].map((name) => mark(name))
    const sets = Array.from({ length: 16 }, (_, bits) =>
      emphasis.filter((_m, i) => bits & (1 << i)),
    )
    const lost: string[] = []
    for (const [before, after] of [
      ["a", "c"],
      ["a ", " c"],
      ["(", ")"],
    ])
      for (const text of ["b", "b ", " b", "x y"])
        for (const set of sets)
          for (const style of [[underline], [colour], [colour, underline]])
            for (const linked of [[], [link]])
              for (const left of [[], [emphasis[0]], [link]]) {
                const own = [...set, ...style, ...linked]
                const doc = paragraph([before, ...left], [text, ...own], [after])
                const markdown = docToNormalizedMarkdown(doc)
                const reread = parseMarkdown(markdown)
                if (
                  characters(reread).join("|") !== characters(doc).join("|") ||
                  docToNormalizedMarkdown(reread) !== markdown ||
                  seenElsewhere(markdown.replace(/==/gu, "")).join("|") !==
                    expectedElsewhere(doc).join("|")
                )
                  lost.push(markdown)
              }
    expect(lost).toEqual([])
  })

  it("keeps styled neighbours apart", () => {
    const [bold, italic] = [mark("bold"), mark("italic")]
    for (const doc of [
      paragraph(["a", bold, underline], ["b", italic, underline]),
      paragraph(["a", bold, underline], ["b", bold, colour], ["c"]),
      paragraph(["a", bold], ["b", italic, underline], ["c", bold]),
      paragraph(["a", bold, italic, underline], ["b", bold, underline]),
    ])
      expect(characters(parseMarkdown(docToNormalizedMarkdown(doc)))).toEqual(characters(doc))
  })

  it("keeps literal characters literal", () => {
    for (const text of ["**x**", "*x*", "~~x~~", "2*3*4", "&#42;", "a & <b>", "x]y["])
      for (const marks of [[underline], [mark("bold"), underline], [link, underline]]) {
        const doc = paragraph(["n"], [text, ...marks], ["n"])
        expect(characters(parseMarkdown(docToNormalizedMarkdown(doc))), text).toEqual(
          characters(doc),
        )
      }
  })
})

// Card 43wzmn: `a**"b"**c` is not emphasis in Markdown, so the mark was lost on save.
describe("emphasis between a letter and punctuation", () => {
  it.each([
    ['"b"', "a", "c", '&#97;**"b"**&#99;'],
    ["(b", "a", "c", "&#97;**(b**c"],
    ["b)", "a", "c", "a**b)**&#99;"],
    ["b", "a", "c", "a**b**c"],
    ['"b"', "a ", " c", 'a **"b"** c'],
    ['"b"', "(", ")", '(**"b"**)'],
    ["「b」", "は", "で", "&#12399;**「b」**&#12391;"],
    ['"b"', "𝒶", "𝒷", '&#119990;**"b"**&#119991;'],
  ])("bold %s between %s and %s", (text, before, after, written) => {
    const doc = paragraph([before], [text, mark("bold")], [after])
    expect(docToNormalizedMarkdown(doc)).toBe(written)
    expect(characters(parseMarkdown(written))).toEqual(characters(doc))
    expect(seenElsewhere(written)).toEqual(expectedElsewhere(doc))
    expect(docToNormalizedMarkdown(parseMarkdown(written))).toBe(written)
  })

  it("survives every combination of marks, punctuation and links", () => {
    const emphasis = ["bold", "italic", "strike", "highlight"].map((name) => mark(name))
    const under = [
      schema.marks.bold.create({ markdownMarkup: "__" }),
      schema.marks.italic.create({ markdownMarkup: "_" }),
    ]
    const sets = [
      ...Array.from({ length: 15 }, (_, bits) => emphasis.filter((_m, i) => (bits + 1) & (1 << i))),
      [under[0]],
      [under[1]],
    ]
    const lost: string[] = []
    for (const [before, after] of [
      ["a", "c"],
      ["a", " c"],
      ["a ", "c"],
      ["é", "7"],
      ["*", "*"],
      ["$x$", "$y$"],
    ])
      for (const text of ["b", '"b"', "(b", "b.", "«b»", "*b*", "b & c;", "$x$", "`"])
        for (const set of sets)
          for (const linked of [[], [link]])
            for (const wrap of ["paragraph", "heading"]) {
              const inline = paragraph([before], [text, ...set, ...linked], [after]).child(0)
              const doc = schema.nodes.doc.create(null, [
                schema.nodes.paragraph.create(null, schema.text("first")),
                schema.nodes[wrap].create(null, inline.content),
              ])
              const markdown = docToNormalizedMarkdown(doc)
              const reread = parseMarkdown(markdown)
              if (
                characters(reread).join("|") !== characters(doc).join("|") ||
                docToNormalizedMarkdown(reread) !== markdown
              )
                lost.push(markdown)
            }
    expect(lost).toEqual([])
  })

  it("does not rewrite addresses and tags", () => {
    for (const before of ["https://example.com/a", "#tag", "me@example.com"]) {
      const doc = paragraph([before], ['"b"', mark("bold")])
      expect(docToNormalizedMarkdown(doc).startsWith(before)).toBe(true)
    }
  })

  it("works in a list, a quote and a table cell", () => {
    for (const source of [
      '- &#97;**"b"**&#99;',
      '> &#97;**"b"**&#99;',
      '| h |\n| --- |\n| &#97;**"b"**&#99; |',
    ]) {
      const doc = parseMarkdown(source)
      expect(docToNormalizedMarkdown(doc).trim()).toBe(source)
    }
  })
})

describe("notes that already hold these forms", () => {
  it.each([
    "<u>**text**</u>",
    "**<u>text</u>**",
    "[<u>text</u>](https://example.com/a)",
    "<u>[text](https://example.com/a)</u>",
    "<u>2*3*4 and **part** of it</u>",
    "==<u>text</u>==",
  ])("%s stays editable and unedited bytes stay", (source) => {
    const note = `${source}\n\nnext\n`
    const doc = parseMarkdown(note)
    expect(doc.child(0).type.name).toBe("paragraph")
    expect(composeMarkdown(doc).markdown.trimEnd()).toBe(note.trimEnd())
  })
})
