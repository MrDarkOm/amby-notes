use super::*;

pub(super) fn insert_database(
    tx: &Transaction<'_>,
    input: &DatabaseInput,
    state: &str,
    note_by_path: &HashMap<&str, &DiscoveredNote>,
) -> Result<(), String> {
    let manifest = &input.manifest.value;
    let attached_relative = input
        .database
        .attached_note_path
        .as_ref()
        .map(|path| relative_path_from_container(&input.database, path));
    let attached_note_id = attached_relative
        .as_deref()
        .and_then(|path| note_by_path.get(path))
        .and_then(|note| note.note_id.as_deref())
        .filter(|note_id| note_exists(tx, note_id).unwrap_or(false));
    let cover_json = manifest
        .cover
        .as_ref()
        .map(|cover| serde_json::to_string(cover).map_err(|error| error.to_string()))
        .transpose()?;
    tx.execute(
        "INSERT INTO db_databases (database_id, container_path, attached_note_id, name, icon, cover_json, locked, format_version, manifest_revision, projection_state) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            manifest.database_id,
            input.database.relative_container_path,
            attached_note_id,
            manifest.name,
            manifest.icon,
            cover_json,
            manifest.locked as i64,
            manifest.format_version as i64,
            input.database.revision,
            if input.database.read_only { STALE_READ_ONLY } else { state },
        ],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

pub(super) fn relative_path_from_container(database: &DiscoveredDatabase, path: &Path) -> String {
    path.strip_prefix(&database.container_path)
        .map(|path| path.to_string_lossy().replace('\\', "/"))
        .map(|path| {
            if database.relative_container_path.is_empty() {
                path
            } else {
                format!("{}/{}", database.relative_container_path, path)
            }
        })
        .unwrap_or_default()
}

pub(super) fn insert_properties(tx: &Transaction<'_>, input: &DatabaseInput) -> Result<(), String> {
    for (position, property) in input.manifest.value.properties.iter().enumerate() {
        let Some(property_id) = property.id() else {
            continue;
        };
        let object = serde_json::to_value(property)
            .map_err(|error| error.to_string())?
            .as_object()
            .cloned()
            .ok_or_else(|| "property must serialize as an object".to_owned())?;
        let config_json = object
            .get("config")
            .map(serde_json::to_string)
            .transpose()
            .map_err(|error| error.to_string())?
            .unwrap_or_else(|| "{}".to_owned());
        let binding = property.yaml_binding();
        tx.execute(
            "INSERT INTO db_properties (database_id, property_id, position, name, property_type, page_visibility, config_json, yaml_key, yaml_direction) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                input.manifest.value.database_id,
                property_id,
                position as i64,
                object.get("name").and_then(Value::as_str).unwrap_or_default(),
                property.kind(),
                object
                    .get("pageVisibility")
                    .and_then(Value::as_str)
                    .unwrap_or_default(),
                config_json,
                binding.map(|binding| binding.key.as_str()),
                binding.map(|binding| binding.direction.as_str()),
            ],
        )
        .map_err(|error| error.to_string())?;
        insert_options(tx, &input.manifest.value.database_id, property)?;
    }
    Ok(())
}

pub(super) fn insert_options(
    tx: &Transaction<'_>,
    database_id: &str,
    property: &PropertyDefinition,
) -> Result<(), String> {
    let options = match property {
        PropertyDefinition::Select(fields) | PropertyDefinition::MultiSelect(fields) => fields
            .config
            .options
            .iter()
            .map(|option| {
                (
                    option.id.clone(),
                    option.name.clone(),
                    option.color.clone(),
                    None,
                )
            })
            .collect::<Vec<_>>(),
        PropertyDefinition::Status(fields) => fields
            .config
            .options
            .iter()
            .map(|option| {
                (
                    option.id.clone(),
                    option.name.clone(),
                    option.color.clone(),
                    Some(option.group.clone()),
                )
            })
            .collect::<Vec<_>>(),
        _ => Vec::new(),
    };
    for (position, (id, name, color, group)) in options.into_iter().enumerate() {
        tx.execute(
            "INSERT INTO db_options (database_id, property_id, option_id, position, name, color, status_group) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                database_id,
                property.id().unwrap_or_default(),
                id,
                position as i64,
                name,
                color,
                group,
            ],
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(super) fn insert_member(
    tx: &Transaction<'_>,
    input: &DatabaseInput,
    note: &DiscoveredNote,
) -> Result<(), String> {
    let parent_note_id = note
        .parent_note_id
        .as_deref()
        .filter(|parent| note_exists(tx, parent).unwrap_or(false));
    tx.execute(
        "INSERT INTO db_members (database_id, note_id, parent_note_id, relative_path, category_path, depth, title_sort_key) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            input.manifest.value.database_id,
            note.note_id.as_deref().unwrap_or_default(),
            parent_note_id,
            note.relative_path,
            serde_json::to_string(&note.category_path).map_err(|error| error.to_string())?,
            note.depth as i64,
            text_sort_key(&note.title),
        ],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

pub(super) fn insert_views_and_templates(
    tx: &Transaction<'_>,
    input: &DatabaseInput,
    state: &str,
) -> Result<(), String> {
    let database_id = &input.manifest.value.database_id;
    let view_dir = input.database.container_path.join(".ambd/views");
    for (position, view_id) in input.manifest.value.view_order.iter().enumerate() {
        let view = if let Some(view_file) = input
            .manifest
            .value
            .views
            .iter()
            .find(|v| &v.view_id == view_id)
        {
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

        insert_view(
            tx,
            database_id,
            position,
            &view,
            if input.database.read_only {
                STALE_READ_ONLY
            } else {
                state
            },
        )?;
    }

    let template_dir = input.database.container_path.join(".ambd/templates");
    let inline_templates = input.manifest.value.templates()?;
    for (position, template_id) in input.manifest.value.template_order.iter().enumerate() {
        if let Some(template) = inline_templates
            .iter()
            .find(|item| &item.template_id == template_id)
        {
            let bytes = serde_json::to_vec(template).map_err(|error| error.to_string())?;
            let parsed = parse_template(&bytes).map_err(|error| error.to_string())?;
            insert_template(tx, database_id, position, &parsed, state)?;
            continue;
        }
        if input.manifest.value.format_version >= 2 {
            continue;
        }
        let path = template_dir.join(format!("{template_id}.json"));
        let Ok(bytes) = fs::read(path) else {
            continue;
        };
        let Ok(template) = parse_template(&bytes) else {
            continue;
        };
        insert_template(tx, database_id, position, &template, state)?;
    }
    Ok(())
}

pub(super) fn insert_view(
    tx: &Transaction<'_>,
    database_id: &str,
    position: usize,
    view: &ParsedJson<crate::database::format::DatabaseViewFile>,
    state: &str,
) -> Result<(), String> {
    let query_json = serde_json::to_string(&view.value).map_err(|error| error.to_string())?;
    let layout_json =
        serde_json::to_string(&view.value.layout_config).map_err(|error| error.to_string())?;
    tx.execute(
        "INSERT INTO db_views (database_id, view_id, position, name, layout, revision, query_json, layout_json, projection_state) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            database_id,
            view.value.view_id,
            position as i64,
            view.value.name,
            view.value.layout,
            view.revision,
            query_json,
            layout_json,
            state,
        ],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

pub(super) fn insert_template(
    tx: &Transaction<'_>,
    database_id: &str,
    position: usize,
    template: &ParsedJson<crate::database::format::DatabaseTemplateFile>,
    state: &str,
) -> Result<(), String> {
    tx.execute(
        "INSERT INTO db_templates (database_id, template_id, position, name, revision, body, values_json, projection_state) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            database_id,
            template.value.template_id,
            position as i64,
            template.value.name,
            template.revision,
            template.value.body,
            serde_json::to_string(&template.value.values).map_err(|error| error.to_string())?,
            state,
        ],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

/// Runs a statement through the connection's prepared-statement cache. Per-value inserts run
/// hundreds of thousands of times in one rebuild; parsing their SQL each time is wasted work.
fn execute_cached(
    tx: &Transaction<'_>,
    sql: &str,
    params: impl rusqlite::Params,
) -> Result<(), String> {
    tx.prepare_cached(sql)
        .and_then(|mut statement| statement.execute(params))
        .map(|_| ())
        .map_err(|error| error.to_string())
}

pub(super) fn insert_record_values(
    tx: &Transaction<'_>,
    input: &DatabaseInput,
    record: &ParsedJson<RecordShard>,
    owner_by_note_id: &HashMap<String, String>,
    note_by_id: &HashMap<&str, &DiscoveredNote>,
) -> Result<(), String> {
    let property_ids = input
        .manifest
        .value
        .properties
        .iter()
        .filter_map(|property| property.id())
        .collect::<HashSet<_>>();
    for (property_id, value) in &record.value.values {
        if !property_ids.contains(property_id.as_str()) {
            continue;
        }
        let canonical_json = serde_json::to_string(value).map_err(|error| error.to_string())?;
        let columns = typed_columns(value);
        execute_cached(tx,
            "INSERT INTO db_values (database_id, note_id, property_id, value_type, canonical_json, text_value, text_sort_key, decimal_value, decimal_sort_key, bool_value, date_start, date_end, date_start_key, date_end_key, date_precision, option_id, source_revision) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
            params![
                input.manifest.value.database_id,
                record.value.note_id,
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
                record.revision,
            ],
        )
        .map_err(|error| error.to_string())?;
        insert_value_children(
            tx,
            input,
            &record.value.note_id,
            property_id,
            value,
            owner_by_note_id,
            note_by_id,
        )?;
        let searchable = searchable_text(value);
        if !searchable.is_empty() {
            execute_cached(tx,
                "INSERT INTO db_values_fts (database_id, note_id, property_id, searchable_text) VALUES (?1, ?2, ?3, ?4)",
                params![
                    input.manifest.value.database_id,
                    record.value.note_id,
                    property_id,
                    searchable,
                ],
            )
            .map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

pub(super) fn insert_value_children(
    tx: &Transaction<'_>,
    input: &DatabaseInput,
    note_id: &str,
    property_id: &str,
    value: &PropertyValue,
    owner_by_note_id: &HashMap<String, String>,
    note_by_id: &HashMap<&str, &DiscoveredNote>,
) -> Result<(), String> {
    match value {
        PropertyValue::MultiSelect { option_ids, .. } => {
            for (position, option_id) in option_ids.iter().enumerate() {
                execute_cached(tx,
                    "INSERT INTO db_value_options (database_id, note_id, property_id, option_id, position) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![
                        input.manifest.value.database_id,
                        note_id,
                        property_id,
                        option_id,
                        position as i64,
                    ],
                )
                .map_err(|error| error.to_string())?;
            }
        }
        PropertyValue::Files { items, .. } => {
            for (position, item) in items.iter().enumerate() {
                insert_file_value(tx, input, note_id, property_id, position, item)?;
            }
        }
        PropertyValue::Relation {
            target_note_ids, ..
        } => {
            let target_database_id =
                input
                    .manifest
                    .value
                    .properties
                    .iter()
                    .find_map(|property| match property {
                        PropertyDefinition::Relation(fields) if fields.id == property_id => {
                            Some(fields.config.target_database_id.as_str())
                        }
                        _ => None,
                    });
            for (position, target_note_id) in target_note_ids.iter().enumerate() {
                let target_state = match note_by_id.get(target_note_id.as_str()) {
                    Some(_note)
                        if owner_by_note_id
                            .get(target_note_id)
                            .is_some_and(|owner| Some(owner.as_str()) == target_database_id) =>
                    {
                        "resolved"
                    }
                    Some(_) => "outsideDatabase",
                    None => "missing",
                };
                execute_cached(tx,
                    "INSERT INTO db_relation_edges (source_database_id, source_note_id, property_id, target_note_id, position, target_state) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        input.manifest.value.database_id,
                        note_id,
                        property_id,
                        target_note_id,
                        position as i64,
                        target_state,
                    ],
                )
                .map_err(|error| error.to_string())?;
            }
        }
        _ => {}
    }
    Ok(())
}

pub(super) fn insert_file_value(
    tx: &Transaction<'_>,
    input: &DatabaseInput,
    note_id: &str,
    property_id: &str,
    position: usize,
    item: &FileValue,
) -> Result<(), String> {
    tx.execute(
        "INSERT INTO db_value_files (database_id, note_id, property_id, asset_id, position, relative_path, name, mime_type, size_bytes) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            input.manifest.value.database_id,
            note_id,
            property_id,
            item.asset_id,
            position as i64,
            item.relative_path,
            item.name,
            item.mime_type,
            item.size_bytes as i64,
        ],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}
