import { describe, expect, it } from "vitest"
import { fitVertically } from "./fit-vertically"

describe("fitVertically", () => {
  it("opens below while the panel fits there", () => {
    expect(fitVertically({ top: 100, bottom: 140 }, 200, 6, 800).side).toBe("bottom")
  })
  it("opens above with no room below", () => {
    expect(fitVertically({ top: 700, bottom: 740 }, 200, 6, 800)).toEqual({
      side: "top",
      room: 686,
    })
  })
  it("takes the larger side when the panel fits on neither", () => {
    expect(fitVertically({ top: 300, bottom: 340 }, 900, 6, 800)).toEqual({
      side: "bottom",
      room: 446,
    })
  })
})
