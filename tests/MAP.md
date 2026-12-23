# Verification map

[vitest.config.ts](../vitest.config.ts) includes both `src/**/*.test.{ts,tsx}` and
`tests/**/*.test.{ts,tsx}`. Default environment is Node; component files opt into
`happy-dom`. Check an existing nearby test before choosing a harness.

`tests/` has its own [tsconfig.json](tsconfig.json) (same strictness as `src/`); `npm run typecheck`
checks it after `src/`. `scripts/*.mjs` are plain JavaScript and are not type-checked.

| Change                                | Verification owner                                                                                                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pure logic, stores, parsers, queues   | Colocated tests beside the implementation in `src/`                                                                                                                                                           |
| React interactions and lifecycle      | [component/](component/), plus colocated `*.test.tsx`                                                                                                                                                         |
| Markdown syntax                       | [markdown.test.ts](../src/components/workspace/tiptap/markdown.test.ts), [rich-editor fixtures](../src/components/workspace/tiptap/fixtures/), [shared indexing corpus](fixtures/markdown-compatibility.json) |
| Vault identity / source preservation  | [compatibility-vault/](fixtures/compatibility-vault/), [Rust compatibility tests](../crates/amby-core/src/index/compatibility_fixtures_test.rs)                                                               |
| Package version agreement             | [package-versions.json](fixtures/package-versions.json), frontend validator and Rust package-manager tests                                                                                                    |
| Native persistence contract           | [native/storage-contract.ts](native/storage-contract.ts), [native/note-contract.ts](native/note-contract.ts), [native_contract.rs](../src-tauri/src/native_contract.rs)                                       |
| Native AI contract (proposals, modes) | [native/ai-contract.ts](native/ai-contract.ts), [native_contract_ai.rs](../src-tauri/src/native_contract_ai.rs)                                                                                               |
| Native debug contract                 | [native/debug-contract.ts](native/debug-contract.ts)                                                                                                                                                          |
| Editor behaviour in a real browser    | [e2e/](e2e/) with [playwright.config.ts](../playwright.config.ts): Playwright + WebKit against the built browser bundle                                                                                       |
| Filesystem success/failure/rollback   | Rust tests beside services and [desktop_e2e_tests.rs](../src-tauri/src/desktop_e2e_tests.rs)                                                                                                                  |

Focused iteration: `npm run test -- <test-path>` or
`npm run rust:test -- <test-filter>`. For completion run `npm run verify` and
`npm run build`; Rust/desktop changes have the additional requirements in
[AGENTS.md](../AGENTS.md). Passing tests in an isolated area are not proof that
the integrated application passes.

[sync-vault.tsx](native/sync-vault.tsx) checks two native peers against a disposable
server. [sync-wait.ts](native/sync-wait.ts) observes uploads before writes and
uses elapsed time for deadlines. [sync-wait.test.ts](native/sync-wait.test.ts)
covers status races and clock changes.

For real desktop testing consult [native-storage-contract.md](../docs/native-storage-contract.md)
and [native-ui-smoke.md](../docs/native-ui-smoke.md) before running the matching
`test:storage:live` / `test:native:ui` scripts. These need the native environment;
browser fallback and happy-dom do not establish watcher, WebView, dialog or OS
filesystem behavior. Use disposable fixture vaults, not personal notes.

Real-browser suite: `npm run test:browser` (once per machine:
`npm run test:browser:install`, about 80 MB of WebKit). It builds the bundle, serves
it with `vite preview` and drives the localStorage web adapter in the engine of the desktop
webview: WebKit on macOS and Linux, the installed Edge on Windows (`AMBY_E2E_CHANNEL=chrome`
where Edge does not start).
Keys that differ between systems come from [e2e/platform.ts](e2e/platform.ts); app shortcuts are written
`ControlOrMeta+K`, and [platform-guard.test.ts](e2e/platform-guard.test.ts) refuses a bare Cmd or Ctrl. `AMBY_E2E_DEV=1` targets the dev server instead. happy-dom cannot
see a frozen main thread, a redraw loop, real typing or an editor built twice — add a
case in [e2e/](e2e/) when a change is about any of those. Notes are synthetic strings in
[e2e/fixtures.ts](e2e/fixtures.ts) (never `.md` files Prettier could rewrite, never
personal notes); every case seeds its own vault in a fresh browser context. Specs take `test`
from [e2e/support.ts](e2e/support.ts), not from Playwright: its keyboard waits until the rich
editor is ready for keys (ProseMirror re-applies its selection 20 ms after a focus and learns
of a click from a later `selectionchange`), so a case never needs a pause after a click.
`AMBY_E2E_JANK=<ms>` keeps the page's main thread busy in bursts and reproduces a loaded
machine; run it with `--repeat-each` before trusting a new case that types. The suite is not part of `npm run verify` (it needs the browser binary); CI runs it on
macOS as the "Editor in WebKit" job of [verify.yml](../.github/workflows/verify.yml), with
one retry and the traces of failed cases kept as an artifact. `asset-csp.spec.ts` separately applies the production CSP to Windows-style
asset URLs and checks that unrelated image hosts remain blocked. [e2e/database-desktop-mock.ts](e2e/database-desktop-mock.ts)
stubs Tauri IPC for [e2e/database-full-width.spec.ts](e2e/database-full-width.spec.ts) (wide table, narrow layouts, hidden fields, and paging). The browser
suite does not cover the native window, the Rust side or the system webview's own painting.

Visual regression suite: `npm run test:visual` runs [screens.spec.ts](visual/screens.spec.ts)
in WebKit against the same production browser build. It captures the workspace,
file tree, menus, Settings, Quick Open and help in four appearance variants.
Create the local baseline with `npm run test:visual -- --update-snapshots` on the
reference commit. The PNGs live in the ignored `tests/visual/__screenshots__/` (runtime)
directory. Run `npm run test:visual` without the flag to compare against them.
The ordinary browser suite only discovers specs in `tests/e2e/`. CI does not run
the visual suite.

Native contract in CI (TOOL-08): the "Native contract (macOS, experimental)" job of
[verify.yml](../.github/workflows/verify.yml) runs `npm run test:storage:live` on `macos-latest`,
only for pushes to `dev` and manual runs (not pull requests), with `continue-on-error: true` and
read-only permissions; it uploads `.release-evidence/native-contract.log` (runtime test output) as an artifact. The
runner type-checks and builds the frozen page in `tests/native/`, then `cargo run --features
native-contract,tauri/custom-protocol` opens a real WebView window and the process must print a
passing `AMBY_NATIVE_RESULT`. A hosted macOS runner has no guaranteed window server or WebView
session, so a red job there is a known limitation, not a product failure: read the log artifact
before trusting either result. The job has not been confirmed green on a hosted runner; once it is
stable for a while, drop `continue-on-error`. Locally run the same command on an unlocked desktop
(first Rust build is slow); never start `target/debug/amby-notes` (runtime build output) by hand (it rewrites
`src/lib/bindings.ts`).

Preserve fixture BOM/CRLF bytes. Add meaningful acceptance and rejection/failure
cases for format and persistence changes; avoid tests that just mirror code.
Do not add tests solely for a reversible copy or layout adjustment.

Relation command/projection acceptance also runs through
[native/database-contract.ts](native/database-contract.ts): link, unlink and
replacement across two databases must update inverse queries before rebuild.
[projection/tests.rs](../crates/amby-core/src/database/projection/tests.rs) covers inverse Rollup, self-relation deduplication,
projection failure warnings and source-byte preservation without a watcher.

Backup catalog and stale activation checks cross real IPC in
[native/backup-contract.ts](native/backup-contract.ts). Restore byte preservation,
exclusive destinations and interrupted operations are covered beside
[backup_restore.rs](../src-tauri/src/sync/backup_restore.rs).

[native/updater-contract.ts](native/updater-contract.ts) checks release identity
and the updater capability boundary in the isolated native contract runner.

[native/ai-contract.ts](native/ai-contract.ts) checks conversation save, stale
revisions, archive restore and per-vault consent across real IPC and reactivation.
Its read-only streaming turn uses the disposable [native fake provider](../src-tauri/src/native_contract_ai.rs).

## Startup measurements

Run `npm run build -- --manifest` then `node scripts/measure-startup.mjs dist` for static
and deferred JS and CSS. [Graph tests](../scripts/measure-startup.test.mjs) run with Node's test runner.
On macOS, `node scripts/measure-native-startup.mjs 5` compares the default and automatic chunking
builds, alternating order with a new disposable UI profile per launch. The
[probe](native/startup-probe.mjs) runs only in the instrumented build. Keep the system awake,
close unrelated heavy jobs, and serialize with other native builds. Measurements and raw samples
stay under `target/startup-*`. Do not distribute those binaries.

[Scale comparison checks](../scripts/compare-scale-benchmark.test.mjs) run with
`node --test scripts/compare-scale-benchmark.test.mjs`. Native database tests also verify
metadata-only pages and selectively loaded inverse relations through the desktop adapter.

`npm run scale:benchmark -- --sizes 1000,10000` ([driver](../scripts/run-scale-benchmark.mjs),
[phases](../crates/amby-core/src/scale_bench_tests.rs), [fixture](../crates/amby-core/src/scale_bench_fixture.rs))
generates deterministic vaults under `target/scale-vaults.noindex/<size>/`, which Spotlight skips, and times open, point updates, folder
renames, search, tree and database queries, one process per phase with peak RSS and CPU. Frontend
counterparts run with `AMBY_SCALE_BENCH=1`: [tree, links and search](../src/components/workspace/scale-render.bench.test.tsx)
and [large notes](../src/components/workspace/editor/large-note.bench.test.ts).
