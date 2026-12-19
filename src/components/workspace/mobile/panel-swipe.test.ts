import { describe, expect, it } from "vitest"
import { swipeSide, settleOpen } from "./panel-swipe"

describe("panel gestures", () => {
  it("opens the panel on the starting side of a horizontal drag", () => {
    expect(swipeSide(75, 12)).toBe("left")
    expect(swipeSide(-60, -8)).toBe("right")
  })
  it("tracks short horizontal pulls and settles by distance or flick speed", () => {
    expect(swipeSide(8, 2)).toBe("left")
    expect(settleOpen(0.15, 0.1, false)).toBe(false)
    expect(settleOpen(0.15, 0.65, false)).toBe(true)
    expect(settleOpen(0.45, 0, false)).toBe(true)
    expect(settleOpen(0.8, 0, true)).toBe(true)
    expect(settleOpen(0.8, -0.7, true)).toBe(false)
    expect(settleOpen(0.6, 0, true)).toBe(false)
  })
  it("leaves taps, diagonal moves and vertical scrolling alone", () => {
    expect(swipeSide(7, 0)).toBeNull()
    expect(swipeSide(45, 30)).toBeNull()
    expect(swipeSide(-12, 100)).toBeNull()
  })
})
