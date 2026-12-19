//! Option edits raise typed refusals. Each one keeps two answers apart: the desktop reason (what
//! `classify` says of the sentence today) and the finer code of the CLI and MCP tools (what the
//! sentence table of `option_error` said before the refusals were typed). Real calls, no
//! hand-written sentences.

use super::*;
use crate::database::failure::{classify, FailureReason, OptionRefusal, Refusal};
use crate::vault_tools::database::{option_error, refusal_error};

/// The tool code the exact sentences produced before refusals were typed.
fn todays_tool_code(sentence: &str) -> &'static str {
    match sentence {
        "An option with this name already exists" => "optionExists",
        "This property has no options" | "Only a Status option has a group" => {
            "unsupportedProperty"
        }
        "Option color must be a #rrggbb value" | "Unknown status group" => "invalidValue",
        "Option name is required" | "Too many options" => "invalidArguments",
        "Property not found" => "propertyNotFound",
        _ => refusal_error(Refusal::classified(sentence)),
    }
}

/// The desktop reason and the tool code both equal today's, and the tool code is the expected one.
fn assert_both(refusal: &Refusal, reason: FailureReason, tool_code: &str) {
    assert_eq!(refusal.reason, reason, "{}", refusal.message);
    assert_eq!(classify(&refusal.message), reason, "{}", refusal.message);
    let code = option_error(refusal.clone());
    assert_eq!(
        code,
        todays_tool_code(&refusal.message),
        "{}",
        refusal.message
    );
    assert_eq!(code, tool_code, "{}", refusal.message);
}

fn input(name: &str, color: &str) -> DatabaseOptionInput {
    DatabaseOptionInput {
        id: None,
        name: name.to_owned(),
        color: color.to_owned(),
        group: None,
        is_default: false,
    }
}

fn update(
    fixture: &(
        PathBuf,
        SelfWriteTracker,
        CreatedDatabase,
        CreatedDatabaseProperty,
    ),
    property_id: &str,
    revision: &str,
    options: Vec<DatabaseOptionInput>,
) -> Result<UpdatedDatabasePropertyOptions, Refusal> {
    let (vault, watcher, created, _) = fixture;
    update_database_property_options(
        vault,
        watcher,
        &UpdateDatabasePropertyOptionsRequest {
            expected_generation: 1,
            database_id: created.database_id.clone(),
            property_id: property_id.to_owned(),
            expected_manifest_revision: revision.to_owned(),
            options,
        },
    )
}

fn definition(
    created: &CreatedDatabase,
    property_id: &str,
) -> crate::database::format::PropertyDefinition {
    let parsed = parse_manifest(&fs::read(&created.manifest_path).unwrap()).unwrap();
    parsed
        .value
        .properties
        .into_iter()
        .find(|property| property.id() == Some(property_id))
        .unwrap()
}

#[test]
fn option_list_refusals_are_typed_with_both_todays_mappings() {
    let fixture = option_fixture("select", &["Todo"]);
    let property = fixture.3.clone();
    let id = property.property_id.as_str();
    let revision = property.manifest_revision.as_str();

    let taken = update(
        &fixture,
        id,
        revision,
        vec![input("Same", "#94a3b8"), input("same", "#94a3b8")],
    )
    .unwrap_err();
    assert_both(&taken, FailureReason::NameTaken, "optionExists");
    let blank = update(&fixture, id, revision, vec![input("  ", "#94a3b8")]).unwrap_err();
    assert_both(&blank, FailureReason::InvalidName, "invalidArguments");
    let many = (0..=crate::database::validation::MAX_OPTIONS_PER_PROPERTY)
        .map(|index| input(&format!("Option {index}"), "#94a3b8"))
        .collect();
    let many = update(&fixture, id, revision, many).unwrap_err();
    assert_both(&many, FailureReason::InvalidConfig, "invalidArguments");
    let color = update(&fixture, id, revision, vec![input("Red", "red")]).unwrap_err();
    assert_both(&color, FailureReason::InvalidConfig, "invalidValue");
    let missing = update(&fixture, "nope", revision, vec![]).unwrap_err();
    assert_both(&missing, FailureReason::NotFound, "propertyNotFound");
    let stale = update(&fixture, id, "stale", vec![]).unwrap_err();
    assert_both(&stale, FailureReason::RevisionConflict, "revisionConflict");
    let _ = fs::remove_dir_all(&fixture.0);
}

#[test]
fn a_property_without_options_and_a_wrong_status_group_are_typed() {
    let text = option_fixture("text", &[]);
    let none = update(
        &text,
        &text.3.property_id,
        &text.3.manifest_revision,
        vec![],
    )
    .unwrap_err();
    assert_both(&none, FailureReason::InvalidConfig, "unsupportedProperty");
    let _ = fs::remove_dir_all(&text.0);

    let status = option_fixture("status", &[]);
    let odd = DatabaseOptionInput {
        group: Some("later".to_owned()),
        ..input("Odd", "#94a3b8")
    };
    let group = update(
        &status,
        &status.3.property_id,
        &status.3.manifest_revision,
        vec![odd],
    )
    .unwrap_err();
    assert_both(&group, FailureReason::InvalidConfig, "invalidValue");
    let _ = fs::remove_dir_all(&status.0);
}

#[test]
fn planning_an_added_option_raises_the_same_typed_refusals() {
    let select = option_fixture("select", &["Todo"]);
    let property = definition(&select.2, &select.3.property_id);
    let taken = plan_added_option(&property, "todo", None, None).unwrap_err();
    assert_both(&taken, FailureReason::NameTaken, "optionExists");
    let blank = plan_added_option(&property, " ", None, None).unwrap_err();
    assert_both(&blank, FailureReason::InvalidName, "invalidArguments");
    let color = plan_added_option(&property, "Red", Some("red"), None).unwrap_err();
    assert_both(&color, FailureReason::InvalidConfig, "invalidValue");
    let grouped = plan_added_option(&property, "New", None, Some("done")).unwrap_err();
    assert_both(&grouped, FailureReason::Failed, "unsupportedProperty");
    let _ = fs::remove_dir_all(&select.0);

    let text = option_fixture("text", &[]);
    let property = definition(&text.2, &text.3.property_id);
    let none = plan_added_option(&property, "New", None, None).unwrap_err();
    assert_both(&none, FailureReason::InvalidConfig, "unsupportedProperty");
    let _ = fs::remove_dir_all(&text.0);

    let status = option_fixture("status", &[]);
    let property = definition(&status.2, &status.3.property_id);
    let unknown = plan_added_option(&property, "New", None, Some("later")).unwrap_err();
    assert_both(&unknown, FailureReason::InvalidConfig, "invalidValue");
    let _ = fs::remove_dir_all(&status.0);
}

#[test]
fn adding_an_option_refuses_property_not_found_stale_and_locked() {
    let fixture = option_fixture("select", &["Todo"]);
    let (vault, watcher, created, property) = &fixture;
    let add = |property_id: &str, revision: &str| {
        add_database_property_option(
            vault,
            watcher,
            &created.database_id,
            property_id,
            revision,
            "New",
            None,
            None,
        )
    };
    let revision = property.manifest_revision.as_str();
    assert_both(
        &add("nope", revision).unwrap_err(),
        FailureReason::NotFound,
        "propertyNotFound",
    );
    assert_both(
        &add(&property.property_id, "stale").unwrap_err(),
        FailureReason::RevisionConflict,
        "revisionConflict",
    );
    let mut json: serde_json::Value =
        serde_json::from_slice(&fs::read(&created.manifest_path).unwrap()).unwrap();
    json["locked"] = serde_json::Value::Bool(true);
    let bytes = serde_json::to_vec_pretty(&json).unwrap();
    fs::write(&created.manifest_path, &bytes).unwrap();
    let revision = crate::database::format::raw_revision(&bytes);
    assert_both(
        &add(&property.property_id, &revision).unwrap_err(),
        FailureReason::Locked,
        "locked",
    );
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn an_option_refusal_keeps_both_answers_whatever_its_words() {
    let refusal = Refusal::option(OptionRefusal::NameTaken, "entirely different words");
    assert_eq!(refusal.reason, FailureReason::NameTaken);
    assert_eq!(option_error(refusal.clone()), "optionExists");
    assert_eq!(String::from(refusal), "entirely different words");
    // Without an option kind the tool code still comes from the typed reason, not the words.
    let plain = Refusal::new(FailureReason::Locked, "unrelated sentence");
    assert_eq!(option_error(plain), "locked");
}
