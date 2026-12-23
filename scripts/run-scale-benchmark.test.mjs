import assert from "node:assert/strict"
import test from "node:test"
import {
  FIXTURES,
  PHASES,
  parseArguments,
  parseScaleLine,
  parseTimeOutput,
  phaseCommand,
  requiredFreeBytes,
} from "./run-scale-benchmark.mjs"

test("arguments have defaults and are checked", () => {
  assert.deepEqual(parseArguments([]), { sizes: [1000, 10000], profile: "scale", phases: PHASES })
  assert.deepEqual(
    parseArguments(["--sizes", "50000", "--profile", "test", "--phases", "search,db_query"]),
    { sizes: [50000], profile: "test", phases: ["search", "db_query"] },
  )
  for (const bad of [
    ["--sizes", "5000"],
    ["--profile", "release"],
    ["--phases", "nothing"],
    ["--sizes"],
    ["--other", "1"],
  ])
    assert.throws(() => parseArguments(bad))
})

test("the result line is found after a test name", () => {
  const stdout = 'running 1 test\ntest a::b ... SCALE_JSON={"size":1000}\nok\n'
  assert.deepEqual(parseScaleLine(stdout), { size: 1000 })
  assert.throws(() => parseScaleLine("running 0 tests\n"))
})

test("time -l output gives bytes and seconds", () => {
  const stderr =
    "        1.50 real         1.00 user         0.25 sys\n" +
    "            10485760  maximum resident set size\n"
  assert.deepEqual(parseTimeOutput(stderr), {
    wallSeconds: 1.5,
    userSeconds: 1,
    systemSeconds: 0.25,
    peakRssBytes: 10485760,
  })
  assert.throws(() => parseTimeOutput(""))
})

test("a phase runs awake, and Spotlight skips its vaults", () => {
  assert.deepEqual(phaseCommand("/b", "search").slice(0, 6), [
    "/usr/bin/caffeinate",
    "-i",
    "/usr/bin/time",
    "-l",
    "/b",
    "--exact",
  ])
  assert.ok(phaseCommand("/b", "search").includes("scale_bench_tests::search"))
  assert.match(FIXTURES, /\.noindex$/u)
})

test("the largest size needs more free space", () => {
  assert.equal(requiredFreeBytes([1000]), 30e9)
  assert.equal(requiredFreeBytes([1000, 100000]), 40e9)
})
