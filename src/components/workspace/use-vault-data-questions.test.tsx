// @vitest-environment happy-dom
// The questions of the vault switch and of the migration of ids (docs/notices.md, sections 3, 9 and 10), asked
// in the application before any vault is open. "Cancel" changes nothing; "yes" does what it always did. The
// messages of a failed opening and of the recovery data go to the notification centre without the raw error.
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { confirm } from "@/lib/confirm"
import * as storage from "@/lib/storage"
import { emit, listen } from "@tauri-apps/api/event"
import { VAULT_LEAVING_EVENT } from "./windows/vault-window-lifecycle"
import { StorageOperationError } from "@/lib/storage/operation-error"
import { flushBeforeLeaving } from "./autosave/autosave-lifecycle"
import { useVaultData } from "./use-vault-data"
import { useVaultStore } from "./use-vault-store"
import { useAppNoticesStore } from "./notices/use-app-notices-store"
import { useNoticeToastStore } from "./notices/use-notice-toasts-store"
import { useTreeMessageStore } from "./tree/use-tree-message-store"

vi.mock("@/lib/confirm", () => ({ confirm: vi.fn() }))
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
  emit: vi.fn(async () => {}),
}))
const closeWindow = vi.hoisted(() => ({
  handler: null as null | ((event: { preventDefault: () => void }) => Promise<void>),
  destroy: vi.fn(async () => {}),
}))
const otherWindows = vi.hoisted(() => ({ save: vi.fn(async () => true) }))
vi.mock("@/lib/flush-all-windows", () => ({
  answerFlushRequests: vi.fn(async () => () => {}),
  flushEditingWindows: otherWindows.save,
}))
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    label: "main",
    onCloseRequested: async (handler: NonNullable<typeof closeWindow.handler>) => {
      closeWindow.handler = handler
      return () => {}
    },
    onFocusChanged: async () => () => {},
    destroy: closeWindow.destroy,
  }),
}))
vi.mock("./autosave/autosave-lifecycle", async (original) => ({
  ...(await original<typeof import("./autosave/autosave-lifecycle")>()),
  flushBeforeLeaving: vi.fn(),
  // The real rule, over the mocked flush above.
  mayLeaveAfterFlush: async (generation: number, ask: () => Promise<boolean>) => {
    const { flushBeforeLeaving } = await import("./autosave/autosave-lifecycle")
    return (await flushBeforeLeaving(generation)).safe || (await ask())
  },
}))
vi.mock("@/lib/storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage")>()),
  isTauri: () => true,
  inspectIdMigrations: vi.fn(),
  applyIdMigration: vi.fn(),
  recoverIdMigration: vi.fn(),
  loadVaultData: vi.fn(),
  loadActiveVaultData: vi.fn(),
  startVaultWatcher: vi.fn(async () => {}),
  stopVaultWatcher: vi.fn(async () => {}),
}))

const loaded = (warnings: string[] = []) =>
  ({
    vaultPath: "/new",
    tree: [],
    generation: 2,
    sync: { warnings },
  }) as never
const clean: never[] = []
const unfinished = [{ files: ["a", "b", "c"], journalPath: "journal.json" }] as never

async function load(path: string | null = "/new") {
  const hook = renderHook(() => useVaultData())
  await act(async () => {
    await hook.result.current.loadVault(path)
  })
  // Whatever the mount started on its own has finished too.
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))
  return hook
}

beforeEach(async () => {
  // A vault opened by an earlier test is remembered as the last one and would be reopened on mount.
  window.localStorage.clear()
  await i18n.changeLanguage("ru")
  vi.mocked(confirm).mockReset()
  vi.mocked(storage.inspectIdMigrations).mockReset().mockResolvedValue(clean)
  vi.mocked(storage.applyIdMigration).mockReset()
  vi.mocked(storage.recoverIdMigration)
    .mockReset()
    .mockResolvedValue(undefined as never)
  vi.mocked(storage.loadVaultData).mockReset().mockResolvedValue(loaded())
  vi.mocked(flushBeforeLeaving)
    .mockReset()
    .mockResolvedValue({ flushed: true, participants: 1, safe: true })
  useVaultStore.setState({ ...useVaultStore.getInitialState(), vault: null })
  useAppNoticesStore.setState(useAppNoticesStore.getInitialState())
  useNoticeToastStore.setState(useNoticeToastStore.getInitialState())
})
afterEach(cleanup)

describe("other windows while the vault is switched", () => {
  const leaving = () =>
    vi
      .mocked(emit)
      .mock.calls.filter(([name]) => name === VAULT_LEAVING_EVENT)
      .map(([, payload]) => (payload as { leaving: boolean }).leaving)
  beforeEach(() => {
    vi.mocked(emit).mockClear()
    otherWindows.save.mockReset().mockResolvedValue(true)
    useVaultStore.setState({ vault: "/old", generation: 1 })
  })

  it("stop editing and save before the other vault is opened", async () => {
    otherWindows.save.mockImplementation(async () => {
      expect(leaving()).toEqual([true])
      expect(storage.loadVaultData).not.toHaveBeenCalled()
      return true
    })
    await load()
    expect(otherWindows.save).toHaveBeenCalledTimes(1)
    expect(useVaultStore.getState().vault).toBe("/new")
    expect(leaving()).toEqual([true])
  })

  it("asks when one of them could not keep its text, and lets them edit again on Cancel", async () => {
    otherWindows.save.mockResolvedValue(false)
    vi.mocked(confirm).mockResolvedValue(false)
    await load()
    expect(storage.loadVaultData).not.toHaveBeenCalled()
    expect(leaving()).toEqual([true, false])
  })

  it("lets them edit again when the opening failed", async () => {
    vi.mocked(storage.loadVaultData).mockRejectedValue(new Error("no"))
    await load()
    expect(leaving()).toEqual([true, false])
  })

  it("follows a switch that another window makes", async () => {
    await load("/old")
    const heard = vi.mocked(listen).mock.calls.filter(([name]) => name === VAULT_LEAVING_EVENT)
    const send = (leaves: boolean) =>
      act(() =>
        heard[heard.length - 1][1]({ payload: { leaving: leaves, from: "note-1" } } as never),
      )
    send(true)
    expect(useVaultStore.getState().switching).toBe(true)
    send(false)
    expect(useVaultStore.getState().switching).toBe(false)
  })
})

describe("switching a vault after a failed save", () => {
  beforeEach(() => {
    useVaultStore.setState({ vault: "/old", generation: 1 })
    vi.mocked(flushBeforeLeaving).mockResolvedValue({ flushed: false, participants: 1, safe: true })
  })

  it("asks in the application and says that the drafts are kept; the button is a verb", async () => {
    vi.mocked(confirm).mockResolvedValue(false)
    await load()
    expect(confirm).toHaveBeenCalledTimes(1)
    const question = vi.mocked(confirm).mock.calls[0][0]
    expect(question.destructive).toBe(true)
    expect(question.description).toMatch(/черновик/iu)
  })

  it("stays in the old vault on Cancel: nothing is opened", async () => {
    vi.mocked(confirm).mockResolvedValue(false)
    await load()
    expect(storage.loadVaultData).not.toHaveBeenCalled()
    expect(useVaultStore.getState().vault).toBe("/old")
  })

  it("opens the other vault after yes", async () => {
    vi.mocked(confirm).mockResolvedValue(true)
    await load()
    expect(storage.loadVaultData).toHaveBeenCalledWith("/new", expect.anything())
  })

  it("does not ask when everything was saved", async () => {
    vi.mocked(flushBeforeLeaving).mockResolvedValue({ flushed: true, participants: 1, safe: true })
    await load()
    expect(confirm).not.toHaveBeenCalled()
    expect(storage.loadVaultData).toHaveBeenCalledWith("/new", expect.anything())
  })

  // SAVE-02: the draft could not be written either, so the question must not promise one.
  it("says the text would be lost when the recovery draft was not written, and stays on Cancel", async () => {
    vi.mocked(flushBeforeLeaving).mockResolvedValue({
      flushed: false,
      participants: 1,
      safe: false,
    })
    vi.mocked(confirm).mockResolvedValue(false)
    await load()
    expect(confirm).toHaveBeenCalledTimes(1)
    const question = vi.mocked(confirm).mock.calls[0][0]
    expect(question.destructive).toBe(true)
    expect(question.description).toMatch(/пропадут/iu)
    expect(question.description).not.toMatch(/черновики восстановления сохранены/iu)
    expect(storage.loadVaultData).not.toHaveBeenCalled()
    expect(useVaultStore.getState().vault).toBe("/old")
  })
})

it("shows how far the first opening is, and stops showing it when it fails", async () => {
  vi.mocked(storage.loadVaultData).mockRejectedValueOnce(
    new StorageOperationError("vaultNeedsIds", "vaultNeedsIds"),
  )
  let during: unknown
  vi.mocked(storage.applyIdMigration).mockImplementation(async (_path, onProgress) => {
    onProgress?.(64, 3000)
    during = useVaultStore.getState().preparing
    throw new Error("disk full")
  })
  await load().catch(() => {})
  expect(during).toEqual({ done: 64, total: 3000 })
  expect(useVaultStore.getState().preparing).toBeNull()
  expect(useVaultStore.getState().switching).toBe(false)
})

describe("an unfinished migration of ids", () => {
  it("asks to resume with the number of files, then opens the vault once it is finished", async () => {
    vi.mocked(storage.inspectIdMigrations)
      .mockResolvedValueOnce(unfinished)
      .mockResolvedValue(clean)
    vi.mocked(confirm).mockResolvedValue(true)
    await load()
    const question = vi.mocked(confirm).mock.calls[0][0]
    expect(question.title + (question.description ?? "")).toContain("3")
    expect(storage.recoverIdMigration).toHaveBeenCalledWith(
      "/new",
      "journal.json",
      "resume",
      expect.any(Function),
    )
    expect(storage.loadVaultData).toHaveBeenCalledWith("/new", expect.anything())
  })

  it("rolls back when resuming is declined and the rollback is accepted, and still does not open the vault", async () => {
    vi.mocked(storage.inspectIdMigrations).mockResolvedValue(unfinished)
    vi.mocked(confirm).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    await load()
    expect(confirm).toHaveBeenCalledTimes(2)
    // The second question restores notes from backups: it is dangerous.
    expect(vi.mocked(confirm).mock.calls[1][0].destructive).toBe(true)
    expect(storage.recoverIdMigration).toHaveBeenCalledWith("/new", "journal.json", "rollback")
    expect(storage.loadVaultData).not.toHaveBeenCalled()
  })

  it("is inspect-only when both questions are declined: nothing is changed, the vault is not loaded", async () => {
    vi.mocked(storage.inspectIdMigrations).mockResolvedValue(unfinished)
    vi.mocked(confirm).mockResolvedValue(false)
    await load()
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(storage.recoverIdMigration).not.toHaveBeenCalled()
    expect(storage.applyIdMigration).not.toHaveBeenCalled()
    expect(storage.loadVaultData).not.toHaveBeenCalled()
  })
})

describe("what is said in the centre", () => {
  it("a vault that did not open is a decision with a toast, and the error stays out of the words", async () => {
    vi.mocked(storage.loadVaultData).mockRejectedValue(new Error("ENOENT /Users/me/Секрет"))
    await load()
    const [notice] = useAppNoticesStore.getState().notices
    expect(notice.level).toBe("decision")
    expect(notice.id).toContain("vault")
    expect(JSON.stringify(notice)).not.toContain("ENOENT")
    expect(JSON.stringify(notice)).not.toContain("Секрет")
    expect(useNoticeToastStore.getState().toasts).toHaveLength(1)
  })

  it("recovery data that was kept and not applied is a warning with the number, and no toast", async () => {
    vi.mocked(storage.loadVaultData).mockResolvedValue(
      loaded(["recovery:batch:/Users/me/x", "recovery:trash:1:Missing", "other"]),
    )
    await load()
    const [notice] = useAppNoticesStore.getState().notices
    expect(notice.level).toBe("warning")
    expect(notice.params).toMatchObject({ count: 2 })
    expect(JSON.stringify(notice)).not.toContain("/Users/me")
    expect(useNoticeToastStore.getState().toasts).toEqual([])
  })

  it("takes back what was said about the recovery data and the tree of the vault that was left", async () => {
    vi.mocked(storage.loadVaultData).mockResolvedValue(
      loaded(["recovery:relation-blocked:op-1", "recovery:trash:1:Missing"]),
    )
    const hook = await load()
    expect(useAppNoticesStore.getState().notices).toHaveLength(2)
    useTreeMessageStore.getState().show({
      id: "delete-failed",
      level: "warning",
      titleKey: "workspace.deleteManyFailed",
    })
    vi.mocked(storage.loadVaultData).mockResolvedValue({
      ...(loaded() as object),
      vaultPath: "/other",
      generation: 3,
    } as never)
    await act(async () => {
      await hook.result.current.loadVault("/other")
    })
    expect(useVaultStore.getState().vault).toBe("/other")
    expect(useAppNoticesStore.getState().notices).toEqual([])
    expect(useTreeMessageStore.getState().message).toBeNull()
  })

  it("says nothing when there is no recovery data", async () => {
    await load()
    expect(useAppNoticesStore.getState().notices).toEqual([])
  })

  it("posts blocked relation journals only to the read-only databases warning", async () => {
    vi.mocked(storage.loadVaultData).mockResolvedValue(
      loaded(["recovery:relation-blocked:op-1", "recovery:relation-schema-blocked:op-2", "other"]),
    )
    await load()
    const notices = useAppNoticesStore.getState().notices
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({
      id: "recovery-blocked-databases",
      level: "warning",
      titleKey: "notices.app.recoveryBlockedDatabases.title",
      lineKey: "notices.app.recoveryBlockedDatabases.line",
    })
    expect(useNoticeToastStore.getState().toasts).toEqual([])
    const opened = vi.fn()
    window.addEventListener("amby:open-panel-request", opened, { once: true })
    await notices[0].action?.run()
    expect(opened.mock.calls[0][0].detail).toEqual({ panelId: "archive" })
  })

  it("says which folders could not be read, and opens the vault", async () => {
    vi.mocked(storage.loadVaultData).mockResolvedValue(loaded(["closed-folder:Private"]))
    await load()
    expect(useVaultStore.getState().vault).toBe("/new")
    expect(useAppNoticesStore.getState().notices).toMatchObject([
      { id: "unreadable-folders", level: "warning", params: { count: 1, names: "«Private»" } },
    ])
  })

  it("posts both warnings when blocked relation journals and other recovery notices exist", async () => {
    vi.mocked(storage.loadVaultData).mockResolvedValue(
      loaded([
        "recovery:relation-blocked:op-1",
        "recovery:batch:/Users/me/x",
        "recovery:trash:1:Missing",
      ]),
    )
    await load()
    const notices = useAppNoticesStore.getState().notices
    const blocked = notices.find((notice) => notice.id === "recovery-blocked-databases")
    const general = notices.find((notice) => notice.id === "recovery-notices")
    expect(blocked).toMatchObject({
      level: "warning",
      titleKey: "notices.app.recoveryBlockedDatabases.title",
      lineKey: "notices.app.recoveryBlockedDatabases.line",
    })
    expect(general).toMatchObject({
      level: "warning",
      titleKey: "notices.app.recoveryNotices.title",
      lineKey: "notices.app.recoveryNotices.line",
      params: { count: 2 },
    })
    expect(useNoticeToastStore.getState().toasts).toEqual([])
  })
})

// SAVE-02: closing the window must not lose text that is neither in its file nor in a recovery draft.
describe("closing the window", () => {
  async function requestClose() {
    await load(null)
    expect(closeWindow.handler).not.toBeNull()
    await act(async () => {
      await closeWindow.handler!({ preventDefault: () => {} })
    })
  }

  beforeEach(() => {
    closeWindow.handler = null
    closeWindow.destroy.mockClear()
  })

  it("closes without a question when every edit is saved or in a draft", async () => {
    await requestClose()
    expect(confirm).not.toHaveBeenCalled()
    expect(closeWindow.destroy).toHaveBeenCalledOnce()
  })

  it("stays open when the text would be lost and the person keeps the window", async () => {
    vi.mocked(flushBeforeLeaving).mockResolvedValue({
      flushed: false,
      participants: 1,
      safe: false,
    })
    vi.mocked(confirm).mockResolvedValue(false)
    await requestClose()
    expect(confirm).toHaveBeenCalledTimes(1)
    const question = vi.mocked(confirm).mock.calls[0][0]
    expect(question.destructive).toBe(true)
    expect(question.description).toMatch(/пропадут/iu)
    expect(closeWindow.destroy).not.toHaveBeenCalled()
  })

  it("closes when the person chooses to close without saving", async () => {
    vi.mocked(flushBeforeLeaving).mockResolvedValue({
      flushed: false,
      participants: 1,
      safe: false,
    })
    vi.mocked(confirm).mockResolvedValue(true)
    await requestClose()
    expect(closeWindow.destroy).toHaveBeenCalledOnce()
  })
})
