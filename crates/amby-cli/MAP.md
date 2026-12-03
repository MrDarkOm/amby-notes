# CLI map

`cargo build --locked -p amby-cli` builds `amby` without the desktop runtime.
The [CLI contract](../../docs/cli.md) describes commands, the JSON envelope,
exit codes, vault selection and MCP configuration.

- [args.rs](src/args.rs) parses CLI arguments and reports contextual usage errors. [help.rs](src/help.rs) owns the command and option metadata used by validation, typo suggestions, and localized help.
- [config.rs](src/config.rs) reads the desktop vault registry and interface preference, resolves the vault and its selection source, and stores the CLI vault selection separately.
- [doctor.rs](src/doctor.rs) reports vault selection, desktop reachability and lease status, enabled modules, index snapshot freshness and pending structural recovery without changing the vault.
- [history.rs](src/history.rs) lists, reads and restores saved note versions via `amby_core::note_versions`, verifying version ownership and delegating restores over local IPC when desktop Amby holds the vault lease.
- [language.rs](src/language.rs) resolves English and Russian CLI output from command-line and environment overrides, desktop preferences and the Windows user language.
- [main.rs](src/main.rs) resolves note references and formats command results, including `outline`, `section`, `edit`, `patch`, `prop`, `delete`, `info`, `orphans`, `unresolved`, `attachments`, `attach`, `bulk` and filtered `search`.
- [The local IPC contract](../../docs/cli-ipc.md) defines delegation to the desktop if the vault lease is held.
- [The shared structural operations](../amby-core/src/structural/mod.rs) implement rename, move, archive, restore and recovery.
- [daily.rs](src/daily.rs) adds the write scope, previews and module switches to the [shared template and daily-note rules](../amby-core/src/note_templates.rs).
- [db.rs](src/db.rs) executes `amby db` (`list`, `show`, `guide`, `cat`, `view`, `append` (`--only-if`), `rows`, `new`, `create`, `view add`, `set` (including `--file`), `link`, `delete`) and prints; lookups and writes use [vault_tools](../amby-core/src/vault_tools/mod.rs) of `amby-core`. The `delete` command shares the MCP row mutation and [system-trash rules](../amby-core/src/vault_tools/delete.rs). The `guide` command prints the text of [database_guide.rs](../amby-core/src/vault_tools/database_guide.rs).
- [busy.rs](src/busy.rs) waits for the vault's lease and decides when the desktop is asked.
- [edit.rs](src/edit.rs) reads payloads, runs `$VISUAL`/`$EDITOR` interactive sessions and fragment patches, and renders previews for [the shared note writer](../amby-core/src/note_edit.rs).
- [terminal_markdown.rs](src/terminal_markdown.rs) renders Markdown and optional frontmatter for `amby view` and `amby db view`. [terminal_viewer.rs](src/terminal_viewer.rs) handles interactive wrapping, scrolling and search. [terminal_field.rs](src/terminal_field.rs) handles terminal escaping and preserves redirected TSV. [main.rs](src/main.rs) reads absolute Markdown paths and `-` stdin directly or within an explicit vault.
- Tool schemas and the shared read dispatch live in `amby-core` ([tool_set](../amby-core/src/tool_set/mod.rs)); the desktop AI panel uses the same definitions. The CLI files below re-export them and keep the dispatch that needs the CLI (writes, local desktop IPC, `open_in_amby`).
- [mcp_tools.rs](src/mcp_tools.rs) dispatches scoped operations, including property and deletion tools. See the [MCP tools contract](../../docs/mcp.md).
- [mcp_extra.rs](src/mcp_extra.rs) holds the hygiene, attachment, template, daily-note, property order and bulk tools and the prompts.
- [mcp_notes.rs](src/mcp_notes.rs) holds `edit_note`, `restore_version` and `open_in_amby`; the outline, section and version reads are `tool_set::note_read`.
- [mcp.rs](src/mcp.rs) carries the shared JSON-RPC tools over bounded stdio frames, serves notes as resources and reports changes of subscribed notes.
- [launch.rs](src/launch.rs) dispatches a note path to the [desktop argv handler](../../src-tauri/src/cli_open.rs).
- The [read-only core catalog](../amby-core/src/index/read_only.rs) owns snapshot validation and the disk fallback.
- [cli.rs](tests/cli.rs) exercises the binary with disposable vaults; [command_help.rs](tests/command_help.rs) covers the metadata table, two-level help and parser diagnostics; [locale.rs](tests/locale.rs) covers language resolution; [doctor.rs](tests/doctor.rs) covers `vault current` and `doctor`; [history_cli.rs](tests/history_cli.rs) covers `history list`, `show` and `restore`; [note_editing.rs](tests/note_editing.rs) covers `outline`, `section`, `view -`, `patch` and interactive `edit`; [props_search_delete.rs](tests/props_search_delete.rs) covers properties, filtered search, deletion and the MCP protocol fixes; [links_attachments_bulk.rs](tests/links_attachments_bulk.rs) covers hygiene, attachments, property order, prompts and bulk edits, [daily_templates.rs](tests/daily_templates.rs) covers templates and daily notes, [database_cli.rs](tests/database_cli.rs) covers `amby db`, [database_kinds.rs](tests/database_kinds.rs) covers the task board and grouped views, [notes_history.rs](tests/notes_history.rs) covers fragment edits, sections, versions, row deletion and subscriptions, with fixtures in [common](tests/common/mod.rs).
