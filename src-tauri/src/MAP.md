# Desktop Rust backend map

Domain services live in [amby-core](../../crates/amby-core/src/MAP.md).

- **Bootstrap, state, IPC registration, Specta export** — [lib.rs](lib.rs), [state.rs](state.rs), [shared models](../../crates/amby-core/src/model.rs)
- **Bundled CLI entry point** — [main.rs](main.rs) forwards AppImage's `--amby-cli` argument to the sibling executable. [Packaging](../../scripts/prepare-cli-sidecar.mjs) prepares the target-matched binary.
- **Local CLI requests** — [cli_structural.rs](cli_structural.rs) reports the existing desktop lease for status requests. For mutations it validates the active vault, serializes requests with desktop mutations and publishes index and watcher changes. MCP mutations also validate the write grant and refresh the index without assigning IDs. See the [local CLI protocol](../../docs/cli-ipc.md).
- **Desktop vault lease** — [commands/vault.rs](commands/vault.rs) reserves the vault before activation or ID migration. [The core vault context](../../crates/amby-core/src/vault_context.rs) keeps the lease for the process and shares recovery with the CLI.
- **Desktop launch arguments** — [cli_open.rs](cli_open.rs) validates note-open requests and accepts the session-only Dev updates flag at startup and through single-instance delivery.
- **The amby command on PATH** — [cli_path.rs](cli_path.rs) (tests in [cli_path_tests.rs](cli_path_tests.rs)) links the bundled CLI into `~/.local/bin` (external user directory) with a marked shell-profile line, or adds the app folder to the Windows user `Path`; commands in [commands/cli_path.rs](commands/cli_path.rs). It only changes or removes what it wrote. Isolated profiles report unavailable controls and refuse changes with `isolatedProfile`.
- **AI clients over MCP** — [mcp_clients.rs](mcp_clients.rs) registers the open vault's `amby mcp` in Claude Code, Codex and Antigravity (`agy`) through their own `mcp add`/`mcp remove`, opens Cursor's install link, and atomically removes only the Amby entry from Cursor's config on disconnect; commands in [commands/mcp_clients.rs](commands/mcp_clients.rs). Isolated profiles refuse connect and disconnect before touching the client.
- **Start over (reset local app data)** — [start_over.rs](start_over.rs) (tests in [start_over_tests.rs](start_over_tests.rs)) and [commands/start_over.rs](commands/start_over.rs) hold `mutation_gate` from final clean verification through vault close and allow-list cleanup; preserves all vaults, installed modules, and unknown entries, never follows symlinks, and returns per-item results. Isolated profiles skip system PATH, MCP and OS keychain changes. The Settings result asks the user to reopen the same test profile manually.
- **Narrow IPC boundaries** — [commands/](commands/): notes, vault, mutations, history, assets, database, project, modules, debug; [commands/undo.rs](commands/undo.rs) undoes a rename or move that rewrote links, and a merge, exactly (records from `FsMutationResult.undo`, codes `undoItemMoved` / `undoNoteChanged` / `undoUnavailable`)
- **Open with the system (attachment, address, vault folder by id)** — [commands/external.rs](commands/external.rs) (rules), [system_open.rs](system_open.rs) (one place that starts the system program)
- **Title of a web page for a bookmark (the only outgoing request of a note)** — [page_info.rs](page_info.rs), command in [commands/external.rs](commands/external.rs)
- **Filesystem events** — [watcher.rs](watcher.rs)
- **Signed app update channels / release identity** — [updater.rs](updater.rs), [updater/tests.rs](updater/tests.rs), [release_identity.rs](release_identity.rs) (shared with [build.rs](../build.rs)); [update contract](../../docs/update-system.md)
- **Live workspace module changes** — [cli_structural.rs](cli_structural.rs) handles leased module requests. [watcher.rs](watcher.rs) delivers generation-scoped workspace config events. [app_data.rs](app_data.rs) compares workspace config bytes under the mutation gate.
- **Global app data / packages** — [app_data.rs](app_data.rs), [package_manager.rs](package_manager.rs), [plugin_zip.rs](plugin_zip.rs). A debug build started with `AMBY_APP_DATA_DIR` keeps its workspace list, settings and AI sign-ins there (as the CLI does), and release builds ignore the variable. The native contract and native UI harnesses supply their own `NativeAppDataRoot`. `app_root_with_isolation` resolves the path and its isolation together. [Debug log paths](commands/debug.rs) keep logs inside isolated roots.
- **Plugin development folders** — [plugin_development.rs](plugin_development.rs) owns picker-approved global connections,
  confined bundle reads and debounced plugin watches. [Module commands](commands/modules.rs) expose the native picker,
  list and load actions. App settings changes reconcile watchers separately from the vault watcher.
- **AI providers / read-only turns / conversations** — [ai.rs](ai.rs), [ai/catalog.rs](ai/catalog.rs), [ai/connections.rs](ai/connections.rs), [ai/turn.rs](ai/turn.rs), [ai/provider_stream.rs](ai/provider_stream.rs), [read-only AI tools](../../crates/amby-core/src/ai_tools.rs) (panel list: every shared read tool but the listed exceptions, plus the proposal tools of every shared write tool; [shared definitions](../../crates/amby-core/src/tool_set/mod.rs); Claude Code names are derived from it in [ai/claude_code.rs](ai/claude_code.rs)), [index snapshot](../../crates/amby-core/src/index/snapshot.rs), [ai/consent.rs](ai/consent.rs), [ai/codex.rs](ai/codex.rs), [ai/codex/agent.rs](ai/codex/agent.rs), [ai/codex/launch.rs](ai/codex/launch.rs), [ai/codex/home.rs](ai/codex/home.rs), [ai/codex/mcp.rs](ai/codex/mcp.rs), [ai/local_apps.rs](ai/local_apps.rs) (is a local model program installed: fixed provider list, looks at files, runs nothing), [dictation.rs](dictation.rs) (starts the system dictation for the AI panel, macOS), [ai/proposals.rs](ai/proposals.rs) (proposal cards of the panel: store, apply / reject / undo under the mutation gate; a generic tool card runs its change requests through the desktop endpoint), [ai/claude_code.rs](ai/claude_code.rs) (Claude Code CLI: protocol, argv, boundary guard), [ai/claude_code/launch.rs](ai/claude_code/launch.rs) (process lifecycle, sign-in, catalog, IPC), [ai/claude_code/home.rs](ai/claude_code/home.rs) (isolated `CLAUDE_CONFIG_DIR`, environment), [ai/chats.rs](ai/chats.rs), [commands/ai_chats.rs](commands/ai_chats.rs), [credentials.rs](credentials.rs)
- **Encrypted sync: connect screen (key store, record, flows, IPC)** — [sync/](sync/mod.rs): `service.rs` (flows, names), `secrets.rs` (key store `com.ambynotes.sync`, one entry for AK + token), `connection.rs`, `password.rs`, `types.rs`; IPC in [commands/sync.rs](commands/sync.rs); client in [sync map](../../sync/MAP.md)
- **Encrypted sync: the engine in the app (stage Э4)** — [sync/](sync/mod.rs): ports — `vault_fs.rs` (atomic write, `sync-overwrite` snapshot, trash), `state_db.rs` (`.amby/sync/state.db`), `remote.rs` (HTTP), `clock.rs`; `space.rs`, `session.rs` (when a pass runs, Р8 stops), `runtime.rs`, `hints.rs` (Д70), `conflict_store.rs`, `app_hooks.rs` (events to windows, `EventBatch` in [watcher.rs](watcher.rs)), `vault_types.rs`; rename and move commands in [commands/mutations.rs](commands/mutations.rs) record hints; the watcher in [commands/vault.rs](commands/vault.rs) starts and stops the session
- **Encrypted sync: server versions and deleted files (Э5)** — [sync/server_history.rs](sync/server_history.rs) (flows; restores via `history::commit_snapshot_restore` and no-replace create); IPC in [commands/sync.rs](commands/sync.rs); pure part: [sync map](../../sync/MAP.md); UI: [history](../../src/components/workspace/history/history-preview.tsx), [archive](../../src/components/workspace/panels/archive-server-section.tsx)
- **Native logging / diagnostics** — [logging.rs](logging.rs), [commands/debug.rs](commands/debug.rs)

Before the first sync pass, [sync/backup.rs](sync/backup.rs) makes a verified copy in app data
(`backups/<vault key>/<ULID>/`, `receipt.json` beside it, set by `set_home`), never beside the vault.
`runtime.rs` enforces it before enablement and automatic resumption; `VaultSyncStatus.backup_path`
and `backup_missing` expose it. The first completed pass records `first_sync_ms`; `activate_vault`
deletes the copy 14 days later. Old in-vault receipts stay readable.

Desktop tests live beside commands and in [desktop_e2e_tests.rs](desktop_e2e_tests.rs),
[tree_patch_tests.rs](tree_patch_tests.rs), and
[property_migration_flow_test.rs](property_migration_flow_test.rs).
Run `npm run rust:test` to run both crates and regenerate
[bindings.ts](../../src/lib/bindings.ts) through Specta. See the [tests map](../../tests/MAP.md)
for live checks.

Desktop and harness bootstrap use the same profile decision for AI API keys and sync secrets. Each uses a separate in-memory store in isolated profiles, cleared when the process exits. Regular profiles use the original OS services.

System key store UI policy: [keychain_access.rs](keychain_access.rs) serializes macOS access, suppresses dialogs for background sync, allows them only in explicit account actions. AI credentials share the lock.

Backup catalog and verified restore into a separate folder: [sync/backup_restore.rs](sync/backup_restore.rs), called by [commands/backups.rs](commands/backups.rs); journals and scoping: [vault format](../../docs/vault-format.md#backup-and-git-policy).

`SyncRuntime::delete_space` (Л6–Л9) keeps local files.

AI connections live only in `ai-connections.json` (an `ai` section of version 1); a missing file means no connections. The old `ai` section of `settings.json` and the files `settings.ai-v1.*`, `settings.pre-ai-connections.backup.json` (runtime backup) are no longer read, rewritten or deleted. The native checks that read the file are in [ai/connections.rs](ai/connections.rs).
