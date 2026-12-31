# Tooling map

Where things are. How they work, the rules and the traps: [details](details/MAP.md).

[Commands](../package.json) use Node 20.19+ or 22.12+, npm 10+ and Rust.

[Startup bytes](measure-startup.mjs) and [native timings](measure-native-startup.mjs) use the [test fixtures](../tests/MAP.md).

Emoji: `npm run emoji:prepare` ([prepare-noto-emoji.mjs](prepare-noto-emoji.mjs)) imports a
pinned Noto/Unicode release, verifies checksums and generates the manifest,
picker additions and licenses; `npm run emoji:prepare-search`
([prepare-emoji-search.mjs](prepare-emoji-search.mjs)) imports pinned CLDR annotations
with checksums. Offline: [emoji lookup](generate-emoji-lookup.mjs), [Lucide](generate-lucide-icons.mjs). [Contract](../docs/emoji-icons.md).
Pinned dev-only SVGO preserves license comments and records input Git blobs and output hashes.

- **Agent map links, inline paths, reachability and size** — [check-project-map.mjs](check-project-map.mjs), `npm run docs:check`
- **Missing and obsolete localization keys** — [check-locale-keys.mjs](check-locale-keys.mjs), `node scripts/check-locale-keys.mjs`
- **Version consistency** — [check-version-sync.mjs](check-version-sync.mjs), `npm run version:check`
- **Signed update channels, release tag parsing, full release version for signing and Windows MSI version mapping** — [update-channels.mjs](update-channels.mjs), [update-channels.test.mjs](update-channels.test.mjs); release workflow publishes `stable.json`, `beta.json`, and `dev.json` on the orphaned `update-feed` branch
- **Dev tag preview and push at the package version** — [release-dev.mjs](release-dev.mjs), [release-dev.test.mjs](release-dev.test.mjs), `npm run release:dev`
- **Android APK release (owner's Mac only)** — [release-android.mjs](release-android.mjs), [release-android.test.mjs](release-android.test.mjs), [android-version.mjs](android-version.mjs), [android-version.test.mjs](android-version.test.mjs), `npm run release:android`; [rules](../docs/update-system.md#android)
- **Generated binding drift** — [check-bindings.mjs](check-bindings.mjs), `npm run bindings:check`
- **Plugin signing keys** — [rotate-module-key.mjs](rotate-module-key.mjs), `npm run modules:new-key`, [module-signing-key.mjs](module-signing-key.mjs), [module-signing-key.test.mjs](module-signing-key.test.mjs)
- **Bundled CLI** — [prepare-cli-sidecar.mjs](prepare-cli-sidecar.mjs), [check-bundled-cli.mjs](check-bundled-cli.mjs), [installer checks](../.github/workflows/check-cli-bundles.yml), `npm run build:desktop`, [Tauri bundle overlay](../src-tauri/tauri.cli.conf.json)
- **Native storage contract / UI smoke** — [run-native-contract.mjs](run-native-contract.mjs), [run-native-ui.mjs](run-native-ui.mjs), [run-native-task-board.mjs](run-native-task-board.mjs), [run-native-web-tab.mjs](run-native-web-tab.mjs)
- **Large-vault / database / debug benchmarks** — [E2E](run-large-e2e.mjs), [fixture](generate-database-fixture.mjs), [DB](run-database-benchmark.mjs), [debug](benchmark-debug.mjs), [scale](run-scale-benchmark.mjs), [compare](compare-scale-benchmark.mjs)
- **macOS debug-binary signing for the Keychain prompt (cargo runner from [.cargo/config.toml](../.cargo/config.toml))** — [dev-sign-run.sh](dev-sign-run.sh), `npm run dev:sign-check`, [docs/dev-signing.md](../docs/dev-signing.md)
- **Rust dependency audit** — [audit-rust.sh](audit-rust.sh)
- **Sync requirement coverage (`sync/` tests name every О/Р/С)** — [sync-req-check.mjs](sync-req-check.mjs), `npm run sync:req-check`; workspace commands in [sync/MAP.md](../sync/MAP.md)
- **Icons / CSS density transform** — [generate-app-icons.mjs](generate-app-icons.mjs), [postcss-density-scale.mjs](postcss-density-scale.mjs)
- **Website and real browser demo** — [build-site.mjs](build-site.mjs), `npm run build:site`; [website map](../site/MAP.md)
- **Frontend build / tests / unused-code checks** — [vite.config.ts](../vite.config.ts), [dev-plugin-checkouts.mjs](dev-plugin-checkouts.mjs), [vitest.config.ts](../vitest.config.ts), [knip.json](../knip.json)
- **Real-browser editor checks (WebKit)** — [playwright.config.ts](../playwright.config.ts), `npm run test:browser`; first `npm run test:browser:install`. See [the verification map](../tests/MAP.md)
- **Design-system counts and reference JSON** — [design-audit.mjs](design-audit.mjs), `npm run design:audit`, [baseline](design-audit-baseline.json)
- **CSS split equivalence and cascade-order check** — [css-split-check.mjs](css-split-check.mjs), [css-split-check.test.mjs](css-split-check.test.mjs), `node scripts/css-split-check.mjs`
- **Design canvas export (screens as editable artboards)** — [README](design-canvas/README.md), [run.mjs](design-canvas/run.mjs), `npm run design:canvas`
- **CI gates and release automation** — [.github/workflows/](../.github/workflows/), [Android arm64 checks and unsigned APK](../.github/workflows/android.yml)

- **Native sync checks** — [run-native-sync.mjs](run-native-sync.mjs), [run-native-sync-vault.mjs](run-native-sync-vault.mjs), summary of the gates: [sync-gates-summary.mjs](sync-gates-summary.mjs)
- **Promotion** — [promote.mjs](promote.mjs), [promotion-paths.mjs](promotion-paths.mjs), [dev-only-paths.txt](dev-only-paths.txt)
- **Installers for the terminal** — [install/](install/)
- **Window number for screenshots** — [native-window-id.swift](native-window-id.swift)
- **Types of the scripts** — [check-bindings.d.mts](check-bindings.d.mts), [design-audit.d.mts](design-audit.d.mts), [dev-plugin-checkouts.d.mts](dev-plugin-checkouts.d.mts)

## Before a change

`npm run verify` is the full gate, `verify:fast` is for iteration. For releases read
[the release rules](../docs/ai/agent-guidelines.md#public-change-log-and-cumulative-releases) and
[update-system.md](../docs/update-system.md).
