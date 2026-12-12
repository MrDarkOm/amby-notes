# Tooling map

The command source of truth is [package.json](../package.json), not copied
command lists in historical plans. Use Node.js 20.19+ or 22.12+, npm 10+, and Rust.

Local emoji resources: `npm run emoji:prepare` ([prepare-noto-emoji.mjs](prepare-noto-emoji.mjs)) imports a
pinned official Noto/Unicode release, verifies checksums and generates the manifest,
picker additions and shipped licenses. Search vocabulary: `npm run emoji:prepare-search`
([prepare-emoji-search.mjs](prepare-emoji-search.mjs)) imports pinned CLDR annotations
and licenses with source checksums. See [contract](../docs/emoji-icons.md).
SVG optimization uses pinned SVGO (development dependency only), preserves license
comments and records both original Git blobs and optimized output hashes. No Python is needed.

| Task                                                                                                               | Owner / command                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent map links, inline paths, reachability and size                                                               | [check-project-map.mjs](check-project-map.mjs), `npm run docs:check`                                                                                                                                                                                  |
| Missing and obsolete localization keys                                                                             | [check-locale-keys.mjs](check-locale-keys.mjs), `node scripts/check-locale-keys.mjs`                                                                                                                                                                  |
| Version consistency                                                                                                | [check-version-sync.mjs](check-version-sync.mjs), `npm run version:check`                                                                                                                                                                             |
| Signed update channels, release tag parsing, full release version for signing and Windows MSI version mapping      | [update-channels.mjs](update-channels.mjs), [update-channels.test.mjs](update-channels.test.mjs); release workflow publishes `stable.json`, `beta.json`, and `dev.json` on the orphaned `update-feed` branch                                          |
| Dev tag preview and push at the package version                                                                    | [release-dev.mjs](release-dev.mjs), [release-dev.test.mjs](release-dev.test.mjs), `npm run release:dev`                                                                                                                                               |
| Generated binding drift                                                                                            | [check-bindings.mjs](check-bindings.mjs), `npm run bindings:check`                                                                                                                                                                                    |
| Plugin signing keys                                                                                                | [rotate-module-key.mjs](rotate-module-key.mjs), `npm run modules:new-key`, [module-signing-key.mjs](module-signing-key.mjs), [module-signing-key.test.mjs](module-signing-key.test.mjs)                                                               |
| Bundled CLI                                                                                                        | [prepare-cli-sidecar.mjs](prepare-cli-sidecar.mjs), [check-bundled-cli.mjs](check-bundled-cli.mjs), [installer checks](../.github/workflows/check-cli-bundles.yml), `npm run build:desktop`, [Tauri bundle overlay](../src-tauri/tauri.cli.conf.json) |
| Native storage contract / UI smoke                                                                                 | [run-native-contract.mjs](run-native-contract.mjs), [run-native-ui.mjs](run-native-ui.mjs), [run-native-task-board.mjs](run-native-task-board.mjs)                                                                                                    |
| Large-vault / database / debug benchmarks                                                                          | [run-large-e2e.mjs](run-large-e2e.mjs), [generate-database-fixture.mjs](generate-database-fixture.mjs), [run-database-benchmark.mjs](run-database-benchmark.mjs), [benchmark-debug.mjs](benchmark-debug.mjs)                                          |
| macOS debug-binary signing for the Keychain prompt (cargo runner from [.cargo/config.toml](../.cargo/config.toml)) | [dev-sign-run.sh](dev-sign-run.sh), `npm run dev:sign-check`, [docs/dev-signing.md](../docs/dev-signing.md)                                                                                                                                           |
| Rust dependency audit                                                                                              | [audit-rust.sh](audit-rust.sh)                                                                                                                                                                                                                        |
| Sync requirement coverage (`sync/` tests name every О/Р/С)                                                         | [sync-req-check.mjs](sync-req-check.mjs), `npm run sync:req-check`; workspace commands in [sync/MAP.md](../sync/MAP.md)                                                                                                                               |
| Icons / CSS density transform                                                                                      | [generate-app-icons.mjs](generate-app-icons.mjs), [postcss-density-scale.mjs](postcss-density-scale.mjs)                                                                                                                                              |
| Website and real browser demo                                                                                      | [build-site.mjs](build-site.mjs), `npm run build:site`; [website map](../site/MAP.md)                                                                                                                                                                 |
| Frontend build / tests / unused-code checks                                                                        | [vite.config.ts](../vite.config.ts), [dev-plugin-checkouts.mjs](dev-plugin-checkouts.mjs), [vitest.config.ts](../vitest.config.ts), [knip.json](../knip.json)                                                                                         |
| Real-browser editor checks (WebKit)                                                                                | [playwright.config.ts](../playwright.config.ts), `npm run test:browser`; first `npm run test:browser:install`. See [the verification map](../tests/MAP.md)                                                                                            |
| Design-system counts and reference JSON                                                                            | [design-audit.mjs](design-audit.mjs), `npm run design:audit`, [baseline](design-audit-baseline.json)                                                                                                                                                  |
| CSS split equivalence and cascade-order check                                                                      | [css-split-check.mjs](css-split-check.mjs), [css-split-check.test.mjs](css-split-check.test.mjs), `node scripts/css-split-check.mjs`                                                                                                                  |
| Token inventory and v1 → v2 codemod                                                                                | [token-inventory.mjs](token-inventory.mjs), [token-inventory.test.mjs](token-inventory.test.mjs), [codemod-tokens.mjs](codemod-tokens.mjs), [codemod-tokens.test.mjs](codemod-tokens.test.mjs)                                                        |
| CI gates and release automation                                                                                    | [.github/workflows/](../.github/workflows/)                                                                                                                                                                                                           |

The design audit reports counts per TSX and CSS file. Use
`npm run --silent design:audit -- --json` for JSON or use
`--check` to enforce the per-file ratchets, shared menu-role boundary, and hard zero
limits for unallowlisted colour literals and time values outside the [token stylesheets](../src/themes/tokens/). Add
`--baseline scripts/design-audit-baseline.json` after the npm argument separator to lower the reference when counts drop.
Omitted per-file metrics are zero. The audit counts static utility text and inline style
properties visible in TSX, and literal colours and times in CSS declarations.
Stored-colour selector exceptions and fixed declaration exceptions live in the audit.

Signing keys come from Keychain or `AMBY_MODULE_SIGNING_KEY`. Plugin `.amby-pkg` builds live in each
plugin repository, for example `MrDarkOm/AmbyNotes-CreativeWorkshop` (external plugin repository).

`npm run docs:check` resolves file paths in inline code relative to the document, then the
repository root. A bare filename can also match a tracked file elsewhere in the tree. Put
(runtime) immediately after a filename generated or stored at runtime. Lines marked
(external …) or (local archive) are skipped by the inline-path check.

`npm run verify` aliases the full gate, including formatting, Knip, Rust checks,
tests and binding drift. `verify:fast` is for iteration. Every completed batch
still requires `npm run build`; do not weaken checks to make a batch pass.

For releases read [the cumulative release rules](../docs/ai/agent-guidelines.md#public-change-log-and-cumulative-releases)
and [update-system.md](../docs/update-system.md). Every change updates
[upd_next.md](../updates/upd_next.md), but ordinary changes do not bump a version.
Build outputs and machine-specific benchmark evidence must not be committed.

The [root Cargo workspace](../Cargo.toml) shares `target/` across `amby-core` and the desktop app.
Run `cargo test --locked -p amby-core` for core tests or `npm run rust:test` for both crates.
The [Rust CI gate](../.github/workflows/verify.yml) checks the standalone core on each platform
and checks its dependency tree for Tauri. Sync keeps its own workspace and target directory.

[Promotion](promote.mjs) guards frozen beta until its final tag exists. Beta takes dev's
agent files. Main drops both [path groups](dev-only-paths.txt). The
[navigation checker](check-project-map.mjs) allows links into the absent dev-only group on beta. See [promotion tests](promote.test.mjs) and
[navigation tests](check-project-map.test.mjs).

[install/](install/) holds the one-line terminal installers (`install.sh` for macOS and Linux,
`install.ps1` for Windows); the release workflow fills in the version and attaches them.
