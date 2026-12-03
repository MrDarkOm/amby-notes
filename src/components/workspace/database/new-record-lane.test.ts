import { describe, expect, it } from "vitest"
import { newRecordLane } from "./new-record-lane"

describe("the lane a new page is created in", () => {
  it("names the lane's option for the group property", () => {
    expect(newRecordLane({ propertyId: "p", propertyType: "status" }, "opt1")).toEqual({
      propertyId: "p",
      optionId: "opt1",
    })
  })

  it("names no option for the no-value lane, where a template may have set one", () => {
    expect(newRecordLane({ propertyId: "p", propertyType: "select" }, "__empty__")).toEqual({
      propertyId: "p",
    })
  })

  it("gives none for a property that has no lanes, or when no lane was asked for", () => {
    expect(newRecordLane({ propertyId: "p", propertyType: "text" }, "opt1")).toBeUndefined()
    expect(newRecordLane({ propertyId: "p", propertyType: "select" }, null)).toBeUndefined()
    expect(newRecordLane(undefined, "opt1")).toBeUndefined()
  })
})
