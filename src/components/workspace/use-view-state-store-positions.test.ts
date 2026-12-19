import { beforeEach, describe, expect, it } from "vitest"
import { MAX_VIEW_POSITIONS } from "./editor/view-position"
import { useViewStateStore } from "./use-view-state-store"

beforeEach(() => useViewStateStore.setState({ viewPositions: {} }))

describe("view positions in the view-state store", () => {
  it("merges a scroll update into the existing selection", () => {
    const s = useViewStateStore.getState()
    s.setViewPosition("a", { selection: { from: 2, to: 2, context: "xy" } })
    s.setViewPosition("a", { scrollTop: 300 })
    expect(useViewStateStore.getState().viewPositions.a).toEqual({
      scrollTop: 300,
      selection: { from: 2, to: 2, context: "xy" },
    })
  })

  it("keeps only the most recently touched notes", () => {
    const s = useViewStateStore.getState()
    for (let i = 0; i < MAX_VIEW_POSITIONS + 5; i++) s.setViewPosition(`n${i}`, { scrollTop: i })
    s.setViewPosition("n10", { scrollTop: 999 })
    s.setViewPosition("late", { scrollTop: 1 })
    const keys = Object.keys(useViewStateStore.getState().viewPositions)
    expect(keys).toHaveLength(MAX_VIEW_POSITIONS)
    expect(keys).toContain("n10")
    expect(keys).toContain("late")
    expect(keys).not.toContain("n0")
  })

  it("is restored from a session and pruned when a note is deleted", () => {
    const s = useViewStateStore.getState()
    s.hydrateFromSession({
      viewModes: {},
      lockedFileIds: [],
      viewPositions: { a: { scrollTop: 5 }, b: { scrollTop: 6 } },
    })
    expect(useViewStateStore.getState().viewPositions).toEqual({
      a: { scrollTop: 5 },
      b: { scrollTop: 6 },
    })
    s.applyMutation(["a"])
    expect(Object.keys(useViewStateStore.getState().viewPositions)).toEqual(["b"])
  })

  it("ignores empty updates", () => {
    const before = useViewStateStore.getState().viewPositions
    useViewStateStore.getState().setViewPosition("a", {})
    expect(useViewStateStore.getState().viewPositions).toBe(before)
  })
})
