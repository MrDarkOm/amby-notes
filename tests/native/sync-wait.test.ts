import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { waitForUpload, waitUntil } from "./sync-wait"

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "performance"] })
})
afterEach(() => {
  vi.useRealTimers()
})

it("survives a wall clock jump without skipping the next active poll", async () => {
  const started = performance.now()
  const ready = waitUntil("peer", () => performance.now() - started >= 300, { ms: 500 })
  vi.setSystemTime(Date.now() + 600_000)
  await vi.advanceTimersByTimeAsync(300)
  await expect(ready).resolves.toBe(true)
})

it("still fails when active time expires and reports both clocks", async () => {
  const pending = expect(waitUntil("peer", () => false, { ms: 300 })).rejects.toThrow(
    /polls=4 errors=0 elapsed=300ms wall=600300ms/,
  )
  vi.setSystemTime(Date.now() + 600_000)
  await vi.advanceTimersByTimeAsync(300)
  await pending
})

const pass = (lastSyncMs: number, uploaded: number) => ({
  enabled: true,
  phase: "idle" as const,
  lastSyncMs,
  last: { uploaded, downloaded: 0, renamed: 0, trashed: 0 },
})

function fixture() {
  let emit: (status: ReturnType<typeof pass>) => void = () => {
    throw new Error("not subscribed")
  }
  const stop = vi.fn()
  const source = {
    vaultStatus: vi.fn(async () => pass(100, 1)),
    onVaultStatus: async (listener: typeof emit) => {
      emit = listener
      return stop
    },
  }
  return { source, stop, send: (stamp: number, uploaded: number) => emit(pass(stamp, uploaded)) }
}

it("retains an upload event overwritten by an empty pass between polls", async () => {
  const { source, stop, send } = fixture()
  await waitForUpload(source, "edit", async () => {
    send(101, 1)
    send(102, 0)
  })
  expect(stop).toHaveBeenCalledOnce()
})

it("can use a fresh polled upload when the event is missed", async () => {
  const { source, stop } = fixture()
  await waitForUpload(source, "edit", async () => {
    source.vaultStatus.mockResolvedValue(pass(101, 1))
  })
  expect(stop).toHaveBeenCalledOnce()
})

it("rejects stale uploads and fresh empty passes and unsubscribes", async () => {
  const { source, stop, send } = fixture()
  const pending = expect(
    waitForUpload(source, "edit", async () => {
      send(100, 1)
      send(101, 0)
      source.vaultStatus.mockResolvedValue(pass(101, 0))
    }),
  ).rejects.toThrow(/Timed out waiting for edit.*statusEvents=2/)
  await vi.advanceTimersByTimeAsync(90_000)
  await pending
  expect(stop).toHaveBeenCalledOnce()
})

it.each(["baseline", "write"])("removes the listener on a %s failure", async (stage) => {
  const { source, stop } = fixture()
  if (stage === "baseline") source.vaultStatus.mockRejectedValueOnce(new Error(stage))
  await expect(
    waitForUpload(source, "edit", async () => {
      throw new Error("write")
    }),
  ).rejects.toThrow(stage)
  expect(stop).toHaveBeenCalledOnce()
})
