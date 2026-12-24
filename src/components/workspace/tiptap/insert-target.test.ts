// @vitest-environment happy-dom
import { Editor } from "@tiptap/core"
import StarterKit from "@tiptap/starter-kit"
import { afterEach, expect, it } from "vitest"
import { captureTiptapTarget } from "./insert-target"

let editor: Editor
afterEach(() => editor.destroy())

function open(content: string, cursor: number | { from: number; to: number }) {
  editor = new Editor({
    extensions: [StarterKit.configure({ trailingNode: false })],
    element: document.createElement("div"),
    content,
  })
  editor.commands.setTextSelection(cursor)
  return captureTiptapTarget(editor, "n1")!
}

it("follows the text before it and keeps the order of several insertions", () => {
  const target = open("<p>one two</p>", 4)
  editor.commands.insertContentAt(1, "zero ")
  expect(target.insertText(" A")).toBe("inserted")
  expect(target.insertText("B")).toBe("inserted")
  expect(editor.getText()).toBe("zero one AB two")
})

it("puts the text after a selection and does not replace it", () => {
  const target = open("<p>one two</p>", { from: 1, to: 4 })
  target.insertText("!")
  expect(editor.getText()).toBe("one! two")
})

it("makes a paragraph of each line, ordinary text after a heading, and keeps code together", () => {
  open("<p>ab</p>", 2).insertText("1\n2")
  expect(editor.getHTML()).toBe("<p>a1</p><p>2b</p>")
  editor.destroy()
  open("<h2>Head</h2>", 5).insertText("ing\ntext")
  expect(editor.getHTML()).toBe("<h2>Heading</h2><p>text</p>")
  editor.destroy()
  open("<pre><code>ab</code></pre>", 2).insertText("1\n2")
  expect(editor.getHTML()).toBe("<pre><code>a1\n2b</code></pre>")
})

it("inserts markup as plain text", () => {
  open("<p></p>", 1).insertText("<b>x</b> **y**")
  expect(editor.getHTML()).toBe("<p>&lt;b&gt;x&lt;/b&gt; **y**</p>")
})

it("is one undo step, apart from what was typed before", () => {
  const target = open("<p></p>", 1)
  editor.commands.insertContent("typed")
  target.insertText("a\nb")
  editor.commands.undo()
  expect(editor.getHTML()).toBe("<p>typed</p>")
})

it("says when the place is gone or the note is locked", () => {
  const target = open("<p>one</p><p>two</p>", 3)
  editor.setEditable(false)
  expect(target.insertText("x")).toBe("readOnly")
  editor.setEditable(true)
  editor.commands.deleteRange({ from: 1, to: 5 })
  expect(target.insertText("x")).toBe("targetGone")

  const other = captureTiptapTarget(editor, "n1")!
  editor.destroy()
  expect(other.insertText("x")).toBe("targetGone")
  expect(captureTiptapTarget(editor, "n1")).toBeNull()
})
