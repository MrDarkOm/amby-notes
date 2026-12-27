// @vitest-environment happy-dom
// A deletion that was refused is said where it was asked for (docs/notices.md, sections 3 and 4): in one
// place, never two, with the reason when the code of the failure is known, and without the text of the error.
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { confirm } from "@/lib/confirm"
import { StorageOperationError, type TreeItem } from "@/lib/storage"
import { useDocumentCrud } from "./use-document-crud"
import { refusalError } from "./delete-refusal"
import { DEFAULT_PREFS } from "../app-config"
import { useSettingsStore } from "../use-settings-store"
import { useVaultStore } from "../use-vault-store"
import { useTreeMessageStore } from "../tree/use-tree-message-store"
import { NoteNotices } from "../note-notices/note-notices"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { useDeleteRows } from "../database/use-row-menu"

const deleteItem = vi.fn()
const archiveItem = vi.fn()

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  deleteItem: (...args: unknown[]) => deleteItem(...args),
  archiveItem: (...args: unknown[]) => archiveItem(...args),
}))
vi.mock("@/lib/confirm", () => ({ confirm: vi.fn() }))

const TREE: TreeItem[] = [{ id: "n1", path: "/v/План.md", name: "План", type: "file" }]
const refused = (code: "recoveryRequired" | "permissionDenied" | "trashUnavailable") =>
  new StorageOperationError(code, `${code}: /Users/me/secret`)

function setup() {
  const applyMutation = vi.fn()
  const hook = renderHook(() =>
    useDocumentCrud({
      vault: "/v",
      treeItems: TREE,
      setTreeItems: vi.fn(),
      refreshTreePaths: vi.fn(),
      setOpenCanvases: vi.fn(),
      setOpenSketches: vi.fn(),
      setPendingRenameId: vi.fn(),
      autosave: { discard: vi.fn() } as never,
      autosaveKey: (id: string) => id as never,
      handleApplyMutation: applyMutation,
      handleContentChange: vi.fn(),
      handleContentDirty: vi.fn(),
      loadDoc: vi.fn(),
      releaseUnusedDocumentBuffers: vi.fn(),
      recoveryScope: { vault: "/v", generation: 1 } as never,
    }),
  )
  return { ...hook, applyMutation }
}

const tree = () => useTreeMessageStore.getState().message
const card = () => useNoteNoticesStore.getState().deleteRefused.n1

beforeEach(async () => {
  await i18n.changeLanguage("en")
  deleteItem.mockReset()
  archiveItem.mockReset()
  vi.mocked(confirm).mockReset().mockResolvedValue(true)
  useVaultStore.setState({ vault: "/v", switching: false })
  useSettingsStore.setState({
    prefs: { ...DEFAULT_PREFS, files: { ...DEFAULT_PREFS.files, deleteMode: "permanent" } },
  })
  useTreeMessageStore.getState().dismiss()
  useNoteNoticesStore.setState(useNoteNoticesStore.getInitialState())
})
afterEach(cleanup)

describe("where a refused deletion is said", () => {
  it.each([
    ["recoveryRequired", "notices.tree.deleteHeld"],
    ["permissionDenied", "notices.tree.deleteNoAccess"],
  ] as const)("names the reason of %s under the tree", async (code, lineKey) => {
    deleteItem.mockRejectedValue(refused(code))
    const { result, applyMutation } = setup()
    await act(async () => void (await result.current.handleDeleteFiles(["n1"])))
    expect(tree()?.lineKey).toBe(lineKey)
    expect(i18n.t(lineKey)).not.toBe(lineKey)
    expect(JSON.stringify(tree())).not.toContain("secret")
    expect(card()).toBeUndefined()
    expect(applyMutation).not.toHaveBeenCalled()
  })

  it("says it in the note only, when the note asked", async () => {
    deleteItem.mockRejectedValue(refused("recoveryRequired"))
    const { result } = setup()
    await act(async () => void (await result.current.handleDeleteFile("n1", "delete", "note")))
    expect(tree()).toBeNull()
    expect(card()?.lineKey).toBe("notices.tree.deleteHeld")
  })

  it("hands it back to a database, and says it nowhere else", async () => {
    deleteItem.mockRejectedValue(refused("permissionDenied"))
    const { result } = setup()
    let refusal: Awaited<ReturnType<typeof result.current.handleDeleteFile>>
    await act(async () => {
      refusal = await result.current.handleDeleteFile("n1", "delete", "caller")
    })
    expect(tree()).toBeNull()
    expect(card()).toBeUndefined()
    const text = refusalError(refusal!).message
    expect(text).toContain(i18n.t("notices.tree.deleteNoAccess"))
    expect(text).not.toContain("secret")
  })

  it("leaves the note with a button to archive it when the trash refused", async () => {
    useSettingsStore.setState({
      prefs: { ...DEFAULT_PREFS, files: { ...DEFAULT_PREFS.files, deleteMode: "system" } },
    })
    deleteItem.mockRejectedValue(refused("trashUnavailable"))
    archiveItem.mockResolvedValue({
      primaryId: null,
      primaryPath: null,
      pathChanges: [],
      deletedPaths: [],
    })
    const { result } = setup()
    const deletion = result.current.handleDeleteFile("n1", "delete", "note")
    await waitFor(() => expect(result.current.deleteConfirmationDialog).not.toBeNull())
    await act(async () => {
      result.current.deleteConfirmationDialog?.props.onConfirm(false)
      await deletion
    })
    await act(async () => card()?.retryArchive?.())
    expect(archiveItem).toHaveBeenCalledExactlyOnceWith("/v", "/v/План.md")
    expect(card()).toBeUndefined()
    expect(tree()).toBeNull()
  })

  it("hands the refusal of the archive offer back to the database too", async () => {
    useSettingsStore.setState({
      prefs: { ...DEFAULT_PREFS, files: { ...DEFAULT_PREFS.files, deleteMode: "system" } },
    })
    deleteItem.mockRejectedValue(refused("trashUnavailable"))
    archiveItem.mockRejectedValue(refused("permissionDenied"))
    const { result } = setup()
    const deletion = result.current.handleDeleteFile("n1", "delete", "caller")
    await waitFor(() => expect(result.current.deleteConfirmationDialog).not.toBeNull())
    let refusal: Awaited<typeof deletion>
    await act(async () => {
      result.current.deleteConfirmationDialog?.props.onConfirm(false)
      refusal = await deletion
    })
    let second: unknown
    await act(async () => {
      second = await refusal?.retryArchive?.()
    })
    expect(second).toMatchObject({ lineKey: "notices.tree.deleteNoAccess" })
    expect(tree()).toBeNull()
    expect(card()).toBeUndefined()
  })

  it("shows the card of the note, and lets it be closed", async () => {
    useNoteNoticesStore.getState().setDeleteRefused("n1", {
      titleKey: "workspace.deleteManyFailed",
      params: { failed: 1, total: 1 },
      lineKey: "notices.tree.deleteHeld",
      archive: false,
    })
    render(<NoteNotices document={{ id: "n1", path: "/v/План.md" }} warningKey={null} />)
    fireEvent.click(screen.getByTestId("note-notices-strip"))
    const shown = await screen.findByTestId("note-notice-delete-refused")
    expect(shown.textContent).toContain(i18n.t("noteNotices.deleteFailedTitle"))
    expect(shown.textContent).toContain(i18n.t("notices.tree.deleteHeld"))
    fireEvent.click(screen.getByRole("button", { name: i18n.t("common.close") }))
    expect(card()).toBeUndefined()
  })

  it("tells the database when ticked rows could not all be deleted, and reloads them", async () => {
    const refresh = vi.fn()
    const onError = vi.fn()
    const onDeleteMany = vi.fn().mockRejectedValue(new Error("said"))
    const { result } = renderHook(() =>
      useDeleteRows({
        actions: { favorites: new Set(), onDeleteMany },
        locked: false,
        refresh,
        onError,
      }),
    )
    await act(() => result.current!(["n1"]))
    expect(onError).toHaveBeenCalledTimes(1)
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})
