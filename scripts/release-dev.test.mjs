import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import process from "node:process"
import test from "node:test"

import { planDevRelease } from "./release-dev.mjs"

const version = "0.1.9"
const state = { branch: "dev", dirty: false, head: "abc", originHead: "abc", version, tags: [] }

test("plans the next dev tag without a numeric installer limit", () => {
  assert.deepEqual(planDevRelease(state), { tag: "v0.1.9-dev.1", commit: "abc" })
  const tags = [
    "v0.1.8",
    "v0.1.8-beta.98",
    "v0.1.8-dev.9999999999999999999999",
    "v0.1.10-dev.9999999999999999999999",
    "v0.1.9-dev.9007199254740993",
    "v0.1.9-dev.9007199254740992",
    "v0.1.9-dev.09007199254740994",
    "v0.1.9-dev.9007199254740995.extra",
  ]
  assert.deepEqual(planDevRelease({ ...state, tags }), {
    tag: "v0.1.9-dev.9007199254740994",
    commit: "abc",
  })
})

test("refuses ineligible worktrees and versions with a stable or beta tag at the Dev base", () => {
  for (const [patch, error] of [
    [{ branch: "feat/dev-update-channel" }, /branch.*dev/i],
    [{ dirty: true }, /working tree/i],
    [{ originHead: "def" }, /differs from origin\/dev/i],
    [{ originHead: "" }, /origin\/dev/i],
    [{ version: "0.1.9-beta.1" }, /version/i],
    [{ tags: ["v0.1.9"] }, /already belongs to beta or stable.*version on dev must be raised/i],
    [
      { tags: ["v0.1.9-beta.1"] },
      /already belongs to beta or stable.*version on dev must be raised/i,
    ],
  ]) {
    assert.throws(() => planDevRelease({ ...state, ...patch }), error)
  }
})

test("CLI fetches origin and previews without creating a tag", (context) => {
  const directory = mkdtempSync(join(tmpdir(), "amby release dev "))
  context.after(() => rmSync(directory, { recursive: true, force: true }))
  const origin = join(directory, "origin.git")
  const cwd = join(directory, "checkout")
  const script = resolve("scripts/release-dev.mjs")
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_ALLOW_PROTOCOL: "file",
  }
  const gitAt = (cwd, ...args) =>
    execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" }).trim()
  const git = (...args) => gitAt(cwd, ...args)
  gitAt(directory, "init", "--bare", origin)
  gitAt(directory, "init", "-b", "dev", cwd)
  git("config", "user.name", "Amby test")
  git("config", "user.email", "test@example.invalid")
  git("remote", "add", "origin", origin)
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ version }))
  git("add", "package.json")
  git("commit", "-m", "fixture")
  git("push", "origin", "dev")
  const head = git("rev-parse", "HEAD")
  gitAt(origin, "tag", "v0.1.9-dev.4", head)
  const run = (...args) =>
    execFileSync(process.execPath, [script, ...args], { cwd, env, encoding: "utf8", stdio: "pipe" })

  const preview = run()
  assert.match(preview, /dry run/i)
  assert.match(preview, /v0\.1\.9-dev\.5/)
  assert.ok(preview.includes(head))
  assert.equal(git("tag", "--list"), "v0.1.9-dev.4")
  assert.throws(() => run("--unknown"), /usage/i)
  writeFileSync(join(cwd, "untracked"), "")
  assert.throws(() => run(), /working tree/i)
})
