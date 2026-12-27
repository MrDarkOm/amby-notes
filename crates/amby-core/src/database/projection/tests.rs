use super::*;
use crate::database::model::{
    DatabaseFieldRef, DatabasePageRequest, DatabaseQueryRequest, DatabaseQuerySource,
    DatabaseQuerySpec, DatabaseSortSpec,
};
use crate::database::query::query_database;
use crate::index::{open_connection, sync_vault};
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

fn temp_vault(name: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let root = std::env::temp_dir().join(format!("amby-projection-{name}-{nanos}"));
    fs::create_dir_all(&root).unwrap();
    root
}

fn manifest(id: &str, view_id: Option<&str>) -> Value {
    json!({
        "format": "amby-database",
        "formatVersion": 1,
        "databaseId": id,
        "name": "Database",
        "locked": false,
        "membership": {"kind": "filesystem-descendants", "recursive": true},
        "properties": [{
            "id": "01J00000000000000000000004",
            "name": "Count",
            "type": "number",
            "pageVisibility": "alwaysShow",
            "yamlBinding": null,
            "config": {"format": "number", "currency": null}
        }],
        "viewOrder": view_id.into_iter().collect::<Vec<_>>(),
        "defaultViewId": view_id,
        "templateOrder": [],
        "defaultTemplateId": null
    })
}

#[test]
fn exact_decimal_keys_order_negative_prefixes_and_normalize_equal_values() {
    let ordered = [
        "-90071992547409931234567890.125",
        "-90071992547409931234567890.12",
        "-100",
        "-10.01",
        "-10",
        "-1.23",
        "-1.2",
        "-1.001",
        "-1",
        "-0.001",
        "0",
        "0.001",
        "1",
        "1.001",
        "1.2",
        "1.23",
        "10",
        "90071992547409931234567890.12",
        "90071992547409931234567890.125",
    ];
    for pair in ordered.windows(2) {
        assert!(
            decimal_sort_key(pair[0]).unwrap() < decimal_sort_key(pair[1]).unwrap(),
            "{} must precede {}",
            pair[0],
            pair[1]
        );
    }
    for (left, right) in [
        ("-1.200", "-1.2"),
        ("-0", "0"),
        ("1.2e3", "1200"),
        ("+001.00", "1"),
    ] {
        assert_eq!(decimal_sort_key(left), decimal_sort_key(right));
    }
}

#[test]
fn relations_resolve_against_the_declared_target_and_rebuild_without_source_changes() {
    let vault = temp_vault("relation-target");
    let source_id = "01J00000000000000000000000";
    let target_id = "01J00000000000000000000010";
    let row_id = "01J00000000000000000000001";
    let target_note_id = "01J00000000000000000000011";
    let missing_id = "01J00000000000000000000012";
    let property_id = "01J00000000000000000000004";
    let mut sources = Vec::new();
    for (name, database_id, note_id) in [
        ("Source", source_id, row_id),
        ("Target", target_id, target_note_id),
    ] {
        let container = vault.join(name);
        fs::create_dir_all(container.join(".ambd/records")).unwrap();
        let mut definition = manifest(database_id, None);
        definition["name"] = json!(name);
        definition["properties"] = if database_id == source_id {
            json!([{
                "id": property_id, "name": "Related", "type": "relation",
                "pageVisibility": "alwaysShow", "yamlBinding": null,
                "config": {"targetDatabaseId": target_id, "maxItems": null, "inversePropertyId": null}
            }])
        } else {
            json!([])
        };
        sources.push((
            container.join("ambd.json"),
            serde_json::to_vec_pretty(&definition).unwrap(),
        ));
        sources.push((
            container.join("Row.md"),
            format!("---\namby-id: {note_id}\n---\n# Row\n").into_bytes(),
        ));
    }
    sources.push((vault.join(format!("Source/.ambd/records/{row_id}.json")),
            serde_json::to_vec_pretty(&json!({
                "format": "amby-database-record", "formatVersion": 1,
                "databaseId": source_id, "noteId": row_id,
                "values": {property_id: {"type":"relation", "targetNoteIds":[target_note_id, row_id, missing_id]}}
            })).unwrap()));
    for (path, bytes) in &sources {
        fs::write(path, bytes).unwrap();
    }

    // Two independent, empty indexes must reconstruct the same links.
    for _ in 0..2 {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        sync_vault(&conn, &vault).unwrap();
        let report = rebuild_database_projection(&conn, &vault).unwrap();
        assert_eq!(report.state, HEALTHY);
        let mut statement = conn
            .prepare("SELECT target_note_id, target_state FROM db_relation_edges ORDER BY position")
            .unwrap();
        let edges = statement
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        assert_eq!(
            edges,
            [
                (target_note_id, "resolved"),
                (row_id, "outsideDatabase"),
                (missing_id, "missing")
            ]
            .map(|(id, state)| (id.to_owned(), state.to_owned()))
        );
        update_database_values_incremental(&conn, &vault, source_id, &[row_id.to_owned()]).unwrap();
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM db_relation_edges", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(count, 3);
        for (path, bytes) in &sources {
            assert_eq!(fs::read(path).unwrap(), *bytes);
        }
    }
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn rebuild_publishes_complete_projection_and_exact_decimal_columns() {
    let vault = temp_vault("publish");
    let database = vault.join("Database");
    fs::create_dir_all(database.join(".ambd/records")).unwrap();
    fs::write(
        database.join("ambd.json"),
        serde_json::to_vec_pretty(&manifest("01J00000000000000000000000", None)).unwrap(),
    )
    .unwrap();
    fs::write(
        database.join("Row.md"),
        "---\namby-id: 01J00000000000000000000001\n---\n# Row\n",
    )
    .unwrap();
    fs::write(
            database.join(".ambd/records/01J00000000000000000000001.json"),
            serde_json::to_vec_pretty(&json!({
                "format": "amby-database-record",
                "formatVersion": 1,
                "databaseId": "01J00000000000000000000000",
                "noteId": "01J00000000000000000000001",
                "values": {
                    "01J00000000000000000000004": {"type":"number", "decimal":"90071992547409931234567890.125"}
                }
            }))
            .unwrap(),
        )
        .unwrap();
    let conn = open_connection(&vault).unwrap();
    sync_vault(&conn, &vault).unwrap();
    let report = rebuild_database_projection(&conn, &vault).unwrap();
    assert!(report.published);
    assert_eq!(report.state, HEALTHY);
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM db_databases", [], |row| row.get(0))
        .unwrap();
    assert_eq!(count, 1);
    let decimal: String = conn
        .query_row("SELECT decimal_value FROM db_values", [], |row| row.get(0))
        .unwrap();
    assert_eq!(decimal, "90071992547409931234567890.125");
    let real_columns: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pragma_table_info('db_values') WHERE type = 'REAL'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(real_columns, 0);
    drop(conn);
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn rebuild_projects_yaml_field_conflicts_without_mutating_sources() {
    let vault = temp_vault("yaml-conflict");
    let database = vault.join("Database");
    let note_id = "01J00000000000000000000001";
    let database_id = "01J00000000000000000000000";
    let property_id = "01J00000000000000000000004";
    fs::create_dir_all(database.join(".ambd/records")).unwrap();
    let mut manifest = manifest(database_id, None);
    manifest["properties"][0]["yamlBinding"] = json!({
        "key": "count",
        "direction": "twoWay"
    });
    let manifest_bytes = serde_json::to_vec_pretty(&manifest).unwrap();
    fs::write(database.join("ambd.json"), &manifest_bytes).unwrap();
    let note_source = format!("---\namby-id: {note_id}\ncount: 3\n---\n# Row\n");
    fs::write(database.join("Row.md"), &note_source).unwrap();
    fs::write(
        database.join(format!(".ambd/records/{note_id}.json")),
        serde_json::to_vec_pretty(&json!({
            "format": "amby-database-record",
            "formatVersion": 1,
            "databaseId": database_id,
            "noteId": note_id,
            "values": {
                property_id: {"type":"number", "decimal":"2"}
            },
            "yamlSyncBases": {
                property_id: {
                    "state":"value",
                    "value":{"type":"number", "decimal":"1"}
                }
            }
        }))
        .unwrap(),
    )
    .unwrap();
    let conn = open_connection(&vault).unwrap();
    sync_vault(&conn, &vault).unwrap();
    rebuild_database_projection(&conn, &vault).unwrap();
    let conflicts: i64 = conn
        .query_row("SELECT COUNT(*) FROM db_yaml_conflicts", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(conflicts, 1);
    let diagnostic: String = conn
        .query_row(
            "SELECT code FROM db_diagnostics WHERE code = 'yamlConflict'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(diagnostic, "yamlConflict");
    assert_eq!(
        fs::read(database.join("Row.md")).unwrap(),
        note_source.as_bytes()
    );
    assert_eq!(
        fs::read(database.join("ambd.json")).unwrap(),
        manifest_bytes
    );
    drop(conn);
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn broken_rebuild_preserves_existing_projection_and_marks_stale() {
    let vault = temp_vault("stale");
    let database = vault.join("Database");
    fs::create_dir_all(&database).unwrap();
    fs::write(
        database.join("ambd.json"),
        serde_json::to_vec_pretty(&manifest("01J00000000000000000000000", None)).unwrap(),
    )
    .unwrap();
    let conn = open_connection(&vault).unwrap();
    let first = rebuild_database_projection(&conn, &vault).unwrap();
    assert!(first.published);
    fs::write(database.join("ambd.json"), b"{broken").unwrap();
    let second = rebuild_database_projection(&conn, &vault).unwrap();
    assert!(!second.published);
    assert_eq!(second.state, STALE_READ_ONLY);
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM db_databases", [], |row| row.get(0))
        .unwrap();
    assert_eq!(count, 1);
    drop(conn);
    fs::remove_dir_all(vault).unwrap();
}

/// The person is told what is wrong with the database, not only that the refresh failed.
#[test]
fn a_refresh_that_meets_a_broken_or_missing_manifest_says_which() {
    let vault = temp_vault("refresh-reason");
    let database = vault.join("Database");
    fs::create_dir_all(&database).unwrap();
    let id = "01J00000000000000000000000";
    let path = database.join("ambd.json");
    fs::write(
        &path,
        serde_json::to_vec_pretty(&manifest(id, None)).unwrap(),
    )
    .unwrap();
    let conn = open_connection(&vault).unwrap();
    rebuild_database_projection(&conn, &vault).unwrap();
    fs::write(&path, b"{broken").unwrap();
    let broken = refresh_database_views(&conn, &vault, id).unwrap_err();
    assert_eq!(broken.reason, FailureReason::InvalidValue);
    fs::remove_file(&path).unwrap();
    let missing = refresh_database_views(&conn, &vault, id).unwrap_err();
    assert_eq!(missing.reason, FailureReason::Io);
    drop(conn);
    fs::remove_dir_all(vault).unwrap();
}

/// Its size and time are the same, so the index alone does not show that it cannot be read.
#[cfg(unix)]
#[test]
fn an_unchanged_note_that_cannot_be_read_keeps_its_published_record() {
    use std::os::unix::fs::PermissionsExt;
    let vault = temp_vault("unreadable");
    let database = vault.join("Database");
    fs::create_dir_all(&database).unwrap();
    fs::write(
        database.join("ambd.json"),
        serde_json::to_vec_pretty(&manifest("01J00000000000000000000000", None)).unwrap(),
    )
    .unwrap();
    let note = database.join("Row.md");
    fs::write(
        &note,
        "---\namby-id: 01J00000000000000000000001\n---\nText\n",
    )
    .unwrap();
    let conn = open_connection(&vault).unwrap();
    crate::index::sync_vault(&conn, &vault).unwrap();
    let records = || -> i64 {
        conn.query_row("SELECT COUNT(*) FROM db_record_revisions", [], |row| {
            row.get(0)
        })
        .unwrap()
    };
    assert_eq!(
        rebuild_after_index_sync(&conn, &vault).unwrap().state,
        HEALTHY
    );
    assert_eq!(records(), 1);

    fs::set_permissions(&note, fs::Permissions::from_mode(0o000)).unwrap();
    let report = rebuild_after_index_sync(&conn, &vault).unwrap();
    fs::set_permissions(&note, fs::Permissions::from_mode(0o644)).unwrap();

    assert_eq!(report.state, STALE_READ_ONLY);
    assert_eq!(records(), 1);
    assert_eq!(
        rebuild_after_index_sync(&conn, &vault).unwrap().state,
        HEALTHY
    );
    drop(conn);
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn healthy_projection_can_be_reused_without_rereading_sources() {
    let vault = temp_vault("cache");
    let database = vault.join("Database");
    fs::create_dir_all(&database).unwrap();
    fs::write(
        database.join("ambd.json"),
        serde_json::to_vec_pretty(&manifest("01J00000000000000000000000", None)).unwrap(),
    )
    .unwrap();
    let conn = open_connection(&vault).unwrap();
    let report = rebuild_database_projection(&conn, &vault).unwrap();
    assert_eq!(
        cached_projection_version(&conn, &vault).unwrap(),
        Some(crate::database::model::ProjectionVersion {
            epoch: report.epoch,
            seq: report.seq,
        })
    );
    let mut changed_manifest = manifest("01J00000000000000000000000", None);
    changed_manifest["name"] = json!("Changed");
    fs::write(
        database.join("ambd.json"),
        serde_json::to_vec_pretty(&changed_manifest).unwrap(),
    )
    .unwrap();
    assert!(cached_projection_version(&conn, &vault).unwrap().is_none());
    conn.execute(
        "UPDATE index_metadata SET value = ?1 WHERE key = 'database_projection_status'",
        [STALE_READ_ONLY],
    )
    .unwrap();
    assert!(cached_projection_version(&conn, &vault).unwrap().is_none());
    drop(conn);
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn foreign_keys_and_projection_metadata_are_present() {
    let vault = temp_vault("schema");
    let conn = open_connection(&vault).unwrap();
    let tables: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name LIKE 'db_%'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert!(tables >= 12);
    let version: String = conn
        .query_row(
            "SELECT value FROM index_metadata WHERE key = 'database_schema_version'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(version, "1");
    drop(conn);
    fs::remove_dir_all(vault).unwrap();
}

#[test]
#[ignore = "run through scripts/run-database-benchmark.mjs"]
fn database_fixture_benchmark_reports_rebuild_and_query_timings() {
    let root = PathBuf::from(
        std::env::var("AMBY_DB_BENCHMARK_ROOT")
            .expect("AMBY_DB_BENCHMARK_ROOT must point to a disposable fixture"),
    );
    let database_id = std::env::var("AMBY_DB_BENCHMARK_DATABASE_ID")
        .expect("AMBY_DB_BENCHMARK_DATABASE_ID must be set");
    let connection = open_connection(&root).unwrap();
    let sync_start = std::time::Instant::now();
    sync_vault(&connection, &root).unwrap();
    let sync_ms = sync_start.elapsed().as_secs_f64() * 1000.0;
    let rebuild_start = std::time::Instant::now();
    rebuild_database_projection(&connection, &root).unwrap();
    let rebuild_ms = rebuild_start.elapsed().as_secs_f64() * 1000.0;
    let request = DatabaseQueryRequest {
        expected_generation: 1,
        database_id: database_id.clone(),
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
    };
    let query_start = std::time::Instant::now();
    let result = query_database(&connection, &request).unwrap();
    let query_ms = query_start.elapsed().as_secs_f64() * 1000.0;
    // Page payload: full values versus values limited to 6 visible properties.
    let page_bytes = serde_json::to_vec(&result).unwrap().len();
    let visible_properties: Vec<String> = {
        let mut keys: Vec<String> = result
            .rows
            .first()
            .map(|row| {
                serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&row.values_json)
                    .unwrap()
                    .keys()
                    .cloned()
                    .collect()
            })
            .unwrap_or_default();
        keys.sort();
        keys.truncate(6);
        keys
    };
    let projected_request = DatabaseQueryRequest {
        property_ids: Some(visible_properties.clone()),
        ..request.clone()
    };
    let projected_start = std::time::Instant::now();
    let limited = query_database(&connection, &projected_request).unwrap();
    let projected_ms = projected_start.elapsed().as_secs_f64() * 1000.0;
    assert_eq!(limited.total_count, result.total_count);
    assert_eq!(limited.rows.len(), result.rows.len());
    for (row, selected) in result.rows.iter().zip(&limited.rows) {
        let mut values =
            serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&row.values_json)
                .unwrap();
        values.retain(|key, _| visible_properties.contains(key));
        assert_eq!(row.note_id, selected.note_id);
        assert_eq!(row.row_revision, selected.row_revision);
        assert_eq!(
            serde_json::to_string(&values).unwrap(),
            selected.values_json
        );
    }
    let limited_page_bytes = serde_json::to_vec(&limited).unwrap().len();
    let value_count: usize = result
        .rows
        .iter()
        .map(|row| {
            serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&row.values_json)
                .unwrap()
                .len()
        })
        .sum();
    // Next page through the cursor.
    let mut next_request = request.clone();
    next_request.page.cursor = result.next_cursor.clone();
    let next_start = std::time::Instant::now();
    let next_result = query_database(&connection, &next_request).unwrap();
    let next_page_ms = next_start.elapsed().as_secs_f64() * 1000.0;
    // Approximate load_values: the same db_values read for the page's note ids, without
    // the reciprocal-relation step (load_values is private, so this mirrors its main SQL).
    let load_start = std::time::Instant::now();
    let mut loaded = 0_usize;
    {
        let placeholders = vec!["?"; result.rows.len()].join(",");
        let sql = format!(
            "SELECT note_id, property_id, canonical_json FROM db_values WHERE database_id = ? AND note_id IN ({placeholders})"
        );
        let mut bindings = vec![rusqlite::types::Value::Text(database_id.clone())];
        bindings.extend(
            result
                .rows
                .iter()
                .map(|row| rusqlite::types::Value::Text(row.note_id.clone())),
        );
        let mut statement = connection.prepare(&sql).unwrap();
        let mut rows = statement
            .query(rusqlite::params_from_iter(bindings))
            .unwrap();
        while let Some(row) = rows.next().unwrap() {
            let canonical: String = row.get(2).unwrap();
            let _: serde_json::Value =
                serde_json::from_str(&canonical).unwrap_or(serde_json::Value::Null);
            loaded += 1;
        }
    }
    let load_values_ms = load_start.elapsed().as_secs_f64() * 1000.0;
    let search_start = std::time::Instant::now();
    let mut search_count = 0_u64;
    for term in ["Алекс", "Unicode", "Character 000500"] {
        let mut search_request = request.clone();
        search_request.search = Some(term.to_owned());
        let matches = query_database(&connection, &search_request)
            .unwrap()
            .total_count;
        if term == "Unicode" {
            assert!(
                result.total_count > 0,
                "fixture should contain database rows"
            );
            assert_eq!(
                matches, result.total_count,
                "every fixture row should match its Description property"
            );
        }
        search_count += matches;
    }
    let search_ms = search_start.elapsed().as_secs_f64() * 1000.0;
    let projection_checksum = projection_checksum_sha256(&connection);
    let rebuild_phases_ms = measure_rebuild_phases(&root);
    println!(
        "DB_BENCHMARK_JSON={}",
        json!({
            "databaseId": database_id,
            "rowCount": result.total_count,
            "firstPage": result.rows.len(),
            "syncMs": sync_ms,
            "rebuildMs": rebuild_ms,
            "rebuildPhasesMs": rebuild_phases_ms,
            "firstPageMs": query_ms,
            "nextPageMs": next_page_ms,
            "nextPageRows": next_result.rows.len(),
            "visibleProperties": visible_properties.len(),
            "valuesPerRow": value_count / result.rows.len().max(1),
            "pageBytes": page_bytes,
            "pageBytesSixProperties": limited_page_bytes,
            "firstPageSixPropertiesMs": projected_ms,
            "loadValuesApproxMs": load_values_ms,
            "loadValuesRows": loaded,
            "threeSearchesMs": search_ms,
            "searchCountChecksum": search_count,
            "projectionChecksum": projection_checksum,
        })
    );
}

fn projection_checksum_sha256(conn: &Connection) -> String {
    use sha2::{Digest, Sha256};

    let mut hasher = Sha256::new();
    for (table, rows) in dump_projection(conn) {
        hasher.update(b"TABLE:");
        hasher.update(table.as_bytes());
        hasher.update(b"\n");
        for row in rows {
            hasher.update(row.as_bytes());
            hasher.update(b"\n");
        }
    }
    let mut statement = conn
        .prepare(
            "SELECT type, name, tbl_name, sql FROM sqlite_master \
             WHERE tbl_name LIKE 'db_%' \
               AND type IN ('table', 'index') \
               AND name NOT LIKE 'db_values_fts_%' \
             ORDER BY type, name, tbl_name",
        )
        .unwrap();
    let schema_rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?,
            ))
        })
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    for (kind, name, tbl_name, sql) in schema_rows {
        hasher.update(b"SCHEMA:");
        hasher.update(kind.as_bytes());
        hasher.update(b"|");
        hasher.update(name.as_bytes());
        hasher.update(b"|");
        hasher.update(tbl_name.as_bytes());
        hasher.update(b"|");
        if let Some(sql) = sql {
            hasher.update(sql.as_bytes());
        }
        hasher.update(b"\n");
    }
    format!("{:x}", hasher.finalize())
}

/// Times the steps of `rebuild::rebuild_projection` one by one on a fresh index; keep the two in step.
fn measure_rebuild_phases(root: &Path) -> Value {
    let phase_dir = temp_vault("benchmark-phases");
    let phase_conn = open_connection(&phase_dir).unwrap();
    sync_vault(&phase_conn, root).unwrap();

    let ms = |start: std::time::Instant| start.elapsed().as_secs_f64() * 1000.0;

    let start = std::time::Instant::now();
    let discovery = crate::database::discovery::discover_vault(root).unwrap();
    let discover_vault_ms = ms(start);

    let start = std::time::Instant::now();
    let manifests = read_manifests(&discovery).unwrap();
    let read_manifests_ms = ms(start);

    let start = std::time::Instant::now();
    let frozen = frozen_database_ids(&phase_conn, &discovery).unwrap();
    let frozen_database_ids_ms = ms(start);

    let start = std::time::Instant::now();
    let stored = stored_database_ids(&phase_conn).unwrap();
    let kept =
        scoped_kept_databases(&phase_conn, &discovery, &manifests, &frozen, &stored, &[]).unwrap();
    let scoped_kept_databases_ms = ms(start);

    let start = std::time::Instant::now();
    let inputs = load_inputs(&discovery, manifests, &kept).unwrap();
    let load_inputs_ms = ms(start);

    let preserved: HashSet<String> = frozen.intersection(&stored).cloned().collect();
    let epoch = Ulid::generate().to_string();
    let state = if inputs.iter().any(|input| input.database.read_only) {
        STALE_READ_ONLY
    } else {
        HEALTHY
    };
    let overall = if frozen.is_empty() {
        state
    } else {
        STALE_READ_ONLY
    };

    let start = std::time::Instant::now();
    let source_stamp = database_source_stamp(root).unwrap();
    let source_stamp_ms = ms(start);

    let previous_cache: i64 = phase_conn
        .query_row("PRAGMA cache_size", [], |row| row.get(0))
        .unwrap();
    phase_conn
        .execute_batch("PRAGMA cache_size = -131072")
        .unwrap();

    let start = std::time::Instant::now();
    let tx = phase_conn.unchecked_transaction().unwrap();
    replace_projection(&tx, &discovery, &inputs, state, &frozen, &preserved, &kept).unwrap();
    set_metadata(&tx, "database_projection_epoch", &epoch).unwrap();
    set_metadata(&tx, "database_projection_seq", "0").unwrap();
    set_metadata(&tx, "database_projection_status", overall).unwrap();
    set_metadata(&tx, "database_projection_source_stamp", &source_stamp).unwrap();
    set_metadata(&tx, "database_projection_rules", PROJECTION_RULES).unwrap();
    let replace_projection_ms = ms(start);

    let start = std::time::Instant::now();
    tx.commit().unwrap();
    let commit_ms = ms(start);

    let compute_phases_ms = measure_compute_phases(&phase_conn, &discovery, &inputs, state, &kept);

    let _ = phase_conn.execute_batch(&format!("PRAGMA cache_size = {previous_cache}"));
    drop(phase_conn);
    let _ = fs::remove_dir_all(phase_dir);

    let sum = discover_vault_ms
        + read_manifests_ms
        + frozen_database_ids_ms
        + scoped_kept_databases_ms
        + load_inputs_ms
        + source_stamp_ms
        + replace_projection_ms
        + commit_ms;

    json!({
        "discoverVault": discover_vault_ms,
        "readManifests": read_manifests_ms,
        "frozenDatabaseIds": frozen_database_ids_ms,
        "scopedKeptDatabases": scoped_kept_databases_ms,
        "loadInputs": load_inputs_ms,
        "sourceStamp": source_stamp_ms,
        "replaceProjection": replace_projection_ms,
        "computePhasesMs": compute_phases_ms,
        "commit": commit_ms,
        "sum": sum,
    })
}

fn measure_compute_phases(
    conn: &Connection,
    discovery: &DiscoveryResult,
    inputs: &[DatabaseInput],
    state: &str,
    kept: &HashSet<String>,
) -> Value {
    let ms = |start: std::time::Instant| start.elapsed().as_secs_f64() * 1000.0;
    let tx = conn.unchecked_transaction().unwrap();
    let inserts_start = std::time::Instant::now();
    drop_db_values_secondary_indexes(&tx).unwrap();
    for table in [
        "db_value_files",
        "db_value_options",
        "db_relation_edges",
        "db_values_fts",
        "db_values",
        "db_record_revisions",
        "db_yaml_conflicts",
        "db_members",
        "db_options",
        "db_properties",
        "db_views",
        "db_templates",
        "db_databases",
        "db_diagnostics",
    ] {
        tx.execute(&format!("DELETE FROM {table}"), []).unwrap();
    }
    let note_by_path = discovery
        .notes
        .iter()
        .map(|note| (note.relative_path.as_str(), note))
        .collect::<HashMap<_, _>>();
    let note_by_id = discovery
        .notes
        .iter()
        .filter_map(|note| note.note_id.as_deref().map(|id| (id, note)))
        .collect::<HashMap<_, _>>();
    let mut known_note_ids = HashSet::new();
    let mut owner_by_note_id = HashMap::new();
    for note in &discovery.notes {
        if let (Some(note_id), Some(database_id)) =
            (note.note_id.as_deref(), note.owner_database_id.as_deref())
        {
            owner_by_note_id.insert(note_id.to_owned(), database_id.to_owned());
        }
    }
    for input in inputs {
        insert_database(&tx, input, state, &note_by_path).unwrap();
        insert_properties(&tx, input).unwrap();
        insert_views_and_templates(&tx, input, state).unwrap();
        for note in discovery.notes.iter().filter(|note| {
            note.owner_database_id.as_deref() == Some(input.manifest.value.database_id.as_str())
        }) {
            if let Some(note_id) = note.note_id.as_deref() {
                if note_exists(&tx, note_id).unwrap() && known_note_ids.insert(note_id.to_owned()) {
                    insert_member(&tx, input, note).unwrap();
                }
            }
        }
        for record in &input.records {
            let Some(note) = note_by_id.get(record.value.note_id.as_str()) else {
                continue;
            };
            if note.owner_database_id.as_deref() != Some(input.manifest.value.database_id.as_str())
                || !note_exists(&tx, &record.value.note_id).unwrap()
            {
                continue;
            }
            tx.execute(
                "INSERT INTO db_record_revisions (database_id, note_id, revision) VALUES (?1, ?2, ?3)",
                params![
                    input.manifest.value.database_id,
                    record.value.note_id,
                    record.revision,
                ],
            )
            .unwrap();
            insert_record_values(&tx, input, record, &owner_by_note_id, &note_by_id).unwrap();
            if input.shard_note_ids.contains(&record.value.note_id) {
                insert_yaml_conflicts(&tx, input, record, note).unwrap();
            }
        }
    }
    let inserts_ms = ms(inserts_start);

    replace_diagnostics(&tx, &discovery.diagnostics).unwrap();

    let formulas_start = std::time::Instant::now();
    for input in inputs {
        let member_note_ids = discovery
            .notes
            .iter()
            .filter(|note| {
                note.owner_database_id.as_deref() == Some(input.manifest.value.database_id.as_str())
            })
            .filter_map(|note| note.note_id.clone())
            .collect::<Vec<_>>();
        crate::database::formula::compute_formulas_for_notes(
            &tx,
            &input.manifest.value.database_id,
            &member_note_ids,
            &input.manifest.value,
        )
        .unwrap();
    }
    let formulas_ms = ms(formulas_start);

    let rollups_start = std::time::Instant::now();
    for input in inputs {
        let member_note_ids = discovery
            .notes
            .iter()
            .filter(|note| {
                note.owner_database_id.as_deref() == Some(input.manifest.value.database_id.as_str())
            })
            .filter_map(|note| note.note_id.clone())
            .collect::<Vec<_>>();
        crate::database::formula::compute_rollups_for_notes(
            &tx,
            &input.manifest.value.database_id,
            &member_note_ids,
            &input.manifest.value,
        )
        .unwrap();
    }
    let rollups_ms = ms(rollups_start);

    let indexes_start = std::time::Instant::now();
    create_db_values_secondary_indexes(&tx).unwrap();
    let indexes_ms = ms(indexes_start);

    let yaml_diag_start = std::time::Instant::now();
    append_yaml_conflict_diagnostics(&tx, kept).unwrap();
    let yaml_diag_ms = ms(yaml_diag_start);

    tx.rollback().unwrap();

    json!({
        "inserts": inserts_ms,
        "createIndexes": indexes_ms,
        "formulas": formulas_ms,
        "rollups": rollups_ms,
        "appendYamlDiagnostics": yaml_diag_ms,
    })
}

#[test]
fn st07_rebuild_and_incremental_are_equivalent() {
    let vault = temp_vault("equiv");
    let db_dir = vault.join("Projects");
    fs::create_dir_all(&db_dir).unwrap();

    let db_id = ulid::Ulid::generate().to_string();
    let prop_status_id = ulid::Ulid::generate().to_string();
    let prop_priority_id = ulid::Ulid::generate().to_string();

    let manifest_val = json!({
        "format": "amby-database",
        "formatVersion": 1,
        "databaseId": db_id,
        "name": "Projects",
        "containerKind": "standalone",
        "locked": false,
        "membership": { "kind": "filesystem-descendants", "recursive": true },
        "properties": [
            {
                "type": "text",
                "id": prop_status_id,
                "name": "Status",
                "pageVisibility": "alwaysShow",
                "yamlBinding": { "key": "Status", "direction": "twoWay" },
                "config": { "multiline": false }
            },
            {
                "type": "number",
                "id": prop_priority_id,
                "name": "Priority",
                "pageVisibility": "alwaysShow",
                "yamlBinding": { "key": "Priority", "direction": "twoWay" },
                "config": { "format": "number", "currency": null }
            }
        ],
        "views": [
            {
                "format": "amby-database-view",
                "formatVersion": 1,
                "databaseId": db_id,
                "viewId": ulid::Ulid::generate().to_string(),
                "name": "Table",
                "layout": "table",
                "fields": [],
                "filter": null,
                "sorts": [],
                "group": null
            }
        ],
        "templateOrder": []
    });
    fs::write(
        db_dir.join("Projects.json"),
        serde_json::to_vec_pretty(&manifest_val).unwrap(),
    )
    .unwrap();

    let note1_id = ulid::Ulid::generate().to_string();
    let note2_id = ulid::Ulid::generate().to_string();

    fs::write(
        db_dir.join("Note1.md"),
        format!("---\namby-id: {note1_id}\nStatus: Active\nPriority: 10\n---\n# Note 1\n"),
    )
    .unwrap();
    fs::write(
        db_dir.join("Note2.md"),
        format!("---\namby-id: {note2_id}\nStatus: Pending\nPriority: 5\n---\n# Note 2\n"),
    )
    .unwrap();

    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    sync_vault(&conn, &vault).unwrap();
    rebuild_database_projection(&conn, &vault).unwrap();

    // Now modify Note 2 in markdown frontmatter
    fs::write(
        db_dir.join("Note2.md"),
        format!("---\namby-id: {note2_id}\nStatus: Completed\nPriority: 42\n---\n# Note 2\n"),
    )
    .unwrap();

    // Incremental update
    update_database_values_incremental(&conn, &vault, &db_id, std::slice::from_ref(&note2_id))
        .unwrap();

    // Capture state after incremental
    type ValueRow = (String, String, String, Option<String>, Option<String>);
    let get_state = |c: &Connection| -> Vec<ValueRow> {
        let mut stmt = c.prepare(
                "SELECT note_id, property_id, value_type, text_value, decimal_value FROM db_values ORDER BY note_id, property_id"
            ).unwrap();
        stmt.query_map([], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
            ))
        })
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap()
    };

    let incremental_state = get_state(&conn);

    // Now perform a full rebuild on a fresh connection
    let fresh_conn = Connection::open_in_memory().unwrap();
    init_schema(&fresh_conn).unwrap();
    sync_vault(&fresh_conn, &vault).unwrap();
    rebuild_database_projection(&fresh_conn, &vault).unwrap();

    let rebuild_state = get_state(&fresh_conn);

    assert_eq!(
        incremental_state, rebuild_state,
        "Incremental update and full rebuild must produce identical SQLite db_values rows"
    );

    let _ = fs::remove_dir_all(vault);
}

#[test]
fn computation_diagnostics_survive_full_and_incremental_projection() {
    let vault = temp_vault("computed-diagnostics");
    let database = vault.join("Computed");
    fs::create_dir_all(database.join(".ambd/records")).unwrap();
    let database_id = "01J00000000000000000000040";
    let broken_note_id = "01J00000000000000000000041";
    let healthy_note_id = "01J00000000000000000000042";
    let minimum_id = "01J00000000000000000000044";
    let divisor_id = "01J00000000000000000000045";
    let quotient_id = "01J00000000000000000000046";
    let manifest = json!({
        "format": "amby-database",
        "formatVersion": 1,
        "databaseId": database_id,
        "name": "Computed",
        "containerKind": "standalone",
        "locked": false,
        "membership": {"kind": "filesystem-descendants", "recursive": true},
        "properties": [
            {
                "type": "number", "id": minimum_id, "name": "Minimum",
                "pageVisibility": "alwaysShow", "yamlBinding": null,
                "config": {"format": "number", "currency": null}
            },
            {
                "type": "number", "id": divisor_id, "name": "Divisor",
                "pageVisibility": "alwaysShow", "yamlBinding": null,
                "config": {"format": "number", "currency": null}
            },
            {
                "type": "formula", "id": quotient_id, "name": "Quotient",
                "pageVisibility": "alwaysShow", "yamlBinding": null,
                "config": {
                    "version": 1, "expression": "Minimum / Divisor",
                    "resultType": "number", "dependencies": [minimum_id, divisor_id]
                }
            }
        ],
        "viewOrder": [], "defaultViewId": null, "templateOrder": [],
        "defaultTemplateId": null
    });
    fs::write(
        database.join("ambd.json"),
        serde_json::to_vec_pretty(&manifest).unwrap(),
    )
    .unwrap();
    for (note_id, title) in [(broken_note_id, "Broken"), (healthy_note_id, "Healthy")] {
        fs::write(
            database.join(format!("{title}.md")),
            format!("---\namby-id: {note_id}\n---\n# {title}\n"),
        )
        .unwrap();
    }
    write_projection_number_record(
        &database,
        database_id,
        broken_note_id,
        minimum_id,
        divisor_id,
        "-170141183460469231731687303715884105728",
        "-1",
    );
    write_projection_number_record(
        &database,
        database_id,
        healthy_note_id,
        minimum_id,
        divisor_id,
        "10",
        "-2",
    );

    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    sync_vault(&conn, &vault).unwrap();
    let full = rebuild_database_projection(&conn, &vault).unwrap();
    assert!(full.published);
    assert_eq!(full.state, HEALTHY);
    assert_eq!(full.diagnostics, 1);
    assert_eq!(
        projection_diagnostic_count(&conn, database_id, broken_note_id),
        1
    );
    assert_eq!(
        projection_value(&conn, database_id, healthy_note_id, quotient_id),
        Some("-5".to_owned())
    );
    assert_eq!(
        projection_value(&conn, database_id, broken_note_id, quotient_id),
        None
    );

    write_projection_number_record(
        &database,
        database_id,
        broken_note_id,
        minimum_id,
        divisor_id,
        "3",
        "-1",
    );
    let repaired = update_database_values_incremental(
        &conn,
        &vault,
        database_id,
        &[broken_note_id.to_owned()],
    )
    .unwrap();
    assert_eq!(repaired.diagnostics, 0);
    assert_eq!(
        projection_diagnostic_count(&conn, database_id, broken_note_id),
        0
    );
    assert_eq!(
        projection_value(&conn, database_id, broken_note_id, quotient_id),
        Some("-3".to_owned())
    );

    write_projection_number_record(
        &database,
        database_id,
        broken_note_id,
        minimum_id,
        divisor_id,
        "-170141183460469231731687303715884105728",
        "-1",
    );
    let broken_again = update_database_values_incremental(
        &conn,
        &vault,
        database_id,
        &[broken_note_id.to_owned()],
    )
    .unwrap();
    assert_eq!(broken_again.diagnostics, 1);
    assert_eq!(
        projection_diagnostic_count(&conn, database_id, broken_note_id),
        1
    );
    assert_eq!(
        projection_value(&conn, database_id, broken_note_id, quotient_id),
        None
    );

    let fresh_conn = Connection::open_in_memory().unwrap();
    init_schema(&fresh_conn).unwrap();
    sync_vault(&fresh_conn, &vault).unwrap();
    let rebuilt = rebuild_database_projection(&fresh_conn, &vault).unwrap();
    assert_eq!(rebuilt.diagnostics, 1);
    assert_eq!(
        projection_diagnostic_count(&fresh_conn, database_id, broken_note_id),
        1
    );
    assert_eq!(
        projection_value(&fresh_conn, database_id, healthy_note_id, quotient_id),
        Some("-5".to_owned())
    );

    fs::remove_dir_all(vault).unwrap();
}

fn write_projection_number_record(
    database: &Path,
    database_id: &str,
    note_id: &str,
    minimum_id: &str,
    divisor_id: &str,
    minimum: &str,
    divisor: &str,
) {
    let record = json!({
        "format": "amby-database-record",
        "formatVersion": 1,
        "databaseId": database_id,
        "noteId": note_id,
        "values": {
            minimum_id: {"type": "number", "decimal": minimum},
            divisor_id: {"type": "number", "decimal": divisor}
        }
    });
    fs::write(
        database.join(format!(".ambd/records/{note_id}.json")),
        serde_json::to_vec_pretty(&record).unwrap(),
    )
    .unwrap();
}

fn projection_value(
    conn: &Connection,
    database_id: &str,
    note_id: &str,
    property_id: &str,
) -> Option<String> {
    conn.query_row(
        "SELECT decimal_value FROM db_values WHERE database_id = ?1 AND note_id = ?2 AND property_id = ?3",
        params![database_id, note_id, property_id],
        |row| row.get(0),
    )
    .optional()
    .unwrap()
}

fn projection_diagnostic_count(conn: &Connection, database_id: &str, note_id: &str) -> i64 {
    conn.query_row(
        "SELECT COUNT(*) FROM db_diagnostics WHERE diagnostic_id = ?1",
        [format!("computed:formula:{database_id}:{note_id}")],
        |row| row.get(0),
    )
    .unwrap()
}

#[test]
fn relation_projection_refreshes_inverse_and_rollup_after_replacement_and_unlink() {
    use crate::database::mutations::{self, UpdateDatabaseRelationValueRequest};
    use crate::database::projection::update_relation_values_incremental;
    use crate::self_write::SelfWriteTracker;

    let vault = temp_vault("relation-incremental-replacement");
    let tasks_db = "01J00000000000000000000050";
    let projects_db = "01J00000000000000000000060";
    let task_id = "01J00000000000000000000051";
    let old_project_id = "01J00000000000000000000061";
    let new_project_id = "01J00000000000000000000062";
    let task_relation_id = "01J00000000000000000000052";
    let inverse_relation_id = "01J00000000000000000000063";
    let hours_id = "01J00000000000000000000064";
    let task_count_id = "01J00000000000000000000065";

    let tasks = vault.join("Tasks");
    let projects = vault.join("Projects");
    fs::create_dir_all(tasks.join(".ambd/records")).unwrap();
    fs::create_dir_all(projects.join(".ambd/records")).unwrap();
    fs::write(
        tasks.join("ambd.json"),
        serde_json::to_vec_pretty(&json!({
            "format": "amby-database",
            "formatVersion": 1,
            "databaseId": tasks_db,
            "name": "Tasks",
            "locked": false,
            "membership": {"kind": "filesystem-descendants", "recursive": true},
            "properties": [
                {
                    "type": "relation", "id": task_relation_id, "name": "Project",
                    "pageVisibility": "alwaysShow", "yamlBinding": null,
                    "config": {
                        "targetDatabaseId": projects_db, "maxItems": 1,
                        "inversePropertyId": inverse_relation_id
                    }
                },
                {
                    "type": "number", "id": hours_id, "name": "Hours",
                    "pageVisibility": "alwaysShow", "yamlBinding": null,
                    "config": {"format": "number", "currency": null}
                }
            ],
            "viewOrder": [], "defaultViewId": null, "templateOrder": [],
            "defaultTemplateId": null
        }))
        .unwrap(),
    )
    .unwrap();
    fs::write(
        projects.join("ambd.json"),
        serde_json::to_vec_pretty(&json!({
            "format": "amby-database",
            "formatVersion": 1,
            "databaseId": projects_db,
            "name": "Projects",
            "locked": false,
            "membership": {"kind": "filesystem-descendants", "recursive": true},
            "properties": [
                {
                    "type": "relation", "id": inverse_relation_id, "name": "Tasks",
                    "pageVisibility": "alwaysShow", "yamlBinding": null,
                    "config": {
                        "targetDatabaseId": tasks_db, "maxItems": null,
                        "inversePropertyId": task_relation_id
                    }
                },
                {
                    "type": "rollup", "id": task_count_id, "name": "Task Count",
                    "pageVisibility": "alwaysShow", "yamlBinding": null,
                    "config": {
                        "relationPropertyId": inverse_relation_id,
                        "targetPropertyId": hours_id,
                        "aggregation": "count"
                    }
                }
            ],
            "viewOrder": [], "defaultViewId": null, "templateOrder": [],
            "defaultTemplateId": null
        }))
        .unwrap(),
    )
    .unwrap();
    let task_bytes =
        format!("---\namby-id: {task_id}\nHours: 4\nkept: yes\n---\n# Task\n").into_bytes();
    let old_project_bytes = format!("---\namby-id: {old_project_id}\n---\n# Old\n").into_bytes();
    let new_project_bytes = format!("---\namby-id: {new_project_id}\n---\n# New\n").into_bytes();
    fs::write(tasks.join("Task.md"), &task_bytes).unwrap();
    fs::write(projects.join("Old.md"), &old_project_bytes).unwrap();
    fs::write(projects.join("New.md"), &new_project_bytes).unwrap();

    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    sync_vault(&conn, &vault).unwrap();
    rebuild_database_projection(&conn, &vault).unwrap();
    let watcher = SelfWriteTracker::new();

    let initial = mutations::update_database_relation_value(
        &vault,
        &watcher,
        &UpdateDatabaseRelationValueRequest {
            expected_generation: 1,
            operation_id: format!("relation-{}", ulid::Ulid::generate()),
            database_id: tasks_db.to_owned(),
            note_id: task_id.to_owned(),
            property_id: task_relation_id.to_owned(),
            expected_revision: raw_revision(&fs::read(tasks.join("Task.md")).unwrap()),
            target_note_ids: vec![old_project_id.to_owned()],
        },
        None,
    )
    .unwrap();
    assert_eq!(
        affected_note_pairs(&initial),
        vec![
            (tasks_db.to_owned(), task_id.to_owned()),
            (projects_db.to_owned(), old_project_id.to_owned()),
        ]
    );
    let after_initial = update_relation_values_incremental(&conn, &vault, &initial.affected_notes);
    assert!(after_initial.projection.is_some());
    assert!(after_initial.warnings.is_empty());
    assert_eq!(
        relation_edges(&conn, tasks_db, task_id, task_relation_id),
        vec![old_project_id]
    );
    assert_eq!(
        relation_edges(&conn, projects_db, old_project_id, inverse_relation_id),
        vec![task_id]
    );
    assert_eq!(
        projection_value(&conn, projects_db, old_project_id, task_count_id),
        Some("1".to_owned())
    );

    let replacement = mutations::update_database_relation_value(
        &vault,
        &watcher,
        &UpdateDatabaseRelationValueRequest {
            expected_generation: 1,
            operation_id: format!("relation-{}", ulid::Ulid::generate()),
            database_id: tasks_db.to_owned(),
            note_id: task_id.to_owned(),
            property_id: task_relation_id.to_owned(),
            expected_revision: raw_revision(&fs::read(tasks.join("Task.md")).unwrap()),
            target_note_ids: vec![new_project_id.to_owned()],
        },
        None,
    )
    .unwrap();
    assert_eq!(
        affected_note_pairs(&replacement),
        vec![
            (tasks_db.to_owned(), task_id.to_owned()),
            (projects_db.to_owned(), old_project_id.to_owned()),
            (projects_db.to_owned(), new_project_id.to_owned()),
        ]
    );
    let bytes_after_replacement = [
        (
            tasks.join("Task.md"),
            fs::read(tasks.join("Task.md")).unwrap(),
        ),
        (
            projects.join("Old.md"),
            fs::read(projects.join("Old.md")).unwrap(),
        ),
        (
            projects.join("New.md"),
            fs::read(projects.join("New.md")).unwrap(),
        ),
    ];
    update_relation_values_incremental(&conn, &vault, &replacement.affected_notes);
    for (path, bytes) in &bytes_after_replacement {
        assert_eq!(fs::read(path).unwrap(), *bytes);
    }
    assert_eq!(
        relation_edges(&conn, tasks_db, task_id, task_relation_id),
        vec![new_project_id]
    );
    assert!(relation_edges(&conn, projects_db, old_project_id, inverse_relation_id).is_empty());
    assert_eq!(
        relation_edges(&conn, projects_db, new_project_id, inverse_relation_id),
        vec![task_id]
    );
    assert_eq!(
        projection_value(&conn, projects_db, old_project_id, task_count_id),
        Some("0".to_owned())
    );
    assert_eq!(
        projection_value(&conn, projects_db, new_project_id, task_count_id),
        Some("1".to_owned())
    );

    let rebuilt_conn = Connection::open_in_memory().unwrap();
    init_schema(&rebuilt_conn).unwrap();
    sync_vault(&rebuilt_conn, &vault).unwrap();
    rebuild_database_projection(&rebuilt_conn, &vault).unwrap();
    assert_eq!(
        relation_edges(&conn, projects_db, old_project_id, inverse_relation_id),
        relation_edges(
            &rebuilt_conn,
            projects_db,
            old_project_id,
            inverse_relation_id
        )
    );
    assert_eq!(
        relation_edges(&conn, projects_db, new_project_id, inverse_relation_id),
        relation_edges(
            &rebuilt_conn,
            projects_db,
            new_project_id,
            inverse_relation_id
        )
    );
    assert_eq!(
        projection_value(&conn, projects_db, new_project_id, task_count_id),
        projection_value(&rebuilt_conn, projects_db, new_project_id, task_count_id)
    );

    let unlink = mutations::update_database_relation_value(
        &vault,
        &watcher,
        &UpdateDatabaseRelationValueRequest {
            expected_generation: 1,
            operation_id: format!("relation-{}", ulid::Ulid::generate()),
            database_id: tasks_db.to_owned(),
            note_id: task_id.to_owned(),
            property_id: task_relation_id.to_owned(),
            expected_revision: raw_revision(&fs::read(tasks.join("Task.md")).unwrap()),
            target_note_ids: Vec::new(),
        },
        None,
    )
    .unwrap();
    assert_eq!(
        affected_note_pairs(&unlink),
        vec![
            (tasks_db.to_owned(), task_id.to_owned()),
            (projects_db.to_owned(), new_project_id.to_owned()),
        ]
    );
    let bytes_after_unlink = [
        (
            tasks.join("Task.md"),
            fs::read(tasks.join("Task.md")).unwrap(),
        ),
        (
            projects.join("Old.md"),
            fs::read(projects.join("Old.md")).unwrap(),
        ),
        (
            projects.join("New.md"),
            fs::read(projects.join("New.md")).unwrap(),
        ),
    ];
    update_relation_values_incremental(&conn, &vault, &unlink.affected_notes);
    for (path, bytes) in &bytes_after_unlink {
        assert_eq!(fs::read(path).unwrap(), *bytes);
    }
    assert!(relation_edges(&conn, tasks_db, task_id, task_relation_id).is_empty());
    assert!(relation_edges(&conn, projects_db, new_project_id, inverse_relation_id).is_empty());
    assert_eq!(
        projection_value(&conn, projects_db, new_project_id, task_count_id),
        Some("0".to_owned())
    );
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn relation_projection_refreshes_self_inverse_in_one_database() {
    use crate::database::mutations::{self, UpdateDatabaseRelationValueRequest};
    use crate::database::projection::update_relation_values_incremental;
    use crate::self_write::SelfWriteTracker;

    let vault = temp_vault("relation-incremental-self");
    let database_id = "01J00000000000000000000070";
    let parent_id = "01J00000000000000000000071";
    let children_id = "01J00000000000000000000072";
    let hours_id = "01J00000000000000000000073";
    let child_count_id = "01J00000000000000000000074";
    let parent_note_id = "01J00000000000000000000075";
    let child_note_id = "01J00000000000000000000076";
    let database = vault.join("Tasks");
    fs::create_dir_all(database.join(".ambd/records")).unwrap();
    fs::write(
        database.join("ambd.json"),
        serde_json::to_vec_pretty(&json!({
            "format": "amby-database",
            "formatVersion": 1,
            "databaseId": database_id,
            "name": "Tasks",
            "locked": false,
            "membership": {"kind": "filesystem-descendants", "recursive": true},
            "properties": [
                {
                    "type": "relation", "id": parent_id, "name": "Parent",
                    "pageVisibility": "alwaysShow", "yamlBinding": null,
                    "config": {"targetDatabaseId": database_id, "maxItems": 1, "inversePropertyId": children_id}
                },
                {
                    "type": "relation", "id": children_id, "name": "Children",
                    "pageVisibility": "alwaysShow", "yamlBinding": null,
                    "config": {"targetDatabaseId": database_id, "maxItems": null, "inversePropertyId": parent_id}
                },
                {
                    "type": "number", "id": hours_id, "name": "Hours",
                    "pageVisibility": "alwaysShow", "yamlBinding": null,
                    "config": {"format": "number", "currency": null}
                },
                {
                    "type": "rollup", "id": child_count_id, "name": "Child Count",
                    "pageVisibility": "alwaysShow", "yamlBinding": null,
                    "config": {"relationPropertyId": children_id, "targetPropertyId": hours_id, "aggregation": "count"}
                }
            ],
            "viewOrder": [], "defaultViewId": null, "templateOrder": [],
            "defaultTemplateId": null
        }))
        .unwrap(),
    )
    .unwrap();
    let parent_bytes =
        format!("---\namby-id: {parent_note_id}\nHours: 2\n---\n# Parent\n").into_bytes();
    let child_bytes =
        format!("---\namby-id: {child_note_id}\nHours: 3\n---\n# Child\n").into_bytes();
    fs::write(database.join("Parent.md"), &parent_bytes).unwrap();
    fs::write(database.join("Child.md"), &child_bytes).unwrap();

    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    sync_vault(&conn, &vault).unwrap();
    rebuild_database_projection(&conn, &vault).unwrap();
    let watcher = SelfWriteTracker::new();
    let linked = mutations::update_database_relation_value(
        &vault,
        &watcher,
        &UpdateDatabaseRelationValueRequest {
            expected_generation: 1,
            operation_id: format!("relation-{}", ulid::Ulid::generate()),
            database_id: database_id.to_owned(),
            note_id: parent_note_id.to_owned(),
            property_id: parent_id.to_owned(),
            expected_revision: raw_revision(&fs::read(database.join("Parent.md")).unwrap()),
            target_note_ids: vec![child_note_id.to_owned()],
        },
        None,
    )
    .unwrap();
    assert_eq!(
        affected_note_pairs(&linked),
        vec![
            (database_id.to_owned(), parent_note_id.to_owned()),
            (database_id.to_owned(), child_note_id.to_owned()),
        ]
    );
    let bytes_after_link = [
        (
            database.join("Parent.md"),
            fs::read(database.join("Parent.md")).unwrap(),
        ),
        (
            database.join("Child.md"),
            fs::read(database.join("Child.md")).unwrap(),
        ),
    ];
    let linked_report = update_relation_values_incremental(&conn, &vault, &linked.affected_notes);
    assert_eq!(
        linked_report.projection.as_ref().map(|report| report.seq),
        Some(1)
    );
    for (path, bytes) in &bytes_after_link {
        assert_eq!(fs::read(path).unwrap(), *bytes);
    }
    assert_eq!(
        relation_edges(&conn, database_id, parent_note_id, parent_id),
        vec![child_note_id]
    );
    assert_eq!(
        relation_edges(&conn, database_id, child_note_id, children_id),
        vec![parent_note_id]
    );
    assert_eq!(
        projection_value(&conn, database_id, child_note_id, child_count_id),
        Some("1".to_owned())
    );

    let unlinked = mutations::update_database_relation_value(
        &vault,
        &watcher,
        &UpdateDatabaseRelationValueRequest {
            expected_generation: 1,
            operation_id: format!("relation-{}", ulid::Ulid::generate()),
            database_id: database_id.to_owned(),
            note_id: parent_note_id.to_owned(),
            property_id: parent_id.to_owned(),
            expected_revision: raw_revision(&fs::read(database.join("Parent.md")).unwrap()),
            target_note_ids: Vec::new(),
        },
        None,
    )
    .unwrap();
    assert_eq!(
        affected_note_pairs(&unlinked),
        vec![
            (database_id.to_owned(), parent_note_id.to_owned()),
            (database_id.to_owned(), child_note_id.to_owned()),
        ]
    );
    let bytes_after_unlink = [
        (
            database.join("Parent.md"),
            fs::read(database.join("Parent.md")).unwrap(),
        ),
        (
            database.join("Child.md"),
            fs::read(database.join("Child.md")).unwrap(),
        ),
    ];
    let unlinked_report =
        update_relation_values_incremental(&conn, &vault, &unlinked.affected_notes);
    assert_eq!(
        unlinked_report.projection.as_ref().map(|report| report.seq),
        Some(2)
    );
    for (path, bytes) in &bytes_after_unlink {
        assert_eq!(fs::read(path).unwrap(), *bytes);
    }
    assert!(relation_edges(&conn, database_id, parent_note_id, parent_id).is_empty());
    assert!(relation_edges(&conn, database_id, child_note_id, children_id).is_empty());
    assert_eq!(
        projection_value(&conn, database_id, child_note_id, child_count_id),
        Some("0".to_owned())
    );
    let _ = fs::remove_dir_all(vault);
}

fn affected_note_pairs(
    result: &crate::database::mutations::UpdateDatabaseRelationValueResult,
) -> Vec<(String, String)> {
    let mut affected = result
        .affected_notes
        .iter()
        .map(|note| (note.database_id.clone(), note.note_id.clone()))
        .collect::<Vec<_>>();
    affected.sort();
    affected.dedup();
    affected
}

fn relation_edges(
    conn: &Connection,
    database_id: &str,
    note_id: &str,
    property_id: &str,
) -> Vec<String> {
    let mut statement = conn
        .prepare(
            "SELECT target_note_id FROM db_relation_edges WHERE source_database_id = ?1 AND source_note_id = ?2 AND property_id = ?3 ORDER BY position",
        )
        .unwrap();
    statement
        .query_map(params![database_id, note_id, property_id], |row| row.get(0))
        .unwrap()
        .collect::<Result<Vec<String>, _>>()
        .unwrap()
}

#[test]
fn relation_projection_reports_one_bad_group_and_processes_the_next_group() {
    use crate::database::mutations::DatabaseAffectedNote;
    use crate::database::projection::update_relation_values_incremental;

    let vault = temp_vault("relation-incremental-warning");
    let missing_db = "01J00000000000000000000000";
    let healthy_db = "01J00000000000000000000080";
    let broken_db = "01J00000000000000000000090";
    let healthy_note = "01J00000000000000000000081";
    let broken_note = "01J00000000000000000000091";
    let healthy = vault.join("Healthy");
    let broken = vault.join("Broken");
    fs::create_dir_all(healthy.join(".ambd/records")).unwrap();
    fs::create_dir_all(broken.join(".ambd/records")).unwrap();
    for (container, database_id, name, note_id) in [
        (&healthy, healthy_db, "Entry", healthy_note),
        (&broken, broken_db, "Child", broken_note),
    ] {
        fs::write(
            container.join("ambd.json"),
            serde_json::to_vec_pretty(&manifest(database_id, None)).unwrap(),
        )
        .unwrap();
        fs::write(
            container.join(format!("{name}.md")),
            format!("---\namby-id: {note_id}\n---\n# {name}\n"),
        )
        .unwrap();
    }

    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    sync_vault(&conn, &vault).unwrap();
    rebuild_database_projection(&conn, &vault).unwrap();
    let healthy_before = fs::read(healthy.join("Entry.md")).unwrap();
    fs::write(broken.join("ambd.json"), b"{ malformed manifest").unwrap();

    let report = update_relation_values_incremental(
        &conn,
        &vault,
        &[
            DatabaseAffectedNote {
                database_id: broken_db.to_owned(),
                note_id: broken_note.to_owned(),
            },
            DatabaseAffectedNote {
                database_id: healthy_db.to_owned(),
                note_id: healthy_note.to_owned(),
            },
        ],
    );
    assert!(report.projection.is_some());
    assert_eq!(
        report.projection.as_ref().map(|projection| projection.seq),
        Some(1)
    );
    assert_eq!(report.warnings.len(), 1);
    assert!(report.warnings[0].contains(broken_db));
    assert_eq!(fs::read(healthy.join("Entry.md")).unwrap(), healthy_before);

    let report_after_missing_group = update_relation_values_incremental(
        &conn,
        &vault,
        &[
            DatabaseAffectedNote {
                database_id: missing_db.to_owned(),
                note_id: healthy_note.to_owned(),
            },
            DatabaseAffectedNote {
                database_id: healthy_db.to_owned(),
                note_id: healthy_note.to_owned(),
            },
        ],
    );
    assert_eq!(report_after_missing_group.warnings.len(), 1);
    assert!(report_after_missing_group.warnings[0].contains(missing_db));
    assert_eq!(
        report_after_missing_group
            .projection
            .as_ref()
            .map(|projection| projection.seq),
        Some(2)
    );
    assert_eq!(fs::read(healthy.join("Entry.md")).unwrap(), healthy_before);
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn invalid_yaml_number_does_not_drop_other_properties_and_summary_exposes_yaml_key() {
    let vault = temp_vault("invalid_number_resilience");
    let database = vault.join("Database");
    fs::create_dir_all(&database).unwrap();
    let database_id = "01J00000000000000000000077";
    let num_prop = "01J00000000000000000000078";
    let select_prop = "01J00000000000000000000079";
    let note_id = "01J00000000000000000000080";
    let mut doc = manifest(database_id, None);
    doc["properties"] = json!([
        {
            "id": num_prop,
            "name": "Число",
            "type": "number",
            "pageVisibility": "alwaysShow",
            "yamlBinding": null,
            "config": { "format": "number" }
        },
        {
            "id": select_prop,
            "name": "Выбор",
            "type": "text",
            "pageVisibility": "alwaysShow",
            "yamlBinding": { "key": "ыфыфв", "direction": "twoWay" },
            "config": { "multiline": false }
        }
    ]);
    fs::write(
        database.join("ambd.json"),
        serde_json::to_vec_pretty(&doc).unwrap(),
    )
    .unwrap();
    fs::write(
        database.join("Row.md"),
        format!("---\namby-id: {note_id}\nЧисло: 123abc\nыфыфв: ok\n---\n# Row\n"),
    )
    .unwrap();

    let conn = open_connection(&vault).unwrap();
    sync_vault(&conn, &vault).unwrap();
    rebuild_database_projection(&conn, &vault).unwrap();

    let props = crate::database::summary::database_properties(&conn, database_id);
    let renamed = props
        .iter()
        .find(|prop| prop.property_id == select_prop)
        .expect("renamed property summary");
    assert_eq!(renamed.name, "Выбор");
    assert_eq!(renamed.yaml_key.as_deref(), Some("ыфыфв"));

    let values: Vec<(String, String)> = {
        let mut stmt = conn
            .prepare(
                "SELECT property_id, canonical_json FROM db_values
                 WHERE database_id = ?1 AND note_id = ?2
                 ORDER BY property_id",
            )
            .unwrap();
        stmt.query_map([database_id, note_id], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap()
    };
    assert_eq!(values.len(), 1);
    assert_eq!(values[0].0, select_prop);
    assert!(values[0].1.contains("\"ok\""));

    drop(conn);
    let _ = fs::remove_dir_all(vault);
}

fn wide_id(prefix: u32, index: usize) -> String {
    format!("01J{:02}{:021X}", prefix, index)
}

/// Writes a 60-property legacy-format database (all value kinds, a self relation, a formula
/// and a rollup) with `rows` records, so the projection is rebuilt from a wide fixture.
fn write_wide_database(vault: &Path, rows: usize) -> String {
    let database_id = wide_id(9, 0);
    let property_ids: Vec<String> = (0..60).map(|index| wide_id(1, index)).collect();
    let option_ids: Vec<String> = (0..8).map(|index| wide_id(2, index)).collect();
    let options = option_ids
        .iter()
        .enumerate()
        .map(|(index, id)| json!({"id": id, "name": format!("Option {}", index + 1), "color": "#3b82f6"}))
        .collect::<Vec<_>>();
    let mut properties = vec![
        json!({"type": "text", "id": property_ids[0], "name": "Description", "pageVisibility": "alwaysShow", "config": {"multiline": true}}),
        json!({"type": "number", "id": property_ids[1], "name": "Power", "pageVisibility": "alwaysShow", "config": {"format": "number", "currency": null}}),
        json!({"type": "checkbox", "id": property_ids[2], "name": "Active", "pageVisibility": "alwaysShow", "config": {}}),
        json!({"type": "date", "id": property_ids[3], "name": "Created", "pageVisibility": "alwaysShow", "config": {"includeTime": false, "allowRange": false}}),
    ];
    for index in 0..6 {
        properties.push(json!({
            "type": if index % 2 == 1 { "multiSelect" } else { "select" },
            "id": property_ids[index + 4], "name": format!("Option {}", index + 1),
            "pageVisibility": "hideWhenEmpty", "config": {"options": options}
        }));
    }
    properties.push(json!({"type": "relation", "id": property_ids[10], "name": "World", "pageVisibility": "alwaysShow", "config": {"targetDatabaseId": database_id, "maxItems": null, "inversePropertyId": null}}));
    for index in 0..9 {
        properties.push(json!({"type": "text", "id": property_ids[index + 11], "name": format!("Text {}", index + 1), "pageVisibility": "hideWhenEmpty", "config": {"multiline": false}}));
    }
    for extra in 0..40usize {
        let id = &property_ids[20 + extra];
        let name = format!("Extra {}", extra + 1);
        let base = |kind: &str, config: Value| json!({"type": kind, "id": id, "name": name, "pageVisibility": "hideWhenEmpty", "config": config});
        properties.push(match extra {
            0..=7 => base("number", json!({"format": "number", "currency": null})),
            8..=13 => base("checkbox", json!({})),
            14..=19 => base("date", json!({"includeTime": false, "allowRange": false})),
            20..=27 => base("text", json!({"multiline": false})),
            28..=35 => base("multiSelect", json!({"options": options})),
            36 | 37 => base(
                "relation",
                json!({"targetDatabaseId": database_id, "maxItems": null, "inversePropertyId": null}),
            ),
            38 => base(
                "formula",
                json!({"version": 1, "expression": "Power * 2", "resultType": "number", "dependencies": [property_ids[1]]}),
            ),
            _ => base(
                "rollup",
                json!({"relationPropertyId": property_ids[10], "targetPropertyId": property_ids[1], "aggregation": "sum"}),
            ),
        });
    }
    let container = vault.join("Characters");
    fs::create_dir_all(container.join(".ambd/records")).unwrap();
    fs::write(
        container.join("ambd.json"),
        serde_json::to_vec_pretty(&json!({
            "format": "amby-database", "formatVersion": 1, "databaseId": database_id,
            "name": "Characters", "icon": null, "cover": null, "locked": false,
            "membership": {"kind": "filesystem-descendants", "recursive": true},
            "properties": properties, "viewOrder": [], "defaultViewId": null,
            "templateOrder": [], "defaultTemplateId": null
        }))
        .unwrap(),
    )
    .unwrap();
    for row in 0..rows {
        let note_id = wide_id(0, row + 1);
        let selected = if row % 10 == 0 {
            vec![&option_ids[row % 8], &option_ids[(row + 1) % 8]]
        } else {
            vec![&option_ids[row % 8]]
        };
        let mut values = serde_json::Map::new();
        let mut put = |index: usize, value: Value| {
            values.insert(property_ids[index].clone(), value);
        };
        put(
            0,
            json!({"type": "text", "value": format!("Unicode: Мир {} row {row}", row % 11)}),
        );
        put(
            1,
            json!({"type": "number", "decimal": format!("{}.{:03}", row % 1000, row % 1000)}),
        );
        put(2, json!({"type": "checkbox", "checked": row % 3 != 0}));
        put(
            3,
            json!({"type": "date", "start": format!("2026-{:02}-15", row % 12 + 1), "end": null, "timeZone": null}),
        );
        for index in 4..10 {
            put(
                index,
                if index % 2 == 1 {
                    json!({"type": "multiSelect", "optionIds": selected})
                } else {
                    json!({"type": "select", "optionId": option_ids[row % 8]})
                },
            );
        }
        put(
            10,
            json!({"type": "relation", "targetNoteIds": [wide_id(0, (row * 7) % rows + 1), wide_id(0, 999_999)]}),
        );
        for index in 11..20 {
            put(
                index,
                json!({"type": "text", "value": if row % 5 == 0 { format!("Value {row}") } else { String::new() }}),
            );
        }
        for extra in 0..38usize {
            let value = match extra {
                0..=7 => json!({"type": "number", "decimal": format!("{}.5", (row + extra) % 500)}),
                8..=13 => json!({"type": "checkbox", "checked": (row + extra) % 2 == 0}),
                14..=19 => {
                    json!({"type": "date", "start": format!("2026-06-{:02}", extra % 28 + 1), "end": null, "timeZone": null})
                }
                20..=27 => {
                    json!({"type": "text", "value": format!("Extra text {extra} row {row}")})
                }
                28..=35 => json!({"type": "multiSelect", "optionIds": selected}),
                _ => {
                    json!({"type": "relation", "targetNoteIds": [wide_id(0, (row + extra) % rows + 1)]})
                }
            };
            put(20 + extra, value);
        }
        fs::write(
            container.join(format!("Character {row:04}-{note_id}.md")),
            format!("---\namby-id: {note_id}\namby-title: \"Character {row:04}\"\n---\n# Character {row:04}\n"),
        )
        .unwrap();
        fs::write(
            container.join(format!(".ambd/records/{note_id}.json")),
            serde_json::to_vec_pretty(&json!({
                "format": "amby-database-record", "formatVersion": 1,
                "databaseId": database_id, "noteId": note_id, "values": values
            }))
            .unwrap(),
        )
        .unwrap();
    }
    database_id
}

/// Every projected table as sorted text rows, minus generated ULIDs and timestamps.
fn dump_projection(conn: &Connection) -> Vec<(String, Vec<String>)> {
    let tables = [
        "db_databases",
        "db_properties",
        "db_options",
        "db_members",
        "db_views",
        "db_templates",
        "db_record_revisions",
        "db_values",
        "db_value_options",
        "db_value_files",
        "db_relation_edges",
        "db_yaml_conflicts",
        "db_values_fts",
        "db_diagnostics",
    ];
    let skipped = ["diagnostic_id", "first_seen_at", "last_seen_at"];
    let mut dump = Vec::new();
    for table in tables {
        let mut statement = conn.prepare(&format!("SELECT * FROM {table}")).unwrap();
        let columns = statement
            .column_names()
            .map(str::to_owned)
            .collect::<Vec<_>>();
        let mut rows = statement
            .query_map([], |row| {
                let mut cells = Vec::new();
                for (index, name) in columns.iter().enumerate() {
                    if skipped.contains(&name.as_str()) {
                        continue;
                    }
                    cells.push(format!("{name}={:?}", row.get_ref(index)?));
                }
                Ok(cells.join("|"))
            })
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        rows.sort();
        dump.push((table.to_owned(), rows));
    }
    dump
}

fn dump_digest(dump: &[(String, Vec<String>)]) -> u64 {
    // FNV-1a over table names and sorted rows: stable across runs and platforms.
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for (table, rows) in dump {
        for byte in table
            .bytes()
            .chain(rows.iter().flat_map(|row| row.bytes().chain(*b"\n")))
        {
            hash ^= u64::from(byte);
            hash = hash.wrapping_mul(0x0100_0000_01b3);
        }
    }
    hash
}

#[test]
fn wide_database_rebuild_projects_every_table_unchanged() {
    let vault = temp_vault("wide-equivalence");
    write_wide_database(&vault, 120);
    let conn = open_connection(&vault).unwrap();
    sync_vault(&conn, &vault).unwrap();
    rebuild_database_projection(&conn, &vault).unwrap();

    let dump = dump_projection(&conn);
    let counts = dump
        .iter()
        .map(|(table, rows)| (table.as_str(), rows.len()))
        .collect::<Vec<_>>();
    // Golden values recorded from the rebuild before the cache-size change.
    assert_eq!(
        counts,
        vec![
            ("db_databases", 1),
            ("db_properties", 60),
            ("db_options", 112),
            ("db_members", 120),
            ("db_views", 0),
            ("db_templates", 0),
            ("db_record_revisions", 120),
            ("db_values", 7200),
            ("db_value_options", 1452),
            ("db_value_files", 0),
            ("db_relation_edges", 480),
            ("db_yaml_conflicts", 0),
            ("db_values_fts", 2976),
            ("db_diagnostics", 0),
        ],
        "row counts per projected table"
    );
    assert_eq!(
        dump_digest(&dump),
        9_896_430_176_343_176_044,
        "digest of every projected row"
    );

    // A second full rebuild of the same sources must project exactly the same rows.
    rebuild_database_projection(&conn, &vault).unwrap();
    assert_eq!(dump, dump_projection(&conn));

    drop(conn);
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn rebuild_restores_the_connection_page_cache_size() {
    let vault = temp_vault("cache-size");
    write_wide_database(&vault, 5);
    let conn = open_connection(&vault).unwrap();
    sync_vault(&conn, &vault).unwrap();
    let before: i64 = conn
        .query_row("PRAGMA cache_size", [], |row| row.get(0))
        .unwrap();
    rebuild_database_projection(&conn, &vault).unwrap();
    let after: i64 = conn
        .query_row("PRAGMA cache_size", [], |row| row.get(0))
        .unwrap();
    assert_eq!(before, after);

    drop(conn);
    let _ = fs::remove_dir_all(vault);
}

fn db_index_definitions(conn: &Connection) -> Vec<(String, String, Option<String>)> {
    let mut statement = conn
        .prepare(
            "SELECT name, tbl_name, sql FROM sqlite_master \
             WHERE type = 'index' AND tbl_name LIKE 'db_%' \
             ORDER BY name, tbl_name",
        )
        .unwrap();
    statement
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap()
}

#[test]
fn full_rebuild_preserves_index_definitions_and_typed_queries() {
    let fresh_vault = temp_vault("fresh-indexes");
    let fresh_conn = open_connection(&fresh_vault).unwrap();
    let fresh_indexes = db_index_definitions(&fresh_conn);
    drop(fresh_conn);
    let _ = fs::remove_dir_all(fresh_vault);

    let vault = temp_vault("full-rebuild-indexes");
    let database_id = write_wide_database(&vault, 40);
    let conn = open_connection(&vault).unwrap();
    sync_vault(&conn, &vault).unwrap();

    reset_secondary_index_drop_count();
    rebuild_database_projection(&conn, &vault).unwrap();
    assert_eq!(
        secondary_index_drop_count(),
        1,
        "full rebuild should drop and recreate secondary value indexes"
    );
    assert_eq!(
        db_index_definitions(&conn),
        fresh_indexes,
        "full rebuild must leave identical sqlite_master index names and SQL"
    );

    // Filter and sort across text, number, checkbox, date, and select properties.
    let cases = vec![
        (wide_id(1, 0), "contains", json!("Мир 3"), 4_u64),
        (wide_id(1, 1), "greaterOrEqual", json!("30"), 10_u64),
        (wide_id(1, 2), "equals", json!(true), 26_u64),
        (wide_id(1, 3), "equals", json!("2026-01-15"), 4_u64),
        (wide_id(1, 4), "equals", json!(wide_id(2, 0)), 5_u64),
    ];
    for (property_id, operator, value, expected_count) in cases {
        let request = DatabaseQueryRequest {
            expected_generation: 1,
            database_id: database_id.clone(),
            context_page_id: None,
            manual_order: None,
            property_ids: Some(vec![property_id.clone()]),
            search: None,
            sorts: Some(vec![DatabaseSortSpec {
                field: DatabaseFieldRef::Property {
                    property_id: property_id.clone(),
                },
                direction: "asc".to_owned(),
                nulls: "last".to_owned(),
            }]),
            filter: Some(crate::database::model::DatabaseFilterNode::Condition {
                field: DatabaseFieldRef::Property { property_id },
                operator: operator.to_owned(),
                value: Some(value.to_string()),
            }),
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
        };
        let result = query_database(&conn, &request).unwrap();
        assert_eq!(
            result.total_count, expected_count,
            "unexpected row count for filter operator {operator}"
        );
        assert_eq!(result.rows.len() as u64, expected_count);
    }

    drop(conn);
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn scoped_rebuild_does_not_drop_secondary_indexes() {
    let vault = temp_vault("scoped-no-index-drop");
    let db_a = wide_id(8, 1);
    let db_b = wide_id(8, 2);
    for (folder, db_id) in [("Alpha", &db_a), ("Beta", &db_b)] {
        let container = vault.join(folder);
        fs::create_dir_all(container.join(".ambd/records")).unwrap();
        fs::write(
            container.join("ambd.json"),
            serde_json::to_vec_pretty(&json!({
                "format": "amby-database",
                "formatVersion": 1,
                "databaseId": db_id,
                "name": folder,
                "icon": null,
                "cover": null,
                "locked": false,
                "membership": {"kind": "filesystem-descendants", "recursive": true},
                "properties": [
                    {"type": "text", "id": wide_id(7, 1), "name": "Title", "pageVisibility": "alwaysShow", "config": {"multiline": false}}
                ],
                "viewOrder": [],
                "defaultViewId": null,
                "templateOrder": [],
                "defaultTemplateId": null
            }))
            .unwrap(),
        )
        .unwrap();
        let note_id = if folder == "Alpha" {
            wide_id(6, 1)
        } else {
            wide_id(6, 2)
        };
        fs::write(
            container.join("Item.md"),
            format!("---\nid: {note_id}\n---\n\n# Item\n"),
        )
        .unwrap();
    }

    let conn = open_connection(&vault).unwrap();
    sync_vault(&conn, &vault).unwrap();
    rebuild_database_projection(&conn, &vault).unwrap();
    let expected_indexes = db_index_definitions(&conn);

    reset_secondary_index_drop_count();
    rebuild_database_projection_scoped(&conn, &vault, &[db_a.as_str()]).unwrap();
    assert_eq!(
        secondary_index_drop_count(),
        0,
        "scoped rebuild must not drop secondary value indexes"
    );
    assert_eq!(db_index_definitions(&conn), expected_indexes);

    drop(conn);
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn computed_failure_before_index_creation_is_isolated_and_recoverable() {
    let vault = temp_vault("computed-before-indexes");
    let database_id = write_wide_database(&vault, 5);
    let conn = open_connection(&vault).unwrap();
    sync_vault(&conn, &vault).unwrap();
    rebuild_database_projection(&conn, &vault).unwrap();
    let indexes = db_index_definitions(&conn);
    let healthy = dump_projection(&conn);
    let failed = wide_id(0, 3);

    // Only fire while the secondary indexes are down. The healthy projection
    // above also gives this note a previous value that must not survive.
    conn.execute_batch(&format!(
        "CREATE TRIGGER fail_one_rollup BEFORE INSERT ON db_values
         WHEN NEW.value_type = 'rollup' AND NEW.note_id = '{failed}'
           AND NOT EXISTS (SELECT 1 FROM sqlite_master WHERE name = 'idx_db_values_decimal')
         BEGIN SELECT RAISE(ABORT, 'injected rollup failure'); END;"
    ))
    .unwrap();
    rebuild_database_projection(&conn, &vault).unwrap();
    assert_eq!(db_index_definitions(&conn), indexes);
    let diagnostic: String = conn
        .query_row(
            "SELECT diagnostic_id FROM db_diagnostics WHERE code = 'rollupError'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        diagnostic,
        format!("computed:rollup:{database_id}:{failed}")
    );
    let counts: (i64, i64, i64) = conn
        .query_row(
            "SELECT SUM(value_type = 'formula'), SUM(value_type = 'rollup'),
                SUM(value_type = 'rollup' AND note_id = ?1) FROM db_values",
            [&failed],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .unwrap();
    assert_eq!(counts, (5, 4, 0));
    conn.execute_batch("DROP TRIGGER fail_one_rollup").unwrap();
    rebuild_database_projection(&conn, &vault).unwrap();
    assert_eq!(dump_projection(&conn), healthy);
    drop(conn);
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn failed_full_rebuild_rolls_back_with_secondary_indexes_present() {
    let vault = temp_vault("rebuild-rollback-indexes");
    write_wide_database(&vault, 5);
    let conn = open_connection(&vault).unwrap();
    sync_vault(&conn, &vault).unwrap();
    let before_indexes = db_index_definitions(&conn);

    conn.execute_batch(
        "CREATE TRIGGER fail_db_values_insert \
         BEFORE INSERT ON db_values \
         BEGIN SELECT RAISE(ABORT, 'injected db_values failure'); END;",
    )
    .unwrap();

    let err = rebuild_database_projection(&conn, &vault).unwrap_err();
    assert!(
        err.message.contains("injected db_values failure"),
        "got: {err}"
    );
    assert_eq!(
        db_index_definitions(&conn),
        before_indexes,
        "rollback must restore every dropped secondary index"
    );

    drop(conn);
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn load_records_parallel_matches_sequential_reference() {
    let vault = temp_vault("parallel-load-records");
    let db_dir = vault.join("Database");
    let records_dir = db_dir.join(".ambd/records");
    fs::create_dir_all(&records_dir).unwrap();

    let db_id = "01J00000000000000000000000";
    let count_prop_id = "01J00000000000000000000004";
    let status_prop_id = "01J00000000000000000000005";
    let mut def = manifest(db_id, None);
    def["properties"] = json!([
        {
            "id": count_prop_id,
            "name": "Count",
            "type": "number",
            "pageVisibility": "alwaysShow",
            "yamlBinding": {"key": "count", "direction": "bidirectional"},
            "config": {"format": "number", "currency": null}
        },
        {
            "id": status_prop_id,
            "name": "Status",
            "type": "status",
            "pageVisibility": "alwaysShow",
            "yamlBinding": {"key": "status", "direction": "bidirectional"},
            "config": {
                "options": [
                    {"id": "todo", "name": "Todo", "color": "gray"},
                    {"id": "done", "name": "Done", "color": "green"}
                ],
                "defaultOptionId": "todo"
            }
        }
    ]);
    let manifest_bytes = serde_json::to_vec_pretty(&def).unwrap();
    fs::write(db_dir.join("ambd.json"), &manifest_bytes).unwrap();
    let parsed_manifest = parse_manifest(&manifest_bytes).unwrap();

    let mut notes = Vec::with_capacity(200);
    for i in 0..200 {
        let note_id = format!("01J00000000000000000{:06}", i);
        let rel_path = format!("Database/Note-{i:03}.md");
        let path = vault.join(&rel_path);
        match i {
            5 => {
                // Non-UTF-8 bytes should be skipped in both paths.
                fs::write(&path, [0xff, 0xfe, 0x00, 0x80]).unwrap();
            }
            10 => {
                // Note without frontmatter (still produces a record with default Status).
                fs::write(&path, "# No frontmatter\nBody text.\n").unwrap();
            }
            15 => {
                // Invalid number value should be ignored while keeping the record.
                fs::write(
                    &path,
                    format!("---\namby-id: {note_id}\ncount: not-a-number\n---\n# Bad value\n"),
                )
                .unwrap();
            }
            20 => {
                // Note with a legacy shard that carries yamlSyncBases (overrides frontmatter).
                fs::write(
                    &path,
                    format!("---\namby-id: {note_id}\ncount: 20\n---\n# Legacy base\n"),
                )
                .unwrap();
                fs::write(
                    records_dir.join(format!("{note_id}.json")),
                    serde_json::to_vec_pretty(&json!({
                        "format": "amby-database-record",
                        "formatVersion": 1,
                        "databaseId": db_id,
                        "noteId": note_id,
                        "values": {
                            count_prop_id: {"type": "number", "decimal": "999"}
                        },
                        "yamlSyncBases": {
                            count_prop_id: {"type": "number", "decimal": "20"}
                        }
                    }))
                    .unwrap(),
                )
                .unwrap();
            }
            25 => {
                // Note with a legacy shard without yamlSyncBases (fills missing values).
                fs::write(
                    &path,
                    format!("---\namby-id: {note_id}\n---\n# Legacy fill\n"),
                )
                .unwrap();
                fs::write(
                    records_dir.join(format!("{note_id}.json")),
                    serde_json::to_vec_pretty(&json!({
                        "format": "amby-database-record",
                        "formatVersion": 1,
                        "databaseId": db_id,
                        "noteId": note_id,
                        "values": {
                            count_prop_id: {"type": "number", "decimal": "250"}
                        }
                    }))
                    .unwrap(),
                )
                .unwrap();
            }
            _ => {
                fs::write(
                    &path,
                    format!("---\namby-id: {note_id}\ncount: {i}\n---\n# Note {i}\n"),
                )
                .unwrap();
            }
        }
        notes.push(DiscoveredNote {
            note_id: if i == 30 { None } else { Some(note_id) },
            relative_path: rel_path,
            title: format!("Note {i}"),
            path,
            owner_database_id: Some(db_id.to_owned()),
            owner_container_path: Some("Database".to_owned()),
            parent_note_id: None,
            category_path: Vec::new(),
            depth: 0,
        });
    }

    // Orphan legacy shard with no matching note.
    let orphan_id = "01J00000000000000000999999";
    fs::write(
        records_dir.join(format!("{orphan_id}.json")),
        serde_json::to_vec_pretty(&json!({
            "format": "amby-database-record",
            "formatVersion": 1,
            "databaseId": db_id,
            "noteId": orphan_id,
            "values": {
                count_prop_id: {"type": "number", "decimal": "777"}
            }
        }))
        .unwrap(),
    )
    .unwrap();

    let database = DiscoveredDatabase {
        database_id: db_id.to_owned(),
        name: "Database".to_owned(),
        icon: None,
        container_path: db_dir.clone(),
        manifest_path: db_dir.join("ambd.json"),
        relative_container_path: "Database".to_owned(),
        kind: crate::database::discovery::ContainerKind::Standalone,
        attached_note_path: None,
        revision: parsed_manifest.revision.clone(),
        read_only: false,
    };

    let parallel = inputs::load_records(&database, &parsed_manifest.value, &notes).unwrap();
    let sequential =
        inputs::load_records_sequential(&database, &parsed_manifest.value, &notes).unwrap();

    // 200 notes - 1 non-UTF-8 (5) - 1 missing note_id (30) + 1 orphan legacy shard = 199.
    assert_eq!(parallel.len(), 199);
    assert_eq!(parallel.len(), sequential.len());
    for (idx, (par, seq)) in parallel.iter().zip(sequential.iter()).enumerate() {
        assert_eq!(par.raw, seq.raw, "raw bytes differ at index {idx}");
        assert_eq!(
            par.revision, seq.revision,
            "revision differs at index {idx}"
        );
        assert_eq!(
            format!("{:?}", par.read_only),
            format!("{:?}", seq.read_only),
            "read_only differs at index {idx}"
        );
        assert_eq!(
            serde_json::to_value(&par.value).unwrap(),
            serde_json::to_value(&seq.value).unwrap(),
            "value differs at index {idx}"
        );
    }

    let _ = fs::remove_dir_all(vault);
}
