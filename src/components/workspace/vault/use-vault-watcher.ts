import * as React from "react"
import { listen } from "@tauri-apps/api/event"
import { adoptAsyncDisposer } from "@/lib/async-disposable"
import { errorType, logger, beginOperation } from "@/lib/logger"
import { startVaultWatcher, stopVaultWatcher } from "@/lib/storage"
import { dispatchArchiveChanged } from "../use-archive-tree-refresh"
import { useVaultStore } from "../use-vault-store"
import { useDocStore } from "../use-doc-store"
import { rereadOpenNoteProperties } from "../orchestration/reread-note-properties"
import { emitPluginVaultChanged } from "../plugins/plugin-note-events"
import {
  filterLocalTreeWatcherChanges,
  hasActiveLocalTreeMutation,
  watcherChangeAffectsDocument,
} from "../watcher-tree-reconciliation"
import type { TreeItem } from "../sidebar-tree"
import { markPendingNoteReads } from "../pending-note-reads"
import {
  reconcileOpenDocumentTree,
  reloadChangedOpenDocuments,
  WATCHER_PATH_REFRESH_LIMIT,
} from "./reconcile-open-documents"
import type { VaultSwitchRef } from "./load-vault"
import type { UseVaultDataOptions } from "../use-vault-data"

/** Serializes process-wide watcher stop/start transitions so a vault switch cannot interleave them. */
let watcherLifecycleQueue: Promise<unknown> = Promise.resolve()

function enqueueWatcherLifecycle(step: () => Promise<unknown>): void {
  watcherLifecycleQueue = watcherLifecycleQueue.then(step, step)
}

/** Owns the Rust file watcher and applies what it, and other writers, report. */
export function useVaultWatcher({
  vault,
  desktop,
  windowLabel,
  ownsWatcher,
  switchRef,
  refreshTree,
  refreshTreePaths,
  onExternalChangeRef,
  onPathsMovedRef,
}: {
  vault: string | null
  desktop: boolean
  windowLabel: string
  ownsWatcher: boolean
  switchRef: VaultSwitchRef
  refreshTree: (path: string | null) => Promise<TreeItem[]>
  refreshTreePaths: (paths: string[], path: string | null) => Promise<TreeItem[]>
  onExternalChangeRef: React.RefObject<UseVaultDataOptions["onExternalChange"]>
  onPathsMovedRef: React.RefObject<UseVaultDataOptions["onPathsMoved"]>
}) {
  // The Rust watcher is process-wide. Only the main window owns its lifecycle;
  // detached note windows subscribe to the same emitted events below.
  React.useEffect(() => {
    if (!vault || !ownsWatcher) return
    enqueueWatcherLifecycle(() =>
      startVaultWatcher(vault).catch((error) =>
        logger.warn("watcher.start_failed", { errorType: errorType(error) }),
      ),
    )
    return () => {
      enqueueWatcherLifecycle(() =>
        stopVaultWatcher().catch((error) =>
          logger.warn("watcher.stop_failed", { errorType: errorType(error) }),
        ),
      )
    }
  }, [ownsWatcher, vault])

  // Every window listens for external changes. Open clean buffers are reloaded
  // after the active index refresh; dirty buffers remain untouched until the
  // conflict UI asks the user what to keep.
  React.useEffect(() => {
    if (!vault || !desktop) return
    let refreshTimer: ReturnType<typeof setTimeout> | null = null
    let disposed = false
    let flushInFlight = false
    let flushAgain = false
    const pending = new Map<string, { kind: string; path: string; duringLocalMutation: boolean }>()
    const normalize = (path: string) => path.replace(/\\/g, "/")

    const scheduleFlush = (delayMs = 300) => {
      if (disposed) return
      if (refreshTimer) clearTimeout(refreshTimer)
      refreshTimer = setTimeout(() => void flushPendingChanges(), delayMs)
    }

    const flushPendingChanges = async () => {
      if (disposed) return
      if (flushInFlight) {
        flushAgain = true
        refreshTimer = null
        return
      }
      refreshTimer = null
      if (hasActiveLocalTreeMutation()) {
        scheduleFlush(50)
        return
      }
      flushInFlight = true
      const requestId = switchRef.current.requestId
      const expectedGeneration = useVaultStore.getState().backendGeneration
      const recoveryScope = {
        vault,
        generation: expectedGeneration,
      }
      const isCurrent = () =>
        !disposed &&
        switchRef.current.requestId === requestId &&
        useVaultStore.getState().vault === vault &&
        useVaultStore.getState().backendGeneration === expectedGeneration
      let operation: ReturnType<typeof beginOperation> | undefined
      let failed = false
      try {
        const reported = [...pending.values()]
        // Before any await: a load that finishes later is not in `openDocs` for the reload below.
        markPendingNoteReads((read) =>
          reported.some((change) => watcherChangeAffectsDocument(read.path, change.path)),
        )
        const changes = filterLocalTreeWatcherChanges(reported)
        pending.clear()
        if (!changes.length) return
        operation = beginOperation(
          "watcher.process",
          { count: changes.length },
          { subsystem: "watcher" },
        )
        // The watcher names what changed: update the index and the tree for those paths only.
        // A burst of events (an import, a sync batch) is cheaper to read as a whole.
        const tree =
          changes.length <= WATCHER_PATH_REFRESH_LIMIT
            ? await refreshTreePaths(
                changes.map((change) => change.path),
                vault,
              )
            : await refreshTree(vault)
        if (!isCurrent()) return
        emitPluginVaultChanged(
          changes.map((change) => change.path),
          vault,
        )
        if (
          !(await reconcileOpenDocumentTree({
            vault,
            tree,
            changes,
            recoveryScope,
            isCurrent,
            refreshTree,
          }))
        )
          return

        const noteIdsToReread = await reloadChangedOpenDocuments({
          vault,
          tree,
          changes,
          isCurrent,
        })
        if (!noteIdsToReread) return

        if (noteIdsToReread.size > 0) {
          void rereadOpenNoteProperties(vault, useVaultStore.getState().generation, {
            noteIds: [...noteIdsToReread],
          })
        }

        if (onExternalChangeRef.current) {
          try {
            await onExternalChangeRef.current(changes)
          } catch (err) {
            logger.warn("watcher.external_change_callback_failed", { errorType: errorType(err) })
          }
        }
      } catch (err) {
        failed = true
        operation?.fail(err)
        logger.warn("watcher.refresh_failed", { errorType: errorType(err) })
      } finally {
        if (!failed) operation?.succeed({ outcome: isCurrent() ? "success" : "cancelled" })
        flushInFlight = false
        if (!disposed && (flushAgain || pending.size > 0) && !refreshTimer) {
          flushAgain = false
          scheduleFlush(0)
        }
      }
    }

    // Own property changes can touch only .amby, which the watcher excludes.
    const cleanupProperties = adoptAsyncDisposer(
      listen<number>("amby:properties-written", (event) => {
        if (event.payload !== useVaultStore.getState().backendGeneration) return
        void rereadOpenNoteProperties(vault, useVaultStore.getState().generation)
      }),
      (error) => logger.warn("watcher.properties_listen_failed", { errorType: errorType(error) }),
    )

    // Structural actions may rewrite open notes. Even the initiating window
    // must reconcile their buffers rather than filtering the event as a local echo.
    const cleanupRewritten = adoptAsyncDisposer(
      listen<{ generation: number; paths: string[]; originWindow?: string | null }>(
        "amby:files-changed",
        (event) => {
          if (event.payload.generation !== useVaultStore.getState().backendGeneration) return
          if (event.payload.originWindow === windowLabel) return
          for (const path of event.payload.paths) {
            const change = { kind: "modify", path, duringLocalMutation: false }
            pending.set(`${change.kind}:${normalize(path)}`, change)
          }
          if (refreshTimer) clearTimeout(refreshTimer)
          refreshTimer = setTimeout(() => void flushPendingChanges(), 300)
        },
      ),
      (error) => logger.warn("watcher.rewritten_listen_failed", { errorType: errorType(error) }),
    )

    const cleanupMoved = adoptAsyncDisposer(
      listen<{
        generation: number
        originWindow: string
        pathChanges: Array<{ oldPath: string; newPath: string }>
      }>("amby:paths-moved", (event) => {
        if (event.payload.generation !== useVaultStore.getState().backendGeneration) return
        if (event.payload.originWindow === windowLabel) return
        onPathsMovedRef.current?.(event.payload.pathChanges)
      }),
      (error) => logger.warn("watcher.moved_listen_failed", { errorType: errorType(error) }),
    )

    const cleanupDatabase = adoptAsyncDisposer(
      listen<{ generation: number; paths: string[]; noteIds: string[]; allNotes?: boolean }>(
        "amby:database-written",
        (event) => {
          if (event.payload.generation !== useVaultStore.getState().backendGeneration) return
          const paths = new Set(event.payload.paths)
          const affected = new Set(event.payload.noteIds)
          markPendingNoteReads((read) => event.payload.allNotes || affected.has(read.noteId))
          for (const doc of Object.values(useDocStore.getState().openDocs)) {
            if (event.payload.allNotes || affected.has(doc.noteId ?? doc.id)) paths.add(doc.path)
          }
          for (const path of paths) {
            const change = { kind: "modify", path, duringLocalMutation: false }
            pending.set(`${change.kind}:${normalize(path)}`, change)
          }
          if (paths.size === 0) return
          if (refreshTimer) clearTimeout(refreshTimer)
          refreshTimer = setTimeout(() => void flushPendingChanges(), 300)
        },
      ),
      (error) => logger.warn("watcher.database_listen_failed", { errorType: errorType(error) }),
    )

    const cleanupArchive = adoptAsyncDisposer(
      listen<number>("amby:archive-changed", (event) => {
        if (event.payload === useVaultStore.getState().backendGeneration) {
          dispatchArchiveChanged({ treeUpdated: true })
        }
      }),
      (error) => logger.warn("watcher.listen_failed", { errorType: errorType(error) }),
    )

    const cleanupListener = adoptAsyncDisposer(
      listen<{ kind: string; path: string }>("vault-file-changed", (event) => {
        const change = {
          ...event.payload,
          duringLocalMutation: hasActiveLocalTreeMutation(),
        }
        const key = `${change.kind}:${normalize(change.path)}`
        // Never let a later local watcher echo hide a definite rewritten-note event.
        if (pending.get(key)?.duringLocalMutation === false) change.duringLocalMutation = false
        pending.set(key, change)
        logger.debug("watcher.event_received", { count: pending.size })
        if (refreshTimer) clearTimeout(refreshTimer)
        refreshTimer = setTimeout(() => void flushPendingChanges(), 300)
      }),
      (error) => logger.warn("watcher.listen_failed", { errorType: errorType(error) }),
    )

    // Sync knows these files were removed even when notify misses a directory move to the
    // system trash. Reconcile through the same tree/ID checks, rather than depending on a
    // second OS event to pause autosave and show the deletion card for an open document.
    const cleanupRemoteDeleted = adoptAsyncDisposer(
      listen<{ vault: string; paths: string[] }>("sync-remote-deleted", (event) => {
        if (event.payload.vault !== vault || useVaultStore.getState().vault !== vault) return
        for (const relative of event.payload.paths) {
          const path = `${normalize(vault).replace(/\/+$/, "")}/${normalize(relative)}`
          const change = { kind: "remove", path, duringLocalMutation: false }
          pending.set(`${change.kind}:${normalize(path)}`, change)
        }
        if (!event.payload.paths.length) return
        if (refreshTimer) clearTimeout(refreshTimer)
        refreshTimer = setTimeout(() => void flushPendingChanges(), 300)
      }),
      (error) => logger.warn("watcher.listen_failed", { errorType: errorType(error) }),
    )

    return () => {
      disposed = true
      if (refreshTimer) clearTimeout(refreshTimer)
      refreshTimer = null
      pending.clear()
      cleanupListener()
      cleanupArchive()
      cleanupRewritten()
      cleanupMoved()
      cleanupProperties()
      cleanupDatabase()
      cleanupRemoteDeleted()
    }
  }, [
    desktop,
    vault,
    windowLabel,
    refreshTree,
    refreshTreePaths,
    switchRef,
    onExternalChangeRef,
    onPathsMovedRef,
  ])
}
