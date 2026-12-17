import process from "node:process"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

import { analyzeManifest } from "./measure-startup.mjs"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const scratchRoot = path.resolve(repoRoot, "target/w2")
const cliPath = path.resolve(repoRoot, "scripts/measure-startup.mjs")

function withFixture(manifest, assets, callback) {
  mkdirSync(scratchRoot, { recursive: true })
  const distDir = mkdtempSync(path.join(scratchRoot, "measure-startup-fixture-"))
  try {
    mkdirSync(path.join(distDir, ".vite"), { recursive: true })
    writeFileSync(path.join(distDir, "index.html"), "<!doctype html>")
    writeFileSync(path.join(distDir, ".vite/manifest.json"), JSON.stringify(manifest))
    for (const [file, content] of Object.entries(assets)) {
      const assetPath = path.join(distDir, file)
      mkdirSync(path.dirname(assetPath), { recursive: true })
      writeFileSync(assetPath, content)
    }
    return callback(distDir)
  } finally {
    rmSync(distDir, { recursive: true, force: true })
  }
}

const graphManifest = {
  "index.html": {
    file: "assets/index.js",
    imports: ["entry-a.js", "shared.js", "shared-alias.js", "shared.js"],
    dynamicImports: ["lazy.js"],
    css: ["assets/base.css"],
  },
  "entry-a.js": {
    file: "assets/a.js",
    imports: ["shared.js", "index.html"],
    dynamicImports: ["lazy.js"],
    css: ["assets/shared.css"],
  },
  "shared.js": {
    file: "assets/shared.js",
    imports: ["entry-a.js"],
    dynamicImports: ["lazy-child.js"],
    css: ["assets/shared.css"],
  },
  "shared-alias.js": {
    file: "assets/shared.js",
    imports: ["shared.js"],
  },
  "lazy.js": {
    file: "assets/lazy.js",
    imports: ["shared.js", "lazy-child.js"],
    dynamicImports: ["lazy-child.js"],
    css: ["assets/lazy.css", "assets/shared.css"],
  },
  "lazy-child.js": {
    file: "assets/lazy-child.js",
    imports: ["lazy.js"],
    dynamicImports: ["index.html"],
    css: ["assets/lazy.css"],
  },
}

const graphAssets = {
  "assets/index.js": "i",
  "assets/a.js": "aa",
  "assets/shared.js": "sss",
  "assets/lazy.js": "llll",
  "assets/lazy-child.js": "ccccc",
  "assets/base.css": "base",
  "assets/shared.css": "shared",
  "assets/lazy.css": "lazy",
}

test("counts unique static and dynamic-only JS and splits reachable CSS", () => {
  withFixture(graphManifest, graphAssets, (distDir) => {
    const result = analyzeManifest(graphManifest, distDir)

    assert.deepEqual(result.staticJs, {
      files: ["assets/a.js", "assets/index.js", "assets/shared.js"],
      count: 3,
      bytes: 6,
    })
    assert.deepEqual(result.dynamicOnlyJs, {
      files: ["assets/lazy-child.js", "assets/lazy.js"],
      count: 2,
      bytes: 9,
    })
    assert.deepEqual(result.staticCss, {
      files: ["assets/base.css", "assets/shared.css"],
      count: 2,
      bytes: 10,
    })
    assert.deepEqual(result.dynamicOnlyCss, {
      files: ["assets/lazy.css"],
      count: 1,
      bytes: 4,
    })
  })
})

test("reports missing roots, graph references, and emitted assets", () => {
  withFixture({}, {}, (distDir) => {
    assert.throws(() => analyzeManifest({}, distDir), /manifest entry "index\.html" is missing/)
  })

  withFixture(
    { "index.html": { file: "assets/index.js", imports: ["missing.js"] } },
    { "assets/index.js": "i" },
    (distDir) => {
      assert.throws(
        () =>
          analyzeManifest(
            { "index.html": { file: "assets/index.js", imports: ["missing.js"] } },
            distDir,
          ),
        /missing manifest entry "missing\.js" referenced by static import from "index\.html"/,
      )
    },
  )

  withFixture({ "index.html": { file: "assets/missing.js" } }, {}, (distDir) => {
    assert.throws(
      () => analyzeManifest({ "index.html": { file: "assets/missing.js" } }, distDir),
      /missing emitted asset "assets\/missing\.js"/,
    )
  })
})

test("prints measurements from a supplied dist directory", () => {
  withFixture(
    { "index.html": { file: "assets/index.js" } },
    { "assets/index.js": "entry", "assets/site.css": "css" },
    (distDir) => {
      const output = execFileSync(process.execPath, [cliPath, distDir], {
        encoding: "utf8",
      })
      assert.match(output, /Static JS: 1 file, 5 bytes/)
      assert.match(output, /Dynamic-only JS: 0 files, 0 bytes/)
      assert.match(output, /Static CSS: 0 files, 0 bytes/)
      assert.match(output, /Dynamic-only CSS: 0 files, 0 bytes/)
    },
  )
})
