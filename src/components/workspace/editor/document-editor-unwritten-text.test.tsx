// @vitest-environment happy-dom
// D14: text that cannot be written lives in one editor. Nothing else may show or write older text.
import { act, cleanup, render } from "@testing-library/react"
import * as React from "react"
import { afterEach, expect, it, vi } from "vitest"
import {
  clearEditorTextUnwritten,
  EditorSurfaceContext,
  EditorTabKeyContext,
  setEditorTextUnwritten,
} from "../tiptap/editor-serialization-lifecycle"
import { useVaultStore } from "../use-vault-store"
import { DocumentEditor, type Document } from "./document-editor"

interface LiveProps {
  editable: boolean
  onChange: (value: string) => void
}
const live = vi.hoisted(() => ({
  current: null as LiveProps | null,
  /** The last props of each mounted editor, by the note editor it belongs to. */
  bySurface: new Map<string | undefined, LiveProps>(),
}))
vi.mock("./document-header", () => ({ DocumentHeader: () => null }))
vi.mock("../tiptap/TiptapEditor", () => ({
  TiptapEditor: (props: LiveProps) => {
    live.current = props
    live.bySurface.set(React.useContext(EditorSurfaceContext), props)
    return <i data-testid="live" />
  },
}))
vi.mock("../source-editor", () => ({ SourceEditor: () => <i data-testid="source" /> }))

const note = {
  id: "note",
  title: "note",
  content: "x",
  path: "/vault/note.md",
  modified: "",
  wordCount: 1,
} as unknown as Document

/** A mark of the editor mounted last, or of one that belongs to no editor on screen. */
const mark = (surface: string | undefined = [...live.bySurface.keys()].pop()) => ({
  generation: useVaultStore.getState().generation,
  surface,
  tabKey: undefined as string | undefined,
  held: false,
})
let clear = () => {}
function markUnwritten(text = mark()) {
  act(() => setEditorTextUnwritten("note", text))
  clear = () => act(() => void clearEditorTextUnwritten("note", text))
}
afterEach(() => {
  cleanup()
  clear()
  live.bySurface.clear()
})

function show(tabKey: string | undefined) {
  const onContentChange = vi.fn()
  const element = (props: { viewMode?: "source" | "live"; isLocked?: boolean } = {}) => (
    <EditorTabKeyContext.Provider value={tabKey}>
      <DocumentEditor document={note} onContentChange={onContentChange} {...props} />
    </EditorTabKeyContext.Provider>
  )
  const view = render(element())
  return { ...view, element, onContentChange }
}

/** Two editors of the note, neither of them in a tab (as in a database peek). */
async function showTwo(tabKeys: (string | undefined)[] = []) {
  const changes = [vi.fn(), vi.fn()]
  render(
    <>
      {changes.map((onContentChange, index) => (
        <EditorTabKeyContext.Provider key={index} value={tabKeys[index]}>
          <DocumentEditor document={note} onContentChange={onContentChange} />
        </EditorTabKeyContext.Provider>
      ))}
    </>,
  )
  await vi.waitFor(() => expect(live.bySurface.size).toBe(2))
  const [one, two] = live.bySurface.keys()
  const props = (surface: string | undefined) => live.bySurface.get(surface)!
  const first = { onContentChange: changes[0] }
  const second = { onContentChange: changes[1] }
  return { first, second, one, two, props }
}

function hold(text: ReturnType<typeof mark>) {
  act(() => setEditorTextUnwritten("note", text))
  return () => act(() => void clearEditorTextUnwritten("note", text))
}

it("makes the other editor of the note read only, and refuses what it still sends", async () => {
  const { first, second, one, two, props } = await showTwo()
  const release = hold(mark(one))
  expect(props(two).editable).toBe(false)
  expect(props(one).editable).toBe(true)
  act(() => props(two).onChange("older text"))
  expect(second.onContentChange).not.toHaveBeenCalled()
  act(() => props(one).onChange("typed text"))
  expect(first.onContentChange).toHaveBeenCalledExactlyOnceWith("typed text", "note")
  release()
  expect(props(two).editable).toBe(true)
})

it("keeps every editor that holds unwritten text editable, and takes its text (D17)", async () => {
  const { first, second, one, two, props } = await showTwo(["tab-1", "tab-2"])
  const releaseOne = hold({ ...mark(one), tabKey: "tab-1" })
  const releaseTwo = hold({ ...mark(two), tabKey: "tab-2" })
  expect(props(one).editable).toBe(true)
  expect(props(two).editable).toBe(true)
  act(() => props(one).onChange("first text"))
  act(() => props(two).onChange("second text"))
  expect(first.onContentChange).toHaveBeenCalledExactlyOnceWith("first text", "note")
  expect(second.onContentChange).toHaveBeenCalledExactlyOnceWith("second text", "note")
  releaseOne()
  releaseTwo()
})

it("keeps its own editor in Live and takes its text even after a lock", async () => {
  const view = show("mine")
  await view.findByTestId("live")
  const release = hold(mark())
  view.rerender(view.element({ viewMode: "source", isLocked: true }))
  await view.findByTestId("live")
  expect(view.queryByTestId("source")).toBeNull()
  act(() => live.current?.onChange("typed text"))
  expect(view.onContentChange).toHaveBeenCalledExactlyOnceWith("typed text", "note")
  release()
  await view.findByTestId("source")
})

it("ignores a mark of the same id in another vault", async () => {
  markUnwritten({ ...mark(), generation: -1 })
  const { findByTestId } = show("other")
  await findByTestId("live")
  expect(live.current?.editable).toBe(true)
})
