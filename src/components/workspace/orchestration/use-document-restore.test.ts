// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { restoreDeletedNote } from "@/lib/storage"
import { discardRecoveryDraft } from "@/lib/recovery-drafts"
import { mountUnwrittenEditor } from "../tiptap/unwritten-editor.test-support"
import { useDocStore } from "../use-doc-store"
import { useRestoreDeletedNote } from "./use-document-restore"

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  restoreDeletedNote: vi.fn(),
}))

vi.mock("@/lib/recovery-drafts", () => ({
  discardRecoveryDraft: vi.fn(async () => {}),
}))

let editor: ReturnType<typeof mountUnwrittenEditor>
beforeEach(() => {
  vi.mocked(discardRecoveryDraft).mockReset()
  vi.mocked(restoreDeletedNote)
    .mockReset()
    .mockResolvedValue({ revision: "r2" } as never)
  useDocStore.setState({
    openDocs: {
      n1: {
        id: "n1",
        title: "Note",
        content: "stale",
        created: "",
        modified: "",
        wordCount: 1,
        path: "/v/Note.md",
        source: "stale",
        externallyDeleted: true,
      },
    },
    externalConflicts: {
      n1: { fileId: "n1", path: "/v/Note.md", localContent: "stale", externalContent: null },
    },
    unsavedFileIds: new Set(["n1"]),
  })
  editor = mountUnwrittenEditor("n1", "typed")
})
afterEach(() => {
  cleanup()
  editor.dispose()
})

function setup() {
  const { result } = renderHook(() =>
    useRestoreDeletedNote({
      vault: "/v",
      backendGeneration: 1,
      windowLabel: "main",
      refreshTreePaths: vi.fn().mockResolvedValue([]),
    }),
  )
  return () => act(() => result.current("n1"))
}

it("does not write older text back while the editor cannot write its own (D14)", async () => {
  const restore = setup()
  await expect(restore()).rejects.toThrow()
  expect(restoreDeletedNote).not.toHaveBeenCalled()
  const state = useDocStore.getState()
  expect(state.openDocs.n1.externallyDeleted).toBe(true)
  expect(state.externalConflicts.n1).toBeDefined()
  expect(state.unsavedFileIds.has("n1")).toBe(true)

  editor.broken = false
  await restore()
  expect(vi.mocked(restoreDeletedNote).mock.calls[0][3]).toBe("typed")
  expect(useDocStore.getState().openDocs.n1.externallyDeleted).toBe(false)
  expect(useDocStore.getState().unsavedFileIds.has("n1")).toBe(false)
})

it("keeps the note unsaved when newer text became unwritable during the write (D14)", async () => {
  editor.broken = false
  vi.mocked(restoreDeletedNote).mockImplementation(async () => {
    editor.broken = true
    editor.type()
    return { revision: "r2" } as never
  })
  await setup()()
  expect(useDocStore.getState().openDocs.n1.revision).toBe("r2")
  expect(useDocStore.getState().unsavedFileIds.has("n1")).toBe(true)
  expect(discardRecoveryDraft).not.toHaveBeenCalled()
})

it("discards the recovery draft after restoring a deleted note with no newer edits", async () => {
  editor.broken = false
  await setup()()
  const scope = { vault: "/v", generation: 1 }
  expect(discardRecoveryDraft).toHaveBeenCalledWith("n1", scope)
  expect(discardRecoveryDraft).toHaveBeenCalledWith("/v/Note.md", scope)
})
