import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as storage from "@/lib/storage"
import { useDatabaseStore, type DatabaseHostSession } from "../database/database-store"
import { useAppNoticesStore } from "../notices/use-app-notices-store"
import {
  ActiveDatabaseHostRegistry,
  activeDatabaseHostScopeKey,
  exportDatabaseCsv,
  exportDatabaseSqlite,
} from "./layer-export"

const DB_ID = "01J00000000000000000001000"

const PROPERTIES: storage.DatabasePropertySummary[] = [
  {
    propertyId: "status",
    name: "Status",
    propertyType: "text",
    configJson: "{}",
    options: [],
    yamlKey: null,
  },
  {
    propertyId: "hidden",
    name: "Hidden secret",
    propertyType: "text",
    configJson: "{}",
    options: [],
    yamlKey: null,
  },
]

const DATABASE: storage.DatabaseSummary = {
  databaseId: DB_ID,
  title: "Wide Export DB",
  icon: null,
  attachedNoteId: null,
  manifestRevision: "m1",
  locked: false,
  properties: PROPERTIES,
  views: [],
  templates: [],
  diagnostics: [],
}

const FILTER: storage.DatabaseFilterNode = {
  kind: "condition",
  field: { kind: "property", propertyId: "status" },
  operator: "equals",
  value: JSON.stringify("Open"),
}

const SORTS: storage.DatabaseSortSpec[] = [
  { field: { kind: "system", field: "title" }, direction: "desc", nulls: "last" },
]

function makeRow(index: number, includeHidden = true, rev = `rev-${index}`): storage.DatabaseRow {
  const values: Record<string, unknown> = { status: { type: "text", value: "Open" } }
  if (includeHidden) values.hidden = { type: "text", value: `Secret ${index}` }
  return {
    noteId: `row-${String(index).padStart(3, "0")}`,
    title: `Record ${String(index).padStart(3, "0")}`,
    relativePath: `db/Record ${String(index).padStart(3, "0")}.md`,
    parentNoteId: null,
    depth: 0,
    categoryPath: [],
    valuesJson: JSON.stringify(values),
    rowRevision: rev,
  }
}

function makeQueryRequest(): storage.DatabaseQueryRequest {
  return {
    expectedGeneration: 1,
    databaseId: DB_ID,
    filter: FILTER,
    sorts: SORTS,
    propertyIds: ["status"],
    source: { kind: "inline", spec: { sorts: [] } },
    page: { limit: 100 },
  }
}

function makeHost(overrides: Partial<DatabaseHostSession> = {}): DatabaseHostSession {
  return {
    key: `tab:default:${DB_ID}:v1:q1`,
    kind: "tab",
    databaseId: DB_ID,
    viewId: "v1",
    status: "ready",
    loadedInvalidationSeq: 1,
    projectedQuery: makeQueryRequest(),
    rows: Array.from({ length: 100 }, (_, i) => makeRow(i + 1, false)),
    projection: { epoch: "ep-1", seq: 1 },
    diagnostics: [],
    error: null,
    nextCursor: "page-2",
    totalCount: 120,
    ...overrides,
  }
}

function makeResult(
  rows: storage.DatabaseRow[],
  nextCursor: string | null,
  overrides: Partial<storage.DatabaseQueryResult> = {},
): storage.DatabaseQueryResult {
  return {
    database: DATABASE,
    projection: { epoch: "ep-1", seq: 1 },
    rows,
    nextCursor,
    diagnostics: [],
    totalCount: 120,
    ...overrides,
  }
}

describe("layer-export database multi-page exports", () => {
  beforeEach(() => {
    useDatabaseStore.getState().reset(1)
    useDatabaseStore.getState().setCatalog([DATABASE])
    useAppNoticesStore.getState().dismiss("database-export:" + DB_ID)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    useDatabaseStore.getState().reset(null)
  })

  it("replays all 120 rows across pages with filters, sorts and hidden values for CSV and SQLite", async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => makeRow(i + 1, true))
    const page2 = Array.from({ length: 20 }, (_, i) => makeRow(i + 101, true))
    useDatabaseStore.getState().setHost(makeHost())

    const query = vi.spyOn(storage, "queryDatabase").mockImplementation(async (req) => {
      if (!req.page.cursor) return makeResult(page1, "cursor-2")
      return makeResult(page2, null)
    })
    const save = vi.spyOn(storage, "exportTextFile").mockResolvedValue(null)

    await exportDatabaseCsv(DB_ID)
    await exportDatabaseSqlite(DB_ID)

    expect(save).toHaveBeenCalledTimes(2)
    // Both exports start at page one without propertyIds and preserve filter/sorts across pages.
    expect(query).toHaveBeenCalledTimes(4)
    for (const [req] of query.mock.calls) {
      expect(req.propertyIds).toBeUndefined()
      expect(req.filter).toEqual(FILTER)
      expect(req.sorts).toEqual(SORTS)
    }
    expect(query.mock.calls[0]?.[0].page.cursor).toBeUndefined()
    expect(query.mock.calls[1]?.[0].page.cursor).toBe("cursor-2")

    const csv = save.mock.calls[0]?.[0] ?? ""
    const csvLines = csv.split("\n")
    expect(csvLines[0]).toBe("Title,Status,Hidden secret")
    expect(csvLines).toHaveLength(121)
    expect(csvLines[1]).toBe("Record 001,Open,Secret 1")
    expect(csvLines[120]).toBe("Record 120,Open,Secret 120")

    const sql = save.mock.calls[1]?.[0] ?? ""
    expect(sql).toContain('"Hidden secret" TEXT')
    expect((sql.match(/^INSERT INTO /gm) ?? []).length).toBe(120)
    expect(sql).toContain("'Record 001', 'Open', 'Secret 1'")
    expect(sql).toContain("'Record 120', 'Open', 'Secret 120'")
  })

  it("prefers the active tab host over another pane's linked block host", async () => {
    const blockHost = makeHost({
      key: `block:page-1:${DB_ID}:v-block:q1`,
      kind: "block",
      rows: [makeRow(999, false)],
      totalCount: 1,
      nextCursor: null,
      projectedQuery: {
        ...makeQueryRequest(),
        filter: {
          kind: "condition",
          field: { kind: "property", propertyId: "status" },
          operator: "equals",
          value: JSON.stringify("OtherPane"),
        },
      },
    })
    const tabHost = makeHost({
      key: `tab:default:${DB_ID}:v-tab:q1`,
      kind: "tab",
      rows: [makeRow(1, false)],
      totalCount: 1,
      nextCursor: null,
    })
    // Block host inserted first, tab host second.
    useDatabaseStore.getState().setHost(blockHost)
    useDatabaseStore.getState().setHost(tabHost)

    const query = vi
      .spyOn(storage, "queryDatabase")
      .mockResolvedValue(makeResult([makeRow(1, true)], null, { totalCount: 1 }))
    const save = vi.spyOn(storage, "exportTextFile").mockResolvedValue(null)

    await exportDatabaseCsv(DB_ID)

    expect(query).toHaveBeenCalledTimes(1)
    expect(query.mock.calls[0]?.[0].filter).toEqual(FILTER)
    expect(save.mock.calls[0]?.[0]).toContain("Record 001,Open,Secret 1")
  })

  it("uses an empty ready tab host instead of falling through to another pane's block host", async () => {
    useDatabaseStore.getState().setHost(
      makeHost({
        key: `block:page-1:${DB_ID}:v-block:q1`,
        kind: "block",
        rows: [makeRow(1, true)],
        totalCount: 1,
        nextCursor: null,
        projectedQuery: undefined,
      }),
    )
    useDatabaseStore.getState().setHost(
      makeHost({
        key: `tab:default:${DB_ID}:v-tab:q1`,
        kind: "tab",
        rows: [],
        totalCount: 0,
        nextCursor: null,
        projectedQuery: undefined,
      }),
    )
    const save = vi.spyOn(storage, "exportTextFile").mockResolvedValue(null)
    await exportDatabaseCsv(DB_ID)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0]?.[0]).toBe("Title,Status,Hidden secret")
  })

  it("refuses to emit a partial file when projection, vault generation, or revision changes", async () => {
    useDatabaseStore.getState().setHost(makeHost())
    const save = vi.spyOn(storage, "exportTextFile").mockResolvedValue(null)
    const page1 = Array.from({ length: 100 }, (_, i) => makeRow(i + 1, true))
    const page2 = Array.from({ length: 20 }, (_, i) => makeRow(i + 101, true))

    // Changed projection on page 2.
    vi.spyOn(storage, "queryDatabase")
      .mockResolvedValueOnce(makeResult(page1, "cursor-2"))
      .mockResolvedValueOnce(makeResult(page2, null, { projection: { epoch: "ep-1", seq: 2 } }))
    await exportDatabaseCsv(DB_ID)
    expect(save).not.toHaveBeenCalled()

    // Changed vault generation during page 2.
    vi.spyOn(storage, "queryDatabase").mockImplementationOnce(async () => {
      useDatabaseStore.getState().reset(2)
      return makeResult(page1, "cursor-2")
    })
    await exportDatabaseCsv(DB_ID)
    expect(save).not.toHaveBeenCalled()

    // Restore vault state and check changed row revision.
    useDatabaseStore.getState().reset(1)
    useDatabaseStore.getState().setCatalog([DATABASE])
    useDatabaseStore.getState().setHost(makeHost())
    const changed = [...page1]
    changed[0] = makeRow(1, true, "rev-changed")
    vi.spyOn(storage, "queryDatabase").mockResolvedValueOnce(makeResult(changed, "cursor-2"))
    await exportDatabaseSqlite(DB_ID)
    expect(save).not.toHaveBeenCalled()
  })

  it("refuses repeated cursor, duplicate row, incomplete totalCount, and partial unprojected host", async () => {
    const save = vi.spyOn(storage, "exportTextFile").mockResolvedValue(null)
    const page1 = Array.from({ length: 100 }, (_, i) => makeRow(i + 1, true))

    // Repeated cursor.
    useDatabaseStore.getState().setHost(makeHost())
    vi.spyOn(storage, "queryDatabase")
      .mockResolvedValueOnce(makeResult(page1, "cursor-loop"))
      .mockResolvedValueOnce(makeResult([makeRow(101, true)], "cursor-loop"))
    await exportDatabaseCsv(DB_ID)
    expect(save).not.toHaveBeenCalled()

    // Duplicate row across pages.
    vi.spyOn(storage, "queryDatabase")
      .mockResolvedValueOnce(makeResult(page1, "cursor-2"))
      .mockResolvedValueOnce(makeResult([makeRow(1, true)], null))
    await exportDatabaseCsv(DB_ID)
    expect(save).not.toHaveBeenCalled()

    // Ends early before totalCount.
    vi.spyOn(storage, "queryDatabase").mockResolvedValueOnce(makeResult(page1, null))
    await exportDatabaseSqlite(DB_ID)
    expect(save).not.toHaveBeenCalled()

    // Partial unprojected host (cannot safely replay unknown filter/sort).
    useDatabaseStore.getState().setHost(makeHost({ projectedQuery: undefined, nextCursor: "c2" }))
    await exportDatabaseCsv(DB_ID)
    expect(save).not.toHaveBeenCalled()
  })

  it("exports strictly from the requested active layer pane and refuses when missing or loading", async () => {
    const save = vi.spyOn(storage, "exportTextFile").mockResolvedValue(null)
    // Another pane's ready layer host and a ready block host are present.
    useDatabaseStore.getState().setHost(
      makeHost({
        key: `layer:other-doc:${DB_ID}:v1:q1`,
        kind: "layer",
        rows: [makeRow(99, true)],
        totalCount: 1,
        nextCursor: null,
        projectedQuery: undefined,
      }),
    )
    useDatabaseStore.getState().setHost(
      makeHost({
        key: `block:page-1:${DB_ID}:v1:q1`,
        kind: "block",
        rows: [makeRow(88, true)],
        totalCount: 1,
        nextCursor: null,
        projectedQuery: undefined,
      }),
    )

    // Active pane "doc-a" is missing: must refuse instead of exporting another pane or headers only.
    await exportDatabaseCsv(DB_ID, "Wide Export DB", { hostKind: "layer", hostId: "doc-a" })
    await exportDatabaseSqlite(DB_ID, "Wide Export DB", { hostKind: "layer", hostId: "doc-a" })
    expect(save).not.toHaveBeenCalled()

    // Active pane "doc-a" is still loading: must refuse instead of falling back.
    useDatabaseStore.getState().setHost(
      makeHost({
        key: `layer:doc-a:${DB_ID}:v1:q1`,
        kind: "layer",
        status: "loading",
        rows: [],
        totalCount: null,
        nextCursor: null,
        projectedQuery: undefined,
      }),
    )
    await exportDatabaseCsv(DB_ID, "Wide Export DB", { hostKind: "layer", hostId: "doc-a" })
    expect(save).not.toHaveBeenCalled()

    // Once active pane "doc-a" is ready (even legitimately empty), export its own result.
    useDatabaseStore.getState().setHost(
      makeHost({
        key: `layer:doc-a:${DB_ID}:v1:q1`,
        kind: "layer",
        status: "ready",
        rows: [],
        totalCount: 0,
        nextCursor: null,
        projectedQuery: undefined,
      }),
    )
    await exportDatabaseCsv(DB_ID, "Wide Export DB", { hostKind: "layer", hostId: "doc-a" })
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0]?.[0]).toBe("Title,Status,Hidden secret")
  })

  it("uses exact active hostKey so A→B→A view switching never exports cached B", async () => {
    const keyA = `layer:doc-a:${DB_ID}:view-a:q-a`
    const keyB = `layer:doc-a:${DB_ID}:view-b:q-b`
    // A was inserted first, B was inserted second (higher insertion index).
    useDatabaseStore.getState().setHost(
      makeHost({
        key: keyA,
        kind: "layer",
        rows: [makeRow(1, true)],
        totalCount: 1,
        nextCursor: null,
        projectedQuery: undefined,
      }),
    )
    useDatabaseStore.getState().setHost(
      makeHost({
        key: keyB,
        kind: "layer",
        rows: [makeRow(2, true)],
        totalCount: 1,
        nextCursor: null,
        projectedQuery: undefined,
      }),
    )

    const save = vi.spyOn(storage, "exportTextFile").mockResolvedValue(null)

    // Pane is back on A: must export A (row 1), never B (row 2).
    await exportDatabaseCsv(DB_ID, "Wide Export DB", {
      hostKind: "layer",
      hostId: "doc-a",
      hostKey: keyA,
    })
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0]?.[0]).toContain("Record 001")
    expect(save.mock.calls[0]?.[0]).not.toContain("Record 002")

    // Exact hostKey explicitly null (unmounted / cleared): must refuse instead of guessing B.
    await exportDatabaseCsv(DB_ID, "Wide Export DB", {
      hostKind: "layer",
      hostId: "doc-a",
      hostKey: null,
    })
    expect(save).toHaveBeenCalledTimes(1)
  })

  it("scopes active host keys by paneId and doc.id so two panes on the same doc stay isolated", async () => {
    const keyPaneA = `layer:doc-shared:${DB_ID}:view-a:q-a`
    const keyPaneB = `layer:doc-shared:${DB_ID}:view-b:q-b`
    useDatabaseStore.getState().setHost(
      makeHost({
        key: keyPaneA,
        kind: "layer",
        rows: [makeRow(1, true)],
        totalCount: 1,
        nextCursor: null,
        projectedQuery: undefined,
      }),
    )
    useDatabaseStore.getState().setHost(
      makeHost({
        key: keyPaneB,
        kind: "layer",
        rows: [makeRow(2, true)],
        totalCount: 1,
        nextCursor: null,
        projectedQuery: undefined,
      }),
    )

    const registry = new ActiveDatabaseHostRegistry()
    const scopeA = activeDatabaseHostScopeKey("pane-1", "doc-shared")
    const scopeB = activeDatabaseHostScopeKey("pane-2", "doc-shared")
    expect(scopeA).not.toBe(scopeB)
    expect(activeDatabaseHostScopeKey(undefined, "doc-shared")).not.toBe(scopeA)
    expect(activeDatabaseHostScopeKey("a:b", "c")).not.toBe(activeDatabaseHostScopeKey("a", "b:c"))

    const ownerA = Symbol("mount-a")
    const ownerB = Symbol("mount-b")
    registry.set(scopeA, ownerA, keyPaneA)
    registry.set(scopeB, ownerB, keyPaneB)
    expect(registry.size).toBe(2)

    const save = vi.spyOn(storage, "exportTextFile").mockResolvedValue(null)
    await exportDatabaseCsv(DB_ID, "Wide Export DB", {
      hostKind: "layer",
      hostId: "doc-shared",
      hostKey: registry.get(scopeA),
    })
    await exportDatabaseCsv(DB_ID, "Wide Export DB", {
      hostKind: "layer",
      hostId: "doc-shared",
      hostKey: registry.get(scopeB),
    })
    expect(save).toHaveBeenCalledTimes(2)
    expect(save.mock.calls[0]?.[0]).toContain("Record 001")
    expect(save.mock.calls[0]?.[0]).not.toContain("Record 002")
    expect(save.mock.calls[1]?.[0]).toContain("Record 002")
    expect(save.mock.calls[1]?.[0]).not.toContain("Record 001")

    // Unmounting pane B clears only pane B; pane A stays active.
    registry.set(scopeB, ownerB, null)
    expect(registry.get(scopeB)).toBeNull()
    expect(registry.get(scopeA)).toBe(keyPaneA)
    expect(registry.size).toBe(1)

    // Overlapping mount on pane A: stale cleanup from old owner must not clear the newer mount.
    const ownerANext = Symbol("mount-a-next")
    registry.set(scopeA, ownerANext, keyPaneB)
    registry.set(scopeA, ownerA, null)
    expect(registry.get(scopeA)).toBe(keyPaneB)

    // Final unmount leaves zero retained entries.
    registry.set(scopeA, ownerANext, null)
    expect(registry.size).toBe(0)
  })
})
