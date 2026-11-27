# Amby 0.1.5 — September 27, 2026

Modules and presets, a debug mode with a diagnostic report, resizable images and collapsible callouts, plus fixes for lost text when switching tabs.

## ✨ Highlights

- **Modules and presets.** Install, update, roll back and remove signed module packages in Settings, and switch between built-in or your own module presets.
- **Debug mode.** A log viewer with search and filters, operation timings, and a recording you can review as JSON before saving a diagnostic report.
- **Resizable images.** Drag an image's edge, pick 25%, 50%, 75% or Auto, or type a width; Obsidian size syntax (`![Alt|300](…)`) is kept.
- **Collapsible callouts.** Click a callout's title to fold it; `> [!NOTE]-` and `> [!NOTE]+` open folded or unfolded, as in Obsidian.
- **No more lost text between tabs.** Switching tabs no longer empties sketches or overwrites a neighbouring note, and pending edits are saved before every switch.

## 🧩 Modules

- Settings → Modules shows each package's size, active version and history; install from a `.json` or `.amby-pkg` file, from a URL or from GitHub Releases, roll back a version or remove it after a confirmation.
- Packages are checked by Ed25519 signature and SHA-256 checksums before install; a forged signature is refused.
- Module presets: the built-in "Minimal" and "Standard", plus presets you create, rename and delete. Changing a built-in preset offers to save a copy instead.
- Choosing a preset that needs modules you do not have lists them with "Download all".
- Pick a capability preset when creating a new vault.
- Canvas is optional and off in the "Standard" preset. When Canvas or Sketch is off, you cannot add or create those layers.
- A module that keeps failing is put in quarantine, and safe mode survives a restart.

## 🔍 Debug mode

- Turn on debug mode in Settings → General, choose the log level (Debug, Info, Warn, Error) and optionally write the log to disk (`amby.log`, rotated at 5 MB).
- The log viewer searches and filters by source and level, follows new events, copies and saves the log; the "Summary" tab shows the app's health.
- Record a reproduction, mark the moment it failed and review the JSON report before saving it. Recording continues after you close the panel and has time and event limits.
- Save diagnostics show queue wait, duration and outcome. Automatic diagnostics strip note text, names, paths and secrets.
- Clearing the log clears it in other windows too.

## ✏️ Editor

- Press Enter in the title field to save the name and jump to the first line of the note.
- When autosave pauses because the file changed outside Amby, an amber banner above the editor reopens the conflict dialog.
- Local history removes old snapshots automatically (by default after 20 copies or 30 days); change the limits or clean up by hand in Settings → Modules → History.

## 🗃 Databases

- Renaming a select or status option keeps the values that used it.
- Bulk frontmatter changes are journaled with backups in `.amby/recovery/database_batches/`; an interrupted batch is recovered when the vault opens again.
- Migration rollback checks checksums and leaves files the migration did not touch alone.
- Formulas can refer to properties by ID or by name and report circular references.
- Row lists refetch if the data changed during a request.

## 📄 Documents and layers

- The "…" menu groups layer actions: choose the main layer that opens by default, switch layer, add a layer that is not attached yet, or remove one (to the trash or just detach).
- The layer switch in the header appears only when a document has more than one layer, and the file tree shows the main layer's icon.
- "Attachments display" appears only in text notes.

## 🗂 Interface

- Tabs have one width and shrink evenly when many are open; the close button shows on the active tab and on hover.
- The active tab, the layer switch and buttons have short animations; settings and diagnostics tabs slide between pages.
- Canvas, databases, sketches and the graph use the note background in every theme; the graph opens in the same card as notes.
- Lock and settings buttons form one group in notes, databases and canvases. On a narrow sketch, the tool bar folds into one button.
- The macOS Dock icon matches the size of other apps.

## 🛠 Fixes

- Editors are tied to their tab and file, so one note can no longer overwrite another or share its undo history.
- Sketches are no longer reset to an empty drawing when you switch tabs, and open documents are no longer dropped from memory while their tab is open.
- Opening or switching notes and sketches no longer marks them unsaved or writes them to disk.
- A sketch no longer shows a blank area until you click; it shows a spinner while loading.
- Opening a database from the file tree opens its note layer correctly.
- On Windows, saves retry when antivirus or search indexing briefly locks the file.

## For developers

- Third-party plugin code can run in a Worker sandbox without `window`, the DOM, `localStorage` or Tauri, using a capability broker for vault access. Community plugins are not enabled.
- Packages are staged and published atomically to `modules/<id>/<version>/`; `npm run build:modules` builds signed `.amby-pkg` packages; downloads are limited to 50 MB.
- Excalidraw and React Flow load only when a sketch or canvas opens.
- Note saves hold the write gate only for the atomic write and history snapshot, not for reading, link extraction or indexing.
- Release notes moved to `updates/upd_<version>.md` with `upd_next.md` as the draft; older docs moved to `docs/archive/`; Prettier and Rustfmt run strictly with `.git-blame-ignore-revs`.
- Large database, frontmatter, settings and database-workspace files were split; audits of the module prototype and of storage risks were added.
