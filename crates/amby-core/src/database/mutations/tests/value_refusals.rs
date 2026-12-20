//! Value writes raise typed refusals. Each one keeps two answers apart: the desktop reason (what
//! `classify` says of the sentence today) and the CLI/MCP code (what `domain_error` said of the
//! sentence before the refusals were typed). Real calls where one can be made, no hand-written
//! sentences for them.

use super::*;
use crate::database::failure::{classify, FailureReason, Refusal, RefusalDetail, ValueRefusal};
use crate::vault_tools::database::refusal_error;
use crate::vault_tools::database_values::batch_error;

/// The code the exact sentences produced before refusals were typed (`domain_error`).
fn todays_tool_code(sentence: &str) -> &'static str {
    match sentence {
        "outsideWriteScope" => "outsideWriteScope",
        "accessDenied" => "accessDenied",
        "invalidRelation" => "invalidRelation",
        "operationTooLarge" => "operationTooLarge",
        "tooManyRelationTargets" => "tooManyRelationTargets",
        "MCP operation ID reused" => "operationIdReused",
        _ if sentence.contains("operationId was already used") => "operationIdReused",
        _ => refusal_error(Refusal::new(classify(sentence), sentence)),
    }
}

/// Both answers equal today's, and are the expected ones.
fn assert_both(refusal: &Refusal, reason: FailureReason, tool_code: &str) {
    assert_eq!(refusal.reason, reason, "{}", refusal.message);
    assert_eq!(classify(&refusal.message), reason, "{}", refusal.message);
    let code = refusal_error(refusal.clone());
    assert_eq!(
        code,
        todays_tool_code(&refusal.message),
        "{}",
        refusal.message
    );
    assert_eq!(code, tool_code, "{}", refusal.message);
    assert_eq!(
        batch_error(ValueBatchError::Failed(refusal.clone())),
        tool_code
    );
}

fn refusal(error: ValueBatchError) -> Refusal {
    match error {
        ValueBatchError::Failed(refusal) => refusal,
        other => panic!("not a refusal: {other:?}"),
    }
}

struct Fixture {
    vault: PathBuf,
    watcher: SelfWriteTracker,
    database_id: String,
    text_id: String,
    status_id: String,
    note_id: String,
    note_path: PathBuf,
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.vault);
    }
}

fn fixture() -> Fixture {
    let vault = temp_vault();
    let watcher = SelfWriteTracker::new();
    let created = create_database(
        &vault,
        &watcher,
        &CreateDatabaseRequest {
            expected_generation: 1,
            mode: DatabaseCreateMode::Standalone,
            parent_path: Some(vault.to_string_lossy().to_string()),
            note_path: None,
            name: "Tasks".to_owned(),
        },
    )
    .unwrap();
    let mut revision = created.manifest_revision.clone();
    let mut add = |name: &str, kind: &str, options: Vec<String>| {
        let property = create_database_property(
            &vault,
            &watcher,
            &CreateDatabasePropertyRequest {
                expected_generation: 1,
                database_id: created.database_id.clone(),
                expected_manifest_revision: revision.clone(),
                name: name.to_owned(),
                property_type: kind.to_owned(),
                options,
                ..Default::default()
            },
        )
        .unwrap();
        revision = property.manifest_revision.clone();
        property.property_id
    };
    let text_id = add("Notes", "text", Vec::new());
    let status_id = add("Stage", "status", vec!["To do".into(), "Done".into()]);
    let row = crate::database::rows::create_database_row(
        &vault,
        &watcher,
        &crate::database::rows::CreateDatabaseRowRequest {
            expected_generation: 1,
            database_id: created.database_id.clone(),
            title: "Entry".to_owned(),
            template: crate::database::rows::DatabaseRowTemplate::Empty,
            lane: None,
        },
    )
    .unwrap();
    Fixture {
        vault,
        watcher,
        database_id: created.database_id,
        text_id,
        status_id,
        note_id: row.note_id,
        note_path: PathBuf::from(row.note_path),
    }
}

impl Fixture {
    fn revision(&self) -> String {
        raw_revision(&fs::read(&self.note_path).unwrap())
    }

    fn cell(
        &self,
        property_id: &str,
        value: Option<&str>,
        revision: &str,
    ) -> DatabaseValueMutation {
        DatabaseValueMutation {
            note_id: self.note_id.clone(),
            property_id: property_id.to_owned(),
            value_json: value.map(str::to_owned),
            expected_revision: revision.to_owned(),
        }
    }

    fn batch(
        &self,
        operation_id: &str,
        cells: Vec<DatabaseValueMutation>,
    ) -> DatabaseValueBatchRequest {
        DatabaseValueBatchRequest {
            expected_generation: 1,
            database_id: self.database_id.clone(),
            operation_id: operation_id.to_owned(),
            cells,
        }
    }

    fn apply(
        &self,
        request: &DatabaseValueBatchRequest,
    ) -> Result<DatabaseValueBatchResult, ValueBatchError> {
        apply_value_batch_typed(&self.vault, &self.watcher, request, None)
    }
}

const TEXT: &str = r#"{"type":"text","value":"x"}"#;

#[test]
fn value_batch_refusals_are_typed_with_both_todays_mappings() {
    let f = fixture();
    let revision = f.revision();
    let op = || ulid::Ulid::generate().to_string();

    let no_cells = refusal(f.apply(&f.batch(&op(), Vec::new())).unwrap_err());
    assert_both(&no_cells, FailureReason::Failed, "unavailable");

    let no_revision = refusal(
        f.apply(&f.batch(&op(), vec![f.cell(&f.text_id, Some(TEXT), "")]))
            .unwrap_err(),
    );
    assert_both(&no_revision, FailureReason::Failed, "unavailable");

    let bad_ids = refusal(
        f.apply(&f.batch(&op(), vec![f.cell("nope", Some(TEXT), &revision)]))
            .unwrap_err(),
    );
    assert_both(&bad_ids, FailureReason::InvalidValue, "invalidValue");

    let foreign = ulid::Ulid::generate().to_string();
    let not_found = refusal(
        f.apply(&f.batch(&op(), vec![f.cell(&foreign, Some(TEXT), &revision)]))
            .unwrap_err(),
    );
    assert_both(&not_found, FailureReason::NotFound, "notFound");

    for cleared in [None, Some(r#"{"type":"status","optionId":""}"#)] {
        let required = refusal(
            f.apply(&f.batch(&op(), vec![f.cell(&f.status_id, cleared, &revision)]))
                .unwrap_err(),
        );
        assert_both(&required, FailureReason::StatusRequired, "statusRequired");
    }

    let wrong_kind = refusal(
        f.apply(&f.batch(
            &op(),
            vec![f.cell(
                &f.text_id,
                Some(r#"{"type":"number","decimal":"1"}"#),
                &revision,
            )],
        ))
        .unwrap_err(),
    );
    assert_both(&wrong_kind, FailureReason::InvalidValue, "invalidValue");

    // The parser's own words decide this one, as before: the reason stays whatever they say.
    let unparsable = refusal(
        f.apply(&f.batch(&op(), vec![f.cell(&f.text_id, Some("{"), &revision)]))
            .unwrap_err(),
    );
    assert_eq!(unparsable.reason, classify(&unparsable.message));
    assert_eq!(
        refusal_error(unparsable.clone()),
        todays_tool_code(&unparsable.message)
    );

    let mut unknown_database = f.batch(&op(), vec![f.cell(&f.text_id, Some(TEXT), &revision)]);
    unknown_database.database_id = ulid::Ulid::generate().to_string();
    let unknown_database = refusal(f.apply(&unknown_database).unwrap_err());
    assert_eq!(unknown_database.reason, classify(&unknown_database.message));
    assert_eq!(
        refusal_error(unknown_database.clone()),
        todays_tool_code(&unknown_database.message)
    );
}

#[test]
fn a_stale_value_revision_stays_a_revision_conflict_with_its_fields() {
    let f = fixture();
    let request = f.batch(
        &ulid::Ulid::generate().to_string(),
        vec![f.cell(&f.text_id, Some(TEXT), "stale")],
    );
    let error = f.apply(&request).unwrap_err();
    let actual = f.revision();
    match &error {
        ValueBatchError::RevisionConflict {
            note_id,
            actual_revision,
            path,
        } => {
            assert_eq!(note_id, &f.note_id);
            assert_eq!(actual_revision, &actual);
            assert_eq!(path, &f.note_path);
        }
        other => panic!("{other:?}"),
    }
    assert_eq!(batch_error(error.clone()), "revisionConflict");
    assert_eq!(
        classify(&error.to_string()),
        FailureReason::RevisionConflict
    );
    let typed = Refusal::from(error);
    assert_eq!(typed.reason, FailureReason::RevisionConflict);
    assert_eq!(
        typed.message,
        format!("Record revision conflict for {}", f.note_path.display())
    );
}

#[test]
fn a_reused_operation_id_is_typed_in_a_value_batch() {
    let f = fixture();
    let operation_id = format!("mcp-{}", ulid::Ulid::generate().to_string().to_lowercase());
    let request = f.batch(
        &operation_id,
        vec![f.cell(&f.text_id, Some(TEXT), &f.revision())],
    );
    // The tools hand over the canonical vault root.
    let root = f.vault.canonicalize().unwrap();
    apply_scoped_value_batch_as(&root, &f.watcher, &request, "first".to_owned()).unwrap();
    let reused = refusal(
        apply_scoped_value_batch_as(&root, &f.watcher, &request, "second".to_owned()).unwrap_err(),
    );
    assert_both(&reused, FailureReason::Failed, "operationIdReused");
    assert_eq!(
        reused.detail,
        Some(RefusalDetail::Value(ValueRefusal::OperationIdReused))
    );
}

fn locked(path: &Path) {
    let mut json: serde_json::Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
    json["locked"] = serde_json::Value::Bool(true);
    fs::write(path, serde_json::to_vec_pretty(&json).unwrap()).unwrap();
}

#[test]
fn relation_value_refusals_are_typed_with_both_todays_mappings() {
    let fixture = relation_fixture();
    let revision = raw_revision(&fixture.source_bytes);
    let target = || vec![fixture.target_note_id.clone()];
    let call = |request: UpdateDatabaseRelationValueRequest| {
        update_database_relation_value(&fixture.vault, &fixture.watcher, &request, None)
            .unwrap_err()
    };
    let check = |refusal: &Refusal, reason: FailureReason, code: &str| {
        assert_eq!(refusal.reason, reason, "{}", refusal.message);
        assert_eq!(classify(&refusal.message), reason, "{}", refusal.message);
        let tool = refusal_error(refusal.clone());
        assert_eq!(
            tool,
            todays_tool_code(&refusal.message),
            "{}",
            refusal.message
        );
        assert_eq!(tool, code, "{}", refusal.message);
    };

    check(
        &call(relation_request(&fixture, String::new(), target())),
        FailureReason::RelationInvalid,
        "invalidRelation",
    );
    let mut bad_note = relation_request(&fixture, revision.clone(), target());
    bad_note.note_id = "nope".to_owned();
    check(&call(bad_note), FailureReason::InvalidValue, "invalidValue");
    let mut missing = relation_request(&fixture, revision.clone(), target());
    missing.property_id = ulid::Ulid::generate().to_string();
    check(&call(missing), FailureReason::NotFound, "notFound");
    check(
        &call(relation_request(
            &fixture,
            revision.clone(),
            vec!["nope".to_owned()],
        )),
        FailureReason::InvalidValue,
        "invalidValue",
    );
    check(
        &call(relation_request(&fixture, "stale".to_owned(), target())),
        FailureReason::RevisionConflict,
        "revisionConflict",
    );

    // A scoped call outside its folder.
    let elsewhere = fixture.vault.join("elsewhere");
    fs::create_dir_all(&elsewhere).unwrap();
    let outside = crate::database::mutations::update_scoped_relation_value(
        &fixture.vault,
        &fixture.watcher,
        &relation_request(&fixture, revision.clone(), target()),
        &elsewhere,
        true,
    )
    .unwrap_err();
    check(&outside, FailureReason::Failed, "outsideWriteScope");
    assert_eq!(
        outside.detail,
        Some(RefusalDetail::Value(ValueRefusal::OutsideWriteScope))
    );

    // The same operation ID with another request.
    let first = relation_request(&fixture, revision.clone(), target());
    update_database_relation_value(&fixture.vault, &fixture.watcher, &first, None).unwrap();
    let mut again = relation_request(&fixture, revision.clone(), Vec::new());
    again.operation_id = first.operation_id.clone();
    let reused = call(again);
    check(&reused, FailureReason::RelationInvalid, "operationIdReused");
    assert_eq!(
        reused.detail,
        Some(RefusalDetail::Value(ValueRefusal::OperationIdReused))
    );

    // Locked: the source database, then the target database.
    let fixture2 = relation_fixture();
    let revision2 = raw_revision(&fixture2.source_bytes);
    locked(&fixture2.target_manifest_path);
    let target_locked = update_database_relation_value(
        &fixture2.vault,
        &fixture2.watcher,
        &relation_request(
            &fixture2,
            revision2.clone(),
            vec![fixture2.target_note_id.clone()],
        ),
        None,
    )
    .unwrap_err();
    check(&target_locked, FailureReason::Locked, "locked");
    locked(&fixture2.source_manifest_path);
    let source_locked = update_database_relation_value(
        &fixture2.vault,
        &fixture2.watcher,
        &relation_request(&fixture2, revision2, vec![fixture2.target_note_id.clone()]),
        None,
    )
    .unwrap_err();
    check(&source_locked, FailureReason::Locked, "locked");
    let _ = fs::remove_dir_all(&fixture.vault);
    let _ = fs::remove_dir_all(&fixture2.vault);
}

#[test]
fn tool_coded_sentences_that_no_real_call_reaches_here_are_typed_too() {
    for (kind, sentence, reason, code) in [
        (
            ValueRefusal::InvalidRelation,
            "invalidRelation",
            FailureReason::RelationInvalid,
            "invalidRelation",
        ),
        (
            ValueRefusal::TooManyRelationTargets,
            "tooManyRelationTargets",
            FailureReason::RelationInvalid,
            "tooManyRelationTargets",
        ),
        (
            ValueRefusal::OperationTooLarge,
            "operationTooLarge",
            FailureReason::Failed,
            "operationTooLarge",
        ),
        (
            ValueRefusal::OutsideWriteScope,
            "outsideWriteScope",
            FailureReason::Failed,
            "outsideWriteScope",
        ),
        (
            ValueRefusal::AccessDenied,
            "accessDenied",
            FailureReason::Failed,
            "accessDenied",
        ),
        (
            ValueRefusal::OperationIdReused,
            "MCP operation ID reused",
            FailureReason::Failed,
            "operationIdReused",
        ),
    ] {
        let typed = Refusal::value(kind, sentence);
        assert_eq!(typed.reason, reason, "{sentence}");
        assert_eq!(classify(sentence), reason, "{sentence}");
        assert_eq!(refusal_error(typed.clone()), code, "{sentence}");
        assert_eq!(todays_tool_code(sentence), code, "{sentence}");
        // The untyped path (a helper that returns the bare sentence) agrees.
        let classified = Refusal::classified(sentence);
        assert_eq!(classified.reason, reason, "{sentence}");
        assert_eq!(refusal_error(classified), code, "{sentence}");
        // Other words keep the answers.
        let reworded = Refusal::value_as(kind, reason, "something entirely different");
        assert_eq!(reworded.reason, reason);
        assert_eq!(refusal_error(reworded), code);
    }
    for sentence in [
        "operationId was already used for a different batch",
        "Relation operationId was already used for a different request",
    ] {
        let classified = Refusal::classified(sentence);
        assert_eq!(classified.reason, classify(sentence), "{sentence}");
        assert_eq!(refusal_error(classified), "operationIdReused", "{sentence}");
    }
}

#[test]
fn a_typed_value_refusal_keeps_its_reason_and_code_whatever_its_words() {
    let renamed = Refusal::new(FailureReason::StatusRequired, "brand new words");
    assert_eq!(refusal_error(renamed.clone()), "statusRequired");
    assert_eq!(
        ValueBatchError::from(renamed.clone()),
        ValueBatchError::Failed(renamed.clone())
    );
    assert_eq!(
        batch_error(ValueBatchError::Failed(renamed)),
        "statusRequired"
    );
    // An untyped sentence still goes through `classify`.
    let untyped = ValueBatchError::from("Database is locked".to_owned());
    assert_eq!(
        untyped,
        ValueBatchError::Failed(Refusal::classified("Database is locked"))
    );
    assert_eq!(batch_error(untyped), "locked");
}

#[test]
fn property_keys_cannot_impersonate_reasons_on_refused_yaml_writes() {
    for key in ["revision conflict", "not found", "rolled back"] {
        let vault = temp_vault();
        let watcher = SelfWriteTracker::new();
        let created = create_database(
            &vault,
            &watcher,
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Standalone,
                parent_path: Some(vault.to_string_lossy().to_string()),
                note_path: None,
                name: "Tasks".to_owned(),
            },
        )
        .unwrap();
        let prop = create_database_property(
            &vault,
            &watcher,
            &CreateDatabasePropertyRequest {
                expected_generation: 1,
                database_id: created.database_id.clone(),
                expected_manifest_revision: created.manifest_revision.clone(),
                name: key.to_owned(),
                property_type: "text".to_owned(),
                options: Vec::new(),
                ..Default::default()
            },
        )
        .unwrap();

        // 1. Row creation: a multiline text value is refused as UnsupportedValue.
        let mut initial = std::collections::BTreeMap::new();
        initial.insert(
            prop.property_id.clone(),
            Some(PropertyValue::Text {
                value: "line1\nline2".to_owned(),
                extra: Default::default(),
            }),
        );
        let row_err = crate::database::rows::create_database_row_with_overrides(
            &vault,
            &watcher,
            &crate::database::rows::CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: created.database_id.clone(),
                title: "Bad Row".to_owned(),
                template: crate::database::rows::DatabaseRowTemplate::Empty,
                lane: None,
            },
            &initial,
            None,
        )
        .unwrap_err();
        assert_eq!(row_err.reason, FailureReason::InvalidValue, "row {key}");
        assert_eq!(refusal_error(row_err.clone()), "invalidValue", "row {key}");
        assert!(
            row_err
                .message
                .starts_with(&format!("Value cannot be written under {key}: ")),
            "row {key}: {}",
            row_err.message
        );

        // 2. Value batch: updating a block scalar is refused as ComplexValue.
        let row = crate::database::rows::create_database_row(
            &vault,
            &watcher,
            &crate::database::rows::CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: created.database_id.clone(),
                title: "Entry".to_owned(),
                template: crate::database::rows::DatabaseRowTemplate::Empty,
                lane: None,
            },
        )
        .unwrap();
        let note_path = PathBuf::from(&row.note_path);
        let block_note = format!(
            "---\namby-id: {}\namby-title: \"Entry\"\n{key}: |\n  line1\n  line2\n---\nBody\n",
            row.note_id
        );
        fs::write(&note_path, &block_note).unwrap();
        let revision = raw_revision(block_note.as_bytes());
        let batch_err = refusal(
            apply_value_batch_typed(
                &vault,
                &watcher,
                &DatabaseValueBatchRequest {
                    expected_generation: 1,
                    database_id: created.database_id,
                    operation_id: ulid::Ulid::generate().to_string(),
                    cells: vec![DatabaseValueMutation {
                        note_id: row.note_id,
                        property_id: prop.property_id,
                        value_json: Some(TEXT.to_owned()),
                        expected_revision: revision,
                    }],
                },
                None,
            )
            .unwrap_err(),
        );
        assert_eq!(
            batch_err.reason,
            FailureReason::InvalidConfig,
            "batch {key}"
        );
        assert_eq!(
            refusal_error(batch_err.clone()),
            "invalidArguments",
            "batch {key}"
        );
        assert!(
            batch_err
                .message
                .contains("has an unsupported, anchored, or multiline value"),
            "batch {key}: {}",
            batch_err.message
        );

        let _ = fs::remove_dir_all(&vault);
    }
}
