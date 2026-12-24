use super::*;
use crate::{frontmatter, vault::*};
use std::{fs, path::PathBuf};
use ulid::Ulid;

fn vault() -> PathBuf {
    let path = std::env::temp_dir().join(format!("amby-identity-{}", Ulid::generate()));
    fs::create_dir_all(&path).unwrap();
    path
}

#[test]
fn namespaced_identity_preserves_external_ids_and_indexes_the_body() {
    let root = vault();
    for (name, value) in [
        ("Jira", "jira-123"),
        ("Uuid", "550e8400-e29b-41d4-a716-446655440000"),
        ("Number", "42"),
        ("Null", "null"),
    ] {
        fs::write(
            root.join(format!("{name}.md")),
            format!("---\n# external\nid: {value}\n---\nsearchable #tag"),
        )
        .unwrap();
    }
    let conn = open_connection(&root).unwrap();
    let loaded = load_vault(&conn, &root).unwrap();
    assert_eq!(loaded.notes.len(), 4);
    assert!(loaded.sync.warnings.is_empty());
    for note in loaded.notes {
        let source = fs::read_to_string(&note.path).unwrap();
        assert!(source.starts_with(&format!("---\namby-id: {}\n# external\nid: ", note.id)));
        assert_eq!(
            read_note(&conn, &root, &note.id).unwrap().content,
            "searchable #tag"
        );
    }
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn namespaced_identity_wins_without_touching_the_external_id() {
    let root = vault();
    let id = Ulid::generate().to_string();
    let original = format!("---\nid: foo\namby-id: {id}\n---\nBody");
    let path = root.join("Note.md");
    fs::write(&path, &original).unwrap();
    let conn = open_connection(&root).unwrap();
    let loaded = load_vault(&conn, &root).unwrap();
    assert_eq!(loaded.notes.len(), 1);
    assert_eq!(loaded.notes[0].id, id);
    assert_eq!(fs::read_to_string(&path).unwrap(), original);
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn namespaced_identity_keeps_invalid_and_duplicate_notes_readable() {
    let root = vault();
    let id = Ulid::generate().to_string();
    let sources = [
        ("A.md", format!("---\namby-id: {id}\n---\nFirst searchable")),
        (
            "B.md",
            format!("---\namby-id: {id}\n---\nSecond searchable"),
        ),
        (
            "Broken.md",
            "---\namby-id: broken\n---\nBroken searchable".into(),
        ),
        ("Null.md", "---\namby-id: null\n---\nNull searchable".into()),
    ];
    for (name, source) in &sources {
        fs::write(root.join(name), source).unwrap();
    }
    let conn = open_connection(&root).unwrap();
    for _ in 0..2 {
        let loaded = load_vault(&conn, &root).unwrap();
        assert_eq!(loaded.notes.len(), 4);
        assert_eq!(loaded.tree.len(), 4);
        assert!(!loaded.sync.warnings.is_empty());
        let count: i64 = conn
            .query_row(
                "SELECT count(*) FROM notes_fts WHERE notes_fts MATCH 'searchable'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 4);
        for note in &loaded.notes {
            let read = read_note(&conn, &root, &note.id).unwrap();
            assert!(read.content.contains("searchable"));
            assert!(prepare_note_write(&conn, &root, &note.id, "unsafe", &read.revision).is_err());
        }
        for (name, source) in &sources {
            assert_eq!(fs::read_to_string(root.join(name)).unwrap(), *source);
        }
    }
    // Resolving a duplicate must remove its temporary row without a UNIQUE(path)
    // failure, and the other note must regain normal stable-ID behavior.
    let next_id = Ulid::generate().to_string();
    fs::write(
        root.join("B.md"),
        format!("---\namby-id: {next_id}\n---\nResolved searchable"),
    )
    .unwrap();
    let loaded = load_vault(&conn, &root).unwrap();
    assert!(loaded.notes.iter().any(|note| note.id == next_id));
    let read = read_note(&conn, &root, &id).unwrap();
    assert!(prepare_note_write(&conn, &root, &id, "safe", &read.revision).is_ok());
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_foreign_ulid_in_id_is_never_reused_and_its_bytes_stay() {
    let root = vault();
    let id = Ulid::generate().to_string();
    let original = format!("\u{feff}---\r\n# keep\r\nid: '{id}'\r\n---\r\nBody\n");
    let path = root.join("Foreign.md");
    fs::write(&path, &original).unwrap();
    // A note without `amby-id` is planned like any other, whatever its generic `id` holds.
    let preflight = preflight_vault(&root).unwrap();
    assert_eq!(preflight.planned_id_writes, vec!["Foreign.md"]);
    assert!(preflight.duplicate_ids.is_empty());
    let migration = apply_id_migration(&root).unwrap();
    let migrated = fs::read_to_string(&path).unwrap();
    let assigned = frontmatter::read_markdown(&path).unwrap().id.unwrap();
    assert_ne!(assigned, id);
    assert!(
        migrated.contains(&format!("\r\nid: '{id}'\r\n")),
        "{migrated}"
    );
    assert_eq!(
        migrated,
        original.replacen("---\r\n", &format!("---\r\namby-id: {assigned}\r\n"), 1)
    );
    recover_id_migration(
        &root,
        &migration.journal_path,
        IdMigrationRecoveryAction::Rollback,
    )
    .unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), original);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn notes_sharing_a_foreign_ulid_get_distinct_ids_and_are_not_duplicates() {
    let root = vault();
    let id = Ulid::generate().to_string();
    let source = format!("---\nid: {id}\n---\nBody\n");
    fs::write(root.join("A.md"), &source).unwrap();
    fs::write(root.join("B.md"), &source).unwrap();
    let preflight = preflight_vault(&root).unwrap();
    assert!(preflight.duplicate_ids.is_empty());
    assert_eq!(preflight.planned_id_writes, vec!["A.md", "B.md"]);
    apply_id_migration(&root).unwrap();
    let a = frontmatter::read_markdown(&root.join("A.md"))
        .unwrap()
        .id
        .unwrap();
    let b = frontmatter::read_markdown(&root.join("B.md"))
        .unwrap()
        .id
        .unwrap();
    assert_ne!(a, b);
    assert_ne!(a, id);
    assert_ne!(b, id);
    for name in ["A.md", "B.md"] {
        assert!(fs::read_to_string(root.join(name))
            .unwrap()
            .ends_with(&format!("id: {id}\n---\nBody\n")));
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_foreign_ulid_in_id_is_not_a_conflict_in_full_and_incremental_scans() {
    let root = vault();
    let id = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
    let original = format!("---\n# external system\nid: '{id}'\n---\nsearchable external body");
    let path = root.join("External.md");
    fs::write(&path, &original).unwrap();
    assert_eq!(frontmatter::parse_markdown(&original).note_id(), None);
    let conn = open_connection(&root).unwrap();
    let loaded = load_vault(&conn, &root).unwrap();
    assert_eq!(loaded.notes.len(), 1);
    let note_id = loaded.notes[0].id.clone();
    assert_ne!(note_id, id);
    // The index gave it a real identity: the file holds it and the body can be saved.
    let source = fs::read_to_string(&path).unwrap();
    assert!(source.starts_with(&format!(
        "---\namby-id: {note_id}\n# external system\nid: '{id}'\n"
    )));
    let read = read_note(&conn, &root, &note_id).unwrap();
    assert!(read.content.contains("external body"));
    assert!(prepare_note_write(&conn, &root, &note_id, "edited body", &read.revision).is_ok());
    assert_eq!(search_notes(&conn, &root, "searchable").unwrap().len(), 1);
    let again = super::note_index::prepare_note_at_path(&conn, &root, &path).unwrap();
    assert_eq!(again.note_id, note_id);
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_version_1_journal_that_reused_the_foreign_ulid_still_resumes_and_rolls_back() {
    for resumed_state in [false, true] {
        let root = vault();
        let path = root.join("Note.md");
        let id = "01ARZ3NDEKTSV4RRFFQ69G5FAV".to_string();
        let original = format!("---\nid: {id}\n---\nBody\n");
        // What an older build wrote: the ULID from `id` copied into `amby-id`.
        let written = format!("---\namby-id: {id}\nid: {id}\n---\nBody\n");
        fs::write(&path, if resumed_state { &written } else { &original }).unwrap();
        let backup_root = root.join(".amby/backups/old");
        fs::create_dir_all(&backup_root).unwrap();
        fs::write(backup_root.join("Note.md"), &original).unwrap();
        let journal_path = migration_directory(&root).join("old.json");
        let journal = IdMigrationJournal {
            version: 1,
            kind: ID_MIGRATION_KIND.into(),
            created_at_ms: 1,
            backup_path: ".amby/backups/old".into(),
            status: IdMigrationStatus::InProgress,
            files: vec![IdMigrationFile {
                path: "Note.md".into(),
                backup_path: "Note.md".into(),
                id: id.clone(),
                status: IdMigrationFileStatus::BackupCreated,
            }],
        };
        write_migration_journal(&journal_path, &journal).unwrap();
        let resumed = recover_id_migration(
            &root,
            journal_path.to_str().unwrap(),
            IdMigrationRecoveryAction::Resume,
        )
        .unwrap();
        assert_eq!(resumed.status, IdMigrationStatus::Completed);
        if resumed_state {
            assert_eq!(fs::read_to_string(&path).unwrap(), written);
        }
        recover_id_migration(
            &root,
            journal_path.to_str().unwrap(),
            IdMigrationRecoveryAction::Rollback,
        )
        .unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), original);
        fs::remove_dir_all(root).unwrap();
    }
}

#[test]
fn namespaced_identity_rollback_refuses_later_body_edits() {
    let root = vault();
    let path = root.join("Note.md");
    fs::write(&path, "original").unwrap();
    let migration = apply_id_migration(&root).unwrap();
    let edited = fs::read_to_string(&path)
        .unwrap()
        .replace("original", "user edited body");
    fs::write(&path, &edited).unwrap();
    assert!(recover_id_migration(
        &root,
        &migration.journal_path,
        IdMigrationRecoveryAction::Rollback
    )
    .is_err());
    assert_eq!(fs::read_to_string(path).unwrap(), edited);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn namespaced_identity_recovers_both_historical_v1_formats_and_pending_files() {
    for format in 0..3 {
        let root = vault();
        let path = root.join("Note.md");
        let id = "01ARZ3NDEKTSV4RRFFQ69G5FAV".to_string();
        let original = "\u{feff}---\r\n# keep\r\ntitle: 'Quoted'\r\n---\r\nBody\n";
        // Independent golden bytes from the two historical writers, not the
        // recovery reconstruction helper being tested.
        let legacy = [
            format!("\u{feff}---\r\nid: {id}\r\n# keep\r\ntitle: 'Quoted'\r\n---\r\nBody\n")
                .into_bytes(),
            format!("\u{feff}---\r\ntitle: Quoted\r\nid: {id}\r\n---\r\nBody\r\n").into_bytes(),
        ];
        let current = legacy
            .get(format)
            .cloned()
            .unwrap_or_else(|| original.as_bytes().to_vec());
        fs::write(&path, &current).unwrap();
        let backup_root = root.join(".amby/backups/legacy");
        fs::create_dir_all(&backup_root).unwrap();
        fs::write(backup_root.join("Note.md"), original).unwrap();
        let journal_path = migration_directory(&root).join("legacy.json");
        let journal = IdMigrationJournal {
            version: 1,
            kind: ID_MIGRATION_KIND.into(),
            created_at_ms: 1,
            backup_path: ".amby/backups/legacy".into(),
            status: IdMigrationStatus::InProgress,
            files: vec![IdMigrationFile {
                path: "Note.md".into(),
                backup_path: "Note.md".into(),
                id: id.clone(),
                status: IdMigrationFileStatus::BackupCreated,
            }],
        };
        write_migration_journal(&journal_path, &journal).unwrap();
        let resumed = recover_id_migration(
            &root,
            journal_path.to_str().unwrap(),
            IdMigrationRecoveryAction::Resume,
        )
        .unwrap();
        assert_eq!(resumed.status, IdMigrationStatus::Completed);
        let persisted = fs::read_to_string(&path).unwrap();
        if format < 2 {
            // Oldest builds wrote the generic field itself; the bytes are already final.
            assert_eq!(persisted.as_bytes(), current);
        } else {
            assert_eq!(
                frontmatter::parse_markdown(&persisted).note_id(),
                Some(id.as_str())
            );
        }
        recover_id_migration(
            &root,
            journal_path.to_str().unwrap(),
            IdMigrationRecoveryAction::Rollback,
        )
        .unwrap();
        assert_eq!(fs::read(&path).unwrap(), original.as_bytes());
        fs::remove_dir_all(root).unwrap();
    }
}

#[test]
fn namespaced_identity_incremental_duplicates_do_not_replace_each_other() {
    let root = vault();
    let id = Ulid::generate().to_string();
    let a = root.join("A.md");
    let b = root.join("B.md");
    fs::write(&a, format!("---\namby-id: {id}\n---\nFirst")).unwrap();
    fs::write(&b, format!("---\namby-id: {id}\n---\nSecond")).unwrap();
    let conn = open_connection(&root).unwrap();
    let changes = [&a, &b]
        .into_iter()
        .map(|path| crate::model::PathChange {
            old_path: String::new(),
            new_path: path_string(path),
        })
        .collect::<Vec<_>>();
    index_apply_path_changes(&conn, &root, &changes).unwrap();
    let notes = list_notes(&conn, &root).unwrap();
    assert_eq!(notes.len(), 2);
    assert_ne!(notes[0].id, notes[1].id);
    assert_eq!(
        read_note(&conn, &root, &notes[0].id).unwrap().content,
        "First"
    );
    assert_eq!(
        read_note(&conn, &root, &notes[1].id).unwrap().content,
        "Second"
    );
    assert!(super::identity::ensure_unique_identity(&conn, &id).is_err());
    assert_eq!(load_vault(&conn, &root).unwrap().notes.len(), 2);
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn namespaced_identity_migration_retains_custom_properties_after_index_rebuild() {
    let root = vault();
    let id = Ulid::generate().to_string();
    let path = root.join("Legacy.md");
    // Durable properties are keyed by the trusted identity and outlive the SQLite cache.
    fs::write(&path, format!("---\namby-id: {id}\n---\nBody")).unwrap();
    let conn = open_connection(&root).unwrap();
    load_vault(&conn, &root).unwrap();
    let saved = crate::model::CustomProperty {
        id: Ulid::generate().to_string(),
        name: "Status".into(),
        icon: String::new(),
        property_type: "text".into(),
        value: "Keep".into(),
        settings: String::new(),
    };
    let sidecar = serde_json::json!({ "version": 1, "notes": { id.as_str(): [&saved] } });
    fs::write(root.join(".amby/properties.json"), sidecar.to_string()).unwrap();
    drop(conn);
    fs::remove_file(db_path(&root)).unwrap();
    let conn = open_connection(&root).unwrap();
    let loaded = load_vault(&conn, &root).unwrap();
    assert_eq!(loaded.notes[0].id, id);
    crate::property_store::restore_cache(&conn, &root).unwrap();
    assert_eq!(
        note_properties(&conn, &root, &id)
            .unwrap()
            .custom_properties,
        vec![saved]
    );
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn namespaced_identity_resume_refuses_changes_after_backup() {
    let root = vault();
    let path = root.join("Note.md");
    fs::write(&path, "Original").unwrap();
    fail_next_migration_stage(1);
    assert!(apply_id_migration(&root).is_err());
    let pending = unfinished_id_migrations(&root).unwrap().pop().unwrap();
    fs::write(&path, "External edit after backup").unwrap();
    assert!(recover_id_migration(
        &root,
        &pending.journal_path,
        IdMigrationRecoveryAction::Resume
    )
    .is_err());
    assert_eq!(
        fs::read_to_string(path).unwrap(),
        "External edit after backup"
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn namespaced_identity_migrated_legacy_body_save_keeps_user_yaml_unchanged() {
    let root = vault();
    let foreign = Ulid::generate().to_string();
    let path = root.join("Legacy.md");
    let envelope = format!("\u{feff}---\r\n# legacy\r\nid: '{foreign}'\r\n---\r\n");
    fs::write(&path, format!("{envelope}Original\r\n")).unwrap();
    apply_id_migration(&root).unwrap();
    let id = frontmatter::read_markdown(&path).unwrap().id.unwrap();
    assert_ne!(id, foreign);
    let envelope = envelope.replacen("---\r\n", &format!("---\r\namby-id: {id}\r\n"), 1);
    let conn = open_connection(&root).unwrap();
    load_vault(&conn, &root).unwrap();
    let read = read_note(&conn, &root, &id).unwrap();
    write_note_filesystem(&conn, &root, &id, "Edited\n", &read.revision).unwrap();
    assert_eq!(
        fs::read_to_string(path).unwrap(),
        format!("{envelope}Edited\r\n")
    );
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn namespaced_identity_primary_duplicate_repair_rechecks_unchanged_metadata() {
    let root = vault();
    let id = Ulid::generate().to_string();
    let a = root.join("A.md");
    let b = root.join("B.md");
    let source = format!("---\namby-id: {id}\n---\nBody");
    fs::write(&a, &source).unwrap();
    fs::write(&b, &source).unwrap();
    let conn = open_connection(&root).unwrap();
    load_vault(&conn, &root).unwrap();
    let mtime = fs::metadata(&a).unwrap().modified().unwrap();
    let new_id = Ulid::generate().to_string();
    fs::write(&a, source.replace(&id, &new_id)).unwrap();
    fs::OpenOptions::new()
        .write(true)
        .open(&a)
        .unwrap()
        .set_times(fs::FileTimes::new().set_modified(mtime))
        .unwrap();
    let loaded = load_vault(&conn, &root).unwrap();
    assert_eq!(loaded.notes.len(), 2);
    assert!(loaded.sync.warnings.is_empty());
    assert!(loaded.notes.iter().any(|note| note.id == new_id));
    assert!(loaded.notes.iter().any(|note| note.id == id));
    for note in loaded.notes {
        assert!(super::identity::ensure_unique_identity(&conn, &note.id).is_ok());
    }
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_conflict_copy_of_synchronisation_never_takes_the_identity_and_never_blocks_the_original() {
    // docs/sync-plan.md, Р7 ("check on Э4"): the copy of a conflict is a copy of the file, so it
    // has the same `amby-id`. The note must stay the original, editable; the copy is a read-only
    // duplicate until the person resolves the conflict. The copy sorts before the original
    // (`Note.0123…` < `Note.md`), so it must not win the identity by order.
    let root = vault();
    let id = Ulid::generate().to_string();
    let original = format!("---\namby-id: {id}\n---\nThe file under its name");
    let copy = format!("---\namby-id: {id}\n---\nThe other version");
    fs::write(root.join("Note.md"), &original).unwrap();
    fs::write(root.join("Note.0123456789ab-conflict.md"), &copy).unwrap();
    let conn = open_connection(&root).unwrap();
    for _ in 0..2 {
        let loaded = load_vault(&conn, &root).unwrap();
        assert_eq!(loaded.notes.len(), 2, "both stay visible");
        let main = loaded
            .notes
            .iter()
            .find(|note| note.path.ends_with("Note.md"))
            .unwrap();
        assert_eq!(main.id, id, "the file under its name keeps the identity");
        let other = loaded
            .notes
            .iter()
            .find(|note| note.path.ends_with("Note.0123456789ab-conflict.md"))
            .unwrap();
        assert!(other.id.starts_with("amby-conflict:"), "{}", other.id);
        let read = read_note(&conn, &root, &id).unwrap();
        assert_eq!(read.content, "The file under its name");
        assert!(
            prepare_note_write(&conn, &root, &id, "edited", &read.revision).is_ok(),
            "the original stays editable while the copy exists"
        );
        let copy_read = read_note(&conn, &root, &other.id).unwrap();
        assert!(
            prepare_note_write(&conn, &root, &other.id, "x", &copy_read.revision).is_err(),
            "the copy is read-only until the conflict is resolved"
        );
        assert_eq!(fs::read_to_string(root.join("Note.md")).unwrap(), original);
        assert_eq!(
            fs::read_to_string(root.join("Note.0123456789ab-conflict.md")).unwrap(),
            copy
        );
    }
    // An ordinary second file with the same id still blocks both, as before.
    fs::write(root.join("Other.md"), &original).unwrap();
    load_vault(&conn, &root).unwrap();
    let read = read_note(&conn, &root, &id).unwrap();
    assert!(prepare_note_write(&conn, &root, &id, "blocked", &read.revision).is_err());
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_conflict_copy_indexed_before_its_file_gives_the_identity_back_at_once() {
    // Р7, verdict of Opus on E4: the rule holds in every order of arrival. The copy is in the index
    // first (it was written first), then the file under its real name appears: by the next
    // incremental update (the watcher's changed paths) the file has the identity and is editable.
    let root = vault();
    let id = Ulid::generate().to_string();
    let copy = format!("---\namby-id: {id}\n---\nThe other version");
    let original = format!("---\namby-id: {id}\n---\nThe file under its name");
    fs::write(root.join("Note.0123456789ab-conflict.md"), &copy).unwrap();
    let conn = open_connection(&root).unwrap();
    let first = load_vault(&conn, &root).unwrap();
    // Changed 23.10 (decision of the owner, variant a): a copy of a conflict never holds the
    // identity, not even alone; without its file it has only a path-scoped conflict key.
    assert!(
        first.notes[0].id.starts_with("amby-conflict:"),
        "alone, the copy still does not hold the id: {}",
        first.notes[0].id
    );

    fs::write(root.join("Note.md"), &original).unwrap();
    let changed: std::collections::HashSet<PathBuf> = [root.join("Note.md")].into();
    sync::sync_vault_with_changes(&conn, &root, &changed).unwrap();
    let read = read_note(&conn, &root, &id).unwrap();
    assert_eq!(read.content, "The file under its name");
    assert!(prepare_note_write(&conn, &root, &id, "edited", &read.revision).is_ok());
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_file_created_through_a_path_change_beats_an_indexed_conflict_copy() {
    // The same rule on the other incremental route (a created or moved file, `prepare_path_changes`).
    let root = vault();
    let id = Ulid::generate().to_string();
    fs::write(
        root.join("Note.0123456789ab-conflict.md"),
        format!("---\namby-id: {id}\n---\nThe other version"),
    )
    .unwrap();
    let conn = open_connection(&root).unwrap();
    load_vault(&conn, &root).unwrap();
    fs::write(
        root.join("Note.md"),
        format!("---\namby-id: {id}\n---\nThe file under its name"),
    )
    .unwrap();
    let change = crate::model::PathChange {
        old_path: String::new(),
        new_path: root.join("Note.md").to_string_lossy().into_owned(),
    };
    let prepared = prepare_path_changes(&conn, &root, &[change]).unwrap();
    assert_eq!(
        prepared[0].note_id, id,
        "the file under its name takes the identity"
    );
    apply_prepared_index_updates(&conn, &prepared, &[]).unwrap();
    load_vault(&conn, &root).unwrap();
    let read = read_note(&conn, &root, &id).unwrap();
    assert_eq!(read.content, "The file under its name");
    assert!(prepare_note_write(&conn, &root, &id, "edited", &read.revision).is_ok());
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_deleted_note_is_not_read_through_its_conflict_copy_and_comes_back_with_its_identity() {
    // Report of 23.10: a note open here was deleted on another computer while its conflict copy
    // (same `amby-id`) stayed. The id of the deleted note must not read the copy's text; the open
    // document would then compare itself with the copy. Restoring the original gives it the id back.
    let root = vault();
    let id = Ulid::generate().to_string();
    let original = format!("---\namby-id: {id}\n---\nThe file under its name");
    let copy = format!("---\namby-id: {id}\n---\nThe other version");
    fs::write(root.join("Note.md"), &original).unwrap();
    fs::write(root.join("Note.0123456789ab-conflict.md"), &copy).unwrap();
    let conn = open_connection(&root).unwrap();
    load_vault(&conn, &root).unwrap();
    fs::remove_file(root.join("Note.md")).unwrap();
    let gone: std::collections::HashSet<PathBuf> = [root.join("Note.md")].into();
    sync::sync_vault_with_changes(&conn, &root, &gone).unwrap();
    assert!(
        read_note(&conn, &root, &id).is_err(),
        "the deleted note's id must not read the copy"
    );

    fs::write(root.join("Note.md"), &original).unwrap();
    let back: std::collections::HashSet<PathBuf> = [root.join("Note.md")].into();
    sync::sync_vault_with_changes(&conn, &root, &back).unwrap();
    assert_eq!(
        read_note(&conn, &root, &id).unwrap().content,
        "The file under its name"
    );
    assert!(ensure_unique_identity(&conn, &id).is_ok());
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_conflict_copy_with_an_identity_of_its_own_is_an_ordinary_note() {
    // "Keep both" (Р7, Д46) gives the copy an `amby-id` of its own. Then it is no longer a duplicate of
    // its file: it holds its identity and is editable, like any other note.
    let root = vault();
    let id = Ulid::generate().to_string();
    let own = Ulid::generate().to_string();
    fs::write(
        root.join("Note.md"),
        format!("---\namby-id: {id}\n---\nThe file under its name"),
    )
    .unwrap();
    fs::write(
        root.join("Note.0123456789ab-conflict.md"),
        format!("---\namby-id: {own}\n---\nThe other version"),
    )
    .unwrap();
    let conn = open_connection(&root).unwrap();
    let loaded = load_vault(&conn, &root).unwrap();
    assert!(
        loaded.notes.iter().any(|note| note.id == own),
        "the copy holds its own id"
    );
    let read = read_note(&conn, &root, &own).unwrap();
    assert_eq!(read.content, "The other version");
    assert!(prepare_note_write(&conn, &root, &own, "edited", &read.revision).is_ok());
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}
