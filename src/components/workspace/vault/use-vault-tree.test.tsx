// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { LoadVaultResult, PathsRefresh, TreeItem } from "@/lib/storage"
import { useVaultStore } from "../use-vault-store"
import { useTabsStore } from "../use-tabs-store"
import { useVaultTree } from "./use-vault-tree"

const storage = vi.hoisted(() => ({
  loadActiveVaultData: vi.fn<() => Promise<LoadVaultResult>>(),
  refreshVaultPaths: vi.fn<(paths: string[]) => Promise<PathsRefresh | null>>(),
  reindexActiveVaultData: vi.fn<() => Promise<LoadVaultResult>>(),
}))

vi.mock("@/lib/storage", () => ({
  loadActiveVaultData: storage.loadActiveVaultData,
  refreshVaultPaths: storage.refreshVaultPaths,
  reindexActiveVaultData: storage.reindexActiveVaultData,
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const VAULT = "/vault"

function makeLoad(names: string[], generation = 1): LoadVaultResult {
  const tree: TreeItem[] = names.map((name) => ({
    id: name,
    name: `${name}.md`,
    path: `${VAULT}/${name}.md`,
    type: "file",
  }))
  return {
    vaultPath: VAULT,
    generation,
    tree,
    sync: { synced: names.length, removed: 0, warnings: [] },
  } as unknown as LoadVaultResult
}

function makePathPatch(name: string, generation = 1): PathsRefresh {
  return {
    generation,
    patch: {
      ops: [
        {
          kind: "upsert",
          parentPath: null,
          item: { id: name, name: `${name}.md`, path: `${VAULT}/${name}.md`, type: "file" },
          replaceChildren: true,
        },
      ],
    },
    sync: { pathToId: {}, warnings: [] },
  } as unknown as PathsRefresh
}

describe("useVaultTree serialized queue ordering", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useVaultStore.setState({ vault: VAULT, backendGeneration: 1 })
    useTabsStore.setState({ tabs: [] })
  })

  it("keeps both overlapping refreshTreePaths updates for different files", async () => {
    const patchA = deferred<PathsRefresh | null>()
    const patchB = deferred<PathsRefresh | null>()
    storage.refreshVaultPaths
      .mockReturnValueOnce(patchA.promise)
      .mockReturnValueOnce(patchB.promise)

    const switchRef = { current: { requestId: 1 } }
    const { result } = renderHook(() => useVaultTree(VAULT, switchRef as never))

    let pA!: Promise<TreeItem[]>
    let pB!: Promise<TreeItem[]>
    act(() => {
      pA = result.current.refreshTreePaths(["a.md"], VAULT)
      pB = result.current.refreshTreePaths(["b.md"], VAULT)
    })
    await Promise.resolve()

    // B must not be dispatched until A finishes and is applied.
    expect(storage.refreshVaultPaths).toHaveBeenCalledTimes(1)
    expect(storage.refreshVaultPaths).toHaveBeenNthCalledWith(1, ["a.md"])

    await act(async () => {
      patchA.resolve(makePathPatch("a"))
      await pA
    })
    expect(result.current.treeItems.map((i) => i.id)).toEqual(["a"])
    expect(storage.refreshVaultPaths).toHaveBeenCalledTimes(2)
    expect(storage.refreshVaultPaths).toHaveBeenNthCalledWith(2, ["b.md"])

    await act(async () => {
      patchB.resolve(makePathPatch("b"))
      await pB
    })
    expect(result.current.treeItems.map((i) => i.id)).toEqual(["a", "b"])
  })

  it("runs refreshTree strictly before a following reindexTree without losing order", async () => {
    const refresh = deferred<LoadVaultResult>()
    const reindex = deferred<LoadVaultResult>()
    storage.loadActiveVaultData.mockReturnValueOnce(refresh.promise)
    storage.reindexActiveVaultData.mockReturnValueOnce(reindex.promise)

    const switchRef = { current: { requestId: 1 } }
    const { result } = renderHook(() => useVaultTree(VAULT, switchRef as never))

    let pRefresh!: Promise<TreeItem[]>
    let pReindex!: Promise<void>
    act(() => {
      pRefresh = result.current.refreshTree(VAULT)
      pReindex = result.current.reloadVaultData()
    })
    await Promise.resolve()

    expect(storage.loadActiveVaultData).toHaveBeenCalledTimes(1)
    expect(storage.reindexActiveVaultData).toHaveBeenCalledTimes(0)

    await act(async () => {
      refresh.resolve(makeLoad(["first"]))
      await pRefresh
    })
    expect(result.current.treeItems.map((i) => i.id)).toEqual(["first"])
    expect(storage.reindexActiveVaultData).toHaveBeenCalledTimes(1)

    await act(async () => {
      reindex.resolve(makeLoad(["reindexed"]))
      await pReindex
    })
    expect(result.current.treeItems.map((i) => i.id)).toEqual(["reindexed"])
  })

  it("applies a point patch after a full refresh started before it", async () => {
    const full = deferred<LoadVaultResult>()
    const patch = deferred<PathsRefresh | null>()
    storage.loadActiveVaultData.mockReturnValueOnce(full.promise)
    storage.refreshVaultPaths.mockReturnValueOnce(patch.promise)

    const switchRef = { current: { requestId: 1 } }
    const { result } = renderHook(() => useVaultTree(VAULT, switchRef as never))

    let pFull!: Promise<TreeItem[]>
    let pPatch!: Promise<TreeItem[]>
    act(() => {
      pFull = result.current.refreshTree(VAULT)
      pPatch = result.current.refreshTreePaths(["added.md"], VAULT)
    })
    await Promise.resolve()

    await act(async () => {
      full.resolve(makeLoad(["existing"]))
      await pFull
    })
    expect(result.current.treeItems.map((i) => i.id)).toEqual(["existing"])
    expect(storage.refreshVaultPaths).toHaveBeenCalledTimes(1)

    await act(async () => {
      patch.resolve(makePathPatch("added"))
      await pPatch
    })
    expect(result.current.treeItems.map((i) => i.id)).toEqual(["added", "existing"])
  })
})
