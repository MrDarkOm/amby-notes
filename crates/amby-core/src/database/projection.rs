//! Rebuildable SQLite projection for discovered database files.
//!
//! All filesystem reads and JSON parsing happen before the publish transaction.
//! The transaction only replaces the db_* projection, so a durable-file error
//! cannot turn into a destructive source-file write or a partial SQLite view.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::Path;
use std::time::UNIX_EPOCH;

use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::Value;
use ulid::Ulid;

use super::discovery::{
    discover_vault, DiagnosticCode, DiagnosticSeverity, DiscoveredDatabase, DiscoveredNote,
    DiscoveryDiagnostic, DiscoveryResult,
};
use super::format::{
    parse_manifest, parse_record, parse_template, parse_view, raw_revision, view_bytes,
    DatabaseManifest, FileValue, ParsedJson, PropertyDefinition, PropertyValue, RecordShard,
};
use super::validation::canonical_decimal;
use crate::frontmatter;
use crate::index::schema::init_schema;

const HEALTHY: &str = "healthy";
const STALE_READ_ONLY: &str = "staleReadOnly";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProjectionReport {
    pub published: bool,
    pub state: String,
    pub epoch: String,
    pub seq: u64,
    pub diagnostics: usize,
}

#[derive(Default)]
pub struct RelationProjectionReport {
    pub projection: Option<ProjectionReport>,
    pub warnings: Vec<String>,
}

/// Refresh every successfully written side of a relation, including removed
/// targets. Durable writes have already succeeded; projection failures are
/// reported separately and must not turn into another source-file mutation.
pub fn update_relation_values_incremental(
    conn: &Connection,
    vault: &Path,
    affected_notes: &[super::mutations::DatabaseAffectedNote],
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

struct DatabaseInput {
    database: DiscoveredDatabase,
    manifest: ParsedJson<DatabaseManifest>,
    records: Vec<ParsedJson<RecordShard>>,
}

#[derive(Default)]
struct TypedValueColumns {
    text_value: Option<String>,
    text_sort_key: Option<Vec<u8>>,
    decimal_value: Option<String>,
    decimal_sort_key: Option<Vec<u8>>,
    bool_value: Option<i64>,
    date_start: Option<String>,
    date_end: Option<String>,
    date_start_key: Option<i64>,
    date_end_key: Option<i64>,
    date_precision: Option<String>,
    option_id: Option<String>,
}

/// Rebuild all database tables from the current durable filesystem snapshot.
/// A watcher can report a database change before its Markdown index update is consumed.
/// Reconcile pending paths first so newly arrived notes can become database members.
pub fn rebuild_after_pending_index(
    active: &crate::vault_context::ActiveVault,
) -> Result<ProjectionReport, String> {
    active.refresh_pending_index()?;
    rebuild_database_projection(&active.connection, &active.root)
}

pub fn rebuild_database_projection(
    conn: &Connection,
    vault: &Path,
) -> Result<ProjectionReport, String> {
    rebuild_projection(conn, vault, None)
}

/// Rebuild only the databases in `changed` and the databases tied to them by relations
/// (a rollup reads the related database), keeping every other database's published rows.
/// Whenever that cannot be proven safe (a frozen database, a database added or removed, a
/// kept database that no longer matches its files) it is a full rebuild, so the result
/// never differs from `rebuild_database_projection`. The projection epoch is kept and the
/// sequence advances, as for any incremental refresh.
pub fn rebuild_database_projection_scoped(
    conn: &Connection,
    vault: &Path,
    changed: &[&str],
) -> Result<ProjectionReport, String> {
    rebuild_projection(conn, vault, Some(changed))
}

fn rebuild_projection(
    conn: &Connection,
    vault: &Path,
    changed: Option<&[&str]>,
) -> Result<ProjectionReport, String> {
    init_schema(conn)?;
    let discovery = discover_vault(vault)?;
    let manifests = read_manifests(&discovery)?;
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
    let inputs = load_inputs(&discovery, manifests, &kept)?;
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
        let tx = conn
            .unchecked_transaction()
            .map_err(|error| error.to_string())?;
        replace_diagnostics(&tx, &discovery.diagnostics)?;
        set_metadata(&tx, "database_projection_status", STALE_READ_ONLY)?;
        tx.commit().map_err(|error| error.to_string())?;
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
    let source_stamp = database_source_stamp(vault)?;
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
    let tx = conn
        .unchecked_transaction()
        .map_err(|error| error.to_string())?;
    replace_projection(&tx, &discovery, &inputs, state, &frozen, &preserved, &kept)?;
    set_metadata(&tx, "database_projection_epoch", &epoch)?;
    set_metadata(&tx, "database_projection_seq", &seq.to_string())?;
    set_metadata(&tx, "database_projection_status", overall)?;
    set_metadata(&tx, "database_projection_source_stamp", &source_stamp)?;
    set_metadata(&tx, "database_projection_rules", PROJECTION_RULES)?;
    tx.commit().map_err(|error| error.to_string())?;

    Ok(ProjectionReport {
        published: true,
        state: overall.to_owned(),
        epoch,
        seq,
        diagnostics: conn
            .query_row("SELECT COUNT(*) FROM db_diagnostics", [], |row| row.get(0))
            .map_err(|error| error.to_string())?,
    })
}

/// The databases a scoped rebuild leaves as published: everything outside the relation
/// closure of `changed`. Empty means "rebuild everything".
fn scoped_kept_databases(
    conn: &Connection,
    discovery: &DiscoveryResult,
    manifests: &[ParsedJson<DatabaseManifest>],
    frozen: &HashSet<String>,
    stored: &HashSet<String>,
    changed: &[&str],
) -> Result<HashSet<String>, String> {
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
    let mut statement = conn
        .prepare(
            "SELECT database_id, config_json FROM db_properties WHERE property_type = 'relation'",
        )
        .map_err(|error| error.to_string())?;
    let stored_relations = statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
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
            .optional()
            .map_err(|error| error.to_string())?;
        let unchanged = published
            .as_ref()
            .is_some_and(|(revision, state)| *revision == database.revision && state == HEALTHY);
        if database.read_only || !unchanged {
            return Ok(HashSet::new());
        }
        let mut statement = conn
            .prepare("SELECT note_id FROM db_members WHERE database_id = ?1")
            .map_err(|error| error.to_string())?;
        let members = statement
            .query_map([&database.database_id], |row| row.get::<_, String>(0))
            .map_err(|error| error.to_string())?
            .collect::<Result<HashSet<_>, _>>()
            .map_err(|error| error.to_string())?;
        drop(statement);
        let mut expected = HashSet::new();
        for note in discovery
            .notes
            .iter()
            .filter(|note| note.owner_database_id.as_deref() == Some(database.database_id.as_str()))
        {
            if let Some(note_id) = note.note_id.as_deref() {
                let known: bool = conn
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM notes WHERE id = ?1)",
                        [note_id],
                        |row| row.get(0),
                    )
                    .map_err(|error| error.to_string())?;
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

fn stored_database_ids(conn: &Connection) -> Result<HashSet<String>, String> {
    let mut statement = conn
        .prepare("SELECT database_id FROM db_databases")
        .map_err(|error| error.to_string())?;
    let ids = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|error| error.to_string())?
        .collect::<Result<HashSet<_>, _>>()
        .map_err(|error| error.to_string())?;
    Ok(ids)
}

/// Databases whose container holds an error-level diagnostic. A diagnostic is
/// attributed to the deepest known container (discovered now or published
/// before) that contains its path; one outside every container freezes nothing.
fn frozen_database_ids(
    conn: &Connection,
    discovery: &DiscoveryResult,
) -> Result<HashSet<String>, String> {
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
    let mut statement = conn
        .prepare("SELECT container_path, database_id FROM db_databases")
        .map_err(|error| error.to_string())?;
    let stored = statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    drop(statement);
    containers.extend(stored);

    let mut frozen = HashSet::new();
    for diagnostic in discovery
        .diagnostics
        .iter()
        .filter(|diagnostic| diagnostic.severity == DiagnosticSeverity::Error)
    {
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

fn path_in_container(path: &str, container: &str) -> bool {
    let container = container.trim_end_matches('/');
    container.is_empty()
        || container == "."
        || path == container
        || path
            .strip_prefix(container)
            .is_some_and(|rest| rest.starts_with('/'))
}

/// The reading rules the cached projection was derived under. Bump it when a rule changes how a
/// stored value is read, so an older cache is rebuilt once. 2: a Status without a value reads as
/// its default option.
const PROJECTION_RULES: &str = "2";

/// Return a previously published projection without touching the vault.
///
/// The projection is durable derived state. Reusing a healthy snapshot avoids
/// reparsing every record on reopen; a metadata-only source stamp catches
/// database files changed while the application was closed.
pub fn cached_projection_version(
    conn: &Connection,
    vault: &Path,
) -> Result<Option<super::model::ProjectionVersion>, String> {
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
    Ok(Some(super::model::ProjectionVersion { epoch, seq }))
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
    let manifest_path = super::discovery::manifest_path_for_container(&container);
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
        let note_path = super::mutations::resolve_note_path_for_id_hinted(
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
                                super::format::resolve_property_yaml_value(&mapping, property)
                            {
                                if let Some(prop_val) =
                                    super::format::frontmatter_value_to_property_value(
                                        yaml_val, property,
                                    )
                                {
                                    if super::validation::is_valid_assignment(&prop_val, property) {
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
                    super::format::apply_status_defaults(&mut values, &manifest.value.properties);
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
    super::formula::compute_formulas_for_notes(&tx, database_id, note_ids, &manifest.value)?;
    super::formula::compute_rollups_for_notes(&tx, database_id, note_ids, &manifest.value)?;
    super::formula::refresh_dependent_rollups(&tx, vault, note_ids)?;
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
    let manifest_path = super::discovery::manifest_path_for_container(&container);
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

fn projection_report(conn: &Connection) -> Result<ProjectionReport, String> {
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

fn insert_incremental_value(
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

fn read_manifests(
    discovery: &DiscoveryResult,
) -> Result<Vec<ParsedJson<DatabaseManifest>>, String> {
    discovery
        .databases
        .iter()
        .map(|database| {
            let bytes = fs::read(&database.manifest_path).map_err(|error| error.to_string())?;
            parse_manifest(&bytes).map_err(|error| error.to_string())
        })
        .collect()
}

/// Inputs for every discovered database except `kept`, whose records are not read at all.
fn load_inputs(
    discovery: &DiscoveryResult,
    manifests: Vec<ParsedJson<DatabaseManifest>>,
    kept: &HashSet<String>,
) -> Result<Vec<DatabaseInput>, String> {
    let mut inputs = Vec::new();
    for (database, manifest) in discovery.databases.iter().zip(manifests) {
        if kept.contains(&database.database_id) {
            continue;
        }
        let records = load_records(database, &manifest.value, &discovery.notes)?;
        inputs.push(DatabaseInput {
            database: database.clone(),
            manifest,
            records,
        });
    }
    Ok(inputs)
}

fn load_records(
    database: &DiscoveredDatabase,
    manifest: &DatabaseManifest,
    notes: &[DiscoveredNote],
) -> Result<Vec<ParsedJson<RecordShard>>, String> {
    let mut records = Vec::new();
    let mut seen_note_ids = HashSet::new();

    for note in notes
        .iter()
        .filter(|n| n.owner_database_id.as_deref() == Some(&manifest.database_id))
    {
        let Some(note_id) = note.note_id.as_deref() else {
            continue;
        };
        seen_note_ids.insert(note_id.to_string());
        let Ok(bytes) = fs::read(&note.path) else {
            continue;
        };
        let revision = raw_revision(&bytes);
        let Ok(content) = String::from_utf8(bytes.clone()) else {
            continue;
        };

        let mut values = BTreeMap::new();
        if let Ok(Some(mapping)) = frontmatter::frontmatter_yaml_mapping(&content) {
            for property in &manifest.properties {
                let Some(prop_id) = property.id() else {
                    continue;
                };
                if let Some(yaml_val) =
                    super::format::resolve_property_yaml_value(&mapping, property)
                {
                    if let Some(prop_val) =
                        super::format::frontmatter_value_to_property_value(yaml_val, property)
                    {
                        if super::validation::is_valid_assignment(&prop_val, property) {
                            values.insert(prop_id.to_string(), prop_val);
                        }
                    }
                }
            }
        }

        let mut yaml_sync_bases = BTreeMap::new();
        let legacy_record_path = database
            .container_path
            .join(".ambd/records")
            .join(format!("{note_id}.json"));
        if manifest.format_version < 2 && legacy_record_path.is_file() {
            if let Ok(shard_bytes) = fs::read(&legacy_record_path) {
                if let Ok(parsed_shard) = parse_record(&shard_bytes) {
                    if parsed_shard.value.database_id == manifest.database_id
                        && parsed_shard.value.note_id == note_id
                    {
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

        // A Status without a value reads as its default; the note is not touched.
        super::format::apply_status_defaults(&mut values, &manifest.properties);
        let record_shard = RecordShard {
            format: "amby-database-record".to_string(),
            format_version: 1,
            database_id: manifest.database_id.clone(),
            note_id: note_id.to_string(),
            values,
            yaml_sync_bases,
            extra: Default::default(),
        };

        if !super::validation::validate_record(&record_shard, Some(manifest))
            .errors
            .is_empty()
        {
            continue;
        }

        records.push(ParsedJson {
            value: record_shard,
            raw: bytes,
            revision,
            read_only: None,
        });
    }

    if manifest.format_version >= 2 {
        return Ok(records);
    }
    let directory = database.container_path.join(".ambd/records");
    if let Ok(entries) = fs::read_dir(directory) {
        let mut paths = entries
            .filter_map(Result::ok)
            .filter_map(|entry| {
                let file_type = entry.file_type().ok()?;
                let path = entry.path();
                (file_type.is_file()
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
            if !super::validation::validate_record(&parsed.value, Some(manifest))
                .errors
                .is_empty()
            {
                continue;
            }
            records.push(parsed);
        }
    }

    Ok(records)
}

fn replace_projection(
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
    if skipped.is_empty() {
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
                super::formula::compute_formulas_for_notes(
                    tx,
                    &input.manifest.value.database_id,
                    &member_note_ids,
                    &input.manifest.value,
                )?;
            } else {
                super::formula::compute_rollups_for_notes(
                    tx,
                    &input.manifest.value.database_id,
                    &member_note_ids,
                    &input.manifest.value,
                )?;
            }
        }
    }
    append_yaml_conflict_diagnostics(tx, kept)?;
    Ok(())
}

fn evict_preserved_note(tx: &Transaction<'_>, note_id: &str) -> Result<(), String> {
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

fn insert_yaml_conflicts(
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
            super::yaml_sync::is_yaml_sync_supported(property.kind()).then_some((property, binding))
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
            .map(super::yaml_sync::property_value_json)
            .transpose()?
            .unwrap_or(serde_json::Value::Null);
        let base_json = super::yaml_sync::base_json(
            record
                .value
                .yaml_sync_bases
                .get(property.id().unwrap_or_default()),
        )?;
        let yaml_json = match mapping.get(serde_yaml::Value::String(binding.key.clone())) {
            Some(value) => match super::yaml_sync::property_value_from_yaml(property, value) {
                Ok(value) => super::yaml_sync::property_value_json(&value)?,
                Err(error) => serde_json::json!({ "error": error }),
            },
            None => serde_json::Value::Null,
        };
        if matches!(
            super::yaml_sync::resolve_three_way(&base_json, &shard_json, &yaml_json),
            super::yaml_sync::YamlSyncResolution::Conflict { .. }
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

fn insert_yaml_conflict(
    tx: &Transaction<'_>,
    input: &DatabaseInput,
    record: &ParsedJson<RecordShard>,
    property: &super::format::PropertyDefinition,
    yaml_key: &str,
    yaml_json: serde_json::Value,
    note_revision: &str,
) -> Result<(), String> {
    let property_id = property.id().unwrap_or_default();
    let shard_json = record
        .value
        .values
        .get(property_id)
        .map(super::yaml_sync::property_value_json)
        .transpose()?
        .unwrap_or(serde_json::Value::Null);
    let base_json = super::yaml_sync::base_json(record.value.yaml_sync_bases.get(property_id))?;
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

fn append_yaml_conflict_diagnostics(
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

fn insert_database(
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

fn relative_path_from_container(database: &DiscoveredDatabase, path: &Path) -> String {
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

fn insert_properties(tx: &Transaction<'_>, input: &DatabaseInput) -> Result<(), String> {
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

fn insert_options(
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

fn insert_member(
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

fn insert_views_and_templates(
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

fn insert_view(
    tx: &Transaction<'_>,
    database_id: &str,
    position: usize,
    view: &ParsedJson<super::format::DatabaseViewFile>,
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

fn insert_template(
    tx: &Transaction<'_>,
    database_id: &str,
    position: usize,
    template: &ParsedJson<super::format::DatabaseTemplateFile>,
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

fn insert_record_values(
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
        tx.execute(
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
            tx.execute(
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

fn insert_value_children(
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
                tx.execute(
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
                tx.execute(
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

fn insert_file_value(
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

fn typed_columns(value: &PropertyValue) -> TypedValueColumns {
    match value {
        PropertyValue::Text { value, .. } | PropertyValue::Url { value, .. } => TypedValueColumns {
            text_value: Some(value.clone()),
            text_sort_key: Some(text_sort_key(value)),
            ..Default::default()
        },
        PropertyValue::Number { decimal, .. } => TypedValueColumns {
            decimal_value: Some(decimal.clone()),
            decimal_sort_key: decimal_sort_key(decimal),
            ..Default::default()
        },
        PropertyValue::Checkbox { checked, .. } => TypedValueColumns {
            bool_value: Some(*checked as i64),
            ..Default::default()
        },
        PropertyValue::Date { start, end, .. } => {
            let (start_key, precision) = date_key(start);
            let end_key = end.as_deref().and_then(|end| date_key(end).0);
            TypedValueColumns {
                date_start: Some(start.clone()),
                date_end: end.clone(),
                date_start_key: start_key,
                date_end_key: end_key,
                date_precision: precision.map(str::to_owned),
                ..Default::default()
            }
        }
        PropertyValue::Select { option_id, .. } | PropertyValue::Status { option_id, .. } => {
            TypedValueColumns {
                option_id: Some(option_id.clone()),
                ..Default::default()
            }
        }
        _ => Default::default(),
    }
}

fn searchable_text(value: &PropertyValue) -> String {
    match value {
        PropertyValue::Text { value, .. } | PropertyValue::Url { value, .. } => value.clone(),
        PropertyValue::Select { option_id, .. } | PropertyValue::Status { option_id, .. } => {
            option_id.clone()
        }
        PropertyValue::MultiSelect { option_ids, .. } => option_ids.join(" "),
        _ => String::new(),
    }
}

pub(crate) fn text_sort_key(value: &str) -> Vec<u8> {
    value.to_lowercase().into_bytes()
}

pub(crate) fn decimal_sort_key(value: &str) -> Option<Vec<u8>> {
    let canonical = canonical_decimal(value).ok()?;
    if canonical == "0" {
        return Some(vec![0x80]);
    }
    let negative = canonical.starts_with('-');
    let unsigned = canonical.strip_prefix('-').unwrap_or(&canonical);
    let (whole, fraction) = unsigned.split_once('.').unwrap_or((unsigned, ""));
    let mut digits = format!("{whole}{fraction}");
    let leading = digits.bytes().take_while(|byte| *byte == b'0').count();
    digits.drain(..leading);
    let position = i64::try_from(whole.len())
        .ok()?
        .checked_sub(i64::try_from(leading).ok()?)?;
    let mut key = Vec::with_capacity(1 + 8 + digits.len());
    key.push(if negative { 0x01 } else { 0x81 });
    let sortable_position = (position ^ i64::MIN).to_be_bytes();
    if negative {
        key.extend(sortable_position.map(|byte| !byte));
        key.extend(digits.bytes().map(|byte| !byte));
        // Reverse prefix ordering too: -1.23 must precede -1.2.
        key.push(0xff);
    } else {
        key.extend(sortable_position);
        key.extend(digits.bytes());
    }
    Some(key)
}

pub(crate) fn date_key(value: &str) -> (Option<i64>, Option<&'static str>) {
    if value.len() == 10
        && value.as_bytes().get(4) == Some(&b'-')
        && value.as_bytes().get(7) == Some(&b'-')
    {
        let year = parse_digits(value, 0, 4);
        let month = parse_digits(value, 5, 2);
        let day = parse_digits(value, 8, 2);
        return match (year, month, day) {
            (Some(year), Some(month), Some(day)) => {
                (days_from_civil(year, month, day), Some("date"))
            }
            _ => (None, None),
        };
    }
    let bytes = value.as_bytes();
    if bytes.len() < 20
        || bytes.get(10) != Some(&b'T')
        || bytes.get(13) != Some(&b':')
        || bytes.get(16) != Some(&b':')
    {
        return (None, None);
    }
    let (year, month, day, hour, minute, second) = (
        parse_digits(value, 0, 4),
        parse_digits(value, 5, 2),
        parse_digits(value, 8, 2),
        parse_digits(value, 11, 2),
        parse_digits(value, 14, 2),
        parse_digits(value, 17, 2),
    );
    let (Some(year), Some(month), Some(day), Some(hour), Some(minute), Some(second)) =
        (year, month, day, hour, minute, second)
    else {
        return (None, None);
    };
    let timezone_start = value
        .find('Z')
        .or_else(|| value.rfind('+'))
        .or_else(|| value.rfind('-').filter(|index| *index > 10));
    let Some(timezone_start) = timezone_start else {
        return (None, None);
    };
    let offset = &value[timezone_start..];
    let offset_minutes = if offset == "Z" {
        0
    } else if offset.len() == 6 && offset.as_bytes().get(3) == Some(&b':') {
        let Some(hours) = parse_digits(offset, 1, 2) else {
            return (None, None);
        };
        let Some(minutes) = parse_digits(offset, 4, 2) else {
            return (None, None);
        };
        let sign = if offset.starts_with('-') { -1 } else { 1 };
        sign * (hours * 60 + minutes)
    } else {
        return (None, None);
    };
    let Some(days) = days_from_civil(year, month, day) else {
        return (None, None);
    };
    let Some(seconds) = days
        .checked_mul(86_400)
        .and_then(|seconds| seconds.checked_add(hour * 3_600 + minute * 60 + second))
        .and_then(|seconds| seconds.checked_sub(offset_minutes * 60))
    else {
        return (None, None);
    };
    (Some(seconds), Some("instant"))
}

fn parse_digits(value: &str, start: usize, length: usize) -> Option<i64> {
    let bytes = value.as_bytes().get(start..start + length)?;
    bytes.iter().all(u8::is_ascii_digit).then(|| {
        bytes
            .iter()
            .fold(0_i64, |total, byte| total * 10 + i64::from(byte - b'0'))
    })
}

fn days_from_civil(year: i64, month: i64, day: i64) -> Option<i64> {
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let year = year - i64::from(month <= 2);
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let year_of_era = year - era * 400;
    let month_from_march = month + if month > 2 { -3 } else { 9 };
    let day_of_year = (153 * month_from_march + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    Some(era * 146_097 + day_of_era - 719_468)
}

fn note_exists(tx: &Transaction<'_>, note_id: &str) -> Result<bool, String> {
    tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM notes WHERE id = ?1)",
        [note_id],
        |row| row.get(0),
    )
    .map_err(|error| error.to_string())
}

fn replace_diagnostics(
    tx: &Transaction<'_>,
    diagnostics: &[DiscoveryDiagnostic],
) -> Result<(), String> {
    tx.execute("DELETE FROM db_diagnostics", [])
        .map_err(|error| error.to_string())?;
    insert_diagnostics(tx, diagnostics)
}

/// Like `replace_diagnostics`, but a kept database's own diagnostics (computed failures,
/// YAML conflicts) stay: only vault-wide ones and those of rebuilt databases are replaced.
fn replace_scoped_diagnostics(
    tx: &Transaction<'_>,
    diagnostics: &[DiscoveryDiagnostic],
    kept: &HashSet<String>,
) -> Result<(), String> {
    let kept_ids = serde_json::to_string(&kept.iter().collect::<Vec<_>>())
        .map_err(|error| error.to_string())?;
    tx.execute(
        "DELETE FROM db_diagnostics WHERE scope_kind = 'vault' \
         OR scope_key NOT IN (SELECT value FROM json_each(?1))",
        [kept_ids],
    )
    .map_err(|error| error.to_string())?;
    insert_diagnostics(tx, diagnostics)
}

fn insert_diagnostics(
    tx: &Transaction<'_>,
    diagnostics: &[DiscoveryDiagnostic],
) -> Result<(), String> {
    for diagnostic in diagnostics {
        tx.execute(
            "INSERT INTO db_diagnostics (diagnostic_id, scope_kind, scope_key, code, severity, details_json, first_seen_at, last_seen_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, strftime('%s','now'), strftime('%s','now'))",
            params![
                Ulid::generate().to_string(),
                "vault",
                diagnostic.path,
                diagnostic_code(diagnostic.code),
                diagnostic_severity(diagnostic.severity),
                serde_json::json!({
                    "path": diagnostic.path,
                    "message": diagnostic.message,
                })
                .to_string(),
            ],
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn diagnostic_code(code: DiagnosticCode) -> &'static str {
    match code {
        DiagnosticCode::BrokenManifest => "brokenManifest",
        DiagnosticCode::UnsupportedManifest => "unsupportedManifest",
        DiagnosticCode::InvalidManifest => "invalidManifest",
        DiagnosticCode::DuplicateDatabaseId => "duplicateDatabaseId",
        DiagnosticCode::DuplicateDatabaseTitle => "duplicateDatabaseTitle",
        DiagnosticCode::BrokenNote => "brokenNote",
        DiagnosticCode::InvalidNoteId => "invalidNoteId",
        DiagnosticCode::DuplicateNoteId => "duplicateNoteId",
        DiagnosticCode::DuplicateNoteTitle => "duplicateNoteTitle",
        DiagnosticCode::BrokenShard => "brokenShard",
        DiagnosticCode::OrphanShard => "orphanShard",
        DiagnosticCode::MissingShard => "missingShard",
        DiagnosticCode::DatabaseIdMismatch => "databaseIdMismatch",
        DiagnosticCode::InvalidShardFilename => "invalidShardFilename",
        DiagnosticCode::SymlinkEscape => "symlinkEscape",
        DiagnosticCode::NestedBoundary => "nestedBoundary",
    }
}

fn diagnostic_severity(severity: DiagnosticSeverity) -> &'static str {
    match severity {
        DiagnosticSeverity::Warning => "warning",
        DiagnosticSeverity::Error => "error",
    }
}

fn set_metadata(tx: &Transaction<'_>, key: &str, value: &str) -> Result<(), String> {
    tx.execute(
        "INSERT INTO index_metadata (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

fn metadata_value(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    conn.query_row(
        "SELECT value FROM index_metadata WHERE key = ?1",
        [key],
        |row| row.get(0),
    )
    .optional()
    .map_err(|error| error.to_string())
}

fn database_source_stamp(vault: &Path) -> Result<String, String> {
    let mut files = Vec::new();
    let mut walker = walkdir::WalkDir::new(vault).follow_links(false).into_iter();
    while let Some(entry) = walker.next() {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        if entry.file_type().is_dir() {
            if path.components().any(|component| {
                component
                    .as_os_str()
                    .to_str()
                    .is_some_and(crate::vault::scan::is_reserved_directory)
            }) {
                walker.skip_current_dir();
            }
            continue;
        }
        let relative = path
            .strip_prefix(vault)
            .map_err(|error| error.to_string())?;
        let components = relative.components().collect::<Vec<_>>();
        if components.iter().any(|component| {
            component
                .as_os_str()
                .to_str()
                .is_some_and(crate::vault::scan::is_reserved_directory)
        }) {
            continue;
        }
        let is_manifest = super::discovery::is_manifest_file_candidate(path);
        let is_database_shard = components
            .iter()
            .position(|component| component.as_os_str() == ".ambd")
            .and_then(|index| components.get(index + 1))
            .and_then(|scope| scope.as_os_str().to_str())
            .is_some_and(|scope| matches!(scope, "records" | "views" | "templates"));
        if !is_manifest && !is_database_shard {
            continue;
        }
        let metadata = fs::symlink_metadata(path).map_err(|error| error.to_string())?;
        if !metadata.file_type().is_file() {
            continue;
        }
        let modified = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_nanos())
            .unwrap_or_default();
        files.push((
            relative.to_string_lossy().replace('\\', "/"),
            metadata.len(),
            modified,
        ));
    }
    files.sort();
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    files.hash(&mut hasher);
    Ok(format!("{:016x}", hasher.finish()))
}

#[cfg(test)]
#[path = "projection_test.rs"]
mod tests;

#[cfg(test)]
#[path = "projection_scope_test.rs"]
mod scope_tests;
