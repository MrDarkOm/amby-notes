// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Listener = (event: { payload: unknown }) => void
const listeners = new Map<string, Listener>()

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (eventName: string, cb: Listener) => {
    listeners.set(eventName, cb)
    return () => {
      if (listeners.get(eventName) === cb) listeners.delete(eventName)
    }
  }),
}))

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  startVaultWatcher: vi.fn(async () => undefined),
  stopVaultWatcher: vi.fn(async () => undefined),
}))

vi.mock("./reconcile-open-documents", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./reconcile-open-documents")>()
  return {
    ...actual,
    reconcileOpenDocumentTree: vi.fn(async () => true),
    reloadChangedOpenDocuments: vi.fn(async () => new Set<string>()),
  }
})

import { useVaultStore } from "../use-vault-store"
import { useVaultWatcher } from "./use-vault-watcher"

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe("useVaultWatcher batch serialization", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    listeners.clear()
    useVaultStore.setState({ vault: "/v", generation: 1, backendGeneration: 1 } as never)
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it("serializes overlapping batches so a slow first batch cannot run after or overwrite a newer batch", async () => {
    const order: string[] = []
    const batch1 = deferred<[]>()
    const batch2 = deferred<[]>()

    const refreshTreePaths = vi.fn(async (paths: string[]) => {
      order.push(`start:${paths.join(",")}`)
      if (paths.includes("/v/a.md")) {
        await batch1.promise
      } else {
        await batch2.promise
      }
      order.push(`end:${paths.join(",")}`)
      return []
    })

    const onExternalChange = vi.fn(async (changes: Array<{ path: string }>) => {
      order.push(`callback:${changes.map((c) => c.path).join(",")}`)
    })

    renderHook(() =>
      useVaultWatcher({
        vault: "/v",
        desktop: true,
        windowLabel: "main",
        ownsWatcher: false,
        switchRef: { current: { requestId: 1 } } as never,
        refreshTree: vi.fn(async () => []),
        refreshTreePaths,
        onExternalChangeRef: { current: onExternalChange },
        onPathsMovedRef: { current: undefined },
      }),
    )

    // Let async listen() resolve and register listeners.
    await act(async () => {
      await Promise.resolve()
    })

    const listener = listeners.get("vault-file-changed")
    expect(listener).toBeDefined()

    // Trigger batch 1 for a.md
    act(() => {
      listener!({ payload: { kind: "modify", path: "/v/a.md" } })
      vi.advanceTimersByTime(300)
    })

    expect(order).toEqual(["start:/v/a.md"])

    // While batch 1 is still in flight, trigger batch 2 for b.md
    act(() => {
      listener!({ payload: { kind: "modify", path: "/v/b.md" } })
      vi.advanceTimersByTime(300)
    })

    // Batch 2 must NOT start while batch 1 is still in flight.
    expect(order).toEqual(["start:/v/a.md"])

    // Finish batch 1; batch 2 must then run (not be lost) and finish after batch 1.
    await act(async () => {
      batch1.resolve([])
      await vi.runAllTimersAsync()
    })

    expect(order).toEqual(["start:/v/a.md", "end:/v/a.md", "callback:/v/a.md", "start:/v/b.md"])

    await act(async () => {
      batch2.resolve([])
      await vi.runAllTimersAsync()
    })

    expect(order).toEqual([
      "start:/v/a.md",
      "end:/v/a.md",
      "callback:/v/a.md",
      "start:/v/b.md",
      "end:/v/b.md",
      "callback:/v/b.md",
    ])
  })
})
