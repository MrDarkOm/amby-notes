//! Card 13 (R4): how a note's option NAME in YAML resolves to an option ID when names are reused
//! and renamed. The rule every resolver shares (`PropertyDefinition::find_option_id`): an exact
//! ID or name, else a name in another case, else a former name (alias). These tests pin today's
//! behaviour. Since 2026-12-22 an edit that would give a row another option this way is refused;
//! a former name that no row uses is free, and notes outside the database do not count.

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::database::format::{
    frontmatter_value_to_property_value, parse_manifest, resolve_property_yaml_value,
    PropertyDefinition, PropertyValue,
};
use crate::database::mutations::{
    create_database, create_database_property, update_database_property_options,
    CreateDatabasePropertyRequest, CreateDatabaseRequest, CreatedDatabase, CreatedDatabaseProperty,
    DatabaseCreateMode, DatabaseOptionInput, UpdateDatabasePropertyOptionsRequest,
};
use crate::database::validation::is_valid_assignment;
use crate::frontmatter;
use crate::self_write::SelfWriteTracker;

struct Fixture {
    vault: PathBuf,
    watcher: SelfWriteTracker,
    database: CreatedDatabase,
    property: CreatedDatabaseProperty,
    revision: String,
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.vault);
    }
}

fn fixture(kind: &str, names: &[&str]) -> Fixture {
    let vault = std::env::temp_dir().join(format!("amby-option-reuse-{}", ulid::Ulid::generate()));
    fs::create_dir_all(&vault).unwrap();
    let watcher = SelfWriteTracker::new();
    let database = create_database(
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
    let property = create_database_property(
        &vault,
        &watcher,
        &CreateDatabasePropertyRequest {
            expected_generation: 1,
            database_id: database.database_id.clone(),
            expected_manifest_revision: database.manifest_revision.clone(),
            name: "Stage".to_owned(),
            property_type: kind.to_owned(),
            options: names.iter().map(|name| (*name).to_owned()).collect(),
            ..Default::default()
        },
    )
    .unwrap();
    let revision = property.manifest_revision.clone();
    Fixture {
        vault,
        watcher,
        database,
        property,
        revision,
    }
}

impl Fixture {
    fn definition(&self) -> PropertyDefinition {
        self.definition_of(&self.property.property_id)
    }

    fn definition_of(&self, property_id: &str) -> PropertyDefinition {
        parse_manifest(&fs::read(&self.database.manifest_path).unwrap())
            .unwrap()
            .value
            .properties
            .into_iter()
            .find(|property| property.id() == Some(property_id))
            .unwrap()
    }

    /// `(id, name, aliases)` of every option as stored on disk, in order.
    fn options(&self) -> Vec<(String, String, Vec<String>)> {
        let value = serde_json::to_value(self.definition()).unwrap();
        value["config"]["options"]
            .as_array()
            .unwrap()
            .iter()
            .map(|option| {
                (
                    option["id"].as_str().unwrap().to_owned(),
                    option["name"].as_str().unwrap().to_owned(),
                    option["aliases"]
                        .as_array()
                        .map(|aliases| {
                            aliases
                                .iter()
                                .map(|alias| alias.as_str().unwrap().to_owned())
                                .collect()
                        })
                        .unwrap_or_default(),
                )
            })
            .collect()
    }

    fn id_of(&self, name: &str) -> String {
        self.options()
            .into_iter()
            .find(|(_, current, _)| current == name)
            .unwrap_or_else(|| panic!("no option named {name}"))
            .0
    }

    /// Replaces the option list; an entry is `(existing id or None, name)`.
    fn set_options(&mut self, entries: &[(Option<&str>, &str)]) {
        let result = self.try_set_options(entries);
        result.unwrap();
    }

    fn try_set_options(&mut self, entries: &[(Option<&str>, &str)]) -> Result<(), String> {
        let kind = self.definition().kind().to_owned();
        let options = entries
            .iter()
            .map(|(id, name)| DatabaseOptionInput {
                id: id.map(str::to_owned),
                name: (*name).to_owned(),
                color: "#94a3b8".to_owned(),
                group: (kind == "status").then(|| "inProgress".to_owned()),
                is_default: false,
            })
            .collect();
        let updated = update_database_property_options(
            &self.vault,
            &self.watcher,
            &UpdateDatabasePropertyOptionsRequest {
                expected_generation: 1,
                database_id: self.database.database_id.clone(),
                property_id: self.property.property_id.clone(),
                expected_manifest_revision: self.revision.clone(),
                options,
            },
        )
        .map_err(|refusal| refusal.message)?;
        self.revision = updated.manifest_revision;
        Ok(())
    }

    /// A row of the database that says `Stage: <yaml>`.
    fn write_row(&self, file: &str, yaml_value: &str) -> (PathBuf, Vec<u8>) {
        let path = Path::new(&self.database.manifest_path)
            .parent()
            .unwrap()
            .join(file);
        let id = ulid::Ulid::generate();
        let bytes = format!("---\namby-id: {id}\nStage: {yaml_value}\n---\nBody\n").into_bytes();
        fs::write(&path, &bytes).unwrap();
        (path, bytes)
    }

    /// A note outside any database folder that still says `Stage: <yaml>`; returns its bytes.
    fn write_note(&self, file: &str, yaml_value: &str) -> (PathBuf, Vec<u8>) {
        let path = self.vault.join(file);
        let bytes = format!("---\nStage: {yaml_value}\n---\nBody\n").into_bytes();
        fs::write(&path, &bytes).unwrap();
        (path, bytes)
    }
}

/// What a projection rebuild (`projection/inputs.rs`, `incremental.rs`) reads from a note: the
/// manifest is parsed fresh from disk, then the YAML is resolved against it.
fn read_value(fixture: &Fixture, note: &Path) -> Option<PropertyValue> {
    let property = fixture.definition();
    let content = fs::read_to_string(note).unwrap();
    let mapping = frontmatter::frontmatter_yaml_mapping(&content)
        .unwrap()
        .unwrap();
    let yaml = resolve_property_yaml_value(&mapping, &property)?;
    frontmatter_value_to_property_value(yaml, &property)
}

/// The option IDs a note resolves to (or the raw text kept as a diagnostic when nothing matches).
fn ids(value: Option<PropertyValue>) -> Vec<String> {
    match value.unwrap() {
        PropertyValue::Select { option_id, .. } | PropertyValue::Status { option_id, .. } => {
            vec![option_id]
        }
        PropertyValue::MultiSelect { option_ids, .. } => option_ids,
        other => panic!("not a choice value: {other:?}"),
    }
}

const KINDS: [&str; 3] = ["select", "multiSelect", "status"];

fn yaml_for(kind: &str, name: &str) -> String {
    if kind == "multiSelect" {
        format!("[\"{name}\"]")
    } else {
        format!("\"{name}\"")
    }
}

#[test]
fn reusing_a_former_name_re_points_notes_that_still_use_it_without_touching_them() {
    // The scenario of the card. A: "In progress" -> "Doing" (alias "In progress" kept); then B is
    // created as "In progress". Today a note that says `In progress` silently becomes B, and no
    // note file is rewritten at any step. The note here is outside the database, so nothing refuses.
    for kind in KINDS {
        let mut f = fixture(kind, &["In progress", "Done"]);
        let a = f.id_of("In progress");
        let done = f.id_of("Done");
        let (note, note_bytes) = f.write_note("old.md", &yaml_for(kind, "In progress"));
        assert_eq!(
            ids(read_value(&f, &note)),
            vec![a.clone()],
            "{kind}: before"
        );

        // Step 1: rename. The alias keeps the old note meaning; the note file is untouched.
        f.set_options(&[(Some(&a), "Doing"), (Some(&done), "Done")]);
        assert_eq!(fs::read(&note).unwrap(), note_bytes, "{kind}: rename");
        assert_eq!(f.options()[0].2, ["In progress"], "{kind}: alias kept");
        assert_eq!(
            ids(read_value(&f, &note)),
            vec![a.clone()],
            "{kind}: via alias"
        );

        // Step 2: B takes the old label. The name wins over the alias, in every letter case,
        // and the alias on A is dropped in the same write.
        f.set_options(&[
            (Some(&a), "Doing"),
            (Some(&done), "Done"),
            (None, "In progress"),
        ]);
        let b = f.id_of("In progress");
        assert_ne!(a, b);
        assert_eq!(fs::read(&note).unwrap(), note_bytes, "{kind}: reuse");
        assert!(f.options()[0].2.is_empty(), "{kind}: A lost the alias");
        for text in ["In progress", "in progress", "IN PROGRESS", " In progress "] {
            let (note, _) = f.write_note("case.md", &yaml_for(kind, text));
            assert_eq!(
                ids(read_value(&f, &note)),
                vec![b.clone()],
                "{kind}: {text:?}"
            );
        }
        // The first note is read as B after a restart and after a full rebuild too: both are a
        // fresh manifest parse plus the same resolver, nothing else is stored about the note.
        assert_eq!(
            ids(read_value(&f, &note)),
            vec![b.clone()],
            "{kind}: rebuild"
        );
        // A is still found by its current name.
        let (doing, _) = f.write_note("doing.md", &yaml_for(kind, "Doing"));
        assert_eq!(
            ids(read_value(&f, &doing)),
            vec![a.clone()],
            "{kind}: Doing"
        );

        // Deleting B does not bring the meaning back: the alias is gone, the note keeps its
        // text, and the value is a diagnostic (the raw text) until the owner fixes the note.
        f.set_options(&[(Some(&a), "Doing"), (Some(&done), "Done")]);
        assert!(f.options()[0].2.is_empty());
        assert_eq!(fs::read(&note).unwrap(), note_bytes, "{kind}: delete");
        assert_eq!(
            ids(read_value(&f, &note)),
            ["In progress".to_owned()],
            "{kind}: unresolved after deleting B"
        );
        let value = read_value(&f, &note).unwrap();
        // Select and Status keep the raw text as a warning-level diagnostic. A Multi-select
        // holding any unresolved text is not a valid value, so projection drops the WHOLE cell
        // (resolved items included) until the note is fixed.
        assert_eq!(
            is_valid_assignment(&value, &f.definition()),
            kind != "multiSelect",
            "{kind}: validity of an unresolved value"
        );
    }
}

#[test]
fn renaming_another_option_to_a_former_name_does_the_same() {
    // B renamed (not created) to A's old name takes it as well, and B keeps its own old name.
    let mut f = fixture("select", &["Todo", "Review"]);
    let todo = f.id_of("Todo");
    let review = f.id_of("Review");
    f.set_options(&[(Some(&todo), "Backlog"), (Some(&review), "Review")]);
    f.set_options(&[(Some(&todo), "Backlog"), (Some(&review), "Todo")]);
    let options = f.options();
    assert!(options[0].2.is_empty(), "the alias moved to the name");
    assert_eq!(options[1].2, ["Review"]);
    let (note, _) = f.write_note("a.md", "Todo");
    assert_eq!(ids(read_value(&f, &note)), vec![review.clone()]);
    let (note, _) = f.write_note("b.md", "Review");
    assert_eq!(ids(read_value(&f, &note)), [review]);
}

#[test]
fn swapping_two_names_in_one_update_swaps_what_old_notes_mean() {
    let mut f = fixture("select", &["Red", "Blue"]);
    let red = f.id_of("Red");
    let blue = f.id_of("Blue");
    let (note, bytes) = f.write_note("red.md", "Red");
    f.set_options(&[(Some(&red), "Blue"), (Some(&blue), "Red")]);
    assert_eq!(fs::read(&note).unwrap(), bytes);
    assert!(f.options().iter().all(|(_, _, aliases)| aliases.is_empty()));
    assert_eq!(ids(read_value(&f, &note)), [blue]);
}

#[test]
fn a_rename_back_to_the_old_name_drops_the_alias_that_equals_its_own_name() {
    let mut f = fixture("select", &["Todo"]);
    let todo = f.id_of("Todo");
    f.set_options(&[(Some(&todo), "Doing")]);
    assert_eq!(f.options()[0].2, ["Todo"]);
    f.set_options(&[(Some(&todo), "Todo")]);
    let options = f.options();
    assert_eq!(options[0].1, "Todo");
    // "Doing" is kept as a former name; the current name is not repeated as an alias.
    assert_eq!(options[0].2, ["Doing"]);
}

#[test]
fn a_case_only_rename_keeps_resolving_every_letter_case_and_no_alias_is_added() {
    let mut f = fixture("select", &["Doing"]);
    let doing = f.id_of("Doing");
    f.set_options(&[(Some(&doing), "doing")]);
    assert!(f.options()[0].2.is_empty());
    for text in ["Doing", "doing", "DOING"] {
        let (note, _) = f.write_note("n.md", text);
        assert_eq!(ids(read_value(&f, &note)), vec![doing.clone()], "{text}");
    }
}

#[test]
fn option_names_must_differ_ignoring_case_but_a_former_name_may_be_reused() {
    let mut f = fixture("select", &["Todo", "Doing"]);
    let todo = f.id_of("Todo");
    let doing = f.id_of("Doing");
    // Current names are unique in any case: refused, manifest untouched.
    let before = fs::read(&f.database.manifest_path).unwrap();
    assert!(f
        .try_set_options(&[(Some(&todo), "Todo"), (Some(&doing), "TODO")])
        .is_err());
    assert_eq!(fs::read(&f.database.manifest_path).unwrap(), before);
    // Former names are not checked at all (this is what makes the reuse possible).
    f.set_options(&[(Some(&todo), "Backlog"), (Some(&doing), "Doing")]);
    assert!(f
        .try_set_options(&[
            (Some(&todo), "Backlog"),
            (Some(&doing), "Doing"),
            (None, "todo")
        ])
        .is_ok());
}

#[test]
fn two_properties_with_the_same_option_names_resolve_independently() {
    let mut f = fixture("select", &["Doing"]);
    let second = create_database_property(
        &f.vault,
        &f.watcher,
        &CreateDatabasePropertyRequest {
            expected_generation: 1,
            database_id: f.database.database_id.clone(),
            expected_manifest_revision: f.revision.clone(),
            name: "Phase".to_owned(),
            property_type: "select".to_owned(),
            options: vec!["Doing".to_owned()],
            ..Default::default()
        },
    )
    .unwrap();
    f.revision = second.manifest_revision.clone();
    let first_doing = f.id_of("Doing");
    let second_definition = f.definition_of(&second.property_id);
    let second_doing = second_definition
        .find_option_id("doing")
        .unwrap()
        .to_owned();
    assert_ne!(first_doing, second_doing);
    assert_eq!(
        f.definition().find_option_id("Doing"),
        Some(first_doing.as_str())
    );
    // An ID of one property does not resolve in the other: it stays raw text there.
    assert_eq!(
        second_definition.find_option_id(&first_doing),
        None,
        "foreign ID"
    );
    // Renaming in the first property leaves the second untouched.
    f.set_options(&[(Some(&first_doing), "Active")]);
    let second_definition = f.definition_of(&second.property_id);
    assert_eq!(
        second_definition.find_option_id("Doing"),
        Some(second_doing.as_str())
    );
    assert_eq!(second_definition.find_option_id("Active"), None);
    assert_eq!(
        f.definition().find_option_id("Doing"),
        Some(first_doing.as_str())
    );
}

fn hand_edited(options: Value) -> PropertyDefinition {
    serde_json::from_value(json!({
        "type": "select", "id": "01JSEL000000000000000000001", "name": "Stage",
        "pageVisibility": "alwaysShow", "yamlBinding": null,
        "config": {"options": options}
    }))
    .unwrap()
}

fn option_json(id: &str, name: &str, aliases: &[&str]) -> Value {
    json!({"id": id, "name": name, "color": "#3b82f6", "aliases": aliases})
}

#[test]
fn in_a_hand_edited_manifest_a_name_beats_an_alias_in_any_case_and_the_first_alias_wins() {
    // The editor never writes these shapes, but a manifest edited by hand or by another build can.
    let definition = hand_edited(json!([
        option_json("a", "Alpha", &["red", "shared"]),
        option_json("b", "RED", &["shared"]),
        option_json("c", "Gamma", &[]),
    ]));
    // Alias "red" of A vs the name "RED" of B: the name wins, in every letter case.
    for text in ["RED", "red", "Red"] {
        assert_eq!(definition.find_option_id(text), Some("b"), "{text}");
    }
    // An alias held by two options goes to the first in list order: no tie-break, no warning.
    assert_eq!(definition.find_option_id("shared"), Some("a"));
    assert_eq!(definition.find_option_id("SHARED"), Some("a"));
    // Names that differ only by case: the exact one wins, else the first.
    let definition = hand_edited(json!([
        option_json("a", "Todo", &[]),
        option_json("b", "TODO", &[]),
    ]));
    assert_eq!(definition.find_option_id("TODO"), Some("b"));
    assert_eq!(definition.find_option_id("Todo"), Some("a"));
    assert_eq!(definition.find_option_id("todo"), Some("a"));
}

#[test]
fn legacy_yaml_with_an_option_id_resolves_to_that_option_even_after_a_rename_or_reuse() {
    let mut f = fixture("select", &["Todo"]);
    let todo = f.id_of("Todo");
    let (note, bytes) = f.write_note("id.md", &todo);
    assert_eq!(ids(read_value(&f, &note)), vec![todo.clone()]);
    f.set_options(&[(Some(&todo), "Backlog"), (None, "Todo")]);
    // The ID still means option A; the label `Todo` now means the new option.
    assert_eq!(ids(read_value(&f, &note)), vec![todo.clone()]);
    let (label, _) = f.write_note("label.md", "Todo");
    assert_ne!(ids(read_value(&f, &label)), vec![todo.clone()]);
    // The note is not converted from ID to name by any of this.
    assert_eq!(fs::read(&note).unwrap(), bytes);
    // After the option is deleted, the ID stays as raw text (diagnostic), never an error.
    f.set_options(&[(None, "Other")]);
    assert_eq!(ids(read_value(&f, &note)), [todo]);
}

#[test]
fn the_legacy_yaml_sync_reader_keeps_the_raw_text_and_does_not_resolve_names() {
    // Divergence recorded for the report: `yaml_sync::property_value_from_yaml` (used for
    // two-way YAML bindings) takes the YAML string as the option ID as it is. Every other
    // reader resolves it through `find_option_id`. Pinned, not changed (a contract comment in
    // that function says IDs are kept as IDs).
    let definition = hand_edited(json!([option_json("a", "Doing", &["In progress"])]));
    let yaml = serde_yaml::Value::String("In progress".to_owned());
    let synced = crate::database::yaml_sync::property_value_from_yaml(&definition, &yaml).unwrap();
    assert_eq!(
        synced,
        PropertyValue::Select {
            option_id: "In progress".to_owned(),
            extra: Default::default()
        }
    );
    let resolved = frontmatter_value_to_property_value(&yaml, &definition).unwrap();
    assert_eq!(
        resolved,
        PropertyValue::Select {
            option_id: "a".to_owned(),
            extra: Default::default()
        }
    );
}

#[test]
fn an_option_named_like_another_options_id_loses_to_that_id() {
    // IDs are ULIDs, so this cannot happen by accident; pinned because the ID check comes first.
    let definition = hand_edited(json!([
        option_json("01JOPT000000000000000000001", "First", &[]),
        option_json(
            "01JOPT000000000000000000002",
            "01JOPT000000000000000000001",
            &[]
        ),
    ]));
    assert_eq!(
        definition.find_option_id("01JOPT000000000000000000001"),
        Some("01JOPT000000000000000000001")
    );
}

#[test]
fn a_multi_select_naming_one_option_twice_through_its_name_and_alias_is_dropped_whole() {
    // `["Doing", "In progress"]` resolves to the same ID twice; a repeated ID is a validation
    // error, so the projection ignores the cell (nothing is rewritten, the note is unchanged).
    let mut f = fixture("multiSelect", &["In progress", "Done"]);
    let a = f.id_of("In progress");
    let done = f.id_of("Done");
    f.set_options(&[(Some(&a), "Doing"), (Some(&done), "Done")]);
    let (note, _) = f.write_note("twice.md", "[\"Doing\", \"In progress\", \"Done\"]");
    let value = read_value(&f, &note).unwrap();
    assert_eq!(ids(Some(value.clone())), [a.clone(), a, f.id_of("Done")]);
    assert!(!is_valid_assignment(&value, &f.definition()));
}

/// The edit is refused, and neither the row nor the manifest changes.
fn assert_former_name_refused(f: &mut Fixture, row: &Path, entries: &[(Option<&str>, &str)]) {
    let manifest = fs::read(&f.database.manifest_path).unwrap();
    let bytes = fs::read(row).unwrap();
    let error = f.try_set_options(entries).unwrap_err();
    assert_eq!(error, "A row still uses the former name of another option");
    assert_eq!(fs::read(&f.database.manifest_path).unwrap(), manifest);
    assert_eq!(fs::read(row).unwrap(), bytes);
}

#[test]
fn a_former_name_a_row_still_uses_cannot_go_to_another_option() {
    for kind in KINDS {
        let mut f = fixture(kind, &["In progress", "Done"]);
        let a = f.id_of("In progress");
        let done = f.id_of("Done");
        f.set_options(&[(Some(&a), "Doing"), (Some(&done), "Done")]);
        // Another letter case in the row is the same name.
        let (row, _) = f.write_row("Row.md", &yaml_for(kind, "in PROGRESS"));
        // A new option, and a renamed one.
        assert_former_name_refused(
            &mut f,
            &row,
            &[
                (Some(&a), "Doing"),
                (Some(&done), "Done"),
                (None, "In progress"),
            ],
        );
        assert_former_name_refused(
            &mut f,
            &row,
            &[(Some(&a), "Doing"), (Some(&done), "In Progress")],
        );
        assert_eq!(ids(read_value(&f, &row)), vec![a.clone()], "{kind}");

        // Once the row says the current name, the former one is free.
        f.write_row("Row.md", &yaml_for(kind, "Doing"));
        f.set_options(&[
            (Some(&a), "Doing"),
            (Some(&done), "Done"),
            (None, "In progress"),
        ]);
        assert_eq!(ids(read_value(&f, &row)), vec![a.clone()], "{kind}");
    }
}

#[test]
fn swapping_names_that_rows_use_is_refused_and_giving_a_name_back_is_not() {
    let mut f = fixture("select", &["Red", "Blue"]);
    let red = f.id_of("Red");
    let blue = f.id_of("Blue");
    let (row, _) = f.write_row("Red one.md", "Red");
    assert_former_name_refused(&mut f, &row, &[(Some(&red), "Blue"), (Some(&blue), "Red")]);
    f.set_options(&[(Some(&red), "Crimson"), (Some(&blue), "Blue")]);
    f.set_options(&[(Some(&red), "Red"), (Some(&blue), "Blue")]);
    assert_eq!(ids(read_value(&f, &row)), [red]);
}

#[test]
fn the_name_of_a_removed_option_can_be_used_again() {
    // The option itself is gone, so no surviving option loses the row.
    let mut f = fixture("select", &["Todo", "Done"]);
    let done = f.id_of("Done");
    f.write_row("Row.md", "Todo");
    f.set_options(&[(Some(&done), "Done")]);
    f.set_options(&[(Some(&done), "Done"), (None, "Todo")]);
}
