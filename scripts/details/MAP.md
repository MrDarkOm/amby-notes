# Tooling: how it works

Where the files are: [the overview](../MAP.md).

The design audit reports counts per TSX and CSS file. Use
`npm run --silent design:audit -- --json` for JSON or use
`--check` to enforce the per-file ratchets, shared menu-role boundary, and hard zero
limits for unallowlisted colour literals and time values outside the [token stylesheets](../../src/themes/tokens/). Add
`--baseline scripts/design-audit-baseline.json` after the npm argument separator to lower the reference when counts drop.
Omitted per-file metrics are zero. The audit counts static utility text and inline style
properties visible in TSX, and literal colours and times in CSS declarations.
Stored-colour selector exceptions and fixed declaration exceptions live in the audit.

Signing keys come from Keychain or `AMBY_MODULE_SIGNING_KEY`. Plugin `.amby-pkg` builds live in each
plugin repository, for example `MrDarkOm/AmbyNotes-CreativeWorkshop` (external plugin repository).

`npm run test:update-channels` runs every `scripts/*.test.mjs` with Node's test runner, in CI too.

`npm run docs:check` resolves file paths in inline code relative to the document, then the
repository root. A bare filename can also match a tracked file elsewhere in the tree. Put
(runtime) immediately after a filename generated or stored at runtime. Lines marked
(external …) or (local archive) are skipped by the inline-path check.

`npm run verify` aliases the full gate, including formatting, Knip, Rust checks,
tests and binding drift. `verify:fast` is for iteration. Every completed batch
still requires `npm run build`; do not weaken checks to make a batch pass.

For releases read [the cumulative release rules](../../docs/ai/agent-guidelines.md#public-change-log-and-cumulative-releases)
and [update-system.md](../../docs/update-system.md). Every change updates
[upd_next.md](../../updates/upd_next.md), but ordinary changes do not bump a version.
Build outputs and machine-specific benchmark evidence must not be committed.

The [root Cargo workspace](../../Cargo.toml) shares `target/` across `amby-core` and the desktop app.
Run `cargo test --locked -p amby-core` for core tests or `npm run rust:test` for both crates.
The [Rust CI gate](../../.github/workflows/verify.yml) checks the standalone core on each platform
and checks its dependency tree for Tauri. Sync keeps its own workspace and target directory.

[Promotion](../promote.mjs) guards frozen beta until its final tag exists. Beta takes dev's
agent files. Main drops both [path groups](../dev-only-paths.txt). The
[navigation checker](../check-project-map.mjs) allows links into the absent dev-only group on beta. See [promotion tests](../promote.test.mjs) and
[navigation tests](../check-project-map.test.mjs).

[install/](../install/) holds the one-line terminal installers (`install.sh` for macOS and Linux,
`install.ps1` for Windows); the release workflow fills in the version and attaches them.
