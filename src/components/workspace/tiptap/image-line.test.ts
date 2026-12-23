// @vitest-environment happy-dom
import { Editor } from "@tiptap/core"
import { TextSelection } from "@tiptap/pm/state"
import { afterEach, describe, expect, it } from "vitest"

import {
  imageLineDecorations,
  placeCaretBesideImages,
  typeOffImageLine,
  ImageLine,
} from "./image-line"
import { schemaExtensions } from "./schema"

const image = { type: "image", attrs: { src: "a.png" } }
const text = (value: string) => ({ type: "text", text: value })
const line = (...content: unknown[]) => ({ type: "paragraph", content })

const editors: Editor[] = []
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()))

function open(content: unknown[], cursor: number, withImageLine = false) {
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: withImageLine ? [...schemaExtensions, ImageLine] : schemaExtensions,
    content: { type: "doc", content: content as never },
  })
  editors.push(editor)
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, cursor)))
  return editor
}

const lines = (editor: Editor) =>
  editor.state.doc.children.map((node) =>
    node.content.content.map((child) => (child.isText ? child.text : child.type.name)).join("|"),
  )

function press(target: Editor, key: string, modifiers: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers })
  return Boolean(target.view.someProp("handleKeyDown", (handler) => handler(target.view, event)))
}

function type(target: Editor, text: string) {
  return Boolean(
    target.view.someProp("handleTextInput", (handler) =>
      handler(target.view, target.state.selection.from, target.state.selection.to, text, () =>
        target.state.tr.insertText(text),
      ),
    ),
  )
}

describe("typing beside an image alone on its line", () => {
  it("writes after the image on a new line below", () => {
    const editor = open([line(image)], 2)
    editor.view.dispatch(typeOffImageLine(editor.state, "x")!)
    expect(lines(editor)).toEqual(["image", "x"])
    expect(editor.state.selection.$from.parent.textContent).toBe("x")
  })

  it("writes before the image on a new line above", () => {
    const editor = open([line(image)], 1)
    editor.view.dispatch(typeOffImageLine(editor.state, "x")!)
    expect(lines(editor)).toEqual(["x", "image"])
  })

  it("leaves an image that shares its line with text alone", () => {
    const editor = open([line(text("a"), image)], 3)
    expect(typeOffImageLine(editor.state, "x")).toBeNull()
  })

  it("leaves ordinary lines alone", () => {
    const editor = open([line(text("ab"))], 2)
    expect(typeOffImageLine(editor.state, "x")).toBeNull()
  })
})

describe("image lines", () => {
  it("are marked, also inside columns, and lines with text are not", () => {
    const columns = {
      type: "columnSet",
      content: [
        { type: "column", content: [line(image), line(text("a"))] },
        { type: "column", content: [line(text("b"), image)] },
      ],
    }
    const editor = open([line(image), columns], 1)
    const marked = imageLineDecorations(editor.state.doc)
      .find()
      .map((decoration) => editor.state.doc.nodeAt(decoration.from)?.firstChild?.type.name)
    expect(marked).toEqual(["image", "image"])
  })

  it("puts a click in the empty area after the final image and shows the caret class", () => {
    const editor = open([line(image)], 1, true)
    const paragraph = editor.view.dom.querySelector("p")
    expect(paragraph).not.toBeNull()
    paragraph?.dispatchEvent(
      new MouseEvent("mousedown", { button: 0, clientX: 100, bubbles: true, cancelable: true }),
    )
    expect(editor.state.selection.$from.parentOffset).toBe(1)

    expect(paragraph?.querySelector(".amby-image-line--caret-after")).toBeTruthy()
  })

  it("types after the image, opens a line on Enter, and undoes both edits", () => {
    const editor = open([line(image)], 2, true)

    expect(type(editor, "typed")).toBe(true)
    expect(lines(editor)).toEqual(["image", "typed"])
    expect(editor.commands.undo()).toBe(true)
    expect(lines(editor)).toEqual(["image"])

    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 2)))
    expect(press(editor, "Enter")).toBe(true)
    expect(lines(editor)).toEqual(["image", ""])
    expect(editor.commands.undo()).toBe(true)
    expect(lines(editor)).toEqual(["image"])
  })

  it("does not steal a click on the image", () => {
    const editor = open([line(image)], 2, true)

    const imageElement = editor.view.nodeDOM(1)
    expect(imageElement).toBeTruthy()
    expect(placeCaretBesideImages(editor.view, imageElement, Number.POSITIVE_INFINITY)).toBe(false)
  })
})
