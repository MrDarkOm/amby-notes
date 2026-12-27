//! A YAML conflict is a disagreement between a note header and a legacy record shard. A record
//! made from the header alone has nothing to disagree with, however the header writes its values.
use super::*;
use crate::database::mutations::{
    create_database, create_database_property, CreateDatabasePropertyRequest,
    CreateDatabaseRequest, DatabaseCreateMode,
};
use crate::index::{open_connection, sync_vault};
use crate::self_write::SelfWriteTracker;
use serde_json::json;
use std::path::PathBuf;

const DATABASE: &str = "01J00000000000000000000000";
const SHARD_ROW: &str = "01J00000000000000000000001";
const HEADER_ROW: &str = "01J00000000000000000000002";
const BROKEN_SHARD_ROW: &str = "01J00000000000000000000003";
const COUNT: &str = "01J00000000000000000000004";
const COLOR: &str = "01J00000000000000000000005";
const RED: &str = "01J00000000000000000000006";

struct Vault(PathBuf);

impl Drop for Vault {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn temp_vault(name: &str) -> Vault {
    let root = std::env::temp_dir().join(format!("amby-conflict-{name}-{}", Ulid::generate()));
    fs::create_dir_all(&root).unwrap();
    Vault(root)
}

/// A database as the app creates it today, with a second one so that a scoped rebuild stays
/// scoped.
fn current_database(vault: &Path) -> (String, Vec<String>) {
    let watcher = SelfWriteTracker::new();
    let database = |name: &str| {
        create_database(
            vault,
            &watcher,
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Standalone,
                parent_path: Some(vault.to_string_lossy().into_owned()),
                note_path: None,
                name: name.to_owned(),
            },
        )
        .unwrap()
    };
    let tasks = database("Tasks");
    database("Other");
    let mut revision = tasks.manifest_revision.clone();
    let mut property_ids = Vec::new();
    for (name, property_type, options) in [
        ("Color", "select", vec!["Red", "Blue"]),
        ("Tags", "multiSelect", vec!["One", "Two"]),
        ("Price", "number", vec![]),
    ] {
        let property = create_database_property(
            vault,
            &watcher,
            &CreateDatabasePropertyRequest {
                expected_generation: 1,
                database_id: tasks.database_id.clone(),
                expected_manifest_revision: revision,
                name: name.to_owned(),
                property_type: property_type.to_owned(),
                options: options.into_iter().map(str::to_owned).collect(),
                ..Default::default()
            },
        )
        .unwrap();
        revision = property.manifest_revision;
        property_ids.push(property.property_id);
    }
    bind_to_names(&vault.join("Tasks"));
    fs::write(
        vault.join("Tasks/Row.md"),
        format!(
            "---\namby-id: {HEADER_ROW}\nColor: Red\nTags:\n  - One\n  - Two\nPrice: 1.10\n---\n# Row\n"
        ),
    )
    .unwrap();
    (tasks.database_id, property_ids)
}

/// Gives each property the header binding a rename pins to it. Only bound properties are compared.
fn bind_to_names(container: &Path) {
    let path = crate::database::discovery::manifest_path_for_container(container);
    let mut manifest: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    assert_eq!(manifest["formatVersion"], 2);
    for property in manifest["properties"].as_array_mut().unwrap() {
        property["yamlBinding"] = json!({"key": property["name"], "direction": "twoWay"});
    }
    fs::write(path, serde_json::to_vec_pretty(&manifest).unwrap()).unwrap();
}

/// A version 1 database: one row with a shard that disagrees with its header, one row without a
/// shard and one row whose shard cannot be read.
fn legacy_database(vault: &Path) {
    let container = vault.join("Database");
    fs::create_dir_all(container.join(".ambd/records")).unwrap();
    let manifest = json!({
        "format": "amby-database",
        "formatVersion": 1,
        "databaseId": DATABASE,
        "name": "Database",
        "locked": false,
        "membership": {"kind": "filesystem-descendants", "recursive": true},
        "properties": [{
            "id": COUNT, "name": "Count", "type": "number", "pageVisibility": "alwaysShow",
            "yamlBinding": {"key": "count", "direction": "twoWay"},
            "config": {"format": "number", "currency": null}
        }, {
            "id": COLOR, "name": "Color", "type": "select", "pageVisibility": "alwaysShow",
            "yamlBinding": {"key": "color", "direction": "twoWay"},
            "config": {"options": [{"id": RED, "name": "Red", "color": "red"}]}
        }],
        "viewOrder": [],
        "defaultViewId": null,
        "templateOrder": [],
        "defaultTemplateId": null
    });
    fs::write(
        container.join("ambd.json"),
        serde_json::to_vec_pretty(&manifest).unwrap(),
    )
    .unwrap();
    for (name, note_id, header) in [
        ("Shard", SHARD_ROW, "count: 3"),
        ("Header", HEADER_ROW, "count: 1.10\ncolor: Red"),
        ("Broken", BROKEN_SHARD_ROW, "count: 1.10\ncolor: Red"),
    ] {
        fs::write(
            container.join(format!("{name}.md")),
            format!("---\namby-id: {note_id}\n{header}\n---\n# {name}\n"),
        )
        .unwrap();
    }
    fs::write(
        container.join(format!(".ambd/records/{SHARD_ROW}.json")),
        serde_json::to_vec_pretty(&json!({
            "format": "amby-database-record",
            "formatVersion": 1,
            "databaseId": DATABASE,
            "noteId": SHARD_ROW,
            "values": {COUNT: {"type": "number", "decimal": "2"}},
            "yamlSyncBases": {
                COUNT: {"state": "value", "value": {"type": "number", "decimal": "1"}}
            }
        }))
        .unwrap(),
    )
    .unwrap();
    fs::write(
        container.join(format!(".ambd/records/{BROKEN_SHARD_ROW}.json")),
        b"{broken",
    )
    .unwrap();
}

/// Every conflict row and every conflict diagnostic, as `note/property`.
fn conflicts(conn: &Connection) -> (Vec<String>, usize) {
    let mut statement = conn
        .prepare("SELECT note_id || '/' || property_id FROM db_yaml_conflicts ORDER BY 1")
        .unwrap();
    let rows = statement
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<Vec<String>, _>>()
        .unwrap();
    let diagnostics = conn
        .query_row(
            "SELECT COUNT(*) FROM db_diagnostics WHERE code = 'yamlConflict'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    (rows, diagnostics)
}

fn none() -> (Vec<String>, usize) {
    (Vec::new(), 0)
}

fn row_values(conn: &Connection, note_id: &str) -> i64 {
    conn.query_row(
        "SELECT COUNT(*) FROM db_values WHERE note_id = ?1",
        [note_id],
        |row| row.get(0),
    )
    .unwrap()
}

#[test]
fn a_header_only_row_has_no_conflict_after_a_rebuild() {
    let vault = temp_vault("rebuild");
    current_database(&vault.0);
    let conn = open_connection(&vault.0).unwrap();
    sync_vault(&conn, &vault.0).unwrap();

    rebuild_database_projection(&conn, &vault.0).unwrap();

    assert_eq!(row_values(&conn, HEADER_ROW), 3);
    assert_eq!(conflicts(&conn), none());
}

#[test]
fn a_header_only_row_has_no_conflict_after_an_incremental_update() {
    let vault = temp_vault("incremental");
    let (database_id, _) = current_database(&vault.0);
    let conn = open_connection(&vault.0).unwrap();
    sync_vault(&conn, &vault.0).unwrap();
    rebuild_database_projection(&conn, &vault.0).unwrap();

    update_database_values_incremental(&conn, &vault.0, &database_id, &[HEADER_ROW.to_owned()])
        .unwrap();
    assert_eq!(conflicts(&conn).0, Vec::<String>::new());

    rebuild_database_projection_scoped(&conn, &vault.0, &[&database_id]).unwrap();
    assert_eq!(row_values(&conn, HEADER_ROW), 3);
    assert_eq!(conflicts(&conn), none());
}

#[test]
fn leftover_shards_of_a_current_database_report_nothing() {
    let vault = temp_vault("leftover");
    let (database_id, properties) = current_database(&vault.0);
    let records = vault.0.join("Tasks/.ambd/records");
    fs::create_dir_all(&records).unwrap();
    fs::write(
        records.join(format!("{HEADER_ROW}.json")),
        serde_json::to_vec_pretty(&json!({
            "format": "amby-database-record",
            "formatVersion": 1,
            "databaseId": database_id,
            "noteId": HEADER_ROW,
            "values": {properties[2].clone(): {"type": "number", "decimal": "7"}}
        }))
        .unwrap(),
    )
    .unwrap();
    let conn = open_connection(&vault.0).unwrap();
    sync_vault(&conn, &vault.0).unwrap();

    rebuild_database_projection(&conn, &vault.0).unwrap();

    assert_eq!(conflicts(&conn), none());
}

#[test]
fn only_the_rows_with_a_readable_shard_report_a_legacy_conflict() {
    let vault = temp_vault("mixed");
    legacy_database(&vault.0);
    let conn = open_connection(&vault.0).unwrap();
    sync_vault(&conn, &vault.0).unwrap();

    rebuild_database_projection(&conn, &vault.0).unwrap();

    assert_eq!(row_values(&conn, HEADER_ROW), 2);
    assert_eq!(row_values(&conn, BROKEN_SHARD_ROW), 2);
    assert_eq!(conflicts(&conn), (vec![format!("{SHARD_ROW}/{COUNT}")], 1));
}

#[test]
fn an_index_with_false_conflicts_is_rebuilt_without_them() {
    let vault = temp_vault("old-index");
    let (database_id, properties) = current_database(&vault.0);
    let conn = open_connection(&vault.0).unwrap();
    sync_vault(&conn, &vault.0).unwrap();
    rebuild_database_projection(&conn, &vault.0).unwrap();
    // What an index published under rules 2 holds.
    conn.execute(
        "INSERT OR REPLACE INTO db_yaml_conflicts (database_id, note_id, property_id, base_json, shard_json, yaml_json, note_revision, record_revision) VALUES (?1, ?2, ?3, 'null', 'null', '1', '', '')",
        params![database_id, HEADER_ROW, properties[0]],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO db_diagnostics (diagnostic_id, scope_kind, scope_key, code, severity, details_json, first_seen_at, last_seen_at) VALUES ('old', 'database', ?1, 'yamlConflict', 'error', '{}', 0, 0)",
        [&database_id],
    )
    .unwrap();
    let tx = conn.unchecked_transaction().unwrap();
    set_metadata(&tx, "database_projection_rules", "2").unwrap();
    tx.commit().unwrap();

    assert!(cached_projection_version(&conn, &vault.0)
        .unwrap()
        .is_none());
    rebuild_database_projection(&conn, &vault.0).unwrap();

    assert_eq!(conflicts(&conn), none());
    assert!(cached_projection_version(&conn, &vault.0)
        .unwrap()
        .is_some());
}
