# Note index map

The `crates/amby-core/src/index/` folder: the SQLite index, which can always be rebuilt from the notes. Everything else of the core: [core map](../MAP.md).

| File                                                                                   | What is there                                                                         |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| [mod.rs](mod.rs), [error.rs](error.rs)                                                 | Public surface; why the index did not answer, with its codes                          |
| [connection.rs](connection.rs), [schema.rs](schema.rs)                                 | Opening the database; tables and versions                                             |
| [sync.rs](sync.rs), [sync_paths.rs](sync_paths.rs), [ordered_read.rs](ordered_read.rs) | Full scan and first build; update of a few paths; reading on several threads in order |
| [note_index.rs](note_index.rs)                                                         | One note: reading, preparing a write, its rows                                        |
| [identity.rs](identity.rs)                                                             | Conflicts of identities, notes without a usable one                                   |
| [query.rs](query.rs), [filter.rs](filter.rs), [tags.rs](tags.rs)                       | Search; search narrowed by tags, properties and folder; tags                          |
| [links.rs](links.rs), [refactor.rs](refactor.rs)                                       | Links and the graph; rewriting links after a rename or move                           |
| [read_only.rs](read_only.rs), [snapshot.rs](snapshot.rs)                               | Read-only views for the CLI, MCP and AI                                               |

## Details

- **Rebuildable note index** — [index/mod.rs](mod.rs), [index/connection.rs](connection.rs), [index/schema.rs](schema.rs), [index/note_index.rs](note_index.rs), [index/sync.rs](sync.rs)
- **Identity, search, links/tags/refactors** — [index/identity.rs](identity.rs), [index/query.rs](query.rs), [index/filter.rs](filter.rs) (search narrowed by tags, header properties and a folder), [index/links.rs](links.rs), [index/tags.rs](tags.rs), [index/refactor.rs](refactor.rs)
- **Point updates (one file does not reread the vault)** — [index/sync_paths.rs](sync_paths.rs) (index for changed paths; `None` means run the full sync), [vault/tree_patch.rs](../vault/tree_patch.rs) (tree patch from the disk with `tree_item_for_entry` of [vault/tree.rs](../vault/tree.rs)), `ActiveVault::refresh_paths` in [vault_context.rs](../vault_context.rs), IPC `refresh_vault_paths` in [commands/vault.rs](../../../../src-tauri/src/commands/vault.rs); mutations put the patch in `FsMutationResult.tree_patch` ([commands/mutations.rs](../../../../src-tauri/src/commands/mutations.rs))
- **Shadow check of point updates (debug builds)** — [shadow_check.rs](../../../../src-tauri/src/shadow_check.rs): compares patches and index with a read-only full load; writes `shadow-mismatch.log`; `AMBY_SHADOW_CHECK=0` disables
- **Legacy index entry point** — [vault_index.rs](../vault_index.rs) is a facade to [index](./) and [vault](../vault/)

[Scoped updates](sync_paths.rs) validate events before dropping covered descendants.
Each SQLite statement checks up to 512 disjoint prefixes. More than 16,384 prefixes
or 2,000 matching notes request a full scan.
[Index sync](sync.rs) reserves the SQLite writer before assigning IDs. An empty index is built in identity order from files read on several
threads ([ordered_read.rs](ordered_read.rs)). A missing ID
defers the remaining notes until the scan finishes. A large suffix or a busy text lock
rolls back to normal preflight. A warm scan can skip writes only for a complete match
of unique paths and stable stamps without conflict copies. ID assignment batches history
versions and checks each source again before replacement.

Tests are the `*_tests.rs` files of the folder.
