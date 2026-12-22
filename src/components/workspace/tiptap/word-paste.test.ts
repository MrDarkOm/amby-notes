// @vitest-environment happy-dom
import { Editor } from "@tiptap/core"
import { afterEach, describe, expect, it } from "vitest"

import { WORD_STRUCTURE, wordHeading, wordItem } from "./fixtures/word-structure"
import { wordText } from "./fixtures/word-pictures"
import { docToMarkdown, markdownToDoc } from "./markdown"
import { editorSchema, schemaExtensions } from "./schema"
import { restoreWordStructure, WordPaste } from "./word-paste"

const editors: Editor[] = []

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy()
  document.body.replaceChildren()
})

/** The Markdown of an empty note after the HTML is pasted into it. */
function pasted(html: string): string {
  const element = document.body.appendChild(document.createElement("div"))
  const editor = new Editor({ element, extensions: [...schemaExtensions, WordPaste] })
  editors.push(editor)
  editor.view.pasteHTML(html)
  return docToMarkdown(editor.state.doc).trimEnd()
}

const lines = (markdown: string) => markdown.split("\n").map((line) => line.trimEnd())

describe("headings pasted from Word", () => {
  it("keep their level and are not made bold", () => {
    expect(lines(pasted(wordHeading(1, "Title") + wordHeading(3, "Deeper")))).toEqual([
      "# Title",
      "",
      "### Deeper",
    ])
  })

  it("stop at the sixth level", () => {
    expect(pasted(wordHeading(9, "Far"))).toBe("###### Far")
  })
})

describe("lists pasted from Word", () => {
  it("are one list with its nested items, under their headings", () => {
    const out = pasted(WORD_STRUCTURE)
    expect(out).toContain("# Title")
    expect(out).toContain("## Part")
    expect(out).toMatch(
      /^- one *\n- two *\n {2}- inner *\n- three *\n\n+1\. first *\n2\. second *$/mu,
    )
  })

  it("nest a numbered list in a bullet and come back out of it", () => {
    const out = pasted(
      wordItem({ text: "a" }) +
        wordItem({ text: "b", level: 2, ordered: true }) +
        wordItem({ text: "c", level: 3 }) +
        wordItem({ text: "d", position: 2 }),
    )
    expect(out).toMatch(/^- a *\n {2}1\. b *\n {5}- c *\n- d *$/u)
  })

  it("do not split when a level is skipped", () => {
    const out = pasted(
      wordItem({ text: "a" }) +
        wordItem({ text: "b", level: 3 }) +
        wordItem({ text: "c", level: 2 }),
    )
    expect(out).toMatch(/^- a *\n {2}- b *\n {2}- c *$/u)
  })

  it("go on counting after a paragraph between them", () => {
    const out = pasted(
      wordItem({ text: "a", ordered: true }) +
        wordText("between") +
        wordItem({ text: "b", ordered: true, position: 2 }),
    )
    expect(out).toContain("2. b")
  })

  it("stay two lists when Word says they are two", () => {
    const html = restoreWordStructure(
      wordItem({ text: "a", list: 1 }) + wordItem({ text: "b", list: 7 }),
    )
    const body = new DOMParser().parseFromString(html, "text/html").body
    expect(body.querySelectorAll("ul")).toHaveLength(2)
  })
})

describe("what Word's markup does not explain", () => {
  it("is not dropped when a list wrapper holds something besides its items", () => {
    const odd = '<div class="ListContainerWrapper"><ul><li>a</li></ul><p>kept</p></div>'
    const out = pasted(wordItem({ text: "before" }) + odd + wordItem({ text: "after" }))
    for (const text of ["before", "a", "kept", "after"]) expect(out).toContain(text)
  })
})

describe("the pasted note", () => {
  it("reads back as it was written", () => {
    const out = pasted(WORD_STRUCTURE)
    const again = editorSchema.nodeFromJSON(markdownToDoc(out))
    expect(docToMarkdown(again).trimEnd()).toBe(out)
  })
})

describe("HTML from other programs", () => {
  it.each([
    "<h2><strong>Bold heading</strong></h2><ul><li>a</li></ul><ul><li>b</li></ul>",
    '<p role="heading" aria-level="2">A paragraph of a web page</p>',
    '<ul><li data-aria-level="2">a</li></ul>',
    "<meta charset='utf-8'><!--StartFragment--><p>x</p><!--EndFragment-->",
  ])("is passed on as it came: %s", (html) => {
    expect(restoreWordStructure(html)).toBe(html)
  })
})
