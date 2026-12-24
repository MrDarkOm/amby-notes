// @vitest-environment happy-dom
import { Editor } from "@tiptap/core"
import { afterEach, describe, expect, it } from "vitest"
import { docToMarkdown, markdownToDoc } from "./markdown"
import { addNotePageFromTemplate } from "./note-page-template"
import { notePagesKey, notePagesPlugin, setNotePages, type NotePagesLevel } from "./note-pages"
import { schemaExtensions } from "./schema"

let editor: Editor
function open(markdown: string, level: NotePagesLevel = "h1") {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: schemaExtensions,
    content: markdownToDoc(markdown),
  })
  editor.registerPlugin(notePagesPlugin(level))
  setNotePages(editor, true, 0)
}
afterEach(() => editor.destroy())
const text = () => docToMarkdown(editor.state.doc)
const titles = () => notePagesKey.getState(editor.state)!.pages.map((page) => page.title)

const NOTE = "Intro\n\n# Plan\n\n*  odd   bullet\n\n# Plan\n\nsecond\n"

describe("a page from a template", () => {
  it("goes after the last page, keeps the rest byte for byte and is one undo step", () => {
    open(NOTE)
    const before = text()
    expect(addNotePageFromTemplate(editor, " Plan ", "# Plan\n\n- [ ] one\n\n## Notes\n")).toBe(
      true,
    )
    // The same name does not replace or merge with a page that has it.
    expect(titles()).toEqual([null, "Plan", "Plan", "Plan"])
    expect(notePagesKey.getState(editor.state)!.active).toBe(3)
    expect(text().trimEnd()).toBe(`${before.trimEnd()}\n\n# Plan\n\n- [ ] one\n\n## Notes`)
    editor.commands.undo()
    expect(text()).toBe(before)
  })

  it("is one page even when the template has headings of the page level", () => {
    open(NOTE)
    expect(
      addNotePageFromTemplate(editor, "Week", "# Goals\n\na\n\n## Detail\n\n# Results\n\nb\n"),
    ).toBe(true)
    expect(titles()).toEqual([null, "Plan", "Plan", "Week"])
    expect(text()).toContain("# Week\n\n## Goals\n\na\n\n### Detail\n\n## Results\n\nb")
  })

  it("does not change the level that makes the pages of a dossier", () => {
    open("## Basics\n\nA\n\n## Traits\n\nB\n", "top")
    expect(addNotePageFromTemplate(editor, "Past", "# Past\n\n# Youth\n\nc\n")).toBe(true)
    expect(titles()).toEqual(["Basics", "Traits", "Past"])
    expect(text()).toContain("## Past\n\n### Youth")
  })

  it("keeps unknown Markdown of the template as it is written", () => {
    open(NOTE)
    const unknown = [
      "%% a comment %%",
      '<div class="x">\n  <b>raw</b>\n</div>',
      "*   star",
      "```dataview\nLIST FROM #a\n```",
      "> [!custom]- Title\n> text",
      "[[Parent#Plan|up]] and ![[Picture.png]]",
    ].join("\n\n")
    expect(addNotePageFromTemplate(editor, "Raw", `${unknown}\r\n`)).toBe(true)
    expect(text().trimEnd().endsWith(`# Raw\n\n${unknown}`)).toBe(true)
  })

  it("makes an empty page from an empty template and the first page of an empty note", () => {
    open("")
    expect(addNotePageFromTemplate(editor, "First", "# First\n")).toBe(true)
    expect(titles()).toEqual(["First"])
    expect(text().trimEnd()).toBe("# First")
  })

  it("changes nothing in a read-only note or without a name", () => {
    open(NOTE)
    const before = text()
    expect(addNotePageFromTemplate(editor, "  ", "text")).toBe(false)
    editor.setEditable(false)
    expect(addNotePageFromTemplate(editor, "Page", "text")).toBe(false)
    expect(text()).toBe(before)
  })
})
