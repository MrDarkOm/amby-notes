import assert from "node:assert/strict"
import { test } from "node:test"

import semver from "semver"

import { androidVersionCode } from "./android-version.mjs"

// The same table is checked in src-tauri/src/android_update/tests.rs: keep them equal.
const TABLE = [
  ["0.1.11-beta.1", 1_011_001],
  ["0.1.11-beta.399", 1_011_399],
  ["0.1.11-dev.1", 1_011_401],
  ["0.1.11-dev.598", 1_011_998],
  ["0.1.11", 1_011_999],
  ["0.1.12-beta.1", 1_012_001],
  ["0.2.0", 2_000_999],
  ["1.0.0", 1_000_000_999],
  ["2.99.999", 2_099_999_999],
]

test("the code of a release follows the full version", () => {
  for (const [version, code] of TABLE) assert.equal(androidVersionCode(version), code, version)
})

test("codes grow in the order of the versions", () => {
  const versions = TABLE.map(([version]) => version).sort(semver.compare)
  const codes = versions.map(androidVersionCode)
  assert.deepEqual(
    codes,
    [...codes].sort((a, b) => a - b),
  )
})

test("values out of range are refused", () => {
  for (const version of [
    "0.1.11-beta.400",
    "0.1.11-beta.0",
    "0.1.11-dev.599",
    "0.1.11-dev.0",
    "0.1000.0",
    "0.0.1000",
    "2.100.0",
    "3.0.0",
    "0.1.11-rc.1",
    "0.1.11-beta.01",
    "0.1.11+build",
    "v0.1.11",
    "0.1",
    "",
  ]) {
    assert.throws(() => androidVersionCode(version), undefined, version)
  }
})
