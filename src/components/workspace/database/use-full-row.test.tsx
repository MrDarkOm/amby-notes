// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import * as storage from "@/lib/storage"
import type { DatabaseRow } from "@/lib/storage"
import { useDatabaseStore } from "./database-store"
import { FullRowProperties } from "./peek/full-row-properties"

const DB = "db-1"
const projectedRow: DatabaseRow = {
  noteId: "n1",
  title: "Write docs",
  relativePath: "Write docs.md",
  parentNoteId: null,
  depth: 0,
  categoryPath: [],
  valuesJson: "{}",
  rowRevision: "r1",
}
const fullRow: DatabaseRow = {
  ...projectedRow,
  valuesJson: JSON.stringify({ hidden: { value: "Secret" } }),
}
const page = (rows: DatabaseRow[]) =>
  ({
    rows,
    nextCursor: null,
    totalCount: rows.length,
    projection: { epoch: "e", seq: 1 },
    diagnostics: [],
  }) as unknown as storage.DatabaseQueryResult

const properties = [
  { propertyId: "hidden", name: "Internal", propertyType: "text", configJson: "{}", options: [] },
] as unknown as storage.DatabasePropertySummary[]

const renderProps = (projected: boolean, row = projectedRow) =>
  render(
    <FullRowProperties
      projected={projected}
      row={row}
      properties={properties}
      databases={[]}
      currentDatabaseId={DB}
      pendingCells={new Set()}
      cellErrors={{}}
      disabled={false}
      onCommit={async () => {}}
    />,
  )

describe("FullRowProperties", () => {
  beforeEach(() => {
    useDatabaseStore.getState().reset(1)
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    useDatabaseStore.getState().reset(null)
  })

  it("shows a loading state, then the full values of a projected row", async () => {
    let resolve!: (value: storage.DatabaseQueryResult) => void
    const query = vi
      .spyOn(storage, "queryDatabase")
      .mockImplementation(() => new Promise((done) => (resolve = done)))
    renderProps(true)
    expect(screen.getByText(i18n.t("common.loading"))).toBeTruthy()
    expect(screen.queryByText(i18n.t("databasePeek.emptyValue"))).toBeNull()
    const request = query.mock.calls[0][0]
    expect(request.propertyIds).toBeUndefined()
    expect(request.page.limit).toBe(1)
    expect(request.filter).toEqual({
      kind: "condition",
      field: { kind: "system", field: "path" },
      operator: "equals",
      value: JSON.stringify(projectedRow.relativePath),
    })
    resolve(page([fullRow]))
    expect(await screen.findByText("Secret")).toBeTruthy()
  })

  it("refuses a row whose revision changed and shows no editable values", async () => {
    vi.spyOn(storage, "queryDatabase").mockResolvedValue(
      page([{ ...fullRow, rowRevision: "newer" }]),
    )
    renderProps(true)
    expect(await screen.findByText(i18n.t("databaseErrors.reason.revision_conflict"))).toBeTruthy()
    expect(screen.queryByText("Secret")).toBeNull()
    expect(screen.queryByText(i18n.t("databasePeek.emptyValue"))).toBeNull()
  })

  it("refuses another note and a failed query", async () => {
    const query = vi
      .spyOn(storage, "queryDatabase")
      .mockResolvedValueOnce(page([{ ...fullRow, noteId: "other" }]))
    renderProps(true)
    expect(await screen.findByText(i18n.t("databaseErrors.reason.revision_conflict"))).toBeTruthy()
    cleanup()
    query.mockRejectedValue(new Error("boom"))
    renderProps(true)
    expect(await screen.findByText(i18n.t("databaseErrors.reason.revision_conflict"))).toBeTruthy()
  })

  it("renders a full row at once without a query", () => {
    const query = vi.spyOn(storage, "queryDatabase")
    renderProps(false, fullRow)
    expect(screen.getByText("Secret")).toBeTruthy()
    expect(query).not.toHaveBeenCalled()
  })

  it("keeps the shown values while a newer revision reloads", async () => {
    const query = vi.spyOn(storage, "queryDatabase").mockResolvedValueOnce(page([fullRow]))
    const view = renderProps(true)
    await screen.findByText("Secret")
    const next = { ...projectedRow, rowRevision: "r2" }
    query.mockImplementation(() => new Promise(() => {}))
    view.rerender(
      <FullRowProperties
        projected
        row={next}
        properties={properties}
        databases={[]}
        currentDatabaseId={DB}
        pendingCells={new Set()}
        cellErrors={{}}
        disabled={false}
        onCommit={async () => {}}
      />,
    )
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    expect(screen.getByText("Secret")).toBeTruthy()
  })
})
