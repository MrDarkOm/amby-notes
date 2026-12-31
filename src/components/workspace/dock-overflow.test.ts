import { describe, expect, it } from "vitest"
import { sectionsThatFit, splitSections } from "./dock-overflow"

const metrics = { available: 0, item: 32, gap: 6, padding: 16 }

describe("the sections of a low dock", () => {
  it("counts how many buttons fit with their gaps", () => {
    expect(sectionsThatFit({ ...metrics, available: 16 + 32 * 3 + 6 * 2 })).toBe(3)
    expect(sectionsThatFit({ ...metrics, available: 16 + 32 * 3 + 6 * 2 - 1 })).toBe(2)
    expect(sectionsThatFit({ ...metrics, available: 0 })).toBe(0)
  })

  it("shows everything while everything fits, or while nothing is measured", () => {
    expect(splitSections(["a", "b", "c"], 3, null)).toEqual({ shown: ["a", "b", "c"], more: [] })
    expect(splitSections(["a", "b", "c"], null, "c")).toEqual({ shown: ["a", "b", "c"], more: [] })
  })

  it("gives one place to the More button", () => {
    expect(splitSections(["a", "b", "c", "d"], 3, "a")).toEqual({
      shown: ["a", "b"],
      more: ["c", "d"],
    })
  })

  it("keeps the open section in view, in the last place", () => {
    expect(splitSections(["a", "b", "c", "d"], 3, "d")).toEqual({
      shown: ["a", "d"],
      more: ["b", "c"],
    })
  })

  it("never hides the open section, however low the window is", () => {
    expect(splitSections(["a", "b", "c"], 0, "b")).toEqual({ shown: ["b"], more: ["a", "c"] })
    expect(splitSections(["a", "b", "c"], 1, null)).toEqual({ shown: ["a"], more: ["b", "c"] })
  })
})
