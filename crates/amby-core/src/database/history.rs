use crate::database::failure::{FailureReason, Refusal};
use crate::database::format::raw_revision;
use crate::database::value_batch_recovery::{BatchRecovery, PlannedValueWrite};
use crate::lock_util::LockExt;
use crate::self_write::{self, SelfWriteTracker};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseHistoryFile {
    pub path: PathBuf,
    pub note_id: String,
    pub pre_bytes: Vec<u8>,
    pub pre_revision: String,
    pub post_bytes: Vec<u8>,
    pub post_revision: String,
}

/// A row the app created: the exact bytes its creation published, where, and under which ID.
/// Undo removes the row only while the file is still byte for byte this; redo puts exactly
/// these bytes back at the same path.
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseCreatedRow {
    pub path: PathBuf,
    pub note_id: String,
    pub bytes: Vec<u8>,
    pub revision: String,
}

/// One step of a database's history. In memory only; while a step runs, its recovery
/// journal is in the vault (see [`DatabaseHistoryState::undo`]).
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseHistoryEntry {
    pub database_id: String,
    pub description: String,
    /// Value and relation changes (empty for a creation).
    pub files: Vec<DatabaseHistoryFile>,
    /// Set when the step is the creation of a row (then `files` is empty).
    #[serde(default)]
    pub created: Option<DatabaseCreatedRow>,
}

/// What the next undo or redo would act on.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HistoryTop {
    Empty,
    /// A value or relation change: `undo`/`redo` handle it.
    Values,
    /// The creation of a row: the command removes or restores the file (`row_undo`).
    Created(DatabaseCreatedRow),
}

impl PartialEq for DatabaseCreatedRow {
    fn eq(&self, other: &Self) -> bool {
        self.path == other.path && self.note_id == other.note_id && self.revision == other.revision
    }
}
impl Eq for DatabaseCreatedRow {}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseUndoRedoResult {
    pub database_id: String,
    pub can_undo: bool,
    pub can_redo: bool,
    pub affected_notes: Vec<String>,
    /// Set when the step was refused and nothing was changed (a created row that was edited,
    /// moved, removed, linked from another row or has unsaved edits). A refused creation that
    /// can never be undone is dropped from the history; see `RowUndoRefusal::keeps_entry`.
    #[serde(default)]
    #[specta(optional)]
    pub refusal: Option<RowUndoRefusal>,
}

/// Why undoing or redoing the creation of a row was refused. Stable codes for the interface.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum RowUndoRefusal {
    /// The file is not where it was created (renamed, moved or deleted).
    Missing,
    /// The file's bytes differ from what creation published.
    Changed,
    /// Another row holds the new row's ID (a relation), so removing it would break that row.
    Referenced,
    /// The page is open with unsaved edits.
    Unsaved,
    /// Redo only: the path or the ID is taken again.
    Occupied,
}

impl RowUndoRefusal {
    /// A refusal that can pass by itself (the person saves the page) keeps the entry on the
    /// stack; every other one is permanent, so the entry is dropped and the next press reaches
    /// the earlier step knowingly (the notice says so). Never fall through silently.
    pub fn keeps_entry(self) -> bool {
        matches!(self, Self::Unsaved)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseHistoryStatus {
    pub database_id: String,
    pub can_undo: bool,
    pub can_redo: bool,
}

#[derive(Default)]
pub struct DatabaseHistoryState {
    undo_stacks: Mutex<HashMap<String, Vec<DatabaseHistoryEntry>>>,
    redo_stacks: Mutex<HashMap<String, Vec<DatabaseHistoryEntry>>>,
}

impl DatabaseHistoryState {
    pub fn push(&self, entry: DatabaseHistoryEntry) {
        let mut undo = self.undo_stacks.lock_or_recover();
        let mut redo = self.redo_stacks.lock_or_recover();
        redo.remove(&entry.database_id); // New mutation clears redo stack
        let stack = undo.entry(entry.database_id.clone()).or_default();
        stack.push(entry);
        if stack.len() > 100 {
            stack.remove(0);
        }
    }

    pub fn can_undo(&self, database_id: &str) -> bool {
        self.undo_stacks
            .lock_or_recover()
            .get(database_id)
            .map(|s| !s.is_empty())
            .unwrap_or(false)
    }

    pub fn can_redo(&self, database_id: &str) -> bool {
        self.redo_stacks
            .lock_or_recover()
            .get(database_id)
            .map(|s| !s.is_empty())
            .unwrap_or(false)
    }

    /// Records the creation of a row the app made. The entry comes from the bytes the creation
    /// itself published, never from a later read of the file.
    pub fn push_created(&self, database_id: &str, row: DatabaseCreatedRow) {
        self.push(DatabaseHistoryEntry {
            database_id: database_id.to_owned(),
            description: "Create row".to_owned(),
            files: Vec::new(),
            created: Some(row),
        });
    }

    fn top_of(
        stacks: &Mutex<HashMap<String, Vec<DatabaseHistoryEntry>>>,
        database_id: &str,
    ) -> HistoryTop {
        match stacks
            .lock_or_recover()
            .get(database_id)
            .and_then(|stack| stack.last())
        {
            None => HistoryTop::Empty,
            Some(entry) => match &entry.created {
                Some(row) => HistoryTop::Created(row.clone()),
                None => HistoryTop::Values,
            },
        }
    }

    pub fn top_undo(&self, database_id: &str) -> HistoryTop {
        Self::top_of(&self.undo_stacks, database_id)
    }

    pub fn top_redo(&self, database_id: &str) -> HistoryTop {
        Self::top_of(&self.redo_stacks, database_id)
    }

    /// The row creation on top of the undo stack was undone: it becomes the next redo.
    pub fn finish_row_undo(&self, database_id: &str) {
        let entry = self
            .undo_stacks
            .lock_or_recover()
            .get_mut(database_id)
            .and_then(Vec::pop);
        if let Some(entry) = entry {
            self.redo_stacks
                .lock_or_recover()
                .entry(database_id.to_owned())
                .or_default()
                .push(entry);
        }
    }

    /// A refused creation that can never be undone is dropped, so the next Undo reaches the
    /// earlier step on purpose (the refusal notice said so) and is not stuck forever.
    pub fn drop_undo_top(&self, database_id: &str) {
        if let Some(stack) = self.undo_stacks.lock_or_recover().get_mut(database_id) {
            stack.pop();
        }
    }

    /// The row creation on top of the redo stack was redone: it is an undo step again.
    pub fn finish_row_redo(&self, database_id: &str) {
        let entry = self
            .redo_stacks
            .lock_or_recover()
            .get_mut(database_id)
            .and_then(Vec::pop);
        if let Some(entry) = entry {
            self.undo_stacks
                .lock_or_recover()
                .entry(database_id.to_owned())
                .or_default()
                .push(entry);
        }
    }

    /// The result of an undo or redo that touched `affected_notes` (or was refused).
    pub fn result(
        &self,
        database_id: &str,
        affected_notes: Vec<String>,
        refusal: Option<RowUndoRefusal>,
    ) -> DatabaseUndoRedoResult {
        DatabaseUndoRedoResult {
            database_id: database_id.to_owned(),
            can_undo: self.can_undo(database_id),
            can_redo: self.can_redo(database_id),
            affected_notes,
            refusal,
        }
    }

    pub fn status(&self, database_id: &str) -> DatabaseHistoryStatus {
        DatabaseHistoryStatus {
            database_id: database_id.to_owned(),
            can_undo: self.can_undo(database_id),
            can_redo: self.can_redo(database_id),
        }
    }

    #[allow(dead_code)]
    pub fn clear(&self, database_id: Option<&str>) {
        let mut undo = self.undo_stacks.lock_or_recover();
        let mut redo = self.redo_stacks.lock_or_recover();
        if let Some(db_id) = database_id {
            undo.remove(db_id);
            redo.remove(db_id);
        } else {
            undo.clear();
            redo.clear();
        }
    }

    pub fn undo(
        &self,
        vault_root: &std::path::Path,
        watcher: &SelfWriteTracker,
        database_id: &str,
    ) -> Result<DatabaseUndoRedoResult, Refusal> {
        self.step(
            vault_root,
            watcher,
            database_id,
            HistoryDirection::Undo,
            &mut |_| {},
        )
    }

    pub fn redo(
        &self,
        vault_root: &std::path::Path,
        watcher: &SelfWriteTracker,
        database_id: &str,
    ) -> Result<DatabaseUndoRedoResult, Refusal> {
        self.step(
            vault_root,
            watcher,
            database_id,
            HistoryDirection::Redo,
            &mut |_| {},
        )
    }

    /// Moves the top value or relation step from one stack to the other. A refused step changes
    /// no note and stays where it was, except a step that can never run again (its note is gone
    /// or belongs to another vault): that one is dropped, so the next press reaches the earlier
    /// step. `before_write` runs before each note is written (tests interrupt the step there).
    pub(crate) fn step(
        &self,
        vault_root: &std::path::Path,
        watcher: &SelfWriteTracker,
        database_id: &str,
        direction: HistoryDirection,
        before_write: &mut dyn FnMut(usize),
    ) -> Result<DatabaseUndoRedoResult, Refusal> {
        let (from, to) = match direction {
            HistoryDirection::Undo => (&self.undo_stacks, &self.redo_stacks),
            HistoryDirection::Redo => (&self.redo_stacks, &self.undo_stacks),
        };
        let entry = from
            .lock_or_recover()
            .get_mut(database_id)
            .and_then(Vec::pop)
            .ok_or_else(|| {
                Refusal::new(
                    FailureReason::Failed,
                    format!("No mutations to {}", direction.verb()),
                )
            })?;
        let put = |stacks: &Mutex<HashMap<String, Vec<DatabaseHistoryEntry>>>, entry| {
            stacks
                .lock_or_recover()
                .entry(database_id.to_owned())
                .or_default()
                .push(entry);
        };
        match apply_step(vault_root, watcher, &entry, direction, before_write) {
            Ok(()) => {
                let affected_notes = entry
                    .files
                    .iter()
                    .map(|file| file.note_id.clone())
                    .collect();
                put(to, entry);
                Ok(self.result(database_id, affected_notes, None))
            }
            Err(StepError::Permanent(refusal)) => Err(refusal),
            Err(StepError::Kept(refusal)) => {
                put(from, entry);
                Err(refusal)
            }
        }
    }

    #[cfg(test)]
    pub(crate) fn peek_undo_for_test(&self, database_id: &str) -> Option<DatabaseHistoryEntry> {
        self.undo_stacks
            .lock_or_recover()
            .get(database_id)
            .and_then(|stack| stack.last().cloned())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum HistoryDirection {
    Undo,
    Redo,
}

impl HistoryDirection {
    fn verb(self) -> &'static str {
        match self {
            Self::Undo => "undo",
            Self::Redo => "redo",
        }
    }
}

enum StepError {
    /// The entry stays on its stack: the reason can pass, or the person has to see it.
    Kept(Refusal),
    /// The entry can never run again.
    Permanent(Refusal),
}

/// Writes every note of `entry` in `direction`, all or nothing. The recovery point (raw backups
/// and a journal in the value-batch namespace) is published before the first note changes, so a
/// crash in the middle is rolled back when the vault opens.
fn apply_step(
    vault_root: &std::path::Path,
    watcher: &SelfWriteTracker,
    entry: &DatabaseHistoryEntry,
    direction: HistoryDirection,
    before_write: &mut dyn FnMut(usize),
) -> Result<(), StepError> {
    let verb = direction.verb();
    if entry.created.is_some() {
        // A creation is undone by the command that can remove a file restorably.
        return Err(StepError::Kept(Refusal::new(
            FailureReason::Failed,
            format!("The creation of a row cannot {verb} here; it has its own row path"),
        )));
    }
    for file in &entry.files {
        crate::paths::confine(vault_root, &file.path).map_err(|error| {
            StepError::Permanent(Refusal::new(
                FailureReason::Io,
                format!("File does not belong to active vault: {error}"),
            ))
        })?;
    }
    let paths: Vec<&std::path::Path> = entry.files.iter().map(|f| f.path.as_path()).collect();
    super::recovery_scope::ensure_records_writable(vault_root, &entry.database_id, &paths)
        .map_err(StepError::Kept)?;

    let mut planned: Vec<PlannedValueWrite> = Vec::with_capacity(entry.files.len());
    for file in &entry.files {
        let (expected, current_bytes, next_bytes) = match direction {
            HistoryDirection::Undo => (&file.post_revision, &file.post_bytes, &file.pre_bytes),
            HistoryDirection::Redo => (&file.pre_revision, &file.pre_bytes, &file.post_bytes),
        };
        let current = std::fs::read(&file.path).map_err(|error| {
            let refusal = Refusal::new(
                FailureReason::Io,
                format!("Failed to read {}: {error}", file.path.display()),
            );
            if error.kind() == std::io::ErrorKind::NotFound {
                StepError::Permanent(refusal)
            } else {
                StepError::Kept(refusal)
            }
        })?;
        let revision = raw_revision(&current);
        if revision != *expected {
            return Err(StepError::Kept(Refusal::new(
                FailureReason::RevisionConflict,
                format!(
                    "CAS conflict on {verb}: {} has revision {revision}, expected {expected}",
                    file.path.display()
                ),
            )));
        }
        planned.push((
            file.path.clone(),
            next_bytes.clone(),
            current_bytes.clone(),
            file.note_id.clone(),
        ));
    }

    let recovery = BatchRecovery::publish(
        vault_root,
        &format!("history-{verb}-{}", ulid::Ulid::generate()),
        &entry.database_id,
        raw_revision(entry.description.as_bytes()),
        &planned,
    )
    .map_err(StepError::Kept)?;
    let prepared_writes = watcher.prepare_write(
        planned
            .iter()
            .map(|(path, bytes, _, _)| (path.as_path(), self_write::fingerprint_for_bytes(bytes))),
    );
    let outcome = recovery
        .write_notes(&planned, before_write)
        .and_then(BatchRecovery::settle);
    match outcome {
        Ok(()) => {
            watcher.confirm_prepared_write(&prepared_writes);
            Ok(())
        }
        Err(refusal) => {
            watcher.cancel_prepared_write(&prepared_writes);
            Err(StepError::Kept(refusal))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_vault() -> PathBuf {
        let path = std::env::temp_dir().join(format!("amby-db-history-{}", ulid::Ulid::generate()));
        std::fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn st11_undo_single_cell_and_redo() {
        let temp = temp_vault();
        let file_path = temp.join("note.md");
        let pre_bytes =
            b"---\namby-id: 01J00000000000000000000001\nstatus: todo\n---\nHello".to_vec();
        let post_bytes =
            b"---\namby-id: 01J00000000000000000000001\nstatus: done\n---\nHello".to_vec();
        let pre_rev = raw_revision(&pre_bytes);
        let post_rev = raw_revision(&post_bytes);

        std::fs::write(&file_path, &post_bytes).unwrap();

        let history = DatabaseHistoryState::default();
        let watcher = SelfWriteTracker::default();
        let db_id = "01J00000000000000000000000";

        history.push(DatabaseHistoryEntry {
            database_id: db_id.to_owned(),
            description: "Edit status".to_owned(),
            created: None,
            files: vec![DatabaseHistoryFile {
                path: file_path.clone(),
                note_id: "01J00000000000000000000001".to_owned(),
                pre_bytes: pre_bytes.clone(),
                pre_revision: pre_rev.clone(),
                post_bytes: post_bytes.clone(),
                post_revision: post_rev.clone(),
            }],
        });

        assert!(history.can_undo(db_id));
        assert!(!history.can_redo(db_id));

        // Perform undo
        let undo_res = history.undo(&temp, &watcher, db_id).unwrap();
        assert!(!undo_res.can_undo);
        assert!(undo_res.can_redo);
        assert_eq!(std::fs::read(&file_path).unwrap(), pre_bytes);

        // Perform redo
        let redo_res = history.redo(&temp, &watcher, db_id).unwrap();
        assert!(redo_res.can_undo);
        assert!(!redo_res.can_redo);
        assert_eq!(std::fs::read(&file_path).unwrap(), post_bytes);
    }

    #[test]
    fn st11_undo_multi_cell_batch() {
        let temp = temp_vault();
        let f1 = temp.join("note1.md");
        let f2 = temp.join("note2.md");

        let pre1 = b"---\namby-id: 01J00000000000000000000001\nv: 1\n---\n".to_vec();
        let post1 = b"---\namby-id: 01J00000000000000000000001\nv: 10\n---\n".to_vec();
        let pre2 = b"---\namby-id: 01J00000000000000000000002\nv: 2\n---\n".to_vec();
        let post2 = b"---\namby-id: 01J00000000000000000000002\nv: 20\n---\n".to_vec();

        std::fs::write(&f1, &post1).unwrap();
        std::fs::write(&f2, &post2).unwrap();

        let history = DatabaseHistoryState::default();
        let watcher = SelfWriteTracker::default();
        let db_id = "01J00000000000000000000000";

        history.push(DatabaseHistoryEntry {
            database_id: db_id.to_owned(),
            description: "Batch edit".to_owned(),
            created: None,
            files: vec![
                DatabaseHistoryFile {
                    path: f1.clone(),
                    note_id: "01J00000000000000000000001".to_owned(),
                    pre_bytes: pre1.clone(),
                    pre_revision: raw_revision(&pre1),
                    post_bytes: post1.clone(),
                    post_revision: raw_revision(&post1),
                },
                DatabaseHistoryFile {
                    path: f2.clone(),
                    note_id: "01J00000000000000000000002".to_owned(),
                    pre_bytes: pre2.clone(),
                    pre_revision: raw_revision(&pre2),
                    post_bytes: post2.clone(),
                    post_revision: raw_revision(&post2),
                },
            ],
        });

        let undo_res = history.undo(&temp, &watcher, db_id).unwrap();
        assert_eq!(undo_res.affected_notes.len(), 2);
        assert_eq!(std::fs::read(&f1).unwrap(), pre1);
        assert_eq!(std::fs::read(&f2).unwrap(), pre2);
    }

    #[test]
    fn st11_undo_relation_link_both_sides() {
        let temp = temp_vault();
        let source_path = temp.join("source.md");
        let target_path = temp.join("target.md");

        let pre_source = b"---\namby-id: 01J00000000000000000000001\n---\n".to_vec();
        let post_source = b"---\namby-id: 01J00000000000000000000001\nrel:\n  - 01J00000000000000000000002\n---\n".to_vec();
        let pre_target = b"---\namby-id: 01J00000000000000000000002\n---\n".to_vec();
        let post_target = b"---\namby-id: 01J00000000000000000000002\ninv_rel:\n  - 01J00000000000000000000001\n---\n".to_vec();

        std::fs::write(&source_path, &post_source).unwrap();
        std::fs::write(&target_path, &post_target).unwrap();

        let history = DatabaseHistoryState::default();
        let watcher = SelfWriteTracker::default();
        let db_id = "01J00000000000000000000000";

        history.push(DatabaseHistoryEntry {
            database_id: db_id.to_owned(),
            description: "Link relation".to_owned(),
            created: None,
            files: vec![
                DatabaseHistoryFile {
                    path: source_path.clone(),
                    note_id: "01J00000000000000000000001".to_owned(),
                    pre_bytes: pre_source.clone(),
                    pre_revision: raw_revision(&pre_source),
                    post_bytes: post_source.clone(),
                    post_revision: raw_revision(&post_source),
                },
                DatabaseHistoryFile {
                    path: target_path.clone(),
                    note_id: "01J00000000000000000000002".to_owned(),
                    pre_bytes: pre_target.clone(),
                    pre_revision: raw_revision(&pre_target),
                    post_bytes: post_target.clone(),
                    post_revision: raw_revision(&post_target),
                },
            ],
        });

        let undo_res = history.undo(&temp, &watcher, db_id).unwrap();
        assert_eq!(undo_res.affected_notes.len(), 2);
        assert_eq!(std::fs::read(&source_path).unwrap(), pre_source);
        assert_eq!(std::fs::read(&target_path).unwrap(), pre_target);
    }

    #[test]
    fn st11_cas_conflict_rejection_on_undo_when_external_edit_occurred() {
        let temp = temp_vault();
        let file_path = temp.join("note.md");
        let pre_bytes = b"---\namby-id: 01J00000000000000000000001\nv: 1\n---\n".to_vec();
        let post_bytes = b"---\namby-id: 01J00000000000000000000001\nv: 2\n---\n".to_vec();
        let external_bytes = b"---\namby-id: 01J00000000000000000000001\nv: 3\n---\n".to_vec();

        // Simulate external edit
        std::fs::write(&file_path, &external_bytes).unwrap();

        let history = DatabaseHistoryState::default();
        let watcher = SelfWriteTracker::default();
        let db_id = "01J00000000000000000000000";

        history.push(DatabaseHistoryEntry {
            database_id: db_id.to_owned(),
            description: "Edit v".to_owned(),
            created: None,
            files: vec![DatabaseHistoryFile {
                path: file_path.clone(),
                note_id: "01J00000000000000000000001".to_owned(),
                pre_bytes: pre_bytes.clone(),
                pre_revision: raw_revision(&pre_bytes),
                post_bytes: post_bytes.clone(),
                post_revision: raw_revision(&post_bytes),
            }],
        });

        let err = history.undo(&temp, &watcher, db_id).unwrap_err();
        assert!(err.message.contains("CAS conflict on undo"));
        // File remains unchanged with external bytes
        assert_eq!(std::fs::read(&file_path).unwrap(), external_bytes);
        // History entry was preserved
        assert!(history.can_undo(db_id));
    }
}
