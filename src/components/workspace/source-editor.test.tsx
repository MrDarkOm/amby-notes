// @vitest-environment happy-dom
import * as React from "react"
import { act, cleanup, render } from "@testing-library/react"
import { undo } from "@codemirror/commands"
import { EditorView } from "@codemirror/view"
import { afterEach, expect, it, vi } from "vitest"
import { editorTargets } from "@/lib/modules/host/editor-targets"
import { outlineSourceIn } from "./outline/outline-registry"
import { SourceEditor } from "./source-editor"
import { flushAutosaveGeneration } from "./autosave/autosave-lifecycle"
import type { EditorHandle } from "./tiptap/constants"

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it("publishes pending Source text during a global flush without blur", async () => {
  vi.useFakeTimers()
  const onChange = vi.fn()
  const editorRef = React.createRef<EditorHandle>() as React.RefObject<EditorHandle>
  const { container } = render(
    <SourceEditor value="original" onChange={onChange} editorRef={editorRef} />,
  )
  const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!
  act(() =>
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: "latest unsaved source" },
    }),
  )
  expect(onChange).not.toHaveBeenCalled()

  await act(async () => {
    await flushAutosaveGeneration(71)
  })
  expect(onChange).toHaveBeenCalledWith("latest unsaved source")
})

it("materializes only the latest Source document at the publish boundary", () => {
  vi.useFakeTimers()
  const onChange = vi.fn()
  const onLocalEdit = vi.fn()
  const { container } = render(
    <SourceEditor value="original" onChange={onChange} onLocalEdit={onLocalEdit} />,
  )
  const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!
  const stringify = vi.spyOn(Object.getPrototypeOf(view.state.doc), "toString")
  try {
    act(() => view.dispatch({ changes: { from: 8, insert: " first" } }))
    act(() => view.dispatch({ changes: { from: 14, insert: " last" } }))
    expect(onLocalEdit).toHaveBeenCalledTimes(2)
    expect(stringify).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(150))
    expect(stringify).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledExactlyOnceWith("original first last")
  } finally {
    stringify.mockRestore()
  }
})

it("flushes the pending Source document on unmount despite a changed upstream value", () => {
  vi.useFakeTimers()
  const onChange = vi.fn()
  const { container, rerender, unmount } = render(
    <SourceEditor value="original" onChange={onChange} />,
  )
  const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!
  act(() => view.dispatch({ changes: { from: 8, insert: " edit" } }))
  rerender(<SourceEditor value="external" onChange={onChange} />)
  expect(onChange).not.toHaveBeenCalled()
  unmount()
  expect(onChange).toHaveBeenCalledExactlyOnceWith("original edit")
  act(() => vi.runOnlyPendingTimers())
  expect(onChange).toHaveBeenCalledTimes(1)
})

it("Tab types a tab character and Shift+Tab takes it back", () => {
  const { container } = render(<SourceEditor value="word" onChange={vi.fn()} />)
  const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!
  view.focus()
  act(() => view.dispatch({ selection: { anchor: 0 } }))
  const press = (shiftKey: boolean) =>
    act(() => {
      view.contentDOM.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", code: "Tab", shiftKey, bubbles: true }),
      )
    })
  press(false)
  expect(view.state.doc.toString()).toBe("\tword")
  press(true)
  expect(view.state.doc.toString()).toBe("word")
})

it("keeps the same editor, its text and its history when the lock changes", () => {
  const props = { value: "text", onChange: vi.fn() }
  const { container, rerender } = render(<SourceEditor {...props} editable={false} />)
  const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!
  expect(view.state.readOnly).toBe(true)

  rerender(<SourceEditor {...props} editable />)
  expect(EditorView.findFromDOM(container.querySelector(".cm-editor")!)).toBe(view)
  expect(view.state.readOnly).toBe(false)
  expect(view.contentDOM.getAttribute("contenteditable")).toBe("true")

  act(() => view.dispatch({ changes: { from: 4, insert: " typed" } }))
  rerender(<SourceEditor {...props} editable={false} />)
  expect(EditorView.findFromDOM(container.querySelector(".cm-editor")!)).toBe(view)
  expect(view.state.readOnly).toBe(true)
  expect(view.state.doc.toString()).toBe("text typed")
})

it("opens a find panel on Mod-F, in the language of the interface", () => {
  const { container } = render(<SourceEditor value={"one two\ntwo three"} onChange={vi.fn()} />)
  const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!
  view.focus()
  expect(container.querySelector(".cm-search")).toBeNull()
  act(() => {
    view.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", { key: "f", code: "KeyF", ctrlKey: true, bubbles: true }),
    )
  })
  const panel = container.querySelector(".cm-search")!
  expect(panel).not.toBeNull()
  const field = panel.querySelector<HTMLInputElement>("input[name=search]")!
  expect(field.placeholder).toBe("Найти в заметке")

  // Typing a query and stepping through matches is covered in the browser suite.
  // Searching is not an edit.
  expect(view.state.doc.toString()).toBe("one two\ntwo three")
})

it("offers plugins a place at the cursor that follows the Markdown", () => {
  const open = (value: string) => (
    <SourceEditor value={value} onChange={vi.fn()} noteId="n1" key="note" />
  )
  const { container, rerender, unmount } = render(open("one two"))
  const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!
  expect(editorTargets.capture()).toBeNull()
  act(() => {
    view.contentDOM.dispatchEvent(new FocusEvent("focus"))
    view.dispatch({ selection: { anchor: 3 } })
  })
  const target = editorTargets.capture()!
  expect(target.noteId).toBe("n1")
  act(() => view.dispatch({ changes: { from: 0, insert: "zero " } }))
  expect(target.insertText(" A\nB")).toBe("inserted")
  expect(view.state.doc.toString()).toBe("zero one A\nB two")
  expect(view.state.selection.main.head).toBe("zero one A\nB".length)
  act(() => void undo(view))
  expect(view.state.doc.toString()).toBe("zero one two")

  const gone = editorTargets.capture()!
  act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "new" } }))
  expect(gone.insertText("x")).toBe("targetGone")
  const late = editorTargets.capture()!
  rerender(open("new"))
  unmount()
  expect(late.insertText("x")).toBe("targetGone")
  expect(editorTargets.capture()).toBeNull()
})

it("follows a heading or block link to its line", () => {
  const value = "# One\n\ntext ^mark\n\n## Two\n"
  const { container } = render(<SourceEditor value={value} onChange={vi.fn()} />)
  const element = container.querySelector<HTMLElement>(".amby-source-editor")!
  const view = EditorView.findFromDOM(element.querySelector<HTMLElement>(".cm-editor")!)!
  // happy-dom reports a selection change inside CodeMirror's own update once it has the focus.
  const media = vi.spyOn(window, "matchMedia").mockReturnValue({ matches: false } as MediaQueryList)
  const lineAfter = (anchor: string) => {
    act(() => {
      element.dispatchEvent(new CustomEvent("amby:navigate-markdown-anchor", { detail: anchor }))
    })
    return view.state.doc.lineAt(view.state.selection.main.head).text
  }
  expect(lineAfter("#two")).toBe("## Two")
  expect(lineAfter("^mark")).toBe("text ^mark")
  media.mockRestore()
})

it("reuses the source outline on scroll and refreshes it after edits", () => {
  const { container } = render(<SourceEditor value={"# One\n\nbody"} onChange={vi.fn()} />)
  const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!
  const outline = outlineSourceIn(container)!
  const first = outline.headings()
  expect(outline.tops()).toHaveLength(1)
  expect(outline.headings()).toBe(first)
  act(() => view.dispatch({ changes: { from: 0, insert: "## New\n\n" } }))
  expect(outline.headings().map((h) => h.text)).toEqual(["New", "One"])
  expect(outline.tops()).toHaveLength(2)
})
