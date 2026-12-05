# Amby — Next version

## Settings

- New Debug switch "System context menu": shows the system menu (Inspect, Copy, Reload) where Amby has no menu of its own. Amby's own menus still replace it; the switch is off by default and applies in every window without a restart.

## Command line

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

## Documentation

- The CLI contract now says that a property write takes a history snapshot only when the vault's history is on, while `append`, `write`, `patch` and `section` always keep a version; the MCP contract says a read-only server hides the write tools.

- New user guide for the `amby` command line and its MCP mode, with examples run against a sample vault: `docs/guide/cli.md` (English) and `docs/guide/cli.ru.md` (Russian), linked from the README.

## Maintenance

- A CLI/MCP parity table (`crates/amby-cli/src/parity.rs`) and a test fail when a command, flag or MCP tool exists on one surface only without a listed reason; known gaps are listed in it.
- The CLI/MCP parity gaps are closed except the creative workshop tools, which stay listed as gaps; the logic behind each new surface is one function shared with the other (`attachments::read`, `db::append_to_row`, `recover_vault`, the `setDatabaseCells` and `createDatabaseRowWith` mutations). New tests: `crates/amby-cli/tests/parity_gaps.rs`.
- Dependencies updated within their ranges to clear the production audit (cross-spawn, DOMPurify, ws and the lint tooling).
- The parallel-writers CLI test lets each MCP session wait up to 60 s for the vault, so a slow CI runner no longer fails it.
