# IPC commands map

The `src-tauri/src/commands/` folder: every Tauri command, and details of the services right behind them.
Everything else of the desktop backend: [backend map](../MAP.md). The interface side:
[storage map](../../../src/lib/storage/MAP.md).

| File | Commands |
| --- | --- |
| [mod.rs](mod.rs), [mutation_queue.rs](mutation_queue.rs) | Shared folder picker, blocking pool helper, FIFO mutation queue and generation guard |
| [vault.rs](vault.rs), [mobile_vault.rs](mobile_vault.rs) | Opening, closing and migrating a vault; the private mobile default |
| [notes.rs](notes.rs), [properties.rs](properties.rs) | Reading and writing notes and files; properties of notes |
| [mutations.rs](mutations.rs), [mutations/removal.rs](mutations/removal.rs), [undo.rs](undo.rs) | Create, rename, move; delete and archive; exact undo |
| [database.rs](database.rs), [database_row_history.rs](database_row_history.rs) | Databases; undo and redo of a created row |
| [whole_vault_reads.rs](whole_vault_reads.rs) | Reads that walk the whole vault |
| [history.rs](history.rs) | Versions of a note and recovery drafts |
| [assets.rs](assets.rs), [import_files.rs](import_files.rs), [mobile_import.rs](mobile_import.rs) | Attachments; files dropped onto the tree; the Android document picker |
| [external.rs](external.rs) | Opening an attachment, address or folder; title of a page |
| [web_view.rs](web_view.rs) | Browser module commands for web page tabs |
| [note_templates.rs](note_templates.rs), [project.rs](project.rs) | Templates and daily notes; the creative workshop |
| [icons_favorites.rs](icons_favorites.rs), [app_icon.rs](app_icon.rs) | Icons and favorites of a vault, the device session; icon of the app |
| [ai_chats.rs](ai_chats.rs) | AI chats and consents, see [AI](../ai/MAP.md) |
| [modules.rs](modules.rs), [plugin_host.rs](plugin_host.rs), [plugin_notes.rs](plugin_notes.rs) | Plugins, see [plugins](../package_manager/MAP.md) |
| [sync.rs](sync.rs), [backups.rs](backups.rs), [secure_storage.rs](secure_storage.rs) | Sync, its backups, reset of the Android key store, see [sync](../sync/MAP.md) |
| [cli_path.rs](cli_path.rs), [mcp_clients.rs](mcp_clients.rs), [start_over.rs](start_over.rs), [debug.rs](debug.rs) | Settings: `amby` on PATH, AI clients, start over, diagnostics |

## Details

- **Narrow IPC boundaries** — [commands/](./): notes, vault, mutations (deletion, archive: [removal.rs](mutations/removal.rs)), history, assets, database, project, modules, debug; [commands/undo.rs](undo.rs) undoes a rename or move that rewrote links, and a merge, exactly (records from `FsMutationResult.undo`, codes `undoItemMoved` / `undoNoteChanged` / `undoUnavailable`).
- **Ordered blocking mutations** — [mutation_queue.rs](mutation_queue.rs) routes vault-mutating async commands (and vault open/switch/ID-migration lifecycle commands) through one global FIFO queue (`VAULT_MUTATION_KEY`) inside `write_sequencer()`, capturing `VaultContext::generation_fast()` lock-free at invocation time and refusing with the area's stale-generation error under `mutation_gate` if the vault switched or closed while queued. `reindex_vault` runs its disk walk and projection preparation outside the queue and `mutation_gate`, taking a `VAULT_MUTATION_KEY` turn only to publish after re-verifying generation and `MutationGate::epoch()`. Crash-recovery drafts (`save_recovery`, `delete_recovery`) use their own FIFO queue (`RECOVERY_MUTATION_KEY`) inside `write_sequencer()` without locking `mutation_gate`, so drafts never wait for a reindex while remaining ordered and visible to `start_over`; each draft write holds `VaultContext::recovery_gate`, which `start_over` takes before it checks and deletes the drafts. `main_thread_guard_tests.rs` guards off-main-thread execution, shared-helper coverage, and reindex/recovery separation.
- **Open with the system (attachment, address, vault folder by id)** — [commands/external.rs](external.rs) (rules), [system_open.rs](../system_open.rs) (one place that starts the system program)
- **Title of a web page for a bookmark (the only outgoing request of a note)** — [page_info.rs](../page_info.rs), command in [commands/external.rs](external.rs)
- **Desktop vault lease** — [commands/vault.rs](vault.rs) reserves the vault before activation or ID migration. [The core vault context](../../../crates/amby-core/src/vault_context.rs) keeps the lease for the process and shares recovery with the CLI.
- **Platform folder picker** — [commands/mod.rs](mod.rs) shares desktop folder selection; [android_vault.rs](android_vault.rs) grants empty local folders returned by Android’s tree picker. Each shared path also requires a private picker receipt and current all-files access before activation or migration. Other mobile folder dialogs remain unavailable. Mobile `open_vault` opens the private default ([mobile_vault.rs](mobile_vault.rs)). Desktop-only dialogs and menus are guarded in [state.rs](../state.rs) and [lib.rs](../lib.rs).
- **Android document imports** — [asset and text commands](assets.rs) pass picker URIs to [mobile_import.rs](mobile_import.rs). Provider reads stay outside the mutation gate; [path grants](../path_grants.rs) are one-use, generation-bound handles. [Tests](mobile_import_tests.rs).
- **Android foreground refresh** — [lib.rs](../lib.rs) forwards main window resume to [resume_vault](vault.rs). [WatcherState](../watcher.rs) queues a root invalidation for the active generation only and honors sync batches.
- **Bundled CLI entry point** — [main.rs](../main.rs) forwards AppImage's `--amby-cli` argument to the sibling executable. [Packaging](../../../scripts/prepare-cli-sidecar.mjs) prepares the target-matched binary.
- **Local CLI requests** — [cli_structural.rs](../cli_structural.rs) reports the existing desktop lease for status requests. For mutations it validates the active vault, serializes requests with desktop mutations and publishes index and watcher changes. MCP mutations also validate the write grant and refresh the index without assigning IDs. See the [local CLI protocol](../../../docs/cli-ipc.md).
- **Live workspace module changes** — [cli_structural.rs](../cli_structural.rs) handles leased module requests. [watcher.rs](../watcher.rs) delivers generation-scoped workspace config events. [app_data.rs](../app_data.rs) compares workspace config bytes under the mutation gate.
- **Desktop launch arguments** — [cli_open.rs](../cli_open.rs) validates note-open requests and accepts the session-only Dev updates flag at startup and through single-instance delivery.
- **The amby command on PATH** — [cli_path.rs](../cli_path.rs) (tests in [cli_path_tests.rs](../cli_path_tests.rs)) links the bundled CLI into `~/.local/bin` (external user directory) with a marked shell-profile line, or adds the app folder to the Windows user `Path`; commands in [commands/cli_path.rs](cli_path.rs). It only changes or removes what it wrote. Isolated profiles report unavailable controls and refuse changes with `isolatedProfile`.
- **AI clients over MCP** — [mcp_clients.rs](../mcp_clients.rs) registers the open vault's `amby mcp` in Claude Code, Codex and Antigravity (`agy`) through their own `mcp add`/`mcp remove`, opens Cursor's install link, and atomically removes only the Amby entry from Cursor's config on disconnect; commands in [commands/mcp_clients.rs](mcp_clients.rs). Isolated profiles refuse connect and disconnect before touching the client.
- **Start over (reset local app data)** — [start_over.rs](../start_over.rs) (tests in [start_over_tests.rs](../start_over_tests.rs)) and [commands/start_over.rs](start_over.rs) hold `mutation_gate` from final clean verification through vault close and allow-list cleanup; preserves all vaults, installed modules, and unknown entries, never follows symlinks, and returns per-item results. Isolated profiles skip system PATH, MCP and OS keychain changes. The Settings result asks the user to reopen the same test profile manually.
- **Filesystem events** — [watcher.rs](../watcher.rs) releases one event per path and generation at the outermost batch end (first-seen order, latest kind); the [native CLI probe](../native_contract.rs) checks a real append.
- **Startup timing** — [native_contract.rs](../native_contract.rs) accepts measurement events only in the isolated native UI harness with `AMBY_NATIVE_TIMING`.
- **Signed app update channels / release identity** — [updater.rs](../updater.rs), [updater/tests.rs](../updater/tests.rs), [release_identity.rs](../release_identity.rs) (shared with [build.rs](../../build.rs)); [update contract](../../../docs/update-system.md)
- **Native logging / diagnostics** — [logging.rs](../logging.rs), [commands/debug.rs](debug.rs)
- **Detached note windows** — [windows.rs](windows.rs) creates a local note view for the desktop main
  window and applies the [device inspector preference](../devtools.rs).
- **Global app data** — [app_data.rs](../app_data.rs). A debug build started with `AMBY_APP_DATA_DIR` keeps its workspace list, settings and AI sign-ins there (as the CLI does), and release builds ignore the variable. The native contract and native UI harnesses supply their own `NativeAppDataRoot`. `app_root_with_isolation` resolves the path and its isolation together. [Debug log paths](debug.rs) keep logs inside isolated roots.
