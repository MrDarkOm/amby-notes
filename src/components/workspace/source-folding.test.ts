// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from "vitest"
import { defaultKeymap, deleteLine, history, undoDepth } from "@codemirror/commands"
import { foldEffect, foldable, foldedRanges } from "@codemirror/language"
import { EditorState } from "@codemirror/state"
import { EditorView, keymap, runScopeHandlers } from "@codemirror/view"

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
      extensions: [history(), sourceFolding(), keymap.of(defaultKeymap)],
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

  // One key press inside the heading reaches the end of its visual line, which is the end of the fold.
  it.each(["delete.forward", "delete.line", "delete.cut"])(
    "opens the section when %s would take it along with the heading",
    (userEvent) => {
      const target = mount()
      fold(target, 4)
      const doc = target.state.doc
      const heading = doc.line(4)
      target.dispatch({ selection: { anchor: heading.from + 4 } })
      target.dispatch({
        changes: { from: heading.from + 4, to: doc.line(10).to },
        selection: { anchor: heading.from + 4 },
        userEvent,
      })
      expect(target.state.doc.eq(doc)).toBe(true)
      expect(folds(target)).toEqual([])
    },
  )

  it("opens the section when CodeMirror's deleteLine runs on a folded heading", () => {
    const target = mount()
    fold(target, 4)
    const doc = target.state.doc
    const heading = doc.line(4)
    target.dispatch({ selection: { anchor: heading.from + 4 } })
    expect(deleteLine(target)).toBe(true)
    expect(target.state.doc.eq(doc)).toBe(true)
    expect(folds(target)).toEqual([])
  })

  it("still allows Backspace inside a folded heading without opening the fold", () => {
    const target = mount()
    fold(target, 4)
    const heading = target.state.doc.line(4)
    target.dispatch({ selection: { anchor: heading.to } })
    target.dispatch({
      changes: { from: heading.to - 1, to: heading.to },
      userEvent: "delete.backward",
    })
    expect(target.state.doc.line(4).text).toBe("## Twi")
    expect(folds(target)).toHaveLength(1)
  })

  it("still deletes a selection that was made across a fold", () => {
    const target = mount()
    fold(target, 4)
    const doc = target.state.doc
    const range = { from: doc.line(3).from, to: doc.line(12).from }
    target.dispatch({ selection: { anchor: range.from, head: range.to } })
    target.dispatch({ changes: range, userEvent: "delete.selection" })
    expect(target.state.doc.toString()).not.toContain("hidden")
  })

  it("moves a caret out of the section that is folded over it", () => {
    const target = mount()
    target.dispatch({ selection: { anchor: target.state.doc.line(9).from + 2 } })
    fold(target, 4)
    expect(folds(target)).toHaveLength(1)
    expect(target.state.selection.main.head).toBe(target.state.doc.line(4).to)
  })

  it("selects only the heading with a triple click on a folded one", () => {
    const target = mount()
    fold(target, 4)
    const heading = target.state.doc.line(4)
    target.posAtCoords = (() => heading.from + 4) as typeof target.posAtCoords
    target.contentDOM.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, detail: 3 }),
    )
    const { from, to } = target.state.selection.main
    expect([from, to]).toEqual([heading.from, heading.to])
    expect(folds(target)).toHaveLength(1)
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

  it("shows a letter that is written as a code", () => {
    expect(markdownHeadings('# слов&#1086;**"x"**')[0]!.text).toBe('слово"x"')
  })

  it.each([
    ["a fence in a list item", "- ```sh\n  # comment\n  ```\n\n# Real"],
    ["a fence in a numbered item", "10. ```sh\n    # comment\n    ```\n# Real"],
    ["a fence in a nested item", "- a\n    - ```sh\n      # comment\n      ```\n# Real"],
    ["a fence that its list item ends", "- ```sh\n  # comment\n\n# Real"],
    ["inline code in three backticks", "```npm i``` installs it\n\n# Real"],
    ["empty lines in <pre>", "<pre>\na\n\n# comment\n</pre>\n# Real"],
    ["empty lines in <script>", "<script>\n\n# comment\n</script>\n# Real"],
    ["a heading that belongs to a list item", "- item\n\n  # inside\n\n# Real"],
  ])("lists only the real heading after %s", (_, source) => {
    expect(markdownHeadings(source).map(({ text }) => text)).toEqual(["Real"])
  })
})
