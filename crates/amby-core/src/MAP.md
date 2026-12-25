# Vault and storage core map

`amby-core` is the shared Rust library for vault services and read-only AI tools.
The [desktop backend](../../../src-tauri/src/MAP.md) supplies IPC, windows, watcher
delivery, and sync orchestration. The [Cargo workspace](../../../Cargo.toml) keeps
the [sync workspace](../../../sync/MAP.md) separate.

Where things are in `crates/amby-core/src/`: every folder and file with a line about it. How a part works is in the
map beside its code.

Before changing persistence, indexing, frontmatter, rename, history, or trash,
read the [vault format](../../../docs/vault-format.md) and
[Markdown compatibility](../../../docs/markdown-compatibility.md).

## Folders

| Folder                                                                               | What is there                                                       | Details                               |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------- | ------------------------------------- |
| [index/](index/)                                                                     | Note index, search, links, tags, load of a vault                    | [Index](index/MAP.md)                 |
| [vault/](vault/)                                                                     | Scan of the disk, tree, ID migration                                | [Vault contents](vault/MAP.md)        |
| [vault_context/](vault_context/)                                                     | Tests of opening a vault                                            |                                       |
| [bundle/](bundle/)                                                                   | Notes with layers and assets: create, rename, move                  | below                                 |
| [structural/](structural/), [cli_ipc/](cli_ipc/)                                     | CLI operations with a journal, messages between the CLI and the app | [Interrupted work](structural/MAP.md) |
| [vault_tools/](vault_tools/), [tool_set/](tool_set/), [ai_proposals/](ai_proposals/) | Tools of the CLI, MCP and AI                                        | [Tools](vault_tools/MAP.md)           |
| [database/](database/)                                                               | Databases                                                           | [Databases](database/MAP.md)          |
| [project/](project/)                                                                 | Creative workshops: discovery, creation, recovery                   | [Workshop](project/MAP.md)            |
| [property_groups/](property_groups/)                                                 | Properties of notes                                                 | [Properties](property_groups/MAP.md)  |
| [icons_favorites/](icons_favorites/)                                                 | Icons and favorites                                                 | below                                 |
| [system_recycle_bin/](system_recycle_bin/)                                           | Windows Recycle Bin                                                 | [Interrupted work](structural/MAP.md) |

## Files by area

| Area                  | File                                             | What it does                                        | Details                                          |
| --------------------- | ------------------------------------------------ | --------------------------------------------------- | ------------------------------------------------ |
| Vault                 | [lib.rs](lib.rs)                                 | Modules of the library                              |                                                  |
|                       | [vault_context.rs](vault_context.rs)             | The open vault: opening, refresh, lease             | [structural](structural/MAP.md)                  |
|                       | [paths.rs](paths.rs)                             | Path guards, the text lock                          | [security](../../../docs/filesystem-security.md) |
|                       | [vault_index.rs](vault_index.rs)                 | Old entry point, passes on to `index/` and `vault/` | [index](index/MAP.md)                            |
| Notes                 | [frontmatter.rs](frontmatter.rs)                 | YAML header, BOM, line endings, identity in a note  |                                                  |
|                       | [note_edit.rs](note_edit.rs)                     | Simple edits of a note                              | [tools](vault_tools/MAP.md)                      |
|                       | [note_section_edit.rs](note_section_edit.rs)     | Edits of one section                                | [tools](vault_tools/MAP.md)                      |
|                       | [note_outline.rs](note_outline.rs)               | Headings and one section                            | [tools](vault_tools/MAP.md)                      |
|                       | [note_versions.rs](note_versions.rs)             | Versions of a note for the CLI and MCP              | [tools](vault_tools/MAP.md)                      |
|                       | [note_templates.rs](note_templates.rs)           | Templates and daily notes                           | [tools](vault_tools/MAP.md)                      |
| Properties            | [property_store.rs](property_store.rs)           | The old `properties.json`, read only                | [properties](property_groups/MAP.md)             |
|                       | [property_template.rs](property_template.rs)     | Basic properties                                    | [properties](property_groups/MAP.md)             |
| Writing files         | [atomic_fs.rs](atomic_fs.rs)                     | Atomic writes, renames without replacing            | [structural](structural/MAP.md)                  |
|                       | [durable.rs](durable.rs)                         | Parts of a journal                                  | [protocol](../../../docs/mutation-protocol.md)   |
|                       | [self_write.rs](self_write.rs)                   | Own writes told from foreign ones                   | [structural](structural/MAP.md)                  |
| Versions and recovery | [history.rs](history.rs)                         | Versions of notes                                   | [structural](structural/MAP.md)                  |
|                       | [recovery.rs](recovery.rs)                       | Drafts after a crash                                | [structural](structural/MAP.md)                  |
|                       | [undo.rs](undo.rs)                               | Exact undo of rename, move and merge                | [structural](structural/MAP.md)                  |
|                       | [staging_recovery.rs](staging_recovery.rs)       | Staging files left by a crash                       | [structural](structural/MAP.md)                  |
|                       | [recovery_issues.rs](recovery_issues.rs)         | What recovery could not finish                      | [structural](structural/MAP.md)                  |
|                       | [recovery_quarantine.rs](recovery_quarantine.rs) | Stuck journals moved aside                          | [structural](structural/MAP.md)                  |
| Archive and trash     | [archive.rs](archive.rs)                         | The archive                                         | [structural](structural/MAP.md)                  |
|                       | [archive_error.rs](archive_error.rs)             | Why an archive operation did not happen             | [structural](structural/MAP.md)                  |
|                       | [archive_migration.rs](archive_migration.rs)     | Old trash moved into the archive                    | [structural](structural/MAP.md)                  |
|                       | [recycle_bin.rs](recycle_bin.rs)                 | Service trash                                       | [structural](structural/MAP.md)                  |
|                       | [recycle_bin_error.rs](recycle_bin_error.rs)     | Why a trash operation did not happen                | [structural](structural/MAP.md)                  |
|                       | [recycle_bin_preview.rs](recycle_bin_preview.rs) | Preview of an archived item                         | [structural](structural/MAP.md)                  |
|                       | [system_recycle_bin.rs](system_recycle_bin.rs)   | System trash                                        | [structural](structural/MAP.md)                  |
| AI, CLI and MCP       | [ai_tools.rs](ai_tools.rs)                       | Tools of the AI panel                               | [tools](vault_tools/MAP.md)                      |
|                       | [mcp.rs](mcp.rs)                                 | MCP messages                                        | [tools](vault_tools/MAP.md)                      |
|                       | [desktop_launch.rs](desktop_launch.rs)           | Arguments the CLI starts the app with               | [structural](structural/MAP.md)                  |
| Shared                | [model.rs](model.rs)                             | Types that cross IPC                                |                                                  |
|                       | [storage_error.rs](storage_error.rs)             | Error codes the interface gets                      |                                                  |
|                       | [lock_util.rs](lock_util.rs)                     | Locks after a panic                                 |                                                  |
|                       | [scale_bench_fixture.rs](scale_bench_fixture.rs) | Vaults for the benchmarks                           | [tests](../../../tests/MAP.md)                   |

## Bundles, icons and paths

- **Vault authorization / canonical paths** — [paths.rs](paths.rs), [vault_context.rs](vault_context.rs), [desktop path grants](../../../src-tauri/src/path_grants.rs)
- **YAML, note envelope (BOM, line endings)** — [frontmatter.rs](frontmatter.rs)
- **Bundle/layer/note operations** — [bundle/mod.rs](bundle/mod.rs), [bundle/notes.rs](bundle/notes.rs), [bundle/layers.rs](bundle/layers.rs), [bundle/assets.rs](bundle/assets.rs)
- **Mutation planning, execution, rollback** — [bundle/planning.rs](bundle/planning.rs), [bundle/execute.rs](bundle/execute.rs), [bundle/rollback.rs](bundle/rollback.rs), [bundle/path_ops.rs](bundle/path_ops.rs)
- **Properties of notes (appendix З), old `properties.json`** — [property_groups map](property_groups/MAP.md), [property_store.rs](property_store.rs), [property_template.rs](property_template.rs), [commands/properties.rs](../../../src-tauri/src/commands/properties.rs)

[Icons and favorites](icons_favorites/mod.rs) own the synchronized JSONL sidecars, image files, and legacy session migration. Folder moves and renames carry their keys through the bundle and structural operations.

## Rules

Markdown, attachments and durable sidecars are authoritative; index computations
must not rewrite them, except `assign_missing_identities` in the scan (a note without
`amby-id` gets one after an `id-assignment` snapshot). Preserve unknown YAML and Markdown,
BOMs and line endings. Use the existing vault guards, snapshots, atomic writes
and journal recovery.

`.amby/properties*` and relation journals in `.amby/recovery/database_relations/`
and `.amby/recovery/database_relation_schemas/` are durable. Activation preflights both journal
families before conditional rollback and index loading, and propagates errors.
Keep excluded metadata directories out of indexing.

## Tests

Service tests live beside the code. Run `cargo test --locked -p amby-core` to run
them independently or `npm run rust:test` to also run the desktop tests and export
IPC bindings. [LockExt](lock_util.rs) recovers poisoned locks only where partially
completed work is harmless.
