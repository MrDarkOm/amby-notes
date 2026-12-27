// @vitest-environment happy-dom
// A layer action the core refused is said once, where it was asked for: in the note, or under the tree.
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { confirm } from "@/lib/confirm"
import * as storage from "@/lib/storage"
import { useLayers } from "./use-layers"
import { useDocumentCrud } from "./file-actions/use-document-crud"
import { useViewStateStore } from "./use-view-state-store"
import { useTreeMessageStore } from "./tree/use-tree-message-store"
import { useNoteNoticesStore } from "./note-notices/use-note-notices-store"
import { NoteNotices } from "./note-notices/note-notices"

vi.mock("@/lib/confirm", () => ({ confirm: vi.fn() }))

const doc = {
  id: "n1",
  title: "Plan",
  path: "/v/Plan/Plan.md",
  content: "",
  source: "",
  created: "",
  modified: "",
  wordCount: 0,
}
const TREE: storage.TreeItem[] = [
  { id: "n1", path: doc.path, name: "Plan", type: "file" },
  { id: "c1", path: "/v/Draw.canvas", name: "Draw", type: "canvas" },
]
const refused = () =>
  new storage.StorageOperationError("recoveryRequired", "recoveryRequired: /Users/me/secret")

const layers = () =>
  renderHook(() =>
    useLayers({
      vault: "/v",
      databasesEnabled: false,
      backendGeneration: 1,
      currentDoc: doc,
      treeItems: TREE,
      refreshTreePaths: vi.fn(async () => TREE),
      applyMutationResult: vi.fn(() => true),
    }),
  )
const tree = () => useTreeMessageStore.getState().message
const card = () => useNoteNoticesStore.getState().layerRefused.n1
const expectInNoteOnly = () => {
  expect(card()?.lineKey).toBe("notices.tree.layerHeld")
  expect(card()?.titleKey).toBe("notices.tree.layerFailed")
  expect(JSON.stringify(card())).not.toContain("secret")
  expect(tree()).toBeNull()
}

beforeEach(async () => {
  await i18n.changeLanguage("en")
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(storage, "noteLayers").mockResolvedValue({
    note: true,
    canvas: false,
    sketch: false,
    database: false,
  })
  vi.mocked(confirm).mockResolvedValue(true)
  useViewStateStore.setState({ activeLayers: {}, linkedLayersByDoc: {} })
  useTreeMessageStore.getState().dismiss()
  useNoteNoticesStore.setState(useNoteNoticesStore.getInitialState())
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("a refused layer action", () => {
  it("is said in the note when a layer could not be created", async () => {
    vi.spyOn(storage, "createLayer").mockRejectedValue(refused())
    const { result } = layers()
    await act(() => result.current.handleLayerChange("sketch"))
    expectInNoteOnly()
  })

  it.each(["handleUnlinkLayer", "handleDeleteLayer"] as const)(
    "is said in the note by %s",
    async (action) => {
      vi.spyOn(storage, "unlinkLayer").mockRejectedValue(refused())
      vi.spyOn(storage, "deleteLayer").mockRejectedValue(refused())
      const { result } = layers()
      await act(() => result.current[action]("canvas"))
      expectInNoteOnly()
    },
  )

  it("is said under the tree when the tree asked to attach a layer", async () => {
    vi.spyOn(storage, "createLayer").mockRejectedValue(refused())
    const { result } = layers()
    await act(() => result.current.handleAttachLayerToFile("n1", "canvas"))
    expect(tree()?.lineKey).toBe("notices.tree.layerHeld")
    expect(card()).toBeUndefined()
  })

  it("is said under the tree when a drawing could not be attached to a note", async () => {
    vi.spyOn(storage, "attachCanvasToNote").mockRejectedValue(refused())
    const { result } = renderHook(() =>
      useDocumentCrud({
        vault: "/v",
        treeItems: TREE,
        autosaveKey: (id: string) => id as never,
        recoveryScope: { vault: "/v", generation: 1 } as never,
      } as never),
    )
    await act(() => result.current.handleAttachCanvasToNote("c1"))
    expect(tree()?.lineKey).toBe("notices.tree.layerHeld")
    expect(tree()?.params).toEqual({ name: "Draw" })
  })

  it("leaves the note with a card that can be closed, gone at the next attempt", async () => {
    const create = vi.spyOn(storage, "createLayer").mockRejectedValueOnce(refused())
    const { result } = layers()
    await act(() => result.current.handleLayerChange("sketch"))
    render(<NoteNotices document={{ id: "n1", path: doc.path }} warningKey={null} />)
    fireEvent.click(screen.getByTestId("note-notices-strip"))
    const shown = await screen.findByTestId("note-notice-layer-refused")
    expect(shown.textContent).toContain(i18n.t("notices.tree.layerFailed", { name: "Plan" }))
    expect(shown.textContent).toContain(i18n.t("notices.tree.layerHeld"))
    create.mockResolvedValueOnce({
      kind: "sketch",
      notePath: doc.path,
      layerPath: "/v/Plan/Plan.excalidraw",
      pathChanges: [],
    })
    await act(() => result.current.handleLayerChange("sketch"))
    expect(card()).toBeUndefined()
  })
})
