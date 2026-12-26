// Which databases an unfinished recovery holds (crates/amby-core database/recovery_scope.rs). The core
// refuses their writes; the interface reads the same list the Archive panel shows and makes them
// read-only, by database ID. Nothing here is stored in the vault.

import * as React from "react"
import { create } from "zustand"
import { errorType, logger } from "@/lib/logger"
import { listRecoveryIssues, type RecoveryIssue } from "@/lib/storage"
import { onRecoveryRefusal } from "@/lib/storage/database-port"
import { useVaultStore } from "../use-vault-store"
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
  useRecoveryHoldStore.setState({ vault, issues })
}

export async function refreshRecoveryHold(vault: string): Promise<void> {
  try {
    const issues = await listRecoveryIssues(vault)
    if (useVaultStore.getState().vault === vault) applyRecoveryIssues(vault, issues)
  } catch (error) {
    // The core still refuses the writes; only the warning beforehand is missing.
    logger.warn("database.recovery_hold_failed", { errorType: errorType(error) })
  }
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

/** The hold on one database, or `null`. Reads the list once for each opening of a vault. */
export function useRecoveryHold(databaseId: string | null | undefined): RecoveryHold | null {
  const vault = useVaultStore((state) => state.vault)
  const generation = useDatabaseStore((state) => state.vaultGeneration)
  const hold = useRecoveryHoldStore((state) =>
    databaseId && state.vault === vault ? holdIn(state.issues, databaseId) : null,
  )
  React.useEffect(() => {
    if (!vault || !databaseId) return
    const key = `${vault}\u0000${generation}`
    if (asked === key) return
    asked = key
    void refreshRecoveryHold(vault)
  }, [databaseId, generation, vault])
  // Another window may have recovered it: a held database is looked at again on return.
  React.useEffect(() => {
    if (!hold || !vault) return
    const look = () => void refreshRecoveryHold(vault)
    window.addEventListener("focus", look)
    return () => window.removeEventListener("focus", look)
  }, [hold, vault])
  return hold
}
