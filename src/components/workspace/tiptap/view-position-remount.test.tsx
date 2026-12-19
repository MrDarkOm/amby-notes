// @vitest-environment happy-dom
// A real Tiptap editor, remounted from a saved caret, puts the caret back where it was.
import { act, cleanup, render } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { Editor } from "@tiptap/core"
import { TiptapEditor } from "./TiptapEditor"
import type { EditorViewSession } from "../editor/editor-view-session"
import { contentFingerprint, liveSnapshotFor, type ViewSelection } from "../editor/view-position"

type ProseDom = HTMLElement & { editor: Editor }

vi.mock("./BlockHandles", () => ({ BlockHandles: () => null }))
vi.mock("./BubbleToolbar", () => ({ BubbleToolbar: () => null }))
vi.mock("./TableControls", () => ({ TableControls: () => null }))
vi.mock("./BlockInsertPanel", () => ({ BlockInsertPanel: () => null }))
vi.mock("./WikiLinkContextMenu", () => ({ WikiLinkContextMenu: () => null }))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

// Repeated words: a word-based guess of the place would land in the first paragraph.
const TEXT = "Paragraph one is here.\n\nParagraph two is here.\n\nParagraph three is here."

async function mount(value: string, saved?: ViewSelection) {
  vi.useFakeTimers()
  const viewSession: EditorViewSession = {}
  const snapshot = liveSnapshotFor(value, saved)
  if (snapshot) viewSession.saved = snapshot
  const view = render(<TiptapEditor value={value} onChange={() => {}} viewSession={viewSession} />)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30)
  })
  return { view, viewSession }
}

async function caretOf(value: string, from: number) {
  const first = await mount(value)
  const dom = first.view.container.querySelector<ProseDom>(".ProseMirror")!
  const editor = dom.editor
  act(() => editor.commands.setTextSelection(from))
  const snapshot = first.viewSession.mounted!.capture()
  first.view.unmount()
  if (snapshot.kind !== "live" || !snapshot.block) throw new Error("no live snapshot")
  const selection: ViewSelection = {
    from: 0,
    to: 0,
    context: "",
    live: {
      anchor: snapshot.anchor,
      head: snapshot.head,
      block: snapshot.block,
      fingerprint: contentFingerprint(value),
    },
  }
  return selection
}

const textOfCaret = (view: ReturnType<typeof render>) => {
  const dom = view.container.querySelector<ProseDom>(".ProseMirror")!
  return dom.editor.state.selection.$from.parent.textContent
}

it("puts the caret back in the third of three similar paragraphs", async () => {
  const saved = await caretOf(TEXT, 55)
  const { view } = await mount(TEXT, saved)
  expect(textOfCaret(view)).toBe("Paragraph three is here.")
  view.unmount()
})

it("moves to the start of the same block when the note changed before it", async () => {
  const saved = await caretOf(TEXT, 55)
  const edited = `Added at the top.\n\n${TEXT}`
  const { view } = await mount(edited, saved)
  const dom = view.container.querySelector<ProseDom>(".ProseMirror")!
  expect(textOfCaret(view)).toBe("Paragraph three is here.")
  expect(dom.editor.state.selection.$from.parentOffset).toBe(0)
  view.unmount()
})

it("leaves the caret at the start when its block is gone", async () => {
  const saved = await caretOf(TEXT, 55)
  const edited = "Something else entirely.\n\nAnd more."
  const { view } = await mount(edited, saved)
  expect(textOfCaret(view)).toBe("Something else entirely.")
  view.unmount()
})
