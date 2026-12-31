# Amby 0.1.11 — Draft

Android support with its own redesigned phone interface, shared-storage workspaces on Android 11+ and in-app updates, plus a new axolotl app icon, section folding, pinned tabs, Canvas templates and Mermaid import, stronger crash and conflict recovery, and faster opening and editing of large vaults.

## Highlights

- **Android app.** A phone interface with floating navigation, a keyboard formatting and caret-navigation toolbar, in-app updates, and optional shared-storage workspaces on Android 11+.
- **New app icon and icon picker.** An axolotl icon in light and dark variants across macOS, Windows, Linux and Android, with Default, Writer and Legacy presets (plus custom images on desktop) under Settings → Appearance.
- **Section folding and note outline.** Fold heading sections and `<details>` blocks in Live Preview, Read and Source, and jump between headings from the outline rail along the right edge of the note.
- **Pinned tabs and faster large vaults.** Pin tabs to keep them in place, search open tabs from the tabs menu, and open, index and edit large vaults without UI stalls.
- **Stronger recovery and sync.** Custom icons and favorites sync across devices, interrupted saves and unfinished database operations appear in the Archive for safe recovery, and concurrent external edits are preserved in version history.

> **Before you update.** Excalidraw is now a separate plugin (`MrDarkOm/AmbyNotes-Excalidraw`); existing drawings stay untouched and prompt to install the plugin when opened. Custom icons and favorites migrate once (with a backup) into `.amby/icons.jsonl` and `.amby/favorites.jsonl`, so older Amby versions will not see them in a vault opened by 0.1.11. On Android, Amby now uses its permanent app ID (`io.github.mrdarkom.amby`), so earlier test builds remain separate apps and their private vaults do not move automatically.

## What's new

### Android

- **Phone interface.** Floating bottom navigation, a swipeable files drawer with its own search and view options, grouped Settings cards, card-style note properties, and a full-screen tab overview.
- **Keyboard toolbar.** Formatting and insert controls above the keyboard alongside a caret-navigation pad, plus undo and redo.
- **Shared-storage workspaces (Android 11+).** Choose or create an empty local folder in the system file picker with all-files access, or keep using the private Amby folder without extra permissions.
- **In-app updates and secure storage.** Check for and install updates from Settings → Updates (Wi-Fi by default), store sync secrets in Android Keystore, and reset stored credentials from Sync settings without touching vault files.

### Editor and canvas

- **Section folding and outline.** Fold headings and `<details>` blocks with the fold arrow or `Cmd+Option+[` / `]` (`Ctrl+Shift+[` / `]` on Windows and Linux), and navigate headings from the right-edge outline rail.
- **Canvas templates and Mermaid.** Insert built-in templates (process, topic map, project overview) or Mermaid flowcharts from the canvas toolbar, with one-step undo.
- **Canvas styling and navigation.** Tint card borders and fills, align and style card text, pan smoothly with a trackpad, and pinch or `Cmd/Ctrl`-scroll to zoom from 5% to 400%.
- **Pages from templates.** In a multi-page note, choose `+` → **Page from template** to append a new page from a template.

### Interface and appearance

- **App icon switching.** Choose between Default, Writer and Legacy icons in Dark, Light or Auto mode (or upload a custom PNG, JPEG, WebP or SVG on desktop) in Settings → Appearance.
- **Pinned tabs and tab search.** Right-click a tab to pin it; when many tabs are open, search and close them from the tabs menu.
- **Compact navigation and calmer settings.** Overflowing side-dock sections move into **More sections**, **Create** opens a compact menu, **Reset preset…** restores a starter layout or modules, and setting explanations sit behind `?` icons.
- **What's new and loading status.** After an update, Amby opens a summary tab once (also available from Settings → About), and a subtle status line shows background loading progress when opening large vaults.

### Plugins and databases

- **Expanded Plugin API.** Plugins can register custom editors, panels, tabs, commands with customizable shortcuts, declared settings fields, cursor-text insertion, network requests, note/attachment operations, host-gated AI access, and macOS dictation.
- **Complete database exports.** CSV and SQLite exports now include all filtered/sorted pages, checkboxes, select/status/multi-select options, date ranges, files, related pages, and formula/rollup results (with `#ERROR` for failed cells), and avoid SQLite column-name collisions.
- **Files in tables and folder rename.** Filled Files properties show file names in Table views, and folders can be renamed directly from their folder page title.

### Sync and recovery

- **Synced icons and favorites.** Custom icons and favorites now synchronize across devices.
- **Archive recovery views.** Unfinished database operations appear in the Archive with **Try again** and **Show the data**, and interrupted writes older than 24 hours can be previewed and restored as a separate copy.
- **Data and devices guide.** Added English and Russian guides covering storage locations on desktop and Android, backups, second devices, conflicts, read-only databases, plugins and self-hosted sync.

## Fixes

- **Faster startup, editing and databases.** Note opening, vault reindexing, search, tag listing and database queries now run off the main window thread; sidebar resizing, tab/card dragging, wide database rebuilds, and large-vault refreshes are significantly smoother.
- **Data safety and conflict protection.** Concurrent external edits during saves, bulk database edits, link-updating renames and restores are detected and preserved in version history even when automatic history is off; restoring from trash or archive never overwrites an existing file; "Save a copy" onto the original file no longer empties it; unreadable recovery drafts are quarantined instead of deleted.
- **Read-only databases during recovery.** Databases held read-only by an unfinished operation clearly say so across pages, linked views and the tree, block conflicting edits and layer actions until recovered, and resume editing immediately once **Try again** succeeds.
- **Windows and macOS disk reliability.** Enabling sync on Windows skips Amby's own lock files when making the pre-sync backup; macOS vaults on exFAT/FAT drives ignore `._` AppleDouble files and recover cleanly; deleted files created on macOS are noticed reliably; `Ctrl+click` on Windows and Linux opens links again.
- **Sync reliability.** Renamed unreadable or oversized files are no longer treated as deleted on other devices, case-only folder renames are preserved, failed sync attempts back off, and sync errors explain what happened.
- **Editor and formatting.** Preserved inline styles beside punctuation, Word-for-the-web pasted images/headings/lists, task lists ending with an empty item, underline/colour with links, standalone image caret placement, and independent dirty state across split panes.
- **Plugins and settings.** Plugins targeting 0.1.11 install in beta and dev builds; enabling or disabling plugins no longer resets scroll position or undo history in open notes; plugin installation errors report the exact cause; AI settings on new installations no longer show the removed legacy screen.
- **Android reliability.** Fixed first-time sync backup path resolution, Back navigation order, theme persistence, photo-selection drawer swipes, notifications sheet content, and readable prompts for unsupported Android System WebView versions (older than 111).
- **UI polish.** Fixed dark-theme panel and menu borders, viewport-clamped popovers and submenus, emoji grid scrolling in context menus, macOS Settings window buttons, database search reset on close, and 13-language mobile translations.

## Security

- Updated `zbus` to 5.19.1 (RUSTSEC-2026-0724) and removed obsolete Rust advisory exceptions.
- Android HTTPS requests (sync, AI, plugin store and page titles) now verify certificates against the device's system certificate store.
- Hardened sync server account token rechecks, blob body limits and `X-Forwarded-For` handling, and added `sync/Cargo.lock` auditing to release checks.

## For developers

- **Typed Rust errors.** Replaced stringly-typed backend errors with structured error types (`StorageError`, `FileError`, `IndexError`, `HistoryError`, `PropertyError`, `ItemError`, `IconsError`, `RecoveryError`, `PackageError`, `Refusal`) across `amby-core` and Tauri commands.
- **Plugin API and Excalidraw split.** Moved Excalidraw to `MrDarkOm/AmbyNotes-Excalidraw`; added `api.notes`, `api.attachments`, `api.network`, `api.ai`, `api.dictation`, `api.package.load`, `settingFields`, and `getFileRevision` / `expectedRevision` writes.
- **Tooling and benchmarks.** Added `npm run scale:benchmark` (up to 100,000 notes), wide 60-property database benchmarks, `npm run design:canvas`, deferred Lucide/emoji/canvas-format loading, and stricter ESLint import boundaries.
