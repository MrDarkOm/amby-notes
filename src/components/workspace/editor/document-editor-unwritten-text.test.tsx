// @vitest-environment happy-dom
// D14: text that cannot be written lives in one editor. Nothing else may show or write older text.
import { act, cleanup, render } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import {
  clearEditorTextUnwritten,
  EditorTabKeyContext,
  setEditorTextUnwritten,
} from "../tiptap/editor-serialization-lifecycle"
import { useVaultStore } from "../use-vault-store"
import { DocumentEditor, type Document } from "./document-editor"

interface LiveProps {
  editable: boolean
  onChange: (value: string) => void
}
const live = vi.hoisted(() => ({ current: null as LiveProps | null }))
vi.mock("./document-header", () => ({ DocumentHeader: () => null }))
vi.mock("../tiptap/TiptapEditor", () => ({
  TiptapEditor: (props: LiveProps) => {
    live.current = props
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

const mark = () => ({
  generation: useVaultStore.getState().generation,
  tabKey: "mine",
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
})

function show(tabKey: string, props: { viewMode?: "source" | "live"; isLocked?: boolean } = {}) {
  const onContentChange = vi.fn()
  const view = render(
    <EditorTabKeyContext.Provider value={tabKey}>
      <DocumentEditor document={note} onContentChange={onContentChange} {...props} />
    </EditorTabKeyContext.Provider>,
  )
  return { ...view, onContentChange }
}

it("makes the other pane of the note read only, and refuses what it still sends", async () => {
  const { findByTestId, onContentChange } = show("other")
  await findByTestId("live")
  expect(live.current?.editable).toBe(true)
  markUnwritten()
  expect(live.current?.editable).toBe(false)
  act(() => live.current?.onChange("older text"))
  expect(onContentChange).not.toHaveBeenCalled()
  clear()
  expect(live.current?.editable).toBe(true)
})

it("keeps its own editor in Live and takes its text even after a lock", async () => {
  markUnwritten()
  const { findByTestId, queryByTestId, onContentChange } = show("mine", {
    viewMode: "source",
    isLocked: true,
  })
  await findByTestId("live")
  expect(queryByTestId("source")).toBeNull()
  act(() => live.current?.onChange("typed text"))
  expect(onContentChange).toHaveBeenCalledExactlyOnceWith("typed text", "note")
  clear()
  await findByTestId("source")
})

it("ignores a mark of the same id in another vault", async () => {
  markUnwritten({ ...mark(), generation: -1 })
  const { findByTestId } = show("other")
  await findByTestId("live")
  expect(live.current?.editable).toBe(true)
})
