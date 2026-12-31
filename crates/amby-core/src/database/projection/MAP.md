# Database projection and queries map

The `crates/amby-core/src/database/projection/` folder: the rows of databases in SQLite, always rebuildable, and what
reads them. Everything else about databases: [database map](../MAP.md).

- [mod.rs](mod.rs) — public surface
- [rebuild.rs](rebuild.rs), [incremental.rs](incremental.rs) — full and scoped rebuild; update of a few rows or views
- [inputs.rs](inputs.rs), [insert.rs](insert.rs), [publication.rs](publication.rs) — reading files before the transaction; writing rows; publishing them
- [keys.rs](keys.rs), [diagnostics.rs](diagnostics.rs) — sort keys; diagnostics, version and source stamp
- [query.rs](../query.rs), [filter_operators.rs](../filter_operators.rs) — queries and aggregation; filter operators
- [formula.rs](../formula.rs), [rollup.rs](../rollup.rs), [rollup_config.rs](../rollup_config.rs) — formulas; rollups; their settings
- [relation_lookup.rs](../relation_lookup.rs), [summary.rs](../summary.rs) — relation picker; lists the interface shows

## Details

Before a watcher-driven projection refresh or rebuild, pending note-index changes are
consumed first (`ActiveVault::refresh_pending_index`): projection membership depends on
the note index and can otherwise omit newly received notes.
Rebuilds freeze per database (`frozen_database_ids`); errors outside containers don't.
Row/property commands use `DatabaseScope::rebuild_databases_or_warn` (changed database + relation
closure; unprovable → full).

`propertyIds` selects returned values including inverse relations (omitted = all, [] = none).
Filters and sorts still see all fields. The cursor includes the selection and `manualOrder`.
Without sorts, `json_each` ranks manually placed IDs first, then the rest in ordinary order.
Use `rows.rs` → `duplicate_database_row` to copy a row beside its source with fresh `amby-id`/`amby-title`
and all other bytes intact. Plain copying repeats IDs.

`filter_operators.rs` is the only list of filter operators per field kind. Query
compilation and `validate_view` both use it (legacy spellings `is`, `gt`, ... map to
canonical names); the UI's `filter-operators.json` must equal it. "Does not
equal" includes rows without a value. A Status option needs a `group`; creation assigns
one by position, older manifests without it read as `notStarted`.

`rollup.rs` holds the only list of rollup aggregations per target kind and does the
arithmetic (exact decimals; earliest/latest by date key). Zero, no data and a failure differ: a sum over nothing is 0, average/min/max over nothing
store a null, a failure stores no value plus a diagnostic. `percentChecked` counts checked boxes or
done-group Status options over all related pages, in whole hundredths rounded down.
`rollup_config.rs` validates and creates/changes a rollup (this database's relation, a field of the
related database, compatible aggregation, not itself). Legacy `avg`/`countUnique` are
read as `average`/`unique`. `contextPageId` on a query or aggregate replaces `@currentPage`
filter operands and is part of the cursor identity.

`relation_lookup.rs` answers the picker from the SQLite projection only: keyset-paged title search
over one database's members, and batch ID → title/path resolution (`ok` or `missing`; a trashed note
looks deleted).
