// Promotes one branch into the next: `npm run promote -- beta` merges dev into beta,
// `npm run promote -- main` merges beta into main. The path groups in
// scripts/dev-only-paths.txt determine which development files each target receives.
// Nothing is pushed unless `--push` is given. The working tree must be clean, and the local
// branches must match their copies on origin.
import { execFileSync } from "node:child_process"
import console from "node:console"
import { resolve } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import semver from "semver"
import { parsePromotionPaths, PROMOTION_PATHS_FILE } from "./promotion-paths.mjs"

const FLOW = { beta: "dev", main: "beta" }

export function frozenBetaReason({ devVersion, betaVersion, tags }) {
  if (semver.gt(devVersion, betaVersion) && !tags.includes(`v${betaVersion}`)) {
    return `beta ${betaVersion} is not released yet; bring fixes with git cherry-pick -x.`
  }
  return null
}

function fail(message) {
  console.error(`promote: ${message}`)
  process.exit(1)
}

function git(...gitArgs) {
  return execFileSync("git", gitArgs, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim()
}

function gitMayFail(...gitArgs) {
  try {
    return { ok: true, output: git(...gitArgs) }
  } catch (error) {
    return { ok: false, output: `${error.stdout ?? ""}${error.stderr ?? ""}`.trim() }
  }
}

function run(args) {
  const target = args.find((arg) => !arg.startsWith("--"))
  const push = args.includes("--push")
  if (!FLOW[target]) fail("usage: npm run promote -- beta|main [--push]")
  const source = FLOW[target]

  if (git("status", "--porcelain")) fail("the working tree has changes; commit them first.")
  const start = git("rev-parse", "--abbrev-ref", "HEAD")

  if (target === "beta") git("fetch", "--tags", "origin")
  else git("fetch", "origin")
  for (const branch of [source, target]) {
    const local = gitMayFail("rev-parse", "--verify", branch)
    const remote = gitMayFail("rev-parse", "--verify", `origin/${branch}`)
    if (!local.ok || !remote.ok) fail(`branch ${branch} or origin/${branch} is missing.`)
    if (local.output !== remote.output) {
      fail(`${branch} differs from origin/${branch}; pull or push it first.`)
    }
  }

  if (target === "beta") {
    const reason = frozenBetaReason({
      devVersion: JSON.parse(git("show", "dev:package.json")).version,
      betaVersion: JSON.parse(git("show", "beta:package.json")).version,
      tags: git("tag", "--list").split("\n"),
    })
    if (reason) fail(reason)
  }

  const { devOnly, devAndBeta } = parsePromotionPaths(git("show", `dev:${PROMOTION_PATHS_FILE}`))
  const excluded = target === "beta" ? devOnly : [...devOnly, ...devAndBeta]

  function restore() {
    if (gitMayFail("rev-parse", "--verify", "MERGE_HEAD").ok) gitMayFail("merge", "--abort")
    gitMayFail("checkout", start)
  }

  git("checkout", target)
  const merge = gitMayFail("merge", "--no-ff", "--no-commit", source)
  if (!gitMayFail("rev-parse", "--verify", "MERGE_HEAD").ok) {
    // "Already up to date": nothing to promote.
    gitMayFail("checkout", start)
    console.log(`promote: ${target} already holds everything from ${source}.`)
    process.exit(0)
  }

  if (target === "beta") {
    // Include paths deleted in old promotions and beta-only paths that dev's tree omits.
    const indexed = gitMayFail("ls-files", "-z", "--with-tree=dev", "--", ...devAndBeta)
    if (!indexed.ok) {
      restore()
      fail(`could not enumerate the agent files:\n${indexed.output}`)
    }
    const agentFiles = new Set(indexed.output.split("\0").filter(Boolean))
    if (agentFiles.size) {
      const restored = gitMayFail(
        "restore",
        "--source=dev",
        "--staged",
        "--worktree",
        "--",
        ...Array.from(agentFiles, (file) => `:(literal)${file}`),
      )
      if (!restored.ok) {
        restore()
        fail(`could not restore the agent files from dev:\n${restored.output}`)
      }
    }
  }

  // Development files go, in the index and on disk (dev keeps them; checking dev out restores them).
  // `-f`: the merge has just staged them, and git keeps staged files unless forced.
  const removed = gitMayFail("rm", "-r", "-q", "-f", "--ignore-unmatch", "--", ...excluded)
  if (!removed.ok) {
    restore()
    fail(`could not remove the development files:\n${removed.output}`)
  }

  const unmerged = git("diff", "--name-only", "--diff-filter=U")
  if (unmerged) {
    restore()
    fail(`conflicts outside the development files; resolve them by hand:\n${unmerged}`)
  }
  const leaked = git("ls-files", "--", ...excluded)
  if (leaked) {
    restore()
    fail(`development files would reach ${target}:\n${leaked}`)
  }

  git("commit", "-q", "-m", `chore(promote): ${source} → ${target}`)
  console.log(`promote: ${source} merged into ${target}.`)
  if (!merge.ok)
    console.log("promote: the conflicts were resolved using the development-file rules.")

  if (push) {
    git("push", "origin", target)
    console.log(`promote: pushed ${target}.`)
  }
  git("checkout", start)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2))
}
