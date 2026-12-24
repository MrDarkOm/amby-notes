import { isSketchPath } from "@/lib/sketch-format"
import { projectBundleFolders } from "./tree/bundle-folders"
import { treeItemTabTarget } from "./tab-target"
import { requestOpenPanel } from "./panel-navigation"
import { dispatchArchiveChanged } from "./use-archive-tree-refresh"
import { StorageOperationError } from "@/lib/storage/operation-error"
import * as React from "react"
import { isMobileShell } from "@/lib/platform"
import { emitPluginVaultChanged } from "./plugins/plugin-note-events"
import { captureAllViewPositions, positionsForSession } from "./editor/view-position"
import { useVaultStore } from "./use-vault-store"
import { deduplicateVaultRecords, reconcileVaultRecord } from "./vault-records"
import { useDocStore } from "./use-doc-store"
import { useTabsStore, type Tab } from "./use-tabs-store"
import { openVault } from "./open-vault"
import { afterOpenNote } from "./after-open-note"
import { trackBackgroundLoad } from "@/lib/notices/use-background-loads-store"
import { flushIconsFavorites, useViewStateStore } from "./use-view-state-store"
import { useIconsFavorites } from "./use-icons-favorites"
import { flushWindowStatePersistence, useSettingsStore } from "./use-settings-store"
import {
  loadSession,
  loadWorkspaces,
  saveSession,
  saveWorkspaces,
  SESSION_SCHEMA_VERSION,
  WORKSPACES_SCHEMA_VERSION,
} from "./app-config"
import { inspectRecoveryQueue, remapRecoveryDraft } from "@/lib/recovery-drafts"
import { confirm } from "@/lib/confirm"
import { confirmations } from "@/lib/confirmations"
import { useTreeMessageStore } from "./tree/use-tree-message-store"
import { useAppNoticesStore } from "./notices/use-app-notices-store"
import { adoptAsyncDisposer } from "@/lib/async-disposable"
import { answerFlushRequests, flushEditingWindows } from "@/lib/flush-all-windows"
import {
  applySessionRemap,
  sessionPathIds,
  collectRestorableTabFileIds,
  reconcileTreeBackedTabTitles,
} from "./workspace-mutations"
import {
  flattenFileItems,
  findTreeItem,
  applyIconOverrides,
  newTabKey,
} from "./workspace-tree-utils"
import { rereadOpenNoteProperties } from "./orchestration/reread-note-properties"
import { buildLinkGraph } from "./wiki-links"
import { useLinkGraphStore } from "./use-link-graph-store"
import { applyTreePatchOps, patchedItems, removePaths } from "./tree-patch"
import type { TreeItem } from "./sidebar-tree"
import {
  isTauri,
  readFile,
  readNote,
  loadActiveVaultData,
  refreshVaultPaths,
  reindexActiveVaultData,
  inspectIdMigrations,
  recoverIdMigration,
  getLinkGraph,
  startVaultWatcher,
  stopVaultWatcher,
  type TreePatch,
} from "@/lib/storage"

import { emit, listen } from "@tauri-apps/api/event"
import { announceLeftDrafts } from "./file-actions/found-draft"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { errorType, logger, flushLogs, beginOperation } from "@/lib/logger"
import {
  cancelAutosaveGeneration,
  flushAutosaveGeneration,
  flushBeforeLeaving,
  hasUnsavedAutosave,
  inspectAutosaveGeneration,
  mayLeaveAfterFlush,
  waitForInFlightAutosave,
} from "./autosave/autosave-lifecycle"
import { flushEditorSerializations } from "./tiptap/editor-serialization-lifecycle"
import { isUnchangedNoteRevision } from "./external-note-reconciliation"
import {
  activationMatchesCurrentVault,
  MAIN_WINDOW_LABEL,
  ownsWorkspacePersistence,
  ownsVaultWatcher,
  planVaultStartup,
  VAULT_ACTIVATED_EVENT,
  VAULT_LEAVING_EVENT,
  type VaultActivatedPayload,
  type VaultLeavingPayload,
} from "./windows/vault-window-lifecycle"
import { findArchivedCopy, isArchivePath } from "./sync/restore-archived-note"
import {
  filterLocalTreeWatcherChanges,
  hasActiveLocalTreeMutation,
  confirmDeletionAgainstFullTree,
  planOpenDocumentTreeChanges,
  watcherChangeAffectsDocument,
} from "./watcher-tree-reconciliation"

const EMPTY_SESSION_MAP: Record<string, string> = {}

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

/** More watcher events than this in one batch are handled by a full refresh. */
const WATCHER_PATH_REFRESH_LIMIT = 200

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
  // A restore found none of the saved tabs (the index may still be rebuilding after a cold start).
  // Until a tab is open again, the saved session is not overwritten with an empty one.
  const emptyRestoreGuardRef = React.useRef(false)
  const sessionWriteBlocked = (openDocumentTabs: number) => {
    if (openDocumentTabs > 0) emptyRestoreGuardRef.current = false
    return emptyRestoreGuardRef.current
  }
  const ownsWatcher = ownsVaultWatcher(desktop, windowLabel)
  const ownsPersistence = ownsWorkspacePersistence(desktop, windowLabel) && !launchFileId
  const vault = useVaultStore((s) => s.vault)
  const backendGeneration = useVaultStore((s) => s.backendGeneration)
  useIconsFavorites(vault, backendGeneration, desktop)
  const vaults = useVaultStore((s) => s.vaults)
  const { setVault, setVaults, setBackendGeneration } = useVaultStore.getState()

  const { patchDoc, markSaved, setExternalConflict, clearExternalConflict, clearDocs } =
    useDocStore.getState()
  const { setTabs, setActiveTabKey } = useTabsStore.getState()

  // For the session persist effect we need reactive reads.
  const tabs = useTabsStore((s) => s.tabs)
  const activeTabKey = useTabsStore((s) => s.activeTabKey)
  const viewModes = useViewStateStore((s) => s.viewModes)
  const contentWidths = useViewStateStore((s) => s.contentWidths ?? EMPTY_SESSION_MAP)
  const databaseTitleLabels = useViewStateStore((s) => s.databaseTitleLabels ?? EMPTY_SESSION_MAP)
  const nestedNotesPlacements = useViewStateStore((s) => s.nestedNotesPlacements)
  const lockedFileIds = useViewStateStore((s) => s.lockedFileIds)
  const iconOverrides = useViewStateStore((s) => s.iconOverrides)
  const primaryLayers = useViewStateStore((s) => s.primaryLayers)
  const { hydrateFromSession } = useViewStateStore.getState()

  const [treeItems, setTreeItemsState] = React.useState<TreeItem[]>([])
  // The tree as the last update left it: patches are applied to this, not to a render's snapshot,
  // so two results arriving before a render do not undo each other.
  const treeRef = React.useRef<TreeItem[]>([])
  const setTreeItems = React.useCallback<React.Dispatch<React.SetStateAction<TreeItem[]>>>(
    (action) => {
      const next = typeof action === "function" ? action(treeRef.current) : action
      treeRef.current = next
      setTreeItemsState(next)
    },
    [],
  )
  // The graph itself lives in `useLinkGraphStore`: the root never holds it, so a new graph does not
  // re-render the workspace. It is read only while a view needs it (SHELL-02).
  const linkGraphNeeded = useLinkGraphStore((state) => state.consumers > 0)
  // Bumped by the graph's Refresh button to read the links again without a tree change.
  const [linkGraphRequest, setLinkGraphRequest] = React.useState(0)
  const refreshLinkGraph = React.useCallback(() => setLinkGraphRequest((n) => n + 1), [])

  // sessionHydratedRef: false while loadVault is applying a restored session so
  // the persist effect doesn't immediately echo the just-restored state back.
  const sessionHydratedRef = React.useRef(false)
  const workspacesHydrated = React.useRef(false)
  const switchRef = React.useRef({ inFlight: false, requestId: 0 })
  const loadVaultRef = React.useRef<
    (path: string | null, activateBackend?: boolean) => Promise<void>
  >(async () => {})

  // ── Tree helpers ────────────────────────────────────────────────────────────

  const addVaultToList = React.useCallback(
    (path: string) => {
      setVaults((prev) => reconcileVaultRecord(prev, path))
    },
    [setVaults],
  )

  const refreshTree = React.useCallback(
    async (path: string | null = vault): Promise<TreeItem[]> => {
      if (!path) return []
      const requestId = switchRef.current.requestId
      const loaded = await loadActiveVaultData()
      if (
        requestId !== switchRef.current.requestId ||
        useVaultStore.getState().vault !== path ||
        loaded.vaultPath !== path
      ) {
        return []
      }
      setBackendGeneration(loaded.generation)
      setTreeItems(loaded.tree)
      setTabs((previous) => reconcileTreeBackedTabTitles(previous, loaded.tree))
      return loaded.tree
    },
    [vault, setBackendGeneration, setTreeItems, setTabs],
  )

  /**
   * Apply a tree patch the backend built (from a mutation result or a refresh by path), after
   * dropping `vanishedPaths` (entries the mutation moved away or deleted). `false` when it does
   * not fit the tree, which is then left as it was: the caller reloads it.
   */
  const patchTree = React.useCallback(
    (patch: TreePatch, vanishedPaths: string[] = []): boolean => {
      const root = useVaultStore.getState().vault
      if (!root) return false
      // Paths that are gone from the disk may still stand where an optimistic move left them.
      const base = removePaths(treeRef.current, new Set(vanishedPaths))
      const next = applyTreePatchOps(base, patch, root)
      if (next === null) return false
      if (next !== treeRef.current) {
        setTreeItems(next)
        const touched = patchedItems(patch)
        if (touched.length) setTabs((previous) => reconcileTreeBackedTabTitles(previous, touched))
      }
      return true
    },
    [setTreeItems, setTabs],
  )

  /**
   * Bring the tree up to date for the given paths (the files a mutation changed or the watcher
   * reported) without reading the rest of the vault. Falls back to the full refresh when the
   * backend cannot cover the paths or its patch does not fit.
   */
  const refreshTreePaths = React.useCallback(
    async (paths: string[], path: string | null = vault): Promise<TreeItem[]> => {
      if (!path) return []
      if (!paths.length) return treeRef.current
      const requestId = switchRef.current.requestId
      const refreshed = await refreshVaultPaths(paths)
      if (requestId !== switchRef.current.requestId || useVaultStore.getState().vault !== path) {
        return []
      }
      if (
        refreshed &&
        refreshed.generation === useVaultStore.getState().backendGeneration &&
        patchTree(refreshed.patch)
      ) {
        return treeRef.current
      }
      return refreshTree(path)
    },
    [vault, patchTree, refreshTree],
  )

  async function reindexTree(path: string | null = vault): Promise<TreeItem[]> {
    if (!path) return []
    const requestId = switchRef.current.requestId
    const loaded = await reindexActiveVaultData()
    if (
      requestId !== switchRef.current.requestId ||
      useVaultStore.getState().vault !== path ||
      loaded.vaultPath !== path
    ) {
      return []
    }
    setBackendGeneration(loaded.generation)
    setTreeItems(loaded.tree)
    setTabs((previous) => reconcileTreeBackedTabTitles(previous, loaded.tree))
    return loaded.tree
  }

  /** Re-scan the vault and clear the rendered link graph while its index rebuilds. */
  async function reloadVaultData(): Promise<void> {
    if (!vault) return
    useLinkGraphStore.getState().reset()
    await reindexTree(vault)
  }

  // ── loadVault ───────────────────────────────────────────────────────────────

  async function announceLeaving(leaving: boolean) {
    await emit(VAULT_LEAVING_EVENT, {
      leaving,
      from: windowLabel,
    } satisfies VaultLeavingPayload).catch((error) =>
      logger.warn("vault_switch.broadcast_failed", { errorType: errorType(error) }),
    )
  }

  async function loadVault(path: string | null, activateBackend = true) {
    const currentVault = useVaultStore.getState().vault
    if (switchRef.current.inFlight) return
    // React Refresh can remount this hook while the stores and backend remain
    // alive. Reload its local tree without activating the vault again, flushing
    // or clearing document buffers, or restoring an older session over live tabs.
    if (activateBackend && path === currentVault) {
      try {
        await refreshTree(path)
        if (useVaultStore.getState().vault === path) sessionHydratedRef.current = true
      } catch (error) {
        logger.warn("vault_tree.reload_failed", { errorType: errorType(error) })
      }
      return
    }
    const requestId = switchRef.current.requestId + 1
    switchRef.current = { inFlight: true, requestId }
    useVaultStore.setState({ switching: true })
    const oldGeneration = useVaultStore.getState().generation
    let announced = false
    let acceptedLoss = false
    try {
      if (currentVault) {
        // A failed save keeps its recovery draft, so a switch may go on after a question. When the draft
        // could not be written either (a full disk), the question says the text would be lost (SAVE-02).
        const flush = await flushBeforeLeaving(oldGeneration)
        if (!flush.safe) {
          logger.warn("vault_switch.autosave_flush_failed", {
            failureCode: "recovery_draft_failed",
          })
          if (!(await confirm(confirmations.switchWithUnsavedText()))) return
          acceptedLoss = true
        } else if (!flush.flushed && !(await confirm(confirmations.switchAfterSaveFailure()))) {
          return
        }
      }
      if (activateBackend && !path) {
        if (currentVault && ownsPersistence) {
          const tabsState = useTabsStore.getState()
          const viewState = useViewStateStore.getState()
          const documents = tabsState.tabs.filter((tab) => tab.kind === "document")
          const active = documents.find((tab) => tab.key === tabsState.activeTabKey)
          if (!sessionWriteBlocked(documents.length))
            await saveSession({
              schemaVersion: SESSION_SCHEMA_VERSION,
              tabs: documents.map((tab) => ({ fileId: tab.fileId, title: tab.title })),
              activeFileId: active?.fileId ?? documents[0]?.fileId ?? "",
              viewModes: viewState.viewModes,
              primaryLayers: viewState.primaryLayers,
              contentWidths: viewState.contentWidths,
              databaseTitleLabels: viewState.databaseTitleLabels,
              nestedNotesPlacements: viewState.nestedNotesPlacements,
              locked: [...viewState.lockedFileIds],
              closedTreeIds: [...viewState.closedTreeIds],
              viewPositions: positionsForSession(viewState.viewPositions),
            })
        }
        await flushIconsFavorites()
        sessionHydratedRef.current = false
        cancelAutosaveGeneration(oldGeneration)
        clearDocs()
        setTabs([])
        setActiveTabKey("")
        setTreeItems([])
        useLinkGraphStore.getState().reset()
        setBackendGeneration(null)
        useViewStateStore.setState({ iconOverrides: {}, favorites: new Set() })
        setVault(null)
        return
      }
      if (desktop && activateBackend && path) {
        const showPreparing = (done: number, total: number) =>
          useVaultStore.setState({ preparing: { done, total } })
        let [unfinished] = await inspectIdMigrations(path)
        while (unfinished) {
          const resume = await confirm(
            confirmations.resumeMigration({ files: unfinished.files.length }),
          )
          if (resume) {
            await recoverIdMigration(path, unfinished.journalPath, "resume", showPreparing)
            ;[unfinished] = await inspectIdMigrations(path)
          } else {
            const rollback = await confirm(confirmations.rollbackMigration())
            if (rollback) {
              await recoverIdMigration(path, unfinished.journalPath, "rollback")
            }
            // Canceling both dialogs is inspect-only: do not load the vault,
            // because indexing could otherwise change the partial migration.
            return
          }
        }
      }
      if (desktop && activateBackend && currentVault) {
        // The other windows stop editing and save first: afterwards neither a save nor a draft of
        // the old vault is accepted.
        announced = true
        await announceLeaving(true)
        const saved = await flushEditingWindows().catch(() => false)
        if (!saved && !acceptedLoss && !(await confirm(confirmations.switchWithUnsavedText())))
          return
      }
      await flushIconsFavorites()
      const loaded = activateBackend ? await openVault(path!) : await loadActiveVaultData()
      if (switchRef.current.requestId !== requestId) return
      const activePath = loaded.vaultPath
      const tree = loaded.tree
      const sessionTree = projectBundleFolders(tree)
      const allIds = collectRestorableTabFileIds(tree, sessionTree)

      // Activation succeeded. Only now detach the old generation and clear
      // process-local data that must never cross vault boundaries.
      if (currentVault) cancelAutosaveGeneration(oldGeneration)
      clearDocs()
      setTabs([])
      setActiveTabKey("")
      if (currentVault !== activePath) {
        useViewStateStore.setState({ iconOverrides: {}, favorites: new Set() })
        // The answer to something done in the tree of the vault that was left.
        useTreeMessageStore.getState().dismiss()
      }
      // What this opening found replaces what an earlier one, or another vault, reported.
      useAppNoticesStore.getState().dismiss("recovery-blocked-databases")
      useAppNoticesStore.getState().dismiss("recovery-notices")
      setVault(activePath)
      setBackendGeneration(loaded.generation)
      const allRecoveryNotices = (loaded.sync.warnings ?? []).filter((warning) =>
        warning.startsWith("recovery:"),
      )
      const isBlockedDatabaseNotice = (warning: string) =>
        warning.startsWith("recovery:relation-blocked:") ||
        warning.startsWith("recovery:relation-schema-blocked:")
      const blockedDatabaseNotices = allRecoveryNotices.filter(isBlockedDatabaseNotice)
      const recoveryNotices = allRecoveryNotices.filter(
        (warning) => !isBlockedDatabaseNotice(warning),
      )
      if (blockedDatabaseNotices.length > 0) {
        logger.warn("vault_open.recovery_notices", {
          count: blockedDatabaseNotices.length,
          kinds: blockedDatabaseNotices.map((notice) => notice.split(":")[1] ?? "unknown"),
        })
        useAppNoticesStore.getState().post({
          id: "recovery-blocked-databases",
          level: "warning",
          titleKey: "notices.app.recoveryBlockedDatabases.title",
          lineKey: "notices.app.recoveryBlockedDatabases.line",
          action: {
            labelKey: "notices.app.recoveryBlockedDatabases.openArchive",
            busy: false,
            run: async () => requestOpenPanel("archive"),
          },
        })
      }
      if (recoveryNotices.length > 0) {
        // Stuck recovery data was preserved, not applied or deleted. Nothing is lost and nothing waits for the
        // person, so it is a warning in the centre (docs/notices.md, section 2.1); the kinds go to the log.
        logger.warn("vault_open.recovery_notices", {
          count: recoveryNotices.length,
          kinds: recoveryNotices.map((notice) => notice.split(":")[1] ?? "unknown"),
        })
        useAppNoticesStore.getState().post({
          id: "recovery-notices",
          level: "warning",
          titleKey: "notices.app.recoveryNotices.title",
          params: { count: recoveryNotices.length },
          lineKey: "notices.app.recoveryNotices.line",
          // The archive lists the records that were set aside; a problem of the old trash is not one.
          action: recoveryNotices.every((notice) => notice.startsWith("recovery:trash:"))
            ? undefined
            : {
                labelKey: "notices.app.recoveryBlockedDatabases.openArchive",
                busy: false,
                run: async () => requestOpenPanel("archive"),
              },
        })
      }
      setTreeItems(tree)
      useLinkGraphStore.getState().reset()
      addVaultToList(activePath)

      // Suppress session persistence while restoring state so we don't
      // immediately clobber the just-read session.json with empty state.
      sessionHydratedRef.current = false
      emptyRestoreGuardRef.current = false
      const session = await loadSession(activePath)
      if (switchRef.current.requestId !== requestId) return

      // Only the main workspace restores its tabs. Note windows still share
      // the device-local view settings from the session.
      const restoreSession =
        ownsPersistence && useSettingsStore.getState().prefs.startup.restoreSession
      for (const { fileId } of session.tabs) {
        if (findTreeItem(sessionTree, fileId)?.bundleMember) allIds.add(fileId)
      }
      const remapped = applySessionRemap(
        session,
        sessionPathIds(session, tree),
        allIds,
        restoreSession,
      )

      hydrateFromSession({
        viewModes: remapped.viewModes,
        primaryLayers: remapped.primaryLayers,
        contentWidths: remapped.contentWidths,
        databaseTitleLabels: remapped.databaseTitleLabels,
        nestedNotesPlacements: remapped.nestedNotesPlacements,
        lockedFileIds: remapped.lockedFileIds,
        closedTreeIds: remapped.closedTreeIds,
        viewPositions: remapped.viewPositions,
      })

      let valid = remapped.tabs
      let mappedActiveFileId = remapped.activeFileId
      // Apply the launch target as part of hydration, before document loading.
      // Opening it from a separate tree effect races with loadSession and can
      // either append old tabs or clear the newly opened note afterward.
      if (launchFileId && !launchFileHandledRef.current) {
        const item = findTreeItem(tree, launchFileId)
        valid = item?.type === "file" ? [{ fileId: item.id, title: item.name }] : []
        mappedActiveFileId = valid[0]?.fileId ?? ""
        launchFileHandledRef.current = true
      }
      emptyRestoreGuardRef.current = restoreSession && session.tabs.length > 0 && valid.length === 0
      if (valid.length > 0) {
        const newTabs: Tab[] = valid.map((entry) => {
          const item = findTreeItem(sessionTree, entry.fileId)
          return {
            key: newTabKey(),
            kind: item ? treeItemTabTarget(item).kind : "document",
            fileId: entry.fileId,
            title: entry.title,
            history: [entry.fileId],
            historyIndex: 0,
          }
        })
        setTabs(newTabs)
        const activeTab = newTabs.find((t) => t.fileId === mappedActiveFileId) ?? newTabs[0]
        setActiveTabKey(activeTab.key)
      } else {
        setTabs([])
        clearDocs()
        setActiveTabKey("")
      }
      sessionHydratedRef.current = true
      if (desktop && activateBackend) {
        await emit(VAULT_ACTIVATED_EVENT, {
          path: activePath,
          generation: loaded.generation,
        } satisfies VaultActivatedPayload).catch((error) =>
          logger.warn("vault_switch.broadcast_failed", { errorType: errorType(error) }),
        )
      }
    } catch (err) {
      if (switchRef.current.requestId === requestId) {
        logger.error("vault_switch.activation_failed", { errorType: errorType(err) })
        const closing = activateBackend && !path
        const code = err instanceof StorageOperationError ? err.code : null
        const failure = closing
          ? "vaultCloseFailed"
          : code === "vaultBusy"
            ? "vaultBusy"
            : code === "vaultRecoveryRequired"
              ? "vaultRecoveryFailed"
              : "vaultOpenFailed"
        useAppNoticesStore.getState().post({
          id: closing ? "vault-close-failed" : "vault-open-failed",
          level: "decision",
          titleKey: `notices.app.${failure}.title`,
          params: { name: path?.split(/[\\/]/u).filter(Boolean).pop() ?? "" },
          lineKey: `notices.app.${failure}.line`,
        })
      }
    } finally {
      if (announced && useVaultStore.getState().vault === currentVault) await announceLeaving(false)
      if (switchRef.current.requestId === requestId) {
        switchRef.current = { ...switchRef.current, inFlight: false }
        useVaultStore.setState({ switching: false, preparing: null })
      }
    }
  }
  loadVaultRef.current = loadVault

  // ── Effects ─────────────────────────────────────────────────────────────────

  // Every note window follows the vault activated by the app, rather than
  // keeping a hidden independent backend context.
  React.useEffect(() => {
    if (!desktop) return
    return adoptAsyncDisposer(
      listen<VaultActivatedPayload>(VAULT_ACTIVATED_EVENT, (event) => {
        if (activationMatchesCurrentVault(event.payload, useVaultStore.getState().vault)) {
          setBackendGeneration(event.payload.generation)
          if (!switchRef.current.inFlight) useVaultStore.setState({ switching: false })
          return
        }
        void loadVaultRef.current(event.payload.path, false)
      }),
      (error) =>
        logger.warn("vault_switch.broadcast_listen_failed", { errorType: errorType(error) }),
    )
  }, [desktop, setBackendGeneration])

  React.useEffect(() => {
    if (!desktop) return
    return adoptAsyncDisposer(
      listen<VaultLeavingPayload>(VAULT_LEAVING_EVENT, ({ payload }) => {
        if (payload.from === windowLabel || switchRef.current.inFlight) return
        useVaultStore.setState({ switching: payload.leaving })
      }),
      (error) =>
        logger.warn("vault_switch.broadcast_listen_failed", { errorType: errorType(error) }),
    )
  }, [desktop, windowLabel])

  // A backgrounded renderer may be suspended before Tiptap's 200 ms serializer
  // timer fires. Run the same ordered editor → autosave flush used by close and
  // vault switching while the page is still eligible to execute JavaScript.
  React.useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState !== "hidden") return
      void flushAutosaveGeneration(useVaultStore.getState().generation).catch((error) =>
        logger.warn("visibilitychange.autosave_flush_failed", { errorType: errorType(error) }),
      )
    }
    document.addEventListener("visibilitychange", onVisibilityChange)
    return () => document.removeEventListener("visibilitychange", onVisibilityChange)
  }, [])

  // Updates and Start over from the main window ask every editing window to save (SAVE-04).
  // Updates accept recovery drafts (`safe`),
  // while Start over requires every edit to reach disk (`flushToDisk`) and re-verifies cleanliness
  // (`isClean`) while Rust holds `mutation_gate`.
  React.useEffect(() => {
    if (!desktop) return
    const windowLabel = getCurrentWindow().label
    const isClean = () => {
      flushEditorSerializations()
      const generation = useVaultStore.getState().generation
      const autosave = inspectAutosaveGeneration(generation)
      const recovery = inspectRecoveryQueue()
      const docState = useDocStore.getState()
      const hasDirtyDoc =
        docState.unsavedFileIds.size > 0 || Object.keys(docState.externalConflicts).length > 0
      return (
        !hasDirtyDoc &&
        autosave.dirty === 0 &&
        autosave.scheduled === 0 &&
        autosave.inFlight === 0 &&
        autosave.paused === 0 &&
        recovery.pending === 0 &&
        recovery.failed === 0
      )
    }
    const flushToDisk = async () => {
      const generation = useVaultStore.getState().generation
      const result = await flushBeforeLeaving(generation)
      if (!result.flushed || !isClean()) return false
      const currentVault = useVaultStore.getState().vault
      if (currentVault && ownsWorkspacePersistence(desktop, windowLabel)) {
        const tabsState = useTabsStore.getState()
        const viewState = useViewStateStore.getState()
        const documents = tabsState.tabs.filter((tab) => tab.kind === "document")
        const active = documents.find((tab) => tab.key === tabsState.activeTabKey)
        try {
          if (!sessionWriteBlocked(documents.length))
            await saveSession({
              schemaVersion: SESSION_SCHEMA_VERSION,
              tabs: documents.map((tab) => ({ fileId: tab.fileId, title: tab.title })),
              activeFileId: active?.fileId ?? documents[0]?.fileId ?? "",
              viewModes: viewState.viewModes,
              primaryLayers: viewState.primaryLayers,
              contentWidths: viewState.contentWidths,
              databaseTitleLabels: viewState.databaseTitleLabels,
              nestedNotesPlacements: viewState.nestedNotesPlacements,
              locked: [...viewState.lockedFileIds],
              closedTreeIds: [...viewState.closedTreeIds],
              viewPositions: positionsForSession(viewState.viewPositions),
            })
        } catch (error) {
          logger.warn("flush_request.failed", { errorType: errorType(error) })
          return false
        }
      }
      return isClean()
    }
    return adoptAsyncDisposer(
      answerFlushRequests(
        windowLabel,
        async () => (await flushBeforeLeaving(useVaultStore.getState().generation)).safe,
        { flushToDisk, isClean },
      ),
      (error) => logger.warn("flush_request.listen_failed", { errorType: errorType(error) }),
    )
  }, [desktop])

  // A close request must wait for all queues in this renderer. A failed save keeps its recovery draft,
  // so the window may close after it. When the draft could not be written either (a full disk), the
  // window stays open unless the person chooses to lose the text (SAVE-02).
  React.useEffect(() => {
    if (!desktop) return
    let closing = false
    return adoptAsyncDisposer(
      getCurrentWindow().onCloseRequested(async (event) => {
        event.preventDefault()
        if (closing) return
        closing = true
        try {
          const generation = useVaultStore.getState().generation
          const leave = await mayLeaveAfterFlush(generation, async () => {
            logger.warn("window_close.autosave_flush_failed", {
              failureCode: "recovery_draft_failed",
            })
            return confirm(confirmations.closeWithUnsavedText())
          })
          if (!leave) {
            closing = false
            return
          }
          await announceLeftDrafts()
          await flushIconsFavorites()
          await flushWindowStatePersistence()
        } catch (error) {
          logger.warn("window_close.autosave_flush_failed", { errorType: errorType(error) })
        }
        try {
          await flushLogs()
        } catch {
          // A logging failure must not reverse the completed document/recovery flush.
        }
        try {
          await getCurrentWindow().destroy()
        } catch (error) {
          // A transient native/permission failure must not make the still-open
          // window permanently ignore subsequent close attempts.
          closing = false
          logger.warn("window_close.failed", { errorType: errorType(error) })
        }
      }),
      (error) => logger.warn("window_close.listen_failed", { errorType: errorType(error) }),
    )
  }, [desktop])

  // Link graph: a tree or vault change only marks it stale; it is read again while a view shows it.
  React.useEffect(() => {
    useLinkGraphStore.getState().markStale()
  }, [treeItems, vault, linkGraphRequest])

  React.useEffect(() => {
    if (!vault) {
      useLinkGraphStore.getState().reset()
      return
    }
    if (!linkGraphNeeded) return
    let cancelled = false
    const firstRead = useLinkGraphStore.getState().graph.nodes.length === 0
    const read = async () => {
      if (!useLinkGraphStore.getState().stale) return
      if (isTauri()) {
        try {
          const reading = getLinkGraph(vault)
          const graph = await (firstRead ? trackBackgroundLoad("links", reading) : reading)
          if (!cancelled) useLinkGraphStore.getState().setGraph(graph)
        } catch {
          /* index may be rebuilding */
        }
        return
      }
      const files = flattenFileItems(treeItems)
      const contents: Record<string, string> = {}
      await Promise.allSettled(
        files.map(async (file) => {
          contents[file.id] =
            useDocStore.getState().openDocs[file.id]?.content ?? (await readFile(file.id))
        }),
      )
      if (!cancelled)
        useLinkGraphStore.getState().setGraph(buildLinkGraph(treeItems, contents, vault))
    }
    const timer = firstRead ? undefined : setTimeout(() => void read(), 150)
    const cancelWait = firstRead ? afterOpenNote(() => void read()) : undefined
    return () => {
      cancelled = true
      clearTimeout(timer)
      cancelWait?.()
    }
    // openDocs intentionally excluded: web-mode already reads via openDocsRef; Tauri-mode
    // fetches from SQLite and doesn't need openDocs at all. Removing it prevents this effect
    // from re-running on every keystroke.
  }, [treeItems, vault, linkGraphRequest, linkGraphNeeded])

  // Debounced persistence for tabs and device-local view settings.
  // Gated on sessionHydratedRef so loadVault's hydration doesn't echo back.
  // The folded folders are read when saving, not subscribed to: folding one must not re-render
  // the whole workspace. Their own subscription below saves them through the same writer.
  const saveSessionRef = React.useRef<(() => void) | null>(null)
  React.useEffect(() => {
    if (!ownsPersistence || !vault || !sessionHydratedRef.current) return
    const docTabs = tabs.filter((t) => t.kind === "document")
    const entries = docTabs.map((t) => ({ fileId: t.fileId, title: t.title }))
    const active = docTabs.find((t) => t.key === activeTabKey)
    const save = () =>
      sessionWriteBlocked(docTabs.length)
        ? Promise.resolve()
        : saveSession({
            schemaVersion: SESSION_SCHEMA_VERSION,
            tabs: entries,
            activeFileId: active?.fileId ?? entries[0]?.fileId ?? "",
            viewModes,
            primaryLayers,
            contentWidths,
            databaseTitleLabels,
            nestedNotesPlacements,
            locked: [...lockedFileIds],
            closedTreeIds: [...useViewStateStore.getState().closedTreeIds],
            viewPositions: positionsForSession(useViewStateStore.getState().viewPositions),
          })
    saveSessionRef.current = save
    const timer = setTimeout(save, 400)
    return () => {
      clearTimeout(timer)
      saveSessionRef.current = null
    }
  }, [
    vault,
    tabs,
    activeTabKey,
    viewModes,
    primaryLayers,
    contentWidths,
    databaseTitleLabels,
    nestedNotesPlacements,
    lockedFileIds,
    ownsPersistence,
  ])
  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = useViewStateStore.subscribe((state, previous) => {
      if (
        state.closedTreeIds === previous.closedTreeIds &&
        state.viewPositions === previous.viewPositions
      )
        return
      clearTimeout(timer)
      timer = setTimeout(
        () => saveSessionRef.current?.(),
        state.viewPositions === previous.viewPositions ? 400 : 1000,
      )
    })
    return () => {
      unsubscribe()
      clearTimeout(timer)
    }
  }, [])

  // The phone OS can kill a backgrounded app without a warning. Write the place the person was
  // at (scroll and caret of every open note) as the page is hidden, not on the next debounce.
  React.useEffect(() => {
    if (!isMobileShell()) return
    const flushPositions = () => {
      captureAllViewPositions()
      saveSessionRef.current?.()
    }
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushPositions()
    }
    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("pagehide", flushPositions)
    return () => {
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("pagehide", flushPositions)
    }
  }, [])

  // The Rust watcher is process-wide. Only the main window owns its lifecycle;
  // detached note windows subscribe to the same emitted events below.
  React.useEffect(() => {
    if (!vault || !ownsWatcher) return
    void startVaultWatcher(vault).catch((error) =>
      logger.warn("watcher.start_failed", { errorType: errorType(error) }),
    )
    return () => {
      void stopVaultWatcher().catch((error) =>
        logger.warn("watcher.stop_failed", { errorType: errorType(error) }),
      )
    }
  }, [ownsWatcher, vault])

  // Every window listens for external changes. Open clean buffers are reloaded
  // after the active index refresh; dirty buffers remain untouched until the
  // conflict UI asks the user what to keep.
  React.useEffect(() => {
    if (!vault || !desktop) return
    let refreshTimer: ReturnType<typeof setTimeout> | null = null
    const pending = new Map<string, { kind: string; path: string; duringLocalMutation: boolean }>()
    const normalize = (path: string) => path.replace(/\\/g, "/")

    const flushPendingChanges = async () => {
      const requestId = switchRef.current.requestId
      const expectedGeneration = useVaultStore.getState().backendGeneration
      const recoveryScope = {
        vault,
        generation: expectedGeneration,
      }
      const isCurrent = () =>
        switchRef.current.requestId === requestId &&
        useVaultStore.getState().vault === vault &&
        useVaultStore.getState().backendGeneration === expectedGeneration
      refreshTimer = null
      if (hasActiveLocalTreeMutation()) {
        refreshTimer = setTimeout(() => void flushPendingChanges(), 50)
        return
      }
      let operation: ReturnType<typeof beginOperation> | undefined
      let failed = false
      try {
        const changes = filterLocalTreeWatcherChanges([...pending.values()])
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
        const openDocs = useDocStore.getState().openDocs

        // A rename/move retains its frontmatter ID, so after rebuilding the
        // tree we can update the open tab's path without closing it. macOS
        // reports a move out of the watched vault as `rename`, not `remove`;
        // absence of the stable ID after refresh is therefore the portable
        // external-deletion signal.
        let treeChanges = planOpenDocumentTreeChanges(openDocs, tree)
        // A partial refresh can read the old path of a moved note before the new one; look in the
        // whole vault before calling a note deleted (Д70а).
        if (
          changes.length <= WATCHER_PATH_REFRESH_LIMIT &&
          treeChanges.some((change) => change.kind === "deleted")
        ) {
          const fullTree = await refreshTree(vault)
          if (!isCurrent()) return
          treeChanges = confirmDeletionAgainstFullTree(treeChanges, openDocs, fullTree)
        }
        for (const treeChange of treeChanges) {
          if (!isCurrent()) return
          const id = treeChange.fileId
          const doc = openDocs[id]
          if (!doc) continue
          if (treeChange.kind === "deleted") {
            // Canvas and sketch buffers have their own autosave/recovery lifecycle. A missing old
            // path may be an external move; closing here could discard a dirty buffer before its
            // revision tracker can report the conflict.
            if (
              id.endsWith(".canvas") ||
              isSketchPath(id) ||
              doc.path.endsWith(".canvas") ||
              isSketchPath(doc.path)
            )
              continue
            // A database tab holds the text of its note as well, so it is a note like any other
            // (К15): it keeps its tab and its text and gets the card, it is never dropped.
            const latest = useDocStore.getState().openDocs[id] ?? doc
            if (!latest.externallyDeleted) {
              // Another computer may have put the note into the archive (К13): the file is then in
              // `.amby/archive/`, and the card says so. Where the archive cannot be read, it is "deleted".
              const archived = await findArchivedCopy(vault, latest.path).then(
                (entry) => Boolean(entry),
                () => false,
              )
              if (!isCurrent()) return
              patchDoc(
                id,
                archived
                  ? { externallyDeleted: true, externallyArchived: true }
                  : { externallyDeleted: true },
              )
              setExternalConflict({
                fileId: id,
                path: latest.path,
                localContent: latest.content,
                externalContent: null,
                sourceTemplate: latest.source,
              })
            }
            continue
          }
          if (treeChange.kind === "relocated" && isArchivePath(treeChange.path)) {
            // К13: the file went into the archive; the tab does not follow it there, it keeps its text.
            const latest = useDocStore.getState().openDocs[id] ?? doc
            if (!latest.externallyDeleted) {
              patchDoc(id, { externallyDeleted: true, externallyArchived: true })
              setExternalConflict({
                fileId: id,
                path: latest.path,
                localContent: latest.content,
                externalContent: null,
                sourceTemplate: latest.source,
              })
            }
            continue
          }
          if (treeChange.kind === "relocated") {
            const wasDeleted = Boolean(
              (useDocStore.getState().openDocs[id] ?? doc).externallyDeleted,
            )
            patchDoc(id, { path: treeChange.path, title: treeChange.title })
            void remapRecoveryDraft(id, id, "markdown", treeChange.path, recoveryScope)
            void remapRecoveryDraft(
              doc.path,
              treeChange.path,
              "markdown",
              treeChange.path,
              recoveryScope,
            )
            const conflict = useDocStore.getState().externalConflicts[id]
            if (conflict) {
              setExternalConflict({
                ...conflict,
                path: treeChange.path,
              })
            }
            // К14: the note was called deleted by an earlier, partial refresh and has now turned
            // up at another path. The tab follows it and the card of the deletion goes: the text
            // on disk is compared with the open one, and a difference is an ordinary conflict.
            if (wasDeleted) {
              let found: Awaited<ReturnType<typeof readNote>> | null = null
              try {
                found = await readNote(vault, doc.noteId ?? id)
              } catch (err) {
                logger.warn("watcher.moved_note_read_failed", { errorType: errorType(err) })
              }
              if (!isCurrent()) return
              const latest = useDocStore.getState().openDocs[id]
              if (found && latest) {
                patchDoc(id, { externallyDeleted: false, externallyArchived: false })
                if (found.content === latest.content) {
                  patchDoc(id, { revision: found.revision, source: found.source })
                  markSaved(id)
                  clearExternalConflict(id)
                } else {
                  setExternalConflict({
                    fileId: id,
                    path: treeChange.path,
                    localContent: latest.content,
                    externalContent: found.content,
                    externalRevision: found.revision,
                    sourceTemplate: found.source,
                  })
                }
              }
            }
          }
        }

        const noteIdsToReread = new Set<string>()
        for (const change of changes) {
          if (!isCurrent()) return
          for (const [id, doc] of Object.entries(useDocStore.getState().openDocs)) {
            if (!isCurrent()) return
            if (!watcherChangeAffectsDocument(doc.path, change.path)) continue
            const isMarkdownDoc = doc.path.endsWith(".md") || Boolean(doc.noteId)
            if (!isMarkdownDoc) continue
            const activeConflict = useDocStore.getState().externalConflicts[id]
            // The tree reconciliation above already classified this ID as
            // deleted. Do not turn the expected read failure into a hidden
            // warning while the path remains absent.
            if (activeConflict?.externalContent === null && !findTreeItem(tree, id)) continue
            try {
              const noteIdToRead = doc.noteId ?? id
              const autosaveKey = {
                generation: useVaultStore.getState().generation,
                kind: "markdown" as const,
                documentId: id,
              }
              await waitForInFlightAutosave(autosaveKey)
              if (!isCurrent()) return
              const revisionBeforeRead = useDocStore.getState().openDocs[id]?.revision
              const note = await readNote(vault, noteIdToRead)
              await waitForInFlightAutosave(autosaveKey)
              if (!isCurrent()) return
              const latest = useDocStore.getState().openDocs[id]
              if (!latest) continue
              const currentConflict = useDocStore.getState().externalConflicts[id]
              if (latest.externallyDeleted || currentConflict?.externalContent === null) {
                patchDoc(id, { externallyDeleted: false, externallyArchived: false })
                if (note.content === latest.content) {
                  patchDoc(id, {
                    revision: note.revision,
                    source: note.source,
                  })
                  markSaved(id)
                  clearExternalConflict(id)
                } else {
                  setExternalConflict({
                    fileId: id,
                    path: latest.path,
                    localContent: latest.content,
                    externalContent: note.content,
                    externalRevision: note.revision,
                    sourceTemplate: note.source,
                  })
                }
                continue
              }
              if (isUnchangedNoteRevision(note.revision, latest.revision, revisionBeforeRead)) {
                if (note.revision === latest.revision && note.source !== latest.source) {
                  patchDoc(id, { source: note.source })
                }
                continue
              }
              // A queued save counts as unsaved even when the store flag says clean (SAVE-03).
              const hasLocalEdits = () =>
                useDocStore.getState().unsavedFileIds.has(id) ||
                hasUnsavedAutosave({
                  generation: useVaultStore.getState().generation,
                  kind: "markdown",
                  documentId: id,
                })
              if (hasLocalEdits()) {
                setExternalConflict({
                  fileId: id,
                  path: latest.path,
                  localContent: latest.content,
                  externalContent: note.content,
                  externalRevision: note.revision,
                  sourceTemplate: note.source,
                })
                continue
              }
              // Do not replace a buffer if the user started editing during
              // the asynchronous refresh.
              if (!hasLocalEdits()) {
                patchDoc(id, {
                  content: note.content,
                  revision: note.revision,
                  source: note.source,
                })
                markSaved(id)
                // The header changed with the text, so the panel reads the properties again (З65).
                noteIdsToReread.add(noteIdToRead)
              }
            } catch (err) {
              logger.warn("watcher.open_document_reload_failed", { errorType: errorType(err) })
            }
          }
        }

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
      if (refreshTimer) clearTimeout(refreshTimer)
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
    patchDoc,
    markSaved,
    setExternalConflict,
    clearExternalConflict,
  ])

  // Amby-originated saves use an explicit IPC event rather than the filesystem
  // watcher. That makes two renderer windows converge even when watcher own-write
  // suppression intentionally hides the atomic write event.
  React.useEffect(() => {
    if (!vault || !desktop) return
    const expectedVault = vault
    const expectedGeneration = backendGeneration

    const cleanupListener = adoptAsyncDisposer(
      listen<{ noteId: string; revision: string; originWindow: string }>(
        "amby:note-written",
        async (event) => {
          const { noteId, revision, originWindow } = event.payload
          if (originWindow === windowLabel) return
          const document = useDocStore.getState().openDocs[noteId]
          if (!document) return
          try {
            const note = await readNote(vault, noteId)
            if (
              useVaultStore.getState().vault !== expectedVault ||
              useVaultStore.getState().backendGeneration !== expectedGeneration
            )
              return
            // A newer write won the race while this event was in flight; its event
            // will reconcile the buffer instead.
            if (note.revision !== revision) return
            const latest = useDocStore.getState().openDocs[noteId]
            if (!latest) return
            if (isUnchangedNoteRevision(note.revision, latest.revision, undefined)) return
            if (useDocStore.getState().unsavedFileIds.has(noteId)) {
              setExternalConflict({
                fileId: noteId,
                path: latest.path,
                localContent: latest.content,
                externalContent: note.content,
                externalRevision: note.revision,
                sourceTemplate: note.source,
              })
              return
            }
            patchDoc(noteId, {
              content: note.content,
              revision: note.revision,
              source: note.source,
            })
            markSaved(noteId)
          } catch (error) {
            logger.warn("note_written.open_document_reload_failed", { errorType: errorType(error) })
          }
        },
      ),
      (error) => logger.warn("note_written.listen_failed", { errorType: errorType(error) }),
    )

    return cleanupListener
  }, [backendGeneration, desktop, markSaved, patchDoc, setExternalConflict, vault, windowLabel])

  // On mount: hydrate the known-vaults list from workspaces.json, then reopen
  // the last vault if the user has that setting enabled.
  React.useEffect(() => {
    let cancelled = false
    const resolved = () => useVaultStore.setState({ startupResolved: true })
    ;(async () => {
      await useSettingsStore.getState().hydrate()
      const reopen = useSettingsStore.getState().prefs.startup.reopenLastVault
      const file = await loadWorkspaces()
      if (cancelled) return
      // A live vault takes precedence over saved startup preferences on remount.
      // Its tabs, dirty buffers and view state must not be restored from disk.
      const currentVault = useVaultStore.getState().vault
      if (currentVault) {
        workspacesHydrated.current = true
        await loadVault(currentVault).finally(resolved)
        return
      }
      setVaults(deduplicateVaultRecords(file.recent))
      workspacesHydrated.current = true
      const startup = planVaultStartup({
        isDesktop: desktop,
        windowLabel,
        lastOpened: file.lastOpened,
        reopenLastVault: reopen,
        hasRecentVaults: file.recent.length > 0,
      })
      if (startup.kind === "activate") void loadVault(startup.path).finally(resolved)
      else if (startup.kind === "attach-active") void loadVault(null, false).finally(resolved)
      else resolved()
    })().catch((error) => {
      // A failed startup must not leave the loader up over the list of vaults.
      logger.warn("vault.startup_failed", { errorType: errorType(error) })
      if (!cancelled) resolved()
    })
    return () => {
      cancelled = true
    }
    // Startup hydration runs once per window; loadVault and the setters are not triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktop, windowLabel])

  // Persist the known-vaults list + last-opened after hydration (so we never
  // clobber workspaces.json with the empty initial state).
  React.useEffect(() => {
    if (!ownsPersistence || !workspacesHydrated.current) return
    void saveWorkspaces({
      schemaVersion: WORKSPACES_SCHEMA_VERSION,
      recent: vaults,
      lastOpened: vault,
    })
  }, [ownsPersistence, vaults, vault])

  // ── Derived ─────────────────────────────────────────────────────────────────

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
