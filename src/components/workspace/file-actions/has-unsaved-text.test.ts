// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest"
import { readNote } from "@/lib/storage"
import { registerAutosaveLifecycle } from "../autosave/autosave-lifecycle"
import { useDocStore, type Document } from "../use-doc-store"
import { mountUnwrittenEditor } from "../tiptap/unwritten-editor.test-support"
import { hasUnsavedText } from "./has-unsaved-text"

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  readNote: vi.fn(),
}))

const note: Document = {
  id: "n1",
  title: "Note",
  content: "text",
  created: "",
  modified: "",
  wordCount: 1,
  path: "/v/Note.md",
  source: "text",
}
const onDisk = (content: string) =>
  vi.mocked(readNote).mockResolvedValue({ content } as Awaited<ReturnType<typeof readNote>>)
const check = () => hasUnsavedText("/v", 1, ["n1"], ["/v/Note.md"])

beforeEach(() => {
  vi.mocked(readNote).mockReset()
  useDocStore.setState({ openDocs: { n1: note }, externalConflicts: {}, unsavedFileIds: new Set() })
})

describe("unsaved text before a deletion", () => {
  it("does not read the file of an unmarked note", async () => {
    await expect(check()).resolves.toBe(false)
    expect(readNote).not.toHaveBeenCalled()
  })

  it("ignores a mark left on a note whose text is what the file holds", async () => {
    useDocStore.getState().markUnsaved("n1")
    onDisk("text")
    await expect(check()).resolves.toBe(false)
  })

  it("counts text that differs from the file, or a file that cannot be read", async () => {
    useDocStore.getState().markUnsaved("n1")
    onDisk("older text")
    await expect(check()).resolves.toBe(true)
    vi.mocked(readNote).mockRejectedValue(new Error("notFound"))
    await expect(check()).resolves.toBe(true)
  })

  it("counts text the editor cannot write, though the note is unmarked and equals its file (D14)", async () => {
    onDisk("text")
    const editor = mountUnwrittenEditor("n1", "typed")
    try {
      await expect(check()).resolves.toBe(true)
    } finally {
      editor.dispose()
    }
  })

  it("counts the text of a second pane after the first one recovered (D17)", async () => {
    onDisk("typed")
    const first = mountUnwrittenEditor("n1", "typed")
    const second = mountUnwrittenEditor("n1", "other")
    try {
      await expect(check()).resolves.toBe(true)
      second.broken = false
      await check()
      // The first pane still holds its text, though the file has all the buffer holds.
      useDocStore.setState({ unsavedFileIds: new Set() })
      onDisk("other")
      await expect(check()).resolves.toBe(true)
      first.broken = false
      await check()
      useDocStore.getState().patchDoc("n1", { content: "typed" })
      onDisk("typed")
      await expect(check()).resolves.toBe(false)
    } finally {
      first.dispose()
      second.dispose()
    }
  })

  it("counts a sketch save that did not reach its file", async () => {
    useDocStore.getState().markUnsaved("n1")
    onDisk("text")
    const unregister = registerAutosaveLifecycle({
      generation: 1,
      flush: async () => {},
      cancel: () => {},
      hasDirtyBuffers: () => true,
      inspect: () => [
        {
          key: { generation: 1, kind: "sketch", documentId: "/v/Note.md" },
          dirty: true,
          scheduled: false,
        } as never,
      ],
    })
    try {
      await expect(check()).resolves.toBe(true)
    } finally {
      unregister()
    }
  })
})
