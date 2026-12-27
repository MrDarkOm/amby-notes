// @vitest-environment happy-dom
// A save that finished within the typing delay calls the note clean while its editor still holds
// newer text; text written past the editor must not replace it (D14).
import { afterEach, beforeEach, expect, it } from "vitest"
import { mountUnwrittenEditor } from "../tiptap/unwritten-editor.test-support"
import { useDocStore } from "../use-doc-store"
import { adoptWrittenNote } from "./adopt-written-note"

const written = { content: "outside", revision: "r2", source: "outside" }
let editor: ReturnType<typeof mountUnwrittenEditor> | undefined

beforeEach(() => {
  useDocStore.setState({
    openDocs: {
      n1: {
        id: "n1",
        title: "Note",
        content: "base",
        created: "",
        modified: "",
        wordCount: 1,
        path: "/v/Note.md",
        revision: "r1",
        source: "base",
      },
    },
    externalConflicts: {},
    unsavedFileIds: new Set(),
    activeConflictDialogFileId: null,
  })
})
afterEach(() => {
  editor?.dispose()
  editor = undefined
})

it("shows the written text in a clean note", () => {
  adoptWrittenNote("n1", written)
  expect(useDocStore.getState().openDocs.n1).toMatchObject(written)
  expect(useDocStore.getState().externalConflicts).toEqual({})
})

it.each([
  { broken: false, kept: "typed" },
  { broken: true, kept: "base" },
])("keeps text waiting in the editor as a conflict (unwritable: $broken)", ({ broken, kept }) => {
  editor = mountUnwrittenEditor("n1", "typed")
  editor.broken = broken
  adoptWrittenNote("n1", written)
  const state = useDocStore.getState()
  expect(state.openDocs.n1).toMatchObject({ content: kept, revision: "r1" })
  expect(state.externalConflicts.n1).toMatchObject({
    localContent: kept,
    externalContent: "outside",
  })
  expect(state.unsavedFileIds.has("n1")).toBe(true)
})

it("does not publish text early for a revision the note already has", () => {
  editor = mountUnwrittenEditor("n1", "typed")
  editor.broken = false
  adoptWrittenNote("n1", { ...written, revision: "r1" })
  expect(useDocStore.getState().openDocs.n1.content).toBe("base")
  expect(useDocStore.getState().externalConflicts).toEqual({})
})
