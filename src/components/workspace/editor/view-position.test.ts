import { describe, expect, it } from "vitest"
import {
  MAX_VIEW_POSITIONS,
  contentFingerprint,
  liveSnapshotFor,
  captureViewSelection,
  resolveViewSelection,
  sanitizeViewPositions,
} from "./view-position"

const NOTE =
  "# Title\n\nFirst paragraph with some words.\n\nSecond paragraph, longer than the first one.\n"

describe("resolveViewSelection", () => {
  it("returns the saved offsets when the text before the caret is unchanged", () => {
    const at = NOTE.indexOf("longer")
    const saved = captureViewSelection(NOTE, { from: at, to: at })
    expect(resolveViewSelection(NOTE, saved)).toEqual({ from: at, to: at })
  })

  it("keeps the length of a selection", () => {
    const at = NOTE.indexOf("longer")
    const saved = captureViewSelection(NOTE, { from: at, to: at + 6 })
    expect(resolveViewSelection(NOTE, saved)).toEqual({ from: at, to: at + 6 })
  })

  it("follows the text when something was added before it", () => {
    const at = NOTE.indexOf("longer")
    const saved = captureViewSelection(NOTE, { from: at, to: at })
    const edited = `Inserted line at the top.\n\n${NOTE}`
    const expected = edited.indexOf("longer")
    expect(resolveViewSelection(edited, saved)).toEqual({ from: expected, to: expected })
  })

  it("falls back to the start of the nearest block when the context is gone", () => {
    const at = NOTE.indexOf("longer")
    const saved = captureViewSelection(NOTE, { from: at, to: at })
    const edited = NOTE.replace("Second paragraph, ", "Rewritten: ")
    const start = edited.indexOf("Rewritten")
    expect(resolveViewSelection(edited, saved)).toEqual({ from: start, to: start })
  })

  it("does not follow an ambiguous context to a random repeat", () => {
    const text = "alpha beta\n\nalpha beta\n\nend"
    const saved = captureViewSelection(text, { from: 22, to: 22 })
    const edited = "x\n\nalpha beta\n\nalpha beta\n\nend"
    const got = resolveViewSelection(edited, { ...saved, context: "alpha beta" })
    // Both blocks match: the offset is kept only when it is a block boundary, else block start.
    const starts = [3, 15]
    expect(starts).toContain(got.from)
    expect(got.to).toBe(got.from)
  })

  it("clamps into a shorter document", () => {
    const saved = captureViewSelection(NOTE, { from: NOTE.length - 1, to: NOTE.length - 1 })
    const got = resolveViewSelection("short", saved)
    expect(got.from).toBeLessThanOrEqual(5)
    expect(got.to).toBeLessThanOrEqual(5)
    expect(got.from).toBeGreaterThanOrEqual(0)
  })

  it("handles an empty document", () => {
    expect(resolveViewSelection("", { from: 4, to: 9, context: "abc" })).toEqual({ from: 0, to: 0 })
  })
})

describe("sanitizeViewPositions", () => {
  it("drops malformed entries and keeps well-formed ones", () => {
    const got = sanitizeViewPositions({
      good: { scrollTop: 120, selection: { from: 3, to: 5, context: "ab" } },
      noSelection: { scrollTop: 10 },
      negative: { scrollTop: -5 },
      bad: "x",
      nan: { scrollTop: Number.NaN },
      badSelection: { scrollTop: 1, selection: { from: "a" } },
    })
    expect(got.good).toEqual({ scrollTop: 120, selection: { from: 3, to: 5, context: "ab" } })
    expect(got.noSelection).toEqual({ scrollTop: 10 })
    expect(got.negative).toEqual({ scrollTop: 0 })
    expect(got.badSelection).toEqual({ scrollTop: 1 })
    expect(Object.keys(got).sort()).toEqual(["badSelection", "good", "negative", "noSelection"])
  })

  it("returns an empty record for non-objects and caps the count", () => {
    expect(sanitizeViewPositions(null)).toEqual({})
    expect(sanitizeViewPositions([])).toEqual({})
    const many = Object.fromEntries(
      Array.from({ length: MAX_VIEW_POSITIONS + 10 }, (_, i) => [`n${i}`, { scrollTop: i }]),
    )
    expect(Object.keys(sanitizeViewPositions(many))).toHaveLength(MAX_VIEW_POSITIONS)
  })
})

describe("live snapshots", () => {
  const live = {
    anchor: 7,
    head: 7,
    fingerprint: contentFingerprint("abc"),
    block: { index: 2, head: "abc" },
  }
  const selection = { from: 1, to: 1, context: "a", live }

  it("is exact for the same text and stale for another", () => {
    expect(liveSnapshotFor("abc", selection)).toMatchObject({
      kind: "live",
      anchor: 7,
      stale: false,
    })
    expect(liveSnapshotFor("abd", selection)).toMatchObject({ stale: true })
    expect(liveSnapshotFor("abc", { from: 1, to: 1, context: "a" })).toBeNull()
  })

  it("survives the session file and drops a damaged live part", () => {
    expect(sanitizeViewPositions({ n: { selection } }).n?.selection?.live).toEqual(live)
    const damaged = sanitizeViewPositions({
      n: { selection: { ...selection, live: { anchor: "x" } } },
    })
    expect(damaged.n?.selection?.live).toBeUndefined()
    expect(damaged.n?.selection?.from).toBe(1)
  })
})
