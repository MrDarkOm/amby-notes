# Desktop side of encrypted sync map

Details of the `src-tauri/src/sync/` folder: what links the app to the engine. Protocol, server, client and the
engine itself: [sync map](../../../sync/MAP.md). The screen:
[sync UI](../../../src/components/workspace/sync/MAP.md). Everything else of the desktop backend:
[backend map](../MAP.md).

| File | What is there |
| --- | --- |
| [mod.rs](mod.rs) | Entry of the folder |
| [service.rs](service.rs), [connection.rs](connection.rs), [password.rs](password.rs) | Sign-in flows, the saved server address, the password rule |
| [secrets.rs](secrets.rs), [secrets_android.rs](secrets_android.rs) | Account key and device token in the system key store |
| [types.rs](types.rs), [account_types.rs](account_types.rs), [vault_types.rs](vault_types.rs) | Types that cross IPC |
| [runtime.rs](runtime.rs), [session.rs](session.rs), [space.rs](space.rs) | Sync of the open vault, its thread, its space on the server |
| [vault_fs.rs](vault_fs.rs), [state_db.rs](state_db.rs), [remote.rs](remote.rs), [clock.rs](clock.rs) | Ports of the engine: files, state, HTTP, time |
| [hints.rs](hints.rs), [app_hooks.rs](app_hooks.rs) | Renames made in the app; events to the windows |
| [conflict_store.rs](conflict_store.rs) | Conflicts as the interface sees them |
| [server_history.rs](server_history.rs) | Earlier versions and deleted files from the server |
| [backup.rs](backup.rs), [backup_restore.rs](backup_restore.rs) | The copy before the first pass, its catalog and restore |
| [commands/sync.rs](../commands/sync.rs), [commands/backups.rs](../commands/backups.rs) | IPC |

## Details

- **Encrypted sync: connect screen** — [sync/](mod.rs): `service.rs` (flows, names), `secrets.rs` (key store `com.ambynotes.sync`, one entry for AK + token; Android uses the Keystore-backed [secrets_android.rs](secrets_android.rs)), `connection.rs`, `password.rs`, `types.rs`; IPC in [commands/sync.rs](../commands/sync.rs); client in [sync map](../../../sync/MAP.md)
- **Encrypted sync: engine** — [sync/](mod.rs): ports — `vault_fs.rs` (atomic write, `sync-overwrite` snapshot, trash), `state_db.rs` (`.amby/sync/state.db`), `remote.rs` (HTTP), `clock.rs`; `space.rs`, `session.rs` (when a pass runs, Р8 stops), `runtime.rs`, `hints.rs` (Д70), `conflict_store.rs`, `app_hooks.rs` (events to windows, `EventBatch` in [watcher.rs](../watcher.rs)), `vault_types.rs`; rename and move commands in [commands/mutations.rs](../commands/mutations.rs) record hints; the watcher in [commands/vault.rs](../commands/vault.rs) starts and stops the session
- **Encrypted sync: server versions and deleted files (Э5)** — [sync/server_history.rs](server_history.rs) (flows; restores via `history::commit_snapshot_restore` and no-replace create); IPC in [commands/sync.rs](../commands/sync.rs); pure part: [sync map](../../../sync/MAP.md); UI: [history](../../../src/components/workspace/history/history-preview.tsx), [archive](../../../src/components/workspace/panels/archive-server-section.tsx)
- **Sync process restart tests** — [process_restart_tests.rs](process_restart_tests.rs) runs a child engine against a loopback server and two temporary vaults; test-only checkpoints in [remote.rs](remote.rs) and [vault_fs.rs](vault_fs.rs) exit before the next durable update.
- **Reset secure storage (Android)** — [secure_reset.rs](../secure_reset.rs), [IPC](../commands/secure_storage.rs): wipes only the Keystore stores

Before the first sync pass, [sync/backup.rs](backup.rs) makes a verified copy in app data
(`backups/<vault key>/<ULID>/`, `receipt.json` beside it, set by `set_home`), never beside the vault.
`runtime.rs` enforces it before enablement and automatic resumption; `VaultSyncStatus.backup_path`
and `backup_missing` expose it. The first completed pass records `first_sync_ms`; `activate_vault`
deletes the copy 14 days later. Old in-vault receipts stay readable.

Backup catalog and verified restore into a separate folder: [sync/backup_restore.rs](backup_restore.rs), called by [commands/backups.rs](../commands/backups.rs); journals and scoping: [vault format](../../../docs/vault-format.md#backup-and-git-policy).

`SyncRuntime::delete_space` (Л6–Л9) keeps local files.

System key store UI policy: [keychain_access.rs](../keychain_access.rs) serializes macOS access, suppresses dialogs for background sync, allows them in explicit account actions. AI keys share the lock.

Tests are `*_tests.rs` files beside the module they cover; shared helpers are in
[test_support.rs](test_support.rs).
