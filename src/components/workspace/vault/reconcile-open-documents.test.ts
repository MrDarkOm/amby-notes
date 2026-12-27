// @vitest-environment happy-dom
// Text the editor cannot write exists only there: no change of the file on disk may call the note
// saved or replace the text (D14).
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { readNote } from "@/lib/storage"
import type { TreeItem } from "../sidebar-tree"
import { mountUnwrittenEditor } from "../tiptap/unwritten-editor.test-support"
import { useDocStore, type Document } from "../use-doc-store"
import { reconcileOpenDocumentTree, reloadChangedOpenDocuments } from "./reconcile-open-documents"

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  readNote: vi.fn(),
}))

const doc: Document = {
  id: "n1",
  title: "Note",
  content: "base",
  created: "",
  modified: "",
  wordCount: 1,
  path: "/v/Note.md",
  revision: "r1",
  source: "base",
}
const deleted = {
  fileId: "n1",
  path: doc.path,
  localContent: "base",
  externalContent: null,
}
const treeAt = (path: string): TreeItem[] => [{ id: "n1", path, name: "Note", type: "file" }]
const onDisk = (content: string) =>
  vi.mocked(readNote).mockResolvedValue({ content, revision: "r2", source: content } as never)
const changed = (path = doc.path) => ({
  vault: "/v",
  tree: treeAt(path),
  changes: [{ kind: "modify", path }],
  isCurrent: () => true,
})
const moved = () =>
  reconcileOpenDocumentTree({
    ...changed("/v/Moved.md"),
    recoveryScope: { vault: "/v", generation: 1 },
    refreshTree: async () => treeAt("/v/Moved.md"),
  })

let editor: ReturnType<typeof mountUnwrittenEditor>
beforeEach(() => {
  useDocStore.setState({
    openDocs: { n1: doc },
    externalConflicts: {},
    unsavedFileIds: new Set(),
    activeConflictDialogFileId: null,
  })
  editor = mountUnwrittenEditor("n1", "typed")
})
afterEach(() => editor.dispose())

function setDeleted() {
  useDocStore.setState({
    openDocs: { n1: { ...doc, externallyDeleted: true } },
    externalConflicts: { n1: deleted },
    unsavedFileIds: new Set(["n1"]),
  })
}

it("turns a changed file into a conflict, though the note was called saved", async () => {
  onDisk("outside")
  await reloadChangedOpenDocuments(changed())
  const state = useDocStore.getState()
  expect(state.openDocs.n1.content).toBe("base")
  expect(state.externalConflicts.n1?.externalContent).toBe("outside")
  expect(state.unsavedFileIds.has("n1")).toBe(true)
})

it("puts text written at the last moment into the conflict", async () => {
  editor.broken = false
  onDisk("outside")
  await reloadChangedOpenDocuments(changed())
  expect(useDocStore.getState().externalConflicts.n1?.localContent).toBe("typed")
})

it.each([
  ["came back", () => reloadChangedOpenDocuments(changed())],
  ["turned up elsewhere", moved],
])("keeps the note unsaved when its deleted file %s with the older text", async (_, run) => {
  setDeleted()
  onDisk("base")
  await run()
  let state = useDocStore.getState()
  expect(state.openDocs.n1).toMatchObject({ externallyDeleted: false, revision: "r2" })
  expect(state.externalConflicts.n1).toBeUndefined()
  expect(state.unsavedFileIds.has("n1")).toBe(true)

  // The change after it does not overwrite the text either.
  vi.mocked(readNote).mockResolvedValue({
    content: "outside",
    revision: "r3",
    source: "outside",
  } as never)
  await reloadChangedOpenDocuments(changed(state.openDocs.n1.path))
  state = useDocStore.getState()
  expect(state.openDocs.n1.content).toBe("base")
  expect(state.externalConflicts.n1?.externalContent).toBe("outside")
})
