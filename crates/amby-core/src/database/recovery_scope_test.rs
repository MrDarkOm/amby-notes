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
use crate::database::relation_recovery;
use crate::database::rows::{create_database_row, CreateDatabaseRowRequest, DatabaseRowTemplate};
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
                value_json: Some("\"updated\"".to_owned()),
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
