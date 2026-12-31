# Database writes and recovery map

The `crates/amby-core/src/database/mutations/` folder and the journals beside it. Everything else about databases:
[database map](../MAP.md).

- [mod.rs](mod.rs), [types.rs](types.rs) — public surface; request and result types
- [create.rs](create.rs), [kinds.rs](kinds.rs) — creating and renaming a database; ready-made kinds
- [property_create.rs](property_create.rs), [property_type.rs](property_type.rs), [property_edit.rs](property_edit.rs) — a new property; its type; rename, delete, reorder
- [property_config.rs](property_config.rs), [property_options.rs](property_options.rs) — settings of a property; its options
- [relation_schema.rs](relation_schema.rs), [relation_value.rs](relation_value.rs), [relation_write.rs](relation_write.rs) — relation settings; relation values; writing and undoing them
- [value_batch.rs](value_batch.rs), [durable_values.rs](durable_values.rs) — value batches; the check that no values are stored
- [support.rs](support.rs) — JSON and path helpers
- [value_batch_recovery.rs](../value_batch_recovery.rs), [relation_recovery.rs](../relation_recovery.rs), [relation_schema_recovery.rs](../relation_schema_recovery.rs) — journals of batches, relation values and relation settings
- [relation_journal.rs](../relation_journal.rs), [recovery_scope.rs](../recovery_scope.rs) — shared parts of the relation journals; which databases a journal holds

## Details

This folder keeps a flat public surface (`database::mutations::*`, re-exported from `mod.rs`):
`types.rs` request/result types; `create.rs` create/rename database; `property_create.rs`,
`property_type.rs`, `property_edit.rs` (rename, delete, reorder), `property_config.rs`,
`property_options.rs` property schema edits; `relation_schema.rs` relation config helpers;
`relation_value.rs` + `relation_write.rs` relation value updates and their rollback;
`value_batch.rs` value batches; `durable_values.rs` the "no stored values" guard;
`support.rs` JSON/path helpers (index = hint). Tests under [tests](tests/) follow the same names;
`common.rs` holds fixtures shared by several of them.

`create_database` generates IDs. Repeatable callers pass `PlannedDatabaseIds` to
`create_database_with_ids` and recompute `new_database_manifest_bytes` to recognize
untouched manifests. `build_new_property` accepts `PlannedPropertyIds`.
`rows::create_database_row_with_values` seeds a new row.
[kinds.rs](kinds.rs) defines task boards. The [agent guide](../agent_guide.rs)
recognizes localized session names checked by [its parity test](../agent_guide_test.rs).

`update_database_property_config` in `property_config.rs` edits the settings of a Number, Date or
Formula property (display formats are free; a date's time and range wait for its values to be
clear). `update_database_property_options` in `property_options.rs` replaces a Select, Multi-select
or Status option list in the manifest only (IDs kept, snapshot first);
a renamed option keeps its old name as an alias (records store names). It never
rewrites records: a removed option stays in values as a diagnostic name.

Property rename in `property_edit.rs` changes only the manifest. YAML bindings
stay intact; a legacy property's previous name is pinned as its storage key first. Never
recursively rename YAML keys in notes or nested databases. Formula/rollup names stay computed metadata without bindings.
Before publishing, use discovery ownership and the shared YAML resolver to reject
value changes, ambiguous storage keys and formula references by name.
An attached database's main note belongs to its outer one.

`apply_value_batch` publishes recovery via `value_batch_recovery.rs` before the first note write.
Undo/redo steps (`history.rs`) use the same journal and remove it when finished.
Directory, backup or `inProgress` journal failure aborts with notes untouched. Finalization failure
warns and keeps backups/journal; an unfinished same-ID journal is never overwritten. Faults:
`frontmatter::inject_nth_atomic_write_failure`. Pending journals hold their DBs via `pending_summary`;
desktop/CLI heals other journals of the same DB (`recover_stale_batches`) after preflight; scoped never does.

Relation value mutations require the source raw-byte `expectedRevision`, recheck
planned note/manifest bytes before publication, and return post-write `revisions`
for the UI queue. Rollback keeps later external edits and reports incomplete restoration. `relation_recovery.rs` persists versioned journals, no-replace raw
backups and completed outcomes before history/watcher confirmation. Operation-ID
replay must compare the payload, ignoring only vault generation. Activation in
`vault_context.rs` validates all pending operations before any restore or index
load and never overwrites external edits or corrupt recovery data: such a journal
makes only its databases read-only (all if unreadable) via
[recovery_scope.rs](../recovery_scope.rs). No editor draft retention for this data.
Mutations also return `affectedNotes` (written files, removed inverse targets).
`src-tauri/src/commands/database.rs` refreshes them through
`projection::update_relation_values_incremental`, reports per-database failures
and publishes the last good projection. Never refresh only the new targets or
rely on watcher events to repair unlink.

Reciprocal property creation prepares source and target schemas before writing.
It requires an operation ID and both raw manifest revisions (one for a self-pair).
`relation_schema_recovery.rs` owns separate version-1 creation and version-2
configuration/type-change manifest journals, raw backups, conditional rollback
and replay of the original forward/inverse IDs.
Activation must preflight both Relation recovery namespaces before restoring
either. Existing Relation changes prepare up to three coalesced manifests and
require related raw revisions. Topology changes reject durable values on both
sides; disconnect preserves the inverse property as a one-way relation. Keep
owned-note discovery and fail-closed YAML/record/template checks in preflight.

`.ambd/records` shards are no longer moved into frontmatter (the transfer and migration were removed
after 0.1.9; shards are never deleted). Only layout v1 reads them for YAML sync; layout v2 reads Markdown
and rejects legacy YAML sync writes.

`assets.rs::resolve_database_asset_paths` turns stored `assets/<note-id>/<file>` paths
into absolute image paths for card covers. Layout v2: flat `assets/<type>_<ULID>.<ext>`; v1: `.ambd/assets/<note-id>/`. Links, non-images and oversized files are refused. If the
completed journal cannot be written, the journal and backups move to
`quarantine/` (runtime journal directory) so activation never rolls back a confirmed write.
