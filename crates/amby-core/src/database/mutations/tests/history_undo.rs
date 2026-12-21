//! Undo and redo of a step that wrote several notes (`history.rs`), here a two-way Relation
//! value: one note in each of two databases. Whatever stops the step between its writes, both
//! notes end up in the same state, a later external edit is never overwritten, and the
//! evidence of a step that cannot be finished stays on disk.

use super::*;
use crate::database::failure::FailureReason;
use crate::database::history::{DatabaseHistoryEntry, HistoryDirection};

struct LinkedRows {
    fixture: RelationFixture,
    target_database_id: String,
    entry: DatabaseHistoryEntry,
    /// The two notes before and after the change the history entry describes.
    before: Vec<Vec<u8>>,
    after: Vec<Vec<u8>>,
}

impl LinkedRows {
    /// The disk is in the state *after* the change.
    fn new() -> Self {
        let fixture = relation_fixture();
        let before = vec![fixture.source_bytes.clone(), fixture.target_bytes.clone()];
        let history = DatabaseHistoryState::default();
        update_database_relation_value(
            &fixture.vault,
            &fixture.watcher,
            &relation_request(
                &fixture,
                raw_revision(&fixture.source_bytes),
                vec![fixture.target_note_id.clone()],
            ),
            Some(&history),
        )
        .unwrap();
        let entry = history
            .peek_undo_for_test(&fixture.source_database_id)
            .expect("the relation change is one history step");
        let target_database_id = parse_manifest(&fixture.target_manifest_bytes)
            .unwrap()
            .value
            .database_id;
        let mut rows = Self {
            fixture,
            target_database_id,
            entry,
            before,
            after: Vec::new(),
        };
        rows.after = rows.notes();
        assert_eq!(rows.entry.files.len(), 2, "the step writes both notes");
        assert!(rows.before.iter().zip(&rows.after).all(|(a, b)| a != b));
        rows
    }

    fn notes(&self) -> Vec<Vec<u8>> {
        [
            &self.fixture.source_note_path,
            &self.fixture.target_note_path,
        ]
        .map(|path| fs::read(path).unwrap())
        .to_vec()
    }

    /// A history whose next `direction` step is the entry, with the disk to match.
    fn history(&self, direction: HistoryDirection) -> DatabaseHistoryState {
        let history = DatabaseHistoryState::default();
        history.push(self.entry.clone());
        if direction == HistoryDirection::Redo {
            history
                .undo(&self.fixture.vault, &self.fixture.watcher, self.db())
                .unwrap();
        }
        history
    }

    fn db(&self) -> &str {
        &self.fixture.source_database_id
    }

    /// (notes the step starts from, notes the step ends with)
    fn ends(&self, direction: HistoryDirection) -> (&Vec<Vec<u8>>, &Vec<Vec<u8>>) {
        match direction {
            HistoryDirection::Undo => (&self.after, &self.before),
            HistoryDirection::Redo => (&self.before, &self.after),
        }
    }

    fn run(
        &self,
        history: &DatabaseHistoryState,
        direction: HistoryDirection,
    ) -> Result<(), crate::database::failure::Refusal> {
        self.run_hooked(history, direction, &mut |_| {})
    }

    fn run_hooked(
        &self,
        history: &DatabaseHistoryState,
        direction: HistoryDirection,
        hook: &mut dyn FnMut(usize),
    ) -> Result<(), crate::database::failure::Refusal> {
        history
            .step(
                &self.fixture.vault,
                &self.fixture.watcher,
                self.db(),
                direction,
                hook,
            )
            .map(|_| ())
    }

    /// Stops the step like a crash would: after `written` notes, without any clean-up.
    fn interrupt(&self, direction: HistoryDirection, written: usize) {
        let history = self.history(direction);
        let stopped = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            self.run_hooked(&history, direction, &mut |index| {
                if index == written {
                    std::panic::panic_any("interrupted");
                }
            })
        }));
        assert!(stopped.is_err(), "the step must have been interrupted");
    }

    fn root(&self) -> PathBuf {
        self.fixture.vault.join(".amby/recovery/database_batches")
    }

    fn reopen(&self) -> Vec<String> {
        // Same canonical root as a vault the app opened.
        crate::vault_context::recover_before_load(&self.fixture.vault.canonicalize().unwrap())
            .unwrap()
            .1
    }

    fn undo_evidence(&self, directory: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(directory)
            .into_iter()
            .flatten()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|name| name.starts_with("history-"))
            .collect();
        names.sort();
        names
    }

    fn blocked(&self, database_id: &str) -> bool {
        crate::database::recovery_scope::ensure_databases_writable(
            &self.fixture.vault,
            &[database_id],
        )
        .is_err()
    }
}

impl Drop for LinkedRows {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.fixture.vault);
    }
}

const BOTH: [HistoryDirection; 2] = [HistoryDirection::Undo, HistoryDirection::Redo];

#[test]
fn a_finished_step_leaves_no_journal_and_no_backups() {
    for direction in BOTH {
        let rows = LinkedRows::new();
        let history = rows.history(direction);
        rows.run(&history, direction).unwrap();
        assert_eq!(&rows.notes(), rows.ends(direction).1);
        assert!(rows.undo_evidence(&rows.root()).is_empty(), "{direction:?}");
        assert!(rows
            .undo_evidence(&rows.root().join("quarantine"))
            .is_empty());
        assert!(rows.reopen().is_empty());
        assert_eq!(&rows.notes(), rows.ends(direction).1);
    }
}

fn a_failed_write_at_any_boundary_never_leaves_the_notes_apart(direction: HistoryDirection) {
    for after_publish in [false, true] {
        let mut finished = false;
        for nth in 1..=60 {
            let rows = LinkedRows::new();
            let history = rows.history(direction);
            frontmatter::inject_nth_atomic_write_failure(nth, after_publish);
            let result = rows.run(&history, direction);
            let calls = frontmatter::clear_atomic_write_failure();
            let ctx = format!("{direction:?} nth={nth} after={after_publish} {result:?}");
            let (start, end) = rows.ends(direction);
            let notes = rows.notes();
            let again = match direction {
                HistoryDirection::Undo => history.can_undo(rows.db()),
                HistoryDirection::Redo => history.can_redo(rows.db()),
            };
            if result.is_ok() {
                assert_eq!(&notes, end, "{ctx}");
                assert!(!again, "{ctx}");
            } else {
                assert_eq!(&notes, start, "{ctx}");
                assert!(again, "a refused step stays in the history ({ctx})");
            }
            // The next opening does not change the outcome the person saw.
            rows.reopen();
            assert_eq!(rows.notes(), notes, "{ctx}");
            rows.reopen();
            assert_eq!(rows.notes(), notes, "{ctx}");
            if calls < nth {
                finished = true;
                break;
            }
        }
        assert!(finished, "the matrix must reach the end of the step");
    }
}

#[test]
fn a_failed_write_at_any_boundary_never_leaves_the_notes_apart_undo() {
    a_failed_write_at_any_boundary_never_leaves_the_notes_apart(HistoryDirection::Undo);
}

#[test]
fn a_failed_write_at_any_boundary_never_leaves_the_notes_apart_redo() {
    a_failed_write_at_any_boundary_never_leaves_the_notes_apart(HistoryDirection::Redo);
}

#[test]
fn an_interrupted_step_is_rolled_back_when_the_vault_opens() {
    for direction in BOTH {
        for written in [0, 1] {
            let rows = LinkedRows::new();
            rows.interrupt(direction, written);
            assert!(rows.blocked(rows.db()), "{direction:?}");
            assert!(
                rows.blocked(&rows.target_database_id),
                "the database of the other note is held too ({direction:?})"
            );
            let history = DatabaseHistoryState::default();
            history.push(rows.entry.clone());
            let refused = rows.run(&history, HistoryDirection::Undo).unwrap_err();
            assert_eq!(refused.reason, FailureReason::RecoveryRequired);
            assert!(history.can_undo(rows.db()));

            rows.reopen();
            assert_eq!(&rows.notes(), rows.ends(direction).0, "{direction:?}");
            rows.reopen();
            assert_eq!(&rows.notes(), rows.ends(direction).0, "{direction:?}");
            assert!(!rows.blocked(rows.db()));
            assert!(!rows.blocked(&rows.target_database_id));
        }
    }
}

#[test]
fn a_later_edit_or_a_missing_note_keeps_the_evidence() {
    for direction in BOTH {
        for missing in [false, true] {
            let rows = LinkedRows::new();
            rows.interrupt(direction, 1);
            // The history entry lists the notes in write order.
            let written = &rows.entry.files[0].path;
            if missing {
                fs::remove_file(written).unwrap();
            } else {
                fs::write(written, b"edited outside\n").unwrap();
            }
            let other = fs::read(&rows.entry.files[1].path).unwrap();

            for _ in 0..2 {
                let notices = rows.reopen();
                assert!(notices.len() <= 1, "{notices:?}");
                if missing {
                    assert!(!written.exists());
                } else {
                    assert_eq!(fs::read(written).unwrap(), b"edited outside\n");
                }
                assert_eq!(fs::read(&rows.entry.files[1].path).unwrap(), other);
                assert!(rows.undo_evidence(&rows.root()).is_empty());
                assert_eq!(
                    rows.undo_evidence(&rows.root().join("quarantine")).len(),
                    2,
                    "the journal and its backups are kept"
                );
            }
        }
    }
}

#[test]
fn an_edit_that_lands_during_the_step_is_kept_and_the_other_note_returns() {
    for direction in BOTH {
        for edited in [0, 1] {
            let rows = LinkedRows::new();
            let history = rows.history(direction);
            let path = rows.entry.files[edited].path.clone();
            let refused = rows
                .run_hooked(&history, direction, &mut |index| {
                    if index == edited {
                        fs::write(&path, b"edited outside\n").unwrap();
                    }
                })
                .unwrap_err();
            assert_eq!(refused.reason, FailureReason::RevisionConflict);
            assert_eq!(fs::read(&path).unwrap(), b"edited outside\n");
            let other = &rows.entry.files[1 - edited];
            let expected = match direction {
                HistoryDirection::Undo => &other.post_bytes,
                HistoryDirection::Redo => &other.pre_bytes,
            };
            assert_eq!(&fs::read(&other.path).unwrap(), expected);
            assert!(!rows.blocked(rows.db()), "nothing is left to recover");
            assert!(rows.reopen().is_empty());
            assert_eq!(fs::read(&path).unwrap(), b"edited outside\n");
        }
    }
}

#[test]
fn a_step_of_a_database_that_waits_for_recovery_is_refused() {
    let rows = LinkedRows::new();
    let history = rows.history(HistoryDirection::Undo);
    fs::create_dir_all(rows.root()).unwrap();
    fs::write(rows.root().join("other-op.json"), b"{ not json").unwrap();
    let refused = rows.run(&history, HistoryDirection::Undo).unwrap_err();
    assert_eq!(refused.reason, FailureReason::RecoveryRequired);
    assert_eq!(rows.notes(), rows.after);
    assert!(history.can_undo(rows.db()));
}

#[test]
fn history_crash_child() {
    let Ok(request) = std::env::var("AMBY_CRASH_REQUEST") else {
        return;
    };
    let vault = PathBuf::from(std::env::var("AMBY_CRASH_VAULT").unwrap());
    let nth: u64 = std::env::var("AMBY_CRASH_NTH").unwrap().parse().unwrap();
    let after = std::env::var("AMBY_CRASH_AFTER").unwrap() == "1";
    let entry: DatabaseHistoryEntry = serde_json::from_slice(&fs::read(request).unwrap()).unwrap();
    let database_id = entry.database_id.clone();
    let history = DatabaseHistoryState::default();
    let watcher = SelfWriteTracker::new();
    history.push(entry);
    if std::env::var("AMBY_CRASH_REDO").unwrap() == "1" {
        history.undo(&vault, &watcher, &database_id).unwrap();
        frontmatter::inject_nth_atomic_write_abort(nth, after);
        let _ = history.redo(&vault, &watcher, &database_id);
    } else {
        frontmatter::inject_nth_atomic_write_abort(nth, after);
        let _ = history.undo(&vault, &watcher, &database_id);
    }
}

/// Real process kill at every write of the step, in both directions, then two openings.
fn a_step_survives_a_real_process_abort_at_each_write(direction: HistoryDirection) {
    let exe = std::env::current_exe().unwrap();
    let probe = LinkedRows::new();
    let history = probe.history(direction);
    frontmatter::inject_nth_atomic_write_failure(u64::MAX, false);
    probe.run(&history, direction).unwrap();
    let writes = frontmatter::clear_atomic_write_failure();
    assert!(writes >= 5, "backups, journal and notes, got {writes}");

    let (mut killed, mut started, mut finished) = (0, 0, 0);
    for after_publish in [false, true] {
        for nth in 1..=writes {
            let rows = LinkedRows::new();
            let request = rows.fixture.vault.join(".crash-request.json");
            fs::write(&request, serde_json::to_vec(&rows.entry).unwrap()).unwrap();
            let status = std::process::Command::new(&exe)
                .args([
                    "--exact",
                    "database::mutations::tests::history_undo::history_crash_child",
                    "--test-threads=1",
                ])
                .env("AMBY_CRASH_REQUEST", &request)
                .env("AMBY_CRASH_VAULT", &rows.fixture.vault)
                .env("AMBY_CRASH_NTH", nth.to_string())
                .env("AMBY_CRASH_AFTER", if after_publish { "1" } else { "0" })
                .env(
                    "AMBY_CRASH_REDO",
                    if direction == HistoryDirection::Redo {
                        "1"
                    } else {
                        "0"
                    },
                )
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .unwrap();
            killed += usize::from(!status.success());
            fs::remove_file(&request).unwrap();

            let ctx = format!("{direction:?} nth={nth}/{writes} after={after_publish}");
            let (start, end) = rows.ends(direction);
            rows.reopen();
            let notes = rows.notes();
            assert!(&notes == start || &notes == end, "notes diverged ({ctx})");
            started += usize::from(&notes == start);
            finished += usize::from(&notes == end);
            assert!(!rows.blocked(rows.db()), "{ctx}");
            rows.reopen();
            assert_eq!(rows.notes(), notes, "not idempotent ({ctx})");
        }
    }
    eprintln!("{direction:?}: killed {killed}, rolled back {started}, finished {finished}");
    assert_eq!(killed, writes as usize * 2, "every write must be reached");
    assert!(started > 0 && finished > 0);
}

#[test]
fn a_step_survives_a_real_process_abort_at_each_write_undo() {
    a_step_survives_a_real_process_abort_at_each_write(HistoryDirection::Undo);
}

#[test]
fn a_step_survives_a_real_process_abort_at_each_write_redo() {
    a_step_survives_a_real_process_abort_at_each_write(HistoryDirection::Redo);
}
