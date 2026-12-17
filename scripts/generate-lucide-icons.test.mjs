import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

import { syncLucideIconFiles } from "./generate-lucide-icons.mjs"

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

test("generates deterministic Lucide files and --check fails on a single-byte diff", async () => {
  const scratchDir = mkdtempSync(path.join(tmpdir(), "amby-lucide-gen-"))
  try {
    const first = await syncLucideIconFiles({ rootDir: ROOT_DIR, outDir: scratchDir, check: false })
    assert.equal(first.stale.length, 2)
    assert.ok(first.count > 2000)

    const second = await syncLucideIconFiles({ rootDir: ROOT_DIR, outDir: scratchDir, check: true })
    assert.deepEqual(second.stale, [])

    const namesPath = path.join(scratchDir, "lucide-names.ts")
    const original = readFileSync(namesPath, "utf8")
    writeFileSync(namesPath, `${original} `, "utf8")

    const afterCorrupt = await syncLucideIconFiles({
      rootDir: ROOT_DIR,
      outDir: scratchDir,
      check: true,
    })
    assert.equal(afterCorrupt.stale.length, 1)
    assert.ok(afterCorrupt.stale[0].endsWith("lucide-names.ts"))
  } finally {
    rmSync(scratchDir, { recursive: true, force: true })
  }
})
