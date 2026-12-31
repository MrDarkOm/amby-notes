use super::*;
use crate::database::model::DatabaseError;
use crate::database::query::QueryFailure;
use serde_json::json;

/// Sentences the write paths really raise (copied from the sources that raise them), with the
/// reason a person is told. Add a row when a refusal gets its own text in the interface.
const SENTENCES: &[(&str, FailureReason)] = &[
    (
        "Manifest revision conflict",
        FailureReason::RevisionConflict,
    ),
    ("View revision conflict", FailureReason::RevisionConflict),
    (
        "Target manifest revision conflict",
        FailureReason::RevisionConflict,
    ),
    (
        "Related manifest revision conflict",
        FailureReason::RevisionConflict,
    ),
    ("Record revision conflict", FailureReason::RevisionConflict),
    (
        "Relation source revision conflict",
        FailureReason::RevisionConflict,
    ),
    (
        "Note changed during YAML sync",
        FailureReason::RevisionConflict,
    ),
    (
        "Relation target path changed before publication",
        FailureReason::RevisionConflict,
    ),
    ("Database is locked", FailureReason::Locked),
    ("Target database is locked", FailureReason::Locked),
    ("Related database is locked", FailureReason::Locked),
    ("Database is read-only", FailureReason::ReadOnly),
    (
        "Related database manifest is read-only",
        FailureReason::ReadOnly,
    ),
    (
        "View is read-only because its format is unsupported",
        FailureReason::ReadOnly,
    ),
    (
        "View was not found in the manifest",
        FailureReason::NotFound,
    ),
    ("Property was not found", FailureReason::NotFound),
    ("Database row was not found", FailureReason::NotFound),
    ("Row does not belong to database", FailureReason::NotFound),
    (
        "Relation property not found: 01J00000000000000000000001",
        FailureReason::NotFound,
    ),
    (
        "A property with this name already exists",
        FailureReason::NameTaken,
    ),
    ("File already exists: Notes/A.md", FailureReason::NameTaken),
    (
        "A Status cannot be cleared: 01J00000000000000000000001 always has a value",
        FailureReason::StatusRequired,
    ),
    ("Property name is required", FailureReason::InvalidName),
    ("View name is invalid", FailureReason::InvalidName),
    ("Invalid database name", FailureReason::InvalidName),
    ("Invalid row title", FailureReason::InvalidName),
    ("Property cannot be renamed", FailureReason::InvalidName),
    (
        "Property type can only be changed after its existing values are cleared",
        FailureReason::ValuesNotEmpty,
    ),
    (
        "Date time and range settings can only change after the existing values are cleared",
        FailureReason::ValuesNotEmpty,
    ),
    (
        "Property type cannot be changed while another property depends on it",
        FailureReason::HasDependents,
    ),
    (
        "Invalid formula: unexpected end",
        FailureReason::FormulaInvalid,
    ),
    (
        "Formula expression is required",
        FailureReason::FormulaInvalid,
    ),
    (
        "The last database view cannot be deleted",
        FailureReason::LastView,
    ),
    (
        "Only one option can be the default",
        FailureReason::InvalidConfig,
    ),
    (
        "Option color must be a #rrggbb value",
        FailureReason::InvalidConfig,
    ),
    ("Too many options", FailureReason::InvalidConfig),
    (
        "These settings do not apply to this property",
        FailureReason::InvalidConfig,
    ),
    (
        "Property rename would make the database manifest invalid",
        FailureReason::InvalidConfig,
    ),
    ("Unsupported property type", FailureReason::InvalidConfig),
    (
        "Related inverse property is not reciprocal",
        FailureReason::RelationInvalid,
    ),
    (
        "Invalid Relation target database ID",
        FailureReason::RelationInvalid,
    ),
    (
        "Inverse property is not a relation",
        FailureReason::RelationInvalid,
    ),
    (
        "noteId and propertyId must be canonical ULIDs",
        FailureReason::InvalidValue,
    ),
    (
        "Invalid value for Price: expected a number",
        FailureReason::InvalidValue,
    ),
    (
        "Source asset exceeds the attachment size limit",
        FailureReason::TooLarge,
    ),
    (
        "Generated database JSON is too large",
        FailureReason::TooLarge,
    ),
    (
        "Undo failed during atomic write; rolled back: disk full",
        FailureReason::RolledBack,
    ),
    (
        "file changed externally; rollback refused",
        FailureReason::RecoveryRequired,
    ),
    (
        "An unfinished Relation schema operation requires vault recovery",
        FailureReason::RecoveryRequired,
    ),
    (
        "YAML and database values changed independently; choose a field value",
        FailureReason::YamlConflict,
    ),
    (
        "Failed to read Notes/A.md: No such file or directory",
        FailureReason::Io,
    ),
    ("Cannot scan vault: permission denied", FailureReason::Io),
    ("Something nobody classified", FailureReason::Failed),
];

#[test]
fn every_known_sentence_has_its_reason() {
    for (sentence, expected) in SENTENCES {
        assert_eq!(classify(sentence), *expected, "{sentence}");
    }
}

#[test]
fn the_reason_ignores_letter_case_and_the_text_around_the_sentence() {
    assert_eq!(
        classify("Operation failed: MANIFEST REVISION CONFLICT (expected abc)"),
        FailureReason::RevisionConflict
    );
}

#[test]
fn a_locked_database_is_a_lock_even_when_it_is_the_related_one() {
    assert_eq!(
        classify("Related database is locked"),
        FailureReason::Locked
    );
}

#[test]
fn a_command_failure_carries_its_command_code_and_the_reason() {
    let error = DatabaseError::refused(
        "databaseRenameFailed",
        Refusal::new(
            FailureReason::RevisionConflict,
            "Manifest revision conflict",
        ),
    );
    assert_eq!(
        serde_json::to_value(&error).unwrap(),
        json!({
            "kind": "failed",
            "code": "databaseRenameFailed",
            "reason": "revision_conflict",
            "message": "Manifest revision conflict",
        })
    );
}

#[test]
fn reasons_are_serialised_in_snake_case() {
    let names: Vec<String> = [
        FailureReason::RevisionConflict,
        FailureReason::ValuesNotEmpty,
        FailureReason::StaleCursor,
        FailureReason::Failed,
    ]
    .iter()
    .map(|reason| {
        serde_json::to_value(reason)
            .unwrap()
            .as_str()
            .unwrap()
            .to_owned()
    })
    .collect();
    assert_eq!(
        names,
        [
            "revision_conflict",
            "values_not_empty",
            "stale_cursor",
            "failed"
        ]
    );
}

#[test]
fn query_failures_keep_their_own_code_and_get_a_reason() {
    let stale: DatabaseError = QueryFailure::for_test("staleCursor", "Cursor is stale").into();
    assert!(matches!(
        stale,
        DatabaseError::Failed { ref code, reason: FailureReason::StaleCursor, .. }
            if code == "staleCursor"
    ));
    let missing: DatabaseError = QueryFailure::for_test("databaseNotFound", "no").into();
    assert!(matches!(
        missing,
        DatabaseError::Failed {
            reason: FailureReason::NotFound,
            ..
        }
    ));
    let operand: DatabaseError = QueryFailure::for_test("invalidOperand", "bad").into();
    assert!(matches!(
        operand,
        DatabaseError::Failed {
            reason: FailureReason::InvalidConfig,
            ..
        }
    ));
    let other: DatabaseError = QueryFailure::for_test("queryFailed", "sql").into();
    assert!(matches!(
        other,
        DatabaseError::Failed {
            reason: FailureReason::Failed,
            ..
        }
    ));
}

#[test]
fn format_refusals_preserve_desktop_and_tool_codes() {
    use crate::database::format::{FormatError::*, ReadOnlyReason};
    for (error, reason, tool) in [
        (Empty, "failed", "unavailable"),
        (TooLarge { bytes: 4, limit: 3 }, "failed", "unavailable"),
        (TooDeep { depth: 4, limit: 3 }, "failed", "unavailable"),
        (InvalidUtf8, "failed", "unavailable"),
        (
            InvalidJson("unexpected token".into()),
            "invalid_value",
            "invalidValue",
        ),
        (
            // The parser's own words do not choose the reason.
            InvalidJson("unknown field".into()),
            "invalid_value",
            "invalidValue",
        ),
        (NotAnObject, "invalid_value", "invalidValue"),
        (MissingField("format"), "failed", "unavailable"),
        (
            WrongFormat {
                expected: "manifest",
                actual: "other".into(),
            },
            "failed",
            "unavailable",
        ),
        (InvalidFormatVersion, "invalid_value", "invalidValue"),
        (
            UnsupportedFormatVersion { actual: 99 },
            "read_only",
            "readOnly",
        ),
        (ReadOnly(ReadOnlyReason::Utf8Bom), "read_only", "readOnly"),
        (
            Serialization("non-finite".into()),
            "invalid_value",
            "invalidValue",
        ),
    ] {
        let message = error.to_string();
        check_refusal(error.into(), "databaseRenameFailed", &message, reason, tool);
    }
}

#[test]
fn a_format_name_cannot_impersonate_a_database_conflict() {
    let refusal = Refusal::from(crate::database::format::FormatError::WrongFormat {
        expected: "manifest",
        actual: "revision conflict".into(),
    });
    assert_eq!(refusal.reason, FailureReason::Failed);
}

#[test]
fn explicit_reasons_keep_what_the_old_sentences_classified_to() {
    let utf8_err = String::from_utf8(vec![0xff]).unwrap_err().to_string();
    let completion_err = "Relation files were written but completion could not be recorded for operation op-1: disk full; recovery journal retained";
    let cases = [
        // relation_value: completion not recorded
        (
            completion_err,
            "databaseRelationWriteFailed",
            FailureReason::RecoveryRequired,
            "recovery_required",
            "recoveryRequired",
        ),
        // relation_recovery::replay
        (
            "Relation operation is marked completed but its result was not recorded",
            "databaseRelationWriteFailed",
            FailureReason::RelationInvalid,
            "relation_invalid",
            "invalidRelation",
        ),
        (
            "Relation operation was rolled back; use a new operationId",
            "databaseRelationWriteFailed",
            FailureReason::RolledBack,
            "rolled_back",
            "rolledBack",
        ),
        (
            "Relation operation requires recovery before retrying",
            "databaseRelationWriteFailed",
            FailureReason::RecoveryRequired,
            "recovery_required",
            "recoveryRequired",
        ),
        // value_batch
        (
            utf8_err.as_str(),
            "databaseValueWriteFailed",
            FailureReason::InvalidValue,
            "invalid_value",
            "invalidValue",
        ),
        (
            "Property has no storage key or name",
            "databaseValueWriteFailed",
            FailureReason::Failed,
            "failed",
            "unavailable",
        ),
        // desktop commands
        (
            "Unknown database watcher change kind",
            "invalidDatabaseChange",
            FailureReason::InvalidConfig,
            "invalid_config",
            "invalidArguments",
        ),
        (
            "moduleDisabled",
            "databaseCreateFailed",
            FailureReason::Failed,
            "failed",
            "unavailable",
        ),
        (
            "invalidDatabase",
            "databaseGuideFailed",
            FailureReason::Failed,
            "failed",
            "unavailable",
        ),
        (
            "notFound",
            "databaseGuideFailed",
            FailureReason::Failed,
            "failed",
            "unavailable",
        ),
        (
            "ambiguousDatabase",
            "databaseGuideFailed",
            FailureReason::Failed,
            "failed",
            "unavailable",
        ),
        (
            "unavailable",
            "databaseGuideFailed",
            FailureReason::Failed,
            "failed",
            "unavailable",
        ),
        (
            "noteId must be a canonical ULID",
            "invalidNoteId",
            FailureReason::InvalidValue,
            "invalid_value",
            "invalidValue",
        ),
    ];

    for (sentence, code, expected_reason, reason_wire, tool_code) in cases {
        assert_eq!(classify(sentence), expected_reason, "{sentence}");
        let classified = Refusal::classified(sentence);
        assert_eq!(classified.tool_code(), None, "{sentence}");
        check_refusal(classified, code, sentence, reason_wire, tool_code);
        check_refusal(
            Refusal::new(expected_reason, sentence),
            code,
            sentence,
            reason_wire,
            tool_code,
        );
    }
}

#[test]
fn yaml_binding_helper_sentences_are_pinned() {
    let cases = [
        // validate_binding_key
        (
            "YAML binding key is not a safe top-level key",
            FailureReason::Failed,
        ),
        // yaml_inline_value
        (
            "YAML binding value must be a scalar, inline sequence, or inline mapping",
            FailureReason::InvalidValue,
        ),
        // split_frontmatter / frontmatter_yaml_offsets
        (
            "YAML binding requires a closed frontmatter envelope",
            FailureReason::Failed,
        ),
        ("YAML frontmatter is too large", FailureReason::TooLarge),
        (
            "YAML frontmatter boundary is inconsistent",
            FailureReason::Failed,
        ),
        // parse_yaml
        (
            "Invalid frontmatter YAML: did not find expected key",
            FailureReason::InvalidValue,
        ),
        // non-mapping root
        (
            "YAML binding requires a mapping frontmatter root",
            FailureReason::Failed,
        ),
        // parse_top_level_key
        (
            "Unsupported top-level YAML key 'bad': unexpected token",
            FailureReason::InvalidConfig,
        ),
        (
            "Unsupported top-level YAML key 'bad'",
            FailureReason::InvalidConfig,
        ),
        (
            "Unsupported non-string top-level YAML key '1'",
            FailureReason::InvalidConfig,
        ),
        // validate_mapping_entries
        ("YAML binding key is duplicated", FailureReason::Failed),
        (
            "Unsupported YAML mapping representation; only explicit top-level entries can be mutated",
            FailureReason::InvalidConfig,
        ),
        (
            "Unsupported YAML mapping key representation",
            FailureReason::InvalidConfig,
        ),
        // duplicate key in replace/remove
        ("YAML binding key 'status' is duplicated", FailureReason::Failed),
        // complex / anchored / multiline value
        (
            "YAML binding key 'status' has an unsupported, anchored, or multiline value",
            FailureReason::InvalidConfig,
        ),
        // validate_yaml_mapping_change
        (
            "YAML binding update produced an invalid frontmatter envelope",
            FailureReason::InvalidValue,
        ),
        (
            "YAML binding update produced invalid frontmatter: unexpected token",
            FailureReason::InvalidValue,
        ),
        (
            "YAML binding update changed more than the requested top-level key",
            FailureReason::Failed,
        ),
    ];

    for (sentence, expected_reason) in cases {
        assert_eq!(classify(sentence), expected_reason, "{sentence}");
    }
}

#[test]
fn yaml_binding_error_kinds_preserve_pinned_reasons_and_ignore_key_words() {
    use crate::frontmatter::{YamlBindingError, YamlBindingErrorKind::*};
    for (kind, message, reason, tool_code) in [
        (
            UnsafeKey,
            "YAML binding key is not a safe top-level key",
            FailureReason::Failed,
            "unavailable",
        ),
        (
            ValueSerialize,
            "serialization error",
            FailureReason::Failed,
            "unavailable",
        ),
        (
            UnsupportedValue,
            "YAML binding value must be a scalar, inline sequence, or inline mapping",
            FailureReason::InvalidValue,
            "invalidValue",
        ),
        (
            MissingEnvelope,
            "YAML binding requires a closed frontmatter envelope",
            FailureReason::Failed,
            "unavailable",
        ),
        (
            FrontmatterTooLarge,
            "YAML frontmatter is too large",
            FailureReason::TooLarge,
            "unavailable",
        ),
        (
            InconsistentBoundary,
            "YAML frontmatter boundary is inconsistent",
            FailureReason::Failed,
            "unavailable",
        ),
        (
            InvalidYaml,
            "Invalid frontmatter YAML: did not find expected key",
            FailureReason::InvalidValue,
            "invalidValue",
        ),
        (
            NonMappingRoot,
            "YAML binding requires a mapping frontmatter root",
            FailureReason::Failed,
            "unavailable",
        ),
        (
            UnsupportedKey,
            "Unsupported top-level YAML key 'bad': unexpected token",
            FailureReason::InvalidConfig,
            "invalidArguments",
        ),
        (
            DuplicateKey,
            "YAML binding key 'revision conflict' is duplicated",
            FailureReason::Failed,
            "unavailable",
        ),
        (
            UnsupportedMapping,
            "Unsupported YAML mapping representation; only explicit top-level entries can be mutated",
            FailureReason::InvalidConfig,
            "invalidArguments",
        ),
        (
            ComplexValue,
            "YAML binding key 'not found' has an unsupported, anchored, or multiline value",
            FailureReason::InvalidConfig,
            "invalidArguments",
        ),
        (
            InvalidResultEnvelope,
            "YAML binding update produced an invalid frontmatter envelope",
            FailureReason::InvalidValue,
            "invalidValue",
        ),
        (
            InvalidResultYaml,
            "YAML binding update produced invalid frontmatter: unexpected token",
            FailureReason::InvalidValue,
            "invalidValue",
        ),
        (
            UnexpectedChange,
            "YAML binding update changed more than the requested top-level key",
            FailureReason::Failed,
            "unavailable",
        ),
    ] {
        let error = YamlBindingError {
            kind,
            message: message.to_owned(),
        };
        assert_eq!(FailureReason::from(&error), reason, "{kind:?}");
        let refusal = Refusal::from(error.clone());
        assert_eq!(refusal.reason, reason, "{kind:?}");
        assert_eq!(refusal.message, message, "{kind:?}");
        assert_eq!(
            crate::vault_tools::database::refusal_error(refusal),
            tool_code,
            "{kind:?}"
        );

        let wrapped = Refusal::yaml_binding(
            &error,
            format!("Value cannot be written under revision conflict not found rolled back: {error}"),
        );
        assert_eq!(wrapped.reason, reason, "{kind:?}");
        assert_eq!(
            crate::vault_tools::database::refusal_error(wrapped),
            tool_code,
            "{kind:?}"
        );
    }
}

#[test]
fn a_failure_of_the_index_keeps_its_reason() {
    use crate::index::IndexError;
    let denied = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
    for (error, reason) in [
        (
            IndexError::NoteNotFound("01A".into()),
            FailureReason::NotFound,
        ),
        // The name of the note decides nothing.
        (
            IndexError::NoteChanged("Already exists: x.md".into()),
            FailureReason::RevisionConflict,
        ),
        (IndexError::Io(denied), FailureReason::Io),
        (
            IndexError::Sqlite(rusqlite::Error::QueryReturnedNoRows),
            FailureReason::Failed,
        ),
    ] {
        assert_eq!(Refusal::from(error).reason, reason);
    }
}
