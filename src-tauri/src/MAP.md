# Desktop Rust backend map

Where things are in `src-tauri/src/`. This map names every area and file with a line about it; how a
part works is in the map beside its code. Notes, index, databases, bundles, history and trash live in
[amby-core](../../crates/amby-core/src/MAP.md).

## Folders

| Folder | What is there | Details |
| --- | --- | --- |
| [commands/](commands/) | Every IPC command | [IPC commands](commands/MAP.md) |
| [ai/](ai/) | AI providers, turns, chats, Codex and Claude Code | [AI](ai/MAP.md) |
| [sync/](sync/) | The app side of encrypted sync, backups before it | [Sync](sync/MAP.md) |
| [package_manager/](package_manager/) | Installing, verifying, updating plugins | [Plugins](package_manager/MAP.md) |
| [updater/](updater/), [shadow_check/](shadow_check/) | Tests of the files of the same name | |
| [android_update/](android_update/) | [Commands](android_update/commands.rs), [Android boundary](android_update/device.rs), tests | [updates](../../docs/update-system.md#android) |
| [web_view/](web_view/) | Native `wry` views for web page tabs | [web tab](../../src/components/workspace/web-tab/MAP.md) |

## Files by area

| Area | File | What it does | Details |
| --- | --- | --- | --- |
| Start and windows | [lib.rs](lib.rs) | App builder, state, windows, registration of every command, Specta export | [Tauri](../MAP.md) |
|  | [main.rs](main.rs) | Executable; passes `--amby-cli` on to the bundled CLI | [details](commands/MAP.md) |
|  | [state.rs](state.rs) | Main window, app menu, quit, shared state | [Tauri](../MAP.md) |
|  | [devtools.rs](devtools.rs) | Desktop inspector defaults and platform settings for each WebView | [Tauri](../MAP.md) |
|  | [terminate_gate.rs](terminate_gate.rs) | Quit from the Dock menu on macOS | [Tauri](../MAP.md) |
|  | [cli_open.rs](cli_open.rs) | Launch arguments, queued note opens | [details](commands/MAP.md) |
| Network | [tls.rs](tls.rs), [Android setup](tls/android.rs) | Certificate trust, set up for the Kotlin half; builds every HTTP client | [Tauri](../MAP.md) |
| Vault and files | [app_data.rs](app_data.rs) | Settings and app data on disk, workspace config | [details](commands/MAP.md) |
|  | [path_grants.rs](path_grants.rs) | Paths that Rust itself gave out | [security](../../docs/filesystem-security.md) |
|  | [asset_protocol.rs](asset_protocol.rs) | Asset protocol: which files a window may load | [security](../../docs/filesystem-security.md) |
|  | [watcher.rs](watcher.rs) | File changes in the vault, events to the windows | [details](commands/MAP.md) |
|  | [shadow_check.rs](shadow_check.rs) | Development check that a point update equals a full one | [core](../../crates/amby-core/src/MAP.md) |
| Opening outside | [system_open.rs](system_open.rs) | Starts the system program for a file, folder or address | [details](commands/MAP.md) |
|  | [external_error.rs](external_error.rs) | Why something outside was not opened, with its codes | [details](commands/MAP.md) |
|  | [page_info.rs](page_info.rs) | Title of a web page for a bookmark | [details](commands/MAP.md) |
|  | [web_view.rs](web_view.rs) | Browser module address rules and popup gate | [web tab](../../src/components/workspace/web-tab/MAP.md) |
| CLI and AI clients | [cli_structural.rs](cli_structural.rs) | Requests of the `amby` CLI and MCP to the open app | [details](commands/MAP.md) |
|  | [cli_path.rs](cli_path.rs) | `amby` on the PATH | [details](commands/MAP.md) |
|  | [mcp_clients.rs](mcp_clients.rs) | Connecting Claude Code, Codex, Cursor and Antigravity | [details](commands/MAP.md) |
| AI | [ai.rs](ai.rs) | Providers over HTTP | [details](ai/MAP.md) |
|  | [credentials.rs](credentials.rs) | AI keys in the system key store | [details](ai/MAP.md) |
|  | [dictation.rs](dictation.rs) | System dictation | [details](ai/MAP.md) |
| Plugins | [plugin_development.rs](plugin_development.rs) | Plugins loaded from a folder | [details](package_manager/MAP.md) |
|  | [plugin_network.rs](plugin_network.rs) | Web requests of plugins | [details](package_manager/MAP.md) |
|  | [plugin_secrets.rs](plugin_secrets.rs) | Keys of plugins | [details](package_manager/MAP.md) |
|  | [plugin_zip.rs](plugin_zip.rs) | ZIP reader for packages | [details](package_manager/MAP.md) |
| Key store | [keychain_access.rs](keychain_access.rs) | One macOS key store access at a time, no dialogs in the background | [details](sync/MAP.md) |
|  | [secure_reset.rs](secure_reset.rs) | Reset of the Android key store | [details](sync/MAP.md) |
| App itself | [app_icon.rs](app_icon.rs), [Linux launcher](app_icon/desktop_entry.rs) | Switching the icon of the app | [Tauri](../MAP.md) |
|  | [updater.rs](updater.rs) | Update channels | [details](commands/MAP.md) |
|  | [android_update.rs](android_update.rs) | Android feed, version code, checked download | [updates](../../docs/update-system.md#android) |
|  | [release_identity.rs](release_identity.rs) | Channel and version of this build | [details](commands/MAP.md) |
|  | [start_over.rs](start_over.rs) | Reset of local app data | [details](commands/MAP.md) |
|  | [logging.rs](logging.rs) | Diagnostics log | [details](commands/MAP.md) |
| Test harness | [native_contract.rs](native_contract.rs) | Real window and IPC harness | [tests](../../tests/MAP.md) |
|  | [native_contract_ai.rs](native_contract_ai.rs) | Local AI provider for the harness | [tests](../../tests/MAP.md) |
|  | [native_contract_web.rs](native_contract_web.rs) | Web tab probe for the native harness | [web tab](../../src/components/workspace/web-tab/MAP.md) |

Shared models are in [amby-core](../../crates/amby-core/src/model.rs).

## Tests

Desktop tests live beside commands and in [desktop_e2e_tests.rs](desktop_e2e_tests.rs),
[tree_patch_tests.rs](tree_patch_tests.rs), and
[property_migration_flow_test.rs](property_migration_flow_test.rs).
Run `npm run rust:test` to run both crates and regenerate
[bindings.ts](../../src/lib/bindings.ts) through Specta. See the [tests map](../../tests/MAP.md)
for live checks.
Others at this level: [archive_command_tests.rs](archive_command_tests.rs), [cli_path_tests.rs](cli_path_tests.rs), [database_row_undo_tests.rs](database_row_undo_tests.rs), [index_incremental_tests.rs](index_incremental_tests.rs), [note_modules_tests.rs](note_modules_tests.rs), [path_grants_tests.rs](path_grants_tests.rs), [plugin_network_tests.rs](plugin_network_tests.rs), [plugin_notes_tests.rs](plugin_notes_tests.rs), [security_integration_test.rs](security_integration_test.rs), [start_over_tests.rs](start_over_tests.rs), [undo_tests.rs](undo_tests.rs).
