import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"

import { findStalePaths } from "./check-project-map.mjs"

function temporaryRoot(t) {
  const root = mkdtempSync(path.join(tmpdir(), "project-map-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

test("resolves paths from the map, the root and tracked basenames", (t) => {
  const root = temporaryRoot(t)
  for (const file of [
    "docs/ai/local/nearby.ts",
    "src/from-root.ts",
    "src/nested/shared.rs",
    "src/nested/untracked.rs",
  ]) {
    const target = path.join(root, file)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, "")
  }
  const trackedByBasename = new Map([
    ["shared.rs", ["src/elsewhere/shared.rs", "src/nested/shared.rs"]],
    ["removed.rs", ["src/nested/removed.rs"]],
  ])
  const content = [
    "`local/nearby.ts`, `src/from-root.ts`, ``shared.rs``",
    "`removed.rs`, `untracked.rs` and `nowhere/shared.rs`",
    "`missing.ts`, `missing/folder/` and `missing.ts` again",
  ].join("\n")
  assert.deepEqual(
    [...findStalePaths(root, "docs/ai/MAP.md", content, trackedByBasename)],
    ["removed.rs", "untracked.rs", "nowhere/shared.rs", "missing.ts", "missing/folder/"],
  )
})

test("skips templates, known runtime files and explicitly labeled references", (t) => {
  const content = [
    "`rg --files src/` `notes/<Name>.json` `src/use-block-*.ts` `.md`",
    "`properties.json`, `.amby/sync/state.db`, `cache/custom.json` (runtime), `dist/`",
    "`exported.json` (runtime export), `missing.rs`",
    "`external/file.ts` (external plugin repository) `same-line.rs`",
    "`archived.md` (local archive)",
    "`report.md`",
  ].join("\n")
  assert.deepEqual(
    [...findStalePaths(temporaryRoot(t), "docs/ai/MAP.md", content, new Map())],
    ["missing.rs", "report.md"],
  )
})
