//! Durable saved-view service.
//!
//! Views are portable JSON shards. SQLite only mirrors them for fast listing
//! and querying, so every operation below validates and publishes the source
//! files before a projection refresh is requested by the command layer.

use crate::database::failure::{FailureReason, Refusal};
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use super::discovery::discover_vault;
use super::format::{
    matches_view_revision, parse_manifest, parse_view, raw_revision, view_bytes, view_revision,
    DatabaseManifest, DatabaseViewFile,
};
use super::model::{
    CreateDatabaseViewRequest, DatabaseViewDocument, DatabaseViewMutationResult,
    DatabaseViewRequest, DeleteDatabaseViewRequest, RenameDatabaseViewRequest,
    ReorderDatabaseViewsRequest, UpdateDatabaseViewConfigRequest,
};
use super::validation::validate_view;
use crate::frontmatter::{self, AtomicCreateError};
use crate::self_write::{self, SelfWriteTracker};

fn database_container(vault: &Path, database_id: &str) -> Result<PathBuf, Refusal> {
    discover_vault(vault)?
        .databases
        .into_iter()
        .find(|database| database.database_id == database_id)
        .map(|database| database.container_path)
        .ok_or_else(|| Refusal::new(FailureReason::NotFound, "Database was not found"))
}

fn read_manifest(
    vault: &Path,
    database_id: &str,
) -> Result<
    (
        PathBuf,
        Vec<u8>,
        super::format::ParsedJson<DatabaseManifest>,
    ),
    Refusal,
> {
    let container = database_container(vault, database_id)?;
    let path = super::discovery::manifest_path_for_container(&container);
    let bytes = fs::read(&path).map_err(Refusal::io)?;
    let parsed = parse_manifest(&bytes)?;
    if parsed.value.database_id != database_id {
        return Err(Refusal::new(
            FailureReason::Failed,
            "Database manifest identity mismatch",
        ));
    }
    Ok((container, bytes, parsed))
}

fn json_bytes(value: &Value) -> Result<Vec<u8>, Refusal> {
    let mut bytes = serde_json::to_vec_pretty(value)?;
    bytes.push(b'\n');
    if bytes.len() > super::format::MAX_JSON_BYTES {
        return Err(Refusal::new(
            FailureReason::TooLarge,
            "Generated database JSON is too large",
        ));
    }
    Ok(bytes)
}

/// Writes over the view or the manifest the change was made from, and over nothing else.
fn publish_existing(
    vault: &Path,
    watcher: &SelfWriteTracker,
    path: &Path,
    before: &[u8],
    bytes: &[u8],
) -> Result<(), Refusal> {
    let prepared = watcher.prepare_write([(path, self_write::fingerprint_for_bytes(bytes))]);
    if let Err(error) = crate::atomic_fs::replace_bytes(vault, path, before, bytes) {
        watcher.cancel_prepared_write(&prepared);
        return Err(error.into());
    }
    watcher.confirm_prepared_write(&prepared);
    Ok(())
}

fn publish_new(path: &Path, bytes: &[u8]) -> Result<(), Refusal> {
    match frontmatter::atomic_write_bytes_new(path, bytes) {
        Ok(()) => Ok(()),
        Err(AtomicCreateError::AlreadyExists) => Err(Refusal::new(
            FailureReason::NameTaken,
            format!("File already exists: {}", path.display()),
        )),
        Err(AtomicCreateError::Other(error)) => Err(Refusal::storage(error)),
    }
}

fn ensure_writable_manifest(
    parsed: &super::format::ParsedJson<DatabaseManifest>,
    expected_revision: &str,
) -> Result<(), Refusal> {
    if parsed.revision != expected_revision {
        return Err(Refusal::new(
            FailureReason::RevisionConflict,
            "Manifest revision conflict",
        ));
    }
    if parsed.value.locked {
        return Err(Refusal::new(FailureReason::Locked, "Database is locked"));
    }
    Ok(())
}

fn ensure_writable_view(
    view: &super::format::ParsedJson<DatabaseViewFile>,
    expected_revision: &str,
) -> Result<(), Refusal> {
    if view.revision != expected_revision {
        return Err(Refusal::new(
            FailureReason::RevisionConflict,
            "View revision conflict",
        ));
    }
    if view.read_only.is_some() {
        return Err(Refusal::new(
            FailureReason::ReadOnly,
            "View is read-only because its format is unsupported",
        ));
    }
    Ok(())
}

fn view_path(container: &Path, view_id: &str) -> PathBuf {
    container
        .join(".ambd/views")
        .join(format!("{view_id}.json"))
}

fn document(database_id: &str, bytes: &[u8]) -> Result<DatabaseViewDocument, Refusal> {
    let parsed = parse_view(bytes)?;
    Ok(DatabaseViewDocument {
        database_id: database_id.to_owned(),
        view_id: parsed.value.view_id.clone(),
        title: parsed.value.name.clone(),
        layout: parsed.value.layout.clone(),
        revision: parsed.revision,
        config_json: String::from_utf8(bytes.to_vec())?,
    })
}

pub fn get_view(
    vault: &Path,
    request: &DatabaseViewRequest,
) -> Result<DatabaseViewDocument, Refusal> {
    let (container, _, parsed_manifest) = read_manifest(vault, &request.database_id)?;
    if let Some(view) = parsed_manifest
        .value
        .views
        .iter()
        .find(|v| v.view_id == request.view_id)
    {
        if !matches_view_revision(view, &request.expected_view_revision) {
            return Err(Refusal::new(
                FailureReason::RevisionConflict,
                "View revision conflict",
            ));
        }
        let bytes = view_bytes(view)?;
        return document(&request.database_id, &bytes);
    }
    let bytes = fs::read(view_path(&container, &request.view_id)).map_err(Refusal::io)?;
    let parsed = parse_view(&bytes)?;
    if parsed.value.database_id != request.database_id || parsed.value.view_id != request.view_id {
        return Err(Refusal::new(
            FailureReason::Failed,
            "View identity mismatch",
        ));
    }
    if parsed.revision != request.expected_view_revision {
        return Err(Refusal::new(
            FailureReason::RevisionConflict,
            "View revision conflict",
        ));
    }
    document(&request.database_id, &bytes)
}

pub fn create_view(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &CreateDatabaseViewRequest,
) -> Result<DatabaseViewDocument, Refusal> {
    create_view_grouped(vault, watcher, request, None)
}

/// Creates a view that is already grouped by a Select or Status property (by ID), written as
/// the app writes it after a column property is picked. Without a group it is [`create_view`].
pub fn create_view_grouped(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &CreateDatabaseViewRequest,
    group_property_id: Option<&str>,
) -> Result<DatabaseViewDocument, Refusal> {
    create_view_inner(vault, Some(watcher), request, group_property_id)
}

/// Everything [`create_view_grouped`] checks, and nothing written.
pub fn preview_view_grouped(
    vault: &Path,
    request: &CreateDatabaseViewRequest,
    group_property_id: Option<&str>,
) -> Result<DatabaseViewDocument, Refusal> {
    create_view_inner(vault, None, request, group_property_id)
}

fn create_view_inner(
    vault: &Path,
    watcher: Option<&SelfWriteTracker>,
    request: &CreateDatabaseViewRequest,
    group_property_id: Option<&str>,
) -> Result<DatabaseViewDocument, Refusal> {
    if watcher.is_some() {
        super::recovery_scope::ensure_databases_writable(vault, &[request.database_id.as_str()])?;
    }
    let name = request.name.trim();
    if name.is_empty() || name.contains(['/', '\\', '\n', '\r']) {
        return Err(Refusal::new(
            FailureReason::InvalidName,
            "View name is invalid",
        ));
    }
    if !matches!(
        request.layout.as_str(),
        "table" | "board" | "list" | "gallery" | "chart"
    ) {
        return Err(Refusal::new(
            FailureReason::InvalidConfig,
            "Unsupported view layout",
        ));
    }
    let (container, original_manifest, parsed_manifest) =
        read_manifest(vault, &request.database_id)?;
    ensure_writable_manifest(&parsed_manifest, &request.expected_manifest_revision)?;
    if let Some(group) = group_property_id {
        let groups = parsed_manifest.value.properties.iter().any(|property| {
            property.id() == Some(group) && matches!(property.kind(), "select" | "status")
        });
        if !groups {
            return Err(Refusal::new(
                FailureReason::InvalidConfig,
                "Unknown property: only a Select or Status property can group a view",
            ));
        }
    }
    let view_id = ulid::Ulid::generate().to_string();
    let view_json = json!({
        "format": "amby-database-view",
        "formatVersion": 1,
        "databaseId": request.database_id,
        "viewId": view_id,
        "name": name,
        "layout": request.layout,
        "openMode": "centerPeek",
        "subitemsMode": "nested",
        "density": "default",
        "fields": [{"field": {"kind": "system", "field": "title"}, "visible": true, "width": null, "frozen": true}],
        "filter": null,
        "sorts": [{"field": {"kind": "system", "field": "title"}, "direction": "asc", "nulls": "last"}],
        "group": group_property_id
            .map(|id| json!({"field": {"kind": "property", "propertyId": id}})),
        "manualOrder": [],
        "aggregates": [],
        "layoutConfig": {}
    });
    let view_file: DatabaseViewFile = serde_json::from_value(view_json)?;
    let report = validate_view(&view_file, Some(&parsed_manifest.value));
    if !report.errors.is_empty() {
        return Err(Refusal::new(
            FailureReason::InvalidConfig,
            "View would make the database configuration invalid",
        ));
    }
    let view_bytes = view_bytes(&view_file)?;
    let Some(watcher) = watcher else {
        return document(&request.database_id, &view_bytes);
    };
    let mut manifest = parsed_manifest.value.clone();
    manifest.view_order.push(view_id.clone());
    if manifest.default_view_id.is_none() {
        manifest.default_view_id = Some(view_id.clone());
    }
    manifest.views.push(view_file);
    let manifest_path = super::discovery::manifest_path_for_container(&container);
    let manifest_bytes = json_bytes(&serde_json::to_value(&manifest)?)?;
    crate::history::snapshot_before_write(vault, &manifest_path, &manifest_bytes, "database-view")
        .map_err(Refusal::storage)?;
    publish_existing(
        vault,
        watcher,
        &manifest_path,
        &original_manifest,
        &manifest_bytes,
    )?;
    document(&request.database_id, &view_bytes)
}

pub fn rename_view(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &RenameDatabaseViewRequest,
) -> Result<DatabaseViewMutationResult, Refusal> {
    super::recovery_scope::ensure_databases_writable(vault, &[request.database_id.as_str()])?;
    let name = request.name.trim();
    if name.is_empty() || name.contains(['/', '\\', '\n', '\r']) {
        return Err(Refusal::new(
            FailureReason::InvalidName,
            "View name is invalid",
        ));
    }
    let (container, original_manifest, parsed_manifest) =
        read_manifest(vault, &request.database_id)?;
    if parsed_manifest.value.locked {
        return Err(Refusal::new(FailureReason::Locked, "Database is locked"));
    }
    let mut manifest = parsed_manifest.value.clone();
    let manifest_path = super::discovery::manifest_path_for_container(&container);

    if let Some(pos) = manifest
        .views
        .iter()
        .position(|v| v.view_id == request.view_id)
    {
        if !matches_view_revision(&manifest.views[pos], &request.expected_view_revision) {
            return Err(Refusal::new(
                FailureReason::RevisionConflict,
                "View revision conflict",
            ));
        }
        manifest.views[pos].name = name.to_owned();
        let next_view_bytes = view_bytes(&manifest.views[pos])?;
        let next_manifest_bytes = json_bytes(&serde_json::to_value(&manifest)?)?;
        crate::history::snapshot_before_write(
            vault,
            &manifest_path,
            &next_manifest_bytes,
            "database-view",
        )
        .map_err(Refusal::storage)?;
        publish_existing(
            vault,
            watcher,
            &manifest_path,
            &original_manifest,
            &next_manifest_bytes,
        )?;
        return Ok(DatabaseViewMutationResult {
            database_id: request.database_id.clone(),
            view_id: request.view_id.clone(),
            view_revision: raw_revision(&next_view_bytes),
            manifest_revision: raw_revision(&next_manifest_bytes),
            warnings: Vec::new(),
        });
    }

    let path = view_path(&container, &request.view_id);
    let bytes = fs::read(&path).map_err(Refusal::io)?;
    let parsed = parse_view(&bytes)?;
    ensure_writable_view(&parsed, &request.expected_view_revision)?;
    let mut value = serde_json::to_value(parsed.value)?;
    value["name"] = Value::String(name.to_owned());
    let next = json_bytes(&value)?;
    crate::history::snapshot_before_write(vault, &path, &next, "database-view")
        .map_err(Refusal::storage)?;
    publish_existing(vault, watcher, &path, &bytes, &next)?;
    Ok(DatabaseViewMutationResult {
        database_id: request.database_id.clone(),
        view_id: request.view_id.clone(),
        view_revision: raw_revision(&next),
        manifest_revision: parsed_manifest.revision,
        warnings: Vec::new(),
    })
}

pub fn update_view_config(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &UpdateDatabaseViewConfigRequest,
) -> Result<DatabaseViewMutationResult, Refusal> {
    super::recovery_scope::ensure_databases_writable(vault, &[request.database_id.as_str()])?;
    let (container, original_manifest, parsed_manifest) =
        read_manifest(vault, &request.database_id)?;
    if parsed_manifest.value.locked {
        return Err(Refusal::new(FailureReason::Locked, "Database is locked"));
    }
    let next: DatabaseViewFile = serde_json::from_str(&request.config_json).map_err(|error| {
        Refusal::new(
            FailureReason::InvalidConfig,
            format!("View config is invalid JSON: {error}"),
        )
    })?;
    if next.database_id != request.database_id || next.view_id != request.view_id {
        return Err(Refusal::new(
            FailureReason::InvalidConfig,
            "View config identity does not match the request",
        ));
    }
    let report = validate_view(&next, Some(&parsed_manifest.value));
    if !report.errors.is_empty() {
        return Err(Refusal::new(
            FailureReason::InvalidConfig,
            "View configuration is invalid",
        ));
    }
    let mut manifest = parsed_manifest.value.clone();
    let manifest_path = super::discovery::manifest_path_for_container(&container);

    if let Some(pos) = manifest
        .views
        .iter()
        .position(|v| v.view_id == request.view_id)
    {
        if !matches_view_revision(&manifest.views[pos], &request.expected_view_revision) {
            return Err(Refusal::new(
                FailureReason::RevisionConflict,
                "View revision conflict",
            ));
        }
        manifest.views[pos] = next.clone();
        let next_view_bytes = view_bytes(&next)?;
        let next_manifest_bytes = json_bytes(&serde_json::to_value(&manifest)?)?;
        crate::history::snapshot_before_write(
            vault,
            &manifest_path,
            &next_manifest_bytes,
            "database-view",
        )
        .map_err(Refusal::storage)?;
        publish_existing(
            vault,
            watcher,
            &manifest_path,
            &original_manifest,
            &next_manifest_bytes,
        )?;
        return Ok(DatabaseViewMutationResult {
            database_id: request.database_id.clone(),
            view_id: request.view_id.clone(),
            view_revision: raw_revision(&next_view_bytes),
            manifest_revision: raw_revision(&next_manifest_bytes),
            warnings: Vec::new(),
        });
    }

    let path = view_path(&container, &request.view_id);
    let current = fs::read(&path).map_err(Refusal::io)?;
    let parsed = parse_view(&current)?;
    ensure_writable_view(&parsed, &request.expected_view_revision)?;
    let next_bytes = json_bytes(&serde_json::to_value(&next)?)?;
    crate::history::snapshot_before_write(vault, &path, &next_bytes, "database-view")
        .map_err(Refusal::storage)?;
    publish_existing(vault, watcher, &path, &current, &next_bytes)?;
    Ok(DatabaseViewMutationResult {
        database_id: request.database_id.clone(),
        view_id: request.view_id.clone(),
        view_revision: raw_revision(&next_bytes),
        manifest_revision: parsed_manifest.revision,
        warnings: Vec::new(),
    })
}

pub fn duplicate_view(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &DatabaseViewRequest,
) -> Result<DatabaseViewDocument, Refusal> {
    super::recovery_scope::ensure_databases_writable(vault, &[request.database_id.as_str()])?;
    let (container, original_manifest, manifest) = read_manifest(vault, &request.database_id)?;
    let expected_manifest = request
        .expected_manifest_revision
        .as_deref()
        .unwrap_or(&manifest.revision);
    ensure_writable_manifest(&manifest, expected_manifest)?;
    let new_id = ulid::Ulid::generate().to_string();
    let mut next_manifest = manifest.value.clone();
    let manifest_path = super::discovery::manifest_path_for_container(&container);

    if let Some(src_view) = next_manifest
        .views
        .iter()
        .find(|v| v.view_id == request.view_id)
    {
        if !matches_view_revision(src_view, &request.expected_view_revision) {
            return Err(Refusal::new(
                FailureReason::RevisionConflict,
                "View revision conflict",
            ));
        }
        let mut dup_view = src_view.clone();
        dup_view.view_id = new_id.clone();
        dup_view.name = format!("{} copy", dup_view.name);
        next_manifest.view_order.push(new_id.clone());
        next_manifest.views.push(dup_view.clone());
        let next_manifest_bytes = json_bytes(&serde_json::to_value(&next_manifest)?)?;
        crate::history::snapshot_before_write(
            vault,
            &manifest_path,
            &next_manifest_bytes,
            "database-view",
        )
        .map_err(Refusal::storage)?;
        publish_existing(
            vault,
            watcher,
            &manifest_path,
            &original_manifest,
            &next_manifest_bytes,
        )?;
        let dup_view_bytes = view_bytes(&dup_view)?;
        return document(&request.database_id, &dup_view_bytes);
    }

    let source_path = view_path(&container, &request.view_id);
    let source = fs::read(&source_path).map_err(Refusal::io)?;
    let parsed = parse_view(&source)?;
    ensure_writable_view(&parsed, &request.expected_view_revision)?;
    let mut value = serde_json::to_value(parsed.value)?;
    value["viewId"] = Value::String(new_id.clone());
    value["name"] = Value::String(format!("{} copy", value["name"].as_str().unwrap_or("View")));
    let next_view = json_bytes(&value)?;
    next_manifest.view_order.push(new_id.clone());
    if let Ok(dup_file) = serde_json::from_value::<DatabaseViewFile>(value) {
        next_manifest.views.push(dup_file);
    }
    let next_manifest = json_bytes(&serde_json::to_value(&next_manifest)?)?;
    let path = view_path(&container, &new_id);
    let prepared = watcher.prepare_write([
        (&path, self_write::fingerprint_for_bytes(&next_view)),
        (
            &manifest_path,
            self_write::fingerprint_for_bytes(&next_manifest),
        ),
    ]);
    if let Err(error) = publish_new(&path, &next_view) {
        watcher.cancel_prepared_write(&prepared);
        return Err(error);
    }
    if let Err(error) =
        crate::atomic_fs::replace_bytes(vault, &manifest_path, &original_manifest, &next_manifest)
    {
        let _ = fs::remove_file(&path);
        watcher.cancel_prepared_write(&prepared);
        return Err(error.into());
    }
    watcher.confirm_prepared_write(&prepared);
    document(&request.database_id, &next_view)
}

pub fn delete_view(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &DeleteDatabaseViewRequest,
) -> Result<DatabaseViewMutationResult, Refusal> {
    super::recovery_scope::ensure_databases_writable(vault, &[request.database_id.as_str()])?;
    let (container, original_manifest, manifest) = read_manifest(vault, &request.database_id)?;
    ensure_writable_manifest(&manifest, &request.expected_manifest_revision)?;
    if manifest.value.view_order.len() <= 1 {
        return Err(Refusal::new(
            FailureReason::LastView,
            "The last database view cannot be deleted",
        ));
    }
    if !manifest
        .value
        .view_order
        .iter()
        .any(|id| id == &request.view_id)
    {
        return Err(Refusal::new(
            FailureReason::NotFound,
            "View was not found in the manifest",
        ));
    }
    let mut next_manifest = manifest.value.clone();
    let manifest_path = super::discovery::manifest_path_for_container(&container);

    if let Some(pos) = next_manifest
        .views
        .iter()
        .position(|v| v.view_id == request.view_id)
    {
        if !matches_view_revision(&next_manifest.views[pos], &request.expected_view_revision) {
            return Err(Refusal::new(
                FailureReason::RevisionConflict,
                "View revision conflict",
            ));
        }
        let view_rev = view_revision(&next_manifest.views[pos])?;
        next_manifest.views.remove(pos);
        next_manifest.view_order.retain(|id| id != &request.view_id);
        if next_manifest.default_view_id.as_deref() == Some(request.view_id.as_str()) {
            next_manifest.default_view_id = next_manifest.view_order.first().cloned();
        }
        let next_manifest_bytes = json_bytes(&serde_json::to_value(&next_manifest)?)?;
        crate::history::snapshot_before_write(
            vault,
            &manifest_path,
            &next_manifest_bytes,
            "database-view",
        )
        .map_err(Refusal::storage)?;
        publish_existing(
            vault,
            watcher,
            &manifest_path,
            &original_manifest,
            &next_manifest_bytes,
        )?;
        let path = view_path(&container, &request.view_id);
        if path.is_file() {
            let _ = fs::remove_file(&path);
        }
        return Ok(DatabaseViewMutationResult {
            database_id: request.database_id.clone(),
            view_id: request.view_id.clone(),
            view_revision: view_rev,
            manifest_revision: raw_revision(&next_manifest_bytes),
            warnings: Vec::new(),
        });
    }

    let path = view_path(&container, &request.view_id);
    let current = fs::read(&path).map_err(Refusal::io)?;
    let parsed = parse_view(&current)?;
    ensure_writable_view(&parsed, &request.expected_view_revision)?;
    next_manifest.view_order.retain(|id| id != &request.view_id);
    if next_manifest.default_view_id.as_deref() == Some(request.view_id.as_str()) {
        next_manifest.default_view_id = next_manifest.view_order.first().cloned();
    }
    let next_manifest_bytes = json_bytes(&serde_json::to_value(&next_manifest)?)?;
    crate::history::snapshot_before_write(vault, &path, &current, "database-view")
        .map_err(Refusal::storage)?;
    crate::history::snapshot_before_write(
        vault,
        &manifest_path,
        &next_manifest_bytes,
        "database-view",
    )
    .map_err(Refusal::storage)?;
    crate::atomic_fs::replace_bytes(
        vault,
        &manifest_path,
        &original_manifest,
        &next_manifest_bytes,
    )?;
    if let Err(error) = fs::remove_file(&path) {
        let _ = crate::atomic_fs::replace_bytes(
            vault,
            &manifest_path,
            &next_manifest_bytes,
            &original_manifest,
        );
        return Err(Refusal::new(FailureReason::Io, error.to_string()));
    }
    let _ = watcher;
    Ok(DatabaseViewMutationResult {
        database_id: request.database_id.clone(),
        view_id: request.view_id.clone(),
        view_revision: parsed.revision,
        manifest_revision: raw_revision(&next_manifest_bytes),
        warnings: Vec::new(),
    })
}

pub fn reorder_views(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &ReorderDatabaseViewsRequest,
) -> Result<DatabaseViewMutationResult, Refusal> {
    super::recovery_scope::ensure_databases_writable(vault, &[request.database_id.as_str()])?;
    let (container, original_manifest, manifest) = read_manifest(vault, &request.database_id)?;
    ensure_writable_manifest(&manifest, &request.expected_manifest_revision)?;
    let existing = manifest.value.view_order.clone();
    let requested = request
        .view_ids
        .iter()
        .cloned()
        .collect::<std::collections::HashSet<_>>();
    if requested.len() != existing.len()
        || requested.len() != request.view_ids.len()
        || existing.iter().any(|id| !requested.contains(id))
    {
        return Err(Refusal::new(
            FailureReason::InvalidConfig,
            "View order must contain every view exactly once",
        ));
    }
    if existing == request.view_ids {
        return Ok(DatabaseViewMutationResult {
            database_id: request.database_id.clone(),
            view_id: String::new(),
            view_revision: String::new(),
            manifest_revision: manifest.revision,
            warnings: Vec::new(),
        });
    }
    let mut next = manifest.value.clone();
    next.view_order = request.view_ids.clone();
    let bytes = json_bytes(&serde_json::to_value(&next)?)?;
    let path = super::discovery::manifest_path_for_container(&container);
    crate::history::snapshot_before_write(vault, &path, &bytes, "database-view")
        .map_err(Refusal::storage)?;
    publish_existing(vault, watcher, &path, &original_manifest, &bytes)?;
    Ok(DatabaseViewMutationResult {
        database_id: request.database_id.clone(),
        view_id: String::new(),
        view_revision: String::new(),
        manifest_revision: raw_revision(&bytes),
        warnings: Vec::new(),
    })
}

pub fn set_default_view(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &DatabaseViewRequest,
) -> Result<DatabaseViewMutationResult, Refusal> {
    super::recovery_scope::ensure_databases_writable(vault, &[request.database_id.as_str()])?;
    let (container, original_manifest, manifest) = read_manifest(vault, &request.database_id)?;
    let expected_manifest = request
        .expected_manifest_revision
        .as_deref()
        .unwrap_or(&manifest.revision);
    ensure_writable_manifest(&manifest, expected_manifest)?;
    if !manifest
        .value
        .view_order
        .iter()
        .any(|id| id == &request.view_id)
    {
        return Err(Refusal::new(
            FailureReason::NotFound,
            "View was not found in the manifest",
        ));
    }
    if let Some(view) = manifest
        .value
        .views
        .iter()
        .find(|v| v.view_id == request.view_id)
    {
        if !matches_view_revision(view, &request.expected_view_revision) {
            return Err(Refusal::new(
                FailureReason::RevisionConflict,
                "View revision conflict",
            ));
        }
    } else {
        let view_bytes = fs::read(view_path(&container, &request.view_id)).map_err(Refusal::io)?;
        let view = parse_view(&view_bytes)?;
        ensure_writable_view(&view, &request.expected_view_revision)?;
    }
    let mut next = manifest.value.clone();
    next.default_view_id = Some(request.view_id.clone());
    let bytes = json_bytes(&serde_json::to_value(&next)?)?;
    let path = super::discovery::manifest_path_for_container(&container);
    crate::history::snapshot_before_write(vault, &path, &bytes, "database-view")
        .map_err(Refusal::storage)?;
    publish_existing(vault, watcher, &path, &original_manifest, &bytes)?;
    Ok(DatabaseViewMutationResult {
        database_id: request.database_id.clone(),
        view_id: request.view_id.clone(),
        view_revision: String::new(),
        manifest_revision: raw_revision(&bytes),
        warnings: Vec::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::mutations::{create_database, CreateDatabaseRequest, DatabaseCreateMode};

    fn temp_vault(name: &str) -> PathBuf {
        let path =
            std::env::temp_dir().join(format!("amby-db-view-{name}-{}", ulid::Ulid::generate()));
        fs::create_dir_all(&path).unwrap();
        path
    }

    fn manifest_revision(container: &Path) -> String {
        raw_revision(
            &fs::read(super::super::discovery::manifest_path_for_container(
                container,
            ))
            .unwrap(),
        )
    }

    #[test]
    fn a_grouped_view_is_written_with_its_group_in_one_publish() {
        use crate::database::mutations::{create_database_property, CreateDatabasePropertyRequest};
        let vault = temp_vault("grouped");
        let watcher = SelfWriteTracker::new();
        let created = create_database(
            &vault,
            &watcher,
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Standalone,
                parent_path: Some(vault.to_string_lossy().to_string()),
                note_path: None,
                name: "Library".to_owned(),
            },
        )
        .unwrap();
        let stage = create_database_property(
            &vault,
            &watcher,
            &CreateDatabasePropertyRequest {
                database_id: created.database_id.clone(),
                expected_manifest_revision: created.manifest_revision.clone(),
                name: "Stage".to_owned(),
                property_type: "status".to_owned(),
                options: vec!["A".into(), "B".into()],
                ..Default::default()
            },
        )
        .unwrap();
        let request = |name: &str, revision: &str| CreateDatabaseViewRequest {
            expected_generation: 1,
            database_id: created.database_id.clone(),
            expected_manifest_revision: revision.to_owned(),
            name: name.to_owned(),
            layout: "board".to_owned(),
        };
        let view = create_view_grouped(
            &vault,
            &watcher,
            &request("Columns", &stage.manifest_revision),
            Some(&stage.property_id),
        )
        .unwrap();
        let doc: serde_json::Value = serde_json::from_str(&view.config_json).unwrap();
        assert_eq!(
            doc["group"],
            serde_json::json!({"field": {"kind": "property", "propertyId": stage.property_id}})
        );
        assert_eq!(doc["layout"], "board");
        let (_, _, parsed) = read_manifest(&vault, &created.database_id).unwrap();
        assert!(parsed.value.views.iter().any(|v| v.view_id == view.view_id));

        // A missing property, or one that cannot group, creates nothing.
        let revision = manifest_revision(&vault.join("Library"));
        let before = fs::read(super::super::discovery::manifest_path_for_container(
            &vault.join("Library"),
        ))
        .unwrap();
        for group in ["01J00000000000000000000000", "not-an-id"] {
            let refused =
                create_view_grouped(&vault, &watcher, &request("Nope", &revision), Some(group));
            assert!(refused.is_err(), "{group}");
        }
        assert_eq!(
            before,
            fs::read(super::super::discovery::manifest_path_for_container(
                &vault.join("Library")
            ))
            .unwrap()
        );
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn view_crud_preserves_portable_files_and_cas_revisions() {
        let vault = temp_vault("crud");
        let watcher = SelfWriteTracker::new();
        let created = create_database(
            &vault,
            &watcher,
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Standalone,
                parent_path: Some(vault.to_string_lossy().to_string()),
                note_path: None,
                name: "Library".to_owned(),
            },
        )
        .unwrap();
        let container = vault.join("Library");
        let initial_manifest_revision = manifest_revision(&container);
        let second = create_view(
            &vault,
            &watcher,
            &CreateDatabaseViewRequest {
                expected_generation: 1,
                database_id: created.database_id.clone(),
                expected_manifest_revision: initial_manifest_revision,
                name: "Cards".to_owned(),
                layout: "gallery".to_owned(),
            },
        )
        .unwrap();
        assert_eq!(second.title, "Cards");
        assert_eq!(second.layout, "gallery");
        let (_, _, parsed) = read_manifest(&vault, &created.database_id).unwrap();
        assert!(parsed
            .value
            .views
            .iter()
            .any(|v| v.view_id == second.view_id));

        let renamed = rename_view(
            &vault,
            &watcher,
            &RenameDatabaseViewRequest {
                expected_generation: 1,
                database_id: created.database_id.clone(),
                view_id: second.view_id.clone(),
                expected_view_revision: second.revision.clone(),
                name: "Cards renamed".to_owned(),
            },
        )
        .unwrap();
        let duplicated = duplicate_view(
            &vault,
            &watcher,
            &DatabaseViewRequest {
                expected_generation: 1,
                database_id: created.database_id.clone(),
                view_id: second.view_id.clone(),
                expected_view_revision: renamed.view_revision,
                expected_manifest_revision: Some(renamed.manifest_revision.clone()),
            },
        )
        .unwrap();
        assert_ne!(duplicated.view_id, second.view_id);
        assert!(duplicated.title.ends_with(" copy"));

        let manifest_revision = manifest_revision(&container);
        let deleted = delete_view(
            &vault,
            &watcher,
            &DeleteDatabaseViewRequest {
                expected_generation: 1,
                database_id: created.database_id.clone(),
                view_id: duplicated.view_id.clone(),
                expected_view_revision: duplicated.revision,
                expected_manifest_revision: manifest_revision,
            },
        )
        .unwrap();
        let (_, _, parsed_after) = read_manifest(&vault, &created.database_id).unwrap();
        assert!(!parsed_after
            .value
            .views
            .iter()
            .any(|v| v.view_id == duplicated.view_id));
        assert!(!deleted.manifest_revision.is_empty());
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn delete_view_accepts_sqlite_projection_revision_without_newline() {
        let vault = temp_vault("del-rev");
        let watcher = SelfWriteTracker::new();
        let created = create_database(
            &vault,
            &watcher,
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Standalone,
                parent_path: Some(vault.to_string_lossy().to_string()),
                note_path: None,
                name: "RevTest".to_owned(),
            },
        )
        .unwrap();
        let container = vault.join("RevTest");
        let initial_manifest_revision = manifest_revision(&container);
        let second = create_view(
            &vault,
            &watcher,
            &CreateDatabaseViewRequest {
                expected_generation: 1,
                database_id: created.database_id.clone(),
                expected_manifest_revision: initial_manifest_revision,
                name: "Cards".to_owned(),
                layout: "gallery".to_owned(),
            },
        )
        .unwrap();

        let (_, _, parsed) = read_manifest(&vault, &created.database_id).unwrap();
        let view_obj = parsed
            .value
            .views
            .iter()
            .find(|v| v.view_id == second.view_id)
            .unwrap();

        // Calculate revision without trailing newline (legacy projection format)
        let no_newline_bytes = serde_json::to_vec_pretty(view_obj).unwrap();
        let legacy_revision = raw_revision(&no_newline_bytes);

        // Deleting with this legacy revision must succeed without revision conflict
        let current_manifest_rev = manifest_revision(&container);
        let deleted = delete_view(
            &vault,
            &watcher,
            &DeleteDatabaseViewRequest {
                expected_generation: 1,
                database_id: created.database_id.clone(),
                view_id: second.view_id.clone(),
                expected_view_revision: legacy_revision,
                expected_manifest_revision: current_manifest_rev,
            },
        )
        .unwrap();
        assert_eq!(deleted.view_id, second.view_id);
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn view_refusal_contract() {
        use crate::database::failure::check_refusal;
        let vault = temp_vault("refusals");
        let watcher = SelfWriteTracker::new();
        let created = create_database(
            &vault,
            &watcher,
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Standalone,
                parent_path: Some(vault.to_string_lossy().into_owned()),
                note_path: None,
                name: "Tasks".into(),
            },
        )
        .unwrap();
        let mut request = CreateDatabaseViewRequest {
            expected_generation: 1,
            database_id: created.database_id,
            expected_manifest_revision: "stale".into(),
            name: "Board".into(),
            layout: "board".into(),
        };
        check_refusal(
            create_view(&vault, &watcher, &request).unwrap_err(),
            "databaseViewCreateFailed",
            "Manifest revision conflict",
            "revision_conflict",
            "revisionConflict",
        );
        request.layout = "other".into();
        check_refusal(
            preview_view_grouped(&vault, &request, None).unwrap_err(),
            "databaseViewCreateFailed",
            "Unsupported view layout",
            "invalid_config",
            "invalidArguments",
        );
        fs::remove_dir_all(vault).unwrap();
    }
}
