// @vitest-environment happy-dom
import { Editor, Extension, type Extensions } from "@tiptap/core"
import { Fragment, Slice } from "@tiptap/pm/model"
import { Plugin } from "@tiptap/pm/state"
import { afterEach, describe, expect, it } from "vitest"
import "@/lib/i18n"
import sharedCompatibilityCorpus from "../../../../tests/fixtures/markdown-compatibility.json"
import livePreviewSafeFixture from "./fixtures/live-preview-safe.md?raw"
import malformedFrontmatterFixture from "./fixtures/malformed-frontmatter.md?raw"
import obsidianCompatFixture from "./fixtures/obsidian-compat.md?raw"
import transclusionSecurityFixture from "./fixtures/transclusion-preview-security.md?raw"
import {
  docToMarkdown,
  docToNormalizedMarkdown,
  editorSchema,
  markdownToDoc,
  restoreSourceFormatting,
  roundTripCheck,
} from "./markdown"
import { buildExtensions } from "./extensions"
import { sameDocument } from "./markdown-block-source"
import { markdownMeaning } from "./markdown-meaning"

const parse = (markdown: string) => editorSchema.nodeFromJSON(markdownToDoc(markdown))
/** What a save without a single edit writes. */
const reopened = (markdown: string) =>
  restoreSourceFormatting(docToMarkdown(parse(markdown)), markdown)

// The invariant of Live Preview: a note that is admitted and saved without an edit is
// the same file, byte for byte. A note that cannot promise it is not admitted.
function expectUntouchedSaveKeepsBytes(markdown: string, label = JSON.stringify(markdown)) {
  const check = roundTripCheck(markdown)
  if (check.ok) expect(reopened(markdown), label).toBe(markdown)
  return check.ok
}

function expectLive(markdown: string) {
  expect(roundTripCheck(markdown), JSON.stringify(markdown)).toEqual({ ok: true, result: markdown })
  expect(reopened(markdown)).toBe(markdown)
}

/** Forms the editor reads but writes differently: they open in Live and keep their bytes. */
const AUDIT_CASES: Array<[string, string]> = [
  ["an escaped list marker", "1\\. not a list\n\n\\- not a bullet either"],
  ["italic around a bold word and more", "The verb is ***alkaa**.* In red."],
  ["bold that ends before the italic around it", "***a** … **a** → **oi*** pattern"],
  ["bold nested in bold", "**O **mp** ele! O **mm** elkaa!**"],
  ["italic nested in italic", "*a *b* c*"],
  ["a space before a soft line break", "first line \nsecond line"],
  ["a sparse bullet list", "- one\n\n- two\n\n- three"],
  ["a sparse ordered list", "1. one\n\n2. two"],
  ["a list nested with a tab", "- parent\n\t- child\n\t- second child"],
  ["a list nested with four spaces", "- parent\n    - child"],
  ["a spaced horizontal rule", "before\n\n* * *\n\nafter"],
  ["an underscore horizontal rule", "before\n\n___\n\nafter"],
  ["a setext heading", "Title\n=====\n\nSubtitle\n--------\n\ntext"],
  ["a heading with a closing sequence", "## Title ##\n\ntext"],
  ["a lowercase callout", "> [!tip] Title\n> body"],
  ["a table with uneven cells", "| a | b |\n|---|:-:|\n| 1 |   2 |\n|long cell|x|"],
  ["a table with a short aligned delimiter", "| a | b |\n|:-|-:|\n| 1\\|2 | x |"],
  [
    "blocks without a blank line between them",
    "# Heading\ntext\n- one\n- two\n> quote\n```\ncode\n```\ntail",
  ],
  ["the `)` list delimiter", "1) one\n2) two"],
  ["an ordered list numbered with ones", "1. one\n1. two\n1. three"],
  ["an indented code block", "text\n\n    code line\n    second\n\ntail"],
  ["a tilde fence", "~~~\ncode\n~~~"],
  ["mixed emphasis markers", "***both*** and __strong__ and _em_"],
  ["an autolink", "See <https://example.com/a>."],
  ["a hard break written with spaces", "first  \nsecond"],
  ["character references", "&copy; 2026 &amp; &#42;"],
  ["a paragraph that starts with spaces", "   indented text\n\nnext"],
  ["a link title with spare spaces", '[text](http://a.b  "Title")'],
  ["a link title with a reference inside", '[text](http://a.b "a &quot;b&quot;")'],
  ["a link address in angle brackets", '[text](<http://a.b> "Title")'],
  ["an image title in single quotes", "![alt](assets/a.png 'Image title')"],
  ["an image title in parentheses", "![alt](assets/a.png (Image title))"],
  ["a line of spaces between blocks", "first\n   \nsecond\n\t\nthird"],
  ["several blank lines and odd forms together", "Title\n===\n\n\n* a\n\n* b\n\n\n\n1\\. x  \ny"],
  ["Windows line endings", "Title\r\n===\r\n\r\n* a\r\n\r\n* b\r\n"],
  ["leading and trailing blank lines", "\n\n* * *\n\ntext \nmore\n\n\n"],
]

/** Notes that must stay in Source: something in them would be lost by rebuilding a block. */
const SOURCE_ONLY: Array<[string, string]> = [
  ["a link definition between blocks", "Read [a][b].\n\n[b]: http://a.b\n\nMore text."],
  ["a link definition at the end", "Read [a][b].\n\n[b]: http://a.b"],
  ["a link definition at the start", "[b]: http://a.b\n\nRead [a][b]."],
  ["a link definition nothing refers to", "Text.\n\n[unused]: http://a.b\n\nMore."],
  ["a link definition inside a quote", "> Read [a][b].\n>\n> [b]: http://a.b"],
  ["a link definition inside a list item", "- Read [a][b].\n\n  [b]: http://a.b"],
]

/**
 * Blocks the editor cannot rewrite without changing them. The note opens in Live with
 * such a block shown as its own source text; everything else stays editable.
 */
const KEPT_AS_SOURCE: Array<[string, string, string]> = [
  [
    "a code fence with more than a language",
    'Before.\n\n```js title="example.js"\ncode\n```\n\nAfter.',
    '```js title="example.js"\ncode\n```',
  ],
  [
    "a link title on two lines",
    'Before.\n\n[text](http://a.b "line one\nline two")\n\nAfter.',
    '[text](http://a.b "line one\nline two")',
  ],
]

describe("a save without edits keeps the file", () => {
  it.each(AUDIT_CASES)("opens in Live and keeps the bytes of %s", (_name, markdown) => {
    expectLive(markdown)
  })

  it.each(SOURCE_ONLY)("keeps a note in Source: %s", (_name, markdown) => {
    expect(roundTripCheck(markdown).ok).toBe(false)
  })

  it.each(KEPT_AS_SOURCE)(
    "opens in Live and keeps %s as its source text",
    (_name, markdown, unsafe) => {
      expectLive(markdown)
      const doc = parse(markdown)
      const kept: string[] = []
      doc.forEach((block) => {
        if (block.type.name === "opaqueMarkdownBlock") kept.push(block.attrs.value as string)
      })
      expect(kept).toEqual([unsafe])

      // Editing a neighbour rewrites the neighbour alone: the block is written as it was.
      const first = doc.child(0)
      const edited = doc.replace(
        1,
        1 + first.content.size,
        new Slice(Fragment.from(editorSchema.text("Changed.")), 0, 0),
      )
      expect(docToMarkdown(edited)).toBe(markdown.replace("Before.", "Changed."))
      // What was written is read the same way again.
      expect(roundTripCheck(docToMarkdown(edited)).ok).toBe(true)
    },
  )

  // Marks that start together are opened in the order of how far they reach, so the
  // editor's own form of nested emphasis reads back as the same text.
  it.each([
    ["The verb is ***alkaa**.* In red.", "The verb is ***alkaa**.* In red."],
    ["*it **both** it* and **bold *both* bold**", "*it **both** it* and **bold *both* bold**"],
    ["~~**a** b~~ *c **d***", "~~**a** b~~ *c **d***"],
    // Nested bold is bold: every reader shows the whole stretch bold, and so does Live.
    ["**O **mp** ele! O **mm** elkaa!**", "**O mp ele! O mm elkaa!**"],
    ["**a *b **c** d* e**", "**a *b c d* e**"],
  ])("writes %s in its own form as %s", (markdown, own) => {
    const doc = parse(markdown)
    expect(doc.child(0).type.name).toBe("paragraph")
    expect(docToNormalizedMarkdown(doc)).toBe(own)
    expect(sameDocument(parse(own), doc)).toBe(true)
    expect(markdownMeaning(own).content).toBe(markdownMeaning(markdown).content)
  })

  it("holds for every fixture", () => {
    expect(expectUntouchedSaveKeepsBytes(livePreviewSafeFixture)).toBe(true)
    expect(expectUntouchedSaveKeepsBytes(transclusionSecurityFixture)).toBeTypeOf("boolean")
    // The Obsidian fixture has footnotes. Its body opens in Live with those blocks kept as
    // source text; with the frontmatter left in (never the editor's input) it is refused.
    expect(expectUntouchedSaveKeepsBytes(obsidianCompatFixture)).toBe(false)
    const body = obsidianCompatFixture.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/u, "")
    expect(expectUntouchedSaveKeepsBytes(body)).toBe(true)
    expect(expectUntouchedSaveKeepsBytes(malformedFrontmatterFixture)).toBeTypeOf("boolean")
  })

  it("holds for the shared indexing corpus", () => {
    for (const fixture of sharedCompatibilityCorpus) {
      expectUntouchedSaveKeepsBytes(fixture.markdown, fixture.name)
    }
  })

  it("holds for a generated corpus of clean and odd blocks", () => {
    const blocks = [
      ...AUDIT_CASES.map(([, markdown]) => markdown).filter((markdown) => !markdown.includes("\r")),
      "# Heading",
      "Plain text with **bold** and `code`.",
      "- first\n- second",
      "- [ ] todo\n- [x] done",
      "> quoted text",
      "See [[Target#Heading|alias]] and #topic.",
      "```unknown\nvalue\n```",
      "> [!TIP]+ Expanded\n> Helpful text.",
      "<details>\n<summary>More</summary>\ncontent\n</details>",
      "<!-- amby:columns -->\n\n<!-- amby:column -->\n\nleft\n\n<!-- amby:column -->\n\nright\n\n<!-- /amby:columns -->",
      "Text.[^1]",
      "[ref]: http://a.b",
    ]
    const separators = ["\n\n", "\n\n", "\n\n\n", "\n"]
    let seed = 0x5eeda11
    const next = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed
    }
    let admitted = 0
    for (let index = 0; index < 400; index++) {
      const count = (next() % 5) + 1
      let document = ""
      for (let block = 0; block < count; block++) {
        if (block) document += separators[next() % separators.length]
        document += blocks[next() % blocks.length]
      }
      if (
        expectUntouchedSaveKeepsBytes(document, `document ${index}: ${JSON.stringify(document)}`)
      ) {
        admitted++
        // What the editor would write if every block were rebuilt reads back as the same
        // document, so no later edit can change the meaning of a block it rewrites.
        const normalized = docToNormalizedMarkdown(parse(document))
        expect(roundTripCheck(normalized).ok, `document ${index}`).toBe(true)
      }
    }
    expect(admitted).toBeGreaterThan(100)
  })
})

describe("what a rewritten block keeps", () => {
  // The parser reads these, the serializer spells them its own way; nothing may be lost
  // on the way. (A link title once was: the parser dropped it while reading.)
  it.each([
    [
      "an image title in single quotes",
      "![alt](a.png 'Image title')",
      '![alt](a.png "Image title")',
    ],
    [
      "an image title in parentheses",
      "![alt](a.png (It's a title))",
      '![alt](a.png "It\'s a title")',
    ],
    [
      "the alignment of a short table delimiter",
      "| a | b |\n|:-|-:|\n| 1\\|2 | x |",
      "| a | b |\n| :--- | ---: |\n| 1\\|2 | x |",
    ],
    ["the language of a tilde fence", "~~~python\nprint()\n~~~", "```python\nprint()\n```"],
    ["the number an ordered list starts at", "7) seven\n8) eight", "7. seven\n8. eight"],
    ["the level of a setext heading", "Title\n-----", "## Title"],
    ["a hard break written with spaces", "first  \nsecond", "first\\\nsecond"],
    [
      "the address of an autolink",
      "<https://example.com/a>",
      "[https://example.com/a](https://example.com/a)",
    ],
  ])("keeps %s", (_name, source, rewritten) => {
    expectLive(source)
    expect(docToNormalizedMarkdown(parse(source)).replace(/\n+$/u, "")).toBe(rewritten)
    expectLive(rewritten)
  })
})

describe("an edit rewrites only the block it touches", () => {
  const editors: Editor[] = []
  afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()))

  const SOURCE = [
    "Title",
    "=====",
    "",
    "1\\. first paragraph ",
    "of two lines",
    "",
    "",
    "* one",
    "",
    "* two",
    "",
    "* * *",
    "middle paragraph",
    "",
    "| a | b |",
    "|---|:-:|",
    "| 1 |   2 |",
    "",
    "last paragraph",
  ].join("\n")

  // The same extension list the application builds, so every plugin that appends its own
  // transactions (indent, block anchors, table fixes, ...) takes part in the invariants.
  // Nothing is replaced: the editor is mounted on a detached element under happy-dom.
  function open(markdown: string, extra: Extensions = []) {
    expect(roundTripCheck(markdown).ok).toBe(true)
    const editor = new Editor({
      element: document.createElement("div"),
      extensions: [
        ...buildExtensions({ placeholder: "Start", callbacks: { current: {} as never } }),
        ...extra,
      ],
      content: markdownToDoc(markdown),
    })
    editors.push(editor)
    return editor
  }
  const saved = (editor: Editor, original = SOURCE) =>
    restoreSourceFormatting(docToMarkdown(editor.state.doc), original)
  /** Position inside the text of the top-level block that contains `text`. */
  function positionOf(editor: Editor, text: string): number {
    let found = -1
    editor.state.doc.descendants((node, pos) => {
      if (found < 0 && node.isText && node.text?.includes(text)) {
        found = pos + node.text.indexOf(text)
      }
    })
    expect(found).toBeGreaterThan(0)
    return found
  }
  function blockAt(editor: Editor, text: string) {
    const $pos = editor.state.doc.resolve(positionOf(editor, text))
    return { from: $pos.before(1), to: $pos.after(1), node: $pos.node(1) }
  }

  it("writes nothing new when nothing was edited", () => {
    expect(saved(open(SOURCE))).toBe(SOURCE)
  })

  it("renders highlights and keeps untouched source while rewriting an edited highlight", () => {
    const source = "   Keep ==x==  \r\n\r\nEdit ==y==.\r\n"
    const editor = open(source)
    expect([...editor.view.dom.querySelectorAll("mark")].map((mark) => mark.textContent)).toEqual([
      "x",
      "y",
    ])
    expect(saved(editor, source)).toBe(source)
    const pos = positionOf(editor, "y")
    editor.view.dispatch(editor.state.tr.insertText("yes", pos, pos + 1))
    expect(saved(editor, source)).toBe(source.replace("==y==", "==yes=="))
  })

  it("toggles highlight on the selection with Mod-Shift-H", () => {
    const editor = open("Select this.")
    editor.commands.setTextSelection({ from: 8, to: 12 })
    editor.commands.keyboardShortcut("Mod-Shift-h")
    expect(saved(editor, "Select this.")).toBe("Select ==this==.")
    editor.commands.keyboardShortcut("Mod-Shift-h")
    expect(saved(editor, "Select this.")).toBe("Select this.")
  })

  it("rewrites the edited paragraph and nothing else", () => {
    const editor = open(SOURCE)
    editor.view.dispatch(editor.state.tr.insertText("!", positionOf(editor, "middle") + 6))
    // The paragraph stood right under the rule; a rewritten block gets the usual blank line.
    expect(saved(editor)).toBe(
      SOURCE.replace("* * *\nmiddle paragraph", "* * *\n\nmiddle! paragraph"),
    )
  })

  const MIDDLE_EDITED = SOURCE.replace("* * *\nmiddle paragraph", "* * *\n\nmiddle! paragraph")

  // Proof that the invariants above can fail: a plugin that appends a transaction touching
  // a neighbouring block must turn them red. Without it a future plugin could leak an edit
  // into another block and every test here would stay green.
  it("catches a plugin that rewrites another block in its own transaction", () => {
    const leak = Extension.create({
      name: "testNeighbourLeak",
      addProseMirrorPlugins: () => [
        new Plugin({
          appendTransaction: (transactions, _old, state) => {
            if (!transactions.some((tr) => tr.docChanged)) return null
            const last = state.doc.lastChild
            if (!last || last.textContent.endsWith("?")) return null
            return state.tr.insertText("?", state.doc.content.size - 1)
          },
        }),
      ],
    })
    const editor = open(SOURCE, [leak])
    editor.view.dispatch(editor.state.tr.insertText("!", positionOf(editor, "middle") + 6))
    expect(editor.state.doc.lastChild?.textContent).toBe("last paragraph?")
    expect(() => expect(saved(editor)).toBe(MIDDLE_EDITED)).toThrow()
    expect(saved(editor)).toContain("last paragraph?")
  })

  it("keeps every other block's bytes whichever block is edited", () => {
    const blocks = ["Title", "first paragraph", "one", "middle", "a", "last paragraph"]
    for (const text of blocks) {
      const editor = open(SOURCE)
      const before = blockAt(editor, text)
      const original = before.node
      editor.view.dispatch(editor.state.tr.insertText("!", positionOf(editor, text) + 1))
      const markdown = saved(editor)
      const doc = parse(markdown)
      expect(doc.childCount, text).toBe(parse(SOURCE).childCount)
      const index = editor.state.doc.resolve(before.from + 1).index(0)
      // Every block except the edited one is still the one that was read.
      parse(SOURCE).forEach((node, _offset, i) => {
        if (i === index) return
        // The link to the previous block's hash legitimately follows an edit before it.
        const bytes = (block: typeof node) => [block.attrs.markdownBlockSource, block.textContent]
        expect(bytes(doc.child(i)), `${text}: block ${i}`).toEqual(bytes(node))
      })
      expect(original.eq(doc.child(index)), text).toBe(false)
    }
  })

  it("rewrites an edited block in the form the editor writes", () => {
    const editor = open(SOURCE)
    editor.view.dispatch(editor.state.tr.insertText("!", positionOf(editor, "one") + 3))
    // The sparse `*` list becomes the editor's own tight form; its neighbours stay.
    expect(saved(editor)).toBe(SOURCE.replace("* one\n\n* two", "* one!\n* two"))
  })

  it("gives the original bytes back after undo", () => {
    const editor = open(SOURCE)
    editor.view.dispatch(editor.state.tr.insertText("!", positionOf(editor, "one") + 3))
    expect(saved(editor)).not.toBe(SOURCE)
    editor.commands.undo()
    expect(saved(editor)).toBe(SOURCE)
  })

  it("gives the original bytes back when the edit is typed away", () => {
    const editor = open(SOURCE)
    const at = positionOf(editor, "Title") + 5
    editor.view.dispatch(editor.state.tr.insertText("!", at))
    expect(saved(editor)).toBe(SOURCE.replace("Title\n=====", "# Title!"))
    editor.view.dispatch(editor.state.tr.delete(at, at + 1))
    expect(saved(editor)).toBe(SOURCE)
  })

  it("removes a deleted block and keeps the others", () => {
    const editor = open(SOURCE)
    const { from, to } = blockAt(editor, "middle")
    editor.view.dispatch(editor.state.tr.delete(from, to))
    expect(saved(editor)).toBe(SOURCE.replace("* * *\nmiddle paragraph\n", "* * *\n"))
  })

  it("moves a block with its bytes", () => {
    const editor = open(SOURCE)
    const { from, to, node } = blockAt(editor, "one")
    const tr = editor.state.tr.delete(from, to)
    tr.insert(tr.doc.content.size, node)
    editor.view.dispatch(tr)
    const markdown = saved(editor)
    expect(markdown.endsWith("last paragraph\n\n* one\n\n* two")).toBe(true)
    expect(markdown).toContain("Title\n=====\n\n1\\. first paragraph \nof two lines\n")
    expect(markdown).toContain("| a | b |\n|---|:-:|\n| 1 |   2 |\n\nlast paragraph")
    expect(parse(markdown).textContent).toBe(editor.state.doc.textContent)
  })

  it("duplicates a block with its bytes", () => {
    const editor = open(SOURCE)
    const { to, node } = blockAt(editor, "b")
    expect(node.type.name).toBe("table")
    editor.view.dispatch(editor.state.tr.insert(to, node))
    const table = "| a | b |\n|---|:-:|\n| 1 |   2 |"
    expect(saved(editor)).toBe(SOURCE.replace(table, `${table}\n\n${table}`))
  })

  it("rewrites both halves of a paragraph that was split", () => {
    const editor = open(SOURCE)
    editor.commands.setTextSelection(positionOf(editor, "of two"))
    editor.commands.splitBlock()
    const markdown = saved(editor)
    expect(markdown).toContain("Title\n=====\n\n")
    expect(markdown).toContain("* one\n\n* two\n\n* * *\nmiddle paragraph")
    expect(parse(markdown).childCount).toBe(parse(SOURCE).childCount + 1)
  })

  it("keeps the bytes of a note the editor reloads through JSON", () => {
    const editor = open(SOURCE)
    editor.commands.setContent(editor.getJSON(), { emitUpdate: false })
    expect(saved(editor)).toBe(SOURCE)
  })

  // A block kept as source must not change what its neighbours mean. When it would,
  // the whole note is written in the editor's own form instead.
  it("never lets kept source swallow a block typed after it", () => {
    const source = "text\n\n```\nunterminated code"
    const editor = open(source)
    const end = editor.state.doc.content.size
    editor.view.dispatch(
      editor.state.tr.insert(
        end,
        editor.schema.nodes.paragraph.create(null, editor.schema.text("new")),
      ),
    )
    const markdown = saved(editor, source)
    expect(markdown).toBe("text\n\n```\nunterminated code\n```\n\nnew")
    expect(parse(markdown).lastChild?.type.name).toBe("paragraph")
    expect(parse(markdown).lastChild?.textContent).toBe("new")
  })

  it("never lets a moved block join the list before it", () => {
    const source = "- item\n\ntail\n\n   indented paragraph"
    const editor = open(source)
    const { from, to } = blockAt(editor, "tail")
    editor.view.dispatch(editor.state.tr.delete(from, to))
    const markdown = saved(editor, source)
    const doc = parse(markdown)
    expect(doc.childCount).toBe(2)
    expect(doc.child(1).type.name).toBe("paragraph")
  })

  it("keeps large LF and CRLF+BOM notes byte-identical, with and without footnotes", () => {
    const make = (footnotes: boolean) =>
      Array.from({ length: 1_000 }, (_, index) => `Paragraph ${index} with **bold** and text.`)
        .concat(footnotes ? ["Reference [^audit].", "[^audit]: kept footnote text"] : [])
        .join("\n\n")
    for (const footnotes of [false, true]) {
      const lf = make(footnotes)
      for (const source of [lf, `\uFEFF${lf.replace(/\n/g, "\r\n")}`]) {
        expect(restoreSourceFormatting(docToMarkdown(parse(source)), source)).toBe(source)
      }
    }
  })

  it("keeps the existing output when one block of a large note is edited", () => {
    const source = Array.from(
      { length: 1_000 },
      (_, index) => `Paragraph ${index} with **bold** and text.`,
    ).join("\n\n")
    const doc = parse(source)
    let position = 0
    for (let block = 0; block < 517; block++) position += doc.child(block).nodeSize
    const edited = doc.replace(
      position + 1,
      position + 1,
      new Slice(Fragment.from(editorSchema.text("!")), 0, 0),
    )
    expect(docToMarkdown(edited)).toBe(source.replace("Paragraph 517", "!Paragraph 517"))
  })
})

it("isolates large admitted documents and never reuses a different body", () => {
  const body = "# Original\n\n" + "a **line**\n\n".repeat(3000)
  expect(roundTripCheck(body).ok).toBe(true)
  const first = markdownToDoc(body)
  const heading = (first.content as { attrs: { level: number } }[])[0]
  heading.attrs.level = 3
  const reopened = editorSchema.nodeFromJSON(markdownToDoc(body))
  expect(reopened.child(0).attrs.level).toBe(1)
  expect(restoreSourceFormatting(docToMarkdown(reopened), body)).toBe(body)
  const edited = body.replace("Original", "Modified")
  expect(restoreSourceFormatting(docToMarkdown(parse(edited)), edited)).toBe(edited)
})
