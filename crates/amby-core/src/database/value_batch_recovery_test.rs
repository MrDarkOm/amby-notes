use super::*;
use crate::database::failure::FailureReason;
use crate::database::mutations::{
    apply_scoped_value_batch, apply_value_batch, apply_value_batch_typed, create_database,
    create_database_property, CreateDatabasePropertyRequest, CreateDatabaseRequest,
    DatabaseCreateMode, DatabaseValueBatchRequest, DatabaseValueMutation, ValueBatchError,
};
use crate::database::rows::{create_database_row, CreateDatabaseRowRequest, DatabaseRowTemplate};
use crate::frontmatter::{clear_atomic_write_failure, inject_nth_atomic_write_failure};
use crate::self_write::SelfWriteTracker;

struct Fixture {
    vault: PathBuf,
    watcher: SelfWriteTracker,
    database_id: String,
    property_id: String,
    note_id: String,
    note_path: PathBuf,
    original: Vec<u8>,
    revision: String,
}

impl Fixture {
    fn new() -> Self {
        let vault =
            std::env::temp_dir().join(format!("amby-batch-recovery-{}", ulid::Ulid::generate()));
        fs::create_dir_all(&vault).unwrap();
        let watcher = SelfWriteTracker::new();
        let created = create_database(
            &vault,
            &watcher,
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Standalone,
                parent_path: Some(vault.to_string_lossy().to_string()),
                note_path: None,
                name: "Projects".to_owned(),
            },
        )
        .unwrap();
        let property = create_database_property(
            &vault,
            &watcher,
            &CreateDatabasePropertyRequest {
                expected_generation: 1,
                database_id: created.database_id.clone(),
                expected_manifest_revision: created.manifest_revision,
                name: "Summary".to_owned(),
                property_type: "text".to_owned(),
                before_property_id: None,
                options: Vec::new(),
                formula_expression: None,
                ..Default::default()
            },
        )
        .unwrap();
        let row = create_database_row(
            &vault,
            &watcher,
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: created.database_id.clone(),
                title: "First".to_owned(),
                template: DatabaseRowTemplate::Default,

                lane: None,
            },
        )
        .unwrap();
        let original = fs::read(&row.note_path).unwrap();
        let revision = raw_revision(&original);
        Self {
            vault,
            watcher,
            database_id: created.database_id,
            property_id: property.property_id,
            note_id: row.note_id,
            note_path: PathBuf::from(&row.note_path),
            original,
            revision,
        }
    }

    fn request(&self, operation_id: &str, value: &str) -> DatabaseValueBatchRequest {
        DatabaseValueBatchRequest {
            expected_generation: 1,
            database_id: self.database_id.clone(),
            operation_id: operation_id.to_owned(),
            cells: vec![DatabaseValueMutation {
                note_id: self.note_id.clone(),
                property_id: self.property_id.clone(),
                value_json: Some(format!(r#"{{"type":"text","value":"{value}"}}"#)),
                expected_revision: self.revision.clone(),
            }],
        }
    }

    fn apply(
        &self,
        request: &DatabaseValueBatchRequest,
    ) -> Result<super::DatabaseValueBatchResult, String> {
        apply_value_batch(&self.vault, &self.watcher, request, None)
    }

    fn journal_path(&self, operation_id: &str) -> PathBuf {
        recovery_root(&self.vault).join(format!("{operation_id}.json"))
    }

    fn backup_dir(&self, operation_id: &str) -> PathBuf {
        recovery_root(&self.vault).join(operation_id)
    }

    fn assert_no_recovery_state(&self, operation_id: &str) {
        assert!(!self.journal_path(operation_id).exists());
        assert!(!self.backup_dir(operation_id).exists());
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        clear_atomic_write_failure();
        let _ = fs::remove_dir_all(&self.vault);
    }
}

/// Number of atomic writes one successful single-note batch performs. The
/// completed-journal publication is the last of them and the note write is the
/// one before it.
fn atomic_writes_of_a_batch() -> u64 {
    let fixture = Fixture::new();
    inject_nth_atomic_write_failure(u64::MAX, false);
    fixture.apply(&fixture.request("count-op", "x")).unwrap();
    let calls = clear_atomic_write_failure();
    assert!(calls >= 4, "backup, journal, note and completed journal");
    calls
}

#[test]
fn backup_failure_stops_the_batch_before_any_note_changes() {
    let fixture = Fixture::new();
    inject_nth_atomic_write_failure(1, false);
    let error = fixture
        .apply(&fixture.request("op-backup", "done"))
        .unwrap_err();
    clear_atomic_write_failure();
    assert!(error.contains("back up"), "{error}");
    assert_eq!(fs::read(&fixture.note_path).unwrap(), fixture.original);
    fixture.assert_no_recovery_state("op-backup");
}

#[test]
fn journal_publication_failure_stops_the_batch_before_any_note_changes() {
    let fixture = Fixture::new();
    inject_nth_atomic_write_failure(atomic_writes_of_a_batch() - 2, false);
    let error = fixture
        .apply(&fixture.request("op-journal", "done"))
        .unwrap_err();
    clear_atomic_write_failure();
    assert!(error.contains("recovery journal"), "{error}");
    assert_eq!(fs::read(&fixture.note_path).unwrap(), fixture.original);
    fixture.assert_no_recovery_state("op-journal");
}

#[test]
fn recovery_directory_failure_stops_the_batch_before_any_note_changes() {
    let fixture = Fixture::new();
    // A file where the recovery directory must be makes create_dir_all fail.
    let blocker = fixture.vault.join(".amby").join("recovery");
    fs::create_dir_all(blocker.parent().unwrap()).unwrap();
    fs::write(&blocker, b"not a directory").unwrap();
    let error = fixture
        .apply(&fixture.request("op-dir", "done"))
        .unwrap_err();
    assert!(error.contains("recovery directory"), "{error}");
    assert_eq!(fs::read(&fixture.note_path).unwrap(), fixture.original);
}

#[test]
fn finalization_failure_quarantines_the_recovery_state_instead_of_dropping_it() {
    let last = atomic_writes_of_a_batch();
    let fixture = Fixture::new();
    inject_nth_atomic_write_failure(last, false);
    let result = fixture.apply(&fixture.request("op-final", "done")).unwrap();
    clear_atomic_write_failure();

    // The note is written and confirmed, so the batch is not reported as failed.
    assert!(fs::read_to_string(&fixture.note_path)
        .unwrap()
        .contains("done"));
    assert_eq!(result.revisions.len(), 1);
    assert_eq!(result.warnings.len(), 1, "{:?}", result.warnings);
    assert!(result.warnings[0].contains("quarantine"));

    // Nothing is deleted, but nothing is left that vault activation would roll back.
    assert!(!fixture.journal_path("op-final").exists());
    assert_eq!(
        recover_pending_batches(&fixture.vault).unwrap().recovered,
        0
    );
    assert!(fs::read_to_string(&fixture.note_path)
        .unwrap()
        .contains("done"));
    let quarantine = recovery_root(&fixture.vault).join("quarantine");
    let journal = read_batch_journal(&quarantine.join("op-final.json")).unwrap();
    // The unfinished journal is kept as evidence; quarantine is never auto-applied.
    assert_eq!(journal.status, "inProgress");
    let backup = quarantine
        .join("op-final")
        .join(format!("{}.md", fixture.note_id));
    assert_eq!(fs::read(backup).unwrap(), fixture.original);

    // Replaying the same payload is a clean no-op.
    let replay = fixture.apply(&fixture.request("op-final", "done")).unwrap();
    assert!(replay.warnings.is_empty());
    assert_eq!(replay.revisions, result.revisions);
}

#[test]
fn finalization_failure_with_blocked_quarantine_warns_that_a_rollback_may_follow() {
    let last = atomic_writes_of_a_batch();
    let fixture = Fixture::new();
    // A file where `quarantine/` must be makes the move impossible.
    fs::create_dir_all(recovery_root(&fixture.vault)).unwrap();
    fs::write(recovery_root(&fixture.vault).join("quarantine"), b"blocker").unwrap();
    inject_nth_atomic_write_failure(last, false);
    let result = fixture
        .apply(&fixture.request("op-blocked", "done"))
        .unwrap();
    clear_atomic_write_failure();

    assert!(
        result.warnings[0].contains("may roll"),
        "{:?}",
        result.warnings
    );
    // Evidence is untouched: journal and exact backup are still on disk.
    assert_eq!(
        read_batch_journal(&fixture.journal_path("op-blocked"))
            .unwrap()
            .status,
        "inProgress"
    );
    let backup = fixture
        .backup_dir("op-blocked")
        .join(format!("{}.md", fixture.note_id));
    assert_eq!(fs::read(backup).unwrap(), fixture.original);
}

#[test]
fn an_unfinished_journal_for_the_same_operation_is_never_overwritten() {
    let fixture = Fixture::new();
    // Simulate an interrupted run: the journal is published, the note untouched.
    let planned = vec![(
        fixture.note_path.clone(),
        b"new".to_vec(),
        fixture.original.clone(),
        fixture.note_id.clone(),
    )];
    let recovery = BatchRecovery::publish(
        &fixture.vault,
        "op-pending",
        &fixture.database_id,
        "rev".to_owned(),
        &planned,
    )
    .unwrap();
    drop(recovery);

    let error = fixture
        .apply(&fixture.request("op-pending", "other"))
        .unwrap_err();
    assert!(error.contains("unfinished recovery journal"), "{error}");
    let backup = fixture
        .backup_dir("op-pending")
        .join(format!("{}.md", fixture.note_id));
    assert_eq!(fs::read(backup).unwrap(), fixture.original);
    assert_eq!(
        read_batch_journal(&fixture.journal_path("op-pending"))
            .unwrap()
            .status,
        "inProgress"
    );
}

#[test]
fn failed_note_write_rolls_back_and_completed_batches_clean_up() {
    let last = atomic_writes_of_a_batch();
    let fixture = Fixture::new();
    // The note write is the atomic write just before the completed journal.
    inject_nth_atomic_write_failure(last - 1, true);
    let error = fixture
        .apply(&fixture.request("op-write", "done"))
        .unwrap_err();
    clear_atomic_write_failure();
    assert!(error.contains("rolled back"), "{error}");
    assert_eq!(fs::read(&fixture.note_path).unwrap(), fixture.original);
    assert_eq!(
        read_batch_journal(&fixture.journal_path("op-write"))
            .unwrap()
            .status,
        "rolledBack"
    );

    let ok = Fixture::new();
    let result = ok.apply(&ok.request("op-ok", "done")).unwrap();
    assert!(result.warnings.is_empty());
    assert_eq!(
        read_batch_journal(&ok.journal_path("op-ok"))
            .unwrap()
            .status,
        "completed"
    );
    assert!(!ok.backup_dir("op-ok").exists());
}

#[test]
fn failed_history_snapshot_leaves_no_pending_batch_and_retry_works() {
    let fixture = Fixture::new();
    let request = fixture.request("op-history", "done");
    // Prevent history publication without obstructing recovery or note writes.
    let root = fixture.vault.join(".amby/history");
    fs::create_dir_all(&root).unwrap();
    let manifest = root.join("manifest.json");
    let previous = fs::read(&manifest).ok();
    fs::write(&manifest, b"broken").unwrap();
    assert!(fixture.apply(&request).is_err());
    assert_eq!(fs::read(&fixture.note_path).unwrap(), fixture.original);
    fixture.assert_no_recovery_state("op-history");
    match previous {
        Some(bytes) => fs::write(&manifest, bytes).unwrap(),
        None => fs::remove_file(&manifest).unwrap(),
    }
    fixture.apply(&request).unwrap();
    assert_eq!(
        read_batch_journal(&fixture.journal_path("op-history"))
            .unwrap()
            .status,
        "completed"
    );
}

#[test]
fn failure_after_journal_publication_retains_recoverable_backups() {
    let fixture = Fixture::new();
    let op = "op-published";
    inject_nth_atomic_write_failure(atomic_writes_of_a_batch() - 2, true);
    let result = fixture.apply(&fixture.request(op, "done"));
    clear_atomic_write_failure();
    assert!(result.is_err());
    let path = fixture.journal_path(op);
    let journal = read_batch_journal(&path).unwrap();
    assert_eq!(journal.status, "inProgress");
    assert_eq!(
        fs::read(fixture.vault.join(&journal.steps[0].backup_path)).unwrap(),
        fixture.original
    );
    rollback_batch_journal(&fixture.vault, &path, journal).unwrap();
    assert_eq!(fs::read(&fixture.note_path).unwrap(), fixture.original);
    assert_eq!(read_batch_journal(&path).unwrap().status, "rolledBack");
}

#[test]
fn quarantine_batch_journal_uses_shared_dot_suffixes_for_collisions() {
    let fixture = Fixture::new();
    let root = recovery_root(&fixture.vault);
    let quarantine = root.join("quarantine");
    let stem = "same-batch";

    for (index, label) in ["first", "second", "third"].iter().enumerate() {
        let journal = root.join(format!("{stem}.json"));
        let backup_dir = root.join(stem);
        fs::create_dir_all(&backup_dir).unwrap();
        fs::write(&journal, format!("journal-{index}-{label}")).unwrap();
        fs::write(backup_dir.join("0.bin"), format!("backup-{index}-{label}")).unwrap();
        quarantine_batch_journal(&root, &journal).unwrap();
        assert!(!journal.exists());
        assert!(!backup_dir.exists());
    }

    assert_eq!(
        fs::read_to_string(quarantine.join("same-batch.json")).unwrap(),
        "journal-0-first"
    );
    assert_eq!(
        fs::read_to_string(quarantine.join("same-batch").join("0.bin")).unwrap(),
        "backup-0-first"
    );
    assert_eq!(
        fs::read_to_string(quarantine.join("same-batch.1.json")).unwrap(),
        "journal-1-second"
    );
    assert_eq!(
        fs::read_to_string(quarantine.join("same-batch.1").join("0.bin")).unwrap(),
        "backup-1-second"
    );
    assert_eq!(
        fs::read_to_string(quarantine.join("same-batch.2.json")).unwrap(),
        "journal-2-third"
    );
    assert_eq!(
        fs::read_to_string(quarantine.join("same-batch.2").join("0.bin")).unwrap(),
        "backup-2-third"
    );
}

fn refusal_of(error: ValueBatchError) -> crate::database::failure::Refusal {
    crate::database::failure::Refusal::from(error)
}

#[test]
fn an_unreadable_journal_for_the_same_operation_is_never_overwritten() {
    let fixture = Fixture::new();
    // A journal of a newer format, or a damaged one, sits where this operation's journal goes.
    fs::create_dir_all(recovery_root(&fixture.vault)).unwrap();
    for (op, bytes) in [
        (
            "op-newer",
            br#"{"format":"amby-database-recovery","formatVersion":9}"#.as_slice(),
        ),
        ("op-damaged", b"{ not json".as_slice()),
    ] {
        fs::write(fixture.journal_path(op), bytes).unwrap();
        let error = apply_value_batch_typed(
            &fixture.vault,
            &fixture.watcher,
            &fixture.request(op, "other"),
            None,
        )
        .unwrap_err();
        let refusal = refusal_of(error);
        assert_eq!(refusal.reason, FailureReason::RecoveryRequired);
        assert!(
            refusal.message.contains("unreadable recovery journal"),
            "{refusal}"
        );
        // Evidence intact, note untouched, nothing new published beside it.
        assert_eq!(fs::read(fixture.journal_path(op)).unwrap(), bytes);
        assert_eq!(fs::read(&fixture.note_path).unwrap(), fixture.original);
        assert!(!fixture.backup_dir(op).exists());
    }
}

#[test]
fn a_rolled_back_journal_of_the_same_operation_is_replaced_by_the_retry() {
    let last = atomic_writes_of_a_batch();
    let fixture = Fixture::new();
    inject_nth_atomic_write_failure(last - 1, true);
    assert!(fixture.apply(&fixture.request("op-retry", "done")).is_err());
    clear_atomic_write_failure();
    assert_eq!(
        read_batch_journal(&fixture.journal_path("op-retry"))
            .unwrap()
            .status,
        "rolledBack"
    );
    fixture.apply(&fixture.request("op-retry", "done")).unwrap();
    assert_eq!(
        read_batch_journal(&fixture.journal_path("op-retry"))
            .unwrap()
            .status,
        "completed"
    );
}

#[test]
fn a_failure_before_the_journal_exists_is_io_and_one_after_it_is_recovery_required() {
    let fixture = Fixture::new();
    let publish = atomic_writes_of_a_batch() - 2;

    inject_nth_atomic_write_failure(publish, false);
    let before = refusal_of(
        apply_value_batch_typed(
            &fixture.vault,
            &fixture.watcher,
            &fixture.request("op-before", "x"),
            None,
        )
        .unwrap_err(),
    );
    clear_atomic_write_failure();
    // Nothing was published and nothing changed: a plain retry is safe.
    assert_eq!(before.reason, FailureReason::Io, "{before}");
    fixture.assert_no_recovery_state("op-before");

    inject_nth_atomic_write_failure(publish, true);
    let after = refusal_of(
        apply_value_batch_typed(
            &fixture.vault,
            &fixture.watcher,
            &fixture.request("op-after", "x"),
            None,
        )
        .unwrap_err(),
    );
    clear_atomic_write_failure();
    // The journal reached disk although the call failed: it must be recovered first.
    assert_eq!(after.reason, FailureReason::RecoveryRequired, "{after}");
    assert!(fixture.journal_path("op-after").is_file());
    assert_eq!(fs::read(&fixture.note_path).unwrap(), fixture.original);
}

#[test]
fn a_scoped_replay_of_an_unfinished_or_unreadable_operation_is_recovery_required() {
    let fixture = Fixture::new();
    // The scoped paths insist on a canonical vault path.
    let vault = fixture.vault.canonicalize().unwrap();
    let request = fixture.request("op-tool", "x");
    // Unfinished: published, never completed.
    let planned = vec![(
        fixture.note_path.clone(),
        b"new".to_vec(),
        fixture.original.clone(),
        fixture.note_id.clone(),
    )];
    drop(
        BatchRecovery::publish(
            &vault,
            "op-tool",
            &fixture.database_id,
            // The identity a scoped call derives from its own request.
            raw_revision(&serde_json::to_vec(&request).unwrap()),
            &planned,
        )
        .unwrap(),
    );
    let unfinished =
        refusal_of(apply_scoped_value_batch(&vault, &fixture.watcher, &request).unwrap_err());
    // The answer is the code of an unfinished operation, not a general failure.
    assert_eq!(
        unfinished.reason,
        FailureReason::RecoveryRequired,
        "{unfinished}"
    );
    assert_eq!(
        crate::vault_tools::database::refusal_error(unfinished),
        "recoveryRequired"
    );

    // Unreadable journal of that operation.
    fs::write(fixture.journal_path("op-tool-2"), b"{ not json").unwrap();
    let revision = raw_revision(b"anything");
    let unreadable = scoped_completed_result(&vault, "op-tool-2", &revision).unwrap_err();
    assert_eq!(unreadable.reason, FailureReason::RecoveryRequired);

    // A backup directory without a journal is also an operation that needs recovery.
    fs::create_dir_all(fixture.backup_dir("op-tool-3")).unwrap();
    let orphan = scoped_completed_result(&vault, "op-tool-3", &revision).unwrap_err();
    assert_eq!(orphan.reason, FailureReason::RecoveryRequired);
}

#[test]
fn failing_any_atomic_write_of_a_batch_keeps_the_backups_and_a_restart_plus_retry_lands_once() {
    let writes = atomic_writes_of_a_batch();
    for nth in 1..=writes {
        for after_publish in [false, true] {
            let label = format!("nth={nth} after_publish={after_publish}");
            let fixture = Fixture::new();
            let op = "op-sweep";
            let request = fixture.request(op, "done");

            inject_nth_atomic_write_failure(nth, after_publish);
            let outcome = apply_value_batch_typed(&fixture.vault, &fixture.watcher, &request, None);
            clear_atomic_write_failure();

            // Whatever failed, the note is either untouched or fully written, and a journal that
            // is still unfinished has its backup: the way back is never lost.
            let note = fs::read(&fixture.note_path).unwrap();
            let written = note != fixture.original;
            if written {
                assert!(
                    String::from_utf8_lossy(&note).contains("done"),
                    "{label}: a half-written note"
                );
            }
            if let Ok(journal) = read_batch_journal(&fixture.journal_path(op)) {
                if journal.status == "inProgress" || journal.status == "planned" {
                    for step in &journal.steps {
                        assert_eq!(
                            fs::read(fixture.vault.join(&step.backup_path)).unwrap(),
                            fixture.original,
                            "{label}: backup lost"
                        );
                    }
                    // While it is unfinished, its database is held read-only.
                    let held = crate::database::recovery_scope::ensure_databases_writable(
                        &fixture.vault,
                        &[fixture.database_id.as_str()],
                    );
                    assert_eq!(
                        held.unwrap_err().reason,
                        FailureReason::RecoveryRequired,
                        "{label}"
                    );
                }
            }
            if outcome.is_ok() {
                assert!(written, "{label}: success without a write");
            }

            // Restart: activation rolls back or settles every journal; nothing is quarantined
            // unless the batch had really been written and could not be finalised.
            let report = recover_pending_batches(&fixture.vault).unwrap();
            assert!(
                report.quarantined.is_empty() || written,
                "{label}: {report:?}"
            );
            assert!(
                crate::database::recovery_scope::blocked_scope(&fixture.vault).is_empty(),
                "{label}: still held after recovery"
            );

            // Retrying the same request lands the value exactly once and completes the journal,
            // or finds it already applied. A journal that survived is never replaced unread.
            let revision_now = raw_revision(&fs::read(&fixture.note_path).unwrap());
            let mut retry = request.clone();
            retry.cells[0].expected_revision = revision_now;
            apply_value_batch_typed(&fixture.vault, &fixture.watcher, &retry, None)
                .unwrap_or_else(|error| panic!("{label}: retry failed: {error}"));
            let final_text = fs::read_to_string(&fixture.note_path).unwrap();
            assert_eq!(
                final_text.matches("done").count(),
                1,
                "{label}: {final_text}"
            );
        }
    }
}

#[test]
fn step_path_validation_supports_legacy_windows_paths_without_weakening_guards() {
    // Windows native relative paths normalize to forward slashes only when `windows_separators` is true.
    assert_eq!(
        validate_step_relative_path(r"Alpha\row.md", true).unwrap(),
        "Alpha/row.md"
    );
    assert_eq!(
        validate_step_relative_path(r".amby\recovery\database_batches\op-1\01ID.md", true).unwrap(),
        ".amby/recovery/database_batches/op-1/01ID.md"
    );
    assert_eq!(
        validate_step_relative_path("Alpha/row.md", false).unwrap(),
        "Alpha/row.md"
    );

    // On Unix, backslashes are valid filename characters and must never be rewritten into `/`.
    assert!(validate_step_relative_path(r"Alpha\row.md", false).is_err());
    assert!(validate_step_relative_path(r"Alpha/a\b.md", false).is_err());

    // Traversal, absolute, UNC, drive prefix, empty, dot and double-separator forms are always refused.
    for bad in [
        "",
        r"..\outside.md",
        r"Alpha\..\Beta\row.md",
        r"\Windows\System32\a.md",
        r"\\server\share\a.md",
        r"C:\vault\a.md",
        "C:a.md",
        r"Alpha\\row.md",
        r".\row.md",
        r"Alpha\",
    ] {
        assert!(
            validate_step_relative_path(bad, true).is_err(),
            "windows accepted unsafe path: {bad}"
        );
    }
    for bad in [
        "",
        "../outside.md",
        "Alpha/../Beta/row.md",
        "/abs/a.md",
        "./a.md",
        "Alpha//a.md",
        "Alpha/",
    ] {
        assert!(
            validate_step_relative_path(bad, false).is_err(),
            "unix accepted unsafe path: {bad}"
        );
    }
}

#[test]
fn new_batch_journal_writes_forward_slash_paths_and_rejects_outside_vault() {
    let fixture = Fixture::new();
    let other_dir =
        std::env::temp_dir().join(format!("amby-outside-batch-{}", ulid::Ulid::generate()));
    fs::create_dir_all(&other_dir).unwrap();
    let outside = other_dir.join("outside.md");
    fs::write(&outside, b"outside").unwrap();

    // Outside-vault path is rejected instead of embedded as an absolute path.
    let canonical_vault = fixture.vault.canonicalize().unwrap();
    assert!(confined_relative(&canonical_vault, &outside).is_err());
    let _ = fs::remove_dir_all(&other_dir);

    // A normal batch writes forward-slash relative paths in every step.
    let planned = vec![(
        fixture.note_path.clone(),
        b"after".to_vec(),
        fixture.original.clone(),
        fixture.note_id.clone(),
    )];
    let recovery = BatchRecovery::publish(
        &fixture.vault,
        "op-slashes",
        &fixture.database_id,
        "rev".to_owned(),
        &planned,
    )
    .unwrap();
    let journal = read_batch_journal(&recovery.journal_path).unwrap();
    for step in &journal.steps {
        assert!(!step.record_path.contains('\\'), "{}", step.record_path);
        assert!(!step.backup_path.contains('\\'), "{}", step.backup_path);
        assert!(
            crate::durable::relative_components(&step.record_path, "test").is_ok(),
            "{}",
            step.record_path
        );
        assert!(
            crate::durable::relative_components(&step.backup_path, "test").is_ok(),
            "{}",
            step.backup_path
        );
    }
    drop(recovery);
}

#[cfg(unix)]
#[test]
fn non_regular_json_entries_in_database_batches_are_quarantined_without_lockout() {
    use std::os::unix::fs::symlink;

    let fixture = Fixture::new();
    let root = recovery_root(&fixture.vault);
    fs::create_dir_all(&root).unwrap();

    let outside_dir = std::env::temp_dir().join(format!(
        "amby-batch-symlink-target-{}",
        ulid::Ulid::generate()
    ));
    fs::create_dir_all(&outside_dir).unwrap();
    let completed_target = outside_dir.join("completed.json");
    let completed_json = json_bytes(&serde_json::json!({
        "format": "amby-database-recovery",
        "formatVersion": 1,
        "operationId": "target-done",
        "databaseId": fixture.database_id,
        "requestRevision": "rev",
        "status": "completed",
        "steps": [],
        "result": null,
    }))
    .unwrap();
    fs::write(&completed_target, &completed_json).unwrap();

    // 1. Broken symlink `broken.json`.
    symlink(outside_dir.join("missing.json"), root.join("broken.json")).unwrap();
    // 2. Valid symlink `linked-done.json` pointing to a completed journal.
    symlink(&completed_target, root.join("linked-done.json")).unwrap();
    // 3. Directory named `folder.json/`.
    fs::create_dir_all(root.join("folder.json")).unwrap();
    fs::write(root.join("folder.json/inside.txt"), b"keep").unwrap();
    // 4. Symlink `linked-dir.json` pointing to a directory.
    let target_dir = outside_dir.join("dir");
    fs::create_dir_all(&target_dir).unwrap();
    symlink(&target_dir, root.join("linked-dir.json")).unwrap();

    // Before activation: fail closed for every database.
    assert_eq!(
        crate::database::recovery_scope::blocked_scope(&fixture.vault),
        crate::database::recovery_scope::BlockedDatabaseScope::All
    );

    // Activation quarantines all four non-regular entries without following symlinks
    // or deleting external targets, and clears the lockout.
    let report = recover_pending_batches(&fixture.vault).unwrap();
    assert_eq!(report.quarantined.len(), 4, "{report:?}");
    let quarantine = root.join("quarantine");
    for name in [
        "broken.json",
        "linked-done.json",
        "folder.json",
        "linked-dir.json",
    ] {
        assert!(
            fs::symlink_metadata(root.join(name)).is_err(),
            "{name} still active in recovery root"
        );
        assert!(
            fs::symlink_metadata(quarantine.join(name)).is_ok(),
            "{name} missing from quarantine"
        );
    }
    assert!(fs::symlink_metadata(quarantine.join("broken.json"))
        .unwrap()
        .file_type()
        .is_symlink());
    assert!(fs::symlink_metadata(quarantine.join("linked-done.json"))
        .unwrap()
        .file_type()
        .is_symlink());
    assert!(fs::symlink_metadata(quarantine.join("linked-dir.json"))
        .unwrap()
        .file_type()
        .is_symlink());
    assert_eq!(
        fs::read(quarantine.join("folder.json/inside.txt")).unwrap(),
        b"keep"
    );
    assert_eq!(fs::read(&completed_target).unwrap(), completed_json);
    assert!(
        crate::database::recovery_scope::blocked_scope(&fixture.vault).is_empty(),
        "lockout persisted after activation"
    );

    let _ = fs::remove_dir_all(&outside_dir);
}

#[cfg(unix)]
#[test]
fn recover_other_value_batches_skips_symlinks_without_rolling_back_targets() {
    use std::os::unix::fs::symlink;

    let fixture = Fixture::new();
    let root = recovery_root(&fixture.vault);
    fs::create_dir_all(&root).unwrap();

    // Write a live inProgress journal pointing to a modified note, stored outside `root`.
    let outside_dir = std::env::temp_dir().join(format!(
        "amby-other-batch-symlink-{}",
        ulid::Ulid::generate()
    ));
    fs::create_dir_all(&outside_dir).unwrap();
    let after = b"modified-by-batch";
    let backup_path = fixture.vault.join("backup.md");
    fs::write(&backup_path, &fixture.original).unwrap();
    fs::write(&fixture.note_path, after).unwrap();
    let canonical_vault = fixture.vault.canonicalize().unwrap();
    let journal = BatchRecoveryJournal {
        format: "amby-database-recovery".to_owned(),
        format_version: 1,
        operation_id: "target-op".to_owned(),
        database_id: fixture.database_id.clone(),
        request_revision: "rev".to_owned(),
        status: "inProgress".to_owned(),
        steps: vec![BatchRecoveryStep {
            record_path: confined_relative(&canonical_vault, &fixture.note_path).unwrap(),
            backup_path: confined_relative(&canonical_vault, &backup_path).unwrap(),
            original_revision: raw_revision(&fixture.original),
            target_revision: raw_revision(after),
            status: "planned".to_owned(),
        }],
        result: None,
    };
    let target_journal = outside_dir.join("target-op.json");
    fs::write(&target_journal, journal_bytes(&journal).unwrap()).unwrap();
    let target_bytes_before = fs::read(&target_journal).unwrap();
    symlink(&target_journal, root.join("symlink-op.json")).unwrap();

    recover_other_value_batches(&fixture.vault, &root, "other-op", &fixture.database_id);

    // Neither the note nor the symlink target journal was touched.
    assert_eq!(fs::read(&fixture.note_path).unwrap(), after);
    assert_eq!(fs::read(&target_journal).unwrap(), target_bytes_before);

    let _ = fs::remove_dir_all(&outside_dir);
}

#[test]
fn only_completed_journals_older_than_the_retention_are_removed() {
    let vault = std::env::temp_dir().join(format!("amby-batch-prune-{}", ulid::Ulid::generate()));
    let root = vault.join(BATCH_RECOVERY_ROOT);
    fs::create_dir_all(root.join("old-with-backups")).unwrap();
    let day = std::time::Duration::from_secs(86_400);
    let write = |name: &str, status: &str, days: u32| {
        let path = root.join(format!("{name}.json"));
        let journal = BatchRecoveryJournal {
            format: "amby-database-recovery".to_owned(),
            format_version: 1,
            operation_id: name.to_owned(),
            database_id: ulid::Ulid::generate().to_string(),
            request_revision: "rev".to_owned(),
            status: status.to_owned(),
            steps: Vec::new(),
            result: None,
        };
        fs::write(&path, journal_bytes(&journal).unwrap()).unwrap();
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(std::time::SystemTime::now() - day * days)
            .unwrap();
        path
    };
    let old = write("old", "completed", 31);
    let kept = [
        write("recent", "completed", 29),
        write("old-with-backups", "completed", 31),
        write("old-rolled-back", "rolledBack", 400),
    ];
    let report = recover_pending_batches(&vault).unwrap();
    assert!(report.quarantined.is_empty());
    assert!(!old.exists());
    assert!(kept.iter().all(|path| path.is_file()));
    let _ = fs::remove_dir_all(&vault);
}
