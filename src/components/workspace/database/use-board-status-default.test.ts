// @vitest-environment happy-dom
import { renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

const createDatabaseProperty = vi.fn(async (_input: unknown) => ({ propertyId: "p-status" }))
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  createDatabaseProperty: (input: unknown) => createDatabaseProperty(input),
}))

import { useBoardStatusDefault } from "./use-board-status-default"

function database(propertyTypes: string[]) {
  return {
    databaseId: "db",
    manifestRevision: "r1",
    properties: propertyTypes.map((propertyType, index) => ({
      propertyId: `p${index}`,
      name: `P${index}`,
      propertyType,
      options: [],
    })),
  } as never
}

beforeEach(() => createDatabaseProperty.mockClear())

describe("useBoardStatusDefault", () => {
  it("adds a Status once when a board has nothing to group by", async () => {
    const refresh = vi.fn(async () => undefined)
    const props = {
      databaseId: "db-a",
      database: database(["text"]),
      layout: "board",
      vaultGeneration: 1,
      isDatabaseLocked: false,
      mutationBusy: false,
      refresh,
    }
    const { rerender } = renderHook((p) => useBoardStatusDefault(p), { initialProps: props })
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(createDatabaseProperty).toHaveBeenCalledTimes(1)
    expect(createDatabaseProperty.mock.calls[0][0]).toMatchObject({
      databaseId: "db-a",
      propertyType: "status",
    })
    rerender({ ...props, database: database(["text", "text"]) })
    expect(createDatabaseProperty).toHaveBeenCalledTimes(1)
  })

  it("leaves tables, locked databases and boards with a Select alone", () => {
    const base = {
      database: database(["text"]),
      vaultGeneration: 1,
      mutationBusy: false,
      refresh: async () => undefined,
    }
    renderHook(() =>
      useBoardStatusDefault({
        ...base,
        databaseId: "db-b",
        layout: "table",
        isDatabaseLocked: false,
      }),
    )
    renderHook(() =>
      useBoardStatusDefault({
        ...base,
        databaseId: "db-c",
        layout: "board",
        isDatabaseLocked: true,
      }),
    )
    renderHook(() =>
      useBoardStatusDefault({
        ...base,
        databaseId: "db-d",
        database: database(["select"]),
        layout: "board",
        isDatabaseLocked: false,
      }),
    )
    expect(createDatabaseProperty).not.toHaveBeenCalled()
  })
})
