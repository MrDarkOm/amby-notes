use std::fs;
use std::path::{Path, PathBuf};

use serde_json::json;

use crate::database::discovery::manifest_path_for_container;
use crate::database::failure::FailureReason;
use crate::database::format::{parse_manifest, raw_revision};
use crate::database::model::CreateDatabaseViewRequest;
use crate::database::mutations::{
    apply_value_batch_typed, create_database, create_database_property,
    update_database_relation_value, CreateDatabasePropertyRequest, CreateDatabaseRequest,
    DatabaseAffectedNote, DatabaseCreateMode, DatabaseNoteRevision, DatabaseValueBatchRequest,
    DatabaseValueMutation, RelationPlannedWrite, UpdateDatabaseRelationValueRequest,
    UpdateDatabaseRelationValueResult, ValueBatchError,
};
use crate::database::recovery_scope::{
    blocked_scope, ensure_all_databases_writable, ensure_databases_writable, BlockedDatabaseScope,
    BlockedRecoveryJournal, JournalState, PendingJournalSummary, RecoveryNamespace,
    StructuralGuard,
};
use crate::database::relation_recovery;
use crate::database::rows::{create_database_row, CreateDatabaseRowRequest, DatabaseRowTemplate};
use crate::database::value_batch_recovery::{
    quarantine_batch_journal, read_batch_journal, rollback_batch_journal, BatchRecovery,
};
use crate::database::views::create_view;
use crate::self_write::SelfWriteTracker;
use crate::structural::{self, Operation};
use crate::vault_context::VaultContext;

struct TestVault {
    root: PathBuf,
    watcher: SelfWriteTracker,
}

impl TestVault {
    fn new() -> Self {
        let root =
            std::env::temp_dir().join(format!("amby-recovery-scope-{}", ulid::Ulid::generate()));
        fs::create_dir_all(&root).unwrap();
        let root = root.canonicalize().unwrap();
        Self {
            root,
            watcher: SelfWriteTracker::new(),
        }
    }

    fn create_db(&self, name: &str) -> DbFixture {
        let created = create_database(
            &self.root,
            &self.watcher,
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Standalone,
                parent_path: Some(self.root.to_string_lossy().into_owned()),
                note_path: None,
                name: name.to_owned(),
            },
        )
        .unwrap();
        let container = self.root.join(name);
        let manifest_path = manifest_path_for_container(&container);
        let text_prop = create_database_property(
            &self.root,
            &self.watcher,
            &CreateDatabasePropertyRequest {
                expected_generation: 1,
                database_id: created.database_id.clone(),
                expected_manifest_revision: created.manifest_revision.clone(),
                name: "Summary".to_owned(),
                property_type: "text".to_owned(),
                ..Default::default()
            },
        )
        .unwrap();
        let row = create_database_row(
            &self.root,
            &self.watcher,
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: created.database_id.clone(),
                title: format!("{name} Row"),
                template: DatabaseRowTemplate::Empty,
                lane: None,
            },
        )
        .unwrap();
        let row_path = PathBuf::from(&row.note_path);
        DbFixture {
            id: created.database_id,
            container,
            manifest_path,
            text_property_id: text_prop.property_id,
            row_id: row.note_id,
            row_path,
        }
    }

    fn manifest_revision(&self, db: &DbFixture) -> String {
        parse_manifest(&fs::read(&db.manifest_path).unwrap())
            .unwrap()
            .revision
    }

    fn row_revision(&self, db: &DbFixture) -> String {
        raw_revision(&fs::read(&db.row_path).unwrap())
    }
}

impl Drop for TestVault {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

struct DbFixture {
    id: String,
    container: PathBuf,
    manifest_path: PathBuf,
    text_property_id: String,
    row_id: String,
    row_path: PathBuf,
}

fn assert_recovery_required(err: ValueBatchError) {
    match err {
        ValueBatchError::Failed(refusal) => {
            assert_eq!(refusal.reason, FailureReason::RecoveryRequired)
        }
        other => panic!("expected RecoveryRequired, got {other:?}"),
    }
}

fn add_two_way_relation(
    vault: &TestVault,
    source: &DbFixture,
    target: &DbFixture,
    name: &str,
    inverse_name: &str,
) -> (String, String) {
    let created = create_database_property(
        &vault.root,
        &vault.watcher,
        &CreateDatabasePropertyRequest {
            expected_generation: 1,
            database_id: source.id.clone(),
            expected_manifest_revision: vault.manifest_revision(source),
            name: name.to_owned(),
            property_type: "relation".to_owned(),
            relation_target_database_id: Some(target.id.clone()),
            relation_two_way: Some(true),
            relation_inverse_property_name: Some(inverse_name.to_owned()),
            expected_target_manifest_revision: Some(vault.manifest_revision(target)),
            operation_id: Some(format!("schema-setup-{}", ulid::Ulid::generate())),
            ..Default::default()
        },
    )
    .unwrap();
    (created.property_id, created.inverse_property_id.unwrap())
}

struct PreparedValueJournal {
    journal_path: PathBuf,
    backup0: PathBuf,
    backup1: PathBuf,
    source_pre: Vec<u8>,
    source_post: Vec<u8>,
    target_pre: Vec<u8>,
    target_post: Vec<u8>,
}

fn prepare_relation_value_journal(
    vault: &TestVault,
    source: &DbFixture,
    target: &DbFixture,
    property_id: &str,
    op_id: &str,
) -> PreparedValueJournal {
    let source_pre = fs::read(&source.row_path).unwrap();
    let target_pre = fs::read(&target.row_path).unwrap();
    let source_post = {
        let mut s = String::from_utf8(source_pre.clone()).unwrap();
        s.push_str("\n<!-- pending-source -->\n");
        s.into_bytes()
    };
    let target_post = {
        let mut s = String::from_utf8(target_pre.clone()).unwrap();
        s.push_str("\n<!-- pending-target -->\n");
        s.into_bytes()
    };
    let request = UpdateDatabaseRelationValueRequest {
        expected_generation: 1,
        operation_id: op_id.to_owned(),
        expected_revision: raw_revision(&source_pre),
        database_id: source.id.clone(),
        note_id: source.row_id.clone(),
        property_id: property_id.to_owned(),
        target_note_ids: vec![target.row_id.clone()],
    };
    let result = UpdateDatabaseRelationValueResult {
        operation_id: op_id.to_owned(),
        database_id: source.id.clone(),
        note_id: source.row_id.clone(),
        target_note_ids: vec![target.row_id.clone()],
        affected_notes: vec![
            DatabaseAffectedNote {
                database_id: source.id.clone(),
                note_id: source.row_id.clone(),
            },
            DatabaseAffectedNote {
                database_id: target.id.clone(),
                note_id: target.row_id.clone(),
            },
        ],
        revisions: vec![
            DatabaseNoteRevision {
                note_id: source.row_id.clone(),
                revision: raw_revision(&source_post),
            },
            DatabaseNoteRevision {
                note_id: target.row_id.clone(),
                revision: raw_revision(&target_post),
            },
        ],
        warnings: Vec::new(),
    };
    let writes = vec![
        RelationPlannedWrite {
            path: source.row_path.clone(),
            pre_bytes: source_pre.clone(),
            post_bytes: source_post.clone(),
            affected_note: DatabaseAffectedNote {
                database_id: source.id.clone(),
                note_id: source.row_id.clone(),
            },
        },
        RelationPlannedWrite {
            path: target.row_path.clone(),
            pre_bytes: target_pre.clone(),
            post_bytes: target_post.clone(),
            affected_note: DatabaseAffectedNote {
                database_id: target.id.clone(),
                note_id: target.row_id.clone(),
            },
        },
    ];
    let _journal = relation_recovery::prepare(&vault.root, &request, &writes, &result).unwrap();
    fs::write(&source.row_path, &source_post).unwrap();
    fs::write(&target.row_path, &target_post).unwrap();
    let root = vault.root.join(".amby/recovery/database_relations");
    PreparedValueJournal {
        journal_path: root.join(format!("{op_id}.json")),
        backup0: root.join(op_id).join("0.bin"),
        backup1: root.join(op_id).join("1.bin"),
        source_pre,
        source_post,
        target_pre,
        target_post,
    }
}

fn rel_string(vault: &Path, path: &Path) -> String {
    path.strip_prefix(vault)
        .unwrap()
        .to_string_lossy()
        .replace('\\', "/")
}

#[test]
fn unreadable_relation_value_journal_opens_vault_and_blocks_database_writes_only() {
    let vault = TestVault::new();
    let db = vault.create_db("Alpha");
    let plain_note = vault.root.join("Plain.md");
    fs::write(&plain_note, "# Plain\n").unwrap();

    let recovery_root = vault.root.join(".amby/recovery/database_relations");
    fs::create_dir_all(&recovery_root).unwrap();
    let corrupt_path = recovery_root.join("corrupt-value-op.json");
    let corrupt_bytes = b"{ not valid json";
    fs::write(&corrupt_path, corrupt_bytes).unwrap();

    let prepared = VaultContext::prepare_activation(vault.root.to_str().unwrap()).unwrap();
    assert!(prepared
        .warnings()
        .iter()
        .any(|w| w == "recovery:relation-blocked:corrupt-value-op"));
    assert_eq!(fs::read(&corrupt_path).unwrap(), corrupt_bytes);

    let err = apply_value_batch_typed(
        &vault.root,
        &vault.watcher,
        &DatabaseValueBatchRequest {
            expected_generation: 1,
            operation_id: format!("batch-{}", ulid::Ulid::generate()),
            database_id: db.id.clone(),
            cells: vec![DatabaseValueMutation {
                note_id: db.row_id.clone(),
                property_id: db.text_property_id.clone(),
                expected_revision: vault.row_revision(&db),
                value_json: Some(r#"{"type":"text","value":"updated"}"#.to_owned()),
            }],
        },
        None,
    )
    .unwrap_err();
    assert_recovery_required(err);

    // Plain note text edits outside databases stay allowed.
    assert!(structural::ensure_clean_for_text_edit(&vault.root).is_ok());
    fs::write(&plain_note, "# Plain updated\n").unwrap();
    assert_eq!(
        fs::read_to_string(&plain_note).unwrap(),
        "# Plain updated\n"
    );
}

#[test]
fn blocked_relation_value_journal_for_a_and_b_keeps_c_writable_and_recovers_later() {
    let vault = TestVault::new();
    let a = vault.create_db("A");
    let b = vault.create_db("B");
    let c = vault.create_db("C");
    let (a_rel, b_rel) = add_two_way_relation(&vault, &a, &b, "Bs", "As");
    let (c_rel, _) = add_two_way_relation(&vault, &c, &c, "SelfRef", "SelfBack");
    let outside_note = vault.root.join("Outside.md");
    fs::write(&outside_note, "# Outside\n").unwrap();
    fs::create_dir_all(vault.root.join("ArchiveFolder")).unwrap();

    let op_id = format!("rel-ab-{}", ulid::Ulid::generate());
    let PreparedValueJournal {
        journal_path,
        backup0,
        backup1,
        source_pre: a_pre,
        source_post: a_post,
        target_pre: b_pre,
        target_post: b_post,
    } = prepare_relation_value_journal(&vault, &a, &b, &a_rel, &op_id);
    let journal_bytes_before = fs::read(&journal_path).unwrap();
    let backup0_good = fs::read(&backup0).unwrap();
    let backup1_good = fs::read(&backup1).unwrap();
    let mut backup0_bad = backup0_good.clone();
    backup0_bad[0] ^= 0xff;
    fs::write(&backup0, &backup0_bad).unwrap();

    // Activation opens the vault and reports the blocked journal.
    let prepared = VaultContext::prepare_activation(vault.root.to_str().unwrap()).unwrap();
    assert!(prepared
        .warnings()
        .iter()
        .any(|w| w == &format!("recovery:relation-blocked:{op_id}")));
    assert_eq!(fs::read(&journal_path).unwrap(), journal_bytes_before);
    assert_eq!(fs::read(&backup0).unwrap(), backup0_bad);
    assert_eq!(fs::read(&backup1).unwrap(), backup1_good);
    assert_eq!(fs::read(&a.row_path).unwrap(), a_post);
    assert_eq!(fs::read(&b.row_path).unwrap(), b_post);

    // The Archive panel and the database page are told which databases by ID, not only by name.
    let issues = crate::recovery_issues::list(&vault.root);
    let mut expected = vec![a.id.clone(), b.id.clone()];
    expected.sort();
    assert_eq!(issues[0].database_ids, expected);

    // Every write family is refused for A and B.
    for (db, rel_id) in [(&a, &a_rel), (&b, &b_rel)] {
        let value_err = apply_value_batch_typed(
            &vault.root,
            &vault.watcher,
            &DatabaseValueBatchRequest {
                expected_generation: 1,
                operation_id: format!("batch-{}", ulid::Ulid::generate()),
                database_id: db.id.clone(),
                cells: vec![DatabaseValueMutation {
                    note_id: db.row_id.clone(),
                    property_id: db.text_property_id.clone(),
                    expected_revision: vault.row_revision(db),
                    value_json: Some("\"blocked\"".to_owned()),
                }],
            },
            None,
        )
        .unwrap_err();
        assert_recovery_required(value_err);

        let row_err = create_database_row(
            &vault.root,
            &vault.watcher,
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: db.id.clone(),
                title: "ShouldFail".to_owned(),
                template: DatabaseRowTemplate::Empty,
                lane: None,
            },
        )
        .unwrap_err();
        assert_eq!(row_err.reason, FailureReason::RecoveryRequired);

        let rel_err = update_database_relation_value(
            &vault.root,
            &vault.watcher,
            &UpdateDatabaseRelationValueRequest {
                expected_generation: 1,
                operation_id: format!("rel-try-{}", ulid::Ulid::generate()),
                expected_revision: vault.row_revision(db),
                database_id: db.id.clone(),
                note_id: db.row_id.clone(),
                property_id: rel_id.clone(),
                target_note_ids: Vec::new(),
            },
            None,
        )
        .unwrap_err();
        assert_eq!(rel_err.reason, FailureReason::RecoveryRequired);

        let schema_err = create_database_property(
            &vault.root,
            &vault.watcher,
            &CreateDatabasePropertyRequest {
                expected_generation: 1,
                database_id: db.id.clone(),
                expected_manifest_revision: vault.manifest_revision(db),
                name: "Extra".to_owned(),
                property_type: "text".to_owned(),
                ..Default::default()
            },
        )
        .unwrap_err();
        assert_eq!(schema_err.reason, FailureReason::RecoveryRequired);

        let view_err = create_view(
            &vault.root,
            &vault.watcher,
            &CreateDatabaseViewRequest {
                expected_generation: 1,
                database_id: db.id.clone(),
                expected_manifest_revision: vault.manifest_revision(db),
                name: "Blocked View".to_owned(),
                layout: "table".to_owned(),
            },
        )
        .unwrap_err();
        assert_eq!(view_err.reason, FailureReason::RecoveryRequired);
    }

    // All five write families succeed for unrelated database C.
    apply_value_batch_typed(
        &vault.root,
        &vault.watcher,
        &DatabaseValueBatchRequest {
            expected_generation: 1,
            operation_id: format!("batch-c-{}", ulid::Ulid::generate()),
            database_id: c.id.clone(),
            cells: vec![DatabaseValueMutation {
                note_id: c.row_id.clone(),
                property_id: c.text_property_id.clone(),
                expected_revision: vault.row_revision(&c),
                value_json: Some(r#"{"type":"text","value":"ok"}"#.to_owned()),
            }],
        },
        None,
    )
    .unwrap();
    create_database_row(
        &vault.root,
        &vault.watcher,
        &CreateDatabaseRowRequest {
            expected_generation: 1,
            database_id: c.id.clone(),
            title: "C New Row".to_owned(),
            template: DatabaseRowTemplate::Empty,
            lane: None,
        },
    )
    .unwrap();
    update_database_relation_value(
        &vault.root,
        &vault.watcher,
        &UpdateDatabaseRelationValueRequest {
            expected_generation: 1,
            operation_id: format!("rel-c-{}", ulid::Ulid::generate()),
            expected_revision: vault.row_revision(&c),
            database_id: c.id.clone(),
            note_id: c.row_id.clone(),
            property_id: c_rel,
            target_note_ids: Vec::new(),
        },
        None,
    )
    .unwrap();
    create_database_property(
        &vault.root,
        &vault.watcher,
        &CreateDatabasePropertyRequest {
            expected_generation: 1,
            database_id: c.id.clone(),
            expected_manifest_revision: vault.manifest_revision(&c),
            name: "Extra".to_owned(),
            property_type: "text".to_owned(),
            ..Default::default()
        },
    )
    .unwrap();
    create_view(
        &vault.root,
        &vault.watcher,
        &CreateDatabaseViewRequest {
            expected_generation: 1,
            database_id: c.id.clone(),
            expected_manifest_revision: vault.manifest_revision(&c),
            name: "C View".to_owned(),
            layout: "table".to_owned(),
        },
    )
    .unwrap();

    // Moving A's row note is refused; moving a note outside every database works.
    let move_a_err = structural::execute(
        &vault.root,
        Operation::Move {
            path: &rel_string(&vault.root, &a.row_path),
            folder: "ArchiveFolder",
        },
        false,
    );
    assert!(matches!(move_a_err, Err("recoveryRequired")));
    structural::execute(
        &vault.root,
        Operation::Move {
            path: "Outside.md",
            folder: "ArchiveFolder",
        },
        false,
    )
    .unwrap();
    assert!(vault.root.join("ArchiveFolder/Outside.md").exists());

    // Restore original backup bytes -> next activation recovers and unlocks A and B.
    fs::write(&backup0, &backup0_good).unwrap();
    let recovered = VaultContext::prepare_activation(vault.root.to_str().unwrap()).unwrap();
    assert!(!recovered
        .warnings()
        .iter()
        .any(|w| w.starts_with("recovery:relation-blocked:")));
    assert_eq!(fs::read(&a.row_path).unwrap(), a_pre);
    assert_eq!(fs::read(&b.row_path).unwrap(), b_pre);

    // Both A and B are writable again.
    for db in [&a, &b] {
        create_database_row(
            &vault.root,
            &vault.watcher,
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: db.id.clone(),
                title: "Recovered Row".to_owned(),
                template: DatabaseRowTemplate::Empty,
                lane: None,
            },
        )
        .unwrap();
    }
}

#[test]
fn valid_journal_sharing_database_with_blocked_journal_is_not_restored() {
    let vault = TestVault::new();
    let a = vault.create_db("A");
    let b = vault.create_db("B");
    let c = vault.create_db("C");
    let (a_rel, _) = add_two_way_relation(&vault, &a, &b, "Bs", "As");
    let (c_rel, _) = add_two_way_relation(&vault, &c, &b, "BsFromC", "Cs");

    let op_ab = format!("rel-ab-{}", ulid::Ulid::generate());
    let PreparedValueJournal {
        backup0: backup0_ab,
        source_post: a_post,
        target_post: b_post_ab,
        ..
    } = prepare_relation_value_journal(&vault, &a, &b, &a_rel, &op_ab);
    let mut bad = fs::read(&backup0_ab).unwrap();
    bad[0] ^= 0xff;
    fs::write(&backup0_ab, bad).unwrap();

    // Create a second valid journal touching C and B (using B's current bytes as pre).
    let op_cb = format!("rel-cb-{}", ulid::Ulid::generate());
    let PreparedValueJournal {
        source_post: c_post,
        target_post: b_post_cb,
        ..
    } = prepare_relation_value_journal(&vault, &c, &b, &c_rel, &op_cb);
    assert_ne!(b_post_ab, b_post_cb);

    let prepared = VaultContext::prepare_activation(vault.root.to_str().unwrap()).unwrap();
    assert!(prepared
        .warnings()
        .iter()
        .any(|w| w == &format!("recovery:relation-blocked:{op_ab}")));
    assert!(prepared
        .warnings()
        .iter()
        .any(|w| w == &format!("recovery:relation-blocked:{op_cb}")));

    // Neither journal was restored.
    assert_eq!(fs::read(&a.row_path).unwrap(), a_post);
    assert_eq!(fs::read(&c.row_path).unwrap(), c_post);
    assert_eq!(fs::read(&b.row_path).unwrap(), b_post_cb);
}

#[test]
fn blocked_relation_schema_journal_for_a_and_b_keeps_c_writable_and_recovers_later() {
    let vault = TestVault::new();
    let a = vault.create_db("A");
    let b = vault.create_db("B");
    let c = vault.create_db("C");
    let (a_rel, b_rel) = add_two_way_relation(&vault, &a, &b, "Bs", "As");
    let (c_rel, _) = add_two_way_relation(&vault, &c, &c, "SelfRef", "SelfBack");
    let outside_note = vault.root.join("Outside.md");
    fs::write(&outside_note, "# Outside\n").unwrap();
    fs::create_dir_all(vault.root.join("ArchiveFolder")).unwrap();

    let op_id = format!("schema-ab-{}", ulid::Ulid::generate());
    let schema_root = vault.root.join(".amby/recovery/database_relation_schemas");
    let backup_dir = schema_root.join(&op_id);
    fs::create_dir_all(&backup_dir).unwrap();

    let a_pre = fs::read(&a.manifest_path).unwrap();
    let b_pre = fs::read(&b.manifest_path).unwrap();
    let a_post = {
        let mut s = String::from_utf8(a_pre.clone()).unwrap();
        s.push(' ');
        s.into_bytes()
    };
    let b_post = {
        let mut s = String::from_utf8(b_pre.clone()).unwrap();
        s.push(' ');
        s.into_bytes()
    };
    let a_rel_path = rel_string(&vault.root, &a.manifest_path);
    let b_rel_path = rel_string(&vault.root, &b.manifest_path);
    let request_struct = CreateDatabasePropertyRequest {
        expected_generation: 1,
        database_id: a.id.clone(),
        expected_manifest_revision: raw_revision(&a_pre),
        name: "PendingRel".to_owned(),
        property_type: "relation".to_owned(),
        relation_target_database_id: Some(b.id.clone()),
        relation_two_way: Some(true),
        relation_inverse_property_name: Some("PendingInv".to_owned()),
        expected_target_manifest_revision: Some(raw_revision(&b_pre)),
        operation_id: Some(op_id.clone()),
        ..Default::default()
    };
    let request = serde_json::to_value(&request_struct).unwrap();
    let mut semantic = request.clone();
    semantic
        .as_object_mut()
        .unwrap()
        .remove("expectedGeneration");
    let request_revision = raw_revision(&serde_json::to_vec(&semantic).unwrap());
    let pending_prop_id = ulid::Ulid::generate().to_string();
    let pending_inv_id = ulid::Ulid::generate().to_string();
    let result_json = json!({
        "databaseId": a.id,
        "propertyId": pending_prop_id,
        "name": "PendingRel",
        "propertyType": "relation",
        "manifestRevision": raw_revision(&a_post),
        "operationId": op_id,
        "inversePropertyId": pending_inv_id,
        "manifestRevisions": [
            { "databaseId": a.id, "revision": raw_revision(&a_post) },
            { "databaseId": b.id, "revision": raw_revision(&b_post) }
        ],
        "warnings": []
    });
    let journal = json!({
        "format": "amby-relation-schema-recovery",
        "formatVersion": 1,
        "operationId": op_id,
        "requestRevision": request_revision,
        "request": request,
        "status": "inProgress",
        "steps": [
            {
                "databaseId": a.id,
                "manifestPath": a_rel_path,
                "backupPath": format!(".amby/recovery/database_relation_schemas/{op_id}/0.bin"),
                "originalRevision": raw_revision(&a_pre),
                "targetRevision": raw_revision(&a_post),
                "status": "applied",
            },
            {
                "databaseId": b.id,
                "manifestPath": b_rel_path,
                "backupPath": format!(".amby/recovery/database_relation_schemas/{op_id}/1.bin"),
                "originalRevision": raw_revision(&b_pre),
                "targetRevision": raw_revision(&b_post),
                "status": "applied",
            }
        ],
        "result": result_json
    });
    let journal_path = schema_root.join(format!("{op_id}.json"));
    let journal_bytes = serde_json::to_vec_pretty(&journal).unwrap();
    fs::write(&journal_path, &journal_bytes).unwrap();
    let backup0 = backup_dir.join("0.bin");
    let backup1 = backup_dir.join("1.bin");
    let mut bad_backup = a_pre.clone();
    bad_backup[0] ^= 0xff;
    fs::write(&backup0, &bad_backup).unwrap();
    fs::write(&backup1, &b_pre).unwrap();
    fs::write(&a.manifest_path, &a_post).unwrap();
    fs::write(&b.manifest_path, &b_post).unwrap();

    // Activation succeeds and blocks only A and B.
    let prepared = VaultContext::prepare_activation(vault.root.to_str().unwrap()).unwrap();
    assert!(prepared
        .warnings()
        .iter()
        .any(|w| w == &format!("recovery:relation-schema-blocked:{op_id}")));
    assert_eq!(fs::read(&journal_path).unwrap(), journal_bytes);
    assert_eq!(fs::read(&backup0).unwrap(), bad_backup);
    assert_eq!(fs::read(&backup1).unwrap(), b_pre);

    // Every write family is refused for A and B.
    for (db, rel_id) in [(&a, &a_rel), (&b, &b_rel)] {
        let value_err = apply_value_batch_typed(
            &vault.root,
            &vault.watcher,
            &DatabaseValueBatchRequest {
                expected_generation: 1,
                operation_id: format!("batch-{}", ulid::Ulid::generate()),
                database_id: db.id.clone(),
                cells: vec![DatabaseValueMutation {
                    note_id: db.row_id.clone(),
                    property_id: db.text_property_id.clone(),
                    expected_revision: vault.row_revision(db),
                    value_json: Some("\"blocked\"".to_owned()),
                }],
            },
            None,
        )
        .unwrap_err();
        assert_recovery_required(value_err);

        let row_err = create_database_row(
            &vault.root,
            &vault.watcher,
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: db.id.clone(),
                title: "ShouldFail".to_owned(),
                template: DatabaseRowTemplate::Empty,
                lane: None,
            },
        )
        .unwrap_err();
        assert_eq!(row_err.reason, FailureReason::RecoveryRequired);

        let rel_err = update_database_relation_value(
            &vault.root,
            &vault.watcher,
            &UpdateDatabaseRelationValueRequest {
                expected_generation: 1,
                operation_id: format!("rel-try-{}", ulid::Ulid::generate()),
                expected_revision: vault.row_revision(db),
                database_id: db.id.clone(),
                note_id: db.row_id.clone(),
                property_id: rel_id.clone(),
                target_note_ids: Vec::new(),
            },
            None,
        )
        .unwrap_err();
        assert_eq!(rel_err.reason, FailureReason::RecoveryRequired);

        let schema_err = create_database_property(
            &vault.root,
            &vault.watcher,
            &CreateDatabasePropertyRequest {
                expected_generation: 1,
                database_id: db.id.clone(),
                expected_manifest_revision: vault.manifest_revision(db),
                name: "Extra".to_owned(),
                property_type: "text".to_owned(),
                ..Default::default()
            },
        )
        .unwrap_err();
        assert_eq!(schema_err.reason, FailureReason::RecoveryRequired);

        let view_err = create_view(
            &vault.root,
            &vault.watcher,
            &CreateDatabaseViewRequest {
                expected_generation: 1,
                database_id: db.id.clone(),
                expected_manifest_revision: vault.manifest_revision(db),
                name: "Blocked View".to_owned(),
                layout: "table".to_owned(),
            },
        )
        .unwrap_err();
        assert_eq!(view_err.reason, FailureReason::RecoveryRequired);
    }

    // C remains writable.
    create_database_row(
        &vault.root,
        &vault.watcher,
        &CreateDatabaseRowRequest {
            expected_generation: 1,
            database_id: c.id.clone(),
            title: "C OK".to_owned(),
            template: DatabaseRowTemplate::Empty,
            lane: None,
        },
    )
    .unwrap();
    update_database_relation_value(
        &vault.root,
        &vault.watcher,
        &UpdateDatabaseRelationValueRequest {
            expected_generation: 1,
            operation_id: format!("rel-c-{}", ulid::Ulid::generate()),
            expected_revision: vault.row_revision(&c),
            database_id: c.id.clone(),
            note_id: c.row_id.clone(),
            property_id: c_rel,
            target_note_ids: Vec::new(),
        },
        None,
    )
    .unwrap();

    // Moving A's row note is refused; moving outside note works.
    let move_a_err = structural::execute(
        &vault.root,
        Operation::Move {
            path: &rel_string(&vault.root, &a.row_path),
            folder: "ArchiveFolder",
        },
        false,
    );
    assert!(matches!(move_a_err, Err("recoveryRequired")));
    structural::execute(
        &vault.root,
        Operation::Move {
            path: "Outside.md",
            folder: "ArchiveFolder",
        },
        false,
    )
    .unwrap();

    // Put backup bytes back -> next activation recovers and unlocks A and B.
    fs::write(&backup0, &a_pre).unwrap();
    let recovered = VaultContext::prepare_activation(vault.root.to_str().unwrap()).unwrap();
    assert!(!recovered
        .warnings()
        .iter()
        .any(|w| w.starts_with("recovery:relation-schema-blocked:")));
    assert_eq!(fs::read(&a.manifest_path).unwrap(), a_pre);
    assert_eq!(fs::read(&b.manifest_path).unwrap(), b_pre);

    for db in [&a, &b] {
        create_database_row(
            &vault.root,
            &vault.watcher,
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: db.id.clone(),
                title: "Recovered Row".to_owned(),
                template: DatabaseRowTemplate::Empty,
                lane: None,
            },
        )
        .unwrap();
    }
    let _ = a.container;
}

#[test]
fn unreadable_journal_allows_moving_outside_note_and_refuses_row_note() {
    let vault = TestVault::new();
    let db = vault.create_db("Alpha");
    let plain_note = vault.root.join("Outside.md");
    fs::write(&plain_note, "# Outside\n").unwrap();
    fs::create_dir_all(vault.root.join("Dest")).unwrap();

    let recovery_root = vault.root.join(".amby/recovery/database_relations");
    fs::create_dir_all(&recovery_root).unwrap();
    fs::write(recovery_root.join("broken.json"), b"{ not json").unwrap();

    let move_row_err = structural::execute(
        &vault.root,
        Operation::Move {
            path: &rel_string(&vault.root, &db.row_path),
            folder: "Dest",
        },
        false,
    );
    assert!(matches!(move_row_err, Err("recoveryRequired")));
    assert!(db.row_path.exists());

    structural::execute(
        &vault.root,
        Operation::Move {
            path: "Outside.md",
            folder: "Dest",
        },
        false,
    )
    .unwrap();
    assert!(vault.root.join("Dest/Outside.md").exists());
}

#[test]
fn schema_restore_is_skipped_when_value_restore_fails_on_same_database() {
    let vault = TestVault::new();
    let a = vault.create_db("A");
    let b = vault.create_db("B");
    let (a_rel, _) = add_two_way_relation(&vault, &a, &b, "Bs", "As");

    // 1. Valid pending Relation value journal on A <-> B (modifies row notes).
    let value_op_id = format!("rel-val-{}", ulid::Ulid::generate());
    let _value_journal = prepare_relation_value_journal(&vault, &a, &b, &a_rel, &value_op_id);

    // 2. Valid pending Relation schema journal on A <-> B (modifies manifests).
    let schema_op_id = format!("schema-ab-{}", ulid::Ulid::generate());
    let schema_root = vault.root.join(".amby/recovery/database_relation_schemas");
    let backup_dir = schema_root.join(&schema_op_id);
    fs::create_dir_all(&backup_dir).unwrap();

    let a_pre = fs::read(&a.manifest_path).unwrap();
    let b_pre = fs::read(&b.manifest_path).unwrap();
    let a_post = {
        let mut s = String::from_utf8(a_pre.clone()).unwrap();
        s.push(' ');
        s.into_bytes()
    };
    let b_post = {
        let mut s = String::from_utf8(b_pre.clone()).unwrap();
        s.push(' ');
        s.into_bytes()
    };
    let request_struct = CreateDatabasePropertyRequest {
        expected_generation: 1,
        database_id: a.id.clone(),
        expected_manifest_revision: raw_revision(&a_pre),
        name: "PendingRel".to_owned(),
        property_type: "relation".to_owned(),
        relation_target_database_id: Some(b.id.clone()),
        relation_two_way: Some(true),
        relation_inverse_property_name: Some("PendingInv".to_owned()),
        expected_target_manifest_revision: Some(raw_revision(&b_pre)),
        operation_id: Some(schema_op_id.clone()),
        ..Default::default()
    };
    let request = serde_json::to_value(&request_struct).unwrap();
    let mut semantic = request.clone();
    semantic
        .as_object_mut()
        .unwrap()
        .remove("expectedGeneration");
    let request_revision = raw_revision(&serde_json::to_vec(&semantic).unwrap());
    let journal = json!({
        "format": "amby-relation-schema-recovery",
        "formatVersion": 1,
        "operationId": schema_op_id,
        "requestRevision": request_revision,
        "request": request,
        "status": "inProgress",
        "steps": [
            {
                "databaseId": a.id,
                "manifestPath": rel_string(&vault.root, &a.manifest_path),
                "backupPath": format!(".amby/recovery/database_relation_schemas/{schema_op_id}/0.bin"),
                "originalRevision": raw_revision(&a_pre),
                "targetRevision": raw_revision(&a_post),
                "status": "applied",
            },
            {
                "databaseId": b.id,
                "manifestPath": rel_string(&vault.root, &b.manifest_path),
                "backupPath": format!(".amby/recovery/database_relation_schemas/{schema_op_id}/1.bin"),
                "originalRevision": raw_revision(&b_pre),
                "targetRevision": raw_revision(&b_post),
                "status": "applied",
            }
        ],
        "result": {
            "databaseId": a.id,
            "propertyId": ulid::Ulid::generate().to_string(),
            "name": "PendingRel",
            "propertyType": "relation",
            "manifestRevision": raw_revision(&a_post),
            "operationId": schema_op_id,
            "inversePropertyId": ulid::Ulid::generate().to_string(),
            "manifestRevisions": [
                { "databaseId": a.id, "revision": raw_revision(&a_post) },
                { "databaseId": b.id, "revision": raw_revision(&b_post) }
            ],
            "warnings": []
        }
    });
    fs::write(
        schema_root.join(format!("{schema_op_id}.json")),
        serde_json::to_vec_pretty(&journal).unwrap(),
    )
    .unwrap();
    fs::write(backup_dir.join("0.bin"), &a_pre).unwrap();
    fs::write(backup_dir.join("1.bin"), &b_pre).unwrap();
    fs::write(&a.manifest_path, &a_post).unwrap();
    fs::write(&b.manifest_path, &b_post).unwrap();

    // Both journals pass preflight cleanly.
    let (pending_values, blocked_values) =
        relation_recovery::prepare_pending_relations(&vault.root);
    assert!(blocked_values.is_empty());
    assert_eq!(pending_values.len(), 1);
    let (pending_schemas, blocked_schemas) =
        crate::database::relation_schema_recovery::prepare_pending_relation_schemas(&vault.root);
    assert!(blocked_schemas.is_empty());
    assert_eq!(pending_schemas.len(), 1);

    // Replace the value restore target note with a directory so restore fails part-way.
    fs::remove_file(&a.row_path).unwrap();
    fs::create_dir(&a.row_path).unwrap();

    let mut blocked_scope = crate::database::recovery_scope::BlockedDatabaseScope::default();
    let (val_restored, val_blocked) =
        relation_recovery::restore_prepared_relations(pending_values, &mut blocked_scope);
    assert_eq!(val_restored, 0);
    assert_eq!(val_blocked.len(), 1);
    assert_eq!(val_blocked[0].operation_id, value_op_id);

    let (schema_restored, schema_blocked) =
        crate::database::relation_schema_recovery::restore_prepared_relation_schemas(
            pending_schemas,
            &mut blocked_scope,
        );
    assert_eq!(schema_restored, 0);
    assert_eq!(schema_blocked.len(), 1);
    assert_eq!(schema_blocked[0].operation_id, schema_op_id);

    // Schema manifests were NOT restored because A and B were added to blocked_scope.
    assert_eq!(fs::read(&a.manifest_path).unwrap(), a_post);
    assert_eq!(fs::read(&b.manifest_path).unwrap(), b_post);
}

// ---------------------------------------------------------------------------
// Value-batch journals share the per-database scope (card 11).
// ---------------------------------------------------------------------------

/// Publishes a value-batch recovery point for the row of `db` and abandons it, as a crash after
/// the journal was published would: the note is untouched and the journal is `inProgress`.
fn leave_pending_value_batch(vault: &TestVault, db: &DbFixture, operation_id: &str) {
    let original = fs::read(&db.row_path).unwrap();
    let planned = vec![(
        db.row_path.clone(),
        b"never written".to_vec(),
        original,
        db.row_id.clone(),
    )];
    let recovery = BatchRecovery::publish(
        &vault.root,
        operation_id,
        &db.id,
        "rev".to_owned(),
        &planned,
    )
    .unwrap();
    drop(recovery);
}

fn batch_root(vault: &TestVault) -> PathBuf {
    vault.root.join(".amby/recovery/database_batches")
}

fn only(ids: &[&str]) -> BlockedDatabaseScope {
    BlockedDatabaseScope::Databases(ids.iter().map(|id| (*id).to_owned()).collect())
}

fn new_row(vault: &TestVault, db: &DbFixture) -> Result<(), crate::database::failure::Refusal> {
    create_database_row(
        &vault.root,
        &vault.watcher,
        &CreateDatabaseRowRequest {
            expected_generation: 1,
            database_id: db.id.clone(),
            title: "Another".to_owned(),
            template: DatabaseRowTemplate::Empty,
            lane: None,
        },
    )
    .map(|_| ())
}

#[test]
fn a_pending_value_batch_holds_only_its_own_database_read_only() {
    let vault = TestVault::new();
    let a = vault.create_db("Alpha");
    let b = vault.create_db("Beta");
    assert!(blocked_scope(&vault.root).is_empty());

    leave_pending_value_batch(&vault, &a, "stuck-batch");

    assert_eq!(blocked_scope(&vault.root), only(&[&a.id]));
    assert_eq!(
        ensure_databases_writable(&vault.root, &[&a.id])
            .unwrap_err()
            .reason,
        FailureReason::RecoveryRequired
    );
    assert!(ensure_databases_writable(&vault.root, &[&b.id]).is_ok());
    assert_eq!(
        ensure_databases_writable(&vault.root, &[&b.id, &a.id])
            .unwrap_err()
            .reason,
        FailureReason::RecoveryRequired
    );
    assert!(ensure_all_databases_writable(&vault.root).is_err());
    assert_eq!(
        new_row(&vault, &a).unwrap_err().reason,
        FailureReason::RecoveryRequired
    );
    new_row(&vault, &b).unwrap();
}

#[test]
fn an_unreadable_value_batch_journal_holds_every_database_read_only() {
    let vault = TestVault::new();
    let a = vault.create_db("Alpha");
    let b = vault.create_db("Beta");
    fs::create_dir_all(batch_root(&vault)).unwrap();
    let corrupt = batch_root(&vault).join("corrupt-batch.json");
    fs::write(&corrupt, b"{ not json").unwrap();

    assert_eq!(blocked_scope(&vault.root), BlockedDatabaseScope::All);
    for db in [&a, &b] {
        assert_eq!(
            ensure_databases_writable(&vault.root, &[&db.id])
                .unwrap_err()
                .reason,
            FailureReason::RecoveryRequired
        );
    }
    // The evidence is untouched, and a note outside every database stays writable.
    assert_eq!(fs::read(&corrupt).unwrap(), b"{ not json");
    assert!(structural::ensure_clean_for_text_edit(&vault.root).is_ok());
}

#[test]
fn finished_rolled_back_and_quarantined_value_batches_block_nothing() {
    let vault = TestVault::new();
    let a = vault.create_db("Alpha");

    // Completed: a normal batch.
    apply_value_batch_typed(
        &vault.root,
        &vault.watcher,
        &DatabaseValueBatchRequest {
            expected_generation: 1,
            operation_id: "done-batch".to_owned(),
            database_id: a.id.clone(),
            cells: vec![DatabaseValueMutation {
                note_id: a.row_id.clone(),
                property_id: a.text_property_id.clone(),
                expected_revision: vault.row_revision(&a),
                value_json: Some(r#"{"type":"text","value":"updated"}"#.to_owned()),
            }],
        },
        None,
    )
    .unwrap();
    assert!(blocked_scope(&vault.root).is_empty());

    // Rolled back.
    leave_pending_value_batch(&vault, &a, "rolled-batch");
    let path = batch_root(&vault).join("rolled-batch.json");
    let journal = read_batch_journal(&path).unwrap();
    rollback_batch_journal(&vault.root, &path, journal).unwrap();
    assert!(blocked_scope(&vault.root).is_empty());

    // Quarantined: evidence kept under quarantine/, never applied, no longer blocking.
    leave_pending_value_batch(&vault, &a, "parked-batch");
    assert!(!blocked_scope(&vault.root).is_empty());
    quarantine_batch_journal(
        &batch_root(&vault),
        &batch_root(&vault).join("parked-batch.json"),
    )
    .unwrap();
    assert!(blocked_scope(&vault.root).is_empty());
    assert!(batch_root(&vault)
        .join("quarantine/parked-batch.json")
        .is_file());
    new_row(&vault, &a).unwrap();
}

#[test]
fn structural_commands_refuse_the_database_with_a_pending_value_batch_only() {
    let vault = TestVault::new();
    let a = vault.create_db("Alpha");
    let b = vault.create_db("Beta");
    assert!(StructuralGuard::load(&vault.root).is_none());
    leave_pending_value_batch(&vault, &a, "stuck-batch");

    let guard = StructuralGuard::load(&vault.root).expect("a pending batch blocks something");
    assert!(guard.blocks_path(&a.row_path));
    assert!(guard.blocks_path(&a.container));
    assert!(!guard.blocks_path(&b.row_path));
    assert!(!guard.blocks_path(&b.container));
}

#[test]
fn a_scoped_tool_batch_is_refused_while_its_database_has_a_pending_batch() {
    let vault = TestVault::new();
    let a = vault.create_db("Alpha");
    let b = vault.create_db("Beta");
    leave_pending_value_batch(&vault, &a, "stuck-batch");
    let request = |db: &DbFixture, operation_id: &str| DatabaseValueBatchRequest {
        expected_generation: 1,
        operation_id: operation_id.to_owned(),
        database_id: db.id.clone(),
        cells: vec![DatabaseValueMutation {
            note_id: db.row_id.clone(),
            property_id: db.text_property_id.clone(),
            expected_revision: vault.row_revision(db),
            value_json: Some(r#"{"type":"text","value":"tool"}"#.to_owned()),
        }],
    };
    let refused = crate::database::mutations::apply_scoped_value_batch(
        &vault.root,
        &vault.watcher,
        &request(&a, "tool-a"),
    )
    .unwrap_err();
    assert_recovery_required(refused);
    // A scoped call never heals: the journal is still pending.
    assert_eq!(
        read_batch_journal(&batch_root(&vault).join("stuck-batch.json"))
            .unwrap()
            .status,
        "inProgress"
    );
    crate::database::mutations::apply_scoped_value_batch(
        &vault.root,
        &vault.watcher,
        &request(&b, "tool-b"),
    )
    .unwrap();
}

#[test]
fn a_desktop_batch_rolls_back_a_stale_journal_of_its_database_and_goes_on() {
    let vault = TestVault::new();
    let a = vault.create_db("Alpha");
    leave_pending_value_batch(&vault, &a, "stuck-batch");
    let before = fs::read(&a.row_path).unwrap();

    apply_value_batch_typed(
        &vault.root,
        &vault.watcher,
        &DatabaseValueBatchRequest {
            expected_generation: 1,
            operation_id: "next-batch".to_owned(),
            database_id: a.id.clone(),
            cells: vec![DatabaseValueMutation {
                note_id: a.row_id.clone(),
                property_id: a.text_property_id.clone(),
                expected_revision: raw_revision(&before),
                value_json: Some(r#"{"type":"text","value":"next"}"#.to_owned()),
            }],
        },
        None,
    )
    .unwrap();

    assert_eq!(
        read_batch_journal(&batch_root(&vault).join("stuck-batch.json"))
            .unwrap()
            .status,
        "rolledBack"
    );
    assert!(blocked_scope(&vault.root).is_empty());
    assert!(fs::read_to_string(&a.row_path).unwrap().contains("next"));
}

#[test]
fn activation_clears_the_scope_of_pending_and_unreadable_value_batches() {
    let vault = TestVault::new();
    let a = vault.create_db("Alpha");
    leave_pending_value_batch(&vault, &a, "stuck-batch");
    let corrupt = batch_root(&vault).join("corrupt-batch.json");
    fs::write(&corrupt, b"{ not json").unwrap();
    assert_eq!(blocked_scope(&vault.root), BlockedDatabaseScope::All);
    let note = fs::read(&a.row_path).unwrap();

    let prepared = VaultContext::prepare_activation(vault.root.to_str().unwrap()).unwrap();

    // The readable journal rolled back (the note was never written), the unreadable one is
    // quarantined byte for byte, and the user is told about it.
    assert!(blocked_scope(&vault.root).is_empty());
    assert_eq!(fs::read(&a.row_path).unwrap(), note);
    assert_eq!(
        fs::read(batch_root(&vault).join("quarantine/corrupt-batch.json")).unwrap(),
        b"{ not json"
    );
    assert!(prepared
        .warnings()
        .iter()
        .any(|warning| warning.starts_with("recovery:batch:corrupt-batch.json")));
    new_row(&vault, &a).unwrap();
}

#[test]
fn a_pending_batch_holds_a_database_only_for_records_that_lie_in_it() {
    let vault = TestVault::new();
    let a = vault.create_db("Alpha");
    // A journal that names Alpha but whose one record is a loose note outside every database:
    // nothing of Alpha is at risk, yet the files it names stay held for structural commands.
    let loose = vault.root.join("Loose.md");
    fs::write(&loose, b"before").unwrap();
    fs::write(vault.root.join("Backup.md"), b"before").unwrap();
    fs::create_dir_all(batch_root(&vault)).unwrap();
    let journal = json!({
        "format": "amby-database-recovery", "formatVersion": 1,
        "operationId": "elsewhere", "databaseId": a.id, "requestRevision": "rev",
        "status": "inProgress",
        "steps": [{
            "recordPath": "Loose.md", "backupPath": "Backup.md", "status": "planned",
            "originalRevision": raw_revision(b"before"),
            "targetRevision": raw_revision(b"after"),
        }],
        "result": null,
    });
    fs::write(
        batch_root(&vault).join("elsewhere.json"),
        serde_json::to_vec(&journal).unwrap(),
    )
    .unwrap();

    assert!(blocked_scope(&vault.root).is_empty());
    assert!(ensure_databases_writable(&vault.root, &[&a.id]).is_ok());
    let guard = StructuralGuard::load(&vault.root).expect("the named files are held");
    assert!(guard.blocks_path(&loose));
    assert!(!guard.blocks_path(&a.row_path));
}

#[test]
fn a_stuck_journal_does_not_keep_another_databases_healable_journal_pending() {
    let vault = TestVault::new();
    let a = vault.create_db("Alpha");
    let b = vault.create_db("Beta");
    // "a-stuck" sorts first and cannot be rolled back: its note changed after the crash.
    leave_pending_value_batch(&vault, &a, "a-stuck");
    fs::write(&a.row_path, b"edited after the crash").unwrap();
    leave_pending_value_batch(&vault, &b, "b-healable");
    let stuck_journal = fs::read(batch_root(&vault).join("a-stuck.json")).unwrap();
    let stuck_backup = fs::read(
        batch_root(&vault)
            .join("a-stuck")
            .join(format!("{}.md", a.row_id)),
    )
    .unwrap();
    assert_eq!(blocked_scope(&vault.root), only(&[&a.id, &b.id]));

    apply_value_batch_typed(
        &vault.root,
        &vault.watcher,
        &DatabaseValueBatchRequest {
            expected_generation: 1,
            operation_id: "desktop-b".to_owned(),
            database_id: b.id.clone(),
            cells: vec![DatabaseValueMutation {
                note_id: b.row_id.clone(),
                property_id: b.text_property_id.clone(),
                expected_revision: vault.row_revision(&b),
                value_json: Some(r#"{"type":"text","value":"b"}"#.to_owned()),
            }],
        },
        None,
    )
    .unwrap();

    // B went on; A is still held with its journal and backup untouched.
    assert_eq!(blocked_scope(&vault.root), only(&[&a.id]));
    assert_eq!(
        read_batch_journal(&batch_root(&vault).join("b-healable.json"))
            .unwrap()
            .status,
        "rolledBack"
    );
    assert_eq!(
        fs::read(batch_root(&vault).join("a-stuck.json")).unwrap(),
        stuck_journal
    );
    assert_eq!(
        fs::read(
            batch_root(&vault)
                .join("a-stuck")
                .join(format!("{}.md", a.row_id))
        )
        .unwrap(),
        stuck_backup
    );
    assert_eq!(fs::read(&a.row_path).unwrap(), b"edited after the crash");
    assert_eq!(
        ensure_databases_writable(&vault.root, &[&a.id])
            .unwrap_err()
            .reason,
        FailureReason::RecoveryRequired
    );
}

#[test]
fn a_pending_value_batch_with_unsafe_step_paths_fails_closed_for_all_databases() {
    let vault = TestVault::new();
    let a = vault.create_db("Alpha");
    let b = vault.create_db("Beta");
    fs::create_dir_all(batch_root(&vault)).unwrap();
    let container_name = a
        .container
        .file_name()
        .unwrap()
        .to_string_lossy()
        .into_owned();
    let journal = json!({
        "format": "amby-database-recovery", "formatVersion": 1,
        "operationId": "traversal", "databaseId": a.id, "requestRevision": "rev",
        "status": "inProgress",
        "steps": [{
            "recordPath": format!("{container_name}/../other.md"),
            "backupPath": "Backup.md",
            "status": "planned",
            "originalRevision": raw_revision(b"before"),
            "targetRevision": raw_revision(b"after"),
        }],
        "result": null,
    });
    fs::write(
        batch_root(&vault).join("traversal.json"),
        serde_json::to_vec(&journal).unwrap(),
    )
    .unwrap();

    assert_eq!(blocked_scope(&vault.root), BlockedDatabaseScope::All);
    for db in [&a, &b] {
        assert_eq!(
            ensure_databases_writable(&vault.root, &[&db.id])
                .unwrap_err()
                .reason,
            FailureReason::RecoveryRequired
        );
    }
}

/// Leaves an `inProgress` journal whose note was ALREADY written to `target_revision`,
/// matching a confirmed batch where both finalization and quarantine failed.
fn leave_unfinalized_confirmed_batch(
    vault: &TestVault,
    db: &DbFixture,
    operation_id: &str,
) -> Vec<u8> {
    let original = fs::read(&db.row_path).unwrap();
    let updated_text = format!(
        "{}\nconfirmed: true\n",
        String::from_utf8(original.clone()).unwrap()
    );
    let updated = updated_text.into_bytes();
    assert_ne!(updated, original, "fixture must modify the row bytes");
    let backup_dir = batch_root(vault).join(operation_id);
    fs::create_dir_all(&backup_dir).unwrap();
    let backup_file = backup_dir.join(format!("{}.md", db.row_id));
    fs::write(&backup_file, &original).unwrap();
    fs::write(&db.row_path, &updated).unwrap();
    let journal = json!({
        "format": "amby-database-recovery",
        "formatVersion": 1,
        "operationId": operation_id,
        "databaseId": db.id,
        "requestRevision": "rev",
        "status": "inProgress",
        "steps": [{
            "recordPath": db.row_path.strip_prefix(&vault.root).unwrap().to_string_lossy().replace('\\', "/"),
            "backupPath": backup_file.strip_prefix(&vault.root).unwrap().to_string_lossy().replace('\\', "/"),
            "originalRevision": raw_revision(&original),
            "targetRevision": raw_revision(&updated),
            "status": "planned",
        }],
        "result": null,
    });
    fs::write(
        batch_root(vault).join(format!("{operation_id}.json")),
        serde_json::to_vec(&journal).unwrap(),
    )
    .unwrap();
    updated
}

#[test]
fn an_unrelated_desktop_batch_never_rolls_back_another_databases_unfinalized_journal() {
    let vault = TestVault::new();
    let a = vault.create_db("Alpha");
    let b = vault.create_db("Beta");
    let a_confirmed = leave_unfinalized_confirmed_batch(&vault, &a, "confirmed-a");
    let a_journal_before = fs::read(batch_root(&vault).join("confirmed-a.json")).unwrap();

    // 1. Failing batch on Beta (stale revision).
    let failing = apply_value_batch_typed(
        &vault.root,
        &vault.watcher,
        &DatabaseValueBatchRequest {
            expected_generation: 1,
            operation_id: "fail-b".to_owned(),
            database_id: b.id.clone(),
            cells: vec![DatabaseValueMutation {
                note_id: b.row_id.clone(),
                property_id: b.text_property_id.clone(),
                expected_revision: "0".repeat(64),
                value_json: Some(r#"{"type":"text","value":"b"}"#.to_owned()),
            }],
        },
        None,
    );
    assert!(matches!(
        failing,
        Err(ValueBatchError::RevisionConflict { .. })
    ));
    assert_eq!(fs::read(&a.row_path).unwrap(), a_confirmed);
    assert_eq!(
        fs::read(batch_root(&vault).join("confirmed-a.json")).unwrap(),
        a_journal_before
    );

    // 2. Succeeding batch on Beta.
    apply_value_batch_typed(
        &vault.root,
        &vault.watcher,
        &DatabaseValueBatchRequest {
            expected_generation: 1,
            operation_id: "ok-b".to_owned(),
            database_id: b.id.clone(),
            cells: vec![DatabaseValueMutation {
                note_id: b.row_id.clone(),
                property_id: b.text_property_id.clone(),
                expected_revision: vault.row_revision(&b),
                value_json: Some(r#"{"type":"text","value":"b"}"#.to_owned()),
            }],
        },
        None,
    )
    .unwrap();
    assert_eq!(fs::read(&a.row_path).unwrap(), a_confirmed);
    assert_eq!(
        fs::read(batch_root(&vault).join("confirmed-a.json")).unwrap(),
        a_journal_before
    );
    assert_eq!(blocked_scope(&vault.root), only(&[&a.id]));
}

#[test]
fn a_failing_desktop_batch_on_same_database_never_rolls_back_its_unfinalized_journal() {
    let vault = TestVault::new();
    let a = vault.create_db("Alpha");
    let a_confirmed = leave_unfinalized_confirmed_batch(&vault, &a, "confirmed-a");
    let a_journal_before = fs::read(batch_root(&vault).join("confirmed-a.json")).unwrap();

    let failing = apply_value_batch_typed(
        &vault.root,
        &vault.watcher,
        &DatabaseValueBatchRequest {
            expected_generation: 1,
            operation_id: "fail-a".to_owned(),
            database_id: a.id.clone(),
            cells: vec![DatabaseValueMutation {
                note_id: a.row_id.clone(),
                property_id: a.text_property_id.clone(),
                expected_revision: "0".repeat(64),
                value_json: Some(r#"{"type":"text","value":"other"}"#.to_owned()),
            }],
        },
        None,
    );
    assert!(matches!(
        failing,
        Err(ValueBatchError::RevisionConflict { .. })
    ));
    assert_eq!(fs::read(&a.row_path).unwrap(), a_confirmed);
    assert_eq!(
        fs::read(batch_root(&vault).join("confirmed-a.json")).unwrap(),
        a_journal_before
    );
}

#[test]
fn same_database_stale_recovery_revalidates_before_backup_or_write() {
    let vault = TestVault::new();
    let a = vault.create_db("Alpha");
    let a_original = fs::read(&a.row_path).unwrap();
    let a_original_rev = raw_revision(&a_original);
    let a_confirmed = leave_unfinalized_confirmed_batch(&vault, &a, "confirmed-a");
    let a_confirmed_rev = raw_revision(&a_confirmed);
    assert_ne!(a_original_rev, a_confirmed_rev);

    // Valid desktop batch targeting the confirmed (pre-rollback) revision of Alpha.
    let err = apply_value_batch_typed(
        &vault.root,
        &vault.watcher,
        &DatabaseValueBatchRequest {
            expected_generation: 1,
            operation_id: "after-stale-a".to_owned(),
            database_id: a.id.clone(),
            cells: vec![DatabaseValueMutation {
                note_id: a.row_id.clone(),
                property_id: a.text_property_id.clone(),
                expected_revision: a_confirmed_rev,
                value_json: Some(r#"{"type":"text","value":"new-value"}"#.to_owned()),
            }],
        },
        None,
    )
    .unwrap_err();

    // Recovery reverted Alpha to its original bytes; revalidation must refuse before
    // publishing any backup or journal or writing stale bytes computed from `a_confirmed`.
    match err {
        ValueBatchError::RevisionConflict {
            note_id,
            actual_revision,
            path,
        } => {
            assert_eq!(note_id, a.row_id);
            assert_eq!(actual_revision, a_original_rev);
            assert_eq!(path, a.row_path);
        }
        other => panic!("expected RevisionConflict, got {other:?}"),
    }
    assert_eq!(
        read_batch_journal(&batch_root(&vault).join("confirmed-a.json"))
            .unwrap()
            .status,
        "rolledBack"
    );
    assert_eq!(fs::read(&a.row_path).unwrap(), a_original);
    assert!(!batch_root(&vault).join("after-stale-a.json").exists());
    assert!(!batch_root(&vault).join("after-stale-a").exists());

    // Retrying with the fresh post-rollback revision succeeds cleanly.
    apply_value_batch_typed(
        &vault.root,
        &vault.watcher,
        &DatabaseValueBatchRequest {
            expected_generation: 1,
            operation_id: "after-stale-a".to_owned(),
            database_id: a.id.clone(),
            cells: vec![DatabaseValueMutation {
                note_id: a.row_id.clone(),
                property_id: a.text_property_id.clone(),
                expected_revision: a_original_rev,
                value_json: Some(r#"{"type":"text","value":"new-value"}"#.to_owned()),
            }],
        },
        None,
    )
    .unwrap();
    let final_text = fs::read_to_string(&a.row_path).unwrap();
    assert!(final_text.contains("new-value"), "{final_text}");
    assert!(
        !final_text.contains("confirmed: true"),
        "stale preimage leaked into retry: {final_text}"
    );
}

#[test]
fn a_pending_value_batch_with_empty_steps_still_holds_its_database() {
    let vault = TestVault::new();
    let a = vault.create_db("Alpha");
    let b = vault.create_db("Beta");
    fs::create_dir_all(batch_root(&vault)).unwrap();
    let journal = json!({
        "format": "amby-database-recovery", "formatVersion": 1,
        "operationId": "empty-steps", "databaseId": a.id, "requestRevision": "rev",
        "status": "inProgress", "steps": [], "result": null,
    });
    fs::write(
        batch_root(&vault).join("empty-steps.json"),
        serde_json::to_vec(&journal).unwrap(),
    )
    .unwrap();
    assert_eq!(blocked_scope(&vault.root), only(&[&a.id]));
    assert!(ensure_databases_writable(&vault.root, &[&b.id]).is_ok());
}

#[cfg(unix)]
#[test]
fn an_own_journal_symlink_is_refused_with_recovery_required() {
    let vault = TestVault::new();
    let a = vault.create_db("Alpha");
    fs::create_dir_all(batch_root(&vault)).unwrap();
    let target = vault.root.join("completed-target.json");
    let journal = json!({
        "format": "amby-database-recovery", "formatVersion": 1,
        "operationId": "symlink-own", "databaseId": a.id, "requestRevision": "rev",
        "status": "completed", "steps": [], "result": null,
    });
    fs::write(&target, serde_json::to_vec(&journal).unwrap()).unwrap();
    std::os::unix::fs::symlink(&target, batch_root(&vault).join("symlink-own.json")).unwrap();

    let err = apply_value_batch_typed(
        &vault.root,
        &vault.watcher,
        &DatabaseValueBatchRequest {
            expected_generation: 1,
            operation_id: "symlink-own".to_owned(),
            database_id: a.id.clone(),
            cells: vec![DatabaseValueMutation {
                note_id: a.row_id.clone(),
                property_id: a.text_property_id.clone(),
                expected_revision: vault.row_revision(&a),
                value_json: Some(r#"{"type":"text","value":"x"}"#.to_owned()),
            }],
        },
        None,
    )
    .unwrap_err();
    let refusal = crate::database::failure::Refusal::from(err);
    assert_eq!(refusal.reason, FailureReason::RecoveryRequired);
    assert!(
        refusal.message.contains("symlink-own"),
        "expected operation-level refusal, got: {refusal}"
    );
}

#[test]
fn the_archive_list_names_the_held_databases_and_a_retry_restores_them_in_place() {
    use crate::recovery_issues::{self, RecoveryIssueKind};
    let vault = TestVault::new();
    let a = vault.create_db("A");
    let b = vault.create_db("B");
    vault.create_db("C");
    let (a_rel, _) = add_two_way_relation(&vault, &a, &b, "Bs", "As");
    let op_id = format!("rel-ab-{}", ulid::Ulid::generate());
    let journal = prepare_relation_value_journal(&vault, &a, &b, &a_rel, &op_id);
    let good = fs::read(&journal.backup0).unwrap();
    fs::write(&journal.backup0, b"damaged").unwrap();

    let issues = recovery_issues::retry(&vault.root).unwrap();
    assert_eq!(issues.len(), 1);
    assert_eq!(issues[0].kind, RecoveryIssueKind::Blocking);
    assert!(!issues[0].unreadable && !issues[0].all_databases);
    assert_eq!(issues[0].databases, ["A", "B"]);
    assert_eq!(fs::read(&a.row_path).unwrap(), journal.source_post);
    assert_eq!(fs::read(&journal.backup0).unwrap(), b"damaged");

    fs::write(&journal.backup0, good).unwrap();
    assert!(recovery_issues::retry(&vault.root).unwrap().is_empty());
    assert_eq!(fs::read(&a.row_path).unwrap(), journal.source_pre);
    assert_eq!(fs::read(&b.row_path).unwrap(), journal.target_pre);
    ensure_databases_writable(&vault.root, &[&a.id, &b.id]).unwrap();
}

/// One of the two Relation journal namespaces, for what both must answer alike.
struct JournalNamespace {
    root: &'static str,
    label: &'static str,
    namespace: RecoveryNamespace,
    /// Reads the journals and moves orphan backups aside; returns how many operations wait and
    /// what is blocked.
    prepare: fn(&Path) -> (usize, Vec<BlockedRecoveryJournal>),
    summary: fn(&Path) -> PendingJournalSummary,
    state: fn(&Path) -> JournalState,
}

fn journal_namespaces() -> [JournalNamespace; 2] {
    use crate::database::{relation_recovery, relation_schema_recovery};
    [
        JournalNamespace {
            root: ".amby/recovery/database_relations",
            label: "Relation recovery",
            namespace: RecoveryNamespace::Relation,
            prepare: |vault| {
                let (pending, blocked) = relation_recovery::prepare_pending_relations(vault);
                (pending.len(), blocked)
            },
            summary: relation_recovery::pending_summary,
            state: relation_recovery::journal_state,
        },
        JournalNamespace {
            root: ".amby/recovery/database_relation_schemas",
            label: "Relation schema recovery",
            namespace: RecoveryNamespace::RelationSchema,
            prepare: |vault| {
                let (pending, blocked) =
                    relation_schema_recovery::prepare_pending_relation_schemas(vault);
                (pending.len(), blocked)
            },
            summary: relation_schema_recovery::pending_summary,
            state: relation_schema_recovery::journal_state,
        },
    ]
}

#[test]
fn both_journal_namespaces_report_an_unreadable_journal_and_keep_it() {
    for family in journal_namespaces() {
        let vault = TestVault::new();
        let root = vault.root.join(family.root);
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("broken.json"), b"{ not json").unwrap();
        fs::write(root.join("notes.txt"), b"not a journal").unwrap();

        let (pending, blocked) = (family.prepare)(&vault.root);
        assert_eq!((pending, blocked.len()), (0, 1), "{}", family.label);
        assert_eq!(blocked[0].namespace, family.namespace);
        assert_eq!(blocked[0].operation_id, "broken");
        assert_eq!(blocked[0].scope, BlockedDatabaseScope::All);
        let start = format!("Invalid {} journal: ", family.label);
        assert!(
            blocked[0].detail.starts_with(&start),
            "{}",
            blocked[0].detail
        );
        let summary = (family.summary)(&vault.root);
        assert_eq!(summary.scope, BlockedDatabaseScope::All);
        assert!(summary.paths.is_empty());
        assert!(matches!(
            (family.state)(&root.join("broken.json")),
            JournalState::Unreadable
        ));
        assert_eq!(fs::read(root.join("broken.json")).unwrap(), b"{ not json");
        assert_eq!(fs::read(root.join("notes.txt")).unwrap(), b"not a journal");
    }
}

#[test]
fn both_journal_namespaces_move_only_backups_without_a_journal_aside() {
    for family in journal_namespaces() {
        let vault = TestVault::new();
        let root = vault.root.join(family.root);
        for dir in ["orphan", "broken", "quarantine/orphan"] {
            fs::create_dir_all(root.join(dir)).unwrap();
            fs::write(root.join(dir).join("0.bin"), dir).unwrap();
        }
        fs::write(root.join("broken.json"), b"{ not json").unwrap();

        (family.prepare)(&vault.root);
        assert!(!root.join("orphan").exists(), "{}", family.label);
        let read = |relative: &str| fs::read_to_string(root.join(relative)).unwrap();
        assert_eq!(read("quarantine/orphan-2/0.bin"), "orphan");
        assert_eq!(read("quarantine/orphan/0.bin"), "quarantine/orphan");
        assert_eq!(read("broken/0.bin"), "broken");
    }
}

#[test]
fn both_journal_namespaces_block_everything_when_their_folder_cannot_be_listed() {
    for family in journal_namespaces() {
        let vault = TestVault::new();
        let root = vault.root.join(family.root);
        fs::create_dir_all(root.parent().unwrap()).unwrap();
        fs::write(&root, b"a file in the place of the folder").unwrap();

        let (pending, blocked) = (family.prepare)(&vault.root);
        assert_eq!((pending, blocked.len()), (0, 1), "{}", family.label);
        assert_eq!(blocked[0].namespace, family.namespace);
        assert_eq!(blocked[0].operation_id, "unknown");
        assert_eq!(blocked[0].scope, BlockedDatabaseScope::All);
        // No journal can be in a file, so writes are not held back by it.
        assert!((family.summary)(&vault.root).scope.is_empty());
    }
}

#[cfg(unix)]
#[test]
fn both_journal_namespaces_refuse_links() {
    use std::os::unix::fs::symlink;
    for family in journal_namespaces() {
        let refusal = format!("Symlink in {} path", family.label);

        let vault = TestVault::new();
        let root = vault.root.join(family.root);
        fs::create_dir_all(&root).unwrap();
        let outside = vault.root.join("outside.json");
        fs::write(&outside, b"{}").unwrap();
        symlink(&outside, root.join("linked.json")).unwrap();
        let (pending, blocked) = (family.prepare)(&vault.root);
        assert_eq!((pending, blocked.len()), (0, 1), "{}", family.label);
        assert_eq!(blocked[0].operation_id, "linked");
        assert_eq!(blocked[0].scope, BlockedDatabaseScope::All);
        assert_eq!(blocked[0].detail, refusal);
        assert_eq!(
            (family.summary)(&vault.root).scope,
            BlockedDatabaseScope::All
        );
        assert!(matches!(
            (family.state)(&root.join("linked.json")),
            JournalState::Unreadable
        ));

        let vault = TestVault::new();
        let root = vault.root.join(family.root);
        fs::create_dir_all(root.parent().unwrap()).unwrap();
        let elsewhere = vault.root.join("Elsewhere");
        fs::create_dir_all(elsewhere.join("orphan")).unwrap();
        symlink(&elsewhere, &root).unwrap();
        let (pending, blocked) = (family.prepare)(&vault.root);
        assert_eq!((pending, blocked.len()), (0, 1), "{}", family.label);
        assert_eq!(blocked[0].operation_id, "unknown");
        assert_eq!(blocked[0].detail, refusal);
        assert_eq!(
            (family.summary)(&vault.root).scope,
            BlockedDatabaseScope::All
        );
        assert!(
            elsewhere.join("orphan").is_dir(),
            "nothing moves through a link"
        );
    }
}

const COMPANION: &[u8] = b"\x00\x05\x16\x07\x00\x02\x00\x00Mac OS X        \x00\x02";

/// macOS keeps the attributes of a file in `._<name>` on a disk without them (exFAT, FAT).
fn add_companions(dir: &Path) {
    let entries: Vec<_> = fs::read_dir(dir).unwrap().flatten().collect();
    for entry in entries {
        let name = entry.file_name().to_string_lossy().into_owned();
        if entry.file_type().unwrap().is_dir() {
            add_companions(&entry.path());
        }
        fs::write(dir.join(format!("._{name}")), COMPANION).unwrap();
    }
}

#[test]
fn companion_files_of_journals_hold_no_database() {
    for root in [
        ".amby/recovery/database_relations",
        ".amby/recovery/database_relation_schemas",
        ".amby/recovery/database_batches",
    ] {
        let vault = TestVault::new();
        let journals = vault.root.join(root);
        fs::create_dir_all(&journals).unwrap();
        fs::write(journals.join("._operation.json"), COMPANION).unwrap();
        assert_eq!(
            blocked_scope(&vault.root),
            BlockedDatabaseScope::Databases(Default::default()),
            "{root}"
        );
        for family in journal_namespaces() {
            assert!((family.prepare)(&vault.root).1.is_empty(), "{root}");
        }
        let report = crate::database::value_batch_recovery::recover_pending_batches(&vault.root);
        assert!(
            report.is_ok_and(|report| report.quarantined.is_empty()),
            "{root}"
        );
        assert!(journals.join("._operation.json").is_file(), "{root}");
    }
}

#[test]
fn a_database_with_companion_files_has_no_problems() {
    let vault = TestVault::new();
    let _database = vault.create_db("Tasks");
    fs::write(vault.root.join("Tasks/Row.md"), "# Row\n").unwrap();
    for shards in ["records", "templates"] {
        fs::create_dir_all(vault.root.join("Tasks/.ambd").join(shards)).unwrap();
        fs::write(
            vault.root.join(format!("Tasks/.ambd/{shards}/._row.json")),
            COMPANION,
        )
        .unwrap();
    }
    let clean = crate::database::discovery::discover_vault(&vault.root).unwrap();
    add_companions(&vault.root);

    let found = crate::database::discovery::discover_vault(&vault.root).unwrap();
    assert_eq!(found.databases.len(), 1);
    assert_eq!(found.diagnostics, clean.diagnostics);
    let companions = |diagnostics: &[crate::database::discovery::DiscoveryDiagnostic]| {
        diagnostics
            .iter()
            .any(|diagnostic| format!("{diagnostic:?}").contains("._"))
    };
    assert!(!companions(&found.diagnostics), "{:?}", found.diagnostics);
}
