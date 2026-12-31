import * as React from "react"
import {
  loadActiveVaultData,
  refreshVaultPaths,
  reindexActiveVaultData,
  type TreePatch,
} from "@/lib/storage"
import { useVaultStore } from "../use-vault-store"
import { useTabsStore } from "../use-tabs-store"
import { useLinkGraphStore } from "../use-link-graph-store"
import { reconcileTreeBackedTabTitles } from "../workspace-mutations"
import { applyTreePatchOps, patchedItems, removePaths } from "../tree-patch"
import type { TreeItem } from "../sidebar-tree"
import type { VaultSwitchRef } from "./load-vault"
import { reportUnreadableFolders, touchesUnreadableFolder } from "./unreadable-folders"

/** The vault tree of this window and the ways to bring it up to date. */
export function useVaultTree(vault: string | null, switchRef: VaultSwitchRef) {
  const { setBackendGeneration } = useVaultStore.getState()
  const { setTabs } = useTabsStore.getState()

  const [treeItems, setTreeItemsState] = React.useState<TreeItem[]>([])
  // The tree as the last update left it: patches are applied to this, not to a render's snapshot,
  // so two results arriving before a render do not undo each other.
  const treeRef = React.useRef<TreeItem[]>([])
  // Serializes async tree updates (`refreshTree`, `refreshTreePaths`, `reindexTree`) in call
  // order so each IPC runs only after the previous one is applied. This prevents both
  // out-of-order overwrites and dropped point patches for different files.
  const treeQueueRef = React.useRef<Promise<unknown>>(Promise.resolve())
  const enqueueTreeOp = React.useCallback(<T>(task: () => Promise<T>): Promise<T> => {
    const run = treeQueueRef.current.then(task, task)
    // The caller gets `run` and its failure; the queue only must not stop at it.
    treeQueueRef.current = run.catch(() => undefined)
    return run
  }, [])
  // Changes made here while the backend is answering (a mutation result, an optimistic entry) do
  // not go through the queue. An answer they overtook may predate them, so it is asked again.
  const localRevisionRef = React.useRef(0)
  const applyTree = React.useCallback<React.Dispatch<React.SetStateAction<TreeItem[]>>>(
    (action) => {
      const next = typeof action === "function" ? action(treeRef.current) : action
      treeRef.current = next
      setTreeItemsState(next)
    },
    [],
  )
  const setTreeItems = React.useCallback<React.Dispatch<React.SetStateAction<TreeItem[]>>>(
    (action) => {
      localRevisionRef.current += 1
      applyTree(action)
    },
    [applyTree],
  )
  // The graph itself lives in `useLinkGraphStore`: the root never holds it, so a new graph does not

  const runFullRefresh = React.useCallback(
    async (path: string, requestId: number): Promise<TreeItem[]> => {
      if (requestId !== switchRef.current.requestId || useVaultStore.getState().vault !== path) {
        return []
      }
      let loaded: Awaited<ReturnType<typeof loadActiveVaultData>>
      let revision: number
      do {
        revision = localRevisionRef.current
        loaded = await loadActiveVaultData()
      } while (
        revision !== localRevisionRef.current &&
        requestId === switchRef.current.requestId &&
        useVaultStore.getState().vault === path
      )
      if (
        requestId !== switchRef.current.requestId ||
        useVaultStore.getState().vault !== path ||
        loaded.vaultPath !== path
      ) {
        return []
      }
      setBackendGeneration(loaded.generation)
      reportUnreadableFolders(loaded.sync?.warnings)
      applyTree(loaded.tree)
      setTabs((previous) => reconcileTreeBackedTabTitles(previous, loaded.tree))
      return loaded.tree
    },
    [switchRef, setBackendGeneration, applyTree, setTabs],
  )

  const refreshTree = React.useCallback(
    (path: string | null = vault): Promise<TreeItem[]> => {
      if (!path) return Promise.resolve([])
      const requestId = switchRef.current.requestId
      return enqueueTreeOp(() => runFullRefresh(path, requestId))
    },
    [vault, switchRef, enqueueTreeOp, runFullRefresh],
  )

  /**
   * Apply a tree patch the backend built (from a mutation result or a refresh by path), after
   * dropping `vanishedPaths` (entries the mutation moved away or deleted). `false` when it does
   * not fit the tree, which is then left as it was: the caller reloads it.
   */
  const applyPatch = React.useCallback(
    (patch: TreePatch, vanishedPaths: string[] = []): boolean => {
      const root = useVaultStore.getState().vault
      if (!root) return false
      // Paths that are gone from the disk may still stand where an optimistic move left them.
      const base = removePaths(treeRef.current, new Set(vanishedPaths))
      const next = applyTreePatchOps(base, patch, root)
      if (next === null) return false
      if (next !== treeRef.current) {
        applyTree(next)
        const touched = patchedItems(patch)
        if (touched.length) setTabs((previous) => reconcileTreeBackedTabTitles(previous, touched))
      }
      return true
    },
    [applyTree, setTabs],
  )
  const patchTree = React.useCallback(
    (patch: TreePatch, vanishedPaths: string[] = []): boolean => {
      localRevisionRef.current += 1
      return applyPatch(patch, vanishedPaths)
    },
    [applyPatch],
  )

  /**
   * Bring the tree up to date for the given paths (the files a mutation changed or the watcher
   * reported) without reading the rest of the vault. Falls back to the full refresh when the
   * backend cannot cover the paths or its patch does not fit.
   */
  const refreshTreePaths = React.useCallback(
    (paths: string[], path: string | null = vault): Promise<TreeItem[]> => {
      if (!path) return Promise.resolve([])
      if (!paths.length) return Promise.resolve(treeRef.current)
      const requestId = switchRef.current.requestId
      return enqueueTreeOp(async () => {
        if (requestId !== switchRef.current.requestId || useVaultStore.getState().vault !== path) {
          return []
        }
        if (touchesUnreadableFolder(path, paths)) {
          return runFullRefresh(path, requestId)
        }
        let refreshed: Awaited<ReturnType<typeof refreshVaultPaths>>
        let revision: number
        do {
          revision = localRevisionRef.current
          refreshed = await refreshVaultPaths(paths)
        } while (
          revision !== localRevisionRef.current &&
          requestId === switchRef.current.requestId &&
          useVaultStore.getState().vault === path
        )
        if (requestId !== switchRef.current.requestId || useVaultStore.getState().vault !== path) {
          return []
        }
        if (
          refreshed &&
          refreshed.generation === useVaultStore.getState().backendGeneration &&
          applyPatch(refreshed.patch)
        ) {
          return treeRef.current
        }
        return runFullRefresh(path, requestId)
      })
    },
    [vault, switchRef, enqueueTreeOp, applyPatch, runFullRefresh],
  )

  function reindexTree(path: string | null = vault): Promise<TreeItem[]> {
    if (!path) return Promise.resolve([])
    const requestId = switchRef.current.requestId
    return enqueueTreeOp(async () => {
      if (requestId !== switchRef.current.requestId || useVaultStore.getState().vault !== path) {
        return []
      }
      const revision = localRevisionRef.current
      const loaded = await reindexActiveVaultData()
      if (
        requestId !== switchRef.current.requestId ||
        useVaultStore.getState().vault !== path ||
        loaded.vaultPath !== path
      ) {
        return []
      }
      setBackendGeneration(loaded.generation)
      reportUnreadableFolders(loaded.sync?.warnings)
      // The index is rebuilt either way; only an overtaken tree has to be read again.
      if (revision !== localRevisionRef.current) return runFullRefresh(path, requestId)
      applyTree(loaded.tree)
      setTabs((previous) => reconcileTreeBackedTabTitles(previous, loaded.tree))
      return loaded.tree
    })
  }

  /** Re-scan the vault and clear the rendered link graph while its index rebuilds. */
  async function reloadVaultData(): Promise<void> {
    if (!vault) return
    useLinkGraphStore.getState().reset()
    await reindexTree(vault)
  }

  // ── loadVault ───────────────────────────────────────────────────────────────

  return { treeItems, setTreeItems, refreshTree, patchTree, refreshTreePaths, reloadVaultData }
}
