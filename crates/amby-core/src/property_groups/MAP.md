# Properties of notes (appendix З of the sync plan)

Read [vault format](../../../../docs/vault-format.md) (`.amby/properties/`, `.amby/property-ops/`) and
the appendix З of [the sync plan](../../../../docs/sync-plan.md), above all З.11 (З45–З56).

The **value** of a property lives only in the YAML header of the note. Type, icon and options
come from the template of basic properties ([property_template.rs](../property_template.rs));
a note's record keeps only the differences from it, by property name.

| Concern                                                                                                                        | Owner                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Types, the public surface                                                                                                      | [mod.rs](mod.rs)                                                                       |
| 16 files of lines, layout, marks; edit of one line byte for byte (З47–З51, З53)                                                | [files.rs](files.rs)                                                                   |
| Which key of the header is a property (З1, З24–З27); the look = template + differences (З46)                                   | [header.rs](header.rs)                                                                 |
| Panel, sleeping records, hint about a rename, SQLite mirror (З3, З3а, З23, З44)                                                | [panel.rs](panel.rs)                                                                   |
| Edits: value, look, order, rename, create, delete; journal `.amby/property-ops/` (З9, З28, З29; unreadable/newer quarantined)  | [edits.rs](edits.rs)                                                                   |
| Why a property was not read or changed; the codes of the interface and of the CLI come from it                                 | [error.rs](error.rs)                                                                   |
| Backups, rebinding on a new `amby-id`, inspection, orphans (З10, З11, З34, З35)                                                | [identity.rs](identity.rs)                                                             |
| Which store the vault is in, the list shown for a note, the mirror, the report of old-version edits at the opening             | [lifecycle.rs](lifecycle.rs)                                                           |
| Migration from `properties.json`: by itself at the first opening (`open_vault`), run, resume, rollback (З19–З21, З38–З42, З54) | [migration.rs](migration.rs)                                                           |
| Edits of an old version carried over by marks (З22, З36, З37, З53)                                                             | [legacy.rs](legacy.rs)                                                                 |
| Merge of the files between devices                                                                                             | [sync/core engine `props_groups.rs`](../../../../sync/core/src/engine/props_groups.rs) |
| IPC                                                                                                                            | [commands/properties.rs](../../../../src-tauri/src/commands/properties.rs)             |
| Tests (frozen: do not change them to make the code pass)                                                                       | `tests_*.rs`, `testkit.rs`; the measurement `tests_scale.rs` is `#[ignore]`            |

New group and legacy files use [exclusive publication](../atomic_fs.rs). If another
writer creates the file first, edits reread the group and preserve unrelated lines.
Migration and resume accept identical planned lines and refuse conflicting ones.

Rules that tests hold: a write replaces only its own line; a line that cannot be read blocks the
writes of its file and hides nothing; a header that cannot be trusted (З25) shows no sleeping
records and accepts no edits; every deletion first leaves a copy in `.amby/property-backups/`;
`properties.json` is never written; `layout.json` is written last by the migration.

App-owned `amby-*` header keys are never properties. The one exception to "edits go through the
panel" is `set_pages_flag` in [edits.rs](edits.rs): it writes or removes `amby-pages` (note pages
view) losslessly, with a history snapshot, and touches no group file.
