// The Android flow of an update: what is downloaded, when the text is saved and what stops it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AndroidUpdateError, checkAndroidUpdate } from "./android-updater"
import { UpdateFlushError, type UpdateInstallProgress } from "./app-updater"

const native = vi.hoisted(() => ({
  checkAndroidUpdate: vi.fn(),
  downloadAndroidUpdate: vi.fn(),
  cancelAndroidUpdate: vi.fn(),
  installAndroidUpdate: vi.fn(),
  androidUpdateInstallStatus: vi.fn(),
  abandonAndroidUpdateInstall: vi.fn(),
  flush: vi.fn(),
}))
vi.mock("@/lib/storage/updater-port", () => native)
vi.mock("@/lib/flush-all-windows", () => ({ flushEditingWindows: native.flush }))
vi.mock("@/lib/storage", () => ({ isTauri: () => true }))

const ok = <T>(data: T) => ({ status: "ok" as const, data })
const failed = (error: string) => ({ status: "error" as const, error })

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  native.checkAndroidUpdate.mockResolvedValue(
    ok({ currentVersion: "0.1.11", version: "0.1.12", notes: "Notes" }),
  )
  native.downloadAndroidUpdate.mockResolvedValue(ok(null))
  native.cancelAndroidUpdate.mockResolvedValue(ok(null))
  native.abandonAndroidUpdateInstall.mockResolvedValue(ok(null))
  native.installAndroidUpdate.mockResolvedValue(ok("installing"))
  native.androidUpdateInstallStatus.mockResolvedValue(ok("success"))
  native.flush.mockResolvedValue(true)
})
afterEach(() => vi.useRealTimers())

async function found() {
  const update = await checkAndroidUpdate("beta", 5000)
  if (!update) throw new Error("expected an update")
  return update
}

async function settle(promise: Promise<unknown>) {
  const outcome = promise.then(
    () => null,
    (error: unknown) => error,
  )
  await vi.advanceTimersByTimeAsync(60_000)
  return outcome
}

const order = (mock: ReturnType<typeof vi.fn>) => mock.mock.invocationCallOrder[0]!

describe("Android updates", () => {
  it("checks the chosen channel and downloads nothing by itself", async () => {
    const update = await found()
    expect(native.checkAndroidUpdate).toHaveBeenCalledWith("beta", 5000)
    expect(update.version).toBe("0.1.12")
    expect(native.downloadAndroidUpdate).not.toHaveBeenCalled()
  })

  it("answers null when there is nothing newer and throws when the check fails", async () => {
    native.checkAndroidUpdate.mockResolvedValue(ok(null))
    expect(await checkAndroidUpdate("stable", 5000)).toBeNull()
    native.checkAndroidUpdate.mockResolvedValue(failed("update_check_failed"))
    await expect(checkAndroidUpdate("stable", 5000)).rejects.toThrow("update_check_failed")
  })

  it.each([false, true])("passes the mobile data switch (%s) to the download", async (allow) => {
    const update = await found()
    await settle(update.install(undefined, { allowMobileData: allow }))
    expect(native.downloadAndroidUpdate).toHaveBeenCalledWith(allow, expect.any(Function))
  })

  it("refuses mobile data unless the caller allows it", async () => {
    const update = await found()
    await settle(update.install())
    expect(native.downloadAndroidUpdate).toHaveBeenCalledWith(false, expect.any(Function))
  })

  it("downloads, saves the text, then asks Android to install", async () => {
    native.downloadAndroidUpdate.mockImplementation(
      async (_: boolean, report: (p: object) => void) => {
        report({ received: 5, total: 10 })
        return ok(null)
      },
    )
    native.androidUpdateInstallStatus
      .mockResolvedValueOnce(ok("confirm"))
      .mockResolvedValueOnce(ok("success"))
    const seen: UpdateInstallProgress[] = []
    const update = await found()
    expect(await settle(update.install((progress) => seen.push(progress)))).toBeNull()
    expect(order(native.downloadAndroidUpdate)).toBeLessThan(order(native.flush))
    expect(order(native.flush)).toBeLessThan(order(native.installAndroidUpdate))
    expect(seen).toContainEqual({ phase: "downloading", percent: 50 })
    expect(seen.map((progress) => progress.phase)).toEqual(
      expect.arrayContaining(["installing", "confirming", "restarting"]),
    )
  })

  it("installs nothing when the text cannot be saved", async () => {
    native.flush.mockResolvedValue(false)
    const update = await found()
    expect(await settle(update.install())).toBeInstanceOf(UpdateFlushError)
    expect(native.installAndroidUpdate).not.toHaveBeenCalled()
  })

  it("saves again before the confirmation window can open, and abandons if it cannot", async () => {
    native.flush.mockResolvedValueOnce(true).mockResolvedValue(false)
    const update = await found()
    expect(await settle(update.install())).toBeInstanceOf(UpdateFlushError)
    expect(native.abandonAndroidUpdateInstall).toHaveBeenCalled()
    expect(native.androidUpdateInstallStatus).not.toHaveBeenCalled()
  })

  it.each([
    ["download", "metered_network"],
    ["download", "download_mismatch"],
  ])("reports a failed %s by its code (%s) and goes no further", async (_, code) => {
    native.downloadAndroidUpdate.mockResolvedValue(failed(code))
    const update = await found()
    const error = await settle(update.install())
    expect(error).toBeInstanceOf(AndroidUpdateError)
    expect((error as AndroidUpdateError).code).toBe(code)
    expect(native.installAndroidUpdate).not.toHaveBeenCalled()
  })

  it.each(["permission_needed", "conflict", "invalid"])(
    "reports %s from the installer",
    async (status) => {
      native.installAndroidUpdate.mockResolvedValue(ok(status))
      const update = await found()
      expect(((await settle(update.install())) as AndroidUpdateError).code).toBe(status)
    },
  )

  it.each(["cancelled", "blocked", "storage"])("reports %s from Android", async (status) => {
    native.androidUpdateInstallStatus.mockResolvedValue(ok(status))
    const update = await found()
    expect(((await settle(update.install())) as AndroidUpdateError).code).toBe(status)
  })

  it("can be cancelled while Android waits for the confirmation", async () => {
    native.androidUpdateInstallStatus.mockResolvedValue(ok("confirm"))
    const update = await found()
    const running = settle(update.install())
    await vi.advanceTimersByTimeAsync(2000)
    await update.cancel?.()
    expect(((await running) as AndroidUpdateError).code).toBe("cancelled")
    expect(native.abandonAndroidUpdateInstall).toHaveBeenCalled()
    expect(native.cancelAndroidUpdate).toHaveBeenCalled()
  })
})
