# Vault and storage core map

`amby-core` is the shared Rust library for vault services and read-only AI tools.
The [desktop backend](../../../src-tauri/src/MAP.md) supplies IPC, windows, watcher
delivery, and sync orchestration. The [Cargo workspace](../../../Cargo.toml) keeps
the [sync workspace](../../../sync/MAP.md) separate.

Before changing persistence, indexing, frontmatter, rename, history, or trash,
read the [vault format](../../../docs/vault-format.md) and
[Markdown compatibility](../../../docs/markdown-compatibility.md).

- **Vault authorization / canonical paths** — [paths.rs](paths.rs), [vault_context.rs](vault_context.rs), [desktop path grants](../../../src-tauri/src/path_grants.rs)
- **Discovery/tree/preflight/identity migration** — [vault/scan.rs](vault/scan.rs), [vault/tree.rs](vault/tree.rs) (attached DB keeps note ID), [vault/migration.rs](vault/migration.rs)
- **YAML, note envelope (BOM, line endings)** — [frontmatter.rs](frontmatter.rs)
- **Atomic / no-replace writes and renames** — [atomic_fs.rs](atomic_fs.rs) includes bounded stream copies with a pre-publication hook for watcher fingerprints
- **Durable-journal primitives (operation IDs, revisions, guarded paths, no-replace create); protocol in [docs](../../../docs/mutation-protocol.md)** — [durable.rs](durable.rs); used by [database/relation_recovery.rs](database/relation_recovery.rs) and [database/relation_schema_recovery.rs](database/relation_schema_recovery.rs)
- **Rebuildable note index** — [index/mod.rs](index/mod.rs), [index/connection.rs](index/connection.rs), [index/schema.rs](index/schema.rs), [index/note_index.rs](index/note_index.rs), [index/sync.rs](index/sync.rs)
- **Identity, search, links/tags/refactors** — [index/identity.rs](index/identity.rs), [index/query.rs](index/query.rs), [index/filter.rs](index/filter.rs) (search narrowed by tags, header properties and a folder), [index/links.rs](index/links.rs), [index/tags.rs](index/tags.rs), [index/refactor.rs](index/refactor.rs)
- **Bundle membership in the tree** — [vault/tree.rs](vault/tree.rs) sends the canonical bundle entry with its physical layer members, including database containers with extra layers and an attached manifest whose other layers were removed. Full loads and point patches share this representation. The renderer projects folder rows when Supernotes is off. The CLI, MCP and AI-proposal paths ([structural/plan.rs](structural/plan.rs), [vault_tools/delete.rs](vault_tools/delete.rs)) follow the same rule through `is_loose_bundle_file` in [vault_tools/modules.rs](vault_tools/modules.rs): with the module off a bundle file is acted on alone.
- **Point updates (one file does not reread the vault)** — [index/sync_paths.rs](index/sync_paths.rs) (index for changed paths; `None` means run the full sync), [vault/tree_patch.rs](vault/tree_patch.rs) (tree patch from the disk with `tree_item_for_entry` of [vault/tree.rs](vault/tree.rs)), `ActiveVault::refresh_paths` in [vault_context.rs](vault_context.rs), IPC `refresh_vault_paths` in [commands/vault.rs](../../../src-tauri/src/commands/vault.rs); mutations put the patch in `FsMutationResult.tree_patch` ([commands/mutations.rs](../../../src-tauri/src/commands/mutations.rs))
- **Shadow check of point updates (debug builds)** — [shadow_check.rs](../../../src-tauri/src/shadow_check.rs): compares patches and index with a read-only full load; writes `shadow-mismatch.log`; `AMBY_SHADOW_CHECK=0` disables
- **Legacy index entry point** — [vault_index.rs](vault_index.rs) is a facade to `index/` and `vault/`
- **Bundle/layer/note operations** — [bundle/mod.rs](bundle/mod.rs), [bundle/notes.rs](bundle/notes.rs), [bundle/layers.rs](bundle/layers.rs), [bundle/assets.rs](bundle/assets.rs)
- **Mutation planning, execution, rollback** — [bundle/planning.rs](bundle/planning.rs), [bundle/execute.rs](bundle/execute.rs), [bundle/rollback.rs](bundle/rollback.rs), [bundle/path_ops.rs](bundle/path_ops.rs)
- **Properties of notes (appendix З), old `properties.json`** — [property_groups map](property_groups/MAP.md), [property_store.rs](property_store.rs), [property_template.rs](property_template.rs), [commands/properties.rs](../../../src-tauri/src/commands/properties.rs)
- **Creative workshops (discovery, create, recovery)** — [project map](project/MAP.md)
- **Database domain** — [database map](database/MAP.md)
- **Workspace module catalog and own-preset switches** — [vault_tools/modules.rs](vault_tools/modules.rs) with [module-catalog.json](vault_tools/module-catalog.json) owns compatibility reads, dependency plans and atomic compare-and-write. [tool_set](tool_set/mod.rs) exposes the shared read-only list.
- **Local CLI protocol** — [cli_ipc/mod.rs](cli_ipc/mod.rs) defines the mutation and read-only status requests and bounded frames. The transports authenticate by [Unix user ID](cli_ipc/unix.rs) or [Windows user SID](cli_ipc/windows.rs).
- **Structural CLI operations** — [structural/mod.rs](structural/mod.rs) owns the process lease and entry points, [structural/plan.rs](structural/plan.rs) prepares paths and refactors, and [structural/journal.rs](structural/journal.rs) publishes and resumes changes. [vault_context.rs](vault_context.rs) shares activation recovery with the CLI.
- **Templates and daily notes (two workspace modules)** — [note_templates.rs](note_templates.rs): module settings, template list and rendering, the path of a day's note; switches in [vault_tools/modules.rs](vault_tools/modules.rs); desktop commands in [commands/note_templates.rs](../../../src-tauri/src/commands/note_templates.rs), CLI in [daily.rs](../../amby-cli/src/daily.rs)
- **Simple CLI edits** — [note_edit.rs](note_edit.rs) preserves frontmatter and coordinates publication with [the desktop text lock](paths.rs); it also replaces an exact body fragment and captures `NoteSnapshot` for conflict-checked interactive edits.
- **A note by parts and its versions (CLI/MCP)** — [note_outline.rs](note_outline.rs) lists headings and reads one section; [note_versions.rs](note_versions.rs) lists, reads and restores the versions in [history.rs](history.rs) inside a write scope.
- **Stale `.amby-tmp-*` staging files after a crash (moved to `.amby/recovery/staging/` on vault open; the archive panel lists, copies and deletes)** — [staging_recovery.rs](staging_recovery.rs), called from [vault_context.rs](vault_context.rs); unfinished journals: [recovery_issues.rs](recovery_issues.rs)
- **Snapshots / crash recovery** — [history.rs](history.rs), [recovery.rs](recovery.rs)
- **Exact undo of a rename, a move that rewrote links, and a merge** — [undo.rs](undo.rs) (digests, checks, writing back, moving back without touching links); records in `UndoRecord` of [model.rs](model.rs); command and gate in [commands/undo.rs](../../../src-tauri/src/commands/undo.rs), tests in [undo_tests.rs](../../../src-tauri/src/undo_tests.rs)
- **Archive `.amby/archive/` (К), old trash, OS trash** — [archive.rs](archive.rs), [archive_migration.rs](archive_migration.rs) (trash → archive, journal), [recycle_bin.rs](recycle_bin.rs) (service trash), [system_recycle_bin.rs](system_recycle_bin.rs) (`SystemTrash`) and its [Windows Recycle Bin checks](system_recycle_bin/windows.rs); routing in [commands/mutations/removal.rs](../../../src-tauri/src/commands/mutations/removal.rs)
- **Self-write fingerprints and reconciliation** — [self_write.rs](self_write.rs)
- **Capability-checked MCP operations** — [vault_tools/mod.rs](vault_tools/mod.rs) applies scoped writes, [workspace module switches](vault_tools/modules.rs) gate the domain tools, [database reads](vault_tools/database_query.rs) filter, order and show rows by names, [database values](vault_tools/database_values.rs) find rows by name and refuse unknown options, [agent instructions](vault_tools/database_guide.rs) read one database and render the text of [agent_guide.rs](database/agent_guide.rs) for `amby db guide` and the desktop, [new rows](vault_tools/database_new.rs) check every value, template and title and publish a row with its values and optional Markdown in one file (`amby db new`, `create_database_row`), [database tools](vault_tools/database.rs) create ready databases (`kind`) and grouped views and authorize the exact Relation write plan and reuse database mutations, [workshop tools](vault_tools/workshop.rs) use the journaled project domain and story text operations, [property tools](vault_tools/properties.rs) wrap the [property groups](property_groups/MAP.md) for the CLI and MCP, [deletion](vault_tools/delete.rs) moves an item to the system trash only, [hygiene](vault_tools/hygiene.rs) finds orphans and unresolved links and summarizes a note, and [attachments](vault_tools/attachments.rs) lists a note's local files and imports new ones.
- **Read-only catalog and note tools** — [index/read_only.rs](index/read_only.rs), [index/snapshot.rs](index/snapshot.rs), [ai_tools.rs](ai_tools.rs) (the panel's `ToolScope`, `ToolBudget` and its tool list, `panel_definitions`), [tool_set/](tool_set/mod.rs) (one definition and one implementation of every MCP tool: schemas in `definitions.rs`, read dispatch in `reads.rs` and `extra_reads.rs`, write dispatch in `writes.rs` (`call_write` over a `WriteHost`) with `edit.rs` and `daily.rs`; used by the CLI server, the desktop bridge and API providers), [ai_proposals/](ai_proposals/mod.rs) (AI proposals to notes: write scope, propose, apply, undo; move, rename, archive and delete with the affected-files list; [tool.rs](ai_proposals/tool.rs): every other write tool as a generic proposal, its approval kind and scope table), [mcp.rs](mcp.rs) (tools and optional note resources). See the [CLI map](../../amby-cli/MAP.md).
- **Shared IPC data types** — [model.rs](model.rs) and the owning modules

[Scoped updates](index/sync_paths.rs) validate events before dropping covered descendants.
Each SQLite statement checks up to 512 disjoint prefixes. More than 16,384 prefixes
or 2,000 matching notes request a full scan.
[Index sync](index/sync.rs) reserves the SQLite writer before assigning IDs. An empty index is built in identity order from files read on several
threads ([ordered_read.rs](index/ordered_read.rs)). A missing ID
defers the remaining notes until the scan finishes. A large suffix or a busy text lock
rolls back to normal preflight. A warm scan can skip writes only for a complete match
of unique paths and stable stamps without conflict copies. ID assignment batches history
versions and checks each source again before replacement.
[History](history.rs) uses the existing batch journal for automatic retention after publication.
Recovery keeps every journaled version that the manifest still names.
[Quarantine](recovery_quarantine.rs) moves stuck journals and orphan backups aside, never deleting.

Markdown, attachments and durable sidecars are authoritative; index computations
must not rewrite them, except `assign_missing_identities` in the scan (a note without
`amby-id` gets one after an `id-assignment` snapshot). Preserve unknown YAML and Markdown,
BOMs and line endings. Use the existing vault guards, snapshots, atomic writes
and journal recovery.

`.amby/properties*` and relation journals in `.amby/recovery/database_relations/`
and `.amby/recovery/database_relation_schemas/` are durable. Activation preflights both journal
families before conditional rollback and index loading, and propagates errors.
Keep excluded metadata directories out of indexing.

Service tests live beside the code. Run `cargo test --locked -p amby-core` to run
them independently or `npm run rust:test` to also run the desktop tests and export
IPC bindings. [LockExt](lock_util.rs) recovers poisoned locks only where partially
completed work is harmless.

[Icons and favorites](icons_favorites/mod.rs) own the synchronized JSONL sidecars, image files, and legacy session migration. Folder moves and renames carry their keys through the bundle and structural operations.
