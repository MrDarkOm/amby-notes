use super::*;

pub(super) fn replace_projection(
    tx: &Transaction<'_>,
    discovery: &DiscoveryResult,
    inputs: &[DatabaseInput],
    state: &str,
    frozen: &HashSet<String>,
    preserved: &HashSet<String>,
    kept: &HashSet<String>,
) -> Result<(), String> {
    // Frozen databases keep their last good rows (read-only); kept databases keep their
    // published rows untouched (scoped rebuild). Everything else is replaced.
    let skipped: HashSet<String> = preserved.union(kept).cloned().collect();
    if !skipped.is_empty() {
        let ids = stored_database_ids(tx)?;
        for id in ids.iter().filter(|id| !skipped.contains(*id)) {
            tx.execute("DELETE FROM db_values_fts WHERE database_id = ?1", [id])
                .map_err(|error| error.to_string())?;
            tx.execute("DELETE FROM db_databases WHERE database_id = ?1", [id])
                .map_err(|error| error.to_string())?;
        }
        if kept.is_empty() {
            tx.execute("DELETE FROM db_diagnostics", [])
                .map_err(|error| error.to_string())?;
        }
        for id in preserved {
            for table in ["db_databases", "db_views", "db_templates"] {
                tx.execute(
                    &format!("UPDATE {table} SET projection_state = ?1 WHERE database_id = ?2"),
                    params![STALE_READ_ONLY, id],
                )
                .map_err(|error| error.to_string())?;
            }
        }
    }
    let full_rebuild = skipped.is_empty();
    if full_rebuild {
        // Drop secondary value indexes inside the transaction so bulk inserts avoid
        // maintaining B-trees in random key order.
        drop_db_values_secondary_indexes(tx)?;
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
            tx.execute(&format!("DELETE FROM {table}"), [])
                .map_err(|error| error.to_string())?;
        }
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
        if preserved.contains(&input.manifest.value.database_id) {
            continue;
        }
        let input_state = if frozen.contains(&input.manifest.value.database_id) {
            STALE_READ_ONLY
        } else {
            state
        };
        insert_database(tx, input, input_state, &note_by_path)?;
        insert_properties(tx, input)?;
        insert_views_and_templates(tx, input, input_state)?;
        for note in discovery.notes.iter().filter(|note| {
            note.owner_database_id.as_deref() == Some(input.manifest.value.database_id.as_str())
        }) {
            if let Some(note_id) = note.note_id.as_deref() {
                if note_exists(tx, note_id)? && known_note_ids.insert(note_id.to_owned()) {
                    if !skipped.is_empty() {
                        // A note moved out of a frozen database must not collide
                        // with the membership row that database keeps.
                        evict_preserved_note(tx, note_id)?;
                    }
                    insert_member(tx, input, note)?;
                }
            }
        }
        for record in &input.records {
            let Some(note) = note_by_id.get(record.value.note_id.as_str()) else {
                continue;
            };
            if note.owner_database_id.as_deref() != Some(input.manifest.value.database_id.as_str())
                || !note_exists(tx, &record.value.note_id)?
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
            .map_err(|error| error.to_string())?;
            insert_record_values(tx, input, record, &owner_by_note_id, &note_by_id)?;
            insert_yaml_conflicts(tx, input, record, note)?;
        }
    }
    if kept.is_empty() {
        replace_diagnostics(tx, &discovery.diagnostics)?;
    } else {
        replace_scoped_diagnostics(tx, &discovery.diagnostics, kept)?;
    }
    // Compute every database's formulas before any rollup can read them.
    for kind in ["formula", "rollup"] {
        for input in inputs
            .iter()
            .filter(|input| !preserved.contains(&input.manifest.value.database_id))
        {
            let member_note_ids = discovery
                .notes
                .iter()
                .filter(|note| {
                    note.owner_database_id.as_deref()
                        == Some(input.manifest.value.database_id.as_str())
                })
                .filter_map(|note| note.note_id.clone())
                .collect::<Vec<_>>();
            if kind == "formula" {
                crate::database::formula::compute_formulas_for_notes(
                    tx,
                    &input.manifest.value.database_id,
                    &member_note_ids,
                    &input.manifest.value,
                )?;
            } else {
                crate::database::formula::compute_rollups_for_notes(
                    tx,
                    &input.manifest.value.database_id,
                    &member_note_ids,
                    &input.manifest.value,
                )?;
            }
        }
    }
    // Computed reads use the (database_id, note_id, property_id) primary key.
    // Build the secondary indexes once, including all successful computed writes.
    if full_rebuild {
        create_db_values_secondary_indexes(tx)?;
    }
    append_yaml_conflict_diagnostics(tx, kept)?;
    Ok(())
}

#[cfg(test)]
thread_local! {
    static SECONDARY_INDEX_DROP_COUNT: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

#[cfg(test)]
pub(super) fn reset_secondary_index_drop_count() {
    SECONDARY_INDEX_DROP_COUNT.with(|count| count.set(0));
}

#[cfg(test)]
pub(super) fn secondary_index_drop_count() -> usize {
    SECONDARY_INDEX_DROP_COUNT.with(|count| count.get())
}

pub(super) fn drop_db_values_secondary_indexes(tx: &Transaction<'_>) -> Result<(), String> {
    #[cfg(test)]
    SECONDARY_INDEX_DROP_COUNT.with(|count| count.set(count.get() + 1));
    for (name, _) in crate::index::schema::DB_VALUES_SECONDARY_INDEXES {
        tx.execute(&format!("DROP INDEX IF EXISTS {name}"), [])
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(super) fn create_db_values_secondary_indexes(tx: &Transaction<'_>) -> Result<(), String> {
    for (_, sql) in crate::index::schema::DB_VALUES_SECONDARY_INDEXES {
        tx.execute(sql, []).map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(super) fn evict_preserved_note(tx: &Transaction<'_>, note_id: &str) -> Result<(), String> {
    for table in [
        "db_values_fts",
        "db_values",
        "db_yaml_conflicts",
        "db_members",
    ] {
        tx.execute(
            &format!("DELETE FROM {table} WHERE note_id = ?1"),
            [note_id],
        )
        .map_err(|error| error.to_string())?;
    }
    tx.execute(
        "DELETE FROM db_relation_edges WHERE source_note_id = ?1",
        [note_id],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

pub(super) fn insert_yaml_conflicts(
    tx: &Transaction<'_>,
    input: &DatabaseInput,
    record: &ParsedJson<RecordShard>,
    note: &DiscoveredNote,
) -> Result<(), String> {
    let bindings = input
        .manifest
        .value
        .properties
        .iter()
        .filter_map(|property| {
            let binding = property.yaml_binding()?;
            crate::database::yaml_sync::is_yaml_sync_supported(property.kind())
                .then_some((property, binding))
        })
        .collect::<Vec<_>>();
    if bindings.is_empty() {
        return Ok(());
    }

    let source = match fs::read_to_string(&note.path) {
        Ok(source) => source,
        Err(error) => {
            for (property, binding) in bindings {
                insert_yaml_conflict(
                    tx,
                    input,
                    record,
                    property,
                    &binding.key,
                    serde_json::json!({ "error": error.to_string() }),
                    "",
                )?;
            }
            return Ok(());
        }
    };
    let note_revision = crate::index::note_index::body_revision(&source);
    let mapping = match crate::frontmatter::frontmatter_yaml_mapping(&source) {
        Ok(Some(mapping)) => mapping,
        Ok(None) => serde_yaml::Mapping::new(),
        Err(error) => {
            for (property, binding) in bindings {
                insert_yaml_conflict(
                    tx,
                    input,
                    record,
                    property,
                    &binding.key,
                    serde_json::json!({ "error": error }),
                    &note_revision,
                )?;
            }
            return Ok(());
        }
    };
    for (property, binding) in bindings {
        let shard = record.value.values.get(property.id().unwrap_or_default());
        let shard_json = shard
            .map(crate::database::yaml_sync::property_value_json)
            .transpose()?
            .unwrap_or(serde_json::Value::Null);
        let base_json = crate::database::yaml_sync::base_json(
            record
                .value
                .yaml_sync_bases
                .get(property.id().unwrap_or_default()),
        )?;
        let yaml_json = match mapping.get(serde_yaml::Value::String(binding.key.clone())) {
            Some(value) => {
                match crate::database::yaml_sync::property_value_from_yaml(property, value) {
                    Ok(value) => crate::database::yaml_sync::property_value_json(&value)?,
                    Err(error) => serde_json::json!({ "error": error.message }),
                }
            }
            None => serde_json::Value::Null,
        };
        if matches!(
            crate::database::yaml_sync::resolve_three_way(&base_json, &shard_json, &yaml_json),
            crate::database::yaml_sync::YamlSyncResolution::Conflict { .. }
        ) {
            insert_yaml_conflict(
                tx,
                input,
                record,
                property,
                &binding.key,
                yaml_json,
                &note_revision,
            )?;
        }
    }
    Ok(())
}

pub(super) fn insert_yaml_conflict(
    tx: &Transaction<'_>,
    input: &DatabaseInput,
    record: &ParsedJson<RecordShard>,
    property: &crate::database::format::PropertyDefinition,
    yaml_key: &str,
    yaml_json: serde_json::Value,
    note_revision: &str,
) -> Result<(), String> {
    let property_id = property.id().unwrap_or_default();
    let shard_json = record
        .value
        .values
        .get(property_id)
        .map(crate::database::yaml_sync::property_value_json)
        .transpose()?
        .unwrap_or(serde_json::Value::Null);
    let base_json =
        crate::database::yaml_sync::base_json(record.value.yaml_sync_bases.get(property_id))?;
    tx.execute(
        "INSERT OR REPLACE INTO db_yaml_conflicts (database_id, note_id, property_id, base_json, shard_json, yaml_json, note_revision, record_revision) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            input.manifest.value.database_id,
            record.value.note_id,
            property_id,
            base_json.to_string(),
            shard_json.to_string(),
            yaml_json.to_string(),
            note_revision,
            record.revision,
        ],
    )
    .map_err(|error| error.to_string())?;
    let _ = yaml_key;
    Ok(())
}

pub(super) fn append_yaml_conflict_diagnostics(
    tx: &Transaction<'_>,
    kept: &HashSet<String>,
) -> Result<(), String> {
    let mut statement = tx
        .prepare(
            "SELECT database_id, note_id, property_id FROM db_yaml_conflicts ORDER BY database_id, note_id, property_id",
        )
        .map_err(|error| error.to_string())?;
    let conflicts = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    drop(statement);
    for (database_id, note_id, property_id) in conflicts {
        if kept.contains(&database_id) {
            continue;
        }
        let path = format!("{database_id}/{note_id}/{property_id}");
        tx.execute(
            "INSERT INTO db_diagnostics (diagnostic_id, scope_kind, scope_key, code, severity, details_json, first_seen_at, last_seen_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, strftime('%s','now'), strftime('%s','now'))",
            params![
                Ulid::generate().to_string(),
                "database",
                database_id,
                "yamlConflict",
                "error",
                serde_json::json!({
                    "path": path,
                    "message": "YAML and database values changed independently; choose a field value",
                })
                .to_string(),
            ],
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}
