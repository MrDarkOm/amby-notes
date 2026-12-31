import { beforeEach, describe, expect, it, vi } from "vitest"

const storage = vi.hoisted(() => ({
  isTauri: vi.fn(() => true),
  loadActiveVaultData: vi.fn(),
  readNote: vi.fn(),
  writeNote: vi.fn(),
}))
const port = vi.hoisted(() => ({
  pluginListNotes: vi.fn(),
  pluginReadNote: vi.fn(),
  pluginCreateNote: vi.fn(),
  pluginReadAttachment: vi.fn(),
  pluginAddAttachment: vi.fn(),
}))
/** The recovery journal: `own` is the draft of this window, `left` the ones of other windows. */
const journal = vi.hoisted(() => ({
  readRecoveryDraft: vi.fn(),
  readLeftRecoveryDraft: vi.fn(),
}))
vi.mock("@/lib/recovery-drafts", async (original) => ({
  ...(await original<typeof import("@/lib/recovery-drafts")>()),
  ...journal,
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
import { registerAutosaveLifecycle } from "../autosave/autosave-lifecycle"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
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

function switchVault(nextVault: string, nextBackendGeneration: number) {
  useVaultStore.getState().setVault(nextVault)
  useVaultStore.getState().setBackendGeneration(nextBackendGeneration)
}

beforeEach(() => {
  vi.clearAllMocks()
  storage.isTauri.mockReturnValue(true)
  journal.readRecoveryDraft.mockReset().mockResolvedValue(null)
  journal.readLeftRecoveryDraft.mockReset().mockResolvedValue(null)
  useNoteNoticesStore.setState({ draftOffers: {}, recoveryProblems: {} })
  file = { content: "one", revision: "r1", source: "one" }
  storage.loadActiveVaultData.mockResolvedValue({
    generation: 0,
    vaultPath: "/vault",
    tree: [{ id: "n1", name: "Note", path: "/vault/Note.md", type: "file" }],
    sync: { inserted: 0, updated: 0, deleted: 0, warnings: [] },
  })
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
  port.pluginReadNote.mockImplementation(async (noteId: string) =>
    noteId === "n1"
      ? { status: "ok", data: { ...file, path: "/vault/Note.md" } }
      : { status: "error", error: { code: "notFound", detail: "notFound" } },
  )
  useDocStore.setState({ openDocs: {}, unsavedFileIds: new Set(), externalConflicts: {} })
  useViewStateStore.setState({ lockedFileIds: new Set() })
  useVaultStore.setState({ vault: "/vault", generation: 1, switching: false, backendGeneration: 3 })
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
    port.pluginReadNote.mockImplementationOnce(async () => {
      useDocStore.setState({ unsavedFileIds: new Set(["n1"]) })
      return { status: "ok", data: { ...file } }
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
    port.pluginReadNote.mockImplementationOnce(async () => {
      useVaultStore.getState().setVault("/other")
      return { status: "ok", data: { ...file } }
    })
    await expect(service.edit("n1", () => "new", active)).rejects.toMatchObject({
      code: "cancelled",
    })
    expect(storage.writeNote).not.toHaveBeenCalled()
  })
})

describe("notes and files for a plugin", () => {
  it("tells a missing note from one that cannot be read on desktop and web", async () => {
    port.pluginReadNote.mockResolvedValueOnce({
      status: "error",
      error: { code: "notFound", detail: "notFound" },
    })
    await expect(service.read("gone")).rejects.toMatchObject({ code: "notFound" })
    expect(port.pluginReadNote).toHaveBeenCalledWith("gone", 3)

    port.pluginReadNote.mockResolvedValueOnce({
      status: "error",
      error: { code: "failed", detail: "disk" },
    })
    await expect(service.read("n1")).rejects.toThrow("plugin storage: failed")

    storage.isTauri.mockReturnValue(false)
    storage.readNote.mockRejectedValue(new Error("disk"))
    await expect(service.read("gone")).rejects.toMatchObject({ code: "notFound" })
    await expect(service.read("n1")).rejects.toThrow("disk")
    expect(port.pluginReadNote).toHaveBeenCalledTimes(2)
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
    expect(port.pluginCreateNote).toHaveBeenCalledWith("", "A", "", 3)
    port.pluginReadAttachment.mockResolvedValue(refuse("failed", "attachmentTooLarge"))
    await expect(service.readAttachment("a.bin")).rejects.toMatchObject({ code: "tooLarge" })
    expect(port.pluginReadAttachment).toHaveBeenCalledWith("a.bin", 3)
  })

  it("carries the bytes of a file both ways with the active generation", async () => {
    const bytes = new Uint8Array([0, 255, 10, 13])
    port.pluginAddAttachment.mockResolvedValue({ status: "ok", data: { path: "a", markdown: "m" } })
    await service.addAttachment("n1", "a.bin", bytes)
    const data = port.pluginAddAttachment.mock.calls[0][2]
    expect(port.pluginAddAttachment).toHaveBeenCalledWith("n1", "a.bin", data, 3)
    port.pluginReadAttachment.mockResolvedValue({ status: "ok", data })
    await expect(service.readAttachment("a")).resolves.toEqual(bytes)
    expect(port.pluginReadAttachment).toHaveBeenCalledWith("a", 3)
  })

  it("needs an open vault with a backend generation, and the app for files", async () => {
    storage.isTauri.mockReturnValue(false)
    await expect(service.readAttachment("a")).rejects.toMatchObject({ code: "unavailable" })
    storage.isTauri.mockReturnValue(true)
    useVaultStore.setState({ vault: null })
    await expect(service.read("n1")).rejects.toMatchObject({ code: "unavailable" })
    useVaultStore.setState({ vault: "/vault", backendGeneration: null })
    await expect(service.read("n1")).rejects.toMatchObject({ code: "unavailable" })
    useVaultStore.setState({ vault: "/vault", backendGeneration: 3, switching: true })
    await expect(service.list()).rejects.toMatchObject({ code: "unavailable" })
  })
})

describe("D15 stale read and vault-generation guards", () => {
  const sameId = "01JC0000000000000000000009"

  function openUnsaved(noteId: string) {
    useDocStore.getState().setDoc(noteId, {
      id: noteId,
      noteId,
      path: "/vault-a/Note.md",
      title: "Note",
      content: "Body A draft",
      revision: "r1",
      source: "Body A draft",
    } as never)
    useDocStore.setState({ unsavedFileIds: new Set([noteId]) })
  }

  it("prevents stale notes.read when the vault changes, switches back, or disables before IO", async () => {
    for (const scenario of ["switch", "switchBack", "disable"] as const) {
      vi.clearAllMocks()
      useDocStore.setState({ openDocs: {}, unsavedFileIds: new Set(), externalConflicts: {} })
      useVaultStore.setState({
        vault: "/vault-a",
        generation: 10,
        switching: false,
        backendGeneration: 10,
      })
      openUnsaved(sameId)

      let disabled = false
      let releaseFlush!: () => void
      const flushStarted = new Promise<void>((resolve) => {
        const unregister = registerAutosaveLifecycle({
          generation: 10,
          flush: () =>
            new Promise<void>((done) => {
              releaseFlush = () => {
                unregister()
                done()
              }
              resolve()
            }),
          cancel: () => {},
          hasDirtyBuffers: () => false,
        })
      })

      const pending = service.read(sameId, () => disabled)
      await flushStarted

      if (scenario === "switch") {
        switchVault("/vault-b", 11)
      } else if (scenario === "switchBack") {
        switchVault("/vault-b", 11)
        switchVault("/vault-a", 12)
      } else {
        disabled = true
      }

      releaseFlush()
      await expect(pending, scenario).rejects.toMatchObject({ code: "cancelled" })
      expect(port.pluginReadNote, scenario).not.toHaveBeenCalled()
    }
  })

  it("prevents stale notes.read across two vaults with the same ID and different bodies during IO", async () => {
    const bodies: Record<string, string> = {
      "/vault-a": "Body from Vault A",
      "/vault-b": "Body from Vault B",
    }

    for (const scenario of ["switch", "switchBack", "disable", "switching"] as const) {
      vi.clearAllMocks()
      useVaultStore.setState({
        vault: "/vault-a",
        generation: 20,
        switching: false,
        backendGeneration: 20,
      })

      let disabled = false
      let resolveIo!: (value: { status: "ok"; data: typeof file }) => void
      let markIoStarted!: () => void
      const ioStarted = new Promise<void>((resolve) => {
        markIoStarted = resolve
      })
      port.pluginReadNote.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveIo = resolve
            markIoStarted()
          }),
      )

      const pending = service.read(sameId, () => disabled)
      await ioStarted
      expect(port.pluginReadNote).toHaveBeenCalledWith(sameId, 20)

      if (scenario === "switch") {
        switchVault("/vault-b", 21)
      } else if (scenario === "switchBack") {
        switchVault("/vault-b", 21)
        switchVault("/vault-a", 22)
      } else if (scenario === "disable") {
        disabled = true
      } else {
        useVaultStore.setState({ switching: true })
      }

      // Even if IO resolves with the other vault's body (or the same path's body after switch-back),
      // the stale call must never return it.
      const body = scenario === "switch" ? bodies["/vault-b"] : bodies["/vault-a"]
      resolveIo({
        status: "ok",
        data: { content: body, revision: "r-other", source: body },
      })
      await expect(pending, scenario).rejects.toMatchObject({ code: "cancelled" })
    }
  })

  it("maps native vaultChanged refusals to cancelled across read, list, create and attachments", async () => {
    const stale = { status: "error", error: { code: "failed", detail: "vaultChanged" } }
    port.pluginReadNote.mockResolvedValueOnce(stale)
    port.pluginListNotes.mockResolvedValueOnce(stale)
    port.pluginCreateNote.mockResolvedValueOnce(stale)
    port.pluginReadAttachment.mockResolvedValueOnce(stale)
    port.pluginAddAttachment.mockResolvedValueOnce(stale)

    await expect(service.read(sameId)).rejects.toMatchObject({ code: "cancelled" })
    await expect(service.list()).rejects.toMatchObject({ code: "cancelled" })
    await expect(service.create({ folder: "", title: "T", markdown: "" })).rejects.toMatchObject({
      code: "cancelled",
    })
    await expect(service.readAttachment("a.bin")).rejects.toMatchObject({ code: "cancelled" })
    await expect(service.addAttachment(sameId, "a.bin", new Uint8Array([1]))).rejects.toMatchObject(
      { code: "cancelled" },
    )

    expect(port.pluginReadNote).toHaveBeenCalledWith(sameId, 3)
    expect(port.pluginListNotes).toHaveBeenCalledWith(3)
    expect(port.pluginCreateNote).toHaveBeenCalledWith("", "T", "", 3)
    expect(port.pluginReadAttachment).toHaveBeenCalledWith("a.bin", 3)
    expect(port.pluginAddAttachment).toHaveBeenCalledWith(sameId, "a.bin", "AQ==", 3)
  })

  it("cancels list, create, readAttachment and addAttachment on vault switch, switch-back and disable during IO", async () => {
    const operations: Array<{
      name: string
      setup: (onResolve: () => Promise<unknown>) => void
      invoke: (isCancelled: () => boolean) => Promise<unknown>
      ok: unknown
    }> = [
      {
        name: "list",
        setup: (onResolve) => {
          port.pluginListNotes.mockImplementationOnce(() => onResolve())
        },
        invoke: (isCancelled) => service.list(isCancelled),
        ok: { status: "ok", data: [{ id: sameId, path: "Note.md", title: "Note" }] },
      },
      {
        name: "create",
        setup: (onResolve) => {
          port.pluginCreateNote.mockImplementationOnce(() => onResolve())
        },
        invoke: (isCancelled) =>
          service.create({ folder: "", title: "New", markdown: "" }, isCancelled),
        ok: { status: "ok", data: { id: "n2", path: "New.md", title: "New" } },
      },
      {
        name: "readAttachment",
        setup: (onResolve) => {
          port.pluginReadAttachment.mockImplementationOnce(() => onResolve())
        },
        invoke: (isCancelled) => service.readAttachment("a.bin", isCancelled),
        ok: { status: "ok", data: "AQ==" },
      },
      {
        name: "addAttachment",
        setup: (onResolve) => {
          port.pluginAddAttachment.mockImplementationOnce(() => onResolve())
        },
        invoke: (isCancelled) =>
          service.addAttachment(sameId, "a.bin", new Uint8Array([1]), isCancelled),
        ok: { status: "ok", data: { path: "a.bin", markdown: "[a.bin](a.bin)" } },
      },
    ]

    for (const op of operations) {
      for (const scenario of ["switch", "switchBack", "disable"] as const) {
        useVaultStore.setState({
          vault: "/vault-a",
          generation: 30,
          switching: false,
          backendGeneration: 30,
        })
        let disabled = false
        let finish!: (value: unknown) => void
        op.setup(
          () =>
            new Promise((resolve) => {
              finish = resolve
            }),
        )
        const pending = op.invoke(() => disabled)
        if (scenario === "switch") {
          switchVault("/vault-b", 31)
        } else if (scenario === "switchBack") {
          switchVault("/vault-b", 31)
          switchVault("/vault-a", 32)
        } else {
          disabled = true
        }
        finish(op.ok)
        await expect(pending, `${op.name}:${scenario}`).rejects.toMatchObject({ code: "cancelled" })
      }
    }
  })

  it("guards web readNote and list against vault change, switch-back and disable", async () => {
    storage.isTauri.mockReturnValue(false)
    useVaultStore.setState({
      vault: "/web-a",
      generation: 40,
      switching: false,
      backendGeneration: null,
    })

    let resolveRead!: (value: typeof file) => void
    let markReadStarted!: () => void
    const readStarted = new Promise<void>((resolve) => {
      markReadStarted = resolve
    })
    storage.readNote.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRead = resolve
          markReadStarted()
        }),
    )
    const pendingRead = service.read(sameId)
    await readStarted
    expect(port.pluginReadNote).not.toHaveBeenCalled()
    expect(storage.readNote).toHaveBeenCalledWith("/web-a", sameId)
    useVaultStore.getState().setVault("/web-b")
    useVaultStore.getState().setVault("/web-a")
    resolveRead({ content: "Body from B", revision: "r2", source: "Body from B" })
    await expect(pendingRead).rejects.toMatchObject({ code: "cancelled" })

    useVaultStore.setState({
      vault: "/web-a",
      generation: 50,
      switching: false,
      backendGeneration: null,
    })
    let disabled = false
    let resolveList!: (value: unknown) => void
    storage.loadActiveVaultData.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveList = resolve
        }),
    )
    const pendingList = service.list(() => disabled)
    disabled = true
    resolveList({
      generation: 0,
      vaultPath: "/web-a",
      tree: [{ id: sameId, name: "Note", path: "/web-a/Note.md", type: "file" }],
      sync: { inserted: 0, updated: 0, deleted: 0, warnings: [] },
    })
    await expect(pendingList).rejects.toMatchObject({ code: "cancelled" })
  })
})

describe("D16 a draft that waits for an answer", () => {
  interface Draft {
    content: string
    savedAt: number
  }
  let own: Record<string, Draft>
  let left: Record<string, Draft>
  const draft = (content: string): Draft => ({ content, savedAt: 1 })
  const change = vi.fn((text: string) => `${text} plugin`)
  const offer = (id = "n1") =>
    useNoteNoticesStore.getState().offerDraft(id, { accept: vi.fn(), reject: vi.fn() })
  const edit = () => service.edit("n1", change, active)

  /** Refused, and nothing of the person was touched. */
  async function expectRefused() {
    const before = {
      file: { ...file },
      own: { ...own },
      left: { ...left },
      docs: useDocStore.getState(),
      offers: useNoteNoticesStore.getState().draftOffers,
    }
    await expect(edit()).resolves.toBe("conflict")
    expect(change).not.toHaveBeenCalled()
    expect(storage.writeNote).not.toHaveBeenCalled()
    expect(file).toEqual(before.file)
    expect(own).toEqual(before.own)
    expect(left).toEqual(before.left)
    expect(useDocStore.getState()).toBe(before.docs)
    expect(useNoteNoticesStore.getState().draftOffers).toBe(before.offers)
  }

  beforeEach(() => {
    own = {}
    left = {}
    journal.readRecoveryDraft.mockImplementation(async (id: string) => own[id] ?? left[id] ?? null)
    journal.readLeftRecoveryDraft.mockImplementation(async (id: string) => left[id] ?? null)
  })

  it("refuses while the draft is offered, in an open note and after it is closed", async () => {
    open()
    offer()
    await expectRefused()
    useDocStore.setState({ openDocs: {} })
    await expectRefused()
    expect(port.pluginReadNote).not.toHaveBeenCalled()
  })

  it("refuses for a draft in the journal of a closed note, before anything offered it", async () => {
    left.n1 = draft("from the last session")
    await expectRefused()
    expect(journal.readRecoveryDraft).toHaveBeenCalledWith("n1", { vault: "/vault", generation: 3 })
  })

  it("checks only the target note and its indexed path, without listing the vault", async () => {
    await expect(edit()).resolves.toBe("saved")
    expect(port.pluginListNotes).not.toHaveBeenCalled()
    expect(journal.readRecoveryDraft.mock.calls.map(([id]) => id)).toEqual([
      "n1",
      "/vault/Note.md",
      "n1",
      "/vault/Note.md",
    ])
    expect(journal.readLeftRecoveryDraft).not.toHaveBeenCalled()
  })

  it("finds a draft filed under the path of a closed or an open note", async () => {
    left["/vault/Note.md"] = draft("older draft")
    await expectRefused()
    open()
    await expectRefused()
  })

  it("finds a draft filed under a Windows path", async () => {
    useVaultStore.setState({ vault: "C:\\vault" })
    port.pluginReadNote.mockResolvedValueOnce({
      status: "ok",
      data: { ...file, path: "C:\\vault\\Folder\\Note.md" },
    })
    left["C:\\vault\\Folder\\Note.md"] = draft("older draft")
    await expectRefused()
  })

  it("is not misled by its own saved draft when another window left one", async () => {
    open()
    own.n1 = draft("one")
    left.n1 = draft("typed in window two")
    await expectRefused()
  })

  it("refuses when another window leaves its draft while the note is read", async () => {
    port.pluginReadNote.mockImplementationOnce(async () => {
      left.n1 = draft("typed in window two")
      return { status: "ok", data: { ...file } }
    })
    await expect(edit()).resolves.toBe("conflict")
    expect(change).not.toHaveBeenCalled()
    expect(storage.writeNote).not.toHaveBeenCalled()
  })

  it("refuses when the draft is offered while the note or the journal is read", async () => {
    port.pluginReadNote.mockImplementationOnce(async () => {
      offer()
      return { status: "ok", data: { ...file } }
    })
    await expect(edit()).resolves.toBe("conflict")
    useNoteNoticesStore.setState({ draftOffers: {} })
    journal.readRecoveryDraft.mockImplementationOnce(async () => {
      offer()
      return null
    })
    await expect(edit()).resolves.toBe("conflict")
    expect(change).not.toHaveBeenCalled()
    expect(storage.writeNote).not.toHaveBeenCalled()
  })

  it("writes nothing when a draft appears during the callback, changed text or not", async () => {
    for (const appear of [() => offer(), () => void (left.n1 = draft("window two"))]) {
      for (const result of ["new", "one"]) {
        useNoteNoticesStore.setState({ draftOffers: {} })
        left = {}
        const callback = vi.fn(() => {
          appear()
          return result
        })
        await expect(service.edit("n1", callback, active)).resolves.toBe("conflict")
        expect(callback).toHaveBeenCalledTimes(1)
      }
    }
    expect(storage.writeNote).not.toHaveBeenCalled()
  })

  it("keeps what is typed while the journal is read after the callback", async () => {
    open()
    change.mockImplementationOnce(() => {
      journal.readRecoveryDraft.mockImplementationOnce(async () => {
        useDocStore.getState().patchDoc("n1", { content: "typed" })
        useDocStore.setState({ unsavedFileIds: new Set(["n1"]) })
        return null
      })
      return "new"
    })
    await expect(edit()).resolves.toBe("conflict")
    expect(storage.writeNote).not.toHaveBeenCalled()
    expect(doc()?.content).toBe("typed")
  })

  it("refuses when the journal cannot be read: a draft may be there", async () => {
    journal.readRecoveryDraft.mockImplementation(async (id: string) => {
      useNoteNoticesStore.getState().setRecoveryProblem(id, "read")
      return null
    })
    await expectRefused()
  })

  it("is cancelled, not refused, when the vault changes while the journal is read", async () => {
    journal.readRecoveryDraft.mockImplementationOnce(async () => {
      switchVault("/other", 4)
      return draft("of the old vault")
    })
    await expect(edit()).rejects.toMatchObject({ code: "cancelled" })
    expect(change).not.toHaveBeenCalled()
    expect(storage.writeNote).not.toHaveBeenCalled()
  })

  it("does not stop for the draft of another note or one that says the same as the file", async () => {
    offer("n2")
    left.n2 = draft("other")
    left.n1 = draft("one")
    await expect(edit()).resolves.toBe("saved")
    expect(file.content).toBe("one plugin")
  })

  it("edits the restored text, against its revision, once the draft is restored and saved", async () => {
    open()
    left.n1 = draft("restored")
    offer()
    await expectRefused()
    // Restored: the text is the draft of this window until its save goes through.
    useNoteNoticesStore.getState().clearDraftOffer("n1")
    own.n1 = left.n1
    left = {}
    useDocStore.getState().patchDoc("n1", { content: "restored" })
    useDocStore.setState({ unsavedFileIds: new Set(["n1"]) })
    await expectRefused()
    file = { content: "restored", revision: "r2", source: "restored" }
    open()
    useDocStore.setState({ unsavedFileIds: new Set() })
    await expect(edit()).resolves.toBe("saved")
    expect(change).toHaveBeenCalledExactlyOnceWith("restored")
    expect(storage.writeNote.mock.calls[0][4]).toBe("r2")
    expect(doc()).toMatchObject({ content: "restored plugin", revision: "r2+" })
  })

  it("edits the current text of the file once the draft is discarded", async () => {
    left.n1 = draft("unwanted")
    offer()
    await expectRefused()
    useNoteNoticesStore.getState().clearDraftOffer("n1")
    // Still in the journal: the removal has not finished.
    await expectRefused()
    left = {}
    file = { content: "newer", revision: "r5", source: "newer" }
    await expect(edit()).resolves.toBe("saved")
    expect(change).toHaveBeenCalledExactlyOnceWith("newer")
    expect(storage.writeNote.mock.calls[0][4]).toBe("r5")
  })

  it("looks into the browser journal too", async () => {
    storage.isTauri.mockReturnValue(false)
    own.n1 = draft("typed before the reload")
    await expectRefused()
  })
})
