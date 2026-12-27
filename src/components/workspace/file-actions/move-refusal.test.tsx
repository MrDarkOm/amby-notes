// @vitest-environment happy-dom
// A move that failed is said where it was asked for, once: under the tree, in the note, or back to the
// database (docs/notices.md, sections 3 and 4), with the reason when the code of the failure is known.
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { StorageOperationError, type TreeItem } from "@/lib/storage"
import { useDocumentMutations } from "./use-document-mutations"
import { useTreeMessageStore } from "../tree/use-tree-message-store"
import { NoteNotices } from "../note-notices/note-notices"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"

const moveItem = vi.fn()

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  moveItem: (...args: unknown[]) => moveItem(...args),
  getNoteProperties: async () => [],
}))

const TREE: TreeItem[] = [
  { id: "n1", path: "/v/План.md", name: "План", type: "file" },
  { id: "f1", path: "/v/Папка", name: "Папка", type: "folder", children: [] },
]
const refused = (code: "recoveryRequired" | "permissionDenied" | "alreadyExists") =>
  new StorageOperationError(code, `${code}: /Users/me/secret`)

const setup = () =>
  renderHook(() =>
    useDocumentMutations({
      vault: "/v",
      treeItems: TREE,
      setTreeItems: vi.fn(),
      refreshTree: vi.fn(),
      backendGeneration: 1,
      autosave: { flush: vi.fn() } as never,
      autosaveKey: (id: string) => id as never,
      handleApplyMutation: vi.fn(),
      handleSelect: vi.fn(),
      recoveryScope: { vault: "/v", generation: 1 } as never,
    } as never),
  )

const tree = () => useTreeMessageStore.getState().message
const card = () => useNoteNoticesStore.getState().moveRefused.n1

beforeEach(async () => {
  await i18n.changeLanguage("en")
  moveItem.mockReset()
  vi.spyOn(console, "error").mockImplementation(() => {})
  useTreeMessageStore.getState().dismiss()
  useNoteNoticesStore.setState(useNoteNoticesStore.getInitialState())
})
afterEach(cleanup)

describe("where a failed move is said", () => {
  it.each([
    ["recoveryRequired", "notices.tree.moveHeld"],
    ["permissionDenied", "notices.tree.moveNoAccess"],
    ["alreadyExists", "notices.tree.moveNameTaken"],
  ] as const)("names the reason of %s under the tree", async (code, lineKey) => {
    moveItem.mockRejectedValue(refused(code))
    const { result } = setup()
    await act(async () => void (await result.current.handleMoveItem(["n1"], "f1")))
    expect(tree()?.lineKey).toBe(lineKey)
    expect(i18n.t(lineKey)).not.toBe(lineKey)
    expect(JSON.stringify(tree())).not.toContain("secret")
    expect(card()).toBeUndefined()
  })

  it("says it in the note only, when the note asked, until the next attempt", async () => {
    moveItem.mockRejectedValueOnce(refused("recoveryRequired"))
    const { result } = setup()
    await act(async () => void (await result.current.handleMoveItem(["n1"], "f1", "note")))
    expect(tree()).toBeNull()
    expect(card()?.lineKey).toBe("notices.tree.moveHeld")

    moveItem.mockResolvedValueOnce({
      primaryId: null,
      primaryPath: null,
      pathChanges: [],
      deletedPaths: [],
    })
    await act(async () => void (await result.current.handleMoveItem(["n1"], "f1", "note")))
    expect(card()).toBeUndefined()
  })

  it("hands it back to a database, and says it nowhere else", async () => {
    moveItem.mockRejectedValue(refused("permissionDenied"))
    const told = vi.fn()
    const { result } = setup()
    await act(async () => void (await result.current.handleMoveItem(["n1"], "f1", told)))
    expect(told).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ lineKey: "notices.tree.moveNoAccess" }),
    )
    expect(tree()).toBeNull()
    expect(card()).toBeUndefined()
  })

  it("shows the card of the note, and lets it be closed", async () => {
    useNoteNoticesStore.getState().setMoveRefused("n1", {
      titleKey: "notices.tree.moveFailed",
      params: { name: "План" },
      lineKey: "notices.tree.moveHeld",
    })
    render(<NoteNotices document={{ id: "n1", path: "/v/План.md" }} warningKey={null} />)
    fireEvent.click(screen.getByTestId("note-notices-strip"))
    const shown = await screen.findByTestId("note-notice-move-refused")
    expect(shown.textContent).toContain(i18n.t("noteNotices.moveFailedTitle"))
    expect(shown.textContent).toContain(i18n.t("notices.tree.moveHeld"))
    fireEvent.click(screen.getByRole("button", { name: i18n.t("common.close") }))
    expect(card()).toBeUndefined()
  })
})
