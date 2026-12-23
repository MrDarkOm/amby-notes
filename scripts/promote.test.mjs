import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import process from "node:process"
import test from "node:test"

import { frozenBetaReason } from "./promote.mjs"

test("compares numeric versions and requires the exact final tag for a frozen beta", () => {
  const frozen = { devVersion: "0.1.10", betaVersion: "0.1.9" }
  assert.match(
    frozenBetaReason({ ...frozen, tags: ["v0.1.9-beta.1", "v0.1.8"] }),
    /beta 0\.1\.9 is not released yet/,
  )
  assert.equal(frozenBetaReason({ ...frozen, tags: ["v0.1.9"] }), null)
  assert.equal(frozenBetaReason({ ...frozen, devVersion: "0.1.9", tags: [] }), null)
})

const promoteScript = resolve("scripts/promote.mjs")

function fixture(context, devVersion = "0.1.11", legacyBeta = false) {
  const directory = mkdtempSync(join(tmpdir(), "amby promote "))
  context.after(() => rmSync(directory, { recursive: true, force: true }))
  const origin = join(directory, "origin.git")
  const checkout = join(directory, "checkout")
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_ALLOW_PROTOCOL: "file",
  }
  const gitAt = (cwd, ...args) =>
    execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" }).trim()
  const git = (...args) => gitAt(checkout, ...args)
  const writeVersion = (version) =>
    writeFileSync(join(checkout, "package.json"), JSON.stringify({ version }))

  gitAt(directory, "init", "--bare", origin)
  gitAt(directory, "init", "-b", "main", checkout)
  git("config", "user.name", "Amby test")
  git("config", "user.email", "test@example.invalid")
  git("remote", "add", "origin", origin)
  git("config", "remote.origin.tagOpt", "--no-tags")
  writeVersion("0.1.9")
  git("add", "package.json")
  git("commit", "-m", "stable")
  git("switch", "-c", "dev")
  const write = (file, content) => writeFileSync(join(checkout, file), content)
  const policyFile = "scripts/dev-only-paths.txt"
  mkdirSync(join(checkout, "scripts"))
  mkdirSync(join(checkout, "docs/road"), { recursive: true })
  write(policyFile, "AGENTS.md\n:(glob)**/MAP.md\ndocs/road\nscripts/dev-only-paths.txt\n")
  write("AGENTS.md", "old guide")
  write("docs/MAP.md", "unchanged map")
  write("docs/road/plan.md", "dev plan")
  writeVersion("0.1.10")
  git("add", ".")
  git("commit", "-m", "beta candidate")
  git("switch", "-c", "beta", "main")
  git("merge", "--no-ff", "--no-commit", "dev")
  if (legacyBeta) git("rm", "-rf", "AGENTS.md", "docs", policyFile)
  git("commit", "-m", "earlier promotion")
  git("switch", "dev")
  writeVersion(devVersion)
  write(
    policyFile,
    "[dev-only]\ndocs/road\n[dev-and-beta]\nAGENTS.md\n:(glob)**/MAP.md\nscripts/dev-only-paths.txt\n",
  )
  write("AGENTS.md", "current guide")
  write("feature.txt", "from dev")
  git("add", ".")
  git("commit", "-m", "dev work")
  git("push", "origin", "dev", "beta", "main")

  return {
    git,
    write,
    tagBetaOnOrigin: (tag) => gitAt(origin, "tag", tag, "beta"),
    promote: (target) =>
      execFileSync(process.execPath, [promoteScript, target], {
        cwd: checkout,
        env,
        encoding: "utf8",
        stdio: "pipe",
      }),
  }
}

test("refuses a frozen beta before checking out or merging", (context) => {
  const { git, promote, tagBetaOnOrigin } = fixture(context)
  tagBetaOnOrigin("v0.1.10-beta.1")
  const beta = git("rev-parse", "beta")
  assert.throws(() => promote("beta"), /beta 0\.1\.10 is not released yet.*cherry-pick/i)
  assert.equal(git("branch", "--show-current"), "dev")
  assert.equal(git("rev-parse", "beta"), beta)
  assert.equal(git("status", "--porcelain"), "")
})

test("allows the same version on dev and beta", (context) => {
  const { git, promote } = fixture(context, "0.1.10")
  assert.match(promote("beta"), /dev merged into beta/)
  assert.equal(git("show", "beta:feature.txt"), "from dev")
  assert.equal(git("show", "beta:AGENTS.md"), "current guide")
  assert.equal(git("ls-tree", "-r", "--name-only", "beta", "docs/road"), "")
})

test("fetches a final tag from origin and allows the next beta promotion", (context) => {
  const { git, promote, tagBetaOnOrigin } = fixture(context)
  tagBetaOnOrigin("v0.1.10")
  assert.equal(git("tag", "--list"), "")
  assert.match(promote("beta"), /dev merged into beta/)
  assert.equal(git("tag", "--list"), "v0.1.10")
  assert.deepEqual(JSON.parse(git("show", "beta:package.json")), { version: "0.1.11" })
})

test("still promotes beta to main before beta has a final tag", (context) => {
  const { git, promote } = fixture(context)
  assert.match(promote("main"), /beta merged into main/)
  assert.deepEqual(JSON.parse(git("show", "main:package.json")), { version: "0.1.10" })
})

test("restores dev's agent files after legacy deletion, replaces beta edits, and strips them on main", (context) => {
  const { git, promote, write, tagBetaOnOrigin } = fixture(context, "0.1.10", true)
  assert.equal(git("ls-tree", "-r", "--name-only", "beta", "AGENTS.md", "docs"), "")
  assert.match(promote("beta"), /dev merged into beta/)
  assert.equal(git("show", "beta:AGENTS.md"), "current guide")
  assert.equal(git("show", "beta:docs/MAP.md"), "unchanged map")
  assert.equal(
    git("show", "beta:scripts/dev-only-paths.txt"),
    git("show", "dev:scripts/dev-only-paths.txt"),
  )
  assert.equal(git("ls-tree", "-r", "--name-only", "beta", "docs/road"), "")

  git("switch", "beta")
  write("docs/MAP.md", "beta edit")
  write("MAP.md", "map present only on beta")
  git("add", ".")
  git("commit", "-m", "beta corrections")
  git("push", "origin", "beta")
  tagBetaOnOrigin("v0.1.10")

  git("switch", "dev")
  write("package.json", JSON.stringify({ version: "0.1.11" }))
  write("AGENTS.md", "next guide")
  git("commit", "-am", "next dev cycle")
  git("push", "origin", "dev")
  assert.match(promote("beta"), /dev merged into beta/)
  assert.equal(git("show", "beta:AGENTS.md"), "next guide")
  assert.equal(git("show", "beta:docs/MAP.md"), "unchanged map")
  assert.equal(git("ls-tree", "-r", "--name-only", "beta", "MAP.md", "docs/road"), "")

  git("push", "origin", "beta")
  assert.equal(git("ls-tree", "-r", "--name-only", "main"), "package.json")
  assert.match(promote("main"), /beta merged into main/)
  assert.deepEqual(git("ls-tree", "-r", "--name-only", "main").split("\n"), [
    "feature.txt",
    "package.json",
  ])
})
