# Tauri integration map

Use this map for app bootstrap, permissions and packaging; use
[the Rust services map](src/MAP.md) for domain behavior.

| Concern                                            | Owner                                                                                                                                    |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Native executable / app builder / command registry | [src/main.rs](src/main.rs), [src/lib.rs](src/lib.rs)                                                                                     |
| Desktop manifest and workspace lockfile            | [Cargo.toml](Cargo.toml), [Cargo.lock](../Cargo.lock)                                                                                    |
| App/window/security/bundle/updater configuration   | [tauri.conf.json](tauri.conf.json)                                                                                                       |
| Platform bundle overrides                          | [tauri.macos.conf.json](tauri.macos.conf.json)                                                                                           |
| Narrow capability declarations (`default` = all platforms; `main-desktop` and `note-window` = desktop only, `main-mobile` (Back button listener) = Android only, via `platforms`) | [capabilities/](capabilities/) |
| Build hook                                         | [build.rs](build.rs)                                                                                                                     |
| App icons & runtime/persistent switching           | [icons/](icons/), [src/app_icon.rs](src/app_icon.rs), [src/commands/app_icon.rs](src/commands/app_icon.rs)                               |
| Frontend integration guards                        | [tauri-capabilities.test.ts](../src/lib/tauri-capabilities.test.ts), [tauri-build-config.test.ts](../src/lib/tauri-build-config.test.ts) |

`lib.rs` composes state/plugins/windows and the Specta command builder. Put new
commands in `src/commands/` and domain behavior in [amby-core](../crates/amby-core/src/MAP.md). Per-keystroke
write commands (`write_note`, `write_file` in `src-tauri/src/commands/notes.rs`) are `async` and run on
`spawn_blocking`, never on the main thread; `WriteSequencer` there keeps writes to one note or path in
IPC arrival order. Reads that walk the whole vault (`list_databases`, `database_layout_status`,
`get_link_graph`) also run there and hold no lock while they walk, see
[whole_vault_reads.rs](src/commands/whole_vault_reads.rs). `load_vault` runs there too: one pass over the
notes that refuses with `vaultNeedsIds` before any write when a note has no ID (the renderer then runs the ID
migration, [open-vault.ts](../src/components/workspace/open-vault.ts)), and tells its stage by `amby:vault-opening`. The main
window lifecycle (startup, restore or recreate on a Dock click, a second launch or a Settings request from a detached note) lives in `src/state.rs`.
[devtools.rs](src/devtools.rs) builds every desktop WebView with developer tools disabled before navigation,
then applies the saved device opt-in to the native WebView. Both global settings write commands
refresh open windows when the opt-in changes. On WebView2 the native context menu guard also filters
Inspect immediately, since browser settings can take effect at the next navigation. [windows.rs](src/commands/windows.rs) creates detached
note windows through the same builder, and [debug.rs](src/commands/debug.rs) checks the saved preference
before opening the inspector. The isolated
native UI harness in `src/native_contract.rs` uses the same `handle_run_event` and restore path. On Windows both install `webview_accelerators_plugin`
(`src/state.rs`) to disable Edge WebView2's built-in browser accelerator keys (`Ctrl+P` print, etc.). On macOS both also install `app_menu`: the default menu with
Amby's own Quit item (`QUIT_MENU_ID`, Cmd+Q). `request_quit` asks every editing window to close, so
each saves its edits in its own close handler; the predefined Quit item would end the process without a
close request. Dock → Quit and `tell application to quit` also send `terminate:` without a close request, and tao
implements no `applicationShouldTerminate:` (so `RunEvent::ExitRequested` does not fire).
[terminate_gate.rs](src/terminate_gate.rs) adds that method to tao's delegate and never answers `NSTerminateLater`
(AppKit's terminate-later loop does not run tao's main-thread work: the app hung). A quit with an editing window
open is answered `NSTerminateCancel`, then `request_quit` runs on the normal event loop (every window saves in its
close handler and the app exits with the last one); a 5 s timer calls `exit(0)` if it is still running, and a second
Dock Quit meanwhile only cancels again. Logout, restart and shutdown (`keyAEQuitReason` of the current Apple
Event) and a quit with no editing window are answered `NSTerminateNow`, as before; recovery drafts keep recent
typing. `TerminateGate` is the tested state machine. The update
install in the renderer has its own path, see [src/lib map](../src/lib/MAP.md).
Vault access is granted dynamically to the selected canonical vault; do not
add broad static filesystem scopes or relax CSP to silence tests. `tauri.conf.json` sets
`dangerousDisableAssetCspModification: ["style-src"]` (owner decision, 2026-12-17): Tauri adds a nonce to every
injected directive, which makes browsers ignore the declared `'unsafe-inline'`, so vendor style elements (Radix
scroll lock, the emoji picker) were refused. Scripts keep their nonces and hashes.

Read [filesystem-security.md](../docs/filesystem-security.md) for path/security
work and [update-system.md](../docs/update-system.md) for release/updater changes.
Configuration/plugins/permissions/IPC/packaging/updater changes require a native
build (or a recorded reason it could not run), not only a Vite build.
Never commit `target/` or generated bundles. Ordinary work does not bump versions.


The [Android vault picker](gen/android/app/src/main/java/local/amby/spike/VaultFolderPlugin.kt) requests optional all-files access on Android 11+ for direct SQLite and filesystem operations. [Rust](src/commands/android_vault.rs) grants only the selected empty local folder. The private default needs no permission.

Android [MainActivity](gen/android/app/src/main/java/local/amby/spike/MainActivity.kt) owns keyboard insets and the native Back fallback. The [display info plugin](gen/android/app/src/main/java/local/amby/spike/DisplayInfoPlugin.kt) supplies optional document names and MIME types to the [Rust importer](src/commands/mobile_import.rs). Only the main Android window has permission to register and remove app listeners through [main-mobile.json](capabilities/main-mobile.json).
The [app update plugin](gen/android/app/src/main/java/local/amby/spike/AppUpdatePlugin.kt) installs a checked APK and reports whether the network is metered; only [Rust](src/android_update/device.rs) calls it. The installed application ID (`io.github.mrdarkom.amby`) differs from the Gradle namespace; the [signing certificate fingerprint](android-signing-certificate.sha256) is read by the release command.

HTTPS on Android uses the system's certificate verifier: [tls.rs](src/tls.rs) sets it up before the app builder, and [proguard-rules.pro](gen/android/app/proguard-rules.pro) keeps its Kotlin half. That half is [our copy of upstream's](gen/android/app/rustls-platform-verifier/README.md) with our changes to the revocation check (CRL alone without an OCSP address, a lookup bounded to about 3 s), tied to the crate version in `Cargo.lock` by a test; Gradle downloads nothing for it. The [release network config](gen/android/app/src/main/res/xml/amby_network_security_config.xml) allows cleartext to CRL hosts only, the [debug one](gen/android/app/src/debug/res/xml/amby_network_security_config.xml) to the dev server too. The verifier reads `AndroidCAStore`, so certificates a person installed are trusted without trust anchors in that config. Every new HTTP client starts from `tls::client_builder()` (a test enforces it). Kotlin unit tests: `./gradlew :app:testUniversalDebugUnitTest`.
