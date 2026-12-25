# Sync core map

The whole workspace, its commands and rules: [sync map](../MAP.md).

Names of a device and of a space (Ф34): [core/src/crypto/name.rs](src/crypto/name.rs); the vectors are the `names`
section of `sync/vectors/format-v1.json`, made by the Python reference like the rest.

Stage Э3 (engine, tests first): rules are appendix В of the plan (decisions Д1–Д72). The ports and
types are in [core/src/engine/](src/engine/mod.rs); the engine is written against the tests of
`sync/sim/` and `sync/core/tests/`, which were written and reviewed first. The simulation and the tests of the
engine are in `sync/sim/`; stage report with the red run, the implementation and the mutation run:
`sync-e3-report.md` (local archive).

Inside [core/src/engine/](src/engine/mod.rs) (public: ports, model, names, consistency, stream,
rules, sync; the rest is private to the engine):

- **[ports.rs](src/engine/ports.rs)** — `LocalFs`, `Remote`, `StateStore`, `Clock` and the types they speak in
- **[model.rs](src/engine/model.rs)** — the state of a device, the report of a pass, stops and approvals
- **[names.rs](src/engine/names.rs)** — names of the system, collision keys, conflict copy names (Р7, Р9)
- **[consistency.rs](src/engine/consistency.rs)** — meaning of the header fields (Д65)
- **[stream.rs](src/engine/stream.rs)** — opening a body as a stream (Ф24, Д68)
- **[rules.rs](src/engine/rules.rs)** — what is not synchronised (Р4), the mass-change threshold (Р8)
- **[sync.rs](src/engine/sync.rs)** — the `SyncEngine` trait, the real `Engine` and the steps of a pass (Д10): protections, cursor, report
- **[scan.rs](src/engine/scan.rs)** — the local overview: listing, fast check, hashes, links and odd names (Д12, Д61, Д64)
- **[classify.rs](src/engine/classify.rs)** — untouched, edited, moved, gone: renames by unique hash, by whole folder, by hint (Д13, Д70)
- **[folder_move_siblings.rs](../sim/tests/folder_move_siblings.rs)** — External folder moves, sibling ordering, identity and concurrent edits (Д13, Р7)
- **[scan_counts.rs](../sim/tests/scan_counts.rs)** — Pinned vault listings and content reads per cycle (idle, local edit, remote edit, folder move)
- **[idle_cycle_listing.rs](../sim/tests/idle_cycle_listing.rs)** — An idle cycle lists the vault once, applied changes list twice, late edits upload the sent bytes' hash
- **[late_write_after_apply.rs](../sim/tests/late_write_after_apply.rs)** — A file written while remote changes are applied is never lost and is uploaded once
- **[icons_favorites_sync.rs](../sim/tests/icons_favorites_sync.rs)** — Icons, favourites and icon images end to end: merge by key, conflicts, unknown fields, byte-exact images
- **[conflict_set_crash_g23.rs](../sim/tests/conflict_set_crash_g23.rs)** — A crash between the files of a conflict set, a set that arrives in pieces, a set of a newer format
- **[feed.rs](src/engine/feed.rs)** — reading the change feed, opening headers, forged, contradicting and newer-format records (Д14, Д65, Д66)
- **[decide.rs](src/engine/decide.rs)** — the table Р7 as one function of base, local and server (Д16, Д21–Д47); no I/O
- **[plan.rs](src/engine/plan.rs)** — the server version of an item and the actions the decisions produce
- **[apply.rs](src/engine/apply.rs)** — application of incoming changes: folders, renames, writes with snapshot, trash (Д17, Д49, Д53)
- **[push.rs](src/engine/push.rs)** — outgoing changes: resumable uploads, commits written to the state before they are sent (Д6, Д7, Д18)
- **[flow.rs](src/engine/flow.rs), [util.rs](src/engine/util.rs)** — early exits of a pass; small helpers

Stage Э4 (the engine in the application, light order: tests first, one session, one review). The real
ports and the session are in [src-tauri/src/sync/](../../src-tauri/src/sync/mod.rs) (`vault_fs.rs`,
`state_db.rs`, `remote.rs`, `session.rs`, `runtime.rs`); the carried-over fixes of Э3 are in the engine:
`FsError::AccessDenied` / `UnsyncedReason::NoAccess` (one refused file stops only itself), a file that stands
for a parked item with an invalid name is not uploaded again after a full reconcile (`push.rs`), the copy of the
second item on one path (Д71) is a listed conflict (`MoveAct::placed_as`). The test client of the server
(`sync/conformance/src/http.rs`) keeps and reuses its connections and repeats a failed transport. Report with the red
run, open questions and the native check: `sync-e4-engine-report.md` (local archive).

When sync removes or renames files inside `.amby/`, `VaultFs` includes the affected paths in `sync-amby-written` as well as published files; open property panels reread on changes to the properties directory or its children.

Watcher events and their database/project invalidations are emitted together after a sync batch; events retained from an older vault generation are not delivered to the new activation.
