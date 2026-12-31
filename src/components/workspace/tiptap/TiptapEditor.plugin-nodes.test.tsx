// @vitest-environment happy-dom
// Turning a plugin off rebuilds the editor without its node: the text of the node stays, saved or not.
import { act, cleanup, render } from "@testing-library/react"
import { Node, type Editor } from "@tiptap/core"
import { useState } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { currentFocusTarget } from "@/lib/focus-successor"
import { moduleHost } from "@/lib/modules/host"
import { TiptapEditor } from "./TiptapEditor"
import { markEditorUserIntent } from "./editor-user-intent"

vi.mock("./BlockHandles", () => ({ BlockHandles: () => null }))
vi.mock("./BubbleToolbar", () => ({ BubbleToolbar: () => null }))
vi.mock("./BlockInsertPanel", () => ({ BlockInsertPanel: () => null }))
vi.mock("./WikiLinkContextMenu", () => ({ WikiLinkContextMenu: () => null }))

const serializer = vi.hoisted(() => ({ broken: false }))
vi.mock("./markdown", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./markdown")>()
  return {
    ...actual,
    composeMarkdown: (...args: Parameters<typeof actual.composeMarkdown>) => {
      if (serializer.broken) throw new Error("cannot be written")
      return actual.composeMarkdown(...args)
    },
  }
})

const PLUGIN = "review-plugin"
const ReviewBox = Node.create({
  name: "reviewBox",
  group: "block",
  content: "text*",
  renderHTML: () => ["div", { "data-review": "" }, 0],
})

afterEach(() => {
  serializer.broken = false
  cleanup()
  moduleHost.editorExtensions.unregisterAllForModule(PLUGIN)
  vi.useRealTimers()
})

async function withInsertedNode() {
  vi.useFakeTimers()
  moduleHost.editorExtensions.register({ id: "review", tiptapExtensions: [ReviewBox] }, PLUGIN)
  const onChange = vi.fn()
  // As in the app, what the editor publishes is what it is given back.
  function Note() {
    const [value, setValue] = useState("Before")
    const publish = (next: string) => {
      onChange(next)
      setValue(next)
    }
    return <TiptapEditor value={value} onChange={publish} />
  }
  const view = render(<Note />)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20)
  })
  const current = () =>
    view.container.querySelector<HTMLElement & { editor: Editor }>(".ProseMirror")!.editor
  const editor = current()
  act(() => {
    markEditorUserIntent(editor)
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: "reviewBox",
      content: [{ type: "text", text: "inside" }],
    })
  })
  const turnOff = async () => {
    await act(async () => {
      moduleHost.editorExtensions.unregisterAllForModule(PLUGIN)
      await vi.advanceTimersByTimeAsync(300)
    })
  }
  return { onChange, current, editor, turnOff }
}

it("saves the node as text and keeps it when its plugin is turned off", async () => {
  const { onChange, current, editor, turnOff } = await withInsertedNode()
  await turnOff()
  expect(onChange).toHaveBeenLastCalledWith("Before\n\ninside")
  expect(current()).not.toBe(editor)
  expect(current().getText()).toContain("inside")
  expect(current().schema.nodes.reviewBox).toBeUndefined()
})

it("keeps the editor as it is when the text cannot be written", async () => {
  const { current, editor, turnOff } = await withInsertedNode()
  serializer.broken = true
  await turnOff()
  expect(current()).toBe(editor)
  expect(current().getText()).toContain("inside")
})

it("names the new editor as the place for the focus that belonged to the old one", async () => {
  const { current, editor, turnOff } = await withInsertedNode()
  const old = editor.view.dom
  expect(currentFocusTarget(old)).toBe(old)
  await turnOff()
  expect(current().view.dom).not.toBe(old)
  expect(currentFocusTarget(old)).toBe(current().view.dom)
})
