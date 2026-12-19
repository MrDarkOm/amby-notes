//! A Status with options is never empty: a row without a stored value reads as the property's
//! default option, nobody can clear it, and no file is rewritten for any of it.
use crate::database::format::{
    apply_status_defaults, parse_manifest, status_default_option_id, PropertyValue,
};
use crate::database::model::{
    DatabaseFieldRef, DatabasePageRequest, DatabaseQueryRequest, DatabaseQuerySource,
    DatabaseQuerySpec, DatabaseSortSpec,
};
use crate::database::mutations::{
    apply_value_batch, create_database, create_database_property, CreateDatabasePropertyRequest,
    CreateDatabaseRequest, DatabaseCreateMode, DatabaseValueBatchRequest, DatabaseValueMutation,
};
use crate::database::projection::rebuild_database_projection;
use crate::database::query::query_database;
use crate::database::rows::{
    create_database_row, CreateDatabaseRowRequest, DatabaseRowTemplate, NewRowLane,
};
use crate::index::{open_connection, sync_vault};
use crate::self_write::SelfWriteTracker;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use ulid::Ulid;

struct Fixture {
    vault: PathBuf,
    watcher: SelfWriteTracker,
    database_id: String,
    container: PathBuf,
    status_id: String,
    options: Vec<(String, String)>,
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.vault);
    }
}

fn fixture(name: &str) -> Fixture {
    let vault = std::env::temp_dir().join(format!("amby-status-{name}-{}", Ulid::generate()));
    fs::create_dir_all(&vault).unwrap();
    let watcher = SelfWriteTracker::new();
    let database = create_database(
        &vault,
        &watcher,
        &CreateDatabaseRequest {
            expected_generation: 1,
            mode: DatabaseCreateMode::Standalone,
            parent_path: Some(vault.to_string_lossy().into_owned()),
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
            name: "Status".to_owned(),
            property_type: "status".to_owned(),
            options: vec!["To do".into(), "Doing".into(), "Done".into()],
            ..Default::default()
        },
    )
    .unwrap();
    let container = vault.join("Tasks");
    let manifest = parse_manifest(
        &fs::read(crate::database::discovery::manifest_path_for_container(
            &container,
        ))
        .unwrap(),
    )
    .unwrap();
    let definition = manifest
        .value
        .properties
        .iter()
        .find(|p| p.id() == Some(property.property_id.as_str()))
        .unwrap();
    let options = match definition {
        crate::database::format::PropertyDefinition::Status(fields) => fields
            .config
            .options
            .iter()
            .map(|o| (o.id.clone(), o.name.clone()))
            .collect(),
        _ => panic!("not a status"),
    };
    Fixture {
        vault,
        watcher,
        database_id: database.database_id,
        container,
        status_id: property.property_id,
        options,
    }
}

fn definition(fixture: &Fixture) -> crate::database::format::PropertyDefinition {
    parse_manifest(
        &fs::read(crate::database::discovery::manifest_path_for_container(
            &fixture.container,
        ))
        .unwrap(),
    )
    .unwrap()
    .value
    .properties
    .into_iter()
    .find(|p| p.id() == Some(fixture.status_id.as_str()))
    .unwrap()
}

fn row_file(fixture: &Fixture, name: &str, bytes: &[u8]) -> PathBuf {
    let path = fixture.container.join(name);
    fs::write(&path, bytes).unwrap();
    path
}

fn all_bytes(root: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    fn walk(dir: &Path, out: &mut BTreeMap<PathBuf, Vec<u8>>) {
        for entry in fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            if path.ends_with(".amby") {
                continue;
            }
            if path.is_dir() {
                walk(&path, out);
            } else {
                out.insert(path.clone(), fs::read(&path).unwrap());
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(root, &mut out);
    out
}

#[test]
fn the_default_is_the_configured_one_else_the_first_not_started_else_the_first_option() {
    let f = fixture("default-rule");
    let property = definition(&f);
    // The options of a new Status: the first is "not started".
    assert_eq!(
        status_default_option_id(&property),
        Some(f.options[0].0.clone())
    );

    // A configured default that exists wins; one that does not exist is ignored.
    let mut value = serde_json::to_value(&property).unwrap();
    value["config"]["defaultOptionIds"] = serde_json::json!([f.options[2].0.clone()]);
    let configured: crate::database::format::PropertyDefinition =
        serde_json::from_value(value.clone()).unwrap();
    assert_eq!(
        status_default_option_id(&configured),
        Some(f.options[2].0.clone())
    );
    value["config"]["defaultOptionIds"] = serde_json::json!(["01JNOSUCHOPTION000000000000"]);
    let stale: crate::database::format::PropertyDefinition =
        serde_json::from_value(value.clone()).unwrap();
    assert_eq!(
        status_default_option_id(&stale),
        Some(f.options[0].0.clone())
    );

    // No "not started" option: the first option.
    value["config"]["defaultOptionIds"] = serde_json::json!([]);
    for option in value["config"]["options"].as_array_mut().unwrap() {
        option["group"] = serde_json::json!("done");
    }
    let no_start: crate::database::format::PropertyDefinition =
        serde_json::from_value(value.clone()).unwrap();
    assert_eq!(
        status_default_option_id(&no_start),
        Some(f.options[0].0.clone())
    );

    // No options at all: nothing changes.
    value["config"]["options"] = serde_json::json!([]);
    let empty: crate::database::format::PropertyDefinition = serde_json::from_value(value).unwrap();
    assert_eq!(status_default_option_id(&empty), None);
    let mut values = BTreeMap::new();
    apply_status_defaults(&mut values, &[empty]);
    assert!(values.is_empty());
}

#[test]
fn apply_status_defaults_fills_only_what_is_empty() {
    let f = fixture("apply");
    let property = definition(&f);
    let mut values = BTreeMap::new();
    apply_status_defaults(&mut values, std::slice::from_ref(&property));
    assert!(matches!(
        values.get(&f.status_id),
        Some(PropertyValue::Status { option_id, .. }) if *option_id == f.options[0].0
    ));
    // An unknown text value is not empty: it stays as it is.
    let mut unknown = BTreeMap::new();
    unknown.insert(
        f.status_id.clone(),
        PropertyValue::Status {
            option_id: "Weird".to_owned(),
            extra: Default::default(),
        },
    );
    apply_status_defaults(&mut unknown, std::slice::from_ref(&property));
    assert!(matches!(
        unknown.get(&f.status_id),
        Some(PropertyValue::Status { option_id, .. }) if option_id == "Weird"
    ));
}

#[test]
fn opening_indexing_querying_and_grouping_a_vault_with_missing_statuses_changes_no_byte() {
    let f = fixture("bytes");
    let id = |n: u8| format!("01J0000000000000000000000{n}");
    row_file(
        &f,
        "LF.md",
        format!("---\namby-id: {}\namby-title: \"LF\"\n---\nbody\n", id(1)).as_bytes(),
    );
    row_file(
        &f,
        "CRLF.md",
        format!(
            "---\r\namby-id: {}\r\namby-title: \"CRLF\"\r\n---\r\nbody\r\n",
            id(2)
        )
        .as_bytes(),
    );
    let mut bom = vec![0xEF, 0xBB, 0xBF];
    bom.extend_from_slice(
        format!(
            "---\r\namby-id: {}\r\namby-title: \"BOM\"\r\n---\r\n",
            id(3)
        )
        .as_bytes(),
    );
    row_file(&f, "BOM.md", &bom);
    row_file(&f, "Plain.md", b"no frontmatter at all\n");
    row_file(
        &f,
        "Weird.md",
        format!(
            "---\namby-id: {}\namby-title: \"Weird\"\nStatus: Mystery\n---\n",
            id(4)
        )
        .as_bytes(),
    );
    row_file(
        &f,
        "Empty.md",
        format!(
            "---\namby-id: {}\namby-title: \"Empty\"\nStatus: \"\"\n---\n",
            id(5)
        )
        .as_bytes(),
    );
    let before = all_bytes(&f.vault);

    let conn = open_connection(&f.vault).unwrap();
    sync_vault(&conn, &f.vault).unwrap();
    rebuild_database_projection(&conn, &f.vault).unwrap();
    let result = query_database(
        &conn,
        &DatabaseQueryRequest {
            expected_generation: 1,
            database_id: f.database_id.clone(),
            context_page_id: None,
            manual_order: None,
            property_ids: None,
            search: None,
            sorts: Some(vec![DatabaseSortSpec {
                field: DatabaseFieldRef::System {
                    field: "title".to_owned(),
                },
                direction: "asc".to_owned(),
                nulls: "last".to_owned(),
            }]),
            filter: None,
            source: DatabaseQuerySource::Inline {
                spec: DatabaseQuerySpec {
                    filter: None,
                    sorts: Vec::new(),
                },
            },
            page: DatabasePageRequest {
                limit: 100,
                cursor: None,
            },
        },
    )
    .unwrap();
    let status_of = |title: &str| -> String {
        let row = result.rows.iter().find(|row| row.title == title).unwrap();
        let values: serde_json::Value = serde_json::from_str(&row.values_json).unwrap();
        values[&f.status_id]["optionId"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let first = f.options[0].0.clone();
    for title in ["LF", "CRLF", "BOM", "Empty"] {
        assert_eq!(status_of(title), first, "{title} reads as the default");
    }
    assert_eq!(
        status_of("Weird"),
        "Mystery",
        "an unknown text is not empty"
    );
    // The cached projection is the same rows: counts per option agree with the rows.
    let counted: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM db_values WHERE option_id = ?1",
            [&first],
            |row| row.get(0),
        )
        .unwrap();
    // The four rows with a header, and the note without any header at all (a row of the
    // database too), all read as the default.
    assert_eq!(counted, 5);

    // Indexing gives a note that has no header its stable ID (long-standing behaviour, nothing to do
    // with Status); every other file, and the Status of that note, stays as it was.
    let mut after = all_bytes(&f.vault);
    let plain = f.container.join("Plain.md");
    let minted = String::from_utf8(after.remove(&plain).unwrap()).unwrap();
    assert!(minted.ends_with("no frontmatter at all\n") && !minted.contains("Status"));
    let mut expected = before;
    expected.remove(&plain);
    let changed: Vec<_> = expected
        .iter()
        .filter(|(path, bytes)| after.get(*path) != Some(*bytes))
        .map(|(path, _)| path.clone())
        .collect();
    assert!(
        changed.is_empty() && after.len() == expected.len(),
        "rewritten: {changed:?}"
    );
}

#[test]
fn nobody_clears_a_status_through_a_value_batch() {
    let f = fixture("batch-clear");
    let created = create_database_row(
        &f.vault,
        &f.watcher,
        &CreateDatabaseRowRequest {
            expected_generation: 1,
            database_id: f.database_id.clone(),
            title: "Row".to_owned(),
            template: DatabaseRowTemplate::Empty,
            lane: None,
        },
    )
    .unwrap();
    let path = PathBuf::from(&created.note_path);
    let before = fs::read(&path).unwrap();
    // Creating a row wrote the default once.
    assert!(String::from_utf8_lossy(&before).contains("Status"));
    use crate::database::failure::FailureReason;
    for (value_json, expected) in [
        (None, Some(FailureReason::StatusRequired)),
        (
            Some(r#"{"type":"status","optionId":""}"#.to_string()),
            Some(FailureReason::StatusRequired),
        ),
        (Some(r#"{"type":"text","value":""}"#.to_string()), None),
    ] {
        let error = apply_value_batch(
            &f.vault,
            &f.watcher,
            &DatabaseValueBatchRequest {
                expected_generation: 1,
                database_id: f.database_id.clone(),
                operation_id: format!("test-{}", Ulid::generate()),
                cells: vec![DatabaseValueMutation {
                    note_id: created.note_id.clone(),
                    property_id: f.status_id.clone(),
                    value_json,
                    expected_revision: crate::database::format::raw_revision(&before),
                }],
            },
            None,
        )
        .unwrap_err();
        if let Some(expected) = expected {
            assert_eq!(
                crate::database::failure::classify(&error.to_string()),
                expected
            );
        }
        assert_eq!(fs::read(&path).unwrap(), before, "nothing was written");
    }
}

#[test]
fn a_new_row_gets_the_default_once_and_a_lane_wins_over_it() {
    let f = fixture("create");
    let make = |title: &str, lane: Option<NewRowLane>| {
        let created = create_database_row(
            &f.vault,
            &f.watcher,
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: f.database_id.clone(),
                title: title.to_owned(),
                template: DatabaseRowTemplate::Empty,
                lane,
            },
        )
        .unwrap();
        String::from_utf8(fs::read(created.note_path).unwrap()).unwrap()
    };
    let plain = make("Plain", None);
    assert_eq!(plain.matches("Status:").count(), 1, "{plain}");
    assert!(plain.contains("To do"));
    let doing = make(
        "Doing",
        Some(NewRowLane {
            property_id: f.status_id.clone(),
            option_id: Some(f.options[1].0.clone()),
        }),
    );
    assert_eq!(doing.matches("Status:").count(), 1, "{doing}");
    assert!(doing.contains("Doing") && !doing.contains("To do"));
}

#[test]
fn counts_for_charts_and_boards_group_a_missing_status_under_the_default() {
    let f = fixture("aggregate");
    row_file(
        &f,
        "A.md",
        b"---\namby-id: 01J00000000000000000000011\namby-title: \"A\"\n---\n",
    );
    row_file(
        &f,
        "B.md",
        b"---\namby-id: 01J00000000000000000000012\namby-title: \"B\"\nStatus: Done\n---\n",
    );
    let conn = open_connection(&f.vault).unwrap();
    sync_vault(&conn, &f.vault).unwrap();
    rebuild_database_projection(&conn, &f.vault).unwrap();
    let result = crate::database::query::aggregate_database(
        &conn,
        &crate::database::model::DatabaseAggregateRequest {
            expected_generation: 1,
            database_id: f.database_id.clone(),
            source: DatabaseQuerySource::Inline {
                spec: DatabaseQuerySpec {
                    filter: None,
                    sorts: Vec::new(),
                },
            },
            category: Some(DatabaseFieldRef::Property {
                property_id: f.status_id.clone(),
            }),
            measure: None,
            aggregation: "count".to_owned(),
            search: None,
            limit: 50,
            context_page_id: None,
        },
    )
    .unwrap();
    let count_of = |key: &str| {
        result
            .groups
            .iter()
            .find(|group| group.key == key)
            .map_or(0, |group| group.count)
    };
    assert_eq!(count_of(&f.options[0].0), 1, "{:?}", result.groups);
    assert_eq!(count_of(&f.options[2].0), 1, "{:?}", result.groups);
    assert!(
        result.groups.iter().all(|group| !group.key.is_empty()),
        "no empty group: {:?}",
        result.groups
    );
}

#[test]
fn a_rollup_over_a_status_counts_a_row_without_a_stored_status() {
    let vault = std::env::temp_dir().join(format!("amby-status-rollup-{}", Ulid::generate()));
    let (tasks_db, projects_db) = ("01J00000000000000000000050", "01J00000000000000000000060");
    let (status_id, todo_id, rel_id, inverse_id, rollup_id) = (
        "01J00000000000000000000053",
        "01J00000000000000000000054",
        "01J00000000000000000000052",
        "01J00000000000000000000063",
        "01J00000000000000000000065",
    );
    let (task_id, project_id) = ("01J00000000000000000000051", "01J00000000000000000000061");
    let tasks = vault.join("Tasks");
    let projects = vault.join("Projects");
    fs::create_dir_all(&tasks).unwrap();
    fs::create_dir_all(&projects).unwrap();
    let manifest = |id: &str, name: &str, properties: serde_json::Value| {
        serde_json::to_vec_pretty(&serde_json::json!({
            "format": "amby-database", "formatVersion": 2, "databaseId": id, "name": name,
            "locked": false,
            "membership": {"kind": "filesystem-descendants", "recursive": true},
            "properties": properties, "viewOrder": [], "defaultViewId": null,
            "templateOrder": [], "defaultTemplateId": null
        }))
        .unwrap()
    };
    fs::write(
        tasks.join("ambd.json"),
        manifest(
            tasks_db,
            "Tasks",
            serde_json::json!([
                {"type":"relation","id":rel_id,"name":"Project","pageVisibility":"alwaysShow",
                 "yamlBinding":null,"config":{"targetDatabaseId":projects_db,"maxItems":1,
                 "inversePropertyId":inverse_id}},
                {"type":"status","id":status_id,"name":"Status","pageVisibility":"alwaysShow",
                 "yamlBinding":null,"config":{"options":[
                   {"id":todo_id,"name":"To do","color":"#ef4444","group":"notStarted"}]}}
            ]),
        ),
    )
    .unwrap();
    fs::write(
        projects.join("ambd.json"),
        manifest(
            projects_db,
            "Projects",
            serde_json::json!([
                {"type":"relation","id":inverse_id,"name":"Tasks","pageVisibility":"alwaysShow",
                 "yamlBinding":null,"config":{"targetDatabaseId":tasks_db,"maxItems":null,
                 "inversePropertyId":rel_id}},
                {"type":"rollup","id":rollup_id,"name":"Filled","pageVisibility":"alwaysShow",
                 "yamlBinding":null,"config":{"relationPropertyId":inverse_id,
                 "targetPropertyId":status_id,"aggregation":"countNonEmpty"}}
            ]),
        ),
    )
    .unwrap();
    let task_bytes = format!("---\namby-id: {task_id}\n---\n# Task\n").into_bytes();
    fs::write(tasks.join("Task.md"), &task_bytes).unwrap();
    fs::write(
        projects.join("P.md"),
        format!("---\namby-id: {project_id}\n---\n# P\n"),
    )
    .unwrap();
    let conn = open_connection(&vault).unwrap();
    sync_vault(&conn, &vault).unwrap();
    rebuild_database_projection(&conn, &vault).unwrap();
    crate::database::mutations::update_database_relation_value(
        &vault,
        &SelfWriteTracker::new(),
        &crate::database::mutations::UpdateDatabaseRelationValueRequest {
            expected_generation: 1,
            operation_id: format!("relation-{}", Ulid::generate()),
            database_id: tasks_db.to_owned(),
            note_id: task_id.to_owned(),
            property_id: rel_id.to_owned(),
            expected_revision: crate::database::format::raw_revision(
                &fs::read(tasks.join("Task.md")).unwrap(),
            ),
            target_note_ids: vec![project_id.to_owned()],
        },
        None,
    )
    .unwrap();
    rebuild_database_projection(&conn, &vault).unwrap();
    let value: String = conn
        .query_row(
            "SELECT canonical_json FROM db_values WHERE note_id = ?1 AND property_id = ?2",
            [project_id, rollup_id],
            |row| row.get(0),
        )
        .unwrap();
    assert!(
        value.contains('1'),
        "the task has no stored Status but reads as To do, so it is counted: {value}"
    );
    // The task file only gained its relation line, never a Status line.
    assert!(!fs::read_to_string(tasks.join("Task.md"))
        .unwrap()
        .contains("Status"));
    let _ = fs::remove_dir_all(&vault);
}
