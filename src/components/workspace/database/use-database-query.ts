import * as React from "react"
import * as storage from "@/lib/storage"
import {
  databaseHostKey,
  emptyDatabaseHost,
  useDatabaseStore,
  type DatabaseHostKind,
} from "./database-store"
import { reportOperationError } from "@/lib/operation-errors"

const DEFAULT_PAGE_SIZE = 100

function messageOf(error: unknown): string {
  return reportOperationError(error)
}

function isStaleCursor(error: unknown): boolean {
  return (
    error instanceof storage.DatabaseOperationError &&
    (error.code === "staleCursor" || error.reason === "stale_cursor")
  )
}

interface UseDatabaseQueryOptions {
  databaseId: string
  vaultGeneration: number | null
  enabled: boolean
  viewId?: string | null
  hostKind?: DatabaseHostKind
  hostId?: string | null
  search?: string
  /** The view's saved filter and sorts, applied on top of the search. */
  filter?: storage.DatabaseFilterNode
  sorts?: storage.DatabaseSortSpec[]
  /** Rows placed by hand, first and in this order; only for a view without sorts. */
  manualOrder?: string[]
  propertyIds?: string[]
  /** The page the view is shown on, for `@currentPage` filters. */
  contextPageId?: string
}

// Module-level map of in-flight query promises to prevent duplicate requests
// and prevent React StrictMode or fast re-renders from abandoning active queries.
const inFlightQueries = new Map<string, Promise<void>>()
const querySequences = new Map<string, number>()

export function clearInFlightQueries() {
  inFlightQueries.clear()
  querySequences.clear()
}

export const _clearInFlightQueriesForTesting = clearInFlightQueries

export function useDatabaseQuery({
  databaseId,
  vaultGeneration,
  enabled,
  viewId = null,
  hostKind = "tab",
  hostId = null,
  search = "",
  filter,
  sorts,
  manualOrder,
  propertyIds: requestedPropertyIds,
  contextPageId,
}: UseDatabaseQueryOptions) {
  // The same set in another order is the same query: one cache entry and one cursor shape.
  const propertyIdsKey = requestedPropertyIds
    ? JSON.stringify([...new Set(requestedPropertyIds)].sort())
    : undefined
  const propertyIds = React.useMemo(
    () => (propertyIdsKey === undefined ? undefined : (JSON.parse(propertyIdsKey) as string[])),
    [propertyIdsKey],
  )
  const queryIdentity = React.useMemo(() => {
    return JSON.stringify({
      q: search.trim(),
      s: sorts ?? [],
      f: filter ?? null,
      c: contextPageId ?? null,
      m: manualOrder ?? [],
      p: propertyIds,
    })
  }, [contextPageId, filter, manualOrder, propertyIds, search, sorts])

  const key = React.useMemo(
    () => databaseHostKey(hostKind, databaseId, viewId, hostId, queryIdentity),
    [databaseId, hostId, hostKind, queryIdentity, viewId],
  )
  const host = useDatabaseStore((state) => state.hosts[key])
  const runtime = useDatabaseStore((state) => state.runtime)
  const invalidationSeq = useDatabaseStore((state) => state.invalidationSeq)
  const setHost = useDatabaseStore((state) => state.setHost)

  const loadPage = React.useCallback(
    async (cursor: string | null, append: boolean) => {
      if (!enabled || vaultGeneration === null) return

      const inFlightKey = `${vaultGeneration}:${key}:${cursor ?? "initial"}`
      const existingInFlight = inFlightQueries.get(inFlightKey)
      if (existingInFlight) {
        return existingInFlight
      }

      const requestSeq = (querySequences.get(key) ?? 0) + 1
      querySequences.set(key, requestSeq)

      const currentInvalidationSeq = useDatabaseStore.getState().invalidationSeq
      const current =
        useDatabaseStore.getState().hosts[key] ??
        emptyDatabaseHost(
          hostKind,
          databaseId,
          viewId,
          hostId,
          currentInvalidationSeq,
          queryIdentity,
        )

      setHost({ ...current, status: "loading", error: null })

      const promise = (async () => {
        let shouldResetCursor = false
        try {
          const request: storage.DatabaseQueryRequest = {
            expectedGeneration: vaultGeneration,
            databaseId,
            search: search.trim() || undefined,
            sorts: sorts?.length ? sorts : undefined,
            filter,
            manualOrder,
            propertyIds,
            // The view's own filter and sorts arrive as `filter`/`sorts`, so the
            // query never depends on the projection having caught up with a save.
            source: {
              kind: "inline",
              spec: {
                sorts: [
                  {
                    field: { kind: "system", field: "title" },
                    direction: "asc",
                    nulls: "last",
                  },
                ],
              },
            },
            page: { limit: DEFAULT_PAGE_SIZE, cursor: cursor ?? undefined },
            contextPageId,
          }
          const result = await storage.queryDatabase(request)

          const state = useDatabaseStore.getState()
          if (state.vaultGeneration !== vaultGeneration) {
            return
          }

          // If a newer query was scheduled for this same key, let that newer query set state
          if (querySequences.get(key) !== requestSeq) {
            return
          }

          const latest = state.hosts[key] ?? current
          const rows: storage.DatabaseRow[] = append
            ? [...latest.rows, ...result.rows]
            : result.rows
          setHost({
            ...latest,
            status: "ready",
            loadedInvalidationSeq: currentInvalidationSeq,
            rows,
            projectedQuery: request,
            projection: result.projection,
            diagnostics: result.diagnostics,
            error: null,
            nextCursor: result.nextCursor,
            totalCount: result.totalCount,
          })
        } catch (error) {
          const state = useDatabaseStore.getState()
          if (state.vaultGeneration !== vaultGeneration) return
          if (querySequences.get(key) !== requestSeq) return

          if (cursor && isStaleCursor(error)) {
            shouldResetCursor = true
            const latest = state.hosts[key] ?? current
            setHost({
              ...latest,
              status: "loading",
              rows: [],
              nextCursor: null,
              projectedQuery: undefined,
              error: null,
            })
          } else {
            const latest = state.hosts[key] ?? current
            setHost({
              ...latest,
              status: "error",
              error: messageOf(error),
              loadedInvalidationSeq: currentInvalidationSeq,
            })
          }
        } finally {
          inFlightQueries.delete(inFlightKey)
        }

        if (shouldResetCursor) {
          await loadPage(null, false)
        }
      })()

      inFlightQueries.set(inFlightKey, promise)
      return promise
    },
    [
      databaseId,
      enabled,
      hostId,
      hostKind,
      key,
      contextPageId,
      filter,
      manualOrder,
      propertyIds,
      queryIdentity,
      search,
      setHost,
      sorts,
      vaultGeneration,
      viewId,
    ],
  )

  const loadPageRef = React.useRef(loadPage)
  loadPageRef.current = loadPage

  React.useEffect(() => {
    if (!enabled || vaultGeneration === null || !runtime?.enabled) return

    const cachedHost = useDatabaseStore.getState().hosts[key]
    if (cachedHost?.status === "loading") return

    // Reuse cached session when generation and invalidation match and query has already settled (ready or error)
    if (
      cachedHost?.loadedInvalidationSeq === invalidationSeq &&
      (cachedHost.status === "ready" || cachedHost.status === "error")
    ) {
      return
    }

    void loadPageRef.current(null, false)
  }, [enabled, invalidationSeq, key, runtime?.enabled, vaultGeneration])

  React.useEffect(() => {
    if (!enabled || vaultGeneration === null || !runtime?.enabled) return
    // A settled host may still need the invalidation that arrived during its query.
    if (
      host &&
      (host.status === "ready" || host.status === "error") &&
      host.loadedInvalidationSeq < invalidationSeq
    ) {
      void loadPageRef.current(null, false)
    }
  }, [enabled, host, invalidationSeq, runtime?.enabled, vaultGeneration])

  const loadNextPage = React.useCallback(async () => {
    const latest = useDatabaseStore.getState().hosts[key]
    if (!latest || latest.status === "loading" || !latest.nextCursor || vaultGeneration === null) {
      return
    }
    const inFlightKey = `${vaultGeneration}:${key}:${latest.nextCursor}`
    if (inFlightQueries.has(inFlightKey)) return
    await loadPage(latest.nextCursor, true)
  }, [key, loadPage, vaultGeneration])

  const retry = React.useCallback(async () => {
    const currentHost = useDatabaseStore.getState().hosts[key]
    if (currentHost?.error?.includes("not found")) {
      try {
        await storage.rebuildDatabaseProjection()
      } catch {
        // ignore projection rebuild errors and let loadPage surface query error
      }
    }
    await loadPage(null, false)
  }, [key, loadPage])

  return {
    host,
    loadNextPage,
    retry,
  }
}
