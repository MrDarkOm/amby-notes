import { beforeEach, describe, expect, it, vi } from "vitest"

const storage = vi.hoisted(() => ({ isTauri: vi.fn(() => true), writeNote: vi.fn() }))
const port = vi.hoisted(() => ({ pluginReadNote: vi.fn() }))
vi.mock("@/lib/recovery-drafts", async (original) => ({
  ...(await original<typeof import("@/lib/recovery-drafts")>()),
  readRecoveryDraft: vi.fn(async () => null),
  readLeftRecoveryDraft: vi.fn(async () => null),
  flushAllRecoveryDrafts: vi.fn(async () => {}),
}))
vi.mock("@/lib/storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage")>()),
  ...storage,
}))
vi.mock("@/lib/storage/plugin-port", async (original) => ({
  ...(await original<typeof import("@/lib/storage/plugin-port")>()),
  ...port,
}))
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ label: "main" }) }))

import { AutosaveCoordinator } from "../autosave/autosave-coordinator"
import { flushBeforeLeaving, registerAutosaveLifecycle } from "../autosave/autosave-lifecycle"
import {
  clearEditorTextUnwritten,
  registerEditorSerialization,
  setEditorTextUnwritten,
  unwrittenEditorText,
  type EditorSerializationParticipant,
} from "../tiptap/editor-serialization-lifecycle"
import { useDocStore } from "../use-doc-store"
import { useVaultStore } from "../use-vault-store"
import { pluginNotesService as service } from "./plugin-notes-service"

const active = () => false
const disposers: (() => void)[] = []
const add = (participant: EditorSerializationParticipant) =>
  disposers.push(registerEditorSerialization(participant))

function open(id: string) {
  useDocStore.getState().setDoc(id, {
    id,
    noteId: id,
    path: `/vault/${id}.md`,
    title: id,
    content: "one",
    revision: "r1",
    source: "one",
  } as never)
}

/** A pane of `noteId` whose serializer can be made to fail, to mark and to recover. */
function pane(noteId: string) {
  const mark = { generation: 1, held: false }
  const editor = {
    broken: true,
    noteId: () => noteId,
    flush() {
      if (!editor.broken) {
        clearEditorTextUnwritten(noteId, mark)
        return true
      }
      // Like the real editor: the mark is set once, on the first failure.
      if (!editor.marked) setEditorTextUnwritten(noteId, mark)
      editor.marked = true
      useDocStore.getState().markUnsaved(noteId)
      return false
    },
    marked: false,
  }
  add(editor)
  return editor
}

/** Pending saves of the given notes, as the Markdown autosave holds them. */
function autosave(save: (noteId: string) => Promise<void>, ...noteIds: string[]) {
  const coordinator = new AutosaveCoordinator<string>({
    delayMs: 60_000,
    save: (snapshot) => save(snapshot.key.documentId),
    onSaveSuccess: (snapshot) => useDocStore.getState().markSaved(snapshot.key.documentId),
  })
  for (const id of noteIds) {
    useDocStore.getState().markUnsaved(id)
    coordinator.schedule({ generation: 1, kind: "markdown", documentId: id }, "one")
  }
  disposers.push(
    registerAutosaveLifecycle({
      generation: 1,
      flush: () => coordinator.flushAll(),
      cancel: () => coordinator.cancelGeneration(1),
      hasDirtyBuffers: () => coordinator.inspectAll().some((state) => state.dirty),
      inspect: () => coordinator.inspectAll(),
      waitForInFlight: (key) => coordinator.waitForInFlight(key),
    }),
  )
  return coordinator
}

const slowly = () => new Promise<void>((resolve) => setTimeout(resolve, 20))

beforeEach(() => {
  while (disposers.length) disposers.pop()!()
  vi.clearAllMocks()
  useDocStore.setState({ openDocs: {}, unsavedFileIds: new Set(), externalConflicts: {} })
  useVaultStore.setState({ vault: "/vault", generation: 1, switching: false, backendGeneration: 3 })
  port.pluginReadNote.mockImplementation(async (noteId: string) => ({
    status: "ok",
    data: { content: "one", revision: "r1", source: "one", path: `/vault/${noteId}.md` },
  }))
  storage.writeNote.mockResolvedValue({ path: "", revision: "r2", warnings: [] })
  open("a")
  open("b")
})

describe("a plugin edit depends only on its own note", () => {
  const edit = (id: string) => service.edit(id, () => "new", active)

  it("edits a clean note while another note cannot be serialized, and keeps that one", async () => {
    pane("a")
    await expect(edit("b")).resolves.toBe("saved")
    await expect(edit("a")).resolves.toBe("conflict")
    expect(unwrittenEditorText("a")).not.toBeNull()
    expect(storage.writeNote).toHaveBeenCalledTimes(1)
    expect(storage.writeNote.mock.calls[0][1]).toBe("b")
  })

  it("is not stopped by another note's editor that throws", async () => {
    add({
      noteId: () => "a",
      flush: () => {
        throw new Error("broken")
      },
    } as EditorSerializationParticipant)
    await expect(edit("b")).resolves.toBe("saved")
    await expect(edit("a")).resolves.toBe("conflict")
  })

  it("is not stopped by another note's failing save while its own is slow", async () => {
    autosave((id) => (id === "a" ? Promise.reject(new Error("disk")) : slowly()), "a", "b")
    await expect(edit("b")).resolves.toBe("saved")
    expect(useDocStore.getState().unsavedFileIds).toEqual(new Set(["a"]))
  })

  it("stays blocked while one of two panes of the note cannot write", async () => {
    const first = pane("b")
    const second = pane("b")
    await expect(edit("b")).resolves.toBe("conflict")
    // The pane that recovers takes its own mark away; the other one still holds text.
    second.broken = false
    useDocStore.getState().markSaved("b")
    await expect(edit("b")).resolves.toBe("conflict")
    expect(first.broken).toBe(true)
    expect(storage.writeNote).not.toHaveBeenCalled()
  })

  it("still flushes everything before leaving when one editor throws", async () => {
    add({
      flush: () => {
        throw new Error("broken")
      },
    })
    const later = vi.fn(() => true)
    add({ flush: later })
    const save = vi.fn(async () => {})
    autosave(save, "b")
    await expect(flushBeforeLeaving(1)).resolves.toMatchObject({ flushed: false, safe: false })
    expect(later).toHaveBeenCalled()
    expect(save).toHaveBeenCalledWith("b")
  })
})
