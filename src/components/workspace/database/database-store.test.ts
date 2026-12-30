import { beforeEach, describe, expect, it } from "vitest"
import { databaseHostKey, emptyDatabaseHost, useDatabaseStore } from "./database-store"

describe("database store lifecycle", () => {
  beforeEach(() => useDatabaseStore.getState().reset(null))

  it("clears catalog and host sessions when the vault generation changes", () => {
    const host = emptyDatabaseHost("tab", "db-1")
    useDatabaseStore.getState().setCatalog([
      {
        databaseId: "db-1",
        title: "Notes",
        icon: null,
        attachedNoteId: null,
        manifestRevision: "rev-1",
        locked: false,
        properties: [],
        views: [],
        templates: [],
        diagnostics: [],
      },
    ])
    useDatabaseStore.getState().setHost({ ...host, status: "ready" })
    useDatabaseStore.getState().reset(12)

    const state = useDatabaseStore.getState()
    expect(state.vaultGeneration).toBe(12)
    expect(state.databases).toEqual([])
    expect(state.hosts).toEqual({})
    expect(state.runtime).toBeNull()
  })

  it("keeps host sessions isolated by kind and view", () => {
    const tab = emptyDatabaseHost("tab", "db-1")
    const view = emptyDatabaseHost("tab", "db-1", "view-1")
    useDatabaseStore.getState().setHost({ ...tab, status: "ready" })
    useDatabaseStore.getState().setHost({ ...view, status: "loading" })

    const state = useDatabaseStore.getState()
    expect(state.hosts[databaseHostKey("tab", "db-1")]?.status).toBe("ready")
    expect(state.hosts[databaseHostKey("tab", "db-1", "view-1")]?.status).toBe("loading")
  })

  it("keeps two mounted hosts for the same database and view isolated", () => {
    const first = emptyDatabaseHost("layer", "db-1", "view-1", "note-1")
    const second = emptyDatabaseHost("layer", "db-1", "view-1", "note-2")
    useDatabaseStore.getState().setHost({ ...first, status: "ready" })
    useDatabaseStore.getState().setHost({ ...second, status: "error" })

    const state = useDatabaseStore.getState()
    expect(state.hosts[databaseHostKey("layer", "db-1", "view-1", "note-1")]?.status).toBe("ready")
    expect(state.hosts[databaseHostKey("layer", "db-1", "view-1", "note-2")]?.status).toBe("error")
  })

  it("increments invalidation without discarding visible host rows", () => {
    const host = emptyDatabaseHost("tab", "db-1")
    useDatabaseStore.getState().setHost({ ...host, status: "ready" })
    useDatabaseStore.getState().invalidateHosts()

    const state = useDatabaseStore.getState()
    expect(state.invalidationSeq).toBe(1)
    expect(state.hosts[host.key]?.status).toBe("ready")
  })
})

describe("database view navigation requests", () => {
  beforeEach(() => useDatabaseStore.getState().reset(null))

  it("does not clear a newer selection when an older request finishes", () => {
    useDatabaseStore.getState().requestView("db-1", "view-1")
    const first = useDatabaseStore.getState().requestedView!
    useDatabaseStore.getState().requestView("db-1", "view-2")
    useDatabaseStore.getState().clearRequestedView(first)
    expect(useDatabaseStore.getState().requestedView?.viewId).toBe("view-2")
    const second = useDatabaseStore.getState().requestedView!
    useDatabaseStore.getState().clearRequestedView(second)
    expect(useDatabaseStore.getState().requestedView).toBeNull()
  })

  it("drops pending navigation when changing vaults", () => {
    useDatabaseStore.getState().requestView("db-1", "view-1")
    useDatabaseStore.getState().reset(12)
    expect(useDatabaseStore.getState().requestedView).toBeNull()
  })
})

describe("database host cache LRU eviction", () => {
  beforeEach(() => useDatabaseStore.getState().reset(null))

  it("evicts the least recently used non-loading host when exceeding the cache limit", () => {
    const store = useDatabaseStore.getState()
    for (let i = 0; i < 16; i++) {
      store.setHost({ ...emptyDatabaseHost("tab", `db-${i}`), status: "ready" })
    }
    const firstKey = databaseHostKey("tab", "db-0")
    const secondKey = databaseHostKey("tab", "db-1")
    store.touchHost(firstKey)
    store.setHost({ ...emptyDatabaseHost("tab", "db-16"), status: "ready" })

    const hosts = useDatabaseStore.getState().hosts
    expect(hosts[firstKey]).toBeDefined()
    expect(hosts[secondKey]).toBeUndefined()
    expect(hosts[databaseHostKey("tab", "db-16")]).toBeDefined()
  })
})
