import { beforeEach, describe, expect, it, vi } from "vitest"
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
    expect(service.create).toHaveBeenCalledWith({ title: "A", markdown: "", folder: "" })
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
})

describe("api.attachments", () => {
  it("takes bytes only, up to the limit", async () => {
    const { attachments } = apis()
    await attachments.add("n1", { name: "a.png", bytes: new Uint8Array([1]).buffer })
    expect(service.addAttachment).toHaveBeenCalledWith("n1", "a.png", new Uint8Array([1]))
    await expect(attachments.add("n1", { name: "a", bytes: "x" as never })).rejects.toEqual(
      code("invalidArgument"),
    )
    const bytes = new ArrayBuffer(25 * 1024 * 1024 + 1)
    await expect(attachments.add("n1", { name: "a", bytes })).rejects.toEqual(code("tooLarge"))
  })
})
