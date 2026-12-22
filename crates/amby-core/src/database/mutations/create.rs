use crate::database::failure::{FailureReason, Refusal};
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::bundle::ensure_bundle_path;
use crate::database::format::{parse_manifest, prepare_json, raw_revision};
use crate::database::validation::validate_manifest;
use crate::frontmatter::{self};
use crate::self_write::{self, SelfWriteTracker};

use super::*;

/// IDs chosen before the database exists, so a repeated or recovered multi-step
/// operation (a creative project) builds byte-identical manifests.
#[derive(Clone, Debug)]
pub(crate) struct PlannedDatabaseIds {
    pub(crate) database_id: String,
    pub(crate) view_id: String,
}

impl PlannedDatabaseIds {
    pub(crate) fn generate() -> Self {
        Self {
            database_id: ulid::Ulid::generate().to_string(),
            view_id: ulid::Ulid::generate().to_string(),
        }
    }
}

pub fn create_database(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &CreateDatabaseRequest,
) -> Result<CreatedDatabase, Refusal> {
    create_database_with_ids(vault, watcher, request, None, &NewDatabaseExtras::default())
}

/// What a new database starts with beyond an empty table. Everything here is decided before
/// the first write (so a repeat or a cleanup rebuilds the same bytes) and serialized into the
/// caller's journal.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NewDatabaseExtras {
    #[serde(default = "legacy_layout_version")]
    pub(crate) layout_version: u64,
    #[serde(default)]
    pub(crate) template: Option<serde_json::Value>,
    /// Definitions built by [`build_new_property`].
    #[serde(default)]
    pub(crate) properties: Vec<serde_json::Value>,
    /// Replaces the default table view. It must carry the planned database and view IDs;
    /// start from [`default_table_view`].
    #[serde(default)]
    pub(crate) view: Option<serde_json::Value>,
    /// An encoded `IconValue`.
    #[serde(default)]
    pub(crate) icon: Option<String>,
    /// A template the manifest lists and defaults to. The caller writes its file
    /// (`.ambd/templates/<id>.json`).
    #[serde(default)]
    pub(crate) template_id: Option<String>,
    /// Views after the first one, each carrying the planned database ID and an ID of its own.
    #[serde(default)]
    pub(crate) extra_views: Vec<serde_json::Value>,
}

fn legacy_layout_version() -> u64 {
    1
}

impl Default for NewDatabaseExtras {
    fn default() -> Self {
        Self {
            layout_version: 2,
            template: None,
            properties: Vec::new(),
            view: None,
            icon: None,
            template_id: None,
            extra_views: Vec::new(),
        }
    }
}

/// The view a new database gets: a table of titles, sorted by title.
pub(crate) fn default_table_view(ids: &PlannedDatabaseIds) -> serde_json::Value {
    json!({
        "format": "amby-database-view",
        "formatVersion": 1,
        "databaseId": ids.database_id,
        "viewId": ids.view_id,
        "name": "Table",
        "layout": "table",
        "openMode": "centerPeek",
        "subitemsMode": "nested",
        "density": "default",
        "fields": [{"field": {"kind": "system", "field": "title"}, "visible": true, "width": null, "frozen": true}],
        "filter": null,
        "sorts": [{"field": {"kind": "system", "field": "title"}, "direction": "asc", "nulls": "last"}],
        "group": null,
        "manualOrder": [],
        "aggregates": [],
        "layoutConfig": {},
    })
}

/// The exact bytes `create_database` publishes for a new database. Pure, so a caller can
/// later recognise an untouched manifest it created itself.
pub(crate) fn new_database_manifest_bytes(
    name: &str,
    container_kind: &str,
    ids: &PlannedDatabaseIds,
    extras: &NewDatabaseExtras,
) -> Result<Vec<u8>, Refusal> {
    let view_id = &ids.view_id;
    let view = extras
        .view
        .clone()
        .unwrap_or_else(|| default_table_view(ids));
    let mut view_order = vec![json!(view_id)];
    let mut views = vec![view];
    for extra in &extras.extra_views {
        view_order.push(extra["viewId"].clone());
        views.push(extra.clone());
    }
    let mut manifest = json!({
        "format": "amby-database",
        "formatVersion": extras.layout_version,
        "containerKind": container_kind,
        "databaseId": ids.database_id,
        "name": name,
        "icon": extras.icon,
        "cover": null,
        "locked": false,
        "membership": {"kind": "filesystem-descendants", "recursive": true},
        "properties": extras.properties,
        "viewOrder": view_order,
        "defaultViewId": view_id,
        "templateOrder": extras.template_id.iter().collect::<Vec<_>>(),
        "defaultTemplateId": extras.template_id,
        "views": views,
    });
    if extras.layout_version >= 2 {
        manifest["templates"] = json!(extras.template.iter().collect::<Vec<_>>());
    }
    json_bytes(&manifest)
}

pub(crate) fn create_database_with_ids(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &CreateDatabaseRequest,
    planned: Option<&PlannedDatabaseIds>,
    extras: &NewDatabaseExtras,
) -> Result<CreatedDatabase, Refusal> {
    let name = request.name.trim();
    if name.is_empty() || name.contains('/') || name.contains('\\') || name == "." || name == ".." {
        return Err(Refusal::new(
            FailureReason::InvalidName,
            "Invalid database name",
        ));
    }

    let mut promoted_from: Option<(PathBuf, PathBuf)> = None;
    let mut created_note_path: Option<String> = None;
    let container = match request.mode {
        DatabaseCreateMode::Standalone => {
            let parent = request.parent_path.as_deref().ok_or_else(|| {
                Refusal::new(
                    FailureReason::Failed,
                    "Standalone database requires a parent path",
                )
            })?;
            let parent = Path::new(parent);
            if !parent.is_dir() {
                return Err(Refusal::new(
                    FailureReason::Failed,
                    format!("Database parent is not a directory: {}", parent.display()),
                ));
            }
            parent.join(name)
        }
        DatabaseCreateMode::Attached => {
            let note_path = request.note_path.as_deref().ok_or_else(|| {
                Refusal::new(
                    FailureReason::Failed,
                    "Attached database requires a note path",
                )
            })?;
            let note_path = Path::new(note_path);
            let original = note_path.to_path_buf();
            let (main_note, _) = ensure_bundle_path(note_path).map_err(Refusal::backend)?;
            if main_note != original {
                promoted_from = Some((original, main_note.clone()));
            }
            created_note_path = Some(main_note.to_string_lossy().to_string());
            main_note
                .parent()
                .ok_or_else(|| {
                    Refusal::new(FailureReason::Failed, "Attached note has no bundle parent")
                })?
                .to_path_buf()
        }
    };
    if !container.starts_with(vault) {
        return Err(Refusal::new(
            FailureReason::Failed,
            "Database container escapes vault",
        ));
    }
    let ids = planned
        .cloned()
        .unwrap_or_else(PlannedDatabaseIds::generate);
    let PlannedDatabaseIds {
        database_id,
        view_id,
    } = ids.clone();
    let manifest_path = crate::database::discovery::manifest_path_for_container(&container);
    let container_kind = match request.mode {
        DatabaseCreateMode::Standalone => "standalone",
        DatabaseCreateMode::Attached => "attached",
    };
    // Everything that can fail without touching the disk fails before the folder is made.
    let manifest_bytes = match new_database_manifest_bytes(name, container_kind, &ids, extras) {
        Ok(bytes) => bytes,
        Err(error) => {
            rollback_promotion(promoted_from.as_ref())?;
            return Err(error);
        }
    };
    if manifest_path.exists() || container.join("ambd.json").exists() {
        rollback_promotion(promoted_from.as_ref())?;
        return Err(Refusal::new(
            FailureReason::NameTaken,
            format!(
                "Database manifest already exists: {}",
                manifest_path.display()
            ),
        ));
    }
    let made_container = !container.exists();
    if made_container {
        crate::atomic_fs::create_dir_with_retry(&container).map_err(Refusal::io)?;
    }
    let prepared = watcher.prepare_write([(
        &manifest_path,
        self_write::fingerprint_for_bytes(&manifest_bytes),
    )]);
    if let Err(error) = write_new(&manifest_path, &manifest_bytes) {
        watcher.cancel_prepared_write(&prepared);
        // A folder this call made and nothing else uses is not left behind.
        if made_container {
            let _ = fs::remove_dir(&container);
        }
        rollback_promotion(promoted_from.as_ref())?;
        return Err(error);
    }
    watcher.confirm_prepared_write(&prepared);

    Ok(CreatedDatabase {
        database_id,
        title: name.to_owned(),
        manifest_revision: raw_revision(&manifest_bytes),
        view_id,
        view_revision: raw_revision(&manifest_bytes),
        manifest_path: manifest_path.to_string_lossy().to_string(),
        view_path: manifest_path.to_string_lossy().to_string(),
        note_path: created_note_path,
        warnings: Vec::new(),
    })
}

pub fn rename_database(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &RenameDatabaseRequest,
) -> Result<RenamedDatabase, Refusal> {
    let name = request.name.trim();
    if name.is_empty() || name.contains('/') || name.contains('\\') || name == "." || name == ".." {
        return Err(Refusal::new(
            FailureReason::InvalidName,
            "Invalid database name",
        ));
    }
    crate::database::recovery_scope::ensure_databases_writable(
        vault,
        &[request.database_id.as_str()],
    )?;
    let container = find_database_container(vault, &request.database_id)?;
    let manifest_path = crate::database::discovery::manifest_path_for_container(&container);
    let original = fs::read(&manifest_path).map_err(Refusal::io)?;
    let parsed = parse_manifest(&original)?;
    if parsed.revision != request.expected_manifest_revision {
        return Err(Refusal::new(
            FailureReason::RevisionConflict,
            "Manifest revision conflict",
        ));
    }
    if parsed.value.locked {
        return Err(Refusal::new(FailureReason::Locked, "Database is locked"));
    }
    if parsed.value.name == name {
        return Ok(RenamedDatabase {
            database_id: request.database_id.clone(),
            title: name.to_owned(),
            manifest_revision: parsed.revision,
            warnings: Vec::new(),
        });
    }
    let mut manifest = parsed.value.clone();
    manifest.name = name.to_owned();
    let report = validate_manifest(&manifest);
    if !report.errors.is_empty() {
        return Err(Refusal::new(
            FailureReason::InvalidConfig,
            "Database name would make the manifest invalid",
        ));
    }
    let prepared = prepare_json(&parsed, &manifest)?;
    let current = fs::read(&manifest_path).map_err(Refusal::io)?;
    if raw_revision(&current) != request.expected_manifest_revision {
        return Err(Refusal::new(
            FailureReason::RevisionConflict,
            "Manifest revision conflict",
        ));
    }
    crate::history::snapshot_before_write(
        vault,
        &manifest_path,
        &prepared.bytes,
        "database-metadata",
    )
    .map_err(Refusal::storage)?;
    let write = watcher.prepare_write([(
        &manifest_path,
        self_write::fingerprint_for_bytes(&prepared.bytes),
    )]);
    if let Err(error) = frontmatter::atomic_write_bytes(&manifest_path, &prepared.bytes) {
        watcher.cancel_prepared_write(&write);
        return Err(Refusal::storage(error));
    }
    watcher.confirm_prepared_write(&write);
    Ok(RenamedDatabase {
        database_id: request.database_id.clone(),
        title: name.to_owned(),
        manifest_revision: prepared.revision,
        warnings: Vec::new(),
    })
}
