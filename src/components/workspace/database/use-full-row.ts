import * as React from "react"
import { queryDatabase, type DatabaseRow } from "@/lib/storage"
import { applyCellValue } from "./database-cell-value"
import { useDatabaseStore } from "./database-store"

export type FullRowStatus = "ready" | "loading" | "error"

/**
 * The row with every value, safe to show and edit. A row of a projected query carries only
 * some values, so it is reloaded alone (matched by its path, no `propertyIds`) and accepted
 * only when the note and the revision are the ones the caller holds. While it loads, and
 * after a mismatch or failure, no row is returned: empty values would invite an edit that
 * overwrites the real ones. A newer revision keeps the values already shown until it arrives.
 */
export function useFullRow(row: DatabaseRow, projected: boolean, databaseId: string) {
  const vaultGeneration = useDatabaseStore((state) => state.vaultGeneration)
  const [full, setFull] = React.useState<DatabaseRow | null>(null)
  const [failed, setFailed] = React.useState(false)
  const { noteId, relativePath, rowRevision } = row

  React.useEffect(() => {
    if (!projected || vaultGeneration === null) return undefined
    let cancelled = false
    setFailed(false)
    queryDatabase({
      expectedGeneration: vaultGeneration,
      databaseId,
      source: { kind: "inline", spec: { sorts: [] } },
      filter: {
        kind: "condition",
        field: { kind: "system", field: "path" },
        operator: "equals",
        value: JSON.stringify(relativePath),
      },
      page: { limit: 1 },
    }).then(
      (result) => {
        if (cancelled) return
        const loaded = result.rows[0]
        if (loaded && loaded.noteId === noteId && loaded.rowRevision === rowRevision) {
          setFull(loaded)
        } else {
          setFull(null)
          setFailed(true)
        }
      },
      () => {
        if (cancelled) return
        setFull(null)
        setFailed(true)
      },
    )
    return () => {
      cancelled = true
    }
  }, [databaseId, noteId, projected, relativePath, rowRevision, vaultGeneration])

  // Keeps the shown copy current after an edit, until the next revision reloads it.
  const patch = React.useCallback((propertyId: string, valueJson?: string) => {
    setFull((current) =>
      current
        ? { ...current, valuesJson: applyCellValue(current.valuesJson, propertyId, valueJson) }
        : current,
    )
  }, [])

  if (!projected) return { row, status: "ready" as FullRowStatus, patch }
  if (failed) return { row: null, status: "error" as FullRowStatus, patch }
  if (full && full.noteId === noteId) return { row: full, status: "ready" as FullRowStatus, patch }
  return { row: null, status: "loading" as FullRowStatus, patch }
}
