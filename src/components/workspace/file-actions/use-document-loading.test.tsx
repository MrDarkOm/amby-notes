// @vitest-environment happy-dom
// The note layer of a canvas, sketch or other container (SAVE-09): its ID and revision come from the
// backend, never from a pattern over the file text, and without them the layer stays read only.
import { cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { TreeItem } from "@/lib/storage"
import { noteEditingPolicy } from "../editor/note-editing-policy"
import { useDocStore } from "../use-doc-store"
import { useVaultStore } from "../use-vault-store"
import { useDocumentLoading } from "./use-document-loading"
import { useTreeMessageStore } from "../tree/use-tree-message-store"

const readFile = vi.fn()
const readNote = vi.fn()

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  readFile: (...args: unknown[]) => readFile(...args),
  readNote: (...args: unknown[]) => readNote(...args),
  openNote: async (vault: string, id: string) => ({
    note: await readNote(vault, id),
    metadata: { word_count: 1 },
    properties: { hasFrontmatter: false, properties: [], customProperties: [] },
  }),
}))

// The text of the layer as the person wrote it: a body line that looks like an ID.
const LAYER_SOURCE = "---\ntitle: Доска\n---\nid: другой-id\nТекст\n"
const FILE_ID = "canvas:/v/Доска/Доска.canvas"

const canvasItem: TreeItem = {
  id: FILE_ID,
  path: "/v/Доска/Доска.canvas",
  name: "Доска",
  type: "canvas",
}
const withLayer: TreeItem[] = [
  { id: "real-note-id", path: "/v/Доска/Доска.md", name: "Доска", type: "file" },
  canvasItem,
]
const withoutLayer: TreeItem[] = [canvasItem]

function setup(treeItems: TreeItem[], loadSketch = vi.fn().mockResolvedValue(undefined)) {
  return renderHook(() =>
    useDocumentLoading({
      vault: "/v",
      treeItems,
      loadCanvas: vi.fn().mockResolvedValue(undefined),
      loadSketch,
      setPendingRenameId: vi.fn(),
      backendGeneration: 1,
      windowLabel: "main",
      autosave: { enqueueImmediate: vi.fn() } as never,
      autosaveKey: (id: string) => id as never,
      handleApplyMutation: vi.fn().mockReturnValue(true),
      handleContentChange: vi.fn(),
      handleContentDirty: vi.fn(),
      releaseUnusedDocumentBuffers: vi.fn().mockResolvedValue(undefined),
      recoveryScope: { vault: "/v", generation: 1 } as never,
    }),
  )
}

beforeEach(() => {
  useDocStore.getState().clearDocs()
  useVaultStore.setState({ vault: "/v", backendGeneration: 1 })
  readFile.mockReset().mockResolvedValue(LAYER_SOURCE)
  readNote.mockReset().mockImplementation(async (_vault: string, id: string) => {
    if (id !== "real-note-id") throw new Error(`Note not found: ${id}`)
    return { content: "Текст\n", revision: "backend-revision", source: LAYER_SOURCE }
  })
})
afterEach(cleanup)

describe("note layer of a container", () => {
  it("takes the ID from the backend, not from an `id:` line of the text", async () => {
    const { result } = setup(withLayer)
    const doc = await result.current.loadDoc(FILE_ID, "Доска")
    expect(doc.noteId).toBe("real-note-id")
    expect(readNote).toHaveBeenCalledWith("/v", "real-note-id")
    expect(readNote).not.toHaveBeenCalledWith("/v", "другой-id")
  })

  it("keeps the revision the backend returned", async () => {
    const { result } = setup(withLayer)
    const doc = await result.current.loadDoc(FILE_ID, "Доска")
    expect(doc.revision).toBe("backend-revision")
    expect(noteEditingPolicy(doc.noteProperties).readOnly).toBe(false)
  })

  it("stays read only, with no made-up revision, when the backend does not answer", async () => {
    readNote.mockRejectedValue(new Error("not indexed"))
    const { result } = setup(withLayer)
    const doc = await result.current.loadDoc(FILE_ID, "Доска")
    expect(doc.revision ?? "").toBe("")
    expect(doc.noteId).toBeUndefined()
    expect(noteEditingPolicy(doc.noteProperties).readOnly).toBe(true)
  })

  it("stays read only when the backend tree does not know the layer yet", async () => {
    const { result } = setup(withoutLayer)
    const doc = await result.current.loadDoc(FILE_ID, "Доска")
    expect(readNote).not.toHaveBeenCalled()
    expect(doc.revision ?? "").toBe("")
    expect(doc.noteId).toBeUndefined()
    expect(noteEditingPolicy(doc.noteProperties).readOnly).toBe(true)
  })
})

it("loads the sibling Markdown layer of a standalone sketch", async () => {
  const path = "/v/Доска/Доска.excalidraw"
  const id = "sketch:" + path
  const { result } = setup([withLayer[0]!, { id, path, name: "Доска", type: "sketch" }])
  const doc = await result.current.loadDoc(id, "Доска")
  expect(doc.noteId).toBe("real-note-id")
  expect(doc.revision).toBe("backend-revision")
})

it("does not load an Obsidian sketch as its own note layer", async () => {
  const path = "/v/Board.excalidraw.md"
  const loadSketch = vi.fn().mockResolvedValue(undefined)
  const { result } = setup([{ id: "real-note-id", path, name: "Board", type: "file" }], loadSketch)
  await result.current.loadDoc("real-note-id", "Board")
  expect(loadSketch).toHaveBeenCalledExactlyOnceWith(path)
  expect(readNote).not.toHaveBeenCalled()
})

describe("a note that cannot be read", () => {
  const note: TreeItem = { id: "n1", path: "/v/Закрыто/Идея.md", name: "Идея", type: "file" }

  beforeEach(() => useTreeMessageStore.getState().dismiss())

  it("is told under the tree, without the error of the system", async () => {
    readNote.mockRejectedValue(new Error("Permission denied /v/secret"))
    const { result } = setup([note])
    await result.current.handleSelect("n1")
    const message = useTreeMessageStore.getState().message
    expect(message?.titleKey).toBe("workspace.layerUnreadable")
    expect(message?.params).toEqual({ name: "Идея" })
    expect(JSON.stringify(message)).not.toContain("Permission")
    expect(useDocStore.getState().openDocs.n1).toBeUndefined()
  })

  it("says nothing about a load the vault was closed under", async () => {
    readNote.mockImplementation(async () => {
      useVaultStore.setState({ vault: "/other", backendGeneration: 2 })
      return { content: "Текст\n", revision: "r", source: "Текст\n" }
    })
    const { result } = setup([note])
    await result.current.handleSelect("n1")
    expect(useTreeMessageStore.getState().message).toBeNull()
  })
})

describe("container/canvas/sketch load invalidated by vault switch", () => {
  it("writes nothing when the vault switches during loadCanvas", async () => {
    const loadCanvas = vi.fn().mockImplementation(async () => {
      useVaultStore.setState({ vault: "/other", backendGeneration: 2 })
    })
    const { result } = renderHook(() =>
      useDocumentLoading({
        vault: "/v",
        treeItems: withLayer,
        loadCanvas,
        loadSketch: vi.fn().mockResolvedValue(undefined),
        setPendingRenameId: vi.fn(),
        backendGeneration: 1,
        windowLabel: "main",
        autosave: { enqueueImmediate: vi.fn() } as never,
        autosaveKey: (id: string) => id as never,
        handleApplyMutation: vi.fn().mockReturnValue(true),
        handleContentChange: vi.fn(),
        handleContentDirty: vi.fn(),
        releaseUnusedDocumentBuffers: vi.fn().mockResolvedValue(undefined),
        recoveryScope: { vault: "/v", generation: 1 } as never,
      }),
    )
    await expect(result.current.loadDoc(FILE_ID, "Доска")).rejects.toThrow()
    expect(readNote).not.toHaveBeenCalled()
    expect(useDocStore.getState().openDocs[FILE_ID]).toBeUndefined()
  })

  it("writes nothing when the vault switches during readNote of a container note layer", async () => {
    readNote.mockImplementation(async () => {
      useVaultStore.setState({ vault: "/other", backendGeneration: 2 })
      return { content: "Текст\n", revision: "backend-revision", source: LAYER_SOURCE }
    })
    const { result } = setup(withLayer)
    await expect(result.current.loadDoc(FILE_ID, "Доска")).rejects.toThrow()
    expect(useDocStore.getState().openDocs[FILE_ID]).toBeUndefined()
    expect(useDocStore.getState().openDocs["/v/Доска/Доска.canvas"]).toBeUndefined()
  })

  it("writes nothing when the vault switches during fallback readFile of a container note layer", async () => {
    readFile.mockImplementation(async () => {
      useVaultStore.setState({ vault: "/other", backendGeneration: 2 })
      return LAYER_SOURCE
    })
    const { result } = setup(withoutLayer)
    await expect(result.current.loadDoc(FILE_ID, "Доска")).rejects.toThrow()
    expect(useDocStore.getState().openDocs[FILE_ID]).toBeUndefined()
    expect(useDocStore.getState().openDocs["/v/Доска/Доска.canvas"]).toBeUndefined()
  })
})
