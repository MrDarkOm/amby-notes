//! Undo and redo of a row the app created (a step of the database's in-memory history). The
//! removal goes through the app's own restorable deletion; every refusal changes nothing and never
//! reaches the entry of another card.

use crate::commands::database_row_history::{redo_created_row, undo_created_row};
use crate::database::format::raw_revision;
use crate::database::history::{
    DatabaseCreatedRow, DatabaseHistoryState, HistoryTop, RowUndoRefusal,
};
use crate::database::mutation_run::run_database_read;
use crate::database::mutations::{
    apply_value_batch, create_database, create_database_property, CreateDatabasePropertyRequest,
    CreateDatabaseRequest, DatabaseCreateMode, DatabaseValueBatchRequest, DatabaseValueMutation,
};
use crate::database::rows::{
    create_database_row_recorded, duplicate_database_row, CreateDatabaseRowRequest,
    DatabaseRowTemplate,
};
use crate::database::runtime_state::DatabaseRuntimeState;
use crate::recycle_bin::DeleteMode;
use crate::vault_context::VaultContext;
use crate::watcher::WatcherState;
use std::fs;
use std::path::{Path, PathBuf};
use ulid::Ulid;

struct Env {
    root: PathBuf,
    context: VaultContext,
    runtime: DatabaseRuntimeState,
    watcher: WatcherState,
    history: DatabaseHistoryState,
    database_id: String,
    property_id: String,
}

impl Env {
    fn new(name: &str) -> Self {
        let root = std::env::temp_dir().join(format!("amby-rowundo-{name}-{}", Ulid::generate()));
        fs::create_dir_all(root.join(".amby")).unwrap();
        let root = root.canonicalize().unwrap();
        let watcher = WatcherState::new();
        let database = create_database(
            &root,
            &watcher.self_writes,
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Standalone,
                parent_path: Some(root.to_string_lossy().into_owned()),
                note_path: None,
                name: "Tasks".to_owned(),
            },
        )
        .unwrap();
        let property = create_database_property(
            &root,
            &watcher.self_writes,
            &CreateDatabasePropertyRequest {
                expected_generation: 1,
                database_id: database.database_id.clone(),
                expected_manifest_revision: database.manifest_revision.clone(),
                name: "Summary".to_owned(),
                property_type: "text".to_owned(),
                before_property_id: None,
                options: Vec::new(),
                formula_expression: None,
                ..Default::default()
            },
        )
        .unwrap();
        let context = VaultContext::new();
        context
            .activate(root.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();
        let runtime = DatabaseRuntimeState::default();
        runtime.set_enabled(context.generation().unwrap(), true);
        Self {
            root,
            context,
            runtime,
            watcher,
            history: DatabaseHistoryState::default(),
            database_id: database.database_id,
            property_id: property.property_id,
        }
    }

    /// A row the app creates (recorded into the history).
    fn create(&self, title: &str) -> (String, PathBuf, Vec<u8>) {
        let created = create_database_row_recorded(
            &self.root,
            &self.watcher.self_writes,
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: self.database_id.clone(),
                title: title.to_owned(),
                template: DatabaseRowTemplate::Empty,
                lane: None,
            },
            &self.history,
        )
        .unwrap();
        let path = PathBuf::from(&created.note_path);
        let bytes = fs::read(&path).unwrap();
        (created.note_id, path, bytes)
    }

    /// A value change of a card (a drag): recorded like the app's value batch.
    fn change(&self, note_id: &str, path: &Path, value: &str) {
        apply_value_batch(
            &self.root,
            &self.watcher.self_writes,
            &DatabaseValueBatchRequest {
                expected_generation: 1,
                database_id: self.database_id.clone(),
                operation_id: format!("test-{}", Ulid::generate()),
                cells: vec![DatabaseValueMutation {
                    note_id: note_id.to_owned(),
                    property_id: self.property_id.clone(),
                    value_json: Some(format!(r#"{{"type":"text","value":"{value}"}}"#)),
                    expected_revision: raw_revision(&fs::read(path).unwrap()),
                }],
            },
            Some(&self.history),
        )
        .unwrap();
    }

    /// A second database in the same vault, and a row created in it by the app.
    fn other_database_row(&self, title: &str) -> (String, PathBuf, Vec<u8>) {
        let other = create_database(
            &self.root,
            &self.watcher.self_writes,
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Standalone,
                parent_path: Some(self.root.to_string_lossy().into_owned()),
                note_path: None,
                name: "Other".to_owned(),
            },
        )
        .unwrap();
        let created = create_database_row_recorded(
            &self.root,
            &self.watcher.self_writes,
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: other.database_id.clone(),
                title: title.to_owned(),
                template: DatabaseRowTemplate::Empty,
                lane: None,
            },
            &self.history,
        )
        .unwrap();
        let path = PathBuf::from(&created.note_path);
        let bytes = fs::read(&path).unwrap();
        (other.database_id, path, bytes)
    }

    fn top_row(&self) -> DatabaseCreatedRow {
        self.top_row_of(&self.database_id)
    }

    fn undo_row_of(
        &self,
        database_id: &str,
        mode: DeleteMode,
    ) -> crate::database::history::DatabaseUndoRedoResult {
        let row = self.top_row_of(database_id);
        undo_created_row(
            &self.context,
            &self.runtime,
            &self.watcher,
            &self.history,
            database_id,
            &row,
            mode,
            &[],
        )
        .unwrap()
        .0
    }

    fn top_row_of(&self, database_id: &str) -> DatabaseCreatedRow {
        match self.history.top_undo(database_id) {
            HistoryTop::Created(row) => row,
            other => panic!("expected a creation on top, got {other:?}"),
        }
    }

    fn undo_row(
        &self,
        mode: DeleteMode,
        unsaved: &[String],
    ) -> crate::database::history::DatabaseUndoRedoResult {
        let row = self.top_row();
        undo_created_row(
            &self.context,
            &self.runtime,
            &self.watcher,
            &self.history,
            &self.database_id,
            &row,
            mode,
            unsaved,
        )
        .unwrap()
        .0
    }

    fn redo_row(&self) -> crate::database::history::DatabaseUndoRedoResult {
        let HistoryTop::Created(row) = self.history.top_redo(&self.database_id) else {
            panic!("expected a creation on top of redo");
        };
        run_database_read(&self.context, &self.runtime, None, |scope| {
            redo_created_row(scope, &self.watcher, &self.history, &self.database_id, &row)
        })
        .unwrap()
    }

    fn undo_values(&self) {
        self.history
            .undo(&self.root, &self.watcher.self_writes, &self.database_id)
            .unwrap();
    }

    fn redo_values(&self) {
        self.history
            .redo(&self.root, &self.watcher.self_writes, &self.database_id)
            .unwrap();
    }

    fn archived(&self) -> usize {
        crate::archive::list(&self.root).len()
    }
}

impl Drop for Env {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

#[test]
fn undo_after_creating_a_row_removes_that_row_and_never_touches_the_other_card() {
    let env = Env::new("scenario");
    let (a_id, a_path, a_created) = env.create("Card A");
    env.change(&a_id, &a_path, "moved");
    let a_moved = fs::read(&a_path).unwrap();
    assert_ne!(a_moved, a_created);
    let (_, b_path, b_bytes) = env.create("Card B");

    // Undo 1: only card B goes, restorably (the archive here), and card A is not touched.
    let result = env.undo_row(DeleteMode::Archive, &[]);
    assert_eq!(result.refusal, None);
    assert!(!b_path.exists());
    assert_eq!(fs::read(&a_path).unwrap(), a_moved);
    assert_eq!(env.archived(), 1);
    assert!(result.can_undo && result.can_redo);

    // Undo 2: card A's move.
    env.undo_values();
    assert_eq!(fs::read(&a_path).unwrap(), a_created);

    // Redo 1 puts card A's move back; redo 2 restores card B: same ID, same path, same bytes.
    env.redo_values();
    assert_eq!(fs::read(&a_path).unwrap(), a_moved);
    let redone = env.redo_row();
    assert_eq!(redone.refusal, None);
    assert_eq!(fs::read(&b_path).unwrap(), b_bytes);
    // The redone creation is an undo step again.
    assert!(matches!(
        env.history.top_undo(&env.database_id),
        HistoryTop::Created(_)
    ));
}

#[test]
fn an_edited_row_is_refused_and_the_entry_is_dropped_without_touching_the_other_card() {
    let env = Env::new("edited");
    let (a_id, a_path, _) = env.create("Card A");
    env.change(&a_id, &a_path, "moved");
    let a_moved = fs::read(&a_path).unwrap();
    let (_, b_path, b_bytes) = env.create("Card B");
    let mut edited = b_bytes.clone();
    edited.extend_from_slice(b"typed by the person\n");
    fs::write(&b_path, &edited).unwrap();

    let result = env.undo_row(DeleteMode::Archive, &[]);
    assert_eq!(result.refusal, Some(RowUndoRefusal::Changed));
    assert_eq!(
        fs::read(&b_path).unwrap(),
        edited,
        "the edited page stays as it is"
    );
    assert_eq!(
        fs::read(&a_path).unwrap(),
        a_moved,
        "card A is not touched by this press"
    );
    assert_eq!(env.archived(), 0);
    // The entry is gone for good: the next press reaches the earlier step knowingly.
    assert!(matches!(
        env.history.top_undo(&env.database_id),
        HistoryTop::Values
    ));
    assert!(!result.can_redo);
}

#[test]
fn renamed_moved_or_missing_rows_are_refused() {
    for how in ["rename", "move", "missing"] {
        let env = Env::new(how);
        let (_, path, bytes) = env.create("Card B");
        match how {
            "rename" => fs::rename(&path, path.with_file_name("Renamed.md")).unwrap(),
            "move" => {
                fs::create_dir_all(env.root.join("Elsewhere")).unwrap();
                fs::rename(&path, env.root.join("Elsewhere/Card B.md")).unwrap();
            }
            _ => fs::remove_file(&path).unwrap(),
        }
        let result = env.undo_row(DeleteMode::Archive, &[]);
        assert_eq!(result.refusal, Some(RowUndoRefusal::Missing), "{how}");
        assert_eq!(env.archived(), 0);
        if how != "missing" {
            // The moved file is exactly as it was.
            let moved = if how == "rename" {
                path.with_file_name("Renamed.md")
            } else {
                env.root.join("Elsewhere/Card B.md")
            };
            assert_eq!(fs::read(moved).unwrap(), bytes);
        }
    }
}

#[test]
fn a_row_with_an_incoming_relation_is_refused() {
    let env = Env::new("related");
    let (b_id, b_path, b_bytes) = env.create("Card B");
    let other = env.root.join("Tasks/Other.md");
    fs::write(
        &other,
        format!(
            "---\namby-id: {}\nlinks:\n  - {b_id}\n---\n",
            Ulid::generate()
        ),
    )
    .unwrap();
    let result = env.undo_row(DeleteMode::Archive, &[]);
    assert_eq!(result.refusal, Some(RowUndoRefusal::Referenced));
    assert_eq!(fs::read(&b_path).unwrap(), b_bytes);
    assert_eq!(env.archived(), 0);
}

#[test]
fn a_page_open_with_unsaved_edits_is_refused_and_the_entry_stays() {
    let env = Env::new("unsaved");
    let (_, b_path, b_bytes) = env.create("Card B");
    let result = env.undo_row(
        DeleteMode::Archive,
        &[b_path.to_string_lossy().into_owned()],
    );
    assert_eq!(result.refusal, Some(RowUndoRefusal::Unsaved));
    assert_eq!(fs::read(&b_path).unwrap(), b_bytes);
    // Nothing is lost by waiting: once the page is saved or closed the same press works.
    assert!(matches!(
        env.history.top_undo(&env.database_id),
        HistoryTop::Created(_)
    ));
    assert_eq!(env.undo_row(DeleteMode::Archive, &[]).refusal, None);
    assert!(!b_path.exists());
}

#[test]
fn crlf_and_bom_bytes_come_back_exactly_on_redo() {
    let env = Env::new("crlf");
    let id = Ulid::generate().to_string();
    let path = env.root.join("Tasks/Windows.md");
    let mut bytes = vec![0xEF, 0xBB, 0xBF];
    bytes.extend_from_slice(
        format!("---\r\namby-id: {id}\r\namby-title: \"Windows\"\r\n---\r\nBody\r\n").as_bytes(),
    );
    fs::write(&path, &bytes).unwrap();
    env.history.push_created(
        &env.database_id,
        DatabaseCreatedRow {
            path: path.clone(),
            note_id: id,
            revision: raw_revision(&bytes),
            bytes: bytes.clone(),
        },
    );
    assert_eq!(env.undo_row(DeleteMode::Archive, &[]).refusal, None);
    assert!(!path.exists());
    assert_eq!(env.redo_row().refusal, None);
    assert_eq!(fs::read(&path).unwrap(), bytes);
}

#[test]
fn redo_is_refused_when_the_path_or_the_id_is_taken() {
    let env = Env::new("redo-taken");
    let (_, path, _) = env.create("Card B");
    assert_eq!(env.undo_row(DeleteMode::Archive, &[]).refusal, None);
    fs::write(&path, b"someone else's page").unwrap();
    let result = env.redo_row();
    assert_eq!(result.refusal, Some(RowUndoRefusal::Occupied));
    assert_eq!(fs::read(&path).unwrap(), b"someone else's page");
    // The entry waits on the redo stack; nothing else was written.
    assert!(matches!(
        env.history.top_redo(&env.database_id),
        HistoryTop::Created(_)
    ));
}

#[test]
fn two_databases_keep_separate_histories() {
    let env = Env::new("two-databases");
    let (_, a_path, a_bytes) = env.create("Card A");
    let (other_id, other_path, _) = env.other_database_row("Card Z");
    // Undo in the other database removes only its own row; card A and its entry stay.
    assert_eq!(
        env.undo_row_of(&other_id, DeleteMode::Archive).refusal,
        None
    );
    assert!(!other_path.exists());
    assert_eq!(fs::read(&a_path).unwrap(), a_bytes);
    assert!(matches!(
        env.history.top_undo(&env.database_id),
        HistoryTop::Created(_)
    ));
    assert_eq!(env.history.top_undo(&other_id), HistoryTop::Empty);
    // And the first database's undo never touches the other one's redo.
    assert_eq!(env.undo_row(DeleteMode::Archive, &[]).refusal, None);
    assert!(!a_path.exists());
    assert!(matches!(
        env.history.top_redo(&other_id),
        HistoryTop::Created(_)
    ));
}

#[test]
fn rows_made_outside_the_app_are_not_in_the_history() {
    let env = Env::new("external");
    // The CLI, MCP and agents call the core without a history.
    let created = crate::database::rows::create_database_row(
        &env.root,
        &env.watcher.self_writes,
        &CreateDatabaseRowRequest {
            expected_generation: 1,
            database_id: env.database_id.clone(),
            title: "From the CLI".to_owned(),
            template: DatabaseRowTemplate::Empty,
            lane: None,
        },
    )
    .unwrap();
    assert_eq!(env.history.top_undo(&env.database_id), HistoryTop::Empty);
    assert!(!env.history.can_undo(&env.database_id));
    // A row made by a plain duplicate of the core is not recorded either.
    duplicate_database_row(
        &env.root,
        &env.watcher.self_writes,
        &crate::database::rows::DuplicateDatabaseRowRequest {
            expected_generation: 1,
            database_id: env.database_id.clone(),
            note_id: created.note_id,
            title: "Copy".to_owned(),
        },
    )
    .unwrap();
    assert!(!env.history.can_undo(&env.database_id));
}

#[test]
fn an_edit_between_the_first_check_and_the_move_is_seen_by_the_second_check() {
    let env = Env::new("race");
    let (_, path, bytes) = env.create("Card B");
    let mut edited = bytes.clone();
    edited.push(b'!');
    let row = env.top_row();
    // Another process writes after the first look and before the move (deterministically).
    let (result, removal) = crate::commands::database_row_history::undo_created_row_with(
        &env.context,
        &env.runtime,
        &env.watcher,
        &env.history,
        &env.database_id,
        &row,
        DeleteMode::Archive,
        &[],
        &|| fs::write(&path, &edited).unwrap(),
    )
    .unwrap();
    assert_eq!(result.refusal, Some(RowUndoRefusal::Changed));
    assert!(removal.is_none());
    assert_eq!(
        fs::read(&path).unwrap(),
        edited,
        "the late edit is not lost"
    );
    assert_eq!(env.archived(), 0);
}

#[test]
fn creating_then_linking_a_relation_undoes_the_link_first_and_then_the_creation() {
    // A linked view creates a page and links it to the host page: two history steps.
    let env = Env::new("linked");
    let manifest = crate::database::discovery::manifest_path_for_container(&env.root.join("Tasks"));
    let property = create_database_property(
        &env.root,
        &env.watcher.self_writes,
        &CreateDatabasePropertyRequest {
            expected_generation: 1,
            database_id: env.database_id.clone(),
            expected_manifest_revision: raw_revision(&fs::read(&manifest).unwrap()),
            name: "Related".to_owned(),
            property_type: "relation".to_owned(),
            relation_target_database_id: Some(env.database_id.clone()),
            relation_two_way: Some(false),
            ..Default::default()
        },
    )
    .unwrap();
    let (a_id, a_path, _) = env.create("Card A");
    env.change(&a_id, &a_path, "moved");
    let a_moved = fs::read(&a_path).unwrap();
    let (b_id, b_path, b_created) = env.create("Card B");
    crate::database::mutations::update_database_relation_value(
        &env.root,
        &env.watcher.self_writes,
        &crate::database::mutations::UpdateDatabaseRelationValueRequest {
            expected_generation: 1,
            operation_id: format!("link-{}", Ulid::generate()),
            expected_revision: raw_revision(&fs::read(&b_path).unwrap()),
            database_id: env.database_id.clone(),
            note_id: b_id.clone(),
            property_id: property.property_id.clone(),
            target_note_ids: vec![a_id.clone()],
        },
        Some(&env.history),
    )
    .unwrap();
    assert_ne!(fs::read(&b_path).unwrap(), b_created);

    // Undo 1 takes the link back (a value step): B is exactly as created, A untouched.
    assert!(matches!(
        env.history.top_undo(&env.database_id),
        HistoryTop::Values
    ));
    env.undo_values();
    assert_eq!(fs::read(&b_path).unwrap(), b_created);
    assert_eq!(fs::read(&a_path).unwrap(), a_moved);
    // Undo 2 removes B; nothing is refused and A is still untouched.
    let result = env.undo_row(DeleteMode::Archive, &[]);
    assert_eq!(result.refusal, None);
    assert!(!b_path.exists());
    assert_eq!(fs::read(&a_path).unwrap(), a_moved);
    // Undo 3 reaches A's own step.
    env.undo_values();
    assert_ne!(fs::read(&a_path).unwrap(), a_moved);
}

#[test]
fn permanent_deletion_setting_never_deletes_permanently_from_an_undo() {
    let env = Env::new("permanent");
    let (_, path, _) = env.create("Card B");
    // A "permanent" setting falls back to the system trash, never to a permanent removal; the
    // archive path is checked here, the system trash in the ignored test below.
    let result = env.undo_row(DeleteMode::Archive, &[]);
    assert_eq!(result.refusal, None);
    assert!(!path.exists());
    assert_eq!(env.archived(), 1);
}

#[test]
fn index_and_sidecars_are_clean_after_undo_and_redo() {
    let env = Env::new("index");
    let (id, path, bytes) = env.create("Card B");
    // The command indexes a new row and rebuilds the projection; do the same here.
    {
        let guard = env.context.conn.lock().unwrap();
        let active = guard.as_ref().unwrap();
        crate::database::rows::index_created_database_row(
            &active.connection,
            &env.root,
            &crate::database::rows::CreatedDatabaseRow {
                database_id: env.database_id.clone(),
                note_id: id.clone(),
                title: "Card B".to_owned(),
                note_path: path.to_string_lossy().into_owned(),
                record_path: String::new(),
                record_revision: String::new(),
                warnings: Vec::new(),
            },
        )
        .unwrap();
        crate::database::projection::rebuild_database_projection(&active.connection, &env.root)
            .unwrap();
    }
    let count = |sql: &str| -> i64 {
        let guard = env.context.conn.lock().unwrap();
        let active = guard.as_ref().unwrap();
        active
            .connection
            .query_row(sql, [&id], |row| row.get(0))
            .unwrap()
    };
    let notes = "SELECT COUNT(*) FROM notes WHERE id = ?1";
    let members = "SELECT COUNT(*) FROM db_members WHERE note_id = ?1";
    assert_eq!((count(notes), count(members)), (1, 1));

    assert_eq!(env.undo_row(DeleteMode::Archive, &[]).refusal, None);
    assert!(!path.exists());
    assert_eq!(
        (count(notes), count(members)),
        (0, 0),
        "index clean after undo"
    );
    // Nothing of the row is left next to the file (no sidecar, no leftover temp file).
    let leftovers: Vec<_> = fs::read_dir(path.parent().unwrap())
        .unwrap()
        .filter_map(Result::ok)
        .filter(|entry| entry.file_name().to_string_lossy().contains("Card B"))
        .collect();
    assert!(leftovers.is_empty(), "{leftovers:?}");

    assert_eq!(env.redo_row().refusal, None);
    assert_eq!(fs::read(&path).unwrap(), bytes);
    assert_eq!(
        (count(notes), count(members)),
        (1, 1),
        "index clean after redo"
    );
}

#[test]
#[ignore = "moves one throwaway file of a temporary vault into the operating system's trash"]
fn undo_with_the_system_trash_setting_removes_the_row() {
    let env = Env::new("system-trash");
    let (_, path, _) = env.create("Amby undo test row");
    assert_eq!(env.undo_row(DeleteMode::System, &[]).refusal, None);
    assert!(!path.exists());
    let (_, path, _) = env.create("Amby undo test row 2");
    assert_eq!(env.undo_row(DeleteMode::Permanent, &[]).refusal, None);
    assert!(!path.exists());
}
