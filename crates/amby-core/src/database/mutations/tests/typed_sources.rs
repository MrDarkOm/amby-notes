//! A refusal gets its reason where it is raised. The words around it (a file name, a property
//! name, a value of the file, a diagnostic of another library) decide nothing.
use super::*;
use crate::database::failure::{check_refusal, FailureReason, Refusal};
use crate::database::format::FormatError;
use crate::database::model::DatabaseError;

fn update(
    fixture: &RelationFixture,
) -> Result<crate::database::mutations::UpdateDatabaseRelationValueResult, Refusal> {
    update_database_relation_value(
        &fixture.vault,
        &fixture.watcher,
        &relation_request(
            fixture,
            raw_revision(&fixture.source_bytes),
            vec![fixture.target_note_id.clone()],
        ),
        None,
    )
}

fn replace_with_directory(path: &Path) {
    fs::remove_file(path).unwrap();
    fs::create_dir(path).unwrap();
}

/// The parser quotes what it met in the file, and a file can hold any words.
#[test]
fn a_damaged_description_is_an_invalid_file_whatever_it_quotes() {
    for quoted in [
        "is locked",
        "revision conflict",
        "rolled back",
        "already exists",
        "recovery journal",
        "plain",
    ] {
        let message = format!("unknown variant `{quoted}`, expected `text`");
        let refusal = Refusal::from(FormatError::InvalidJson(message.clone()));
        assert_eq!(refusal.reason, FailureReason::InvalidValue, "{quoted}");
        let refusal = Refusal::from(FormatError::Serialization(message));
        assert_eq!(refusal.reason, FailureReason::InvalidValue, "{quoted}");
    }
}

/// SQLite says "database is locked" when another process is busy with the index. That is not the
/// lock a person puts on a database, and a path is not a reason either.
#[test]
fn a_backend_sentence_is_not_read_for_words() {
    let reason = |message: &str| match DatabaseError::failed("projectionRefreshFailed", message) {
        DatabaseError::Failed { reason, .. } => reason,
        other => panic!("{other:?}"),
    };
    assert_eq!(reason("database is locked"), FailureReason::Failed);
    assert_eq!(
        reason("Disk error in /v/Revision conflict/is locked.md"),
        FailureReason::Failed
    );
    assert_eq!(
        reason("Path not accessible (/v/is locked): Permission denied (os error 13)"),
        FailureReason::Io
    );
    assert_eq!(
        reason("No space left on device (os error 28)"),
        FailureReason::Io
    );
    assert_eq!(reason("recoveryRequired"), FailureReason::RecoveryRequired);
}

/// The type of a property cannot change around a note that cannot be read; the name of that note
/// is only a name.
#[test]
fn an_unreadable_note_is_invalid_whatever_its_name() {
    for name in ["Plain", "is locked", "rolled back", "revision conflict"] {
        let (vault, watcher, created, property) = option_fixture("text", &[]);
        let folder = Path::new(&created.manifest_path).parent().unwrap();
        fs::write(folder.join(format!("{name}.md")), "---\na: [\n---\nBody\n").unwrap();
        let refusal = change_database_property_type(
            &vault,
            &watcher,
            &ChangeDatabasePropertyTypeRequest {
                expected_generation: 1,
                database_id: created.database_id.clone(),
                property_id: property.property_id,
                expected_manifest_revision: property.manifest_revision,
                property_type: "number".to_owned(),
                ..Default::default()
            },
        )
        .unwrap_err();
        assert!(refusal.message.contains(name), "{}", refusal.message);
        assert_eq!(
            refusal.reason,
            FailureReason::InvalidValue,
            "{}",
            refusal.message
        );
        let _ = fs::remove_dir_all(vault);
    }
}

/// A note that cannot be read is not a note that somebody changed: asking again does not help.
#[test]
fn an_unreadable_relation_note_is_a_file_problem_not_a_conflict() {
    let fixture = relation_fixture();
    let target = fixture.target_note_path.clone();
    super::set_relation_before_publish_hook(Box::new(move || replace_with_directory(&target)));
    let refusal = update(&fixture).unwrap_err();
    assert_eq!(refusal.reason, FailureReason::Io, "{}", refusal.message);
    assert_eq!(
        crate::vault_tools::database::refusal_error(refusal),
        "unavailable"
    );
    assert_eq!(
        fs::read(&fixture.source_note_path).unwrap(),
        fixture.source_bytes
    );
    let _ = fs::remove_dir_all(fixture.vault);
}

/// A note that is gone, or holds other bytes, did change after it was read.
#[test]
fn a_changed_or_missing_relation_note_stays_a_conflict() {
    for missing in [true, false] {
        let fixture = relation_fixture();
        let target = fixture.target_note_path.clone();
        super::set_relation_before_publish_hook(Box::new(move || {
            if missing {
                fs::remove_file(&target).unwrap();
            } else {
                fs::write(&target, "other").unwrap();
            }
        }));
        let refusal = update(&fixture).unwrap_err();
        assert_eq!(
            refusal.reason,
            FailureReason::RevisionConflict,
            "{}",
            refusal.message
        );
        let _ = fs::remove_dir_all(fixture.vault);
    }
}

/// A write that could not be taken back leaves a journal behind, so the vault has to recover it,
/// however the operating system words the failure.
#[test]
fn an_incomplete_rollback_requires_recovery() {
    let fixture = relation_fixture();
    let source = fixture.source_note_path.clone();
    let target = fixture.target_note_path.clone();
    super::set_relation_before_write_hook(Box::new(move |index| {
        if index == 1 {
            replace_with_directory(&source);
            fs::write(&target, "other").unwrap();
        }
    }));
    let refusal = update(&fixture).unwrap_err();
    assert!(
        refusal.message.contains("rollback incomplete"),
        "{}",
        refusal.message
    );
    assert_eq!(
        refusal.reason,
        FailureReason::RecoveryRequired,
        "{}",
        refusal.message
    );
    assert_eq!(
        crate::vault_tools::database::refusal_error(refusal),
        "recoveryRequired"
    );
    let _ = fs::remove_dir_all(fixture.vault);
}

#[test]
fn a_completed_rollback_says_so_on_both_surfaces() {
    let fixture = relation_fixture();
    let target = fixture.target_note_path.clone();
    super::set_relation_before_write_hook(Box::new(move |index| {
        if index == 1 {
            fs::write(&target, "other").unwrap();
        }
    }));
    let refusal = update(&fixture).unwrap_err();
    let message = refusal.message.clone();
    check_refusal(
        refusal,
        "databaseRelationUpdateFailed",
        &message,
        "rolled_back",
        "rolledBack",
    );
    let _ = fs::remove_dir_all(fixture.vault);
}
