# Sync simulation map

The whole workspace, its commands and rules: [sync map](../MAP.md).

Inside [sim/](src/lib.rs): `vfs.rs` (files in memory with history and trash), `world.rs` (server,
account, devices), `fault.rs` (crashes, lost requests, lies of the server), `invariants.rs`
(раздел 7), `scenario.rs` (random scenarios; `AMBY_SIM_SCENARIOS`, `AMBY_SIM_SEED`), `mini.rs` (the
correct mini-engine and seven broken ones), `limits.rs` + `broken_limits.rs` (scenarios of the limits of appendix Е and the broken engines they must catch), `dsl.rs` (helpers for the directed tests in `sync/sim/tests/`).

The simulation has two new invariants (`Kind::MergeLoss`, `NotMerged`, `ConflictNotStored`, `Marks`; merge episodes in `scenario.rs`) and
five new broken mini-engines (`MergeDropsLine`, `NeverMerges`, `ConflictCopyInTree`, `MergeWritesMarks`, `MergeWithoutBase`). In the
application: [conflict_store.rs](../../src-tauri/src/sync/conflict_store.rs) is the port of the store of conflicts for the interface of К3 and К4
(contract: appendix Г, Г.3).
