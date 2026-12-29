// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from "vitest"
import { Editor } from "@tiptap/core"
import { undo, undoDepth } from "@tiptap/pm/history"
import { TextSelection } from "@tiptap/pm/state"

import { findOutlineSource } from "../outline/outline-registry"
import { markdownHeadings } from "../outline/markdown-headings"
import { FindInNote, setFindQuery, stepFind } from "./find-in-note"
import { docToMarkdown, markdownToDoc } from "./markdown"
import { notePagesPlugin, setNotePages } from "./note-pages"
import { schemaExtensions } from "./schema"
import {
  SectionFold,
  foldAtCaret,
  foldedPositions,
  openInsteadOfDeleting,
  toggleSectionFold,
} from "./section-fold"

let editor: Editor | null = null
afterEach(() => {
  editor?.destroy()
  editor = null
  document.body.innerHTML = ""
})

const NOTE = [
  "# One",
  "",
  "intro",
  "",
  "## Twin",
  "",
  "first *body*",
  "",
  "### Deep",
  "",
  "deep body",
  "",
  "## Twin",
  "",
  "second body",
  "",
  "<details>",
  "<summary>More <b>here</b></summary>",
  "",
  "hidden words",
  "",
  "</details>",
  "",
  "<details>",
  "<summary>Whole</summary>",
  "one block",
  "</details>",
  "",
  "# Last",
  "",
  "end",
  "",
].join("\n")

function mount(markdown = NOTE): Editor {
  const area = document.body.appendChild(document.createElement("div"))
  area.dataset.noteId = "n1"
  editor = new Editor({
    element: area.appendChild(document.createElement("div")),
    extensions: [...schemaExtensions, FindInNote, SectionFold],
    content: markdownToDoc(markdown),
  })
  return editor
}

/** Position of the nth top-level block whose text or HTML contains `text`. */
function at(target: Editor, text: string, nth = 0): number {
  const found: number[] = []
  target.state.doc.forEach((node, pos) => {
    if (`${node.textContent}${node.attrs.value ?? ""}`.includes(text)) found.push(pos)
  })
  expect(found.length).toBeGreaterThan(nth)
  return found[nth]!
}

const fold = (target: Editor, text: string, nth = 0) =>
  expect(toggleSectionFold(target.view, at(target, text, nth), true)).toBe(true)

const hidden = (target: Editor) =>
  Array.from(target.view.dom.querySelectorAll(":scope > .amby-fold-hidden"), (el) =>
    el.textContent?.trim(),
  )

const caret = (target: Editor, position: number) =>
  target.view.dispatch(
    target.state.tr.setSelection(TextSelection.create(target.state.doc, position)),
  )

describe("folding in Live Preview", () => {
  it.each([
    ["LF", NOTE],
    ["CRLF", NOTE.split("\n").join("\r\n")],
    ["BOM and CRLF", "\uFEFF" + NOTE.split("\n").join("\r\n")],
  ])("never changes a byte, folded or unfolded (%s)", (_, source) => {
    const target = mount(source)
    const before = docToMarkdown(target.state.doc)
    const doc = target.state.doc
    let updates = 0
    target.on("update", () => (updates += 1))
    fold(target, "Twin")
    fold(target, "<summary>More")
    fold(target, "Whole")
    // A BOM stays with the first line, which the file boundary normally takes off.
    fold(target, "Last")
    expect(target.state.doc).toBe(doc)
    expect(docToMarkdown(target.state.doc)).toBe(before)
    toggleSectionFold(target.view, at(target, "Last"), false)
    expect(docToMarkdown(target.state.doc)).toBe(before)
    expect(updates).toBe(0)
    expect(undoDepth(target.state)).toBe(0)
  })

  it("keeps the file's own bytes for a note without edits", () => {
    const target = mount()
    fold(target, "One")
    expect(docToMarkdown(target.state.doc)).toBe(NOTE.replace(/\n$/, ""))
  })

  it("hides up to the next heading of the same or a higher level", () => {
    const target = mount()
    fold(target, "Twin")
    expect(hidden(target)).toEqual(["first body", "Deep", "deep body"])
    toggleSectionFold(target.view, at(target, "Twin"), false)
    fold(target, "One")
    expect(hidden(target)).toContain("second body")
    expect(hidden(target)).not.toContain("Last")
  })

  it("hides a split <details> through its closing tag and summarises a whole one", () => {
    const target = mount()
    fold(target, "<summary>More")
    expect(hidden(target)).toEqual(["hidden words", "</details>"])
    fold(target, "Whole")
    const shown = target.view.dom.querySelectorAll(".amby-folded-source")
    expect(Array.from(shown, (el) => el.getAttribute("data-amby-summary"))).toEqual([
      "More here",
      "Whole",
    ])
  })

  it("offers no fold where there is nothing to hide or no closing tag", () => {
    const target = mount("# Empty\n\n# Next\n\ntext\n\n<details>\n\nnever closed")
    expect(toggleSectionFold(target.view, at(target, "Empty"), true)).toBe(false)
    expect(toggleSectionFold(target.view, at(target, "<details>"), true)).toBe(false)
  })

  it("keeps a fold through edits elsewhere and in the folded heading itself", () => {
    const target = mount()
    fold(target, "Twin")
    target.commands.insertContentAt(at(target, "Twin") + 1, "New ")
    target.commands.insertContentAt(at(target, "intro") + 1, "x")
    target.commands.insertContentAt(at(target, "second body") + 1, "y")
    expect(foldedPositions(target.state)).toEqual([at(target, "New Twin")])
    expect(hidden(target)).toEqual(["first body", "Deep", "deep body"])
  })

  it("opens when what it hides changes, also by formatting", () => {
    const target = mount()
    fold(target, "Twin")
    const from = at(target, "deep body") + 1
    target.view.dispatch(
      target.state.tr.addMark(from, from + 4, target.schema.marks.bold!.create()),
    )
    expect(foldedPositions(target.state)).toEqual([])
  })

  it("opens on undo of a change it hides", () => {
    const target = mount()
    target.commands.insertContentAt(at(target, "deep body") + 1, "z")
    caret(target, 1)
    fold(target, "Twin")
    expect(undo(target.state, target.view.dispatch)).toBe(true)
    expect(foldedPositions(target.state)).toEqual([])
  })

  it("opens when the caret or a search match lands inside", () => {
    const target = mount()
    fold(target, "Twin")
    caret(target, at(target, "deep body") + 2)
    expect(foldedPositions(target.state)).toEqual([])

    caret(target, 1)
    fold(target, "Twin")
    setFindQuery(target.view, "second")
    expect(foldedPositions(target.state)).toHaveLength(1)
    setFindQuery(target.view, "deep body")
    stepFind(target.view, 1)
    expect(foldedPositions(target.state)).toEqual([])
  })

  it("moves the caret to the heading when it folds around it", () => {
    const target = mount()
    caret(target, at(target, "deep body") + 3)
    expect(foldAtCaret(target.view, true)).toBe(true)
    // The nearest section first, then the one around it.
    expect(foldedPositions(target.state)).toEqual([at(target, "Deep")])
    expect(target.state.selection.$from.parent.textContent).toBe("Deep")
    expect(foldAtCaret(target.view, true)).toBe(true)
    expect(foldedPositions(target.state)).toContain(at(target, "Twin"))
    expect(foldAtCaret(target.view, false)).toBe(true)
  })

  it("shows the section instead of deleting what is not on screen", () => {
    const target = mount()
    const size = target.state.doc.content.size
    fold(target, "Twin")
    caret(target, at(target, "Twin", 1) + 1)
    expect(openInsteadOfDeleting(target.view, "back")).toBe(true)
    expect(foldedPositions(target.state)).toEqual([])
    expect(target.state.doc.content.size).toBe(size)

    fold(target, "Twin")
    caret(target, at(target, "Twin") + 5)
    expect(openInsteadOfDeleting(target.view, "forward")).toBe(true)
    expect(target.state.doc.content.size).toBe(size)
  })

  it("copies only the heading selected, and the whole section when the selection crosses it", () => {
    const target = mount()
    fold(target, "Twin")
    const start = at(target, "Twin")
    const select = (from: number, to: number) =>
      target.view.dispatch(
        target.state.tr.setSelection(TextSelection.create(target.state.doc, from, to)),
      )
    select(start + 1, start + 5)
    let copied = target.view.serializeForClipboard(target.state.selection.content()).text
    expect(copied).toContain("Twin")
    expect(copied).not.toContain("first")
    select(start + 1, at(target, "Twin", 1) + 3)
    expect(foldedPositions(target.state)).toHaveLength(1)
    copied = target.view.serializeForClipboard(target.state.selection.content()).text
    expect(copied).toContain("deep body")
  })

  it("deleting a folded heading's block leaves what it hid, now shown", () => {
    const target = mount()
    fold(target, "Twin")
    const start = at(target, "Twin")
    target.view.dispatch(
      target.state.tr.delete(start, start + target.state.doc.nodeAt(start)!.nodeSize),
    )
    expect(foldedPositions(target.state)).toEqual([])
    expect(hidden(target)).toEqual([])
    expect(docToMarkdown(target.state.doc)).toContain("first *body*\n\n### Deep")
  })

  it("lists every heading and goes to the right one of two with the same name", () => {
    const target = mount()
    const outline = findOutlineSource("n1")!
    expect(outline.headings().map((item) => `${item.level} ${item.text}`)).toEqual([
      "1 One",
      "2 Twin",
      "3 Deep",
      "2 Twin",
      "1 Last",
    ])
    expect(markdownHeadings(NOTE).map(({ level, text }) => ({ level, text }))).toEqual(
      outline.headings(),
    )
    fold(target, "One")
    outline.reveal(3)
    expect(foldedPositions(target.state)).toEqual([])
    expect(target.state.selection.$from.before()).toBe(at(target, "Twin", 1))
  })

  it("updates cached outline positions after editing a heading", () => {
    const target = mount()
    const before = docToMarkdown(target.state.doc)
    const outline = findOutlineSource("n1")!
    expect(outline.headings()[1].text).toBe("Twin")
    target.commands.insertContentAt(at(target, "Twin") + 1, "New ")
    expect(outline.headings()[1].text).toBe("New Twin")
    expect(outline.tops()).toHaveLength(5)
    expect(undo(target.state, target.view.dispatch)).toBe(true)
    expect(outline.headings()[1].text).toBe("Twin")
    expect(docToMarkdown(target.state.doc)).toBe(before)
  })

  it("draws a toggle only for the caret, the pointer and what is folded", () => {
    const target = mount(
      Array.from({ length: 300 }, (_, i) => `## H${i}\n\ntext ${i}\n\nmore`).join("\n\n"),
    )
    const toggles = () => target.view.dom.querySelectorAll(".amby-fold-toggle")
    caret(target, at(target, "text 5") + 1)
    expect(toggles()).toHaveLength(0)
    target.view.dom
      .querySelectorAll("h2")[200]!
      .dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
    expect(toggles()).toHaveLength(1)
    caret(target, 1)
    expect(toggles()).toHaveLength(2)
    fold(target, "H7")
    expect(toggles()).toHaveLength(3)
  })

  it("opens for a heading link that leads inside", () => {
    const target = mount()
    fold(target, "One")
    target.view.dom
      .querySelector("h3")!
      .dispatchEvent(new CustomEvent("amby:reveal-markdown-anchor", { bubbles: true }))
    expect(foldedPositions(target.state)).toEqual([])
  })

  it("opens a folded heading that note pages take off the screen", () => {
    const target = mount()
    target.registerPlugin(notePagesPlugin("h1"))
    fold(target, "Last")
    setNotePages(target, true, 1)
    expect(foldedPositions(target.state)).toEqual([])
  })

  it("has nothing left hidden after the text is replaced from outside, as on a mode switch", () => {
    const target = mount()
    fold(target, "Twin")
    target.commands.setContent(markdownToDoc("# Other\n\ntext"))
    expect(foldedPositions(target.state)).toEqual([])
    expect(hidden(target)).toEqual([])
  })
})
