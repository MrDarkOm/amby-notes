// @vitest-environment happy-dom

import { act, cleanup, render, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as recoveryDrafts from "@/lib/recovery-drafts"
import * as storage from "@/lib/storage"
import { useMarkdownAutosave } from "../file-actions/use-markdown-autosave"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { useDocStore, type Document } from "../use-doc-store"
import { NoticesHost } from "./notices-host"

vi.mock("./notices-stack", () => ({ NoticesStack: () => null }))
vi.mock("./notice-toasts-host", () => ({ NoticeToastHost: () => null }))
vi.mock("../database/use-database-layout-upgrade", () => ({
  useDatabaseLayoutUpgrade: () => {},
}))

const doc: Document = {
  id: "note-1",
  title: "Note",
  path: "/vault/Note.md",
  content: "saved",
  source: "saved",
  revision: "before",
  created: "",
  modified: "",
  wordCount: 1,
}

const failed = () => Boolean(useNoteNoticesStore.getState().saveFailed[doc.id])
const deletedOutside = () =>
  act(() => useDocStore.getState().patchDoc(doc.id, { externallyDeleted: true }))

/** Autosave of an edit whose write fails, as it does when the file has just been removed. */
async function failingSave() {
  vi.spyOn(storage, "writeNote").mockRejectedValue(new Error("No such file or directory"))
  const { result } = renderHook(() =>
    useMarkdownAutosave({
      vault: "/vault",
      autosaveGeneration: 1,
      backendGeneration: 1,
      windowLabel: "main",
      applyMutationResult: vi.fn(),
    }),
  )
  act(() => result.current.handleContentChange(doc.id, "typed"))
  return () =>
    act(() => result.current.autosave.flush(result.current.autosaveKey(doc.id)).catch(() => {}))
}

describe("the failed save of a note whose file was deleted outside Amby", () => {
  beforeEach(() => {
    useDocStore.setState({ openDocs: {}, unsavedFileIds: new Set(), externalConflicts: {} })
    useNoteNoticesStore.setState({ saveFailed: {} })
    useDocStore.getState().setDoc(doc.id, doc)
    render(<NoticesHost />)
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it("is dropped when the watcher then reports the deletion, and the text stays", async () => {
    const discard = vi.spyOn(recoveryDrafts, "discardRecoveryDraft")
    const save = await failingSave()
    await save()
    expect(failed()).toBe(true)
    deletedOutside()
    expect(failed()).toBe(false)
    expect(useDocStore.getState().openDocs[doc.id].content).toBe("typed")
    expect(useDocStore.getState().unsavedFileIds.has(doc.id)).toBe(true)
    expect(discard).not.toHaveBeenCalled()
  })

  it("is not said when the write fails after the deletion is already known", async () => {
    await failingSave()
    deletedOutside()
    act(() => useNoteNoticesStore.getState().setSaveFailed(doc.id, true))
    expect(failed()).toBe(false)
  })

  it("is still said while the file is there", async () => {
    const save = await failingSave()
    await save()
    act(() => useDocStore.getState().patchDoc(doc.id, { externallyDeleted: false }))
    expect(failed()).toBe(true)
  })
})
