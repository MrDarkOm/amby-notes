// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from "vitest"
import { history, undoDepth } from "@codemirror/commands"
import { foldEffect, foldable, foldedRanges } from "@codemirror/language"
import { EditorState } from "@codemirror/state"
import { EditorView, runScopeHandlers } from "@codemirror/view"

import { markdownHeadings, outlineDepths } from "./outline/markdown-headings"
import { revealSourceLine, sourceFolding } from "./source-folding"

let view: EditorView | null = null
afterEach(() => {
  view?.destroy()
  view = null
})

const NOTE = [
  "# One",
  "intro line",
  "still intro",
  "## Twin",
  "body",
  "<details>",
  "<summary>More</summary>",
  "",
  "hidden",
  "</details>",
  "",
  "## Twin",
  "second",
  "```",
  "# not a heading",
  "```",
  "# Last",
].join("\n")

function mount(doc = NOTE) {
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      // As in the editor: the file's line breaks are CodeMirror's.
      extensions: [history(), sourceFolding()],
    }),
  })
  return view
}

const rangeAt = (target: EditorView, number: number) => {
  const line = target.state.doc.line(number)
  return foldable(target.state, line.from, line.to)
}

const fold = (target: EditorView, number: number) =>
  target.dispatch({ effects: foldEffect.of(rangeAt(target, number)!) })

const folds = (target: EditorView) => {
  const found: string[] = []
  foldedRanges(target.state).between(0, target.state.doc.length, (from, to) => {
    found.push(target.state.sliceDoc(from, to))
  })
  return found
}

describe("folding in Source", () => {
  it("folds heading sections and <details>, not paragraphs or code", () => {
    const target = mount()
    fold(target, 4)
    expect(folds(target)[0]).toContain("</details>")
    expect(folds(target)[0]).not.toContain("second")
    expect(rangeAt(target, 2)).toBeNull()
    expect(rangeAt(target, 14)).toBeNull()
    const details = rangeAt(target, 6)!
    expect(target.state.sliceDoc(details.from, details.to)).toBe("\n\nhidden\n</details>")
  })

  it("is not part of the text or of undo history", () => {
    const target = mount()
    const doc = target.state.doc
    fold(target, 1)
    expect(target.state.doc).toBe(doc)
    expect(undoDepth(target.state)).toBe(0)
  })

  it("opens when the caret, a match or a change reaches inside", () => {
    const target = mount()
    fold(target, 4)
    const inside = target.state.doc.line(5).from + 1
    target.dispatch({ selection: { anchor: inside, head: inside + 2 } })
    expect(folds(target)).toEqual([])

    target.dispatch({ selection: { anchor: 0 } })
    fold(target, 4)
    target.dispatch({ changes: { from: inside, insert: "x" } })
    expect(folds(target)).toEqual([])

    // Typing in the folded heading itself keeps it folded.
    fold(target, 4)
    target.dispatch({ changes: { from: target.state.doc.line(4).to, insert: "!" } })
    expect(folds(target)).toHaveLength(1)
  })

  it("shows the section instead of deleting what is not on screen", () => {
    const target = mount()
    fold(target, 4)
    const length = target.state.doc.length
    target.dispatch({ selection: { anchor: target.state.doc.line(10).to } })
    expect(folds(target)).toHaveLength(1)
    const event = new KeyboardEvent("keydown", { key: "Backspace" })
    expect(runScopeHandlers(target, event, "editor")).toBe(true)
    expect(folds(target)).toEqual([])
    expect(target.state.doc.length).toBe(length)
  })

  it("goes to the second of two equal headings and opens what hides it", () => {
    const target = mount()
    fold(target, 1)
    revealSourceLine(target, markdownHeadings(NOTE)[2]!.line)
    expect(folds(target)).toEqual([])
    expect(target.state.doc.lineAt(target.state.selection.main.head).number).toBe(12)
  })

  it("nests headings under the nearest higher level", () => {
    expect(outlineDepths([2, 4, 3, 1, 3].map((level) => ({ level, text: "" })))).toEqual([
      0, 1, 1, 0, 1,
    ])
  })

  it("reads headings as Markdown does", () => {
    expect(
      markdownHeadings(
        "---\ntitle: x\n---\nSetext **one**\n===\n> # quoted\n- # listed\n<!--\n# gone\n-->\n## [[a|Shown]] ##",
      ).map(({ level, text }) => `${level} ${text}`),
    ).toEqual(["1 Setext one", "2 Shown"])
  })
})
