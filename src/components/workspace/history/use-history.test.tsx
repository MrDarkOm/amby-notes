// @vitest-environment happy-dom
// Putting a version back is not asked about (docs/notices.md, section 9): the text it replaces becomes a
// version first, so nothing is lost, and the notice says where the previous state is. Before it the
// unsaved text is written to the file, and if that cannot be done nothing is restored.
import { act, renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { StorageOperationError } from "@/lib/storage/operation-error"
import { confirm } from "@/lib/confirm"
import { SyncPortError } from "@/lib/storage/sync-port"
import { useVaultStore } from "../use-vault-store"
import { useHistory } from "./use-history"

const storage = vi.hoisted(() => ({
  cleanupHistory: vi.fn(),
  deleteSnapshot: vi.fn(),
  getHistoryStats: vi.fn(),
  listSnapshots: vi.fn(),
  previewHistoryCleanup: vi.fn(),
  readFile: vi.fn(),
  readSnapshotText: vi.fn(),
  restoreSnapshot: vi.fn(),
  isTauri: vi.fn(() => false),
}))
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  ...storage,
}))
const events = vi.hoisted(() => new Map<string, () => void>())
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, handler: () => void) => {
    events.set(name, handler)
    return () => {
      events.delete(name)
    }
  }),
}))
vi.mock("@/lib/confirm", () => ({ confirm: vi.fn() }))
const flush = vi.hoisted(() => vi.fn())
vi.mock("../autosave/autosave-lifecycle", () => ({ flushAutosaveGeneration: flush }))

const sync = vi.hoisted(() => ({ port: null as null | Record<string, unknown> }))
vi.mock("@/lib/storage/sync-port", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage/sync-port")>()),
  resolveSyncPort: () => sync.port,
}))

const ENTRY = { id: "s1", createdAtMs: 1, reason: "note-save", sizeBytes: 3 }

beforeEach(async () => {
  await i18n.changeLanguage("ru")
  vi.clearAllMocks()
  events.clear()
  storage.isTauri.mockReturnValue(false)
  storage.listSnapshots.mockResolvedValue([ENTRY])
  storage.getHistoryStats.mockResolvedValue({ snapshotCount: 1, noteCount: 1, sizeBytes: 3 })
  storage.restoreSnapshot.mockResolvedValue("/v/Note.md")
  flush.mockResolvedValue({ flushed: true })
  useVaultStore.setState({ generation: 1 })
})

describe("restoring a version", () => {
  it("asks nothing, restores, and says the previous state is in the history", async () => {
    const { result } = renderHook(() => useHistory("/v/Note.md"))
    await waitFor(() => expect(result.current.snapshots).toHaveLength(1))
    await act(async () => {
      await result.current.restore(ENTRY)
    })
    expect(confirm).not.toHaveBeenCalled()
    expect(storage.restoreSnapshot).toHaveBeenCalledWith("s1")
    expect(result.current.notice).toContain("сохранено в истории")
  })

  it("reloads the note when the same file comes back under another spelling of its folder", async () => {
    const reload = vi.fn()
    storage.restoreSnapshot.mockResolvedValueOnce("/private/v/Note.md")
    const { result } = renderHook(() => useHistory("/v/Note.md", reload))
    await waitFor(() => expect(result.current.snapshots).toHaveLength(1))
    await act(async () => {
      await result.current.restore(ENTRY)
    })
    expect(reload).toHaveBeenCalledOnce()
  })

  it("names the separate copy without reloading the original", async () => {
    const reload = vi.fn()
    storage.restoreSnapshot.mockResolvedValueOnce("/v/Note (recovered).md")
    const { result } = renderHook(() => useHistory("/v/Note.md", reload))
    await waitFor(() => expect(result.current.snapshots).toHaveLength(1))
    await act(async () => {
      await result.current.restore(ENTRY)
    })
    expect(result.current.notice).toContain("Note (recovered).md")
    expect(reload).not.toHaveBeenCalled()
  })

  it("restores nothing when the open text could not be written first", async () => {
    flush.mockResolvedValue({ flushed: false })
    const { result } = renderHook(() => useHistory("/v/Note.md"))
    await waitFor(() => expect(result.current.snapshots).toHaveLength(1))
    await act(async () => {
      await result.current.restore(ENTRY)
    })
    expect(storage.restoreSnapshot).not.toHaveBeenCalled()
    expect(result.current.error).not.toBe("")
  })

  it("says the file changed meanwhile and rereads the list", async () => {
    storage.restoreSnapshot.mockRejectedValue(
      new StorageOperationError("revisionConflict", "changed"),
    )
    const { result } = renderHook(() => useHistory("/v/Note.md"))
    await waitFor(() => expect(result.current.snapshots).toHaveLength(1))
    storage.listSnapshots.mockResolvedValue([ENTRY, { ...ENTRY, id: "s2", createdAtMs: 2 }])
    await act(async () => {
      await result.current.restore(ENTRY)
    })
    expect(result.current.error).toBe(i18n.t("operationErrors.revision_conflict"))
    expect(result.current.snapshots).toHaveLength(2)
    expect(result.current.notice).toBe("")
  })
})

describe("a vault that has to finish an operation first", () => {
  it("says so for a version on this device", async () => {
    storage.restoreSnapshot.mockRejectedValue(
      new StorageOperationError("recoveryRequired", "recoveryRequired"),
    )
    const { result } = renderHook(() => useHistory("/v/Note.md"))
    await waitFor(() => expect(result.current.snapshots).toHaveLength(1))
    await act(async () => {
      await result.current.restore(ENTRY)
    })
    expect(result.current.error).toBe(i18n.t("operationErrors.recoveryRequired"))
    expect(result.current.notice).toBe("")
  })

  it("reports the server copy separately from an in-place restore", async () => {
    sync.port = {
      noteVersions: vi.fn(async () => ({
        available: true,
        versions: [],
        currentHash: "h",
        snapshotsOnServer: [],
      })),
      restoreServerVersion: vi.fn(async () => ({ status: "restored", copyPath: "Notes/Copy.md" })),
    }
    const reload = vi.fn()
    const { result } = renderHook(() => useHistory("/v/Note.md", reload))
    await waitFor(() => expect(result.current.server).not.toBeNull())
    await act(async () => {
      await result.current.restoreServer({ itemId: "i", version: 1 } as never)
    })
    expect(result.current.notice).toContain("Copy.md")
    expect(reload).not.toHaveBeenCalled()
    sync.port = null
  })

  it("says so for a version on the server", async () => {
    sync.port = {
      noteVersions: vi.fn(async () => ({
        available: true,
        reason: null,
        versions: [],
        currentHash: "h",
        snapshotsOnServer: [],
        currentOnServer: true,
      })),
      restoreServerVersion: vi.fn(async () => {
        throw new SyncPortError("recovery_required")
      }),
    }
    const { result } = renderHook(() => useHistory("/v/Note.md"))
    await waitFor(() => expect(result.current.server).not.toBeNull())
    await act(async () => {
      await result.current.restoreServer({ itemId: "i", version: 1 } as never)
    })
    expect(result.current.error).toBe(i18n.t("operationErrors.recoveryRequired"))
    sync.port = null
  })
})

describe("history updates", () => {
  it("rereads the list when another operation creates a version", async () => {
    storage.isTauri.mockReturnValue(true)
    const { result } = renderHook(() => useHistory("/v/Note.md"))
    await waitFor(() => expect(result.current.snapshots).toHaveLength(1))
    await waitFor(() => expect(events.has("amby:note-written")).toBe(true))
    storage.listSnapshots.mockResolvedValue([ENTRY, { ...ENTRY, id: "s2", createdAtMs: 2 }])
    act(() => events.get("amby:note-written")!())
    await waitFor(() => expect(result.current.snapshots).toHaveLength(2))
    expect(result.current.snapshots[0].id).toBe("s2")
  })
})
