// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest"
import { applyIdMigration, loadVaultData } from "@/lib/storage"
import { StorageOperationError } from "@/lib/storage/operation-error"
import { useBackgroundLoadsStore } from "@/lib/notices/use-background-loads-store"
import { openVault } from "./open-vault"
import { useVaultStore } from "./use-vault-store"

vi.mock("@/lib/storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage")>()),
  loadVaultData: vi.fn(),
  applyIdMigration: vi.fn(),
}))

const opened = { vaultPath: "/v" } as never
const needsIds = new StorageOperationError("vaultNeedsIds", "vaultNeedsIds")
const opening = () => useBackgroundLoadsStore.getState().opening

beforeEach(() => {
  vi.mocked(loadVaultData).mockReset().mockResolvedValue(opened)
  vi.mocked(applyIdMigration).mockReset().mockResolvedValue()
  useBackgroundLoadsStore.setState(useBackgroundLoadsStore.getInitialState())
  useVaultStore.setState({ preparing: null })
})

describe("opening a vault", () => {
  it("takes one pass that may not give IDs when every note has one", async () => {
    expect(await openVault("/v")).toBe(opened)
    expect(loadVaultData).toHaveBeenCalledTimes(1)
    expect(vi.mocked(loadVaultData).mock.calls[0][1]?.assignIds).toBe(false)
    expect(applyIdMigration).not.toHaveBeenCalled()
  })

  it("runs the migration with its backup before a vault with a note without an ID is opened", async () => {
    vi.mocked(loadVaultData).mockRejectedValueOnce(needsIds)
    vi.mocked(applyIdMigration).mockImplementation(async (_path, onProgress) => {
      expect(loadVaultData).toHaveBeenCalledTimes(1)
      onProgress?.(64, 3000)
      expect(useVaultStore.getState().preparing).toEqual({ done: 64, total: 3000 })
    })
    expect(await openVault("/v")).toBe(opened)
    expect(applyIdMigration).toHaveBeenCalledTimes(1)
    expect(loadVaultData).toHaveBeenCalledTimes(2)
    expect(vi.mocked(loadVaultData).mock.calls[1][1]?.assignIds).toBe(true)
    expect(useVaultStore.getState().preparing).toBeNull()
  })

  it("does not open the vault when the migration failed", async () => {
    vi.mocked(loadVaultData).mockRejectedValueOnce(needsIds)
    vi.mocked(applyIdMigration).mockRejectedValue(new Error("disk full"))
    await expect(openVault("/v")).rejects.toThrow("disk full")
    expect(loadVaultData).toHaveBeenCalledTimes(1)
  })

  it("does not migrate after any other failure", async () => {
    vi.mocked(loadVaultData).mockRejectedValue(new StorageOperationError("vaultBusy", "vaultBusy"))
    await expect(openVault("/v")).rejects.toThrow("vaultBusy")
    expect(applyIdMigration).not.toHaveBeenCalled()
  })

  it("tells what the opening is busy with and stops when it ends, also with a failure", async () => {
    vi.mocked(loadVaultData).mockImplementation(async (_path, options) => {
      options?.onProgress?.({ stage: "notes", done: 5, total: 10 })
      expect(opening()).toEqual({ stage: "notes", done: 5, total: 10 })
      options?.onProgress?.({ stage: "databases" })
      expect(opening()).toEqual({ stage: "databases" })
      throw new Error("no")
    })
    await expect(openVault("/v")).rejects.toThrow("no")
    expect(opening()).toBeNull()
  })
})
