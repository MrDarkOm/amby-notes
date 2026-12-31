# Database backend map

Owns database files, queries and projections. See [commands/database.rs](../../../../src-tauri/src/commands/database.rs); frontend contracts are in
[storage/database-port.ts](../../../../src/lib/storage/database-port.ts).

Details: [writes and recovery](mutations/MAP.md), [projection, queries, formulas and rollups](projection/MAP.md).

## Files

- **Domain/IPC types** — [model.rs](model.rs)
- **Failure reasons (stable codes for the UI)** — [failure.rs](failure.rs): `FailureReason`, `Refusal` (typed, preferred), `classify` (tests only); see docs/database-runtime.md §12
- **Parse/validation/discovery** — [format.rs](format.rs) ([YAML values](format/frontmatter_values.rs)), [validation.rs](validation.rs), [discovery.rs](discovery.rs)
- **Agent guide** — [agent_guide.rs](agent_guide.rs)
- **Watcher events of databases** — [events.rs](events.rs)
- **Schema/value mutations and write coordination** — [mutations/](mutations/) (one module per kind), [mutation_state.rs](mutation_state.rs)
- **Rows (create, duplicate → `Refusal`) and attachments** — [rows.rs](rows.rs), [assets.rs](assets.rs)
- **Saved view operations** — [views.rs](views.rs)
- **SQLite projection / incremental publication** — [projection/](projection/mod.rs)
- **Queries, reciprocal reads and aggregation** — [query.rs](query.rs)
- **Filter operator registry** — [filter_operators.rs](filter_operators.rs)
- **Formulas** — [formula.rs](formula.rs)
- **Rollup aggregation registry / config** — [rollup.rs](rollup.rs), [rollup_config.rs](rollup_config.rs)
- **YAML synchronization** — [yaml_sync.rs](yaml_sync.rs)
- **Layout v2 / backed-up upgrade** — [layout.rs](layout.rs), [layout/tests.rs](layout/tests.rs)
- **Mutation history** (in memory; row creations too) — [history.rs](history.rs), [row_history.rs](row_history.rs); Status default in `format.rs`
- **Value-batch journal / startup rollback** — [value_batch_recovery.rs](value_batch_recovery.rs)
- **Relation journals / activation recovery** — [values](relation_recovery.rs), [schemas](relation_schema_recovery.rs); [shared parts](relation_journal.rs)
- **Relation picker search / reference lookup** — [relation_lookup.rs](relation_lookup.rs)
- **Runtime/module state and events** — [runtime_state.rs](runtime_state.rs), [events.rs](events.rs)
- **Command sequence (gate, generation, lock, projection refresh, notification)** — [mutation_run.rs](mutation_run.rs): `run_database_mutation` / `_exclusive` / `_read`, `DatabaseScope`, `ProjectionOutcome`, `ProjectionWarning`
- **Lists the UI reads from the projection (database list, note context, properties, options)** — [summary.rs](summary.rs)
- **Database list** — `discover_database_listing` (database folders only) in [discovery.rs](discovery.rs)

## Rules

Read the [database format](../../../../docs/database-format.md), [vault format](../../../../docs/vault-format.md) and
[database runtime](../../../../docs/database-runtime.md); confirm in `format.rs`.

`src-tauri/src/commands/database.rs` is a thin boundary: a writing command is one `run_database_mutation` call whose body
does the durable write and then refreshes through the `DatabaseScope` (`rebuild_or_warn`, `refresh_views`,
`refresh_values`, `refresh_after_history`, `index_created_row`). Never copy the lock/generation/notify
sequence into a command, never put SQL in it (add it to `summary.rs`) and never compare warnings by text:
a new refresh warning is a `ProjectionWarning` variant, its sentence written only in `mutation_run.rs`.
A failed refresh never undoes the durable write; it is a `ProjectionOutcome::Failed` and, where the result
carries `warnings`, a warning. The windows are notified only after the locks are released and only on success.

Keep durable writes separate from cache health; disabling a module or rebuilding
SQLite must not discard source data. Preserve unknown fields. Failed formula or
rollup evaluation must produce diagnostics, not partial numeric results or source
mutations; see the formula failure contract in
[engineering.md](../../../../docs/engineering.md). Keep vault generation, operation
IDs, mutation locking and transaction boundaries coordinated across the command.

## Tests

Tests: `format_test.rs`, `discovery_test.rs`, `mutations/tests/`,
`projection/tests.rs`, `query_test.rs`, `formula_test.rs`,
`relation_recovery_test.rs`, `relation_schema_recovery_test.rs`,
`value_batch_recovery_test.rs`, `relation_lookup_test.rs`, `filter_operators_test.rs`, `rollup_test.rs`, `rollup_config_test.rs`.
Tests: `npm run rust:test -- database::`. Regenerate IPC bindings with `npm run rust:test`.
