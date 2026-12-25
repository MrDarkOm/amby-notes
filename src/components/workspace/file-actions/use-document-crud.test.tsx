// @vitest-environment happy-dom
// Deleting files (docs/notices.md, sections 3 and 9): a permanent deletion is asked in the application every
// time and "Cancel" deletes nothing; a failure of the move to the system bin is said under the tree, with the
// numbers and without the text of the error, which goes to the log.
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { confirm } from "@/lib/confirm"
import { StorageOperationError, type FsMutationResult, type TreeItem } from "@/lib/storage"
import { useDocumentCrud } from "./use-document-crud"
import { DEFAULT_PREFS } from "../app-config"
import { useSettingsStore } from "../use-settings-store"
import { useVaultStore } from "../use-vault-store"
import { logger } from "@/lib/logger"
import { useTreeMessageStore } from "../tree/use-tree-message-store"

const deleteItem = vi.fn()
const archiveItem = vi.fn()
const createNote = vi.fn()
const createFolder = vi.fn()

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  deleteItem: (...args: unknown[]) => deleteItem(...args),
  archiveItem: (...args: unknown[]) => archiveItem(...args),
  createNote: (...args: unknown[]) => createNote(...args),
  createFolder: (...args: unknown[]) => createFolder(...args),
}))
vi.mock("@/lib/confirm", () => ({ confirm: vi.fn() }))

const TREE: TreeItem[] = [
  { id: "n1", path: "/v/План.md", name: "План", type: "file" },
  { id: "n2", path: "/v/Идея.md", name: "Идея", type: "file" },
]
const deleted: FsMutationResult = {
  primaryId: null,
  primaryPath: null,
  pathChanges: [],
  deletedPaths: ["/v/План.md"],
}

function setup(tree: TreeItem[] = TREE, handleApplyMutation = vi.fn().mockReturnValue(true)) {
  return renderHook(() =>
    useDocumentCrud({
      vault: "/v",
      treeItems: tree,
      setTreeItems: vi.fn(),
      refreshTreePaths: vi.fn().mockResolvedValue(tree),
      setOpenCanvases: vi.fn(),
      setOpenSketches: vi.fn(),
      setPendingRenameId: vi.fn(),
      autosave: { discard: vi.fn() } as never,
      autosaveKey: (id: string) => id as never,
      handleApplyMutation,
      handleContentChange: vi.fn(),
      handleContentDirty: vi.fn(),
      loadDoc: vi.fn(),
      releaseUnusedDocumentBuffers: vi.fn().mockResolvedValue(undefined),
      recoveryScope: { vault: "/v", generation: 1 } as never,
    }),
  )
}

beforeEach(async () => {
  await i18n.changeLanguage("ru")
  deleteItem.mockReset().mockResolvedValue(deleted)
  archiveItem.mockReset().mockResolvedValue(deleted)
  createNote.mockReset()
  createFolder.mockReset()
  vi.mocked(confirm).mockReset().mockResolvedValue(true)
  useVaultStore.setState({ vault: "/v", switching: false })
  useSettingsStore.setState({
    prefs: { ...DEFAULT_PREFS, files: { ...DEFAULT_PREFS.files, deleteMode: "permanent" } },
  })
  useTreeMessageStore.getState().dismiss()
})
afterEach(cleanup)

describe("permanent deletion", () => {
  it("asks in the application, says it cannot be undone, and deletes nothing on Cancel", async () => {
    vi.mocked(confirm).mockResolvedValue(false)
    const { result } = setup()
    await act(() => result.current.handleDeleteFiles(["n1"]))
    expect(confirm).toHaveBeenCalledTimes(1)
    const question = vi.mocked(confirm).mock.calls[0][0]
    expect(question.destructive).toBe(true)
    expect(question.title).toContain("План")
    expect(deleteItem).not.toHaveBeenCalled()
  })

  it("deletes after yes", async () => {
    const { result } = setup()
    await act(() => result.current.handleDeleteFiles(["n1"]))
    expect(deleteItem).toHaveBeenCalledWith("/v", "/v/План.md", "permanent")
  })

  it("asks once for several files and puts the number in the question", async () => {
    vi.mocked(confirm).mockResolvedValue(false)
    const { result } = setup()
    await act(() => result.current.handleDeleteFiles(["n1", "n2"]))
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(vi.mocked(confirm).mock.calls[0][0].title).toContain("2")
  })
})

describe("a failed deletion", () => {
  it("is told under the tree with the numbers, and the text of the error stays out", async () => {
    deleteItem.mockRejectedValue(new Error("EACCES /Users/me/secret"))
    const { result } = setup()
    await act(() => result.current.handleDeleteFiles(["n1", "n2"]))
    const message = useTreeMessageStore.getState().message
    expect(message).not.toBeNull()
    expect(message?.level).toBe("warning")
    const text = i18n.t(message!.titleKey, message!.params ?? {})
    expect(text).toContain("2")
    // Nothing was deleted, so the line may not say that the rest was handled.
    expect(message?.lineKey).toBe("notices.tree.moveKept")
    expect(JSON.stringify(message)).not.toContain("EACCES")
    expect(JSON.stringify(message)).not.toContain("secret")
  })

  it("speaks of the archive when it was the archive that failed", async () => {
    archiveItem.mockRejectedValue(new Error("EACCES"))
    const { result } = setup()
    await act(() => result.current.handleDeleteFiles(["n1"], "archive"))
    const message = useTreeMessageStore.getState().message
    expect(i18n.t(message!.titleKey, message!.params ?? {})).toBe("Не удалось архивировать 1 из 1.")
    expect(message?.lineKey).toBe("notices.tree.moveKept")
  })

  it("shows a single localized warning when the system trash refuses an item", async () => {
    useSettingsStore.setState({
      prefs: { ...DEFAULT_PREFS, files: { ...DEFAULT_PREFS.files, deleteMode: "system" } },
    })
    deleteItem.mockRejectedValue(new Error("Recycle Bin refusal at /v/План.md"))
    const applyMutation = vi.fn()
    const { result } = setup(TREE, applyMutation)
    const shown = vi.fn()
    const unsubscribe = useTreeMessageStore.subscribe(({ message }) => {
      if (message) shown(message)
    })
    try {
      const deletion = result.current.handleDeleteFiles(["n1"])
      await waitFor(() => expect(result.current.deleteConfirmationDialog).not.toBeNull())
      await act(async () => {
        result.current.deleteConfirmationDialog?.props.onConfirm(false)
        await deletion
      })
      expect(deleteItem).toHaveBeenCalledExactlyOnceWith("/v", "/v/План.md", "system")
      expect(applyMutation).not.toHaveBeenCalled()
      expect(shown).toHaveBeenCalledTimes(1)
      const message = useTreeMessageStore.getState().message
      expect(message?.level).toBe("warning")
      expect(i18n.t(message!.titleKey, message!.params ?? {})).toBe("Не удалось удалить 1 из 1.")
      expect(JSON.stringify(message)).not.toContain("Recycle Bin refusal")
    } finally {
      unsubscribe()
    }
  })

  const noTrash = () =>
    new StorageOperationError("trashUnavailable", "trashUnavailable: no bin for /v/Идея.md")

  it("names a trash that refused, and the offered archive takes only what was refused", async () => {
    deleteItem.mockResolvedValueOnce(deleted).mockRejectedValueOnce(noTrash())
    const { result } = setup()
    await act(() => result.current.handleDeleteFiles(["n1", "n2"]))
    const message = useTreeMessageStore.getState().message
    expect(i18n.t(message!.lineKey!)).toMatch(/корзина.*не приняла.*Ничего не удалено.*архив/u)
    expect(JSON.stringify(message)).not.toContain("no bin")
    expect(archiveItem).not.toHaveBeenCalled()
    await act(async () => message?.action?.run())
    expect(archiveItem).toHaveBeenCalledExactlyOnceWith("/v", "/v/Идея.md")
    expect(deleteItem).toHaveBeenCalledTimes(2)
  })

  it("offers no archive when something else failed too", async () => {
    deleteItem.mockRejectedValueOnce(noTrash()).mockRejectedValueOnce(new Error("refused"))
    const { result } = setup()
    await act(() => result.current.handleDeleteFiles(["n1", "n2"]))
    expect(useTreeMessageStore.getState().message?.action).toBeUndefined()
    expect(useTreeMessageStore.getState().message?.lineKey).toBe("notices.tree.moveKept")
  })

  it("says that the rest was handled only when a part of it was", async () => {
    deleteItem.mockResolvedValueOnce(deleted).mockRejectedValueOnce(new Error("refused"))
    const { result } = setup()
    await act(() => result.current.handleDeleteFiles(["n1", "n2"]))
    expect(useTreeMessageStore.getState().message?.lineKey).toBe("notices.tree.deleteLine")
  })

  it("is silent when everything was deleted", async () => {
    const { result } = setup()
    await act(() => result.current.handleDeleteFiles(["n1"]))
    expect(useTreeMessageStore.getState().message).toBeNull()
  })
})

describe("a root note named like the vault folder (CORE-01)", () => {
  // The vault is `/v`, so `/v/v.md` looks like the main note of a bundle whose folder is the vault.
  const ROOT_TREE: TreeItem[] = [
    { id: "r1", path: "/v/v.md", name: "v", type: "file" },
    { id: "n2", path: "/v/Идея.md", name: "Идея", type: "file" },
  ]

  it("is deleted as a note, and the other selected note is deleted too", async () => {
    const { result } = setup(ROOT_TREE)
    await act(() => result.current.handleDeleteFiles(["r1", "n2"]))
    expect(deleteItem).toHaveBeenCalledWith("/v", "/v/v.md", "permanent")
    expect(deleteItem).toHaveBeenCalledWith("/v", "/v/Идея.md", "permanent")
    expect(deleteItem).toHaveBeenCalledTimes(2)
  })
})

describe("a failed creation (audit UI-02)", () => {
  it("says under the tree that the note was not created, with the code in the log and not in the console", async () => {
    createNote.mockRejectedValue(new Error("EACCES /Users/me/secret"))
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})
    const logged = vi.spyOn(logger, "error").mockImplementation(() => null)
    const { result } = setup()
    await act(() => result.current.handleNewFileIn(null))
    const message = useTreeMessageStore.getState().message
    expect(message?.level).toBe("warning")
    expect(message?.titleKey).toBe("notices.tree.createNoteFailed")
    expect(i18n.t(message!.titleKey)).not.toBe(message!.titleKey)
    expect(JSON.stringify(message)).not.toContain("EACCES")
    expect(logged).toHaveBeenCalledWith("file.create_note_failed", expect.anything())
    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
    logged.mockRestore()
  })

  it("says under the tree that the folder was not created", async () => {
    createFolder.mockRejectedValue(new Error("EEXIST"))
    vi.spyOn(logger, "error").mockImplementation(() => null)
    const { result } = setup()
    await act(() => result.current.handleNewFolderIn(null, "Папка"))
    expect(useTreeMessageStore.getState().message?.titleKey).toBe("notices.tree.createFolderFailed")
  })
})
