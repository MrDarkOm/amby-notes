import * as React from "react"
import {
  aggregateDatabase,
  queryDatabase,
  type DatabaseFilterNode,
  type DatabaseOptionSummary,
  type DatabaseRow,
  type DatabaseSortSpec,
} from "@/lib/storage"
import { useDatabaseStore } from "./database-store"
import { safeOptionColor } from "./value-format"
import { EMPTY_BOARD_LANE, moveRowToBoardLane } from "./layouts/board-model"
import { reportOperationError } from "@/lib/operation-errors"
import { isStaleCursor } from "./is-stale-cursor"

const LANE_PAGE_SIZE = 50
const MAX_GROUPS = 256
const LANE_QUERY_CONCURRENCY = 6

/** Runs at most `limit` tasks at once; the others wait their turn. */
function createQueryLimit(limit: number) {
  let active = 0
  const waiting: Array<() => void> = []
  return async <T>(task: () => Promise<T>): Promise<T> => {
    while (active >= limit) await new Promise<void>((resolve) => waiting.push(resolve))
    active += 1
    try {
      return await task()
    } finally {
      active -= 1
      waiting.shift()?.()
    }
  }
}

export interface BoardLaneState {
  key: string
  /** Option name; `null` for the no-value lane and for options missing from the schema. */
  label: string | null
  color: string | null
  rows: DatabaseRow[]
  /** Rows matching the view filter and search, not only the loaded ones. */
  count: number
  hasMore: boolean
  status: "loading" | "ready" | "loadingMore" | "error"
  error: string | null
}

export interface UseBoardLanesOptions {
  databaseId: string
  /** The Select/Status property the board groups by; `null` disables the hook. */
  groupPropertyId: string | null
  options: DatabaseOptionSummary[]
  /** False for a Status: it is never empty, so the board has no "No value" lane. */
  noValueLane?: boolean
  filter?: DatabaseFilterNode
  sorts?: DatabaseSortSpec[]
  search?: string
  /** The page the board is shown on, for `@currentPage` filters. */
  contextPageId?: string
  enabled: boolean
}

interface LaneData {
  rows: DatabaseRow[]
  cursor: string | null
  status: BoardLaneState["status"]
  error: string | null
}

function laneCondition(propertyId: string, key: string): DatabaseFilterNode {
  const field = { kind: "property" as const, propertyId }
  return key === EMPTY_BOARD_LANE
    ? { kind: "condition", field, operator: "isEmpty" }
    : { kind: "condition", field, operator: "equals", value: JSON.stringify(key) }
}

function withLane(
  filter: DatabaseFilterNode | undefined,
  propertyId: string,
  key: string,
): DatabaseFilterNode {
  const lane = laneCondition(propertyId, key)
  return filter ? { kind: "group", operator: "and", children: [filter, lane] } : lane
}

const message = (error: unknown) => reportOperationError(error)

/**
 * Board data that does not depend on which rows happen to be loaded: group
 * counts come from one aggregate over the whole view, and every lane pages its
 * own rows. Lanes follow the property's options, then values of removed options,
 * then the no-value lane.
 */
export function useBoardLanes({
  databaseId,
  groupPropertyId,
  options,
  noValueLane = true,
  filter,
  sorts,
  search = "",
  contextPageId,
  enabled,
}: UseBoardLanesOptions) {
  const generation = useDatabaseStore((state) => state.vaultGeneration)
  const invalidationSeq = useDatabaseStore((state) => state.invalidationSeq)
  // Lane keys are option ids and stored values, so they live in Maps, not plain objects.
  const [counts, setCounts] = React.useState<Map<string, number>>(() => new Map())
  const [data, setData] = React.useState<Map<string, LaneData>>(() => new Map())
  const [status, setStatus] = React.useState<"idle" | "loading" | "ready" | "error">("idle")
  const [error, setError] = React.useState<string | null>(null)
  const [retryTick, setRetryTick] = React.useState(0)
  const token = React.useRef(0)
  // One limit for first pages and further pages, kept across reloads: queries of a replaced
  // load are still running and count against it.
  const [limitQueries] = React.useState(() => createQueryLimit(LANE_QUERY_CONCURRENCY))
  const stateRef = React.useRef({ counts, data })
  stateRef.current = { counts, data }
  const trimmedSearch = search.trim()
  const identity = JSON.stringify({
    filter: filter ?? null,
    sorts: sorts ?? [],
    q: trimmedSearch,
    c: contextPageId ?? null,
  })

  const querySorts = React.useCallback(
    () => (sorts?.length ? sorts : undefined),
    // `identity` already stands for the sorts' content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [identity],
  )

  const fetchLane = React.useCallback(
    (propertyId: string, generationValue: number, key: string, cursor: string | null) =>
      queryDatabase({
        expectedGeneration: generationValue,
        databaseId,
        search: trimmedSearch || undefined,
        sorts: querySorts(),
        filter: withLane(filter, propertyId, key),
        source: {
          kind: "inline",
          spec: {
            sorts: [{ field: { kind: "system", field: "title" }, direction: "asc", nulls: "last" }],
          },
        },
        page: { limit: LANE_PAGE_SIZE, cursor: cursor ?? undefined },
        contextPageId,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [contextPageId, databaseId, identity, querySorts, trimmedSearch],
  )

  React.useEffect(() => {
    if (!enabled || !groupPropertyId || generation === null) return
    const mine = ++token.current
    setStatus("loading")
    setError(null)
    void (async () => {
      try {
        const aggregate = await aggregateDatabase({
          expectedGeneration: generation,
          databaseId,
          source: { kind: "inline", spec: { filter, sorts: [] } },
          category: { kind: "property", propertyId: groupPropertyId },
          aggregation: "count",
          search: trimmedSearch || undefined,
          limit: MAX_GROUPS,
          contextPageId,
        })
        if (mine !== token.current) return
        const nextCounts = new Map<string, number>()
        for (const group of aggregate.groups) nextCounts.set(group.key, group.count)
        const keys = new Set([...options.map((option) => option.optionId), ...nextCounts.keys()])
        if (noValueLane) keys.add(EMPTY_BOARD_LANE)
        const keyList = [...keys]
        const loaded: Array<[string, LaneData]> = new Array(keyList.length)
        let nextIndex = 0
        const workerCount = Math.min(LANE_QUERY_CONCURRENCY, keyList.length)
        await Promise.all(
          Array.from({ length: workerCount }, async () => {
            while (nextIndex < keyList.length && mine === token.current) {
              const index = nextIndex++
              const key = keyList[index]
              if (!nextCounts.get(key)) {
                loaded[index] = [key, { rows: [], cursor: null, status: "ready", error: null }]
                continue
              }
              try {
                const page = await limitQueries(async () =>
                  // Replaced while it waited for its turn: nothing is asked any more.
                  mine === token.current ? fetchLane(groupPropertyId, generation, key, null) : null,
                )
                if (!page) return
                loaded[index] = [
                  key,
                  { rows: page.rows, cursor: page.nextCursor, status: "ready", error: null },
                ]
              } catch (failure) {
                loaded[index] = [
                  key,
                  { rows: [], cursor: null, status: "error", error: message(failure) },
                ]
              }
            }
          }),
        )
        if (mine !== token.current) return
        setCounts(nextCounts)
        setData(new Map(loaded))
        setStatus("ready")
      } catch (failure) {
        if (mine !== token.current) return
        setCounts(new Map())
        setData(new Map())
        setError(message(failure))
        setStatus("error")
      }
    })()
    // Options are part of the schema revision; a changed list reloads the lanes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    enabled,
    generation,
    databaseId,
    groupPropertyId,
    identity,
    invalidationSeq,
    retryTick,
    options,
  ])

  const loadMore = React.useCallback(
    (key: string) => {
      const lane = stateRef.current.data.get(key)
      if (!enabled || !groupPropertyId || generation === null) return
      if (!lane || !lane.cursor || lane.status !== "ready") return
      const mine = token.current
      setData((current) => new Map(current).set(key, { ...lane, status: "loadingMore" }))
      const cursor = lane.cursor
      limitQueries(async () =>
        mine === token.current ? fetchLane(groupPropertyId, generation, key, cursor) : null,
      ).then(
        (page) => {
          if (!page || mine !== token.current) return
          setData((current) => {
            const previous = current.get(key) ?? lane
            const known = new Set(previous.rows.map((row) => row.noteId))
            return new Map(current).set(key, {
              rows: [...previous.rows, ...page.rows.filter((row) => !known.has(row.noteId))],
              cursor: page.nextCursor,
              status: "ready",
              error: null,
            })
          })
        },
        (failure) => {
          if (mine !== token.current) return
          if (isStaleCursor(failure)) {
            setData(new Map())
            setCounts(new Map())
            setRetryTick((tick) => tick + 1)
            return
          }
          setData((current) =>
            new Map(current).set(key, {
              ...(current.get(key) ?? lane),
              status: "error",
              error: message(failure),
            }),
          )
        },
      )
    },
    [enabled, fetchLane, generation, groupPropertyId, limitQueries],
  )

  /** Moves a card between lanes right away; the caller persists and reloads on failure. */
  const moveLocally = React.useCallback(
    (row: DatabaseRow, fromKey: string, toKey: string) => {
      if (!groupPropertyId || fromKey === toKey) return
      const field = { kind: "property" as const, propertyId: groupPropertyId }
      const [moved] = moveRowToBoardLane([row], row.noteId, field, toKey)
      setData((current) => {
        const from = current.get(fromKey)
        const to = current.get(toKey)
        if (!from || !to) return current
        return new Map(current)
          .set(fromKey, {
            ...from,
            rows: from.rows.filter((candidate) => candidate.noteId !== row.noteId),
          })
          .set(toKey, {
            ...to,
            rows: [moved, ...to.rows.filter((candidate) => candidate.noteId !== row.noteId)],
          })
      })
      setCounts((current) =>
        new Map(current)
          .set(fromKey, Math.max(0, (current.get(fromKey) ?? 1) - 1))
          .set(toKey, (current.get(toKey) ?? 0) + 1),
      )
    },
    [groupPropertyId],
  )

  const lanes = React.useMemo<BoardLaneState[]>(() => {
    const known = new Set(options.map((option) => option.optionId))
    const extra = [...data.keys()].filter((key) => key !== EMPTY_BOARD_LANE && !known.has(key))
    const describe = (key: string): Pick<BoardLaneState, "label" | "color"> => {
      const option = options.find((candidate) => candidate.optionId === key)
      return { label: option?.name ?? null, color: option ? safeOptionColor(option.color) : null }
    }
    const keys = [...options.map((option) => option.optionId), ...extra]
    // Never hide rows: a stored empty value on a Status (a file edited elsewhere is read as the
    // default by the backend, so this is only a guard) still gets its column.
    if (noValueLane || (counts.get(EMPTY_BOARD_LANE) ?? 0) > 0) keys.push(EMPTY_BOARD_LANE)
    return keys.map((key) => {
      const lane = data.get(key)
      return {
        key,
        ...describe(key),
        rows: lane?.rows ?? [],
        count: counts.get(key) ?? 0,
        hasMore: Boolean(lane?.cursor),
        status: lane?.status ?? "loading",
        error: lane?.error ?? null,
      }
    })
  }, [counts, data, noValueLane, options])

  return {
    lanes,
    status,
    error,
    loadMore,
    moveLocally,
    reload: () => setRetryTick((tick) => tick + 1),
  }
}
