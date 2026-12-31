// Which databases an unfinished recovery holds (crates/amby-core database/recovery_scope.rs). The core
// refuses their writes; the interface reads the same list the Archive panel shows and makes them
// read-only, by database ID. Nothing here is stored in the vault.

import * as React from "react"
import { create } from "zustand"
import { errorType, logger } from "@/lib/logger"
import { listRecoveryIssues, type RecoveryIssue } from "@/lib/storage"
import { onRecoveryRefusal } from "@/lib/storage/database-port"
import { useTreeMessageStore } from "../tree/use-tree-message-store"
import { useVaultStore } from "../use-vault-store"
import type { DatabaseSummary, TreeItem } from "@/lib/storage"
import { useDatabaseStore } from "./database-store"

/** Why a database is held: a change that was not finished, or a record of one that cannot be read. */
export type RecoveryHold = "unfinished" | "unreadable"

interface RecoveryHoldState {
  vault: string | null
  issues: RecoveryIssue[]
}

const useRecoveryHoldStore = create<RecoveryHoldState>(() => ({ vault: null, issues: [] }))

/** The vault and opening the list was last asked for, so that many views ask once. */
let asked = ""

/** The waits before a list that could not be read is asked for again; then it is left alone. */
const RETRY_DELAYS_MS = [1_000, 5_000, 30_000]

/** The refusal lines under the tree whose reason is a hold. */
const HOLD_LINES = new Set(
  ["moveHeld", "deleteHeld", "layerHeld"].map((key) => `notices.tree.${key}`),
)

const blocks = (issues: RecoveryIssue[]) => issues.some((issue) => issue.kind === "blocking")

function holdIn(issues: RecoveryIssue[], databaseId: string): RecoveryHold | null {
  const holding = issues.filter(
    (issue) =>
      issue.kind === "blocking" && (issue.allDatabases || issue.databaseIds.includes(databaseId)),
  )
  if (holding.length === 0) return null
  return holding.some((issue) => issue.unreadable) ? "unreadable" : "unfinished"
}

/** Takes a list the core just returned (a retry, the Archive panel). */
export function applyRecoveryIssues(vault: string, issues: RecoveryIssue[]): void {
  const before = useRecoveryHoldStore.getState()
  useRecoveryHoldStore.setState({ vault, issues })
  // The line does not name its database, so it goes when nothing is held any more.
  if (before.vault !== vault || !blocks(before.issues) || blocks(issues)) return
  const { message, dismiss } = useTreeMessageStore.getState()
  if (message?.lineKey && HOLD_LINES.has(message.lineKey)) dismiss()
}

/** Whether the core answered. */
async function refreshRecoveryHold(vault: string): Promise<boolean> {
  try {
    const issues = await listRecoveryIssues(vault)
    if (useVaultStore.getState().vault === vault) applyRecoveryIssues(vault, issues)
    return true
  } catch (error) {
    // The core still refuses the writes; only the warning beforehand is missing.
    logger.warn("database.recovery_hold_failed", { errorType: errorType(error) })
    return false
  }
}

/** The first list of an opening: asked again a few times, unless the vault was left meanwhile. */
async function askRecoveryList(vault: string, key: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    if (await refreshRecoveryHold(vault)) return
    if (attempt === RETRY_DELAYS_MS.length) break
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]))
    if (asked !== key || useVaultStore.getState().vault !== vault) break
  }
  // Not answered: the next view that opens asks again.
  if (asked === key) asked = ""
}

export function recoveryHoldOf(databaseId: string): RecoveryHold | null {
  return holdIn(useRecoveryHoldStore.getState().issues, databaseId)
}

export function resetRecoveryHold(): void {
  asked = ""
  useRecoveryHoldStore.setState({ vault: null, issues: [] })
}

onRecoveryRefusal(() => {
  const vault = useVaultStore.getState().vault
  if (vault) void refreshRecoveryHold(vault)
})

/** Reads the list once for each opening of a vault, and again on return to a window that holds. */
function useRecoveryList(wanted: boolean, held: boolean): void {
  const vault = useVaultStore((state) => state.vault)
  const generation = useDatabaseStore((state) => state.vaultGeneration)
  React.useEffect(() => {
    if (!vault || !wanted) return
    const key = `${vault}\u0000${generation}`
    if (asked === key) return
    asked = key
    void askRecoveryList(vault, key)
  }, [generation, vault, wanted])
  // Another window may have recovered it: a held database is looked at again on return.
  React.useEffect(() => {
    if (!held || !vault) return
    const look = () => void refreshRecoveryHold(vault)
    window.addEventListener("focus", look)
    return () => window.removeEventListener("focus", look)
  }, [held, vault])
}

/** The hold on one database, or `null`. */
export function useRecoveryHold(databaseId: string | null | undefined): RecoveryHold | null {
  const vault = useVaultStore((state) => state.vault)
  const hold = useRecoveryHoldStore((state) =>
    databaseId && state.vault === vault ? holdIn(state.issues, databaseId) : null,
  )
  useRecoveryList(Boolean(databaseId), hold !== null)
  return hold
}

/** The folder a tree item moves as: its own, or the bundle of a note that has one. */
function itemRoot(item: TreeItem): string {
  const path = item.path.replace(/\\/g, "/").replace(/\/+$/, "")
  if (item.type !== "file") return path
  const parts = path.split("/")
  const name = parts[parts.length - 1]?.replace(/\.[^.]+$/, "")
  return parts[parts.length - 2] === name ? parts.slice(0, -1).join("/") : path
}

const within = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`)

/** The folders of the held databases: the database's own item, or the note it is attached to. */
function heldFolders(
  items: TreeItem[],
  databases: DatabaseSummary[],
  issues: RecoveryIssue[],
): string[] {
  const ids = new Set(
    databases
      .filter((database) => holdIn(issues, database.databaseId))
      .flatMap((database) => [database.databaseId, database.attachedNoteId ?? database.databaseId]),
  )
  if (ids.size === 0) return []
  const folders: string[] = []
  const visit = (list: TreeItem[]) => {
    for (const item of list) {
      if (ids.has(item.id)) folders.push(itemRoot(item))
      if (item.children) visit(item.children)
    }
  }
  visit(items)
  return folders
}

const NO_ISSUES: RecoveryIssue[] = []

/**
 * Which tree items the core will not rename, move, archive or delete: those of a held database, what
 * is in it and the folders around it (crates/amby-core database/recovery_scope.rs, `StructuralGuard`).
 */
export function useHeldTreeItems(items: TreeItem[]): (item: TreeItem) => boolean {
  const vault = useVaultStore((state) => state.vault)
  const databases = useDatabaseStore((state) => state.databases)
  const issues = useRecoveryHoldStore((state) => (state.vault === vault ? state.issues : NO_ISSUES))
  const folders = React.useMemo(
    () => heldFolders(items, databases, issues),
    [databases, issues, items],
  )
  useRecoveryList(databases.length > 0, folders.length > 0)
  return React.useCallback(
    (item: TreeItem) => {
      if (folders.length === 0) return false
      const root = itemRoot(item)
      return folders.some((folder) => within(root, folder) || within(folder, root))
    },
    [folders],
  )
}
