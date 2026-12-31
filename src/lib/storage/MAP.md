# Storage boundary map

Where things are. How they work, the rules and the traps: [details](details/MAP.md).

[storage.ts](../storage.ts) → [index.ts](index.ts). Icons and favorites use IPC or localStorage. [Crash recovery](staging-recovery-port.ts).

- **Shared adapter API and types** — [port.ts](port.ts), [types.ts](types.ts)
- **Domain-facing repositories** — [notes-repository.ts](notes-repository.ts), [mutations-repository.ts](mutations-repository.ts), [history-repository.ts](history-repository.ts), [assets-repository.ts](assets-repository.ts), [settings-repository.ts](settings-repository.ts)
- **Tauri implementation** — [desktop-adapter.ts](desktop-adapter.ts), generated [bindings.ts](../bindings.ts)
- **Browser implementation** — [web-adapter.ts](web-adapter.ts), [web-adapter-core.ts](web-adapter-core.ts), [item-name.ts](item-name.ts) (`validate_item_name` rules), [metadata-names.ts](metadata-names.ts) (names Rust accepts). `webCreateDrawing` matches native collision suffixes.
- **Browser format/search/tree helpers** — [web-frontmatter.ts](web-frontmatter.ts), [web-search.ts](web-search.ts), [web-tree.ts](web-tree.ts), [web-metadata.ts](web-metadata.ts), [web-history.ts](web-history.ts)
- **Database boundary** — [database-port.ts](database-port.ts), [database-types.ts](database-types.ts) — `propertyIds` omitted = all, [] = metadata. Browser lacks `supportsDatabaseKinds` and `supportsAgentGuide`.
- **Native web tabs** — [web-view.ts](web-view.ts) uses the desktop [Browser module commands](../../../src-tauri/src/commands/web_view.rs).
- **Templates and daily notes boundary** — [note-modules-port.ts](note-modules-port.ts) (Rust `src-tauri/src/commands/note_templates.rs`; the browser adapter refuses)
- **Exact undo of rename / move / merge** — [undo-port.ts](undo-port.ts) (Rust `src-tauri/src/commands/undo.rs`; the browser adapter keeps no versions and offers no undo)
- **Note opening** — [note-open-port.ts](note-open-port.ts): text, metadata and properties in one command.
- **Android vault access and tree picker** — [android-vault-port.ts](android-vault-port.ts) (native calls the Rust commands; the browser adapter returns `false` / refuses)
- **Creative workshop boundary** — [project-port.ts](project-port.ts), [project-types.ts](project-types.ts) (generated types, `ProjectOperationError`)
- **Errors, IPC results, path representation** — [operation-error.ts](operation-error.ts), [ipc-result.ts](ipc-result.ts), [storage-path.ts](storage-path.ts), [web-storage-error.ts](web-storage-error.ts)
- **Debug operations** — [debug-repository.ts](debug-repository.ts)
- **Development plugin folders and change events** — [development-plugin-repository.ts](development-plugin-repository.ts)
- **Executable shared contract** — [storage-contract.ts](storage-contract.ts), [storage-contract.test-support.ts](storage-contract.test-support.ts)

By area: `web-*-adapter.ts`, `facade-*.ts`.

## Facade by area

- [adapter-instance.ts](adapter-instance.ts) — Which adapter is in use, desktop or browser
- [facade-notes.ts](facade-notes.ts) — Vault, Android tree selection (native only), notes, the watcher
- [index.ts](index.ts) — The detached note window command, which uses the native WebView builder
- [facade-mutations.ts](facade-mutations.ts) — Create, rename, move, delete, canvases and layers
- [facade-history.ts](facade-history.ts) — Versions, archive and trash
- [facade-assets-settings.ts](facade-assets-settings.ts) — Attachments, system dialogs, settings
- [facade-properties.ts](facade-properties.ts) — Properties of notes
- [facade-vault-meta.ts](facade-vault-meta.ts) — Icons and favorites
- [facade-note-templates.ts](facade-note-templates.ts) — Templates and daily notes
- [facade-databases.ts](facade-databases.ts) — Databases
- [facade-projects.ts](facade-projects.ts) — Workshops

## Ports and repositories of one feature

- [ai-port.ts](ai-port.ts), [ai-chat-repository.ts](ai-chat-repository.ts) — AI requests; saved chats and consent
- [sync-port.ts](sync-port.ts) — Sync
- [plugin-port.ts](plugin-port.ts) — Plugin packages
- [updater-port.ts](updater-port.ts), [app-icon-port.ts](app-icon-port.ts) — Updates; the app icon
- [property-groups-port.ts](property-groups-port.ts) — New format of the properties
- [recovery-drafts.ts](recovery-drafts.ts) — Drafts after a crash
- [backup-repository.ts](backup-repository.ts) — Backups of a vault
- [database-layout-repository.ts](database-layout-repository.ts) — Upgrade of the database layout
- [cli-path-repository.ts](cli-path-repository.ts), [mcp-clients-repository.ts](mcp-clients-repository.ts) — The `amby` command on PATH; AI clients over MCP
- [start-over-port.ts](start-over-port.ts) — Start over
- [settings-json.ts](settings-json.ts) — Legacy theme value in the settings
- [asset-url.ts](asset-url.ts) — Addresses of attachments

## Browser version by area

- [web-adapter-store.ts](web-adapter-store.ts) — Items and tree kept in localStorage
- [web-notes-adapter.ts](web-notes-adapter.ts) — Opening the vault, reading and writing notes
- [web-mutations-adapter.ts](web-mutations-adapter.ts) — Create, rename, move and delete
- [web-history-adapter.ts](web-history-adapter.ts) — History, recovery, trash and archive
- [web-properties-adapter.ts](web-properties-adapter.ts) — Metadata, properties, links and tags
- [web-database-adapter.ts](web-database-adapter.ts), [web-project-adapter.ts](web-project-adapter.ts) — Databases (an empty module) and workshops (nothing, creation refused)
- [web-refusals.ts](web-refusals.ts) — What the browser cannot do, refused with the error of its area

## Errors

- [external-error.ts](external-error.ts) — Why something outside the notes was not opened

## Before a change

Read [vault format](../../../docs/vault-format.md) and
[native storage contract](../../../docs/native-storage-contract.md) for I/O changes.
Command and type changes need regenerated bindings (`npm run rust:test`).

[ordered-commands.ts](ordered-commands.ts) wraps the generated commands: ports import `commands` from it, so vault writes are sent one at a time in order, recovery drafts (`saveRecovery`, `deleteRecovery`) stay ordered on their own queue without waiting for vault writes or reindexing (only a vault switch waits for them, and start over holds them off with `VaultContext::recovery_gate`), and `reindexVault` runs outside the write queue so saves do not wait behind disk walks.
