use super::*;

/// Refresh every successfully written side of a relation, including removed
/// targets. Durable writes have already succeeded; projection failures are
/// reported separately and must not turn into another source-file mutation.
pub fn update_relation_values_incremental(
    conn: &Connection,
    vault: &Path,
    affected_notes: &[crate::database::mutations::DatabaseAffectedNote],
) -> RelationProjectionReport {
    let mut notes_by_database: BTreeMap<&str, std::collections::BTreeSet<String>> = BTreeMap::new();
    for note in affected_notes {
        notes_by_database
            .entry(&note.database_id)
            .or_default()
            .insert(note.note_id.clone());
    }
    let mut result = RelationProjectionReport::default();
    for (database_id, note_ids) in notes_by_database {
        let note_ids = note_ids.into_iter().collect::<Vec<_>>();
        match update_database_values_incremental(conn, vault, database_id, &note_ids) {
            Ok(report) => result.projection = Some(report),
            Err(error) => {
                tracing::warn!(event = "database_projection_rebuild_failed", database_id, %error);
                result.warnings.push(format!(
                    "Incremental projection update required for database {database_id}: {error}"
                ));
            }
        }
    }
    result
}

/// The reading rules the cached projection was derived under. Bump it when a rule changes how a
/// stored value is read, so an older cache is rebuilt once. 2: a Status without a value reads as
/// its default option.
pub(super) const PROJECTION_RULES: &str = "2";

/// Return a previously published projection without touching the vault.
///
/// The projection is durable derived state. Reusing a healthy snapshot avoids
/// reparsing every record on reopen; a metadata-only source stamp catches
/// database files changed while the application was closed.
pub fn cached_projection_version(
    conn: &Connection,
    vault: &Path,
) -> Result<Option<crate::database::model::ProjectionVersion>, String> {
    init_schema(conn)?;
    if metadata_value(conn, "database_projection_status")?.as_deref() != Some(HEALTHY) {
        return Ok(None);
    }
    let Some(epoch) = metadata_value(conn, "database_projection_epoch")? else {
        return Ok(None);
    };
    let Some(seq) = metadata_value(conn, "database_projection_seq")?
        .and_then(|value| value.parse::<u64>().ok())
    else {
        return Ok(None);
    };
    // A cache published under older reading rules (before a Status read as its default) is
    // rebuilt, not reused: the rows were derived differently. It is only a cache.
    if metadata_value(conn, "database_projection_rules")?.as_deref() != Some(PROJECTION_RULES) {
        return Ok(None);
    }
    let Some(stored_stamp) = metadata_value(conn, "database_projection_source_stamp")? else {
        return Ok(None);
    };
    if stored_stamp != database_source_stamp(vault)? {
        return Ok(None);
    }
    Ok(Some(crate::database::model::ProjectionVersion {
        epoch,
        seq,
    }))
}

/// Apply record-shard changes without rediscovering the vault or rebuilding
/// unrelated databases. Filesystem reads are limited to the changed shards;
/// the publish transaction replaces only the affected note values and child
/// tables. A full rebuild remains the recovery/startup path.
pub fn update_database_values_incremental(
    conn: &Connection,
    vault: &Path,
    database_id: &str,
    note_ids: &[String],
) -> Result<ProjectionReport, String> {
    if note_ids.is_empty() {
        return projection_report(conn);
    }
    init_schema(conn)?;
    let container_path: String = conn
        .query_row(
            "SELECT container_path FROM db_databases WHERE database_id = ?1",
            [database_id],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;
    let container = crate::paths::confine(vault, &vault.join(&container_path))?;
    let manifest_path = crate::database::discovery::manifest_path_for_container(&container);
    let manifest = parse_manifest(&fs::read(&manifest_path).map_err(|error| error.to_string())?)
        .map_err(|error| error.to_string())?;
    if manifest.value.database_id != database_id {
        return Err("database manifest identity changed before incremental projection".to_owned());
    }

    // Prepare all source reads before opening the short SQLite publish
    // transaction. A malformed changed shard fails the operation while the
    // last safe projection stays intact.
    let mut records = Vec::with_capacity(note_ids.len());
    for note_id in note_ids {
        if ulid::Ulid::from_string(note_id).is_err() {
            return Err("noteId must be a canonical ULID".to_owned());
        }
        let note_path = crate::database::mutations::resolve_note_path_for_id_hinted(
            Some(conn),
            vault,
            &container,
            note_id,
        );
        let record = match note_path {
            Ok(ref path) => match fs::read(path) {
                Ok(bytes) => {
                    let revision = raw_revision(&bytes);
                    let content = String::from_utf8(bytes.clone()).map_err(|e| e.to_string())?;
                    let mut values = BTreeMap::new();
                    if let Ok(Some(mapping)) = frontmatter::frontmatter_yaml_mapping(&content) {
                        for property in &manifest.value.properties {
                            let Some(prop_id) = property.id() else {
                                continue;
                            };
                            if let Some(yaml_val) =
                                crate::database::format::resolve_property_yaml_value(
                                    &mapping, property,
                                )
                            {
                                if let Some(prop_val) =
                                    crate::database::format::frontmatter_value_to_property_value(
                                        yaml_val, property,
                                    )
                                {
                                    if crate::database::validation::is_valid_assignment(
                                        &prop_val, property,
                                    ) {
                                        values.insert(prop_id.to_string(), prop_val);
                                    }
                                }
                            }
                        }
                    }
                    let legacy_record_path = container
                        .join(".ambd/records")
                        .join(format!("{note_id}.json"));
                    if manifest.value.format_version < 2 && legacy_record_path.is_file() {
                        if let Ok(shard_bytes) = fs::read(&legacy_record_path) {
                            if let Ok(parsed_shard) = parse_record(&shard_bytes) {
                                if parsed_shard.value.database_id == *database_id
                                    && parsed_shard.value.note_id == *note_id
                                {
                                    for (k, v) in parsed_shard.value.values {
                                        values.entry(k).or_insert(v);
                                    }
                                }
                            }
                        }
                    }
                    // A Status without a value reads as its default; the note is not touched.
                    crate::database::format::apply_status_defaults(
                        &mut values,
                        &manifest.value.properties,
                    );
                    let shard = RecordShard {
                        format: "amby-database-record".to_string(),
                        format_version: 1,
                        database_id: database_id.to_string(),
                        note_id: note_id.to_string(),
                        values,
                        yaml_sync_bases: BTreeMap::new(),
                        extra: Default::default(),
                    };
                    Some(ParsedJson {
                        value: shard,
                        raw: bytes,
                        revision,
                        read_only: None,
                    })
                }
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
                Err(error) => return Err(error.to_string()),
            },
            Err(_) if manifest.value.format_version >= 2 => None,
            Err(_) => {
                let record_path = container
                    .join(".ambd/records")
                    .join(format!("{note_id}.json"));
                match fs::read(&record_path) {
                    Ok(bytes) => Some(parse_record(&bytes).map_err(|error| error.to_string())?),
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
                    Err(error) => return Err(error.to_string()),
                }
            }
        };
        if let Some(record) = &record {
            if record.value.database_id != database_id || record.value.note_id != *note_id {
                return Err(format!("record shard identity mismatch for {note_id}"));
            }
        }
        records.push((note_id.clone(), record));
    }

    let tx = conn
        .unchecked_transaction()
        .map_err(|error| error.to_string())?;
    for (note_id, record) in records {
        tx.execute(
            "DELETE FROM db_relation_edges WHERE source_database_id = ?1 AND source_note_id = ?2",
            params![database_id, note_id],
        )
        .map_err(|error| error.to_string())?;
        for table in [
            "db_value_files",
            "db_value_options",
            "db_values_fts",
            "db_values",
            "db_record_revisions",
            "db_yaml_conflicts",
        ] {
            tx.execute(
                &format!("DELETE FROM {table} WHERE database_id = ?1 AND note_id = ?2"),
                params![database_id, note_id],
            )
            .map_err(|error| error.to_string())?;
        }
        if let Some(record) = record {
            let property_ids = manifest
                .value
                .properties
                .iter()
                .filter_map(PropertyDefinition::id)
                .collect::<HashSet<_>>();
            for (property_id, value) in record.value.values {
                if property_ids.contains(property_id.as_str()) {
                    insert_incremental_value(
                        &tx,
                        database_id,
                        &note_id,
                        &property_id,
                        &value,
                        &record.revision,
                        &manifest.value,
                    )?;
                }
            }
            tx.execute(
                "INSERT INTO db_record_revisions (database_id, note_id, revision) VALUES (?1, ?2, ?3)",
                params![database_id, note_id, record.revision],
            )
            .map_err(|error| error.to_string())?;
        }
    }
    crate::database::formula::compute_formulas_for_notes(
        &tx,
        database_id,
        note_ids,
        &manifest.value,
    )?;
    crate::database::formula::compute_rollups_for_notes(
        &tx,
        database_id,
        note_ids,
        &manifest.value,
    )?;
    crate::database::formula::refresh_dependent_rollups(&tx, vault, note_ids)?;
    let seq = metadata_value(conn, "database_projection_seq")?
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(0)
        .saturating_add(1);
    set_metadata(&tx, "database_projection_seq", &seq.to_string())?;
    set_metadata(&tx, "database_projection_status", HEALTHY)?;
    tx.commit().map_err(|error| error.to_string())?;
    projection_report(conn)
}

/// Refresh only the saved-view rows after a view mutation. View JSON is
/// durable source data, but changing it must not reread every Markdown note or
/// record shard in a large database.
pub fn refresh_database_views(
    conn: &Connection,
    vault: &Path,
    database_id: &str,
) -> Result<ProjectionReport, String> {
    init_schema(conn)?;
    let container_path: String = conn
        .query_row(
            "SELECT container_path FROM db_databases WHERE database_id = ?1",
            [database_id],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;
    let container = crate::paths::confine(vault, &vault.join(&container_path))?;
    let manifest_path = crate::database::discovery::manifest_path_for_container(&container);
    let manifest_bytes = fs::read(&manifest_path).map_err(|error| error.to_string())?;
    let manifest = parse_manifest(&manifest_bytes).map_err(|error| error.to_string())?;
    if manifest.value.database_id != database_id {
        return Err("Database manifest identity mismatch".to_owned());
    }
    let state =
        metadata_value(conn, "database_projection_status")?.unwrap_or_else(|| HEALTHY.to_owned());
    let tx = conn
        .unchecked_transaction()
        .map_err(|error| error.to_string())?;
    tx.execute("DELETE FROM db_views WHERE database_id = ?1", [database_id])
        .map_err(|error| error.to_string())?;
    let view_dir = container.join(".ambd/views");
    for (position, view_id) in manifest.value.view_order.iter().enumerate() {
        let view =
            if let Some(view_file) = manifest.value.views.iter().find(|v| &v.view_id == view_id) {
                let bytes = view_bytes(view_file).map_err(|e| e.to_string())?;
                let revision = raw_revision(&bytes);
                Some(ParsedJson {
                    value: view_file.clone(),
                    raw: bytes,
                    revision,
                    read_only: None,
                })
            } else {
                let path = view_dir.join(format!("{view_id}.json"));
                if let Ok(bytes) = fs::read(path) {
                    parse_view(&bytes).ok()
                } else {
                    None
                }
            };

        let Some(view) = view else {
            continue;
        };

        insert_view(&tx, database_id, position, &view, &state)?;
    }
    let seq = metadata_value(conn, "database_projection_seq")?
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(0)
        .saturating_add(1);
    set_metadata(&tx, "database_projection_seq", &seq.to_string())?;
    tx.commit().map_err(|error| error.to_string())?;
    projection_report(conn)
}

pub(super) fn projection_report(conn: &Connection) -> Result<ProjectionReport, String> {
    Ok(ProjectionReport {
        published: true,
        state: metadata_value(conn, "database_projection_status")?
            .unwrap_or_else(|| HEALTHY.to_owned()),
        epoch: metadata_value(conn, "database_projection_epoch")?
            .unwrap_or_else(|| Ulid::generate().to_string()),
        seq: metadata_value(conn, "database_projection_seq")?
            .and_then(|value| value.parse::<u64>().ok())
            .unwrap_or(0),
        diagnostics: conn
            .query_row("SELECT COUNT(*) FROM db_diagnostics", [], |row| row.get(0))
            .map_err(|error| error.to_string())?,
    })
}

pub(super) fn insert_incremental_value(
    tx: &Transaction<'_>,
    database_id: &str,
    note_id: &str,
    property_id: &str,
    value: &PropertyValue,
    source_revision: &str,
    manifest: &DatabaseManifest,
) -> Result<(), String> {
    let canonical_json = serde_json::to_string(value).map_err(|error| error.to_string())?;
    let columns = typed_columns(value);
    tx.execute(
        "INSERT INTO db_values (database_id, note_id, property_id, value_type, canonical_json, text_value, text_sort_key, decimal_value, decimal_sort_key, bool_value, date_start, date_end, date_start_key, date_end_key, date_precision, option_id, source_revision) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
        params![
            database_id,
            note_id,
            property_id,
            value.kind(),
            canonical_json,
            columns.text_value,
            columns.text_sort_key,
            columns.decimal_value,
            columns.decimal_sort_key,
            columns.bool_value,
            columns.date_start,
            columns.date_end,
            columns.date_start_key,
            columns.date_end_key,
            columns.date_precision,
            columns.option_id,
            source_revision,
        ],
    )
    .map_err(|error| error.to_string())?;
    match value {
        PropertyValue::MultiSelect { option_ids, .. } => {
            for (position, option_id) in option_ids.iter().enumerate() {
                tx.execute(
                    "INSERT INTO db_value_options (database_id, note_id, property_id, option_id, position) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![database_id, note_id, property_id, option_id, position as i64],
                )
                .map_err(|error| error.to_string())?;
            }
        }
        PropertyValue::Files { items, .. } => {
            for (position, item) in items.iter().enumerate() {
                tx.execute(
                    "INSERT INTO db_value_files (database_id, note_id, property_id, asset_id, position, relative_path, name, mime_type, size_bytes) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                    params![database_id, note_id, property_id, item.asset_id, position as i64, item.relative_path, item.name, item.mime_type, item.size_bytes as i64],
                )
                .map_err(|error| error.to_string())?;
            }
        }
        PropertyValue::Relation {
            target_note_ids, ..
        } => {
            let target_database_id =
                manifest
                    .properties
                    .iter()
                    .find_map(|property| match property {
                        PropertyDefinition::Relation(fields) if fields.id == property_id => {
                            Some(fields.config.target_database_id.as_str())
                        }
                        _ => None,
                    });
            for (position, target_note_id) in target_note_ids.iter().enumerate() {
                let owner: Option<String> = tx
                    .query_row(
                        "SELECT database_id FROM db_members WHERE note_id = ?1",
                        [target_note_id],
                        |row| row.get(0),
                    )
                    .optional()
                    .map_err(|error| error.to_string())?;
                let target_state = match (owner.as_deref(), target_database_id) {
                    (None, _) => "missing",
                    (Some(owner), Some(target)) if owner == target => "resolved",
                    (Some(_), _) => "outsideDatabase",
                };
                tx.execute(
                    "INSERT INTO db_relation_edges (source_database_id, source_note_id, property_id, target_note_id, position, target_state) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![database_id, note_id, property_id, target_note_id, position as i64, target_state],
                )
                .map_err(|error| error.to_string())?;
            }
        }
        _ => {}
    }
    let searchable = searchable_text(value);
    if !searchable.is_empty() {
        tx.execute(
            "INSERT INTO db_values_fts (database_id, note_id, property_id, searchable_text) VALUES (?1, ?2, ?3, ?4)",
            params![database_id, note_id, property_id, searchable],
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}
