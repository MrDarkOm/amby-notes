// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import * as storage from "@/lib/storage"
import type { DatabaseSummary } from "@/lib/storage"
import { useDatabaseRowActions } from "./use-database-row-actions"

const created = {
  databaseId: "db",
  noteId: "n1",
  title: "Card",
  notePath: "/v/card.md",
  recordPath: "",
  recordRevision: "",
  warnings: [],
}

const database = {
  databaseId: "db",
  properties: [{ propertyId: "p-status", name: "Status", propertyType: "status", options: [] }],
} as unknown as DatabaseSummary

function setup(groupField: { kind: "property"; propertyId: string } | null = null) {
  const create = vi.spyOn(storage, "createDatabaseRow").mockResolvedValue(created)
  const revision = vi.spyOn(storage, "getFileRevision").mockResolvedValue("rev-created")
  const batch = vi.spyOn(storage, "applyDatabaseValueBatch").mockResolvedValue({} as never)
  const hook = renderHook(() =>
    useDatabaseRowActions({
      databaseId: "db",
      vaultGeneration: 4,
      database,
      groupField: groupField as never,
      mutationBusy: false,
      setMutationBusy: vi.fn(),
      setMutationError: vi.fn(),
      setSelectedRowId: vi.fn(),
      onRowCreated: undefined,
      onCatalogChanged: undefined,
      retry: vi.fn().mockResolvedValue(undefined),
      refreshHistoryStatus: vi.fn().mockResolvedValue(undefined),
    }),
  )
  return { ...hook, create, revision, batch }
}

async function addInLane(laneKey: string) {
  const env = setup({ kind: "property", propertyId: "p-status" })
  act(() => env.result.current.openRowDialogInLane(laneKey))
  act(() => env.result.current.setRowTitle("Card"))
  await act(() => env.result.current.createRow())
  return env
}

describe("adding a card from a board column", () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it("asks for the database's default template", async () => {
    const { create } = await addInLane("opt-progress")
    expect(create.mock.calls[0][0]).toMatchObject({ template: { kind: "default" } })
  })

  it("sends the column's option with the creation, so the column wins and one history step covers it", async () => {
    const { batch, create } = await addInLane("opt-progress")
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][0]).toMatchObject({
      lane: { propertyId: "p-status", optionId: "opt-progress" },
    })
    // No second write: the page never exists half-placed, and Undo has one step to remove.
    expect(batch).not.toHaveBeenCalled()
  })

  it("sends no option for the no-value column, where the template's value is cleared", async () => {
    const { batch, create } = await addInLane("__empty__")
    expect(create.mock.calls[0][0].lane).toEqual({ propertyId: "p-status" })
    expect(batch).not.toHaveBeenCalled()
  })

  it("keeps the toolbar's own choice of template outside a column", async () => {
    const env = setup({ kind: "property", propertyId: "p-status" })
    act(() => env.result.current.openRowDialog({ kind: "empty" }))
    act(() => env.result.current.setRowTitle("Card"))
    await act(() => env.result.current.createRow())
    expect(env.create.mock.calls[0][0]).toMatchObject({ template: { kind: "empty" } })
    expect(env.create.mock.calls[0][0].lane).toBeUndefined()
    expect(env.batch).not.toHaveBeenCalled()
  })
})
