import { beforeEach, describe, expect, it, vi } from "vitest"
import names from "../../../../tests/fixtures/plugin-attachment-names.json"
import { PluginApiError } from "./plugin-error"
import { createPluginNotesApis, type PluginNotesService } from "./plugin-notes"

const service = {
  list: vi.fn(),
  read: vi.fn(),
  create: vi.fn(),
  edit: vi.fn(),
  readAttachment: vi.fn(),
  addAttachment: vi.fn(),
}

function apis({ hasVault = true } = {}) {
  const controller = new AbortController()
  const gate = {
    moduleId: "test.notes",
    hasVault,
    getService: () => service as PluginNotesService,
    lifetime: controller.signal,
  }
  return { ...createPluginNotesApis(gate), controller }
}

const code = (value: string) => expect.objectContaining({ code: value })

beforeEach(() => {
  vi.clearAllMocks()
  service.edit.mockImplementation(async (_id, change) => {
    change("text")
    return "saved"
  })
})

describe("api.notes", () => {
  it("fills in the folder and passes the rest", async () => {
    await apis().notes.create({ title: "A", markdown: "" })
    expect(service.create).toHaveBeenCalledWith(
      { title: "A", markdown: "", folder: "" },
      expect.any(Function),
    )
  })

  it("refuses wrong arguments before anything is touched", async () => {
    const { notes } = apis()
    await expect(notes.read("")).rejects.toEqual(code("invalidArgument"))
    await expect(notes.create({ title: " ", markdown: "" })).rejects.toEqual(
      code("invalidArgument"),
    )
    await expect(notes.edit("n1", "text" as never)).rejects.toEqual(code("invalidArgument"))
    const long = "a".repeat(10_000_001)
    await expect(notes.create({ title: "A", markdown: long })).rejects.toEqual(code("tooLarge"))
    expect(service.create).not.toHaveBeenCalled()
  })

  it("refuses an async change and gives the plugin its own error back", async () => {
    const { notes } = apis()
    await expect(notes.edit("n1", (async () => "x") as never)).rejects.toEqual(
      code("invalidArgument"),
    )
    const own = new Error("mine")
    await expect(
      notes.edit("n1", () => {
        throw own
      }),
    ).rejects.toBe(own)
  })

  it("hides the text of system errors, and stops with the plugin or the vault", async () => {
    service.read.mockRejectedValue(new Error("/Users/me/secret"))
    const failed = apis().notes.read("n1")
    await expect(failed).rejects.toBeInstanceOf(PluginApiError)
    await expect(failed).rejects.not.toThrow(/secret/)
    const { notes, controller } = apis()
    controller.abort()
    await expect(notes.list()).rejects.toEqual(code("cancelled"))
    await expect(apis({ hasVault: false }).notes.list()).rejects.toEqual(code("unavailable"))
  })

  it("cancels in-flight reads, lists, creates and attachment calls when the plugin stops", async () => {
    const cases: Array<{
      name: string
      setup: (onCall: (isCancelled?: () => boolean) => void) => void
      invoke: (api: ReturnType<typeof apis>) => Promise<unknown>
    }> = [
      {
        name: "notes.read",
        setup: (onCall) => {
          service.read.mockImplementationOnce(async (_id, isCancelled) => {
            onCall(isCancelled)
            return "stale body"
          })
        },
        invoke: ({ notes }) => notes.read("n1"),
      },
      {
        name: "notes.list",
        setup: (onCall) => {
          service.list.mockImplementationOnce(async (isCancelled) => {
            onCall(isCancelled)
            return [{ id: "n1", path: "Note.md", title: "Note" }]
          })
        },
        invoke: ({ notes }) => notes.list(),
      },
      {
        name: "notes.create",
        setup: (onCall) => {
          service.create.mockImplementationOnce(async (_note, isCancelled) => {
            onCall(isCancelled)
            return { id: "n2", path: "New.md", title: "New" }
          })
        },
        invoke: ({ notes }) => notes.create({ title: "New", markdown: "" }),
      },
      {
        name: "attachments.read",
        setup: (onCall) => {
          service.readAttachment.mockImplementationOnce(async (_path, isCancelled) => {
            onCall(isCancelled)
            return new Uint8Array([1, 2])
          })
        },
        invoke: ({ attachments }) => attachments.read("a.bin"),
      },
      {
        name: "attachments.add",
        setup: (onCall) => {
          service.addAttachment.mockImplementationOnce(async (_id, _name, _bytes, isCancelled) => {
            onCall(isCancelled)
            return { path: "a.bin", markdown: "![](a.bin)" }
          })
        },
        invoke: ({ attachments }) =>
          attachments.add("n1", { name: "a.bin", bytes: new Uint8Array([1]) }),
      },
    ]

    for (const entry of cases) {
      const api = apis()
      let observedBefore = true
      let observedAfter = false
      entry.setup((isCancelled) => {
        observedBefore = isCancelled?.() ?? true
        api.controller.abort()
        observedAfter = isCancelled?.() ?? false
      })
      await expect(entry.invoke(api), entry.name).rejects.toEqual(code("cancelled"))
      expect(observedBefore, entry.name).toBe(false)
      expect(observedAfter, entry.name).toBe(true)
    }

    const failing = apis()
    service.read.mockImplementationOnce(async () => {
      failing.controller.abort()
      throw new Error("disk")
    })
    await expect(failing.notes.read("n1")).rejects.toEqual(code("cancelled"))
  })
})

describe("api.attachments", () => {
  it("takes bytes only, up to the limit", async () => {
    const { attachments } = apis()
    await attachments.add("n1", { name: "a.png", bytes: new Uint8Array([1]).buffer })
    expect(service.addAttachment).toHaveBeenCalledWith(
      "n1",
      "a.png",
      new Uint8Array([1]),
      expect.any(Function),
    )
    await expect(attachments.add("n1", { name: "a", bytes: "x" as never })).rejects.toEqual(
      code("invalidArgument"),
    )
    const bytes = new ArrayBuffer(25 * 1024 * 1024 + 1)
    await expect(attachments.add("n1", { name: "a", bytes })).rejects.toEqual(code("tooLarge"))
  })
})

describe("api.attachments.add and Markdown names", () => {
  // The same cases as in `plugin_notes_tests.rs`.
  it.each(names.refused)("refuses %j before the workspace is asked", async (name) => {
    const { attachments } = apis()
    await expect(attachments.add("n1", { name, bytes: new Uint8Array([1]) })).rejects.toEqual(
      code("invalidArgument"),
    )
    expect(service.addAttachment).not.toHaveBeenCalled()
  })

  it.each(names.accepted)("passes %j on with the same bytes", async (name) => {
    const { attachments } = apis()
    const bytes = new Uint8Array([0, 13, 10, 255])
    await attachments.add("n1", { name, bytes })
    expect(service.addAttachment).toHaveBeenCalledWith("n1", name, bytes, expect.any(Function))
  })
})
