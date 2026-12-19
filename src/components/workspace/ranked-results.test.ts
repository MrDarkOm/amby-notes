import { expect, it } from "vitest"
import { insertRanked } from "./ranked-results"

it("agrees with a full stable sort for tied and out-of-order matches", () => {
  const input = Array.from({ length: 200 }, (_, id) => ({ id, rank: (id * 17) % 11 }))
  const compare = (a: (typeof input)[number], b: (typeof input)[number]) => a.rank - b.rank
  for (const limit of [0, 1, 8, 50, 200, 250]) {
    const kept: typeof input = []
    for (const entry of input) insertRanked(kept, entry, limit, compare)
    expect(kept).toEqual([...input].sort(compare).slice(0, limit))
  }
})
