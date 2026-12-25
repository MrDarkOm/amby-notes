import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import process from "node:process"
import test from "node:test"
import { findStalePaths } from "./check-project-map.mjs"

function fixture(context, { agentFiles = true, devOnlyFile = null } = {}) {
  const root = mkdtempSync(join(tmpdir(), "amby maps "))
  context.after(() => rmSync(root, { force: true, recursive: true }))
  const write = (file, text) => {
    const destination = join(root, file)
    mkdirSync(dirname(destination), { recursive: true })
    writeFileSync(destination, text)
  }
  for (const directory of [
    "src",
    "src-tauri",
    "crates",
    "docs",
    "scripts",
    "tests",
    "site",
    "sync",
  ]) {
    mkdirSync(join(root, directory))
  }
  for (const file of ["scripts/check-project-map.mjs", "scripts/promotion-paths.mjs"]) {
    copyFileSync(resolve(file), join(root, file))
  }
  if (agentFiles) {
    write(
      "scripts/dev-only-paths.txt",
      "[dev-only]\ndocs/road\ndocs/audit\n[dev-and-beta]\nAGENTS.md\ndocs/ai\n",
    )
    write("AGENTS.md", "[Map](docs/ai/MAP.md)\n")
    write("CLAUDE.md", "@./AGENTS.md\n")
    write("GEMINI.md", "@./AGENTS.md\n")
    write("docs/ai/MAP.md", "[Plan](../road/plan.md) and `../road/plan.md`.\n")
    write("docs/ai/agent-context.md", "")
    write("docs/ai/agent-guidelines.md", "")
  }
  if (devOnlyFile) write(devOnlyFile, "Development material")
  const run = (binary, ...args) =>
    execFileSync(binary, args, {
      cwd: root,
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
      encoding: "utf8",
      stdio: "pipe",
    })
  run("git", "init")
  run("git", "add", ".")
  return {
    write,
    remove: (file) => rmSync(join(root, file)),
    check: () => run(process.execPath, "scripts/check-project-map.mjs"),
  }
}

test("beta permits missing links into the absent dev-only group", (context) => {
  const { check, write } = fixture(context)
  assert.match(check(), /Project navigation OK/)
  write("docs/ai/MAP.md", "[Other file](../roadmap/plan.md)\n")
  assert.throws(check, /broken local link: \.\.\/roadmap\/plan\.md/)
})

test("dev checks all links when any dev-only file is present", (context) => {
  const { check, write, remove } = fixture(context, { devOnlyFile: "docs/audit/audit.md" })
  assert.throws(check, /broken local link: \.\.\/road\/plan\.md/)
  remove("docs/audit/audit.md")
  assert.throws(check, /broken local link: \.\.\/road\/plan\.md/)
  write("docs/road/plan.md", "The plan")
  assert.match(check(), /Project navigation OK/)
})

test("main skips navigation checks without agent files or the path list", (context) => {
  const { check } = fixture(context, { agentFiles: false })
  assert.match(check(), /no local maps/)
})

function temporaryRoot(t) {
  const root = mkdtempSync(join(tmpdir(), "project-map-"))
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
    const target = join(root, file)
    mkdirSync(dirname(target), { recursive: true })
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
