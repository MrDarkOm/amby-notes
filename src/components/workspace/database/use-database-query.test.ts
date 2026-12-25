// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useDatabaseQuery, _clearInFlightQueriesForTesting } from "./use-database-query"
import { useDatabaseStore } from "./database-store"
import i18n from "@/lib/i18n"
import * as storage from "@/lib/storage"
import { databaseFailure } from "@/lib/test-utils/errors"
import { exportDatabaseCsv } from "../editor/layer-export"

describe("useDatabaseQuery", () => {
  beforeEach(() => {
    _clearInFlightQueriesForTesting()
    useDatabaseStore.getState().reset(1)
    useDatabaseStore.getState().setRuntime({
      enabled: true,
      vaultGeneration: 1,
      projection: null,
    })
    useDatabaseStore.getState().setCatalog([
      {
        databaseId: "db-1",
        title: "Test DB",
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
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    useDatabaseStore.getState().reset(null)
    _clearInFlightQueriesForTesting()
  })

  it("separates in-flight full, metadata-only and visible-column pages", () => {
    const query = vi.spyOn(storage, "queryDatabase").mockImplementation(() => new Promise(() => {}))
    const { rerender } = renderHook(
      (propertyIds: string[] | undefined) =>
        useDatabaseQuery({ databaseId: "db-1", vaultGeneration: 1, enabled: true, propertyIds }),
      { initialProps: undefined as string[] | undefined },
    )
    rerender([])
    rerender(["status"])
    rerender(["status"])
    rerender(["status", "due"])
    expect(query.mock.calls.map(([request]) => request.propertyIds)).toEqual([
      undefined,
      [],
      ["status"],
      ["due", "status"],
    ])
  })

  it("shares one cache entry and one request between reordered and repeated property IDs", () => {
    const query = vi.spyOn(storage, "queryDatabase").mockImplementation(() => new Promise(() => {}))
    const { rerender } = renderHook(
      (propertyIds: string[] | undefined) =>
        useDatabaseQuery({ databaseId: "db-1", vaultGeneration: 1, enabled: true, propertyIds }),
      { initialProps: ["status", "due"] as string[] | undefined },
    )
    rerender(["due", "status"])
    rerender(["due", "status", "due"])
    expect(query).toHaveBeenCalledTimes(1)
    expect(query.mock.calls[0][0].propertyIds).toEqual(["due", "status"])
    expect(Object.keys(useDatabaseStore.getState().hosts)).toHaveLength(1)
  })

  it("keeps the projected query on the host so a workspace export replays full rows", async () => {
    const projected = { noteId: "n1", rowRevision: "r1", title: "A", relativePath: "A.md" }
    const page = (valuesJson: string) =>
      ({
        rows: [{ ...projected, parentNoteId: null, depth: 0, categoryPath: [], valuesJson }],
        nextCursor: null,
        totalCount: 1,
        projection: { epoch: "e", seq: 1 },
        diagnostics: [],
      }) as unknown as storage.DatabaseQueryResult
    const query = vi.spyOn(storage, "queryDatabase").mockResolvedValue(page("{}"))
    const save = vi.spyOn(storage, "exportTextFile").mockResolvedValue(null)
    const { result } = renderHook(() =>
      useDatabaseQuery({
        databaseId: "db-1",
        vaultGeneration: 1,
        enabled: true,
        propertyIds: ["status"],
      }),
    )
    await waitFor(() => expect(result.current.host?.status).toBe("ready"))
    expect(result.current.host?.projectedQuery?.propertyIds).toEqual(["status"])
    query.mockResolvedValue(page('{"hidden":{"type":"text","value":"Secret"}}'))
    await exportDatabaseCsv("db-1")
    expect(query.mock.calls[query.mock.calls.length - 1]?.[0].propertyIds).toBeUndefined()
    expect(save).toHaveBeenCalledTimes(1)
  })

  it.each(["ru", "en"])(
    "rebuilds the projection on retry of a missing database in %s",
    async (language) => {
      const previous = i18n.language
      await i18n.changeLanguage(language)
      try {
        vi.spyOn(storage, "queryDatabase").mockRejectedValue(databaseFailure("not_found"))
        const rebuild = vi
          .spyOn(storage, "rebuildDatabaseProjection")
          .mockResolvedValue({ enabled: true, vaultGeneration: 1, projection: null })
        const { result } = renderHook(() =>
          useDatabaseQuery({ databaseId: "db-1", vaultGeneration: 1, enabled: true }),
        )
        await waitFor(() => expect(result.current.host?.status).toBe("error"))
        await act(() => result.current.retry())
        expect(rebuild).toHaveBeenCalledTimes(1)
        expect(storage.queryDatabase).toHaveBeenCalledTimes(2)
      } finally {
        await i18n.changeLanguage(previous)
      }
    },
  )

  it("only repeats the query on retry of another failure", async () => {
    const query = vi
      .spyOn(storage, "queryDatabase")
      .mockRejectedValueOnce(databaseFailure("not_found"))
      .mockRejectedValue(databaseFailure("locked"))
    const rebuild = vi
      .spyOn(storage, "rebuildDatabaseProjection")
      .mockResolvedValue({ enabled: true, vaultGeneration: 1, projection: null })
    const { result } = renderHook(() =>
      useDatabaseQuery({ databaseId: "db-1", vaultGeneration: 1, enabled: true }),
    )
    await waitFor(() => expect(result.current.host?.status).toBe("error"))
    await act(() => result.current.retry())
    await act(() => result.current.retry())
    expect(rebuild).toHaveBeenCalledTimes(1)
    expect(query).toHaveBeenCalledTimes(3)
  })

  it("loads the first page of rows and transitions to ready", async () => {
    const mockRows: storage.DatabaseRow[] = [
      {
        noteId: "note-1",
        title: "First Row",
        relativePath: "note-1.md",
        parentNoteId: null,
        depth: 0,
        categoryPath: [],
        valuesJson: "{}",
        rowRevision: "r1",
      },
    ]

    vi.spyOn(storage, "queryDatabase").mockResolvedValueOnce({
      database: {
        databaseId: "db-1",
        title: "Test DB",
        icon: null,
        attachedNoteId: null,
        manifestRevision: "rev-1",
        locked: false,
        properties: [],
        views: [],
        templates: [],
        diagnostics: [],
      },
      projection: { epoch: "ep-1", seq: 1 },
      rows: mockRows,
      nextCursor: null,
      diagnostics: [],
      totalCount: 1,
    })

    const { result } = renderHook(() =>
      useDatabaseQuery({
        databaseId: "db-1",
        vaultGeneration: 1,
        enabled: true,
      }),
    )

    // Wait for the async loadPage to resolve
    await vi.waitFor(() => {
      expect(result.current.host?.status).toBe("ready")
    })

    expect(result.current.host?.rows).toHaveLength(1)
    expect(result.current.host?.rows[0].title).toBe("First Row")
    expect(result.current.host?.totalCount).toBe(1)
    expect(result.current.host?.error).toBeNull()
  })

  it("handles React StrictMode unmount-remount without getting stuck in loading", async () => {
    const mockRows: storage.DatabaseRow[] = [
      {
        noteId: "note-1",
        title: "Row 1",
        relativePath: "note-1.md",
        parentNoteId: null,
        depth: 0,
        categoryPath: [],
        valuesJson: "{}",
        rowRevision: "r1",
      },
    ]

    let resolveQuery: (value: storage.DatabaseQueryResult) => void
    const queryPromise = new Promise<storage.DatabaseQueryResult>((resolve) => {
      resolveQuery = resolve
    })

    vi.spyOn(storage, "queryDatabase").mockReturnValue(queryPromise)

    // First mount
    const hook1 = renderHook(() =>
      useDatabaseQuery({
        databaseId: "db-1",
        vaultGeneration: 1,
        enabled: true,
      }),
    )

    // StrictMode unmounts immediately while query is still in-flight
    hook1.unmount()

    // StrictMode mounts a second time
    const hook2 = renderHook(() =>
      useDatabaseQuery({
        databaseId: "db-1",
        vaultGeneration: 1,
        enabled: true,
      }),
    )

    // Now the in-flight query completes
    await act(async () => {
      resolveQuery({
        database: {
          databaseId: "db-1",
          title: "Test DB",
          icon: null,
          attachedNoteId: null,
          manifestRevision: "rev-1",
          locked: false,
          properties: [],
          views: [],
          templates: [],
          diagnostics: [],
        },
        projection: { epoch: "ep-1", seq: 1 },
        rows: mockRows,
        nextCursor: null,
        diagnostics: [],
        totalCount: 1,
      })
    })

    // The second mount must see status "ready" and rows, NOT stuck in "loading"
    await vi.waitFor(() => {
      expect(hook2.result.current.host?.status).toBe("ready")
    })
    expect(hook2.result.current.host?.rows).toHaveLength(1)
  })

  it("appends subsequent pages on loadNextPage", async () => {
    const page1Rows: storage.DatabaseRow[] = [
      {
        noteId: "n-1",
        title: "Row 1",
        relativePath: "n-1.md",
        parentNoteId: null,
        depth: 0,
        categoryPath: [],
        valuesJson: "{}",
        rowRevision: "r1",
      },
    ]
    const page2Rows: storage.DatabaseRow[] = [
      {
        noteId: "n-2",
        title: "Row 2",
        relativePath: "n-2.md",
        parentNoteId: null,
        depth: 0,
        categoryPath: [],
        valuesJson: "{}",
        rowRevision: "r2",
      },
    ]

    const querySpy = vi.spyOn(storage, "queryDatabase")
    querySpy
      .mockResolvedValueOnce({
        database: {
          databaseId: "db-1",
          title: "Test DB",
          icon: null,
          attachedNoteId: null,
          manifestRevision: "rev-1",
          locked: false,
          properties: [],
          views: [],
          templates: [],
          diagnostics: [],
        },
        projection: { epoch: "ep-1", seq: 1 },
        rows: page1Rows,
        nextCursor: "cursor-page-2",
        diagnostics: [],
        totalCount: 2,
      })
      .mockResolvedValueOnce({
        database: {
          databaseId: "db-1",
          title: "Test DB",
          icon: null,
          attachedNoteId: null,
          manifestRevision: "rev-1",
          locked: false,
          properties: [],
          views: [],
          templates: [],
          diagnostics: [],
        },
        projection: { epoch: "ep-1", seq: 1 },
        rows: page2Rows,
        nextCursor: null,
        diagnostics: [],
        totalCount: 2,
      })

    const { result } = renderHook(() =>
      useDatabaseQuery({
        databaseId: "db-1",
        vaultGeneration: 1,
        enabled: true,
      }),
    )

    await vi.waitFor(() => {
      expect(result.current.host?.status).toBe("ready")
    })
    expect(result.current.host?.rows).toHaveLength(1)
    expect(result.current.host?.nextCursor).toBe("cursor-page-2")

    // Trigger loadNextPage
    await act(async () => {
      await result.current.loadNextPage()
    })

    await vi.waitFor(() => {
      expect(result.current.host?.rows).toHaveLength(2)
    })
    expect(result.current.host?.rows[0].title).toBe("Row 1")
    expect(result.current.host?.rows[1].title).toBe("Row 2")
    expect(result.current.host?.nextCursor).toBeNull()
  })

  it("transitions to error on query failure and allows retry", async () => {
    const querySpy = vi.spyOn(storage, "queryDatabase")
    querySpy.mockRejectedValueOnce(
      databaseFailure("io", "Database connection lost", "projectionReadFailed"),
    )

    const { result } = renderHook(() =>
      useDatabaseQuery({
        databaseId: "db-1",
        vaultGeneration: 1,
        enabled: true,
      }),
    )

    await vi.waitFor(() => {
      expect(result.current.host?.status).toBe("error")
    })
    expect(result.current.host?.error).toMatch(/прочитать или записать/)
    expect(result.current.host?.error).not.toContain("connection lost")

    // Successful retry
    querySpy.mockResolvedValueOnce({
      database: {
        databaseId: "db-1",
        title: "Test DB",
        icon: null,
        attachedNoteId: null,
        manifestRevision: "rev-1",
        locked: false,
        properties: [],
        views: [],
        templates: [],
        diagnostics: [],
      },
      projection: { epoch: "ep-1", seq: 1 },
      rows: [],
      nextCursor: null,
      diagnostics: [],
      totalCount: 0,
    })

    await act(async () => {
      await result.current.retry()
    })

    await vi.waitFor(() => {
      expect(result.current.host?.status).toBe("ready")
    })
    expect(result.current.host?.error).toBeNull()
  })

  it.each([
    ["refetches when invalidationSeq advances while a query is in flight", false],
    ["R8: refetches with the current manual row order after invalidation", true],
  ])("%s", async (_description, reorder) => {
    let resolveFirstQuery!: (value: storage.DatabaseQueryResult) => void
    const firstPromise = new Promise<storage.DatabaseQueryResult>((resolve) => {
      resolveFirstQuery = resolve
    })

    const initialRows: storage.DatabaseRow[] = [
      {
        noteId: "note-1",
        title: "Old Row",
        relativePath: "note-1.md",
        parentNoteId: null,
        depth: 0,
        categoryPath: [],
        valuesJson: "{}",
        rowRevision: "r1",
      },
    ]

    const updatedRows: storage.DatabaseRow[] = [
      {
        noteId: "note-1",
        title: "Updated Row",
        relativePath: "note-1.md",
        parentNoteId: null,
        depth: 0,
        categoryPath: [],
        valuesJson: "{}",
        rowRevision: "r2",
      },
    ]

    const querySpy = vi.spyOn(storage, "queryDatabase")
    querySpy.mockReturnValueOnce(firstPromise).mockResolvedValueOnce({
      database: {
        databaseId: "db-1",
        title: "Test DB",
        icon: null,
        attachedNoteId: null,
        manifestRevision: "rev-2",
        locked: false,
        properties: [],
        views: [],
        templates: [],
        diagnostics: [],
      },
      projection: { epoch: "ep-1", seq: 2 },
      rows: updatedRows,
      nextCursor: null,
      diagnostics: [],
      totalCount: 1,
    })

    const initialProps: { manualOrder?: string[] } = {}
    const { result, rerender } = renderHook(
      ({ manualOrder }) =>
        useDatabaseQuery({
          databaseId: "db-1",
          vaultGeneration: 1,
          enabled: true,
          manualOrder,
        }),
      { initialProps },
    )

    // Advance invalidation sequence while first query is in flight
    act(() => {
      useDatabaseStore.getState().invalidateHosts()
    })
    const manualOrder = reorder ? ["note-1"] : undefined
    if (reorder) rerender({ manualOrder })

    // Now resolve the first query (which had stale data from seq 1)
    await act(async () => {
      resolveFirstQuery({
        database: {
          databaseId: "db-1",
          title: "Test DB",
          icon: null,
          attachedNoteId: null,
          manifestRevision: "rev-1",
          locked: false,
          properties: [],
          views: [],
          templates: [],
          diagnostics: [],
        },
        projection: { epoch: "ep-1", seq: 1 },
        rows: initialRows,
        nextCursor: null,
        diagnostics: [],
        totalCount: 1,
      })
    })

    // The hook should automatically have detected that invalidationSeq advanced and refetched
    await vi.waitFor(() => {
      expect(result.current.host?.rows[0]?.title).toBe("Updated Row")
    })
    expect(querySpy).toHaveBeenCalledTimes(2)
    expect(querySpy).toHaveBeenLastCalledWith(expect.objectContaining({ manualOrder }))
  })

  it("restarts from page one without mixing pages when loadNextPage hits a stale cursor", async () => {
    const pageRow = (id: string, title: string, rev: string): storage.DatabaseRow => ({
      noteId: id,
      title,
      relativePath: `${id}.md`,
      parentNoteId: null,
      depth: 0,
      categoryPath: [],
      valuesJson: "{}",
      rowRevision: rev,
    })
    const queryResult = (rows: storage.DatabaseRow[], nextCursor: string | null) => ({
      database: {
        databaseId: "db-1",
        title: "Test DB",
        icon: null,
        attachedNoteId: null,
        manifestRevision: "rev-1",
        locked: false,
        properties: [],
        views: [],
        templates: [],
        diagnostics: [],
      },
      projection: { epoch: "ep-1", seq: 1 },
      rows,
      nextCursor,
      diagnostics: [],
      totalCount: rows.length,
    })

    const querySpy = vi.spyOn(storage, "queryDatabase")
    querySpy
      .mockResolvedValueOnce(queryResult([pageRow("n-1", "Old Page 1", "r1")], "cursor-1"))
      .mockRejectedValueOnce(
        new storage.DatabaseOperationError(
          "failed",
          "cursor belongs to another projection or query",
          "queryDatabase",
          "stale_cursor",
        ),
      )
      .mockResolvedValueOnce(queryResult([pageRow("n-2", "Fresh Page 1", "r2")], null))

    const { result } = renderHook(() =>
      useDatabaseQuery({
        databaseId: "db-1",
        vaultGeneration: 1,
        enabled: true,
        propertyIds: ["status"],
      }),
    )

    await waitFor(() => expect(result.current.host?.status).toBe("ready"))
    expect(result.current.host?.rows.map((row) => row.noteId)).toEqual(["n-1"])

    await act(async () => {
      await result.current.loadNextPage()
    })

    expect(result.current.host?.status).toBe("ready")
    expect(result.current.host?.error).toBeNull()
    expect(result.current.host?.rows.map((row) => row.noteId)).toEqual(["n-2"])
    expect(querySpy.mock.calls[1]?.[0].page.cursor).toBe("cursor-1")
    expect(querySpy.mock.calls[2]?.[0].page.cursor).toBeUndefined()
  })

  it("starts from page one without reusing a cursor after hidden fields change", async () => {
    const querySpy = vi.spyOn(storage, "queryDatabase").mockImplementation(async (request) => ({
      database: {
        databaseId: "db-1",
        title: "Test DB",
        icon: null,
        attachedNoteId: null,
        manifestRevision: "rev-1",
        locked: false,
        properties: [],
        views: [],
        templates: [],
        diagnostics: [],
      },
      projection: { epoch: "ep-1", seq: 1 },
      rows: [
        {
          noteId: "n-1",
          title: "Row 1",
          relativePath: "n-1.md",
          parentNoteId: null,
          depth: 0,
          categoryPath: [],
          valuesJson: JSON.stringify(
            request.propertyIds?.includes("hidden")
              ? { status: { type: "text", value: "Open" }, hidden: { type: "text", value: "S" } }
              : { status: { type: "text", value: "Open" } },
          ),
          rowRevision: "r1",
        },
      ],
      nextCursor: request.page.cursor ? null : "cursor-for-old-shape",
      diagnostics: [],
      totalCount: 2,
    }))

    const { result, rerender } = renderHook(
      (propertyIds: string[] | undefined) =>
        useDatabaseQuery({
          databaseId: "db-1",
          vaultGeneration: 1,
          enabled: true,
          propertyIds,
        }),
      { initialProps: ["status"] as string[] | undefined },
    )

    await waitFor(() => expect(result.current.host?.status).toBe("ready"))
    expect(result.current.host?.nextCursor).toBe("cursor-for-old-shape")

    rerender(["status", "hidden"])

    await waitFor(() => expect(querySpy).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(result.current.host?.status).toBe("ready"))
    expect(querySpy.mock.calls[1]?.[0].propertyIds).toEqual(["hidden", "status"])
    expect(querySpy.mock.calls[1]?.[0].page.cursor).toBeUndefined()
    expect(result.current.host?.rows).toHaveLength(1)
  })

  it("clears stale rows and nextCursor when stale-cursor reset fails", async () => {
    const pageRow = (id: string, title: string, rev: string): storage.DatabaseRow => ({
      noteId: id,
      title,
      relativePath: `${id}.md`,
      parentNoteId: null,
      depth: 0,
      categoryPath: [],
      valuesJson: "{}",
      rowRevision: rev,
    })
    const querySpy = vi.spyOn(storage, "queryDatabase")
    querySpy
      .mockResolvedValueOnce({
        database: {
          databaseId: "db-1",
          title: "Test DB",
          icon: null,
          attachedNoteId: null,
          manifestRevision: "rev-1",
          locked: false,
          properties: [],
          views: [],
          templates: [],
          diagnostics: [],
        },
        projection: { epoch: "ep-1", seq: 1 },
        rows: [pageRow("n-1", "Old Page 1", "r1")],
        nextCursor: "cursor-1",
        diagnostics: [],
        totalCount: 2,
      })
      .mockRejectedValueOnce(
        new storage.DatabaseOperationError(
          "failed",
          "cursor belongs to another projection or query",
          "queryDatabase",
          "stale_cursor",
        ),
      )
      .mockRejectedValueOnce(
        new storage.DatabaseOperationError("failed", "database unavailable", "io"),
      )

    const { result } = renderHook(() =>
      useDatabaseQuery({
        databaseId: "db-1",
        vaultGeneration: 1,
        enabled: true,
        propertyIds: ["status"],
      }),
    )

    await waitFor(() => expect(result.current.host?.status).toBe("ready"))
    expect(result.current.host?.rows.map((row) => row.noteId)).toEqual(["n-1"])
    expect(result.current.host?.nextCursor).toBe("cursor-1")

    await act(async () => {
      await result.current.loadNextPage()
    })

    expect(result.current.host?.status).toBe("error")
    expect(result.current.host?.rows).toEqual([])
    expect(result.current.host?.nextCursor).toBeNull()
    expect(result.current.host?.projectedQuery).toBeUndefined()
  })

  it("stores projectedQuery for ordinary full queries so multi-page exports can replay", async () => {
    vi.spyOn(storage, "queryDatabase").mockResolvedValueOnce({
      database: {
        databaseId: "db-1",
        title: "Full DB",
        icon: null,
        attachedNoteId: null,
        manifestRevision: "rev-1",
        locked: false,
        properties: [],
        views: [],
        templates: [],
        diagnostics: [],
      },
      projection: { epoch: "ep-1", seq: 1 },
      rows: [
        {
          noteId: "n-1",
          title: "Row 1",
          relativePath: "n-1.md",
          parentNoteId: null,
          depth: 0,
          categoryPath: [],
          valuesJson: "{}",
          rowRevision: "r1",
        },
      ],
      nextCursor: "page-2",
      diagnostics: [],
      totalCount: 2,
    })

    const { result } = renderHook(() =>
      useDatabaseQuery({
        databaseId: "db-1",
        vaultGeneration: 1,
        enabled: true,
      }),
    )

    await waitFor(() => expect(result.current.host?.status).toBe("ready"))
    expect(result.current.host?.projectedQuery?.propertyIds).toBeUndefined()
    expect(result.current.host?.nextCursor).toBe("page-2")
  })
})
