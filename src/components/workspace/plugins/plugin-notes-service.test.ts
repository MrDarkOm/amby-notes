import { beforeEach, describe, expect, it, vi } from "vitest"

const storage = vi.hoisted(() => ({
  isTauri: vi.fn(() => true),
  readNote: vi.fn(),
  writeNote: vi.fn(),
}))
const port = vi.hoisted(() => ({
  pluginListNotes: vi.fn(),
  pluginCreateNote: vi.fn(),
  pluginReadAttachment: vi.fn(),
  pluginAddAttachment: vi.fn(),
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

import { NoteRevisionConflictError } from "@/lib/storage"
import { registerEditorSerialization } from "../tiptap/editor-serialization-lifecycle"
import { useDocStore } from "../use-doc-store"
import { useVaultStore } from "../use-vault-store"
import { useViewStateStore } from "../use-view-state-store"
import { pluginNotesService as service } from "./plugin-notes-service"

let file = { content: "one", revision: "r1", source: "one" }
const active = () => false
const doc = () => useDocStore.getState().openDocs.n1

function open(content = file.content) {
  useDocStore.getState().setDoc("n1", {
    id: "n1",
    noteId: "n1",
    path: "/vault/Note.md",
    title: "Note",
    content,
    revision: file.revision,
    source: file.source,
  } as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  storage.isTauri.mockReturnValue(true)
  file = { content: "one", revision: "r1", source: "one" }
  storage.readNote.mockImplementation(async () => ({ ...file }))
  storage.writeNote.mockImplementation(async (_vault, _id, content: string, _g, expected) => {
    if (expected !== file.revision) throw new NoteRevisionConflictError(file.revision)
    file = { content, revision: `${file.revision}+`, source: content }
    return { path: "/vault/Note.md", revision: file.revision, warnings: [] }
  })
  port.pluginListNotes.mockResolvedValue({
    status: "ok",
    data: [{ id: "n1", path: "Note.md", title: "Note" }],
  })
  useDocStore.setState({ openDocs: {}, unsavedFileIds: new Set(), externalConflicts: {} })
  useViewStateStore.setState({ lockedFileIds: new Set() })
  useVaultStore.setState({ vault: "/vault", switching: false, backendGeneration: 3 })
})

describe("editing a note for a plugin", () => {
  it("writes against the revision it read and keeps a version of the text before", async () => {
    await expect(service.edit("n1", (text) => `${text} two`, active)).resolves.toBe("saved")
    expect(storage.writeNote).toHaveBeenCalledWith(
      "/vault",
      "n1",
      "one two",
      3,
      "r1",
      "main",
      undefined,
      { rewritesSource: true },
    )
  })

  it("shows the new text in the open editor and leaves the note saved", async () => {
    open()
    await service.edit("n1", () => "new", active)
    expect(doc()).toMatchObject({ content: "new", revision: "r1+" })
    expect(useDocStore.getState().unsavedFileIds.size).toBe(0)
  })

  it("applies two edits at once one after the other", async () => {
    const add = (text: string) => (before: string) => before + text
    await expect(
      Promise.all([service.edit("n1", add("a"), active), service.edit("n1", add("b"), active)]),
    ).resolves.toEqual(["saved", "saved"])
    expect(file.content).toBe("oneab")
  })

  it("writes nothing when the text did not change", async () => {
    await expect(service.edit("n1", (text) => text, active)).resolves.toBe("saved")
    expect(storage.writeNote).not.toHaveBeenCalled()
  })

  it("answers conflict and touches nothing when the open note stays unsaved", async () => {
    open("typed")
    useDocStore.setState({ unsavedFileIds: new Set(["n1"]) })
    const change = vi.fn(() => "new")
    await expect(service.edit("n1", change, active)).resolves.toBe("conflict")
    expect(change).not.toHaveBeenCalled()
    expect(storage.writeNote).not.toHaveBeenCalled()
    expect(doc()?.content).toBe("typed")
  })

  it("answers conflict when the person types while the file is read", async () => {
    open()
    storage.readNote.mockImplementationOnce(async () => {
      useDocStore.setState({ unsavedFileIds: new Set(["n1"]) })
      return { ...file }
    })
    await expect(service.edit("n1", () => "new", active)).resolves.toBe("conflict")
    expect(storage.writeNote).not.toHaveBeenCalled()
  })

  it("answers conflict when the open editor cannot write its text", async () => {
    open()
    const unregister = registerEditorSerialization({ flush: () => false })
    try {
      await expect(service.edit("n1", () => "new", active)).resolves.toBe("conflict")
    } finally {
      unregister()
    }
    expect(storage.writeNote).not.toHaveBeenCalled()
  })

  it("keeps text typed during the write as a conflict for the person", async () => {
    open()
    const write = storage.writeNote.getMockImplementation()!
    storage.writeNote.mockImplementationOnce(async (...args) => {
      const outcome = await write(...args)
      useDocStore.getState().patchDoc("n1", { content: "typed" })
      useDocStore.setState({ unsavedFileIds: new Set(["n1"]) })
      return outcome
    })
    await service.edit("n1", () => "new", active)
    expect(doc()?.content).toBe("typed")
    expect(useDocStore.getState().externalConflicts.n1).toMatchObject({
      localContent: "typed",
      externalContent: "new",
    })
  })

  it("answers conflict when another program saved first, and readOnly for a locked note", async () => {
    storage.writeNote.mockRejectedValueOnce(new NoteRevisionConflictError("r9"))
    await expect(service.edit("n1", () => "new", active)).resolves.toBe("conflict")
    useViewStateStore.setState({ lockedFileIds: new Set(["n1:editor"]) })
    await expect(service.edit("n1", () => "new", active)).resolves.toBe("readOnly")
  })

  it("does not write for a plugin that was turned off or into another vault", async () => {
    await expect(
      service.edit(
        "n1",
        () => "new",
        () => true,
      ),
    ).rejects.toMatchObject({
      code: "cancelled",
    })
    storage.readNote.mockImplementationOnce(async () => {
      useVaultStore.getState().setVault("/other")
      return { ...file }
    })
    await expect(service.edit("n1", () => "new", active)).rejects.toMatchObject({
      code: "cancelled",
    })
    expect(storage.writeNote).not.toHaveBeenCalled()
  })
})

describe("notes and files for a plugin", () => {
  it("tells a missing note from one that cannot be read", async () => {
    storage.readNote.mockRejectedValue(new Error("disk"))
    await expect(service.read("gone")).rejects.toMatchObject({ code: "notFound" })
    await expect(service.read("n1")).rejects.toThrow("disk")
  })

  it("gives refusals of the system as codes, without its text", async () => {
    const refuse = (code: string, detail = "/Users/me/secret") => ({
      status: "error",
      error: { code, detail },
    })
    port.pluginCreateNote.mockResolvedValue(refuse("alreadyExists"))
    const created = service.create({ folder: "", title: "A", markdown: "" })
    await expect(created).rejects.toMatchObject({ code: "alreadyExists" })
    await expect(created).rejects.not.toThrow(/secret/)
    port.pluginReadAttachment.mockResolvedValue(refuse("failed", "attachmentTooLarge"))
    await expect(service.readAttachment("a.bin")).rejects.toMatchObject({ code: "tooLarge" })
  })

  it("carries the bytes of a file both ways", async () => {
    const bytes = new Uint8Array([0, 255, 10, 13])
    port.pluginAddAttachment.mockResolvedValue({ status: "ok", data: { path: "a", markdown: "m" } })
    await service.addAttachment("n1", "a.bin", bytes)
    const data = port.pluginAddAttachment.mock.calls[0][2]
    port.pluginReadAttachment.mockResolvedValue({ status: "ok", data })
    await expect(service.readAttachment("a")).resolves.toEqual(bytes)
  })

  it("needs an open vault, and the app for files", async () => {
    storage.isTauri.mockReturnValue(false)
    await expect(service.readAttachment("a")).rejects.toMatchObject({ code: "unavailable" })
    storage.isTauri.mockReturnValue(true)
    useVaultStore.setState({ vault: null })
    await expect(service.read("n1")).rejects.toMatchObject({ code: "unavailable" })
  })
})
