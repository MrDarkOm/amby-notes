import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import process from "node:process"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  compareReports,
  formatComparison,
  parseArguments,
  validateReport,
} from "./compare-scale-benchmark.mjs"

const SCRIPT = fileURLToPath(new globalThis.URL("./compare-scale-benchmark.mjs", import.meta.url))

function makeReport({ profile = "scale", results = [] } = {}) {
  return { profile, wallSeconds: 10, fixtureBytes: {}, results, failure: null }
}

function makeEntry(size, phase, wallSeconds, peakRssBytes) {
  return {
    size,
    phase,
    process: { wallSeconds, userSeconds: 0, systemSeconds: 0, peakRssBytes },
  }
}

function runCli(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" })
}

test("parseArguments parses required paths and optional threshold-percent", () => {
  assert.deepEqual(parseArguments(["a.json", "b.json"]), {
    baselinePath: "a.json",
    candidatePath: "b.json",
    thresholdPercent: 10,
  })
  assert.deepEqual(parseArguments(["a.json", "b.json", "--threshold-percent", "15.5"]), {
    baselinePath: "a.json",
    candidatePath: "b.json",
    thresholdPercent: 15.5,
  })
  assert.deepEqual(parseArguments(["--threshold-percent", "0", "a.json", "b.json"]), {
    baselinePath: "a.json",
    candidatePath: "b.json",
    thresholdPercent: 0,
  })
  for (const bad of [
    [],
    ["a.json"],
    ["a.json", "b.json", "c.json"],
    ["a.json", "b.json", "--threshold-percent"],
    ["a.json", "b.json", "--threshold-percent", "-1"],
    ["a.json", "b.json", "--threshold-percent", "abc"],
    ["a.json", "b.json", "--threshold-percent", "Infinity"],
    ["a.json", "b.json", "--threshold-percent", ""],
    ["a.json", "b.json", "--unknown", "5"],
    ["a.json", "b.json", "--threshold-percent", "5", "--threshold-percent", "10"],
  ]) {
    assert.throws(() => parseArguments(bad), `expected error for args: ${JSON.stringify(bad)}`)
  }
})

test("validateReport accepts valid reports and rejects malformed inputs and duplicates", () => {
  const valid = makeReport({
    results: [makeEntry(1000, "scale_generate", 1, 100), makeEntry(1000, "cold_open", 2.5, 5000)],
  })
  const parsed = validateReport(valid, "baseline")
  assert.equal(parsed.profile, "scale")
  assert.equal(parsed.entries.size, 1)
  assert.equal(parsed.entries.has("1000:cold_open"), true)
  assert.equal(parsed.entries.has("1000:scale_generate"), false)

  for (const bad of [
    null,
    [],
    "nope",
    { results: [] },
    { profile: "", results: [] },
    { profile: "scale", results: "nope" },
    makeReport({ results: [null] }),
    makeReport({
      results: [{ size: 0, phase: "cold_open", process: { wallSeconds: 1, peakRssBytes: 1 } }],
    }),
    makeReport({
      results: [{ size: 1000.5, phase: "cold_open", process: { wallSeconds: 1, peakRssBytes: 1 } }],
    }),
    makeReport({
      results: [{ size: 1000, phase: "", process: { wallSeconds: 1, peakRssBytes: 1 } }],
    }),
    makeReport({ results: [{ size: 1000, phase: "cold_open", process: null }] }),
    makeReport({
      results: [{ size: 1000, phase: "cold_open", process: { wallSeconds: -1, peakRssBytes: 1 } }],
    }),
    makeReport({
      results: [
        { size: 1000, phase: "cold_open", process: { wallSeconds: 1, peakRssBytes: Number.NaN } },
      ],
    }),
    makeReport({
      results: [makeEntry(1000, "cold_open", 1, 100), makeEntry(1000, "cold_open", 2, 200)],
    }),
    makeReport({
      results: [
        makeEntry(1000, "scale_generate", 1, 100),
        makeEntry(1000, "scale_generate", 2, 200),
      ],
    }),
  ]) {
    assert.throws(() => validateReport(bad, "test"))
  }
})

test("compareReports matches size and phase, excludes scale_generate, and flags > threshold", () => {
  const baseline = makeReport({
    profile: "scale",
    results: [
      makeEntry(50000, "scale_generate", 1, 1000),
      makeEntry(50000, "cold_open", 10, 1000),
      makeEntry(50000, "warm_open", 5, 2000),
    ],
  })
  const candidate = makeReport({
    profile: "scale",
    results: [
      makeEntry(50000, "scale_generate", 99, 999999),
      makeEntry(50000, "cold_open", 11, 1150), // wall +10% (not > 10), rss +15% (> 10 -> repeat)
      makeEntry(50000, "warm_open", 4, 2200), // wall -20%, rss +10% (not > 10)
    ],
  })
  const result = compareReports(baseline, candidate, { thresholdPercent: 10 })
  assert.equal(result.profile, "scale")
  assert.equal(result.thresholdPercent, 10)
  assert.equal(result.comparisons.length, 2)
  assert.deepEqual(result.onlyInBaseline, [])
  assert.deepEqual(result.onlyInCandidate, [])
  assert.equal(result.flaggedCount, 1)

  const cold = result.comparisons[0]
  assert.equal(cold.size, 50000)
  assert.equal(cold.phase, "cold_open")
  assert.equal(cold.wallSeconds.before, 10)
  assert.equal(cold.wallSeconds.after, 11)
  assert.equal(cold.wallSeconds.percentChange, 10)
  assert.equal(cold.wallSeconds.flagged, false)
  assert.equal(cold.peakRssBytes.percentChange, 15)
  assert.equal(cold.peakRssBytes.flagged, true)

  const warm = result.comparisons[1]
  assert.equal(warm.phase, "warm_open")
  assert.equal(warm.wallSeconds.percentChange, -20)
  assert.equal(warm.wallSeconds.flagged, false)
  assert.equal(warm.peakRssBytes.flagged, false)

  const text = formatComparison(result)
  assert.match(text, /50000\s+cold_open/)
  assert.match(text, /REPEAT/)
  assert.doesNotMatch(text, /scale_generate/)
})

test("compareReports handles zero baseline without Infinity or NaN", () => {
  const baseline = makeReport({
    results: [makeEntry(1000, "cold_open", 0, 0), makeEntry(1000, "warm_open", 0, 100)],
  })
  const candidate = makeReport({
    results: [makeEntry(1000, "cold_open", 0.5, 0), makeEntry(1000, "warm_open", 0, 100)],
  })
  const result = compareReports(baseline, candidate, { thresholdPercent: 10 })
  const cold = result.comparisons[0]
  assert.equal(cold.wallSeconds.percentChange, null)
  assert.equal(cold.wallSeconds.flagged, true)
  assert.equal(cold.peakRssBytes.percentChange, 0)
  assert.equal(cold.peakRssBytes.flagged, false)

  const warm = result.comparisons[1]
  assert.equal(warm.wallSeconds.percentChange, 0)
  assert.equal(warm.wallSeconds.flagged, false)

  const text = formatComparison(result)
  assert.doesNotMatch(text, /Infinity|NaN/)
  assert.match(text, /n\/a/)
})

test("compareReports reports partial overlap clearly", () => {
  const baseline = makeReport({
    results: [makeEntry(1000, "cold_open", 1, 100), makeEntry(1000, "search", 2, 200)],
  })
  const candidate = makeReport({
    results: [makeEntry(1000, "cold_open", 1, 100), makeEntry(10000, "cold_open", 5, 500)],
  })
  const result = compareReports(baseline, candidate, { thresholdPercent: 10 })
  assert.equal(result.comparisons.length, 1)
  assert.deepEqual(result.onlyInBaseline, [{ size: 1000, phase: "search" }])
  assert.deepEqual(result.onlyInCandidate, [{ size: 10000, phase: "cold_open" }])

  const text = formatComparison(result)
  assert.match(text, /Only in baseline \(1\): 1000\/search/)
  assert.match(text, /Only in candidate \(1\): 10000\/cold_open/)
})

test("compareReports rejects incompatible profiles and no overlap", () => {
  assert.throws(
    () =>
      compareReports(
        makeReport({ profile: "scale", results: [makeEntry(1000, "cold_open", 1, 100)] }),
        makeReport({ profile: "test", results: [makeEntry(1000, "cold_open", 1, 100)] }),
        { thresholdPercent: 10 },
      ),
    /incompatible profile/i,
  )
  assert.throws(
    () =>
      compareReports(
        makeReport({ profile: "scale", results: [makeEntry(1000, "cold_open", 1, 100)] }),
        makeReport({ profile: "scale", results: [makeEntry(1000, "warm_open", 1, 100)] }),
        { thresholdPercent: 10 },
      ),
    /no overlapping/i,
  )
  assert.throws(
    () =>
      compareReports(
        makeReport({ profile: "scale", results: [makeEntry(1000, "scale_generate", 1, 100)] }),
        makeReport({ profile: "scale", results: [makeEntry(1000, "scale_generate", 2, 200)] }),
        { thresholdPercent: 10 },
      ),
    /no overlapping/i,
  )
})

test("CLI exits 0 on regression (report-only) and non-zero on malformed input", () => {
  const dir = mkdtempSync(join(tmpdir(), "amby-scale-compare-"))
  try {
    const basePath = join(dir, "baseline.json")
    const candPath = join(dir, "candidate.json")
    const badPath = join(dir, "bad.json")
    writeFileSync(
      basePath,
      JSON.stringify(makeReport({ results: [makeEntry(1000, "cold_open", 10, 1000)] })),
    )
    writeFileSync(
      candPath,
      JSON.stringify(makeReport({ results: [makeEntry(1000, "cold_open", 15, 1000)] })),
    )
    writeFileSync(badPath, "{ not json")

    const ok = runCli([basePath, candPath, "--threshold-percent", "10"])
    assert.equal(ok.status, 0, ok.stderr)
    assert.match(ok.stdout, /REPEAT/)
    assert.match(ok.stdout, /1000\s+cold_open/)

    const bad = runCli([badPath, candPath])
    assert.notEqual(bad.status, 0)
    assert.match(bad.stderr, /invalid json|error/i)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("failed phases cannot be mistaken for an improvement on the surviving phases", () => {
  const report = makeReport({ results: [makeEntry(1000, "cold_open", 1, 200)] })
  const failed = { ...report, failure: { size: 1000, phase: "warm_open", error: "timeout" } }
  assert.throws(() => compareReports(report, failed), /candidate.*failed/)
})

test("exactly ten percent at decimal precision does not trigger a repeat", () => {
  const report = (seconds) => makeReport({ results: [makeEntry(1000, "warm_open", seconds, 200)] })
  assert.equal(compareReports(report(1), report(1.1)).flaggedCount, 0)
})
