import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

import { syncEmojiLookupFile } from "./generate-emoji-lookup.mjs"

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

test("generates deterministic emoji lookup data and --check fails on a single-byte diff", () => {
  const scratchDir = mkdtempSync(path.join(tmpdir(), "amby-emoji-lookup-"))
  try {
    const first = syncEmojiLookupFile({ rootDir: ROOT_DIR, outDir: scratchDir, check: false })
    assert.equal(first.stale.length, 1)
    assert.ok(first.count > 5000)
    assert.equal(first.overrideCount, 8)

    const second = syncEmojiLookupFile({ rootDir: ROOT_DIR, outDir: scratchDir, check: true })
    assert.deepEqual(second.stale, [])

    const targetPath = path.join(scratchDir, "emoji-lookup-data.ts")
    const original = readFileSync(targetPath, "utf8")
    writeFileSync(targetPath, `${original} `, "utf8")

    const afterCorrupt = syncEmojiLookupFile({
      rootDir: ROOT_DIR,
      outDir: scratchDir,
      check: true,
    })
    assert.equal(afterCorrupt.stale.length, 1)
    assert.ok(afterCorrupt.stale[0].endsWith("emoji-lookup-data.ts"))
  } finally {
    rmSync(scratchDir, { recursive: true, force: true })
  }
})
