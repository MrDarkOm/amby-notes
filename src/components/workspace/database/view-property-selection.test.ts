import { describe, expect, it } from "vitest"
import type { DatabasePropertySummary } from "@/lib/storage"
import { selectViewPropertyIds } from "./view-property-selection"

const prop = (propertyId: string, propertyType: string) =>
  ({
    propertyId,
    name: propertyId,
    propertyType,
    configJson: "{}",
    options: [],
  }) as unknown as DatabasePropertySummary

const properties = [
  prop("title2", "text"),
  prop("status", "status"),
  prop("due", "date"),
  prop("files", "files"),
  prop("notes", "text"),
]

const base = {
  properties,
  hiddenIds: new Set<string>(),
  coverVisible: false,
}

describe("selectViewPropertyIds", () => {
  it("keeps full rows when every property is visible", () => {
    expect(selectViewPropertyIds({ ...base, layout: "table" })).toBeUndefined()
  })

  it("selects only the visible table columns, sorted", () => {
    const hiddenIds = new Set(["notes", "files", "title2"])
    expect(selectViewPropertyIds({ ...base, layout: "table", hiddenIds })).toEqual([
      "due",
      "status",
    ])
  })

  it("keeps a hidden group-by property so grouping still reads its value", () => {
    const hiddenIds = new Set(["notes", "files", "title2", "status"])
    expect(
      selectViewPropertyIds({ ...base, layout: "table", hiddenIds, groupFieldId: "status" }),
    ).toEqual(["due", "status"])
  })

  it("keeps a hidden board group and chart category", () => {
    const hiddenIds = new Set(["notes", "files", "title2", "status", "due"])
    expect(
      selectViewPropertyIds({ ...base, layout: "board", hiddenIds, boardGroupId: "status" }),
    ).toEqual(["status"])
    expect(
      selectViewPropertyIds({ ...base, layout: "chart", hiddenIds, chartCategoryId: "status" }),
    ).toEqual(["status"])
  })

  it("adds the card fields of a card layout", () => {
    const hiddenIds = new Set(["notes", "files", "title2", "status"])
    expect(
      selectViewPropertyIds({ ...base, layout: "list", hiddenIds, cardFieldIds: ["notes"] }),
    ).toEqual(["due", "notes"])
  })

  it("loads every files property for gallery covers only while covers are visible", () => {
    const hiddenIds = new Set(["notes", "files", "title2", "status"])
    expect(
      selectViewPropertyIds({ ...base, layout: "gallery", hiddenIds, coverVisible: true }),
    ).toEqual(["due", "files"])
    expect(
      selectViewPropertyIds({ ...base, layout: "gallery", hiddenIds, coverVisible: false }),
    ).toEqual(["due"])
  })

  it("selects nothing extra when every visible property is the whole set again", () => {
    const hiddenIds = new Set(["notes"])
    expect(
      selectViewPropertyIds({ ...base, layout: "table", hiddenIds, groupFieldId: "notes" }),
    ).toBeUndefined()
  })

  it("ignores ids that are not properties of the database", () => {
    const hiddenIds = new Set(["notes", "files", "title2", "status"])
    expect(
      selectViewPropertyIds({ ...base, layout: "table", hiddenIds, groupFieldId: "gone" }),
    ).toEqual(["due"])
  })

  it("keeps full rows for an unknown or missing layout", () => {
    const hiddenIds = new Set(["notes", "files"])
    expect(selectViewPropertyIds({ ...base, layout: "timeline", hiddenIds })).toBeUndefined()
    expect(selectViewPropertyIds({ ...base, layout: undefined, hiddenIds })).toBeUndefined()
  })

  it("keeps full rows for a database without properties", () => {
    expect(selectViewPropertyIds({ ...base, properties: [], layout: "table" })).toBeUndefined()
  })
})
