# Verification map

Where things are. How they work, the rules and the traps: [details](details/MAP.md).

[vitest.config.ts](../vitest.config.ts) includes both `src/**/*.test.{ts,tsx}` and
`tests/**/*.test.{ts,tsx}`. Default environment is Node; component files opt into
`happy-dom`. Check an existing nearby test before choosing a harness.

`tests/` has its own [tsconfig.json](tsconfig.json) (same strictness as `src/`); `npm run typecheck`
checks it after `src/`. `scripts/*.mjs` are plain JavaScript and are not type-checked.

- **Pure logic, stores, parsers, queues** — Colocated tests beside the implementation in `src/`
- **React interactions and lifecycle** — [component/](component/), plus colocated `*.test.tsx`
- **Markdown syntax** — [markdown.test.ts](../src/components/workspace/tiptap/markdown.test.ts), [rich-editor fixtures](../src/components/workspace/tiptap/fixtures/), [shared indexing corpus](fixtures/markdown-compatibility.json)
- **Vault identity / source preservation** — [compatibility-vault/](fixtures/compatibility-vault/), [Rust compatibility tests](../crates/amby-core/src/index/compatibility_fixtures_test.rs)
- **Package version agreement** — [package-versions.json](fixtures/package-versions.json), frontend validator and Rust package-manager tests
- **Native persistence contract** — [native/storage-contract.ts](native/storage-contract.ts), [native/note-contract.ts](native/note-contract.ts), [native_contract.rs](../src-tauri/src/native_contract.rs)
- **Native Browser module** — [web-tab-ui.ts](native/web-tab-ui.ts) uses [run-native-web-tab.mjs](../scripts/run-native-web-tab.mjs) to check module switching, tab creation, isolation and native view lifecycle.
- **Native AI contract (proposals, modes)** — [native/ai-contract.ts](native/ai-contract.ts), [native_contract_ai.rs](../src-tauri/src/native_contract_ai.rs)
- **Native debug contract** — [native/debug-contract.ts](native/debug-contract.ts)
- **Editor behaviour in a real browser** — [e2e/](e2e/) with [playwright.config.ts](../playwright.config.ts): Playwright + WebKit against the built browser bundle
- **Filesystem success/failure/rollback** — Rust tests beside services and [desktop_e2e_tests.rs](../src-tauri/src/desktop_e2e_tests.rs)

- **Two native peers against a server** — [native/sync-vault.tsx](native/sync-vault.tsx), [native/sync-wait.ts](native/sync-wait.ts)
- **Native databases, backups and updater** — [native/database-contract.ts](native/database-contract.ts), [native/backup-contract.ts](native/backup-contract.ts), [native/updater-contract.ts](native/updater-contract.ts)
- **Appearance in screenshots** — [visual/screens.spec.ts](visual/screens.spec.ts), `npm run test:visual`
- **Start-up time and large vaults** — [measure-startup.mjs](../scripts/measure-startup.mjs), [measure-native-startup.mjs](../scripts/measure-native-startup.mjs), `npm run scale:benchmark`

## Commands

`npm run test -- <test-path>`, `npm run rust:test -- <test-filter>`, `npm run test:browser`.
Native runs use disposable fixture vaults, never personal notes.
