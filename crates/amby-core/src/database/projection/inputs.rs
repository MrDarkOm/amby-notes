use super::*;

pub(super) struct DatabaseInput {
    pub(super) database: DiscoveredDatabase,
    pub(super) manifest: ParsedJson<DatabaseManifest>,
    pub(super) records: Vec<ParsedJson<RecordShard>>,
    /// Notes whose record includes a legacy shard file. Every other record is the note header
    /// read once, so it has nothing to be in conflict with.
    pub(super) shard_note_ids: HashSet<String>,
}

pub(super) fn read_manifests(
    discovery: &DiscoveryResult,
) -> Result<Vec<ParsedJson<DatabaseManifest>>, Refusal> {
    discovery
        .databases
        .iter()
        .map(|database| Ok(parse_manifest(&fs::read(&database.manifest_path)?)?))
        .collect()
}

/// Inputs for every discovered database except `kept`, whose records are not read at all.
pub(super) fn load_inputs(
    discovery: &DiscoveryResult,
    manifests: Vec<ParsedJson<DatabaseManifest>>,
    kept: &HashSet<String>,
) -> Result<Vec<DatabaseInput>, Refusal> {
    let mut inputs = Vec::new();
    for (database, manifest) in discovery.databases.iter().zip(manifests) {
        if kept.contains(&database.database_id) {
            continue;
        }
        let (records, shard_note_ids) =
            load_records_with_shards(database, &manifest.value, &discovery.notes)?;
        inputs.push(DatabaseInput {
            database: database.clone(),
            manifest,
            records,
            shard_note_ids,
        });
    }
    Ok(inputs)
}

#[cfg(test)]
pub(super) fn load_records(
    database: &DiscoveredDatabase,
    manifest: &DatabaseManifest,
    notes: &[DiscoveredNote],
) -> Result<Vec<ParsedJson<RecordShard>>, Refusal> {
    Ok(load_records_with_shards(database, manifest, notes)?.0)
}

type LoadedRecords = (Vec<ParsedJson<RecordShard>>, HashSet<String>);

pub(super) fn load_records_with_shards(
    database: &DiscoveredDatabase,
    manifest: &DatabaseManifest,
    notes: &[DiscoveredNote],
) -> Result<LoadedRecords, Refusal> {
    load_records_with_parallelism(database, manifest, notes, true)
}

#[cfg(test)]
pub(super) fn load_records_sequential(
    database: &DiscoveredDatabase,
    manifest: &DatabaseManifest,
    notes: &[DiscoveredNote],
) -> Result<Vec<ParsedJson<RecordShard>>, Refusal> {
    Ok(load_records_with_parallelism(database, manifest, notes, false)?.0)
}

fn load_note_record(
    database: &DiscoveredDatabase,
    manifest: &DatabaseManifest,
    note: &DiscoveredNote,
) -> Option<(ParsedJson<RecordShard>, bool)> {
    let note_id = note.note_id.as_deref()?;
    let bytes = fs::read(&note.path).ok()?;
    let revision = raw_revision(&bytes);
    let content = String::from_utf8(bytes).ok()?;

    let mut values = BTreeMap::new();
    if let Ok(Some(mapping)) = frontmatter::frontmatter_yaml_mapping(&content) {
        for property in &manifest.properties {
            let Some(prop_id) = property.id() else {
                continue;
            };
            if let Some(yaml_val) =
                crate::database::format::resolve_property_yaml_value(&mapping, property)
            {
                if let Some(prop_val) =
                    crate::database::format::frontmatter_value_to_property_value(yaml_val, property)
                {
                    if crate::database::validation::is_valid_assignment(&prop_val, property) {
                        values.insert(prop_id.to_string(), prop_val);
                    }
                }
            }
        }
    }

    let mut yaml_sync_bases = BTreeMap::new();
    let mut from_shard = false;
    if manifest.format_version < 2 {
        let legacy_record_path = database
            .container_path
            .join(".ambd/records")
            .join(format!("{note_id}.json"));
        if legacy_record_path.is_file() {
            if let Ok(shard_bytes) = fs::read(&legacy_record_path) {
                if let Ok(parsed_shard) = parse_record(&shard_bytes) {
                    if parsed_shard.value.database_id == manifest.database_id
                        && parsed_shard.value.note_id == note_id
                    {
                        from_shard = true;
                        if !parsed_shard.value.yaml_sync_bases.is_empty() {
                            yaml_sync_bases = parsed_shard.value.yaml_sync_bases;
                            for (k, v) in parsed_shard.value.values {
                                values.insert(k, v);
                            }
                        } else {
                            for (k, v) in parsed_shard.value.values {
                                values.entry(k).or_insert(v);
                            }
                        }
                    }
                }
            }
        }
    }

    // A Status without a value reads as its default; the note is not touched.
    crate::database::format::apply_status_defaults(&mut values, &manifest.properties);
    let record_shard = RecordShard {
        format: "amby-database-record".to_string(),
        format_version: 1,
        database_id: manifest.database_id.clone(),
        note_id: note_id.to_string(),
        values,
        yaml_sync_bases,
        extra: Default::default(),
    };

    if !crate::database::validation::validate_record(&record_shard, Some(manifest))
        .errors
        .is_empty()
    {
        return None;
    }

    let record = ParsedJson {
        value: record_shard,
        raw: content.into_bytes(),
        revision,
        read_only: None,
    };
    Some((record, from_shard))
}

fn load_note_records_slice(
    database: &DiscoveredDatabase,
    manifest: &DatabaseManifest,
    notes: &[&DiscoveredNote],
) -> Vec<(ParsedJson<RecordShard>, bool)> {
    notes
        .iter()
        .filter_map(|note| load_note_record(database, manifest, note))
        .collect()
}

fn load_records_with_parallelism(
    database: &DiscoveredDatabase,
    manifest: &DatabaseManifest,
    notes: &[DiscoveredNote],
    allow_parallel: bool,
) -> Result<LoadedRecords, Refusal> {
    const PARALLEL_THRESHOLD: usize = 64;

    let db_notes: Vec<&DiscoveredNote> = notes
        .iter()
        .filter(|n| n.owner_database_id.as_deref() == Some(&manifest.database_id))
        .collect();

    let workers = if allow_parallel && db_notes.len() >= PARALLEL_THRESHOLD {
        std::thread::available_parallelism().map_or(1, |count| count.get().min(4))
    } else {
        1
    };

    let loaded = if workers <= 1 {
        load_note_records_slice(database, manifest, &db_notes)
    } else {
        let chunk = db_notes.len().div_ceil(workers);
        std::thread::scope(|scope| {
            let handles = db_notes
                .chunks(chunk)
                .map(|part| {
                    std::thread::Builder::new()
                        .spawn_scoped(scope, move || {
                            load_note_records_slice(database, manifest, part)
                        })
                        .map_err(|error| {
                            Refusal::new(
                                FailureReason::Failed,
                                format!("Cannot start record loading: {error}"),
                            )
                        })
                })
                .collect::<Result<Vec<_>, _>>()?;
            let mut combined = Vec::with_capacity(db_notes.len());
            for handle in handles {
                let part_records = handle.join().map_err(|_| {
                    Refusal::new(FailureReason::Failed, "Record loading worker failed")
                })?;
                combined.extend(part_records);
            }
            Ok::<_, Refusal>(combined)
        })?
    };

    let mut shard_note_ids = HashSet::new();
    let mut records = Vec::with_capacity(loaded.len());
    for (record, from_shard) in loaded {
        if from_shard {
            shard_note_ids.insert(record.value.note_id.clone());
        }
        records.push(record);
    }

    if manifest.format_version >= 2 {
        return Ok((records, shard_note_ids));
    }

    let seen_note_ids: HashSet<&str> = db_notes
        .iter()
        .filter_map(|note| note.note_id.as_deref())
        .collect();
    let directory = database.container_path.join(".ambd/records");
    if let Ok(entries) = fs::read_dir(directory) {
        let mut paths = entries
            .filter_map(Result::ok)
            .filter_map(|entry| {
                let file_type = entry.file_type().ok()?;
                let path = entry.path();
                (file_type.is_file()
                    && !crate::vault::scan::is_companion_file(&path)
                    && path.extension().and_then(|extension| extension.to_str()) == Some("json"))
                .then_some(path)
            })
            .collect::<Vec<_>>();
        paths.sort();

        for path in paths {
            let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if seen_note_ids.contains(stem) {
                continue;
            }
            let bytes = match fs::read(&path) {
                Ok(bytes) => bytes,
                Err(_) => continue,
            };
            let parsed = match parse_record(&bytes) {
                Ok(parsed) => parsed,
                Err(_) => continue,
            };
            if parsed.value.database_id != manifest.database_id || parsed.value.note_id != stem {
                continue;
            }
            if !crate::database::validation::validate_record(&parsed.value, Some(manifest))
                .errors
                .is_empty()
            {
                continue;
            }
            shard_note_ids.insert(parsed.value.note_id.clone());
            records.push(parsed);
        }
    }

    Ok((records, shard_note_ids))
}
