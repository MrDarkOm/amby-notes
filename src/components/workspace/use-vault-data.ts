import * as React from "react"
import { useVaultStore } from "./use-vault-store"
import { useViewStateStore } from "./use-view-state-store"
import { useIconsFavorites } from "./use-icons-favorites"
import { applyIconOverrides } from "./workspace-tree-utils"
import { isTauri } from "@/lib/storage"
import { getCurrentWindow } from "@tauri-apps/api/window"
import {
  MAIN_WINDOW_LABEL,
  ownsWorkspacePersistence,
  ownsVaultWatcher,
} from "./windows/vault-window-lifecycle"
import { loadVaultInto, type LoadVault } from "./vault/load-vault"
import { useVaultTree } from "./vault/use-vault-tree"
import { useWindowVaultEvents } from "./vault/use-window-vault-events"
import { useLeaveFlush } from "./vault/use-leave-flush"
import { useVaultLinkGraph } from "./vault/use-vault-link-graph"
import { useEmptyRestoreGuard, useSessionPersistence } from "./vault/use-session-persistence"
import { useVaultWatcher } from "./vault/use-vault-watcher"
import { useNoteWrittenSync } from "./vault/use-note-written-sync"
import { useVaultStartup } from "./vault/use-vault-startup"

/**
 * Owns the vault tree, link graph, session persistence, and the Rust-side
 * file watcher. Returns the handful of values that the Workspace orchestrator
 * and downstream handlers need to read.
 *
 * Collaborates with useVaultStore, useDocStore, useTabsStore,
 * useViewStateStore, and useSettingsStore but does not own them.
 */
export interface UseVaultDataOptions {
  onExternalChange?: (changes: Array<{ kind: string; path: string }>) => Promise<void>
  onPathsMoved?: (changes: Array<{ oldPath: string; newPath: string }>) => void
}

export function useVaultData(options: UseVaultDataOptions = {}) {
  const onExternalChangeRef = React.useRef(options.onExternalChange)
  onExternalChangeRef.current = options.onExternalChange
  const onPathsMovedRef = React.useRef(options.onPathsMoved)
  onPathsMovedRef.current = options.onPathsMoved
  const desktop = isTauri()
  const windowLabel = desktop ? getCurrentWindow().label : MAIN_WINDOW_LABEL
  // Keep the launch target in the URL so a browser note window also retains
  // its isolated session ownership after reloads and development remounts.
  const [launchFileId] = React.useState(() =>
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("ambyFile"),
  )
  const launchFileHandledRef = React.useRef(false)
  const { emptyRestoreGuardRef, sessionWriteBlocked } = useEmptyRestoreGuard()
  const ownsWatcher = ownsVaultWatcher(desktop, windowLabel)
  const ownsPersistence = ownsWorkspacePersistence(desktop, windowLabel) && !launchFileId
  const vault = useVaultStore((s) => s.vault)
  const backendGeneration = useVaultStore((s) => s.backendGeneration)
  useIconsFavorites(vault, backendGeneration, desktop)

  // sessionHydratedRef: false while loadVault is applying a restored session so
  // the persist effect doesn't immediately echo the just-restored state back.
  const sessionHydratedRef = React.useRef(false)
  const switchRef = React.useRef({ inFlight: false, requestId: 0 })
  const loadVaultRef = React.useRef<LoadVault>(async () => {})

  const { treeItems, setTreeItems, refreshTree, patchTree, refreshTreePaths, reloadVaultData } =
    useVaultTree(vault, switchRef)

  async function loadVault(path: string | null, activateBackend = true) {
    await loadVaultInto(
      {
        desktop,
        windowLabel,
        ownsPersistence,
        launchFileId,
        launchFileHandledRef,
        emptyRestoreGuardRef,
        sessionHydratedRef,
        switchRef,
        sessionWriteBlocked,
        refreshTree,
        setTreeItems,
      },
      path,
      activateBackend,
    )
  }
  loadVaultRef.current = loadVault

  // ── Effects ─────────────────────────────────────────────────────────────────
  // The order of these calls is the order in which their effects run.

  useWindowVaultEvents({ desktop, windowLabel, switchRef, loadVaultRef })
  useLeaveFlush(desktop, sessionWriteBlocked)
  const { refreshLinkGraph } = useVaultLinkGraph(vault, treeItems)
  useSessionPersistence({ vault, ownsPersistence, sessionHydratedRef, sessionWriteBlocked })
  useVaultWatcher({
    vault,
    desktop,
    windowLabel,
    ownsWatcher,
    switchRef,
    refreshTree,
    refreshTreePaths,
    onExternalChangeRef,
    onPathsMovedRef,
  })
  useNoteWrittenSync({ vault, backendGeneration, desktop, windowLabel })
  useVaultStartup({ desktop, windowLabel, ownsPersistence, vault, loadVault })

  // ── Derived ─────────────────────────────────────────────────────────────────

  const iconOverrides = useViewStateStore((s) => s.iconOverrides)
  const primaryLayers = useViewStateStore((s) => s.primaryLayers)
  const displayTreeItems = React.useMemo(
    () => applyIconOverrides(treeItems, iconOverrides, primaryLayers),
    [treeItems, iconOverrides, primaryLayers],
  )

  return {
    treeItems,
    setTreeItems,
    displayTreeItems,
    refreshLinkGraph,
    loadVault,
    refreshTree,
    refreshTreePaths,
    patchTree,
    reloadVaultData,
    windowLabel,
  }
}
