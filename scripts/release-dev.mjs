import { execFileSync } from "node:child_process"
import console from "node:console"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { parseReleaseTag } from "./update-channels.mjs"

export function planDevRelease({ branch, dirty, head, originHead, version, tags }) {
  if (branch !== "dev") throw new Error("the current branch must be dev.")
  if (dirty) throw new Error("the working tree has changes; commit them first.")
  if (!originHead || head !== originHead) {
    throw new Error("dev differs from origin/dev; pull or push it first.")
  }

  const baseTag = `v${version}`
  parseReleaseTag(baseTag, version)
  const betaPrefix = `${baseTag}-beta.`
  const prefix = `${baseTag}-dev.`
  let latest = 0n
  for (const tag of tags) {
    if (
      tag === baseTag ||
      (tag.startsWith(betaPrefix) && /^[1-9]\d*$/.test(tag.slice(betaPrefix.length)))
    ) {
      throw new Error(
        `Version ${version} already belongs to beta or stable (${tag}); the version on dev must be raised first.`,
      )
    }
    if (!tag.startsWith(prefix)) continue
    const sequence = tag.slice(prefix.length)
    if (!/^[1-9]\d*$/.test(sequence)) continue
    const number = BigInt(sequence)
    if (number > latest) latest = number
  }
  const { tag } = parseReleaseTag(`${prefix}${latest + 1n}`, version)
  return { tag, commit: head }
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()
}

function run(args) {
  const push = args.length === 1 && args[0] === "--push"
  if (args.length > 0 && !push) throw new Error("usage: npm run release:dev -- [--push]")

  git("fetch", "--tags", "origin", "+refs/heads/dev:refs/remotes/origin/dev")
  const { version } = JSON.parse(readFileSync("package.json", "utf8"))
  const { tag, commit } = planDevRelease({
    branch: git("branch", "--show-current"),
    dirty: git("status", "--porcelain", "--untracked-files=normal").length > 0,
    head: git("rev-parse", "HEAD"),
    originHead: git("rev-parse", "refs/remotes/origin/dev"),
    version,
    tags: git("tag", "--list").split("\n"),
  })

  if (!push) {
    console.log(`release:dev: dry run — ${tag} at ${commit}`)
    return
  }

  git("tag", "-a", tag, commit, "-m", `Amby ${tag}`)
  const ref = `refs/tags/${tag}`
  git("push", "--no-follow-tags", "origin", `${ref}:${ref}`)
  console.log(`release:dev: pushed ${tag} at ${commit}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    run(process.argv.slice(2))
  } catch (error) {
    console.error(`release:dev: ${error.stderr?.trim() || error.message}`)
    process.exitCode = 1
  }
}
