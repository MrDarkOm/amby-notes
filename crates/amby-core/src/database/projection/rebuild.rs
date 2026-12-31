use super::*;

/// Page cache while a projection is rebuilt, in KiB (128 MiB). The projection tables carry
/// several secondary indexes keyed by property, so a note-ordered insert touches a different
/// part of each index for every property. With SQLite's default 2 MiB cache a wide database
/// keeps evicting those pages, which made 60-property rebuilds grow faster than the data.
const REBUILD_CACHE_KIB: i64 = 128 * 1024;

/// Raises the connection's page cache for one rebuild and restores the previous size on drop.
struct RebuildCache<'a> {
    conn: &'a Connection,
    previous: i64,
}

impl<'a> RebuildCache<'a> {
    fn enlarge(conn: &'a Connection) -> Result<Self, Refusal> {
        let previous: i64 = conn.query_row("PRAGMA cache_size", [], |row| row.get(0))?;
        conn.execute_batch(&format!("PRAGMA cache_size = -{REBUILD_CACHE_KIB}"))?;
        Ok(Self { conn, previous })
    }
}

impl Drop for RebuildCache<'_> {
    fn drop(&mut self) {
        let _ = self
            .conn
            .execute_batch(&format!("PRAGMA cache_size = {}", self.previous));
    }
}

pub(crate) struct PreparedDatabaseProjection {
    discovery: DiscoveryResult,
    manifests: Vec<ParsedJson<DatabaseManifest>>,
    inputs: Vec<DatabaseInput>,
    source_stamp: String,
}

pub(super) fn prepare_projection(
    vault: &Path,
    indexed: Option<&HashMap<String, crate::index::KnownNote>>,
) -> Result<PreparedDatabaseProjection, Refusal> {
    let (discovery, manifests, inputs) = if let Some(indexed) = indexed {
        let discovery = discover_indexed_vault(vault, indexed)?;
        let manifests = read_manifests(&discovery)?;
        let inputs = load_inputs(&discovery, manifests.clone(), &HashSet::new())?;
        if every_member_has_a_record(&discovery, &inputs) {
            (discovery, manifests, inputs)
        } else {
            let discovery = discover_readable_vault(vault)?;
            let manifests = read_manifests(&discovery)?;
            let inputs = load_inputs(&discovery, manifests.clone(), &HashSet::new())?;
            (discovery, manifests, inputs)
        }
    } else {
        let discovery = discover_readable_vault(vault)?;
        let manifests = read_manifests(&discovery)?;
        let inputs = load_inputs(&discovery, manifests.clone(), &HashSet::new())?;
        (discovery, manifests, inputs)
    };
    let source_stamp = database_source_stamp(vault)?;
    Ok(PreparedDatabaseProjection {
        discovery,
        manifests,
        inputs,
        source_stamp,
    })
}

pub(super) fn publish_prepared(
    conn: &Connection,
    prepared: PreparedDatabaseProjection,
) -> Result<ProjectionReport, Refusal> {
    init_schema(conn)?;
    publish_discovery_with_stamp(
        conn,
        None,
        prepared.discovery,
        prepared.manifests,
        Some(prepared.inputs),
        None,
        Some(prepared.source_stamp),
    )
}

pub(super) fn rebuild_projection(
    conn: &Connection,
    vault: &Path,
    changed: Option<&[&str]>,
) -> Result<ProjectionReport, Refusal> {
    init_schema(conn)?;
    let discovery = discover_readable_vault(vault)?;
    let manifests = read_manifests(&discovery)?;
    publish_discovery(conn, vault, discovery, manifests, None, changed)
}

/// The full rebuild of a vault whose index was just compared with the disk.
pub(super) fn rebuild_indexed(
    conn: &Connection,
    vault: &Path,
) -> Result<ProjectionReport, Refusal> {
    init_schema(conn)?;
    let indexed = crate::index::indexed_notes(conn)?;
    let discovery = discover_indexed_vault(vault, &indexed)?;
    let manifests = read_manifests(&discovery)?;
    let inputs = load_inputs(&discovery, manifests.clone(), &HashSet::new())?;
    // The index vouched for these notes, so nobody has seen yet that one cannot be read. Only a
    // full read says why, and keeps what its database had published.
    if !every_member_has_a_record(&discovery, &inputs) {
        return rebuild_projection(conn, vault, None);
    }
    publish_discovery(conn, vault, discovery, manifests, Some(inputs), None)
}

fn every_member_has_a_record(discovery: &DiscoveryResult, inputs: &[DatabaseInput]) -> bool {
    let records: HashMap<&str, HashSet<&str>> = inputs
        .iter()
        .map(|input| {
            let ids = input.records.iter();
            (
                input.database.database_id.as_str(),
                ids.map(|record| record.value.note_id.as_str()).collect(),
            )
        })
        .collect();
    discovery.notes.iter().all(|note| {
        let (Some(owner), Some(id)) = (&note.owner_database_id, &note.note_id) else {
            return true;
        };
        records
            .get(owner.as_str())
            .is_none_or(|ids| ids.contains(id.as_str()))
    })
}

fn publish_discovery(
    conn: &Connection,
    vault: &Path,
    discovery: DiscoveryResult,
    manifests: Vec<ParsedJson<DatabaseManifest>>,
    loaded: Option<Vec<DatabaseInput>>,
    changed: Option<&[&str]>,
) -> Result<ProjectionReport, Refusal> {
    publish_discovery_with_stamp(
        conn,
        Some(vault),
        discovery,
        manifests,
        loaded,
        changed,
        None,
    )
}

fn publish_discovery_with_stamp(
    conn: &Connection,
    vault: Option<&Path>,
    discovery: DiscoveryResult,
    manifests: Vec<ParsedJson<DatabaseManifest>>,
    loaded: Option<Vec<DatabaseInput>>,
    changed: Option<&[&str]>,
    precomputed_stamp: Option<String>,
) -> Result<ProjectionReport, Refusal> {
    // An error freezes only the database whose container holds the faulty file.
    // Errors outside every database container (an unreadable note elsewhere in
    // the vault) never block publishing: they are still stored as diagnostics.
    let frozen = frozen_database_ids(conn, &discovery)?;
    let stored = stored_database_ids(conn)?;
    let kept = match changed {
        Some(changed) => {
            scoped_kept_databases(conn, &discovery, &manifests, &frozen, &stored, changed)?
        }
        None => HashSet::new(),
    };
    let inputs = match loaded {
        Some(inputs) => inputs,
        None => load_inputs(&discovery, manifests, &kept)?,
    };
    let preserved: HashSet<String> = frozen.intersection(&stored).cloned().collect();
    let published = preserved.is_empty()
        || inputs
            .iter()
            .any(|input| !preserved.contains(&input.manifest.value.database_id));

    if !published {
        let epoch = metadata_value(conn, "database_projection_epoch")?
            .unwrap_or_else(|| Ulid::generate().to_string());
        let seq = metadata_value(conn, "database_projection_seq")?
            .and_then(|value| value.parse::<u64>().ok())
            .unwrap_or(0);
        let tx = conn.unchecked_transaction()?;
        replace_diagnostics(&tx, &discovery.diagnostics)?;
        set_metadata(&tx, "database_projection_status", STALE_READ_ONLY)?;
        tx.commit()?;
        return Ok(ProjectionReport {
            published: false,
            state: STALE_READ_ONLY.to_owned(),
            epoch,
            seq,
            diagnostics: discovery.diagnostics.len(),
        });
    }

    let scoped = !kept.is_empty();
    let epoch = if scoped {
        metadata_value(conn, "database_projection_epoch")?
            .unwrap_or_else(|| Ulid::generate().to_string())
    } else {
        Ulid::generate().to_string()
    };
    let seq = if scoped {
        metadata_value(conn, "database_projection_seq")?
            .and_then(|value| value.parse::<u64>().ok())
            .unwrap_or(0)
            .saturating_add(1)
    } else {
        0
    };
    let source_stamp = match precomputed_stamp {
        Some(stamp) => stamp,
        None => database_source_stamp(
            vault.expect("vault path is required when source stamp was not precomputed"),
        )?,
    };
    // `state` is what databases that are not frozen get; the vault-wide status
    // is stale as soon as any database is frozen.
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
    // Declared before the transaction so the cache size is restored after it ends.
    let _cache = RebuildCache::enlarge(conn)?;
    let tx = conn.unchecked_transaction()?;
    replace_projection(&tx, &discovery, &inputs, state, &frozen, &preserved, &kept)?;
    set_metadata(&tx, "database_projection_epoch", &epoch)?;
    set_metadata(&tx, "database_projection_seq", &seq.to_string())?;
    set_metadata(&tx, "database_projection_status", overall)?;
    set_metadata(&tx, "database_projection_source_stamp", &source_stamp)?;
    set_metadata(&tx, "database_projection_rules", PROJECTION_RULES)?;
    tx.commit()?;

    Ok(ProjectionReport {
        published: true,
        state: overall.to_owned(),
        epoch,
        seq,
        diagnostics: conn.query_row("SELECT COUNT(*) FROM db_diagnostics", [], |row| row.get(0))?,
    })
}

/// The databases a scoped rebuild leaves as published: everything outside the relation
/// closure of `changed`. Empty means "rebuild everything".
pub(super) fn scoped_kept_databases(
    conn: &Connection,
    discovery: &DiscoveryResult,
    manifests: &[ParsedJson<DatabaseManifest>],
    frozen: &HashSet<String>,
    stored: &HashSet<String>,
    changed: &[&str],
) -> Result<HashSet<String>, Refusal> {
    let discovered: HashSet<String> = discovery
        .databases
        .iter()
        .map(|database| database.database_id.clone())
        .collect();
    if !frozen.is_empty()
        || *stored != discovered
        || changed.iter().any(|id| !discovered.contains(*id))
        || metadata_value(conn, "database_projection_epoch")?.is_none()
    {
        return Ok(HashSet::new());
    }

    // Databases are tied by relations (either direction, in the files now and in the
    // projection before: a removed relation still left rows behind) and by nesting.
    let mut ties: HashMap<String, HashSet<String>> = HashMap::new();
    let mut tie = |left: &str, right: &str| {
        ties.entry(left.to_owned())
            .or_default()
            .insert(right.to_owned());
        ties.entry(right.to_owned())
            .or_default()
            .insert(left.to_owned());
    };
    for manifest in manifests {
        for property in &manifest.value.properties {
            if let PropertyDefinition::Relation(fields) = property {
                tie(
                    &manifest.value.database_id,
                    &fields.config.target_database_id,
                );
            }
        }
    }
    let mut statement = conn.prepare(
        "SELECT database_id, config_json FROM db_properties WHERE property_type = 'relation'",
    )?;
    let stored_relations = statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    drop(statement);
    for (database_id, config) in stored_relations {
        let target = serde_json::from_str::<Value>(&config)
            .ok()
            .and_then(|config| config.get("targetDatabaseId")?.as_str().map(str::to_owned));
        match target {
            Some(target) => tie(&database_id, &target),
            // A relation the projection cannot read: do not guess.
            None => return Ok(HashSet::new()),
        }
    }
    for outer in &discovery.databases {
        for inner in &discovery.databases {
            if outer.database_id != inner.database_id
                && path_in_container(
                    &inner.relative_container_path,
                    &outer.relative_container_path,
                )
            {
                tie(&outer.database_id, &inner.database_id);
            }
        }
    }

    let mut targets: HashSet<String> = changed.iter().map(|id| (*id).to_owned()).collect();
    let mut queue: Vec<String> = targets.iter().cloned().collect();
    while let Some(current) = queue.pop() {
        for next in ties.get(&current).into_iter().flatten() {
            if targets.insert(next.clone()) {
                queue.push(next.clone());
            }
        }
    }
    let kept: HashSet<String> = discovered.difference(&targets).cloned().collect();

    // A kept database must still be exactly what was published: same manifest, healthy,
    // same members. Otherwise its files moved on and only a full rebuild is correct.
    for database in discovery
        .databases
        .iter()
        .filter(|database| kept.contains(&database.database_id))
    {
        let published: Option<(String, String)> = conn
            .query_row(
                "SELECT manifest_revision, projection_state FROM db_databases WHERE database_id = ?1",
                [&database.database_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        let unchanged = published
            .as_ref()
            .is_some_and(|(revision, state)| *revision == database.revision && state == HEALTHY);
        if database.read_only || !unchanged {
            return Ok(HashSet::new());
        }
        let mut statement =
            conn.prepare("SELECT note_id FROM db_members WHERE database_id = ?1")?;
        let members = statement
            .query_map([&database.database_id], |row| row.get::<_, String>(0))?
            .collect::<Result<HashSet<_>, _>>()?;
        drop(statement);
        let mut expected = HashSet::new();
        for note in discovery
            .notes
            .iter()
            .filter(|note| note.owner_database_id.as_deref() == Some(database.database_id.as_str()))
        {
            if let Some(note_id) = note.note_id.as_deref() {
                let known: bool = conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM notes WHERE id = ?1)",
                    [note_id],
                    |row| row.get(0),
                )?;
                if known {
                    expected.insert(note_id.to_owned());
                }
            }
        }
        if members != expected {
            return Ok(HashSet::new());
        }
    }
    Ok(kept)
}

pub(super) fn stored_database_ids(conn: &Connection) -> Result<HashSet<String>, Refusal> {
    let mut statement = conn.prepare("SELECT database_id FROM db_databases")?;
    let ids = statement
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<Result<HashSet<_>, _>>()?;
    Ok(ids)
}

/// Databases whose container holds an error-level diagnostic. A diagnostic is
/// attributed to the deepest known container (discovered now or published
/// before) that contains its path; one outside every container freezes nothing.
pub(super) fn frozen_database_ids(
    conn: &Connection,
    discovery: &DiscoveryResult,
) -> Result<HashSet<String>, Refusal> {
    let mut containers: Vec<(String, String)> = discovery
        .databases
        .iter()
        .map(|database| {
            (
                database.relative_container_path.clone(),
                database.database_id.clone(),
            )
        })
        .collect();
    let mut statement = conn.prepare("SELECT container_path, database_id FROM db_databases")?;
    let stored = statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    drop(statement);
    containers.extend(stored);

    let mut frozen = HashSet::new();
    for diagnostic in discovery
        .diagnostics
        .iter()
        .filter(|diagnostic| diagnostic.severity == DiagnosticSeverity::Error)
    {
        if diagnostic.code == DiagnosticCode::UnreadableFolder {
            // The databases inside are unknown now, not gone: they keep what they had published.
            frozen.extend(
                containers
                    .iter()
                    .filter(|(container, _)| path_in_container(container, &diagnostic.path))
                    .map(|(_, database_id)| database_id.clone()),
            );
        }
        let owner = containers
            .iter()
            .filter(|(container, _)| path_in_container(&diagnostic.path, container))
            .max_by_key(|(container, _)| container.len());
        if let Some((_, database_id)) = owner {
            frozen.insert(database_id.clone());
        }
    }
    Ok(frozen)
}

pub(super) fn path_in_container(path: &str, container: &str) -> bool {
    let container = container.trim_end_matches('/');
    container.is_empty()
        || container == "."
        || path == container
        || path
            .strip_prefix(container)
            .is_some_and(|rest| rest.starts_with('/'))
}
