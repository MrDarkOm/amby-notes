---
name: amby-release
description: Use in Amby Notes when the owner asks to commit and push the accumulated changes ("закоммить и запушь", "выпусти версию"), to promote dev → beta → main, or to tag or publish a release.
---

# Cumulative release in Amby

Read the [release rules](../../../docs/ai/agent-guidelines.md#public-change-log-and-cumulative-releases)
before starting. The owner must explicitly authorize each push, promotion, tag, publication and version
raise. The authorized beta cycle includes the dev version raise after the first beta tag. A request to
commit and push accumulated work delivers it at the current version. Never propose a version raise
unprompted.

## Prepare and promote

1. Review the complete working diff and preserve unrelated changes. Before beta promotion, curate
   `updates/upd_next.md` into the dated `updates/upd_<version>.md` for the current package version, and write the
   version's "What's new" page (release rules).
2. Run `npm run version:check`, `npm run verify`, and `npm run build`. Verify native packaging when
   desktop behavior changes. Commit and push the authorized batch when the checks pass or the
   owner explicitly accepts a named failure.
3. Before promoting to beta, run `git cherry -v dev beta` and account for every `+`. Conflict resolutions,
   release notes and promotion commits can legitimately remain unmatched.
4. With authorization, run `npm run promote -- beta` and tag `v<version>-beta.1` on beta. Beta freezes
   and takes fixes only. Then raise dev to the next patch in the version manifests and lockfiles and
   start a fresh `updates/upd_next.md` on dev.
5. With authorization, run `npm run promote -- main` and tag `v<version>` on main. The final tag opens
   the next beta promotion. Keep plain numbers in version files and suffixes in prerelease tags.

Preview a Dev tag with `npm run release:dev`. With authorization, use `npm run release:dev -- --push`
for `v<version>-dev.N` at dev's package version. A beta or stable tag at that base requires an
authorized dev version raise first. A tag that triggers automatic publication requires approval
for publication before the tag is pushed.

Beta receives dev's agent instructions, skills and maps. Plans and audits stay on dev.
Main excludes both path groups in `scripts/dev-only-paths.txt`. Never merge beta into dev, since
that can carry back deletions of plans and audits.

## Fix a frozen beta

- Fix on dev first. Make a separate commit with the fix, tests, beta version's release note and
  any affected map line. Keep refactoring, plans, audits and `updates/upd_next.md` separate.
- Use a temporary beta worktree, `git cherry-pick -x <hash>`, and focused tests on beta. Remove the
  worktree to free the branch for promotion. Avoid a permanent worktree or using `git stash`.
- Fix directly on beta if the affected code is gone from dev or the cherry-pick is too conflicted.
  Record what was done on dev. Bring a beta-first fix to dev immediately with `git cherry-pick -x <hash>`
  and run the focused tests there. Resolve small conflicts. For a large conflict in rewritten code,
  abort, bring the test first, and fix dev only if that test fails. Record the result in the commit
  or report.
