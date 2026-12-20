//! The reason a person is told, read from refusals the write paths really raise (no hand-written
//! sentences): a change in a message that drops its reason fails here.

use super::*;
use crate::database::failure::{classify, FailureReason};

fn standalone(vault: &Path, watcher: &SelfWriteTracker, name: &str) -> CreatedDatabase {
    create_database(
        vault,
        watcher,
        &CreateDatabaseRequest {
            expected_generation: 1,
            mode: DatabaseCreateMode::Standalone,
            parent_path: Some(vault.to_string_lossy().to_string()),
            note_path: None,
            name: name.to_owned(),
        },
    )
    .unwrap()
}

fn new_property(
    created: &CreatedDatabase,
    revision: &str,
    name: &str,
    property_type: &str,
) -> CreateDatabasePropertyRequest {
    CreateDatabasePropertyRequest {
        expected_generation: 1,
        database_id: created.database_id.clone(),
        expected_manifest_revision: revision.to_owned(),
        name: name.to_owned(),
        property_type: property_type.to_owned(),
        ..Default::default()
    }
}

#[test]
fn a_stale_manifest_revision_is_a_revision_conflict() {
    let vault = temp_vault();
    let watcher = SelfWriteTracker::new();
    let created = standalone(&vault, &watcher, "Projects");
    create_database_property(
        &vault,
        &watcher,
        &new_property(&created, &created.manifest_revision, "A", "text"),
    )
    .unwrap();
    let stale = create_database_property(
        &vault,
        &watcher,
        &new_property(&created, &created.manifest_revision, "B", "text"),
    )
    .unwrap_err();
    assert_typed(&stale, FailureReason::RevisionConflict);
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn a_repeated_property_name_is_name_taken_and_an_empty_one_is_invalid() {
    let vault = temp_vault();
    let watcher = SelfWriteTracker::new();
    let created = standalone(&vault, &watcher, "Projects");
    let first = create_database_property(
        &vault,
        &watcher,
        &new_property(&created, &created.manifest_revision, "Price", "number"),
    )
    .unwrap();
    let twice = create_database_property(
        &vault,
        &watcher,
        &new_property(&created, &first.manifest_revision, "Price", "number"),
    )
    .unwrap_err();
    assert_typed(&twice, FailureReason::NameTaken);
    let empty = create_database_property(
        &vault,
        &watcher,
        &new_property(&created, &first.manifest_revision, "  ", "number"),
    )
    .unwrap_err();
    assert_typed(&empty, FailureReason::InvalidName);
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn a_broken_formula_is_formula_invalid() {
    let vault = temp_vault();
    let watcher = SelfWriteTracker::new();
    let created = standalone(&vault, &watcher, "Calc");
    let formula = create_database_property(
        &vault,
        &watcher,
        &CreateDatabasePropertyRequest {
            formula_expression: Some("1 + 1".to_owned()),
            ..new_property(&created, &created.manifest_revision, "Total", "formula")
        },
    )
    .unwrap();
    let error = update_database_property_config(
        &vault,
        &watcher,
        &UpdateDatabasePropertyConfigRequest {
            expected_generation: 1,
            database_id: created.database_id.clone(),
            property_id: formula.property_id.clone(),
            expected_manifest_revision: formula.manifest_revision.clone(),
            formula_expression: Some("1 +".to_owned()),
            ..Default::default()
        },
    )
    .unwrap_err();
    assert_typed(&error, FailureReason::FormulaInvalid);
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn a_setting_that_does_not_fit_the_property_is_invalid_config() {
    let (vault, watcher, created, text) = option_fixture("text", &[]);
    let error = update_database_property_config(
        &vault,
        &watcher,
        &UpdateDatabasePropertyConfigRequest {
            expected_generation: 1,
            database_id: created.database_id.clone(),
            property_id: text.property_id.clone(),
            expected_manifest_revision: text.manifest_revision.clone(),
            allow_range: Some(true),
            ..Default::default()
        },
    )
    .unwrap_err();
    assert_typed(&error, FailureReason::InvalidConfig);
    let _ = fs::remove_dir_all(vault);
}

/// A database with the properties "A" (text) and "B" (text); returns it and its revision.
fn two_properties(
    vault: &Path,
    watcher: &SelfWriteTracker,
) -> (CreatedDatabase, String, String, String) {
    let created = standalone(vault, watcher, "Edits");
    let a = create_database_property(
        vault,
        watcher,
        &new_property(&created, &created.manifest_revision, "A", "text"),
    )
    .unwrap();
    let b = create_database_property(
        vault,
        watcher,
        &new_property(&created, &a.manifest_revision, "B", "text"),
    )
    .unwrap();
    (created, a.property_id, b.property_id, b.manifest_revision)
}

fn rename_request(
    created: &CreatedDatabase,
    property_id: &str,
    revision: &str,
    name: &str,
) -> RenameDatabasePropertyRequest {
    RenameDatabasePropertyRequest {
        expected_generation: 1,
        database_id: created.database_id.clone(),
        property_id: property_id.to_owned(),
        expected_manifest_revision: revision.to_owned(),
        name: name.to_owned(),
    }
}

fn delete_request(
    created: &CreatedDatabase,
    property_id: &str,
    revision: &str,
) -> DeleteDatabasePropertyRequest {
    DeleteDatabasePropertyRequest {
        expected_generation: 1,
        database_id: created.database_id.clone(),
        property_id: property_id.to_owned(),
        expected_manifest_revision: revision.to_owned(),
    }
}

fn reorder_request(
    created: &CreatedDatabase,
    property_ids: Vec<String>,
    revision: &str,
) -> ReorderDatabasePropertiesRequest {
    ReorderDatabasePropertiesRequest {
        expected_generation: 1,
        database_id: created.database_id.clone(),
        property_ids,
        expected_manifest_revision: revision.to_owned(),
    }
}

/// The typed reason of a refusal equals the reason the sentence is classified to today.
fn assert_typed(refusal: &crate::database::failure::Refusal, expected: FailureReason) {
    assert_eq!(refusal.reason, expected, "{}", refusal.message);
    assert_eq!(classify(&refusal.message), expected, "{}", refusal.message);
}

#[test]
fn property_rename_refusals_are_typed_with_todays_reasons() {
    let vault = temp_vault();
    let watcher = SelfWriteTracker::new();
    let (created, a, _b, revision) = two_properties(&vault, &watcher);
    let taken = rename_database_property(
        &vault,
        &watcher,
        &rename_request(&created, &a, &revision, "b"),
    )
    .unwrap_err();
    assert_typed(&taken, FailureReason::NameTaken);
    let empty = rename_database_property(
        &vault,
        &watcher,
        &rename_request(&created, &a, &revision, "  "),
    )
    .unwrap_err();
    assert_typed(&empty, FailureReason::InvalidName);
    let stale = rename_database_property(
        &vault,
        &watcher,
        &rename_request(&created, &a, &created.manifest_revision, "C"),
    )
    .unwrap_err();
    assert_typed(&stale, FailureReason::RevisionConflict);
    let missing = rename_database_property(
        &vault,
        &watcher,
        &rename_request(&created, "nope", &revision, "C"),
    )
    .unwrap_err();
    assert_typed(&missing, FailureReason::InvalidName);
    let mut unknown = rename_request(&created, &a, &revision, "C");
    unknown.database_id = "01ARZ3NDEKTSV4RRFFQ69G5FAV".to_owned();
    assert_typed(
        &rename_database_property(&vault, &watcher, &unknown).unwrap_err(),
        FailureReason::NotFound,
    );
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn property_delete_and_reorder_refusals_are_typed_with_todays_reasons() {
    let vault = temp_vault();
    let watcher = SelfWriteTracker::new();
    let (created, a, b, revision) = two_properties(&vault, &watcher);
    let stale = delete_database_property(
        &vault,
        &watcher,
        &delete_request(&created, &a, &created.manifest_revision),
    )
    .unwrap_err();
    assert_typed(&stale, FailureReason::RevisionConflict);
    let missing = delete_database_property(
        &vault,
        &watcher,
        &delete_request(&created, "nope", &revision),
    )
    .unwrap_err();
    assert_typed(&missing, FailureReason::NotFound);
    let stale = reorder_database_properties(
        &vault,
        &watcher,
        &reorder_request(
            &created,
            vec![b.clone(), a.clone()],
            &created.manifest_revision,
        ),
    )
    .unwrap_err();
    assert_typed(&stale, FailureReason::RevisionConflict);
    let incomplete = reorder_database_properties(
        &vault,
        &watcher,
        &reorder_request(&created, vec![a.clone()], &revision),
    )
    .unwrap_err();
    assert_typed(&incomplete, FailureReason::InvalidConfig);
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn a_locked_database_refuses_property_edits_as_locked() {
    let vault = temp_vault();
    let watcher = SelfWriteTracker::new();
    let (created, a, b, _) = two_properties(&vault, &watcher);
    let manifest = crate::database::discovery::manifest_path_for_container(
        &find_database_container(&vault, &created.database_id).unwrap(),
    );
    let mut json: serde_json::Value =
        serde_json::from_slice(&fs::read(&manifest).unwrap()).unwrap();
    json["locked"] = serde_json::Value::Bool(true);
    let bytes = serde_json::to_vec_pretty(&json).unwrap();
    fs::write(&manifest, &bytes).unwrap();
    let revision = crate::database::format::raw_revision(&bytes);
    assert_typed(
        &rename_database_property(
            &vault,
            &watcher,
            &rename_request(&created, &a, &revision, "C"),
        )
        .unwrap_err(),
        FailureReason::Locked,
    );
    assert_typed(
        &delete_database_property(&vault, &watcher, &delete_request(&created, &a, &revision))
            .unwrap_err(),
        FailureReason::Locked,
    );
    assert_typed(
        &reorder_database_properties(
            &vault,
            &watcher,
            &reorder_request(&created, vec![b, a], &revision),
        )
        .unwrap_err(),
        FailureReason::Locked,
    );
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn a_refusal_keeps_its_typed_reason_whatever_its_words() {
    use crate::database::failure::Refusal;
    use crate::database::model::DatabaseError;
    let refusal = Refusal::new(FailureReason::NameTaken, "entirely different words");
    match DatabaseError::refused("databasePropertyRenameFailed", refusal) {
        DatabaseError::Failed {
            code,
            reason,
            message,
        } => {
            assert_eq!(code, "databasePropertyRenameFailed");
            assert_eq!(reason, FailureReason::NameTaken);
            assert_eq!(message, "entirely different words");
        }
        other => panic!("{other:?}"),
    }
    let untyped = Refusal::classified("Database is locked");
    assert_eq!(untyped.reason, FailureReason::Locked);
    assert_eq!(String::from(untyped), "Database is locked");
    // The vault-tool code comes from the typed reason, not from the sentence.
    let refusal = Refusal::new(FailureReason::NameTaken, "entirely different words");
    assert_eq!(
        crate::vault_tools::database::refusal_error(refusal),
        "mutationConflict"
    );
}

#[test]
fn database_refusal_contract() {
    use crate::database::failure::check_refusal;
    let vault = temp_vault();
    let watcher = SelfWriteTracker::new();
    let created = standalone(&vault, &watcher, "Tasks");
    let invalid = CreateDatabaseRequest {
        expected_generation: 1,
        mode: DatabaseCreateMode::Standalone,
        parent_path: None,
        note_path: None,
        name: "..".into(),
    };
    check_refusal(
        create_database(&vault, &watcher, &invalid).unwrap_err(),
        "databaseCreateFailed",
        "Invalid database name",
        "invalid_name",
        "invalidArguments",
    );
    let rename = RenameDatabaseRequest {
        expected_generation: 1,
        database_id: created.database_id,
        expected_manifest_revision: "stale".into(),
        name: "Renamed".into(),
    };
    check_refusal(
        rename_database(&vault, &watcher, &rename).unwrap_err(),
        "databaseRenameFailed",
        "Manifest revision conflict",
        "revision_conflict",
        "revisionConflict",
    );
    std::fs::remove_dir_all(vault).unwrap();
}
