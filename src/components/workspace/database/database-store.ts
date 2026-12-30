import { create } from "zustand"
import type {
  DatabaseDiagnostic,
  DatabaseModuleState,
  DatabaseRow,
  DatabaseQueryRequest,
  DatabaseSummary,
  ProjectionVersion,
} from "@/lib/storage"

type DatabaseCatalogStatus = "idle" | "loading" | "ready" | "disabled" | "error"
export type DatabaseHostKind = "tab" | "layer" | "block"

export interface DatabaseHostSession {
  key: string
  kind: DatabaseHostKind
  databaseId: string
  viewId: string | null
  status: "idle" | "loading" | "ready" | "error"
  /** Invalidation generation represented by the rows in this session. */
  loadedInvalidationSeq: number
  /** Replay this query without a projection before exporting the loaded rows. */
  projectedQuery?: DatabaseQueryRequest
  rows: DatabaseRow[]
  projection: ProjectionVersion | null
  diagnostics: DatabaseDiagnostic[]
  error: string | null
  /** The failure in `error` says that the database or view is gone. Read only with status "error". */
  errorIsNotFound?: boolean
  nextCursor: string | null
  totalCount: number | null
}

interface DatabaseViewRequest {
  databaseId: string
  viewId: string
}

export interface DatabaseStoreState {
  vaultGeneration: number | null
  runtime: DatabaseModuleState | null
  catalogStatus: DatabaseCatalogStatus
  databases: DatabaseSummary[]
  diagnostics: DatabaseDiagnostic[]
  error: string | null
  invalidationSeq: number
  hosts: Record<string, DatabaseHostSession>
  requestedView: DatabaseViewRequest | null
  /** Note ID currently open in a database side/center peek so right panels inspect it. */
  activePeekNoteId: string | null
  setActivePeekNoteId: (noteId: string | null) => void
  requestView: (databaseId: string, viewId: string) => void
  clearRequestedView: (request: DatabaseViewRequest) => void
  reset: (vaultGeneration: number | null) => void
  setRuntime: (runtime: DatabaseModuleState | null) => void
  setCatalogLoading: () => void
  setCatalog: (databases: DatabaseSummary[], diagnostics?: DatabaseDiagnostic[]) => void
  setCatalogError: (error: string) => void
  setCatalogDisabled: () => void
  invalidateHosts: () => void
  setHost: (session: DatabaseHostSession) => void
  touchHost: (key: string) => void
}

export function databaseHostKey(
  kind: DatabaseHostKind,
  databaseId: string,
  viewId: string | null = null,
  hostId: string | null = null,
  queryIdentity = "",
): string {
  return `${kind}:${hostId ?? "default"}:${databaseId}:${viewId ?? "default"}:${queryIdentity}`
}

export function emptyDatabaseHost(
  kind: DatabaseHostKind,
  databaseId: string,
  viewId: string | null = null,
  hostId: string | null = null,
  loadedInvalidationSeq = 0,
  queryIdentity = "",
): DatabaseHostSession {
  return {
    key: databaseHostKey(kind, databaseId, viewId, hostId, queryIdentity),
    kind,
    databaseId,
    viewId,
    status: "idle",
    loadedInvalidationSeq,
    rows: [],
    projection: null,
    diagnostics: [],
    error: null,
    nextCursor: null,
    totalCount: null,
  }
}

const MAX_CACHED_HOSTS = 16

function pruneHosts(
  hosts: Record<string, DatabaseHostSession>,
  newSession: DatabaseHostSession,
  maxHosts = MAX_CACHED_HOSTS,
): Record<string, DatabaseHostSession> {
  if (hosts[newSession.key]) {
    const nextHosts = { ...hosts }
    delete nextHosts[newSession.key]
    nextHosts[newSession.key] = newSession
    return nextHosts
  }
  const keys = Object.keys(hosts)
  if (keys.length < maxHosts) {
    return { ...hosts, [newSession.key]: newSession }
  }

  // Find candidate keys to evict (least recently used non-loading host first)
  const evictable = keys.filter((k) => hosts[k].status !== "loading")
  const toEvict = evictable.length > 0 ? evictable[0] : keys[0]

  const nextHosts = { ...hosts }
  delete nextHosts[toEvict]
  nextHosts[newSession.key] = newSession
  return nextHosts
}

export const useDatabaseStore = create<DatabaseStoreState>((set) => ({
  vaultGeneration: null,
  runtime: null,
  catalogStatus: "idle",
  databases: [],
  diagnostics: [],
  error: null,
  invalidationSeq: 0,
  hosts: {},
  requestedView: null,
  activePeekNoteId: null,
  setActivePeekNoteId: (activePeekNoteId) => set({ activePeekNoteId }),
  requestView: (databaseId, viewId) => set({ requestedView: { databaseId, viewId } }),
  clearRequestedView: (request) =>
    set((state) => (state.requestedView === request ? { requestedView: null } : {})),
  reset: (vaultGeneration) =>
    set({
      vaultGeneration,
      runtime: null,
      catalogStatus: "idle",
      databases: [],
      diagnostics: [],
      error: null,
      invalidationSeq: 0,
      hosts: {},
      requestedView: null,
      activePeekNoteId: null,
    }),
  setRuntime: (runtime) => set({ runtime }),
  setCatalogLoading: () => set({ catalogStatus: "loading", error: null }),
  setCatalog: (databases, diagnostics = []) =>
    set({ catalogStatus: "ready", databases, diagnostics, error: null }),
  setCatalogError: (error) => set({ catalogStatus: "error", error }),
  setCatalogDisabled: () =>
    set({ catalogStatus: "disabled", databases: [], diagnostics: [], error: null }),
  invalidateHosts: () => set((state) => ({ invalidationSeq: state.invalidationSeq + 1 })),
  setHost: (session) => set((state) => ({ hosts: pruneHosts(state.hosts, session) })),
  touchHost: (key) =>
    set((state) => {
      const existing = state.hosts[key]
      if (!existing) return state
      const keys = Object.keys(state.hosts)
      if (keys[keys.length - 1] === key) return state
      const nextHosts = { ...state.hosts }
      delete nextHosts[key]
      nextHosts[key] = existing
      return { hosts: nextHosts }
    }),
}))
