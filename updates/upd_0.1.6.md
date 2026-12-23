# Amby 0.1.6 — October 2, 2026

Rollups, databases embedded in notes that show real views, typed filters, silent updates and a choice of how files are deleted.

## ✨ Highlights

- **Rollups.** A "Rollup" property picks a relation, a field of the linked pages and a function: count, unique values, sum, average, min, max, earliest or latest date, or percent done.
- **Databases inside notes.** An embedded database shows a real table, board, list or gallery that you can edit and switch; the "Linked to this page" filter shows only records linked to the current page.
- **Views remember their settings.** Column widths and wrapping, the pinned column, hidden properties, filters and sorts are saved in the view.
- **Silent updates.** With automatic updates on, a new version installs at launch without prompts on Windows, macOS and Linux AppImage.
- **Choose how files are deleted.** System trash (default), the vault's own trash (`.amby/trash`) or permanent deletion, which always asks first.

> **Important.** Linux installs from `.deb` or `.rpm` skip automatic installation so that no password prompt appears; update them by hand.

## 🗃 Databases

### Rollups and formulas

- Rollup offers only functions that fit the chosen field; change the setup later from the column menu.
- Cells and cards show computed values, and zero, "no data" and an error look different. Before, rollup and formula values showed as a dash.
- A number overflow in a formula or rollup shows an error instead of a wrong partial sum.

### Filters and sorts

- Filters fit the property type: pick a select or status value from a list, pick a date with before, after, on or after, on or before, compare numbers without typing `>100`. Conditions combine with "and".
- Several sorts, in order. A complex filter made elsewhere (or, nested groups) is kept and shown as one you can reset.
- "Is not" now also matches rows with no value.

### Views and cards

- Embedded databases: a record added from a "Linked to this page" view is linked to that page; if other filter conditions would hide it, Amby says why.
- If two windows changed different settings of a view, both changes are kept.
- Board columns come from the select or status options, including empty ones, count cards across the whole database and load cards per column. "No value" is always last, and cards without a value can be dragged into a column.
- Choose which properties cards show in Board, List and Gallery, and the card size in Gallery. Gallery shows the first image from a "Files" property as the cover.
- Cards show option names with their colours, page titles for relations and formatted numbers and dates, never IDs or file paths; at most three properties per card.
- Chart uses the same filter and search as the table and updates when data changes.

### Relations

- The relation picker searches the whole linked database, loads more as you scroll and shows a "Retry" on error instead of an empty list. Pages with the same title show their path.
- Relations show as icon-and-title chips: opening a page and removing the link are separate actions, and a compact cell shows three and "N more".
- Search, open and create pages from the Properties panel too; it writes values the same way as the table.
- Changing a relation's target keeps its page limit and two-way setting, and you can remove the one-page limit.
- Relation changes check file revisions, are journaled with backups of both sides and recover after a crash; a failed two-way setup no longer leaves a stray reverse property.

### Safety

- Creating a status property no longer breaks the database: options get groups in order ("Not started" first, "Done" last), and existing databases without groups read as "Not started".
- Renaming a database property no longer rewrites YAML in notes; changes that would hide values or break formulas are refused.
- A cell edit stops before touching notes if Amby cannot make a recovery point.
- Changing a YAML property touches only that exact top-level key; ambiguous values are refused.

## ✏️ Editor

- A note whose Markdown Live Preview cannot keep exactly opens in Source mode.
- The caret no longer disappears after autosave, including on Windows.
- Autosave of canvases and sketches no longer overwrites changes made by another app: Amby asks whether to keep your version or the one on disk, and your edits stay in recovery drafts.
- The conflict dialog can be closed and reopened later; saving a copy and manual merge are under more options.
- No more false conflicts while typing fast or when file events arrive late.

## 🗂 Interface

- Teal, emerald and amber accents are brighter; file tree tooltips show what a note with children contains.
- When the left panel is unpinned on macOS, tabs no longer sit under the window buttons.
- Switching to a sketch or canvas layer no longer refreshes the whole file tree.
- After an interrupted operation, the vault shows a notice when it opens; no data is deleted.

## 🔒 Security

- Installed third-party modules no longer run in the main window; built-in modules work as before.
- Module install, rollback and removal refuse paths outside their folder, symbolic links and invalid versions, and check every file's checksum. Incompatible app versions or missing dependencies block activation.
- Permanent deletion refuses symbolic links. A failed move to the trash never turns into permanent deletion.
- Rustls, Vitest, markdown-it, DOMPurify and Excalidraw's vulnerable dependencies were updated.

## For developers

- `contextPageId` and `@currentPage` in queries; rollup and filter-operator registries in Rust with JSON mirrors checked by tests; `configureDatabaseRollup`; `wrappedFields` in table `layoutConfig`.
- `.ambd/records` values move into notes without overwriting existing values; old files go to `.ambd/legacy-records/`. Durable journals share `durable.rs`; damaged journals go to `quarantine/`; contract in `docs/mutation-protocol.md`.
- `delete_item` takes the deletion mode. Tag releases first run the full checks on the tagged commit.
- Tests: relation IPC, 22 failure points and a real process crash during two-way relation writes, Windows batch rollback. Performance at 10,000 notes: about 0.5 s to update one file in a debug build.
- Agent entry point and subsystem maps added; plans for the AI agent, Excalidraw boards, the creative module and databases; a Windows audit; the module signing key replacement is required before third-party modules run.
