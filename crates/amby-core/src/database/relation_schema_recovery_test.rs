use super::super::mutations::{
    create_database, ChangeDatabasePropertyTypeRequest, ChangedDatabasePropertyType,
    CreateDatabasePropertyRequest, CreateDatabaseRequest, CreatedDatabaseProperty,
    DatabaseCreateMode, DatabaseManifestRevision,
};
use super::*;
use crate::self_write::SelfWriteTracker;
use crate::vault_context::VaultContext;
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;

struct SchemaRecoveryFixture {
    vault: PathBuf,
    operation_id: String,
    request: CreateDatabasePropertyRequest,
    result: CreatedDatabaseProperty,
    writes: Vec<SchemaPlannedWrite>,
    source_path: PathBuf,
    target_path: PathBuf,
    source_pre: Vec<u8>,
    source_post: Vec<u8>,
    target_pre: Vec<u8>,
    target_post: Vec<u8>,
}

fn temp_vault() -> PathBuf {
    let vault = std::env::temp_dir().join(format!(
        "amby-relation-schema-recovery-{}",
        ulid::Ulid::generate()
    ));
    fs::create_dir_all(&vault).unwrap();
    vault.canonicalize().unwrap()
}

fn schema_recovery_fixture() -> SchemaRecoveryFixture {
    let vault = temp_vault();
    let watcher = SelfWriteTracker::new();
    let source = create_database(
        &vault,
        &watcher,
        &CreateDatabaseRequest {
            expected_generation: 1,
            mode: DatabaseCreateMode::Standalone,
            parent_path: Some(vault.to_string_lossy().to_string()),
            note_path: None,
            name: "Source".to_owned(),
        },
    )
    .unwrap();
    let target = create_database(
        &vault,
        &watcher,
        &CreateDatabaseRequest {
            expected_generation: 1,
            mode: DatabaseCreateMode::Standalone,
            parent_path: Some(vault.to_string_lossy().to_string()),
            note_path: None,
            name: "Target".to_owned(),
        },
    )
    .unwrap();
    let source_database_id = source.database_id.clone();
    let target_database_id = target.database_id.clone();
    let operation_id = format!("relation-schema-{}", ulid::Ulid::generate());
    let inverse_property_id = ulid::Ulid::generate().to_string();
    let source_path = PathBuf::from(&source.manifest_path);
    let target_path = PathBuf::from(&target.manifest_path);
    let source_pre = fs::read(&source_path).unwrap();
    let target_pre = fs::read(&target_path).unwrap();
    let mut source_json: Value = serde_json::from_slice(&source_pre).unwrap();
    source_json["recoveryTest"] = json!("Related");
    let source_post = serde_json::to_vec_pretty(&source_json).unwrap();
    let mut target_json: Value = serde_json::from_slice(&target_pre).unwrap();
    target_json["recoveryTest"] = json!("Sources");
    let target_post = serde_json::to_vec_pretty(&target_json).unwrap();

    let request = CreateDatabasePropertyRequest {
        expected_generation: 1,
        database_id: source_database_id.clone(),
        expected_manifest_revision: raw_revision(&source_pre),
        name: "Related".to_owned(),
        property_type: "relation".to_owned(),
        relation_target_database_id: Some(target_database_id.clone()),
        relation_two_way: Some(true),
        relation_inverse_property_name: Some("Sources".to_owned()),
        operation_id: Some(operation_id.clone()),
        expected_target_manifest_revision: Some(raw_revision(&target_pre)),
        ..Default::default()
    };
    let result = CreatedDatabaseProperty {
        database_id: source_database_id.clone(),
        property_id: ulid::Ulid::generate().to_string(),
        name: "Related".to_owned(),
        property_type: "relation".to_owned(),
        manifest_revision: raw_revision(&source_post),
        operation_id: Some(operation_id.clone()),
        inverse_property_id: Some(inverse_property_id),
        manifest_revisions: vec![
            DatabaseManifestRevision {
                database_id: source_database_id.clone(),
                revision: raw_revision(&source_post),
            },
            DatabaseManifestRevision {
                database_id: target_database_id.clone(),
                revision: raw_revision(&target_post),
            },
        ],
        warnings: Vec::new(),
    };
    let writes = vec![
        SchemaPlannedWrite {
            database_id: source_database_id,
            path: source_path.clone(),
            pre_bytes: source_pre.clone(),
            post_bytes: source_post.clone(),
        },
        SchemaPlannedWrite {
            database_id: target_database_id,
            path: target_path.clone(),
            pre_bytes: target_pre.clone(),
            post_bytes: target_post.clone(),
        },
    ];

    SchemaRecoveryFixture {
        vault,
        operation_id,
        request,
        result,
        writes,
        source_path,
        target_path,
        source_pre,
        source_post,
        target_pre,
        target_post,
    }
}

fn journal_path(fixture: &SchemaRecoveryFixture) -> PathBuf {
    fixture
        .vault
        .join(".amby/recovery/database_relation_schemas")
        .join(format!("{}.json", fixture.operation_id))
}

fn backup_path(fixture: &SchemaRecoveryFixture, index: usize) -> PathBuf {
    fixture
        .vault
        .join(".amby/recovery/database_relation_schemas")
        .join(&fixture.operation_id)
        .join(format!("{index}.bin"))
}

fn publish_fixture(fixture: &SchemaRecoveryFixture) {
    let watcher = SelfWriteTracker::new();
    publish(
        &fixture.vault,
        &watcher,
        &fixture.request,
        &fixture.writes,
        &fixture.result,
    )
    .unwrap();
}

fn rewrite_journal(fixture: &SchemaRecoveryFixture, mutate: impl FnOnce(&mut Value)) {
    let path = journal_path(fixture);
    let mut value: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    mutate(&mut value);
    let mut bytes = serde_json::to_vec_pretty(&value).unwrap();
    bytes.push(b'\n');
    fs::write(path, bytes).unwrap();
}

fn set_step_path(value: &mut Value, index: usize, path: &str) {
    value["steps"][index]["manifestPath"] = json!(path);
}

fn mark_completed(value: &mut Value) {
    value["status"] = json!("completed");
    for step in value["steps"].as_array_mut().unwrap() {
        step["status"] = json!("applied");
    }
}

fn mark_pending(value: &mut Value) {
    value["status"] = json!("inProgress");
    for step in value["steps"].as_array_mut().unwrap() {
        step["status"] = json!("planned");
    }
}

struct TypeChangeRecoveryFixture {
    vault: PathBuf,
    request: ChangeDatabasePropertyTypeRequest,
    result: ChangedDatabasePropertyType,
    writes: Vec<SchemaPlannedWrite>,
    pre_bytes: Vec<Vec<u8>>,
    post_bytes: Vec<Vec<u8>>,
}

fn type_change_recovery_fixture(step_count: usize) -> TypeChangeRecoveryFixture {
    assert!(matches!(step_count, 1 | 3));
    let vault = temp_vault();
    let watcher = SelfWriteTracker::new();
    let mut databases = Vec::new();
    for name in (0..step_count).map(|index| match index {
        0 => "Source".to_owned(),
        1 => "Old".to_owned(),
        _ => "New".to_owned(),
    }) {
        databases.push(
            create_database(
                &vault,
                &watcher,
                &CreateDatabaseRequest {
                    expected_generation: 1,
                    mode: DatabaseCreateMode::Standalone,
                    parent_path: Some(vault.to_string_lossy().to_string()),
                    note_path: None,
                    name,
                },
            )
            .unwrap(),
        );
    }

    let pre_bytes = databases
        .iter()
        .map(|database| fs::read(&database.manifest_path).unwrap())
        .collect::<Vec<_>>();
    let post_bytes = pre_bytes
        .iter()
        .enumerate()
        .map(|(index, bytes)| {
            let mut value: Value = serde_json::from_slice(bytes).unwrap();
            value["recoveryFixture"] = json!({"step": index, "kind": "propertyType"});
            let mut next = serde_json::to_vec_pretty(&value).unwrap();
            next.push(b'\n');
            next
        })
        .collect::<Vec<_>>();
    let operation_id = format!("relation-schema-{}", ulid::Ulid::generate());
    let property_id = ulid::Ulid::generate().to_string();
    let request = ChangeDatabasePropertyTypeRequest {
        expected_generation: 1,
        database_id: databases[0].database_id.clone(),
        property_id: property_id.clone(),
        expected_manifest_revision: raw_revision(&pre_bytes[0]),
        property_type: "relation".to_owned(),
        relation_target_database_id: databases
            .get(1)
            .map(|database| database.database_id.clone()),
        relation_two_way: Some(step_count > 1),
        operation_id: Some(operation_id.clone()),
        expected_related_manifest_revisions: databases
            .iter()
            .skip(1)
            .zip(pre_bytes.iter().skip(1))
            .map(|(database, bytes)| DatabaseManifestRevision {
                database_id: database.database_id.clone(),
                revision: raw_revision(bytes),
            })
            .collect(),
        ..Default::default()
    };
    let result = ChangedDatabasePropertyType {
        database_id: databases[0].database_id.clone(),
        property_id,
        property_type: "relation".to_owned(),
        manifest_revision: raw_revision(&post_bytes[0]),
        operation_id: Some(operation_id),
        inverse_property_id: (step_count > 1).then(|| ulid::Ulid::generate().to_string()),
        manifest_revisions: databases
            .iter()
            .zip(post_bytes.iter())
            .map(|(database, bytes)| DatabaseManifestRevision {
                database_id: database.database_id.clone(),
                revision: raw_revision(bytes),
            })
            .collect(),
        warnings: Vec::new(),
    };
    let writes = databases
        .iter()
        .zip(pre_bytes.iter().zip(post_bytes.iter()))
        .map(|(database, (pre_bytes, post_bytes))| SchemaPlannedWrite {
            database_id: database.database_id.clone(),
            path: PathBuf::from(&database.manifest_path),
            pre_bytes: pre_bytes.clone(),
            post_bytes: post_bytes.clone(),
        })
        .collect();
    TypeChangeRecoveryFixture {
        vault,
        request,
        result,
        writes,
        pre_bytes,
        post_bytes,
    }
}

#[test]
fn v2_property_type_recovery_restores_source_only_manifest_after_crash() {
    let fixture = type_change_recovery_fixture(1);
    let journal = prepare_type_change_journal(
        &fixture.vault,
        &fixture.request,
        &fixture.writes,
        &fixture.result,
    )
    .unwrap();
    assert_eq!(journal.journal.format_version, TYPE_CHANGE_VERSION);
    fs::write(&fixture.writes[0].path, &fixture.post_bytes[0]).unwrap();

    assert_eq!(recover_pending_relation_schemas(&fixture.vault).unwrap(), 1);
    assert_eq!(
        fs::read(&fixture.writes[0].path).unwrap(),
        fixture.pre_bytes[0]
    );
    assert_eq!(recover_pending_relation_schemas(&fixture.vault).unwrap(), 0);
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn v2_readonly_related_edit_before_completion_rolls_back_source_and_preserves_external_bytes() {
    let mut fixture = type_change_recovery_fixture(1);
    let watcher = SelfWriteTracker::new();
    let target = create_database(
        &fixture.vault,
        &watcher,
        &CreateDatabaseRequest {
            expected_generation: 1,
            mode: DatabaseCreateMode::Standalone,
            parent_path: Some(fixture.vault.to_string_lossy().to_string()),
            note_path: None,
            name: "Readonly".to_owned(),
        },
    )
    .unwrap();
    fixture.request.relation_target_database_id = Some(target.database_id.clone());
    fixture.request.expected_related_manifest_revisions = vec![DatabaseManifestRevision {
        database_id: target.database_id,
        revision: target.manifest_revision,
    }];
    let guards =
        type_change_readonly_guards(&fixture.vault, &fixture.request, &fixture.writes).unwrap();
    assert_eq!(guards.len(), 1);
    let journal = prepare_type_change_journal(
        &fixture.vault,
        &fixture.request,
        &fixture.writes,
        &fixture.result,
    )
    .unwrap();
    let target_path = PathBuf::from(target.manifest_path);
    let mut external: Value = serde_json::from_slice(&fs::read(&target_path).unwrap()).unwrap();
    external["externalEdit"] = json!(true);
    let external_bytes = serde_json::to_vec_pretty(&external).unwrap();
    let checks = std::cell::Cell::new(0);
    let error = publish_prepared(
        &watcher,
        fixture.request.operation_id.as_deref().unwrap(),
        journal,
        &fixture.writes,
        || {
            checks.set(checks.get() + 1);
            if checks.get() == 2 {
                // Source is already published; target is a read dependency,
                // never a planned write or a rollback destination.
                fs::write(&target_path, &external_bytes).unwrap();
            }
            recheck_readonly_guards(&fixture.vault, &guards)
        },
    )
    .unwrap_err();
    assert!(error.message.contains("revision conflict"), "{error}");
    assert_eq!(
        fs::read(&fixture.writes[0].path).unwrap(),
        fixture.pre_bytes[0]
    );
    assert_eq!(fs::read(&target_path).unwrap(), external_bytes);
    let journal_path = fixture
        .vault
        .join(".amby/recovery/database_relation_schemas")
        .join(format!("{}.json", fixture.request.operation_id.unwrap()));
    let journal: Value = serde_json::from_slice(&fs::read(journal_path).unwrap()).unwrap();
    assert_eq!(journal["status"], "rolledBack");
    assert!(journal["result"].is_null());
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn v2_property_type_recovery_restores_partial_three_manifest_operation() {
    let fixture = type_change_recovery_fixture(3);
    let journal = prepare_type_change_journal(
        &fixture.vault,
        &fixture.request,
        &fixture.writes,
        &fixture.result,
    )
    .unwrap();
    assert_eq!(journal.journal.steps.len(), 3);
    // Simulate a crash after source and old-target publication, before the
    // new target is written. Recovery must restore all three planned steps.
    for index in 0..2 {
        fs::write(&fixture.writes[index].path, &fixture.post_bytes[index]).unwrap();
    }

    assert_eq!(recover_pending_relation_schemas(&fixture.vault).unwrap(), 1);
    for (index, write) in fixture.writes.iter().enumerate() {
        assert_eq!(fs::read(&write.path).unwrap(), fixture.pre_bytes[index]);
    }
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn schema_recovery_rolls_back_first_manifest_write_and_is_idempotent() {
    let fixture = schema_recovery_fixture();
    publish_fixture(&fixture);
    rewrite_journal(&fixture, mark_pending);
    rewrite_journal(&fixture, |value| {
        value["futureMetadata"] = json!({"keep": true});
        value["steps"][0]["futureStepMetadata"] = json!("keep");
    });
    fs::write(&fixture.source_path, &fixture.source_post).unwrap();
    fs::write(&fixture.target_path, &fixture.target_pre).unwrap();

    assert_eq!(recover_pending_relation_schemas(&fixture.vault).unwrap(), 1);
    let recovered: Value =
        serde_json::from_slice(&fs::read(journal_path(&fixture)).unwrap()).unwrap();
    assert_eq!(recovered["futureMetadata"], json!({"keep": true}));
    assert_eq!(recovered["steps"][0]["futureStepMetadata"], json!("keep"));
    assert_eq!(fs::read(&fixture.source_path).unwrap(), fixture.source_pre);
    assert_eq!(fs::read(&fixture.target_path).unwrap(), fixture.target_pre);
    assert_eq!(recover_pending_relation_schemas(&fixture.vault).unwrap(), 0);
    assert_eq!(fs::read(&fixture.source_path).unwrap(), fixture.source_pre);
    assert_eq!(fs::read(&fixture.target_path).unwrap(), fixture.target_pre);
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn schema_recovery_rejects_external_edit_before_restoring_any_manifest() {
    let fixture = schema_recovery_fixture();
    publish_fixture(&fixture);
    rewrite_journal(&fixture, mark_pending);
    fs::write(&fixture.source_path, &fixture.source_post).unwrap();
    fs::write(&fixture.target_path, b"external target\n").unwrap();
    let journal_before = fs::read(journal_path(&fixture)).unwrap();

    assert!(recover_pending_relation_schemas(&fixture.vault).is_err());
    assert_eq!(fs::read(&fixture.source_path).unwrap(), fixture.source_post);
    assert_eq!(
        fs::read(&fixture.target_path).unwrap(),
        b"external target\n"
    );
    assert_eq!(fs::read(journal_path(&fixture)).unwrap(), journal_before);
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn completed_schema_replay_returns_persisted_result_without_manifest_reads() {
    let fixture = schema_recovery_fixture();
    publish_fixture(&fixture);
    rewrite_journal(&fixture, mark_completed);
    fs::remove_file(&fixture.source_path).unwrap();
    fs::remove_file(&fixture.target_path).unwrap();

    let replayed = replay(&fixture.vault, &fixture.request).unwrap().unwrap();
    assert_eq!(
        serde_json::to_value(replayed).unwrap(),
        serde_json::to_value(&fixture.result).unwrap()
    );
    let mut mismatch = fixture.request.clone();
    mismatch.name = "Different".to_owned();
    crate::database::failure::check_refusal(
        replay(&fixture.vault, &mismatch).unwrap_err(),
        "databasePropertyCreateFailed",
        "Relation schema operationId was already used for a different request",
        "relation_invalid",
        "operationIdReused",
    );
    assert!(!fixture.source_path.exists());
    assert!(!fixture.target_path.exists());
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn schema_recovery_activation_restores_manifests_and_is_idempotent() {
    let fixture = schema_recovery_fixture();
    publish_fixture(&fixture);
    rewrite_journal(&fixture, mark_pending);
    fs::write(&fixture.source_path, &fixture.source_post).unwrap();
    fs::write(&fixture.target_path, &fixture.target_pre).unwrap();

    VaultContext::prepare_activation(fixture.vault.to_str().unwrap()).unwrap();
    assert_eq!(fs::read(&fixture.source_path).unwrap(), fixture.source_pre);
    assert_eq!(fs::read(&fixture.target_path).unwrap(), fixture.target_pre);
    VaultContext::prepare_activation(fixture.vault.to_str().unwrap()).unwrap();
    assert_eq!(fs::read(&fixture.source_path).unwrap(), fixture.source_pre);
    assert_eq!(fs::read(&fixture.target_path).unwrap(), fixture.target_pre);
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn schema_recovery_journal_metadata_cas_blocks_progress_after_external_edit() {
    let fixture = schema_recovery_fixture();
    let mut journal = prepare_journal(
        &fixture.vault,
        &fixture.request,
        &fixture.writes,
        &fixture.result,
    )
    .unwrap();
    rewrite_journal(&fixture, |value| {
        value["externalMetadata"] = json!({"keep": true});
    });
    assert!(journal.applied(0).is_err());
    assert_eq!(fs::read(&fixture.source_path).unwrap(), fixture.source_pre);
    assert_eq!(fs::read(&fixture.target_path).unwrap(), fixture.target_pre);
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn schema_publish_error_rolls_back_written_source_and_records_rolled_back_outcome() {
    let fixture = schema_recovery_fixture();
    let watcher = SelfWriteTracker::new();
    let journal = prepare_journal(
        &fixture.vault,
        &fixture.request,
        &fixture.writes,
        &fixture.result,
    )
    .unwrap();
    let prepared = watcher.prepare_write(fixture.writes.iter().map(|write| {
        (
            write.path.clone(),
            crate::self_write::fingerprint_for_bytes(&write.post_bytes),
        )
    }));
    fs::write(&fixture.source_path, &fixture.source_post).unwrap();

    assert!(publish_error(
        journal,
        &fixture.writes,
        &[0],
        &watcher,
        &prepared,
        Refusal::new(FailureReason::Failed, "injected source failure"),
    )
    .is_err());
    assert_eq!(fs::read(&fixture.source_path).unwrap(), fixture.source_pre);
    assert_eq!(fs::read(&fixture.target_path).unwrap(), fixture.target_pre);
    let journal: Value =
        serde_json::from_slice(&fs::read(journal_path(&fixture)).unwrap()).unwrap();
    assert_eq!(journal["status"], "rolledBack");
    assert!(journal["result"].is_null());
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn schema_publish_error_preserves_external_source_and_rolls_back_target() {
    let fixture = schema_recovery_fixture();
    let watcher = SelfWriteTracker::new();
    let journal = prepare_journal(
        &fixture.vault,
        &fixture.request,
        &fixture.writes,
        &fixture.result,
    )
    .unwrap();
    let prepared = watcher.prepare_write(fixture.writes.iter().map(|write| {
        (
            write.path.clone(),
            crate::self_write::fingerprint_for_bytes(&write.post_bytes),
        )
    }));
    let source_external = b"external source manifest".to_vec();
    fs::write(&fixture.source_path, &source_external).unwrap();
    fs::write(&fixture.target_path, &fixture.target_post).unwrap();

    let error = publish_error(
        journal,
        &fixture.writes,
        &[0, 1],
        &watcher,
        &prepared,
        Refusal::new(FailureReason::Failed, "injected target failure"),
    )
    .unwrap_err();
    assert_eq!(error.reason, FailureReason::RecoveryRequired);
    assert!(
        error.message.contains("rollback incomplete"),
        "unexpected error: {error}"
    );
    assert_eq!(fs::read(&fixture.source_path).unwrap(), source_external);
    assert_eq!(fs::read(&fixture.target_path).unwrap(), fixture.target_pre);
    let journal: Value =
        serde_json::from_slice(&fs::read(journal_path(&fixture)).unwrap()).unwrap();
    assert_eq!(journal["status"], "inProgress");
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn schema_publish_error_refuses_all_rollback_after_journal_metadata_edit() {
    let fixture = schema_recovery_fixture();
    let watcher = SelfWriteTracker::new();
    let journal = prepare_journal(
        &fixture.vault,
        &fixture.request,
        &fixture.writes,
        &fixture.result,
    )
    .unwrap();
    let prepared = watcher.prepare_write(fixture.writes.iter().map(|write| {
        (
            write.path.clone(),
            crate::self_write::fingerprint_for_bytes(&write.post_bytes),
        )
    }));
    rewrite_journal(&fixture, |value| {
        value["externalMetadata"] = json!({"keep": true});
    });
    let journal_after_edit = fs::read(journal_path(&fixture)).unwrap();
    fs::write(&fixture.source_path, &fixture.source_post).unwrap();

    let error = publish_error(
        journal,
        &fixture.writes,
        &[0],
        &watcher,
        &prepared,
        Refusal::new(FailureReason::Failed, "injected failure"),
    )
    .unwrap_err();
    assert_eq!(error.reason, FailureReason::RecoveryRequired);
    assert!(
        error.message.to_ascii_lowercase().contains("journal"),
        "unexpected error: {error}"
    );
    assert_eq!(fs::read(&fixture.source_path).unwrap(), fixture.source_post);
    assert_eq!(
        fs::read(journal_path(&fixture)).unwrap(),
        journal_after_edit
    );
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn schema_recovery_missing_manifest_blocks_restore_without_recreation() {
    let fixture = schema_recovery_fixture();
    publish_fixture(&fixture);
    rewrite_journal(&fixture, mark_pending);
    fs::write(&fixture.source_path, &fixture.source_post).unwrap();
    fs::write(&fixture.target_path, &fixture.target_post).unwrap();
    fs::remove_file(&fixture.target_path).unwrap();

    assert!(recover_pending_relation_schemas(&fixture.vault).is_err());
    assert_eq!(fs::read(&fixture.source_path).unwrap(), fixture.source_post);
    assert!(!fixture.target_path.exists());
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn schema_recovery_rejects_corrupt_backup_and_unknown_version_without_restore() {
    for mutation in ["backup", "version", "overlap", "traversal"] {
        let fixture = schema_recovery_fixture();
        publish_fixture(&fixture);
        rewrite_journal(&fixture, mark_pending);
        fs::write(&fixture.source_path, &fixture.source_post).unwrap();
        fs::write(&fixture.target_path, &fixture.target_post).unwrap();
        let source_before = fs::read(&fixture.source_path).unwrap();
        let target_before = fs::read(&fixture.target_path).unwrap();
        let journal_before = fs::read(journal_path(&fixture)).unwrap();
        match mutation {
            "backup" => fs::write(backup_path(&fixture, 0), b"corrupt").unwrap(),
            "version" => rewrite_journal(&fixture, |value| {
                value["formatVersion"] = json!(999);
            }),
            "overlap" => rewrite_journal(&fixture, |value| {
                value["steps"][1]["manifestPath"] = value["steps"][0]["manifestPath"].clone();
            }),
            "traversal" => rewrite_journal(&fixture, |value| {
                set_step_path(value, 0, "../outside.json");
            }),
            _ => unreachable!(),
        }
        assert!(recover_pending_relation_schemas(&fixture.vault).is_err());
        assert_eq!(fs::read(&fixture.source_path).unwrap(), source_before);
        assert_eq!(fs::read(&fixture.target_path).unwrap(), target_before);
        if mutation != "backup" {
            assert_ne!(fs::read(journal_path(&fixture)).unwrap(), journal_before);
        }
        let _ = fs::remove_dir_all(fixture.vault);
    }
}

#[cfg(unix)]
#[test]
fn schema_recovery_rejects_symlinked_manifest_path_before_restore() {
    let fixture = schema_recovery_fixture();
    publish_fixture(&fixture);
    rewrite_journal(&fixture, mark_pending);
    fs::write(&fixture.source_path, &fixture.source_post).unwrap();
    fs::write(&fixture.target_path, &fixture.target_post).unwrap();
    let copy = fixture.vault.join("source-copy.json");
    fs::write(&copy, &fixture.source_post).unwrap();
    fs::remove_file(&fixture.source_path).unwrap();
    std::os::unix::fs::symlink(&copy, &fixture.source_path).unwrap();

    let error = recover_pending_relation_schemas(&fixture.vault).unwrap_err();
    assert!(
        error.message.contains("Symlink"),
        "unexpected error: {error}"
    );
    assert_eq!(fs::read(&fixture.source_path).unwrap(), fixture.source_post);
    assert_eq!(fs::read(&fixture.target_path).unwrap(), fixture.target_post);
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn orphan_backup_dir_is_quarantined_at_activation_with_bytes_intact() {
    let fixture = schema_recovery_fixture();
    let root = fixture
        .vault
        .join(".amby/recovery/database_relation_schemas");
    let orphan_dir = root.join(&fixture.operation_id);
    fs::create_dir_all(&orphan_dir).unwrap();
    fs::write(orphan_dir.join("0.bin"), &fixture.source_pre).unwrap();
    fs::write(orphan_dir.join("1.bin"), &fixture.target_pre).unwrap();
    assert!(!journal_path(&fixture).exists());

    // Activation must quarantine the orphan directory without deleting bytes or emitting notices.
    let (conn, notices) = crate::vault_context::recover_before_load(&fixture.vault).unwrap();
    drop(conn);
    assert!(notices.is_empty(), "unexpected notices: {notices:?}");
    assert!(!orphan_dir.exists(), "orphan dir should have been moved");
    let quarantined = root.join("quarantine").join(&fixture.operation_id);
    assert!(quarantined.is_dir(), "orphan dir missing from quarantine");
    assert_eq!(
        fs::read(quarantined.join("0.bin")).unwrap(),
        fixture.source_pre
    );
    assert_eq!(
        fs::read(quarantined.join("1.bin")).unwrap(),
        fixture.target_pre
    );

    // Retry with the same operationId succeeds and creates the Relation once.
    let watcher = SelfWriteTracker::new();
    let created = super::super::mutations::create_database_property(
        &fixture.vault,
        &watcher,
        &fixture.request,
    )
    .unwrap();
    assert_eq!(
        created.operation_id.as_deref(),
        Some(fixture.operation_id.as_str())
    );
    assert!(created.inverse_property_id.is_some());
    let replayed = super::super::mutations::create_database_property(
        &fixture.vault,
        &watcher,
        &fixture.request,
    )
    .unwrap();
    assert_eq!(replayed.property_id, created.property_id);
    assert_eq!(replayed.inverse_property_id, created.inverse_property_id);
    let source_parsed = parse_manifest(&fs::read(&fixture.source_path).unwrap()).unwrap();
    assert_eq!(
        source_parsed
            .value
            .properties
            .iter()
            .filter(|p| p.name() == Some("Related"))
            .count(),
        1
    );
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn orphan_backup_dir_is_quarantined_with_collision_safe_name_on_direct_retry() {
    let fixture = schema_recovery_fixture();
    let root = fixture
        .vault
        .join(".amby/recovery/database_relation_schemas");
    let orphan_dir = root.join(&fixture.operation_id);
    let existing_quarantine = root.join("quarantine").join(&fixture.operation_id);
    fs::create_dir_all(&orphan_dir).unwrap();
    fs::write(orphan_dir.join("0.bin"), b"second-orphan").unwrap();
    fs::create_dir_all(&existing_quarantine).unwrap();
    fs::write(existing_quarantine.join("0.bin"), b"first-orphan").unwrap();

    let watcher = SelfWriteTracker::new();
    let created = super::super::mutations::create_database_property(
        &fixture.vault,
        &watcher,
        &fixture.request,
    )
    .unwrap();
    assert_eq!(
        created.operation_id.as_deref(),
        Some(fixture.operation_id.as_str())
    );
    // Earlier quarantined directory is untouched; new orphan got a collision-safe suffix.
    assert_eq!(
        fs::read(existing_quarantine.join("0.bin")).unwrap(),
        b"first-orphan"
    );
    let suffixed = root
        .join("quarantine")
        .join(format!("{}-2", fixture.operation_id));
    assert_eq!(fs::read(suffixed.join("0.bin")).unwrap(), b"second-orphan");
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn backup_dir_with_matching_journal_is_not_quarantined_at_activation() {
    let fixture = schema_recovery_fixture();
    publish_fixture(&fixture);
    rewrite_journal(&fixture, mark_completed);
    let backup_dir = fixture
        .vault
        .join(".amby/recovery/database_relation_schemas")
        .join(&fixture.operation_id);
    assert!(backup_dir.is_dir());
    assert!(journal_path(&fixture).is_file());

    let (conn, notices) = crate::vault_context::recover_before_load(&fixture.vault).unwrap();
    drop(conn);
    assert!(notices.is_empty(), "unexpected notices: {notices:?}");
    assert!(backup_dir.is_dir(), "live backup dir must be left alone");
    assert!(
        !fixture
            .vault
            .join(".amby/recovery/database_relation_schemas/quarantine")
            .exists(),
        "quarantine should not be created when no orphans exist"
    );
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn quarantine_orphan_dir_uses_dash_suffixes_for_collisions() {
    let fixture = schema_recovery_fixture();
    let root = fixture
        .vault
        .join(".amby/recovery/database_relation_schemas");
    let quarantine = root.join("quarantine");
    let name = "same-schema-op";

    for (index, label) in ["first", "second", "third"].iter().enumerate() {
        let dir = root.join(name);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("0.bin"), format!("orphan-{index}-{label}")).unwrap();
        JOURNALS.quarantine_orphan_dir(&root, &dir).unwrap();
        assert!(!dir.exists());
    }

    assert_eq!(
        fs::read_to_string(quarantine.join("same-schema-op").join("0.bin")).unwrap(),
        "orphan-0-first"
    );
    assert_eq!(
        fs::read_to_string(quarantine.join("same-schema-op-2").join("0.bin")).unwrap(),
        "orphan-1-second"
    );
    assert_eq!(
        fs::read_to_string(quarantine.join("same-schema-op-3").join("0.bin")).unwrap(),
        "orphan-2-third"
    );
    let _ = fs::remove_dir_all(fixture.vault);
}

/// The manifest at `path` as another program saves it, still a valid manifest.
fn foreign_edit(bytes: &[u8], mark: &str) -> Vec<u8> {
    let mut value: Value = serde_json::from_slice(bytes).unwrap();
    value["foreignEdit"] = json!(mark);
    serde_json::to_vec_pretty(&value).unwrap()
}

fn journal_status(fixture: &SchemaRecoveryFixture) -> Value {
    let journal: Value = serde_json::from_slice(&fs::read(journal_path(fixture)).unwrap()).unwrap();
    journal["status"].clone()
}

fn assert_databases_writable(fixture: &SchemaRecoveryFixture) {
    let ids: Vec<&str> = fixture
        .writes
        .iter()
        .map(|write| write.database_id.as_str())
        .collect();
    super::super::recovery_scope::ensure_databases_writable(&fixture.vault, &ids).unwrap();
}

#[test]
fn a_manifest_saved_right_before_its_replacement_is_kept_and_the_operation_rolls_back() {
    for index in [0, 1] {
        let fixture = schema_recovery_fixture();
        let path = fixture.writes[index].path.clone();
        let foreign = foreign_edit(&fixture.writes[index].pre_bytes, "in the last instant");
        let (target, bytes) = (path.clone(), foreign.clone());
        crate::atomic_fs::before_replacing(&path, move || fs::write(&target, &bytes).unwrap());

        let error = publish(
            &fixture.vault,
            &SelfWriteTracker::new(),
            &fixture.request,
            &fixture.writes,
            &fixture.result,
        )
        .unwrap_err();
        assert_ne!(error.reason, FailureReason::RecoveryRequired, "{error}");
        assert_eq!(fs::read(&path).unwrap(), foreign, "step {index}");
        let other = &fixture.writes[1 - index];
        assert_eq!(fs::read(&other.path).unwrap(), other.pre_bytes);
        assert_eq!(journal_status(&fixture), "rolledBack");
        assert_databases_writable(&fixture);
        let _ = fs::remove_dir_all(fixture.vault);
    }
}

#[test]
fn a_writer_with_the_text_lock_finishes_before_the_schema_operation_checks_the_manifests() {
    let fixture = schema_recovery_fixture();
    let foreign = foreign_edit(&fixture.source_pre, "sync");
    let (locked, wait) = std::sync::mpsc::channel();
    let error = std::thread::scope(|scope| {
        scope.spawn(|| {
            let _lock = crate::paths::lock_text_write(&fixture.vault).unwrap();
            locked.send(()).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(400));
            fs::write(&fixture.source_path, &foreign).unwrap();
        });
        wait.recv().unwrap();
        publish(
            &fixture.vault,
            &SelfWriteTracker::new(),
            &fixture.request,
            &fixture.writes,
            &fixture.result,
        )
        .unwrap_err()
    });
    assert_ne!(error.reason, FailureReason::RecoveryRequired, "{error}");
    assert_eq!(fs::read(&fixture.source_path).unwrap(), foreign);
    assert_eq!(fs::read(&fixture.target_path).unwrap(), fixture.target_pre);
    assert!(
        !journal_path(&fixture).exists(),
        "a stale plan needs no journal"
    );
    assert_databases_writable(&fixture);
    let _ = fs::remove_dir_all(fixture.vault);
}

/// The state after a stop: the journal of the fixture is pending and nothing is recorded as applied.
fn stopped_operation() -> SchemaRecoveryFixture {
    let fixture = schema_recovery_fixture();
    prepare_journal(
        &fixture.vault,
        &fixture.request,
        &fixture.writes,
        &fixture.result,
    )
    .unwrap();
    fixture
}

#[test]
fn recovery_keeps_a_manifest_edited_after_a_stop_when_its_step_was_never_reached() {
    // The source was replaced but not recorded, so the target cannot have been written.
    let fixture = stopped_operation();
    fs::write(&fixture.source_path, &fixture.source_post).unwrap();
    let foreign = foreign_edit(&fixture.target_pre, "after the stop");
    fs::write(&fixture.target_path, &foreign).unwrap();

    assert_eq!(recover_pending_relation_schemas(&fixture.vault).unwrap(), 1);
    assert_eq!(fs::read(&fixture.source_path).unwrap(), fixture.source_pre);
    assert_eq!(fs::read(&fixture.target_path).unwrap(), foreign);
    assert_eq!(journal_status(&fixture), "rolledBack");
    assert_databases_writable(&fixture);
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn recovery_keeps_an_edited_first_manifest_that_has_nothing_of_the_operation() {
    let fixture = stopped_operation();
    let foreign = foreign_edit(&fixture.source_pre, "after the stop");
    fs::write(&fixture.source_path, &foreign).unwrap();

    assert_eq!(recover_pending_relation_schemas(&fixture.vault).unwrap(), 1);
    assert_eq!(fs::read(&fixture.source_path).unwrap(), foreign);
    assert_eq!(fs::read(&fixture.target_path).unwrap(), fixture.target_pre);
    assert_eq!(journal_status(&fixture), "rolledBack");
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn recovery_still_refuses_an_edited_manifest_that_may_hold_the_operation() {
    // Either the new property is in the edited file, or the journal says the step was applied.
    for recorded in [false, true] {
        let fixture = stopped_operation();
        let mark = match recorded {
            true => "no trace",
            false => fixture.result.property_id.as_str(),
        };
        if recorded {
            rewrite_journal(&fixture, |value| {
                value["steps"][0]["status"] = json!("applied");
            });
        }
        let foreign = foreign_edit(&fixture.source_pre, mark);
        fs::write(&fixture.source_path, &foreign).unwrap();
        fs::write(&fixture.target_path, &fixture.target_post).unwrap();
        let journal = fs::read(journal_path(&fixture)).unwrap();

        assert!(recover_pending_relation_schemas(&fixture.vault).is_err());
        assert_eq!(fs::read(&fixture.source_path).unwrap(), foreign);
        assert_eq!(fs::read(&fixture.target_path).unwrap(), fixture.target_post);
        assert_eq!(fs::read(journal_path(&fixture)).unwrap(), journal);
        let _ = fs::remove_dir_all(fixture.vault);
    }
}

#[test]
fn a_pending_schema_journal_names_its_databases_manifests_and_backups() {
    let fixture = stopped_operation();
    let databases = fixture
        .writes
        .iter()
        .map(|write| write.database_id.clone())
        .collect::<BTreeSet<_>>();
    let relative = |path: &Path| {
        path.strip_prefix(&fixture.vault)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/")
    };

    let summary = pending_summary(&fixture.vault);
    assert_eq!(
        summary.scope,
        BlockedDatabaseScope::Databases(databases.clone())
    );
    let backups = format!("{RECOVERY_ROOT}/{}", fixture.operation_id);
    assert_eq!(
        summary.paths,
        BTreeSet::from([
            relative(&fixture.source_path),
            relative(&fixture.target_path),
            format!("{backups}/0.bin"),
            format!("{backups}/1.bin"),
        ])
    );
    assert!(matches!(
        journal_state(&journal_path(&fixture)),
        crate::database::recovery_scope::JournalState::Pending(ids) if ids == databases
    ));

    recover_pending_relation_schemas(&fixture.vault).unwrap();
    let summary = pending_summary(&fixture.vault);
    assert!(summary.scope.is_empty() && summary.paths.is_empty());
    assert!(matches!(
        journal_state(&journal_path(&fixture)),
        crate::database::recovery_scope::JournalState::Finished
    ));
    let _ = fs::remove_dir_all(fixture.vault);
}
