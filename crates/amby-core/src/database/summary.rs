//! What the interface lists about databases, read from the rebuildable SQLite projection:
//! the database list, the context of a note inside a database, property and option lists, and the
//! two small lookups the refresh commands need. SQL lives here, not in `commands/database.rs`.
//! Every list is best effort: a missing table or row gives an empty list, never a failed command.
use crate::database::discovery::DiscoveryResult;
use crate::database::failure::Refusal;
use crate::database::format::{DatabaseViewFile, FieldRef};
use crate::database::model::{
    DatabaseDiagnostic, DatabaseError, DatabaseFieldRef, DatabaseNoteContext,
    DatabaseOptionSummary, DatabasePropertySummary, DatabaseRow, DatabaseSummary,
    DatabaseTemplateSummary, DatabaseViewSummary,
};
use crate::database::query::load_row_values;
use rusqlite::{Connection, OptionalExtension};

/// The database whose container is `container_path`, if the projection knows it.
pub fn database_id_for_container(
    connection: &Connection,
    container_path: &str,
) -> rusqlite::Result<Option<String>> {
    connection
        .query_row(
            "SELECT database_id FROM db_databases WHERE container_path = ?1",
            [container_path],
            |row| row.get::<_, String>(0),
        )
        .optional()
}

/// The database a note is a member of, if the projection knows it.
pub fn member_database_id(connection: &Connection, note_id: &str) -> Option<String> {
    connection
        .query_row(
            "SELECT database_id FROM db_members WHERE note_id = ?1",
            [note_id],
            |row| row.get::<_, String>(0),
        )
        .ok()
}

/// One summary per discovered database, with the diagnostics that belong to its container.
pub fn list_database_summaries(
    connection: &Connection,
    discovery: DiscoveryResult,
) -> Vec<DatabaseSummary> {
    let diagnostics = discovery.diagnostics;
    discovery
        .databases
        .into_iter()
        .map(|database| DatabaseSummary {
            database_id: database.database_id.clone(),
            title: database.name,
            icon: database.icon,
            attached_note_id: connection
                .query_row(
                    "SELECT attached_note_id FROM db_databases WHERE database_id = ?1",
                    [database.database_id.as_str()],
                    |row| row.get(0),
                )
                .ok()
                .flatten(),
            manifest_revision: database.revision,
            locked: connection
                .query_row(
                    "SELECT locked FROM db_databases WHERE database_id = ?1",
                    [database.database_id.as_str()],
                    |row| row.get::<_, bool>(0),
                )
                .unwrap_or(database.read_only)
                || std::fs::read(&database.manifest_path)
                    .ok()
                    .and_then(|bytes| crate::database::format::parse_manifest(&bytes).ok())
                    .is_none_or(|manifest| manifest.value.format_version < 2),
            properties: database_properties(connection, &database.database_id),
            views: database_views(connection, &database.database_id),
            templates: database_templates(connection, &database.database_id),
            diagnostics: diagnostics
                .iter()
                .filter(|diagnostic| {
                    diagnostic.path == database.relative_container_path
                        || diagnostic
                            .path
                            .starts_with(&format!("{}/", database.relative_container_path))
                })
                .map(|diagnostic| DatabaseDiagnostic {
                    code: format!("{:?}", diagnostic.code),
                    severity: format!("{:?}", diagnostic.severity),
                    path: diagnostic.path.clone(),
                    message: diagnostic.message.clone(),
                })
                .collect(),
        })
        .collect()
}

fn database_views(connection: &Connection, database_id: &str) -> Vec<DatabaseViewSummary> {
    connection
        .prepare(
            "SELECT view_id, name, layout, revision, query_json FROM db_views WHERE database_id = ?1 ORDER BY position",
        )
        .ok()
        .and_then(|mut statement| {
            statement
                .query_map([database_id], |row| {
                    Ok(DatabaseViewSummary {
                        view_id: row.get(0)?,
                        title: row.get(1)?,
                        layout: row.get(2)?,
                        revision: row.get(3)?,
                        group_field: row
                            .get::<_, String>(4)
                            .ok()
                            .and_then(|json| serde_json::from_str::<DatabaseViewFile>(&json).ok())
                            .and_then(|view| view.group)
                            .and_then(|group| database_field_ref(&group.field)),
                    })
                })
                .ok()
                .map(|rows| rows.filter_map(Result::ok).collect())
        })
        .unwrap_or_default()
}

fn database_templates(connection: &Connection, database_id: &str) -> Vec<DatabaseTemplateSummary> {
    connection
        .prepare(
            "SELECT template_id, name, revision FROM db_templates WHERE database_id = ?1 ORDER BY position",
        )
        .ok()
        .and_then(|mut statement| {
            statement
                .query_map([database_id], |row| {
                    Ok(DatabaseTemplateSummary {
                        template_id: row.get(0)?,
                        name: row.get(1)?,
                        revision: row.get(2)?,
                    })
                })
                .ok()
                .map(|rows| rows.filter_map(Result::ok).collect())
        })
        .unwrap_or_default()
}

/// The database a note belongs to, its properties and the note's own row; `None` for a note that
/// is not a member of any database.
pub fn database_note_context(
    connection: &Connection,
    vault_generation: u64,
    note_id: &str,
) -> Result<Option<DatabaseNoteContext>, DatabaseError> {
    let failed = |error: rusqlite::Error| {
        DatabaseError::failed("databaseNoteContextFailed", error.to_string())
    };
    let row = connection
        .query_row(
            "SELECT m.database_id, d.name, d.icon, d.manifest_revision, d.locked, m.note_id, n.title, m.relative_path, m.parent_note_id, m.depth, m.category_path, COALESCE(r.revision, '') FROM db_members m JOIN db_databases d ON d.database_id = m.database_id JOIN notes n ON n.id = m.note_id LEFT JOIN db_record_revisions r ON r.database_id = m.database_id AND r.note_id = m.note_id WHERE m.note_id = ?1",
            [note_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, bool>(4)?,
                    row.get::<_, String>(5)?,
                    row.get::<_, String>(6)?,
                    row.get::<_, String>(7)?,
                    row.get::<_, Option<String>>(8)?,
                    row.get::<_, i64>(9)?.max(0) as usize,
                    row.get::<_, String>(10)?,
                    row.get::<_, String>(11)?,
                ))
            },
        )
        .optional()
        .map_err(failed)?;
    let Some((
        database_id,
        database_title,
        database_icon,
        manifest_revision,
        locked,
        note_id,
        title,
        relative_path,
        parent_note_id,
        depth,
        category_path,
        row_revision,
    )) = row
    else {
        return Ok(None);
    };
    let values_json = load_row_values(connection, &database_id, &[note_id.as_str()])
        .map_err(|error| {
            DatabaseError::refused(error.code, Refusal::new(error.reason(), error.message))
        })?
        .remove(&note_id)
        .unwrap_or_else(|| "{}".to_owned());
    Ok(Some(DatabaseNoteContext {
        vault_generation,
        properties: database_properties(connection, &database_id),
        database_id,
        database_title,
        database_icon,
        manifest_revision,
        locked,
        row: DatabaseRow {
            note_id,
            title,
            relative_path,
            parent_note_id,
            depth,
            category_path: serde_json::from_str(&category_path).unwrap_or_default(),
            values_json,
            row_revision,
        },
    }))
}

pub fn database_properties(
    connection: &Connection,
    database_id: &str,
) -> Vec<DatabasePropertySummary> {
    let Ok(mut statement) = connection.prepare(
        "SELECT property_id, name, property_type, config_json, yaml_key FROM db_properties WHERE database_id = ?1 ORDER BY position",
    ) else {
        return Vec::new();
    };
    let Ok(rows) = statement.query_map([database_id], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, Option<String>>(4)?,
        ))
    }) else {
        return Vec::new();
    };
    rows.filter_map(Result::ok)
        .map(
            |(property_id, name, property_type, config_json, yaml_key)| DatabasePropertySummary {
                options: database_options(connection, database_id, &property_id),
                property_id,
                name,
                property_type,
                config_json,
                yaml_key,
            },
        )
        .collect()
}

fn database_options(
    connection: &Connection,
    database_id: &str,
    property_id: &str,
) -> Vec<DatabaseOptionSummary> {
    let Ok(mut statement) = connection.prepare(
        "SELECT option_id, name, color FROM db_options WHERE database_id = ?1 AND property_id = ?2 ORDER BY position",
    ) else {
        return Vec::new();
    };
    let Ok(rows) = statement.query_map([database_id, property_id], |row| {
        Ok(DatabaseOptionSummary {
            option_id: row.get(0)?,
            name: row.get(1)?,
            color: row.get(2)?,
        })
    }) else {
        return Vec::new();
    };
    rows.filter_map(Result::ok).collect()
}

fn database_field_ref(field: &FieldRef) -> Option<DatabaseFieldRef> {
    match field {
        FieldRef::System { field, .. } => Some(DatabaseFieldRef::System {
            field: field.clone(),
        }),
        FieldRef::Property { property_id, .. } => Some(DatabaseFieldRef::Property {
            property_id: property_id.clone(),
        }),
        FieldRef::Opaque(_) => None,
    }
}

#[cfg(test)]
mod tests {
    use super::database_note_context;
    use crate::database::model::{
        DatabaseFieldRef, DatabaseFilterNode, DatabasePageRequest, DatabaseQueryRequest,
        DatabaseQuerySource, DatabaseQuerySpec,
    };
    use crate::database::query::query_database;
    use crate::index::schema::init_schema;
    use rusqlite::{params, Connection};

    const PROJECTS_DB_ID: &str = "01J00000000000000000000010";
    const TASKS_DB_ID: &str = "01J00000000000000000000020";
    const PROJECT_TASKS_PROP_ID: &str = "01J00000000000000000000030";
    const TASK_PROJECT_PROP_ID: &str = "01J00000000000000000000040";
    const PROJECT_NOTES_PROP_ID: &str = "01J00000000000000000000050";
    const PROJECT_A_ID: &str = "01J00000000000000000001001";
    const PROJECT_B_ID: &str = "01J00000000000000000001002";
    const TASK_1_ID: &str = "01J00000000000000000002001";
    const TASK_2_ID: &str = "01J00000000000000000002002";
    const TASK_MISSING_ID: &str = "01J00000000000000000002003";

    fn two_way_fixture() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        for (db_id, name, prop_id, prop_name, config) in [
            (
                PROJECTS_DB_ID,
                "Projects",
                PROJECT_TASKS_PROP_ID,
                "Tasks",
                serde_json::json!({
                    "targetDatabaseId": TASKS_DB_ID,
                    "maxItems": null,
                    "inversePropertyId": TASK_PROJECT_PROP_ID
                }),
            ),
            (
                TASKS_DB_ID,
                "Tasks",
                TASK_PROJECT_PROP_ID,
                "Project",
                serde_json::json!({
                    "targetDatabaseId": PROJECTS_DB_ID,
                    "maxItems": 1,
                    "inversePropertyId": PROJECT_TASKS_PROP_ID
                }),
            ),
        ] {
            conn.execute(
                "INSERT INTO db_databases (database_id, container_path, name, locked, format_version, manifest_revision, projection_state) VALUES (?1, ?2, ?2, 0, 2, 'manifest', 'healthy')",
                params![db_id, name],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO db_properties (database_id, property_id, position, name, property_type, page_visibility, config_json) VALUES (?1, ?2, 0, ?3, 'relation', 'alwaysShow', ?4)",
                params![db_id, prop_id, prop_name, config.to_string()],
            )
            .unwrap();
        }
        conn.execute(
            "INSERT INTO db_properties (database_id, property_id, position, name, property_type, page_visibility, config_json) VALUES (?1, ?2, 1, 'Notes', 'text', 'alwaysShow', '{}')",
            params![PROJECTS_DB_ID, PROJECT_NOTES_PROP_ID],
        )
        .unwrap();
        for (db_id, note_id, title, rev) in [
            (PROJECTS_DB_ID, PROJECT_A_ID, "Project A", "rev-proj-a"),
            (PROJECTS_DB_ID, PROJECT_B_ID, "Project B", "rev-proj-b"),
            (TASKS_DB_ID, TASK_1_ID, "Task 1", "rev-task-1"),
            (TASKS_DB_ID, TASK_2_ID, "Task 2", "rev-task-2"),
            (TASKS_DB_ID, TASK_MISSING_ID, "Task Missing", "rev-task-m"),
        ] {
            let path = format!("{title}.md");
            conn.execute(
                "INSERT INTO notes (id, path, title, mtime, size, content, word_count, created_at, updated_at) VALUES (?1, ?2, ?3, 0, 0, '', 0, 0, 0)",
                params![note_id, path, title],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO db_members (database_id, note_id, relative_path, category_path, depth, title_sort_key) VALUES (?1, ?2, ?3, '[]', 0, ?4)",
                params![db_id, note_id, path, title.to_lowercase().into_bytes()],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO db_record_revisions (database_id, note_id, revision) VALUES (?1, ?2, ?3)",
                params![db_id, note_id, rev],
            )
            .unwrap();
        }
        conn.execute(
            "INSERT INTO db_values (database_id, note_id, property_id, value_type, canonical_json, text_value, text_sort_key, source_revision) VALUES (?1, ?2, ?3, 'text', '{\"type\":\"text\",\"value\":\"Launch\"}', 'Launch', X'6c61756e6368', 'rev-proj-a')",
            params![PROJECTS_DB_ID, PROJECT_A_ID, PROJECT_NOTES_PROP_ID],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO db_values (database_id, note_id, property_id, value_type, canonical_json, source_revision) VALUES (?1, ?2, ?3, 'relation', ?4, 'rev-task-1')",
            params![
                TASKS_DB_ID,
                TASK_1_ID,
                TASK_PROJECT_PROP_ID,
                serde_json::json!({ "type": "relation", "targetNoteIds": [PROJECT_A_ID] }).to_string(),
            ],
        )
        .unwrap();
        for (source, position, state) in [
            (TASK_2_ID, 0_i64, "resolved"),
            (TASK_1_ID, 1_i64, "resolved"),
            (TASK_MISSING_ID, 2_i64, "missing"),
        ] {
            conn.execute(
                "INSERT INTO db_relation_edges (source_database_id, source_note_id, property_id, target_note_id, position, target_state) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![TASKS_DB_ID, source, TASK_PROJECT_PROP_ID, PROJECT_A_ID, position, state],
            )
            .unwrap();
        }
        conn.execute(
            "INSERT INTO index_metadata (key, value) VALUES ('database_projection_epoch', '01J00000000000000000000009'), ('database_projection_seq', '1')",
            [],
        )
        .unwrap();
        conn
    }

    fn query_single_row_values(
        conn: &Connection,
        database_id: &str,
        path: &str,
    ) -> serde_json::Value {
        let result = query_database(
            conn,
            &DatabaseQueryRequest {
                expected_generation: 1,
                database_id: database_id.to_owned(),
                search: None,
                sorts: None,
                filter: Some(DatabaseFilterNode::Condition {
                    field: DatabaseFieldRef::System {
                        field: "path".to_owned(),
                    },
                    operator: "equals".to_owned(),
                    value: Some(serde_json::to_string(path).unwrap()),
                }),
                source: DatabaseQuerySource::Inline {
                    spec: DatabaseQuerySpec {
                        filter: None,
                        sorts: Vec::new(),
                    },
                },
                page: DatabasePageRequest {
                    limit: 1,
                    cursor: None,
                },
                context_page_id: None,
                manual_order: None,
                property_ids: None,
            },
        )
        .unwrap();
        serde_json::from_str(&result.rows[0].values_json).unwrap()
    }

    #[test]
    fn note_context_matches_query_for_inverse_and_source_relations() {
        let conn = two_way_fixture();

        let expected_project = query_single_row_values(&conn, PROJECTS_DB_ID, "Project A.md");
        let project_ctx = database_note_context(&conn, 1, PROJECT_A_ID)
            .unwrap()
            .expect("project context");
        let actual_project: serde_json::Value =
            serde_json::from_str(&project_ctx.row.values_json).unwrap();
        assert_eq!(actual_project, expected_project);
        assert_eq!(
            actual_project[PROJECT_TASKS_PROP_ID]["targetNoteIds"],
            serde_json::json!([TASK_2_ID, TASK_1_ID])
        );
        assert_eq!(actual_project[PROJECT_NOTES_PROP_ID]["value"], "Launch");

        let expected_task = query_single_row_values(&conn, TASKS_DB_ID, "Task 1.md");
        let task_ctx = database_note_context(&conn, 1, TASK_1_ID)
            .unwrap()
            .expect("task context");
        let actual_task: serde_json::Value =
            serde_json::from_str(&task_ctx.row.values_json).unwrap();
        assert_eq!(actual_task, expected_task);
        assert_eq!(
            actual_task[TASK_PROJECT_PROP_ID]["targetNoteIds"],
            serde_json::json!([PROJECT_A_ID])
        );

        assert!(database_note_context(&conn, 1, "not-a-member")
            .unwrap()
            .is_none());
    }

    #[test]
    fn load_row_values_handles_empty_rows_and_unrelated_ids() {
        let conn = two_way_fixture();

        let empty_ctx = database_note_context(&conn, 1, PROJECT_B_ID)
            .unwrap()
            .expect("empty project context");
        assert_eq!(empty_ctx.row.values_json, "{}");
        assert_eq!(empty_ctx.row.row_revision, "rev-proj-b");

        let no_ids = super::load_row_values(&conn, PROJECTS_DB_ID, &[]).unwrap();
        assert!(no_ids.is_empty());

        let unrelated =
            super::load_row_values(&conn, PROJECTS_DB_ID, &[TASK_1_ID, PROJECT_B_ID]).unwrap();
        assert!(unrelated.is_empty());
    }
}
