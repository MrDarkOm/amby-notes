import type * as React from "react"
import { emit } from "@tauri-apps/api/event"
import { confirm } from "@/lib/confirm"
import { confirmations } from "@/lib/confirmations"
import { flushEditingWindows } from "@/lib/flush-all-windows"
import { errorType, logger } from "@/lib/logger"
import { StorageOperationError } from "@/lib/storage/operation-error"
import { loadActiveVaultData, inspectIdMigrations, recoverIdMigration } from "@/lib/storage"
import { projectBundleFolders } from "../tree/bundle-folders"
import { treeItemTabTarget } from "../tab-target"
import { requestOpenPanel } from "../panel-navigation"
import { useVaultStore } from "../use-vault-store"
import { reconcileVaultRecord } from "../vault-records"
import { useDocStore } from "../use-doc-store"
import { useTabsStore, type Tab } from "../use-tabs-store"
import { openVault } from "../open-vault"
import { flushIconsFavorites, useViewStateStore } from "../use-view-state-store"
import { useSettingsStore } from "../use-settings-store"
import { loadSession } from "../app-config"
import { useTreeMessageStore } from "../tree/use-tree-message-store"
import { useAppNoticesStore } from "../notices/use-app-notices-store"
import {
  applySessionRemap,
  sessionPathIds,
  collectRestorableTabFileIds,
} from "../workspace-mutations"
import { findTreeItem, newTabKey } from "../workspace-tree-utils"
import { useLinkGraphStore } from "../use-link-graph-store"
import type { TreeItem } from "../sidebar-tree"
import { cancelAutosaveGeneration, flushBeforeLeaving } from "../autosave/autosave-lifecycle"
import {
  VAULT_ACTIVATED_EVENT,
  VAULT_LEAVING_EVENT,
  type VaultActivatedPayload,
  type VaultLeavingPayload,
} from "../windows/vault-window-lifecycle"
import { forgetUnreadableFolders, reportUnreadableFolders } from "./unreadable-folders"
import { saveOpenSession, type SessionWriteBlocked } from "./use-session-persistence"

export type LoadVault = (path: string | null, activateBackend?: boolean) => Promise<void>

export type VaultSwitchRef = React.RefObject<{ inFlight: boolean; requestId: number }>

export interface LoadVaultContext {
  desktop: boolean
  windowLabel: string
  ownsPersistence: boolean
  launchFileId: string | null
  launchFileHandledRef: React.RefObject<boolean>
  emptyRestoreGuardRef: React.RefObject<boolean>
  sessionHydratedRef: React.RefObject<boolean>
  switchRef: VaultSwitchRef
  sessionWriteBlocked: SessionWriteBlocked
  refreshTree: (path: string | null) => Promise<TreeItem[]>
  setTreeItems: React.Dispatch<React.SetStateAction<TreeItem[]>>
}

/** Opens, reloads, switches or closes the vault of this window. */
export async function loadVaultInto(
  context: LoadVaultContext,
  path: string | null,
  activateBackend: boolean,
) {
  const {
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
  } = context
  const { setVault, setVaults, setBackendGeneration } = useVaultStore.getState()
  const { clearDocs } = useDocStore.getState()
  const { setTabs, setActiveTabKey } = useTabsStore.getState()
  const { hydrateFromSession } = useViewStateStore.getState()

  function addVaultToList(path: string) {
    setVaults((prev) => reconcileVaultRecord(prev, path))
  }

  async function announceLeaving(leaving: boolean) {
    await emit(VAULT_LEAVING_EVENT, {
      leaving,
      from: windowLabel,
    } satisfies VaultLeavingPayload).catch((error) =>
      logger.warn("vault_switch.broadcast_failed", { errorType: errorType(error) }),
    )
  }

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
        await saveOpenSession(sessionWriteBlocked)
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
      if (!saved && !acceptedLoss && !(await confirm(confirmations.switchWithUnsavedText()))) return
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
    forgetUnreadableFolders()
    reportUnreadableFolders(loaded.sync.warnings)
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
          kind: entry.kind ?? (item ? treeItemTabTarget(item).kind : "document"),
          fileId: entry.fileId,
          title: entry.title,
          history: [entry.fileId],
          historyIndex: 0,
          ...(entry.pinned === true ? { pinned: true as const } : {}),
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
