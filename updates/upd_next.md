# Amby — Next version

## New

- **Welcome on the first launch.** A short wizard asks for the language, a starting set of modules (Minimal, Standard, or Writer), the theme and accent colour, and offers to sign in to sync. "Skip" on the first step gives the standard modules, the standard theme matching the system, the rose accent and no sync.
- **Writer starting set.** The creative workshop with databases, templates, history, tags, links and favorites, without the graph, AI or drawing.

## Interface

- The main window keeps its intended title and size on Windows and Linux, and opens in a compact centred window (720×560) before a vault is opened (welcome wizard, loading, and vault picker) on macOS, Windows, and Linux; opening a vault restores the user's window size (1280×800 by default). The line under the header of pre-vault screens is gone.

## Changed

- **Presets are always your own.** Minimal, Standard and Writer are only starting points: a new vault gets "My preset" made from the chosen set, and module switches edit it directly without asking to create a custom copy. Existing vaults on a built-in preset migrate automatically on open with the same modules and layout, backed up under `.amby/migrations/preset-own-v1/` with outcome tracking and rollback. Creating a new preset in Settings can start from the current modules or from one of the starting sets.

## Fixed

- Choosing a preset in Settings could leave some modules in the wrong state because switches ran concurrently; module toggles now run sequentially.
- New and replaced workspace profile snapshots omit the old signature placeholder. Existing vaults keep their saved module choices.
- Isolated test profiles disable PATH and MCP changes and keep AI API keys and sync secrets in memory. Start over continues to skip system integrations and OS keychain entries. The macOS native test harness builds with one embedded app Info.plist.

## Settings

- Catppuccin and Material Gruvbox now offer a System mode in Settings and during first launch. It switches between the family's light and dark palettes when the system appearance changes.
- New Debug switch "System context menu": shows the system menu (Inspect, Copy, Reload) where Amby has no menu of its own. Amby's own menus still replace it; the switch is off by default and applies in every window without a restart.
- New "Start over" action in Settings → About: removes an explicit allow-list of Amby's local data outside vaults (settings, workspace list, notice journal, logs, CLI vault choice, `amby` PATH entry, MCP client entries, selective preference keys, plus optional local sync sign-out, AI connections / provider session data, and pre-sync backups) and restarts like a fresh install. Vault folders, `.amby/` inside vaults, installed modules, and unknown entries are never touched; Start over refuses while sync or writes are busy, recovery drafts exist, or any window has unsaved edits.

## Command line

- Switch the active workspace’s modules from the terminal, preview dependency changes and see the same switches in Amby, MCP and the AI panel.

- `amby db field add DB NAME --type TYPE [--option NAME]...` adds a field (text, number, checkbox, date, url, select, multi-select or status) to a database, and `amby db option add DB PROPERTY NAME [--color] [--group]` adds one option to a select, multi-select or status field. Both take `--dry-run` and `--json`. A value that is not an option is still refused, so a typo never becomes an option; agents are told to add options only when asked.
- A row can be named by a short key: give the database a text field called `Key` (or `Ключ`) and use its value wherever a row is named, for example `amby db set Tasks TASK-124 Status Done`. Two equal keys are reported as ambiguous.
- `amby section NOTE HEADING` can now edit as well as read: `--append`, `--replace`, and `--check N` / `--uncheck N` for checklist items (`--file` or stdin for long text, `--dry-run`, `--occurrence`). Only the changed bytes are written; BOM, header and line endings stay, and a `cli-edit` history version is kept.
- MCP gets `edit_section` (write grants only): append to, replace or tick checklist items in one note section by its heading, with `dryRun`, folder-scoped grants and an `ai-edit` history version, the same as `amby section`. It is not in the desktop AI panel.
- MCP gets `add_database_option` (write grants only), and `add_database_property` and `add_database_option` accept `dryRun`.
- A refused option on a property that has no options yet says so and shows how to add one, instead of printing an empty list.
- A row title with `/`, `:` or another character a file name cannot hold is refused with those characters named and a suggestion, instead of "Invalid arguments".
- A relation to an archived task shows its title instead of an internal ID.
- `archive` and `restore` print the real archive path instead of the same path twice.
- The "cell changed" refusal is now a complete sentence in English and Russian.
- Every command that takes a note accepts a path without `.md`, for example `amby append Inbox/Standup`.
- New commands: `amby attachments read PATH [--raw]` (prints a text attachment, or the bytes of another file to a pipe or `--raw`, or a description in a terminal; the limits of the MCP tool), `amby db rename DB NAME`, `amby db field rename DB PROPERTY NAME` and `amby db relation add DB TARGET NAME INVERSE [--single]`. All take `--json` and work through desktop Amby when it holds the vault; help and messages are in English and Russian.
- MCP gets what the CLI already had: `set_database_value` takes `also`, `onlyIf` and `dryRun` (as `db set --also/--only-if/--dry-run`), `append_note` takes `database` with `onlyIf` (as `db append --only-if`), `create_database_row` takes `values`, `template`, `duplicate` and `dryRun` (as `db new`), `create_database` and `create_database_view` take `dryRun`, `list_versions` takes `limit`, and two new tools: `read_database_guide` (the text of `db guide`) and `recover_operations` (as `amby recover`; needs write access to the whole vault). `rename_database` and `rename_database_property` also accept a database or property given by name.
- Behaviour change for MCP clients: `create_database_row` now refuses a title the database already has (`rowExists`, as `amby db new`) unless `duplicate` is true, and applies the database's default template. It used to make an empty row and allow duplicates.
- The database agent guide (`amby db guide` / MCP `read_database_guide`) now also shows the matching MCP tool call and key parameters next to each CLI step (`query_database`, `read_note`, `set_database_value` with `expectedValue`/`also`/`onlyIf`/`dryRun`, `append_note` with `database`/`onlyIf`, `create_database_row` with `values`/`template`/`duplicate`, `edit_section`, `add_database_option`, `add_database_property` and `read_database`).
- `amby workshop` closes the eight Creative Workshop CLI/MCP gaps. List and inspect workshops and stories, create workshops, sections, stories and text pages, and update workshop names and tags. Commands support `--json`, English and Russian output, and desktop delegation under the existing vault lease rules.

## Documentation

- The CLI contract now says that a property write takes a history snapshot only when the vault's history is on, while `append`, `write`, `patch` and `section` always keep a version; the MCP contract says a read-only server hides the write tools.

- New user guide for the `amby` command line and its MCP mode, with examples run against a sample vault: `docs/guide/cli.md` (English) and `docs/guide/cli.ru.md` (Russian), linked from the README.

## Maintenance

- A CLI/MCP parity table (`crates/amby-cli/src/parity.rs`) and a test fail when a command, flag or MCP tool exists on one surface only without a listed reason; known gaps are listed in it.
- The CLI/MCP parity gaps are closed except the creative workshop tools, which stay listed as gaps; the logic behind each new surface is one function shared with the other (`attachments::read`, `db::append_to_row`, `recover_vault`, the `setDatabaseCells` and `createDatabaseRowWith` mutations). New tests: `crates/amby-cli/tests/parity_gaps.rs`.
- Dependencies updated within their ranges to clear the production audit (cross-spawn, DOMPurify, ws and the lint tooling).
- The parallel-writers CLI test lets each MCP session wait up to 60 s for the vault, so a slow CI runner no longer fails it.
- The write dispatch of the MCP tools moved from the CLI crate into `amby-core` (`tool_set::call_write`), so the CLI, `amby mcp` and the desktop call the same code; the CLI waits for a busy vault through its own `WriteHost`.
- The parity test now covers a third surface: every MCP tool must be a panel tool or a listed `PANEL_EXCEPTIONS` row, and a new write tool needs a row in the panel's approval table (`ai_proposals/tool.rs`).
- The panel instructions for Claude Code and Codex name tools generically instead of listing them.
- The native board test verifies that cards with no stored Status count and appear in the default lane without rewriting their notes.

## AI panel and tools

- The AI panel now has every tool the MCP server has, without a second server: the reads (orphans, unresolved links, attachments, templates, the archive, database guides, workshops and stories, and the rest) follow the vault's enabled modules, and every write tool is a proposal card. Nothing is written until you apply a card (or your approval mode does): previews come from the tool's own `dryRun`, and a card is refused as outdated when the files it touched changed meanwhile. Deletions, `recover_operations` and any unknown tool always wait; moves, renames, archive restores, bulk edits and relation or rename changes in databases wait unless you chose the mode without stops; text, property and database content edits apply at once under Automatic. The only MCP tool the panel leaves out is `open_in_amby`.
- The twelve existing panel tools keep their names, schemas and undo. A card of another tool shows the tool, a diff or a summary and the files it touches; undo exists for `write_note`, `edit_section`, `new_note_from_template` and `daily_note`.
- `rename_database`, `rename_database_property` and `create_database_relation` now accept `dryRun` (an MCP argument).

- Remove only Amby’s Cursor MCP entry when disconnecting, preserving other servers.

## Welcome and vaults

- Apply the welcome wizard's starter set to My preset whenever Amby opens a vault without workspace settings. Skipping the wizard uses Standard.
- Fit the welcome wizard, vault picker and loading screen to the compact window with consistent padding.

## Start over

- In an isolated test profile, Start over cleans the profile’s app files while preserving system PATH, MCP client entries, keychain entries, and WebView preferences. The result lists skipped items and asks you to reopen the same test profile manually.
