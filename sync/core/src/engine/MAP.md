# Merging and conflicts map

The whole workspace, its commands and rules: [sync map](../../../MAP.md).

[Local classification](classify.rs) holds unpaired file deletions while the [scan](scan.rs)
contains a blocked file without a live local base. Its name and size can both have changed in
a rename. The next scan reevaluates the hold. A blocked file at its own base path does not hold
unrelated deletions.

Stage Э4б (conflicts v2: the merge of a note and the conflict store; strict order, tests first). The rules are appendix Г of the
plan (decisions Г1–Г36). The tests were written first (red run in the report), the code was written against them in another session.
Report with the red run, the implementation and the open questions: `sync-e4b-report.md` (local archive).

- **[core/src/engine/merge.rs](merge.rs)** — `merge_text`: the three-way merge of a note by lines and Markdown blocks (К1, Г5, Г11–Г15)
- **[core/src/engine/history.rs](history.rs)** — earlier versions and deleted files from the server: `server_history`, `open_version_body`, `deleted_files` (appendix И, Э5); the client call is `item_versions` in [client/src/spaces.rs](../../../client/src/spaces.rs)
- **[core/src/engine/conflict_set.rs](conflict_set.rs)** — the set of a conflict in `.amby/conflicts/<id>/`: paths, identifier v2, `meta.json` (К2, Г21–Г22)
- **`StateStore::base_put / base_get / base_prune` in [ports.rs](ports.rs)** — the base of the merge on the device, `.amby/sync/bases/` (Г6–Г9)
- **[sim/src/linemerge.rs](../../../sim/src/linemerge.rs)** — the reference merge of the simulation (independent of the core; the mini-engine and the checks use it)
- **[sim/src/conflicts.rs](../../../sim/src/conflicts.rs)** — an independent reader and writer of the layout of a set (Г21–Г23) for the mini-engine and the invariants
- **[sim/tests/merge_k1.rs](../../../sim/tests/merge_k1.rs), [conflicts_k2.rs](../../../sim/tests/conflicts_k2.rs)** — directed scenarios of К1 and К2 against the real engine and the correct mini-engine
- **[core/tests/engine_merge.rs](../../tests/engine_merge.rs) and `engine_merge_props.rs`** — the table of cases and the properties of the merge, bytes included
- **`sync/core/tests/engine_conflict_set.rs`, `engine_conflict_rules.rs`** — the layout of a set and the rule of Р4 for `.amby/conflicts/`

How the engine uses them: `decide.rs` makes the place of the second version (`copy_for`: a set with identifier v2, or the old
copy beside the file inside `.amby/conflicts/`, Г19), loads nothing itself; `sync.rs` reads the bases of the items that both sides may
have edited (`load_bases`) before deciding and prunes the bases at the end of every pass (`prune_bases`, Г9); `apply.rs` tries
`merge_text` when it applies Д29/Д31 (`apply_put`), writes the files of a set in the order of Г23 (`write_copy`, `finish_set`) and keeps a
base when a file is written from the server or becomes the common version (`keep_base_of_file`, Г8 а, в); `push.rs` keeps the sent bytes as
the base before the commit leaves (Г8 б). In the application: `state_db.rs` keeps the bases in `.amby/sync/bases/<item>/<hash>`,
`conflict_store.rs` is the store behind `session.rs` (the list, the two versions, the three resolutions; the comparison and the
buttons of К3/К4 use it), and `session.rs` tells `SessionHooks::merged_after_edits` once per pass.

Groups of note properties (appendix З of the sync plan): [core/src/engine/props_groups.rs](props_groups.rs) merges
`.amby/properties/prop_<x>.jsonl` and `legacy_<x>.jsonl` by the **lines** of the notes (`merge_group`, the admission check
`check_group`, the canonical form `canonicalize_group`, the resolution `resolve_group`, the protection of a whole pass from a mass loss
`vanishing_properties` / `pass_mass_loss`, З32). `rules.rs` lets the folder `.amby/properties/` travel and keeps `.amby/property-ops/` and
`.amby/migrations/` on the device. In the engine, `util.rs` (`is_merge_path`, `merge_limit`, `base_eligible`) decides which files keep a base
and of what size; `apply.rs` (`apply_put`) merges a group instead of a note, keeps the readable local group when the incoming one is
unreadable (`PutAct::guard`, З33) and counts the vanishing properties of the whole pass before anything is written
(`property_loss`, З32); `sync.rs` stops the pass with `StopReason::MassChange` when they reach the thresholds of Д54. Tests:
`sync/core/tests/engine_props_groups*.rs`, [sim/tests/props_groups.rs](../../../sim/tests/props_groups.rs).

[Icons and favorites](icons_favorites.rs) use a keyed merge and keep an engine base. Divergent icon edits use the whole-file conflict path.
