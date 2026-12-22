// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import * as storage from "@/lib/storage"
import type { DatabaseFilterNode } from "@/lib/storage"
import { useDatabaseStore } from "./database-store"
import { ChartView } from "./chart-view"
import { databaseFailure } from "@/lib/test-utils/errors"

const result = (label: string, count: number) => ({
  databaseId: "db",
  groups: [{ key: label, label, count, value: null }],
  totalCount: count,
  warnings: [],
})
const category = { kind: "property" as const, propertyId: "s" }
const filterFor = (value: string): DatabaseFilterNode => ({
  kind: "condition",
  field: { kind: "property", propertyId: "n" },
  operator: "equals",
  value: JSON.stringify(value),
})

describe("ChartView", () => {
  beforeEach(() => useDatabaseStore.getState().reset(1))
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    useDatabaseStore.getState().reset(null)
  })

  it("counts what the view shows: its filter and the search go into the aggregate", async () => {
    const aggregate = vi.spyOn(storage, "aggregateDatabase").mockResolvedValue(result("Done", 2))
    render(
      <ChartView
        databaseId="db"
        expectedGeneration={1}
        enabled
        category={category}
        filter={filterFor("a")}
        search=" acme "
      />,
    )
    await screen.findByText("Done")
    expect(aggregate.mock.calls[0][0]).toMatchObject({
      source: { kind: "inline", spec: { filter: filterFor("a"), sorts: [] } },
      search: "acme",
      category,
    })
  })

  it("recounts when the filter changes and ignores a slower older answer", async () => {
    let releaseOld: (value: ReturnType<typeof result>) => void = () => {}
    const aggregate = vi
      .spyOn(storage, "aggregateDatabase")
      .mockImplementationOnce(() => new Promise((resolve) => (releaseOld = resolve)))
      .mockResolvedValue(result("New", 1))
    const { rerender } = render(
      <ChartView
        databaseId="db"
        expectedGeneration={1}
        enabled
        category={category}
        filter={filterFor("a")}
      />,
    )
    rerender(
      <ChartView
        databaseId="db"
        expectedGeneration={1}
        enabled
        category={category}
        filter={filterFor("b")}
      />,
    )
    await screen.findByText("New")
    await act(async () => releaseOld(result("Old", 9)))
    expect(screen.queryByText("Old")).toBeNull()
    expect(aggregate).toHaveBeenCalledTimes(2)
  })

  it("recounts after the projection changed, without reopening the chart", async () => {
    const aggregate = vi
      .spyOn(storage, "aggregateDatabase")
      .mockResolvedValueOnce(result("Before", 1))
      .mockResolvedValueOnce(result("After", 2))
    render(<ChartView databaseId="db" expectedGeneration={1} enabled category={category} />)
    await screen.findByText("Before")
    act(() => useDatabaseStore.getState().invalidateHosts())
    await screen.findByText("After")
    expect(aggregate).toHaveBeenCalledTimes(2)
  })

  it("shows an error with retry instead of an empty chart", async () => {
    vi.spyOn(storage, "aggregateDatabase").mockRejectedValue(
      databaseFailure("failed", "projection unavailable", "projectionReadFailed"),
    )
    render(<ChartView databaseId="db" expectedGeneration={1} enabled category={category} />)
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("projectionReadFailed"),
    )
    expect(screen.getByRole("alert").textContent).not.toContain("projection unavailable")
  })

  const groups = (entries: [string, string, number][], totalCount?: number) => ({
    databaseId: "db",
    groups: entries.map(([key, label, count]) => ({ key, label, count, value: null })),
    totalCount: totalCount ?? entries.reduce((sum, [, , count]) => sum + count, 0),
    warnings: [],
  })
  const show = (value: ReturnType<typeof groups>, field: typeof category | undefined) => {
    const aggregate = vi.spyOn(storage, "aggregateDatabase").mockResolvedValue(value)
    render(<ChartView databaseId="db" expectedGeneration={1} enabled category={field} />)
    return aggregate
  }

  it("names rows without a value by their key, and an unknown option by its own words", async () => {
    show(
      groups([
        ["__empty__", "", 3],
        ["gone", "", 2],
        ["blank", "  ", 1],
      ]),
      category,
    )
    await screen.findByText(i18n.t("databaseBoard.empty"))
    expect(screen.getAllByText(i18n.t("databaseValue.unknownOption"))).toHaveLength(1)
  })

  it("names the single bar of a database without a category as all rows", async () => {
    show(groups([["__empty__", "", 3]]), undefined)
    await screen.findByText(i18n.t("databaseBoard.noGroup"))
    expect(screen.queryByText(i18n.t("databaseBoard.empty"))).toBeNull()
  })

  it("asks for as many groups as the backend allows", async () => {
    const aggregate = show(groups([["a", "A", 1]]), category)
    await screen.findByText("A")
    expect(aggregate.mock.calls[0][0].limit).toBe(256)
  })

  it("says how many rows are in groups that are not shown", async () => {
    show(groups([["a", "A", 5]], 12), category)
    await screen.findByText(i18n.t("databaseChart.hiddenRows", { count: 7 }))
  })

  it("says nothing about other groups when every row is in a shown one", async () => {
    show(groups([["a", "A", 5]]), category)
    await screen.findByText("A")
    expect(screen.queryByText(i18n.t("databaseChart.hiddenRows", { count: 0 }))).toBeNull()
    expect(screen.queryByText(/not shown|не показаны/)).toBeNull()
  })
})
