# Interrupted work, locks and undo map

The `crates/amby-core/src/structural/` folder and the services that keep a change whole: the lock between the app
and the CLI, journals, recovery, archive, trash and versions. Everything else of the core: [core map](../MAP.md).

| File                                                                                                                                                                 | What is there                                                                       |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| [mod.rs](mod.rs), [plan.rs](plan.rs)                                                                                                                                 | Structural operations of the CLI: entry and lease; paths and link rewrites          |
| [rewrite_rule.rs](rewrite_rule.rs)                                                                                                                                   | The change of links, title or name a journal step repeats in a text saved meanwhile |
| [journal.rs](journal.rs), [journal_error.rs](journal_error.rs)                                                                                                       | Their journal and why it was not applied                                            |
| [mod.rs](../cli_ipc/mod.rs), [desktop_launch.rs](../desktop_launch.rs)                                                                                               | Messages between the CLI and the app; launch arguments                              |
| [durable.rs](../durable.rs), [atomic_fs.rs](../atomic_fs.rs), [self_write.rs](../self_write.rs)                                                                      | Parts of a journal; writing and renaming files; own writes told from foreign ones   |
| [staging_recovery.rs](../staging_recovery.rs), [recovery_issues.rs](../recovery_issues.rs), [recovery_quarantine.rs](../recovery_quarantine.rs)                      | Left staging files; unfinished journals; moving stuck ones aside                    |
| [history.rs](../history.rs), [recovery.rs](../recovery.rs), [undo.rs](../undo.rs)                                                                                    | Versions of notes; drafts after a crash; exact undo                                 |
| [archive.rs](../archive.rs), [archive_migration.rs](../archive_migration.rs), [recycle_bin.rs](../recycle_bin.rs), [system_recycle_bin.rs](../system_recycle_bin.rs) | Archive, move of the old trash into it, service trash, system trash                 |

## Details

- **Local CLI protocol** — [cli_ipc/mod.rs](../cli_ipc/mod.rs) defines the mutation and read-only status requests and bounded frames. The transports authenticate by [Unix user ID](../cli_ipc/unix.rs) or [Windows user SID](../cli_ipc/windows.rs).
- **Structural CLI operations** — [structural/mod.rs](mod.rs) owns the process lease and entry points, [structural/plan.rs](plan.rs) prepares paths and refactors, and [structural/journal.rs](journal.rs) publishes and resumes changes. [vault_context.rs](../vault_context.rs) shares activation recovery with the CLI.
- **Atomic / no-replace writes and renames** — [atomic_fs.rs](../atomic_fs.rs) includes bounded stream copies with a pre-publication hook for watcher fingerprints. [atomic_swap.rs](../atomic_swap.rs) verifies checked replacements on macOS (atomic exchange where supported, held-descriptor fallback on exFAT/FAT32) and preserves concurrent saves; sync publishes through `publish_prepared_over` ([tests](../atomic_swap_test.rs))
- **Durable-journal primitives (operation IDs, revisions, guarded paths, no-replace create); protocol in [docs](../../../../docs/mutation-protocol.md)** — [durable.rs](../durable.rs); used by [database/relation_recovery.rs](../database/relation_recovery.rs) and [database/relation_schema_recovery.rs](../database/relation_schema_recovery.rs)
- **Self-write fingerprints and reconciliation** — [self_write.rs](../self_write.rs)
- **Stale `.amby-tmp-*` staging files after a crash (moved to `.amby/recovery/staging/` on vault open; the archive panel lists, copies and deletes)** — [staging_recovery.rs](../staging_recovery.rs), called from [vault_context.rs](../vault_context.rs); unfinished journals: [recovery_issues.rs](../recovery_issues.rs)
- **Snapshots / crash recovery** — [history.rs](../history.rs), [recovery.rs](../recovery.rs)
- **Exact undo of a rename, a move that rewrote links, and a merge** — [undo.rs](../undo.rs) (digests, checks, writing back, moving back without touching links); records in `UndoRecord` of [model.rs](../model.rs); command and gate in [commands/undo.rs](../../../../src-tauri/src/commands/undo.rs), tests in [undo_tests.rs](../../../../src-tauri/src/undo_tests.rs)
- **Archive `.amby/archive/` (К), old trash, OS trash** — [archive.rs](../archive.rs), [archive_migration.rs](../archive_migration.rs) (trash → archive, journal), [recycle_bin.rs](../recycle_bin.rs) (service trash), [system_recycle_bin.rs](../system_recycle_bin.rs) (`SystemTrash`) and its [Windows Recycle Bin checks](../system_recycle_bin/windows.rs); routing in [commands/mutations/removal.rs](../../../../src-tauri/src/commands/mutations/removal.rs)

[History](../history.rs) uses the existing batch journal for automatic retention after publication.
Recovery keeps every journaled version that the manifest still names.
[Quarantine](../recovery_quarantine.rs) moves stuck journals and orphan backups aside, never deleting.
