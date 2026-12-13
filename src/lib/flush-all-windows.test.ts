import { beforeEach, describe, expect, it, vi } from "vitest"

type Handler = (event: { payload: unknown }) => void

const bus = vi.hoisted(() => ({
  handlers: new Map<string, Set<(event: { payload: unknown }) => void>>(),
  labels: ["main", "note-a"] as string[],
  own: "main",
}))

vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: Handler) => {
    const set = bus.handlers.get(name) ?? new Set()
    set.add(handler)
    bus.handlers.set(name, set)
    return () => set.delete(handler)
  },
  emit: async (name: string, payload: unknown) => {
    for (const handler of [...(bus.handlers.get(name) ?? [])]) handler({ payload })
  },
}))
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ label: bus.own }),
  getAllWindows: async () => bus.labels.map((label) => ({ label })),
}))
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn() }, errorType: () => "Error" }))

beforeEach(() => {
  vi.resetModules()
  bus.handlers.clear()
  bus.labels = ["main", "note-a"]
  bus.own = "main"
})

describe("flushing the edits of every window", () => {
  it("is done when every editing window answered that its edits are safe", async () => {
    const { answerFlushRequests, flushEditingWindows } = await import("./flush-all-windows")
    const asked: string[] = []
    // Two editing windows (main, note-a) answer through the same bus.
    for (const label of ["main", "note-a"]) {
      await answerFlushRequests(label, async () => (asked.push(label), true))
    }
    expect(await flushEditingWindows()).toBe(true)
    expect([...new Set(asked)].sort()).toEqual(["main", "note-a"])
  })

  it("is not done when a window could not keep its edits", async () => {
    const { answerFlushRequests, flushEditingWindows } = await import("./flush-all-windows")
    await answerFlushRequests("main", async () => false)
    await answerFlushRequests("note-a", async () => true)
    expect(await flushEditingWindows()).toBe(false)
  })

  it("is not done when a window never answers", async () => {
    vi.useFakeTimers()
    try {
      const { answerFlushRequests, flushEditingWindows } = await import("./flush-all-windows")
      await answerFlushRequests("main", async () => true)
      const result = flushEditingWindows()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(await result).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it("runs the local flush when in-app Settings asks and there are no other windows", async () => {
    bus.labels = ["main"]
    const { answerFlushRequests, flushEditingWindows } = await import("./flush-all-windows")
    const flush = vi.fn(async () => true)
    await answerFlushRequests("main", flush)
    expect(await flushEditingWindows()).toBe(true)
    expect(flush).toHaveBeenCalledOnce()
  })

  it("disk flush refuses when a window only saved to recovery and not to disk", async () => {
    const mod = await import("./flush-all-windows")
    await mod.answerFlushRequests("main", async () => true, {
      flushToDisk: async () => false,
    })
    await mod.answerFlushRequests("note-a", async () => true, {
      flushToDisk: async () => true,
    })
    expect(await mod.flushEditingWindowsToDisk()).toBe(false)
  })

  it("disk flush succeeds only when every editing window saves to disk", async () => {
    const mod = await import("./flush-all-windows")
    await mod.answerFlushRequests("main", async () => true, {
      flushToDisk: async () => true,
    })
    await mod.answerFlushRequests("note-a", async () => true, {
      flushToDisk: async () => true,
    })
    expect(await mod.flushEditingWindowsToDisk()).toBe(true)
  })

  it("answers start-over clean verification requests from in-memory state", async () => {
    const mod = await import("./flush-all-windows")
    const replies: unknown[] = []
    bus.handlers.set(
      "amby:start-over-verify-reply",
      new Set([(event) => replies.push(event.payload)]),
    )
    await mod.answerFlushRequests("main", async () => true, {
      flushToDisk: async () => true,
      isClean: () => true,
    })
    await mod.answerFlushRequests("note-a", async () => true, {
      flushToDisk: async () => true,
      isClean: () => false,
    })
    for (const handler of [...(bus.handlers.get("amby:start-over-verify-clean") ?? [])]) {
      handler({ payload: { id: "req-1" } })
    }
    expect(replies).toEqual([
      { id: "req-1", label: "main", clean: true },
      { id: "req-1", label: "note-a", clean: false },
    ])
  })
})
