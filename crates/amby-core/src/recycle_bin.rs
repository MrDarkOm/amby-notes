use crate::bundle::{path_string, resolve_item_root};
use crate::frontmatter;
use crate::model::{FsMutationResult, PathChange};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use ulid::Ulid;

const TRASH_DIR: &str = "trash";

#[path = "recycle_bin_error.rs"]
mod error;
pub use error::TrashError;

#[path = "recycle_bin_preview.rs"]
mod preview;
pub(crate) use preview::preview_payload;
pub use preview::{read_preview, TrashPreview};

/// Where `delete_item` sends an item (docs/sync-plan.md, К4). `System` is the default; `Archive`
/// does what «В архив» does (К1); `Permanent` removes the item for good and must only be requested
/// after an explicit user confirmation. The former value `vault` («Корзина хранилища») is read as
/// `Archive` (К4).
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum DeleteMode {
    #[default]
    System,
    #[serde(alias = "vault")]
    Archive,
    Permanent,
}

#[derive(Clone, Debug, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TrashEntry {
    pub id: String,
    pub original_path: String,
    pub deleted_at_ms: u64,
    pub name: String,
}

/// Filesystem state determined before a trash move publishes its rename
/// events. Commands use it to register exact `Missing` watcher records first.
#[derive(Clone, Debug)]
pub struct TrashMovePreview {
    pub original_path: PathBuf,
    pub deleted_paths: Vec<PathBuf>,
}

/// Filesystem state determined before a trash restore publishes its rename
/// events. `restored_paths` are source payload paths, paired with paths below
/// `destination` in the eventual vault tree.
#[derive(Clone, Debug)]
pub struct TrashRestorePreview {
    pub manifest: PathBuf,
    pub destination: PathBuf,
    pub payload: PathBuf,
    pub restored_paths: Vec<PathBuf>,
}

fn root(vault: &Path) -> PathBuf {
    vault.join(".amby").join(TRASH_DIR)
}

fn manifest_path(root: &Path, id: &str) -> PathBuf {
    root.join(format!("{id}.json"))
}

/// Is this file one of those the renderer holds open buffers of (notes, sketches, canvases)?
pub fn markdown_like(path: &Path) -> bool {
    path.extension()
        .is_some_and(|extension| matches!(extension.to_str(), Some("md" | "canvas" | "excalidraw")))
}

fn collect_markdown_paths(path: &Path) -> Result<Vec<PathBuf>, TrashError> {
    if path.is_file() {
        return Ok(
            // Notes, and the sketch and canvas files the renderer holds open buffers of.
            if path.extension().is_some_and(|extension| {
                matches!(extension.to_str(), Some("md" | "canvas" | "excalidraw"))
            }) {
                vec![path.to_path_buf()]
            } else {
                Vec::new()
            },
        );
    }
    if !path.is_dir() {
        return Ok(Vec::new());
    }
    let mut paths = Vec::new();
    for entry in fs::read_dir(path)? {
        paths.extend(collect_markdown_paths(&entry?.path())?);
    }
    Ok(paths)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TrashScope {
    Item,
    ExactFile,
}

pub fn preview_move_to_trash(vault: &Path, path: &Path) -> Result<TrashMovePreview, TrashError> {
    preview_move_to_trash_scoped(vault, path, TrashScope::Item)
}

pub fn preview_move_to_trash_scoped(
    vault: &Path,
    path: &Path,
    scope: TrashScope,
) -> Result<TrashMovePreview, TrashError> {
    let requested_path = path.canonicalize()?;
    let vault_path = vault.canonicalize()?;
    if scope == TrashScope::ExactFile && !requested_path.is_file() {
        return Err(TrashError::NotAFile);
    }
    let original_path = match scope {
        TrashScope::Item => resolve_item_root(&vault_path, &requested_path),
        TrashScope::ExactFile => requested_path,
    }
    .canonicalize()?;
    if !original_path.starts_with(&vault_path) {
        return Err(TrashError::OutsideVault);
    }
    // Every delete mode (system trash, archive, permanent) starts here, so the vault itself and
    // Amby's own service files are refused for all of them, as the archive always did (CORE-01).
    let relative = original_path
        .strip_prefix(&vault_path)
        .map_err(|_| TrashError::OutsideVault)?
        .to_string_lossy()
        .replace('\\', "/");
    if relative.is_empty() {
        return Err(TrashError::VaultItself);
    }
    if amby_sync_core::engine::history::is_service_path(&relative) {
        return Err(TrashError::ServiceFiles);
    }
    Ok(TrashMovePreview {
        deleted_paths: collect_markdown_paths(&original_path)?,
        original_path,
    })
}

/// A permanent delete must never resolve a symlink to its target and remove
/// that instead. Path guarding canonicalizes, so callers check the raw path the
/// user selected before it is resolved.
pub fn reject_symlink_for_permanent_delete(requested: &Path) -> Result<(), TrashError> {
    match fs::symlink_metadata(requested) {
        Ok(metadata) if metadata.file_type().is_symlink() => Err(TrashError::SymbolicLink),
        _ => Ok(()),
    }
}

/// Removes an item without keeping any copy. Bundles and their Markdown index
/// entries are resolved exactly like a trash move so callers can report the
/// same `deleted_paths`.
pub fn delete_permanently(vault: &Path, path: &Path) -> Result<FsMutationResult, TrashError> {
    delete_permanently_scoped(vault, path, TrashScope::Item)
}

pub fn delete_permanently_scoped(
    vault: &Path,
    path: &Path,
    scope: TrashScope,
) -> Result<FsMutationResult, TrashError> {
    let preview = preview_move_to_trash_scoped(vault, path, scope)?;
    let deleted_paths = preview
        .deleted_paths
        .iter()
        .map(|path| path_string(path))
        .collect();
    // `symlink_metadata` keeps a symlinked item from being followed: only the
    // link itself is removed, never its target.
    let metadata = fs::symlink_metadata(&preview.original_path)?;
    if metadata.is_dir() {
        fs::remove_dir_all(&preview.original_path)?;
    } else {
        fs::remove_file(&preview.original_path)?;
    }
    Ok(FsMutationResult {
        tree_patch: None,
        also_touched: Vec::new(),
        undo: None,
        primary_id: None,
        primary_path: None,
        path_changes: Vec::new(),
        deleted_paths,
        deleted_ids: Vec::new(),
    })
}

/// Moves exactly `path` (a file or a folder) to `.amby/trash/`, whatever the delete mode of the
/// user: the synchronisation of a deletion that came from another device (docs/sync-plan.md,
/// Р8). Unlike [`move_to_trash`] it does not widen the target to the bundle the item belongs to
/// and it leaves the index to the caller. The entry is the same as for [`move_to_trash`], so
/// [`list`] shows it and [`restore`] brings it back.
pub fn move_exact_to_trash(vault: &Path, path: &Path) -> std::io::Result<()> {
    use std::io::Error;
    let vault_path = vault.canonicalize()?;
    let parent = path
        .parent()
        .ok_or_else(|| Error::other("Trash target has no parent"))?;
    let name = path
        .file_name()
        .ok_or_else(|| Error::other("Trash target has no name"))?;
    // Only the parent is resolved: the item itself may be a link, and a link is moved, not
    // followed.
    let original = parent.canonicalize()?.join(name);
    let original_relative = original
        .strip_prefix(&vault_path)
        .map_err(|_| Error::other("Cannot trash a path outside the vault"))?
        .to_string_lossy()
        .replace('\\', "/");
    fs::symlink_metadata(&original)?;
    let id = Ulid::generate().to_string();
    let trash_root = root(vault);
    let container = trash_root.join(&id);
    fs::create_dir_all(&container)?;
    let name = name.to_string_lossy().to_string();
    let payload = container.join(&name);
    fs::rename(&original, &payload).inspect_err(|_| {
        let _ = fs::remove_dir(&container);
    })?;
    let entry = TrashEntry {
        id: id.clone(),
        original_path: original_relative,
        deleted_at_ms: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(Error::other)?
            .as_millis() as u64,
        name,
    };
    let manifest = serde_json::to_vec_pretty(&entry).map_err(Error::other)?;
    if let Err(error) = frontmatter::atomic_write_bytes(&manifest_path(&trash_root, &id), &manifest)
    {
        let _ = fs::rename(&payload, &original);
        let _ = fs::remove_dir(&container);
        return Err(Error::other(error));
    }
    Ok(())
}

#[cfg(any(test, feature = "test-support"))]
pub fn move_to_trash(vault: &Path, path: &Path) -> Result<FsMutationResult, TrashError> {
    let preview = preview_move_to_trash(vault, path)?;
    let original_path = preview.original_path;
    let vault_path = vault.canonicalize()?;
    let original_relative = original_path
        .strip_prefix(&vault_path)
        .map_err(|_| TrashError::NoRelativePath)?
        .to_string_lossy()
        .replace('\\', "/");
    let deleted_paths = preview
        .deleted_paths
        .iter()
        .map(|path| path_string(path))
        .collect();
    let id = Ulid::generate().to_string();
    let trash_root = root(vault);
    let container = trash_root.join(&id);
    fs::create_dir_all(&container)?;
    let name = original_path
        .file_name()
        .ok_or(TrashError::NoName)?
        .to_string_lossy()
        .to_string();
    let payload = container.join(&name);
    fs::rename(&original_path, &payload)?;
    let entry = TrashEntry {
        id: id.clone(),
        original_path: original_relative,
        deleted_at_ms: SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis() as u64,
        name,
    };
    if let Err(error) = frontmatter::atomic_write_bytes(
        &manifest_path(&trash_root, &id),
        &serde_json::to_vec_pretty(&entry)?,
    ) {
        let _ = fs::rename(&payload, &original_path);
        let _ = fs::remove_dir(&container);
        return Err(error.into());
    }
    Ok(FsMutationResult {
        tree_patch: None,
        also_touched: Vec::new(),
        undo: None,
        primary_id: None,
        primary_path: None,
        path_changes: Vec::new(),
        deleted_paths,
        deleted_ids: Vec::new(),
    })
}

pub fn preview_restore(vault: &Path, id: &str) -> Result<TrashRestorePreview, TrashError> {
    id.parse::<Ulid>().map_err(|_| TrashError::InvalidId)?;
    let trash_root = root(vault);
    let manifest = manifest_path(&trash_root, id);
    let entry: TrashEntry = serde_json::from_slice(&fs::read(&manifest)?)?;
    if entry.id != id {
        return Err(TrashError::InvalidManifest);
    }
    let destination = crate::paths::confine_rel(vault, &entry.original_path)?;
    if destination.exists() {
        return Err(TrashError::Occupied(destination));
    }
    // The manifest is plain JSON in the vault: its `name` must be one plain file name inside this
    // entry of the trash, never an absolute path or `..`, and nothing on the way may be a link
    // (CORE-07, the same rule as the preview).
    let name_is_plain = !entry.name.is_empty()
        && !entry.name.contains(['/', '\\'])
        && matches!(
            Path::new(&entry.name).components().next(),
            Some(std::path::Component::Normal(_))
        )
        && Path::new(&entry.name).components().count() == 1;
    if !name_is_plain {
        return Err(TrashError::InvalidManifest);
    }
    let payload =
        crate::paths::confine_rel_no_symlinks(vault, &format!(".amby/trash/{id}/{}", entry.name))?;
    Ok(TrashRestorePreview {
        manifest,
        destination,
        restored_paths: collect_markdown_paths(&payload)?,
        payload,
    })
}

/// A trash record that no longer matches its payload, typically after a crash
/// between moving the payload and writing (or removing) its manifest. Nothing
/// is deleted automatically: the evidence stays in `.amby/trash`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TrashAnomaly {
    pub id: String,
    pub kind: TrashAnomalyKind,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TrashAnomalyKind {
    /// A payload directory exists but its manifest was never written.
    PayloadWithoutManifest,
    /// A manifest exists but its payload is gone (e.g. interrupted restore).
    ManifestWithoutPayload,
}

pub fn detect_anomalies(vault: &Path) -> Vec<TrashAnomaly> {
    let trash_root = root(vault);
    let Ok(read_dir) = fs::read_dir(&trash_root) else {
        return Vec::new();
    };
    let mut anomalies = Vec::new();
    for entry in read_dir.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        if path.is_dir() {
            if name.parse::<Ulid>().is_ok() && !manifest_path(&trash_root, name).is_file() {
                anomalies.push(TrashAnomaly {
                    id: name.to_owned(),
                    kind: TrashAnomalyKind::PayloadWithoutManifest,
                });
            }
        } else if let Some(id) = name.strip_suffix(".json") {
            let Ok(entry) =
                serde_json::from_slice::<TrashEntry>(&fs::read(&path).unwrap_or_default())
            else {
                continue;
            };
            if entry.id == id && !trash_root.join(id).join(&entry.name).exists() {
                anomalies.push(TrashAnomaly {
                    id: id.to_owned(),
                    kind: TrashAnomalyKind::ManifestWithoutPayload,
                });
            }
        }
    }
    anomalies.sort_by(|left, right| left.id.cmp(&right.id));
    anomalies
}

pub fn list(vault: &Path) -> Vec<TrashEntry> {
    let mut entries = fs::read_dir(root(vault))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| fs::read(entry.path()).ok())
        .filter_map(|bytes| serde_json::from_slice::<TrashEntry>(&bytes).ok())
        .collect::<Vec<_>>();
    entries.sort_by_key(|entry| std::cmp::Reverse(entry.deleted_at_ms));
    entries
}

pub fn restore(vault: &Path, id: &str) -> Result<FsMutationResult, TrashError> {
    if let Some(done) = finish_interrupted_restore(vault, id)? {
        return Ok(done);
    }
    let preview = preview_restore(vault, id)?;
    move_back(vault, id, preview)
}

/// Moves a checked trash payload back to where it was.
fn move_back(
    vault: &Path,
    id: &str,
    preview: TrashRestorePreview,
) -> Result<FsMutationResult, TrashError> {
    let trash_root = root(vault);
    let payload_root = preview.payload.clone();
    let destination_root = preview.destination.clone();
    fs::create_dir_all(preview.destination.parent().ok_or(TrashError::NoParent)?)?;
    // The name may have been taken since the check: the trash entry then stays as it is.
    match crate::atomic_fs::rename_no_replace(&preview.payload, &preview.destination) {
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            return Err(TrashError::Occupied(preview.destination));
        }
        renamed => renamed?,
    }
    let primary_path = if preview.destination.is_dir() {
        preview
            .destination
            .file_name()
            .map(|name| {
                preview
                    .destination
                    .join(format!("{}.md", name.to_string_lossy()))
            })
            .filter(|main| main.is_file())
            .unwrap_or_else(|| preview.destination.clone())
    } else {
        preview.destination.clone()
    };
    let path_changes = preview
        .restored_paths
        .into_iter()
        .filter_map(|old_path| {
            let relative = old_path.strip_prefix(&payload_root).ok()?;
            Some(PathChange {
                old_path: String::new(),
                new_path: path_string(&destination_root.join(relative)),
            })
        })
        .collect();
    fs::remove_file(preview.manifest)?;
    fs::remove_dir(trash_root.join(id))?;
    Ok(FsMutationResult {
        tree_patch: None,
        also_touched: Vec::new(),
        undo: None,
        primary_id: None,
        primary_path: Some(path_string(&primary_path)),
        path_changes,
        deleted_paths: Vec::new(),
        deleted_ids: Vec::new(),
    })
}

/// A restore that renamed the payload back but crashed before removing its
/// manifest leaves a record whose payload is gone while the destination exists.
/// Repeating the restore completes that cleanup instead of failing forever. It
/// only drops the stale record, never any file.
fn finish_interrupted_restore(
    vault: &Path,
    id: &str,
) -> Result<Option<FsMutationResult>, TrashError> {
    id.parse::<Ulid>().map_err(|_| TrashError::InvalidId)?;
    let trash_root = root(vault);
    let manifest = manifest_path(&trash_root, id);
    let Ok(bytes) = fs::read(&manifest) else {
        return Ok(None);
    };
    let Ok(entry) = serde_json::from_slice::<TrashEntry>(&bytes) else {
        return Ok(None);
    };
    let payload_dir = trash_root.join(id);
    let payload_dir_is_empty = match fs::read_dir(&payload_dir) {
        Ok(mut entries) => entries.next().is_none(),
        Err(error) => error.kind() == std::io::ErrorKind::NotFound,
    };
    if entry.id != id || payload_dir.join(&entry.name).exists() || !payload_dir_is_empty {
        return Ok(None);
    }
    let destination = crate::paths::confine_rel(vault, &entry.original_path)?;
    if !destination.exists() {
        return Ok(None);
    }
    // The record carries no content hash, so an item at the original path may
    // be the restored one or a later, different file. Keep the record as
    // evidence under `restored/` instead of deleting it.
    let evidence_dir = trash_root.join("restored");
    fs::create_dir_all(&evidence_dir)?;
    fs::rename(&manifest, evidence_dir.join(format!("{id}.json")))?;
    let _ = fs::remove_dir(&payload_dir);
    Ok(Some(FsMutationResult {
        tree_patch: None,
        also_touched: Vec::new(),
        undo: None,
        primary_id: None,
        primary_path: Some(path_string(&destination)),
        path_changes: Vec::new(),
        deleted_paths: Vec::new(),
        deleted_ids: Vec::new(),
    }))
}

pub fn purge(vault: &Path, id: &str) -> Result<(), TrashError> {
    id.parse::<Ulid>().map_err(|_| TrashError::InvalidId)?;
    let trash_root = root(vault);
    let manifest = manifest_path(&trash_root, id);
    if !manifest.is_file() {
        return Err(TrashError::NotFound);
    }
    fs::remove_file(manifest)?;
    let payload = trash_root.join(id);
    if payload.exists() {
        fs::remove_dir_all(payload)?;
    }
    Ok(())
}

#[cfg(test)]
#[path = "recycle_bin_error_tests.rs"]
mod error_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_orphans_and_completes_an_interrupted_restore_without_deleting_files() {
        let vault = std::env::temp_dir().join(format!("amby-anomaly-{}", Ulid::generate()));
        fs::create_dir_all(&vault).unwrap();
        let note = vault.join("Note.md");
        fs::write(&note, "kept").unwrap();
        assert!(detect_anomalies(&vault).is_empty());

        // Crash after the payload was moved but before the manifest was written.
        let orphan = Ulid::generate().to_string();
        let orphan_dir = root(&vault).join(&orphan);
        fs::create_dir_all(&orphan_dir).unwrap();
        fs::write(orphan_dir.join("Lost.md"), "payload").unwrap();
        assert_eq!(
            detect_anomalies(&vault),
            vec![TrashAnomaly {
                id: orphan.clone(),
                kind: TrashAnomalyKind::PayloadWithoutManifest
            }]
        );
        assert_eq!(fs::read(orphan_dir.join("Lost.md")).unwrap(), b"payload");

        // Crash after a restore renamed the payload back, before manifest removal.
        move_to_trash(&vault, &note).unwrap();
        let id = list(&vault)[0].id.clone();
        let preview = preview_restore(&vault, &id).unwrap();
        fs::rename(&preview.payload, &preview.destination).unwrap();
        assert!(detect_anomalies(&vault)
            .iter()
            .any(|a| a.id == id && a.kind == TrashAnomalyKind::ManifestWithoutPayload));
        let finished = restore(&vault, &id).unwrap();
        assert_eq!(
            finished
                .primary_path
                .map(PathBuf::from)
                .map(|path| path.canonicalize().unwrap()),
            Some(note.canonicalize().unwrap())
        );
        assert_eq!(fs::read(&note).unwrap(), b"kept");
        assert!(list(&vault).is_empty());
        assert!(root(&vault)
            .join("restored")
            .join(format!("{id}.json"))
            .is_file());
        // The unrelated orphan is still untouched.
        assert!(orphan_dir.join("Lost.md").is_file());
        fs::remove_dir_all(&vault).ok();
    }

    // CORE-07: `.amby/trash/<id>.json` is plain JSON in the vault (a shared folder, a backup from
    // someone else). A crafted `name` must never make "Restore" move a file from outside the trash.
    #[test]
    fn restore_refuses_a_manifest_name_that_leaves_the_trash() {
        let base = std::env::temp_dir().join(format!("amby-trash-name-{}", Ulid::generate()));
        let vault = base.join("vault");
        let outside = base.join("secret.txt");
        fs::create_dir_all(&vault).unwrap();
        fs::write(&outside, "secret").unwrap();
        fs::write(vault.join("Inside.md"), "inside").unwrap();
        let trash_root = root(&vault);
        fs::create_dir_all(&trash_root).unwrap();
        for name in [
            outside.to_string_lossy().into_owned(),
            "../../Inside.md".to_string(),
            "a/b.md".to_string(),
            "..".to_string(),
        ] {
            let id = Ulid::generate().to_string();
            fs::create_dir_all(trash_root.join(&id)).unwrap();
            let entry = TrashEntry {
                id: id.clone(),
                original_path: "Restored.md".to_string(),
                deleted_at_ms: 0,
                name,
            };
            fs::write(
                manifest_path(&trash_root, &id),
                serde_json::to_vec(&entry).unwrap(),
            )
            .unwrap();
            assert!(preview_restore(&vault, &id).is_err(), "{}", entry.name);
            assert!(restore(&vault, &id).is_err(), "{}", entry.name);
        }
        assert_eq!(fs::read(&outside).unwrap(), b"secret");
        assert_eq!(fs::read(vault.join("Inside.md")).unwrap(), b"inside");
        assert!(!vault.join("Restored.md").exists());
        fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn deleting_a_sketch_or_canvas_reports_its_path_as_deleted() {
        // The renderer drops open buffers and the tree entry by `deleted_paths`.
        let vault = std::env::temp_dir().join(format!("amby-layer-{}", Ulid::generate()));
        fs::create_dir_all(&vault).unwrap();
        let sketch = vault.join("Draw.excalidraw");
        let canvas = vault.join("Map.canvas");
        fs::write(&sketch, "{}").unwrap();
        fs::write(&canvas, "{}").unwrap();
        let moved = move_to_trash(&vault, &sketch).unwrap();
        assert_eq!(moved.deleted_paths.len(), 1);
        assert!(moved.deleted_paths[0].ends_with("Draw.excalidraw"));
        let removed = delete_permanently(&vault, &canvas).unwrap();
        assert_eq!(removed.deleted_paths.len(), 1);
        assert!(removed.deleted_paths[0].ends_with("Map.canvas"));
        fs::remove_dir_all(&vault).ok();
    }

    #[test]
    fn permanent_delete_removes_item_without_a_trash_copy() {
        let vault = std::env::temp_dir().join(format!("amby-perm-{}", Ulid::generate()));
        let tree = vault.join("Folder");
        fs::create_dir_all(&tree).unwrap();
        fs::write(tree.join("Note.md"), "note").unwrap();
        let outside = vault.join("keep.md");
        fs::write(&outside, "keep").unwrap();
        let deleted = delete_permanently(&vault, &tree).unwrap();
        assert_eq!(deleted.deleted_paths.len(), 1);
        assert!(!tree.exists());
        assert!(list(&vault).is_empty(), "permanent delete keeps no copy");
        assert_eq!(fs::read(&outside).unwrap(), b"keep");
        assert!(delete_permanently(&vault, &tree).is_err());
        fs::remove_dir_all(&vault).ok();
    }

    #[cfg(unix)]
    #[test]
    fn permanent_delete_refuses_a_symlink_instead_of_removing_its_target() {
        let vault = std::env::temp_dir().join(format!("amby-perm-link-{}", Ulid::generate()));
        let folder = vault.join("Folder");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("Note.md"), "keep").unwrap();
        let link = vault.join("link");
        std::os::unix::fs::symlink(&folder, &link).unwrap();
        assert!(reject_symlink_for_permanent_delete(&link).is_err());
        assert!(reject_symlink_for_permanent_delete(&folder).is_ok());
        assert_eq!(fs::read(folder.join("Note.md")).unwrap(), b"keep");
        fs::remove_dir_all(&vault).ok();
    }

    #[test]
    fn permanent_delete_rejects_paths_outside_the_vault() {
        let base = std::env::temp_dir().join(format!("amby-perm-out-{}", Ulid::generate()));
        let vault = base.join("vault");
        fs::create_dir_all(&vault).unwrap();
        let outside = base.join("outside.md");
        fs::write(&outside, "keep").unwrap();
        assert!(delete_permanently(&vault, &outside).is_err());
        assert_eq!(fs::read(&outside).unwrap(), b"keep");
        fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn restores_a_deleted_tree_with_its_attachment() {
        let vault = std::env::temp_dir().join(format!("amby-trash-{}", Ulid::generate()));
        let tree = vault.join("Folder");
        fs::create_dir_all(tree.join("assets")).unwrap();
        fs::write(tree.join("Note.md"), "note").unwrap();
        fs::write(tree.join("assets/image.png"), "image").unwrap();
        let deleted = move_to_trash(&vault, &tree).unwrap();
        assert_eq!(deleted.deleted_paths.len(), 1);
        let entry = list(&vault).pop().unwrap();

        let restored = restore(&vault, &entry.id).unwrap();
        assert_eq!(restored.path_changes.len(), 1);
        assert_eq!(fs::read_to_string(tree.join("Note.md")).unwrap(), "note");
        assert_eq!(
            fs::read_to_string(tree.join("assets/image.png")).unwrap(),
            "image"
        );
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn trashing_a_super_note_moves_and_restores_the_entire_bundle() {
        let vault = std::env::temp_dir().join(format!("amby-trash-bundle-{}", Ulid::generate()));
        let bundle = vault.join("Parent");
        fs::create_dir_all(bundle.join("assets")).unwrap();
        let main = bundle.join("Parent.md");
        fs::write(&main, "main").unwrap();
        fs::write(bundle.join("Parent.canvas"), "canvas").unwrap();
        fs::write(bundle.join("Parent.excalidraw"), "draw").unwrap();
        fs::write(bundle.join("Child.md"), "child").unwrap();
        fs::write(bundle.join("assets/image.png"), "image").unwrap();

        let deleted = move_to_trash(&vault, &main).unwrap();

        assert!(!bundle.exists());
        // Two notes and the canvas and sketch layers of the bundle.
        assert_eq!(deleted.deleted_paths.len(), 4);
        let entry = list(&vault).pop().unwrap();
        let restored = restore(&vault, &entry.id).unwrap();

        assert_eq!(
            Path::new(restored.primary_path.as_deref().unwrap())
                .canonicalize()
                .unwrap(),
            main.canonicalize().unwrap()
        );
        assert_eq!(fs::read_to_string(&main).unwrap(), "main");
        assert_eq!(
            fs::read_to_string(bundle.join("Parent.canvas")).unwrap(),
            "canvas"
        );
        assert_eq!(
            fs::read_to_string(bundle.join("Parent.excalidraw")).unwrap(),
            "draw"
        );
        assert_eq!(
            fs::read_to_string(bundle.join("Child.md")).unwrap(),
            "child"
        );
        assert_eq!(
            fs::read_to_string(bundle.join("assets/image.png")).unwrap(),
            "image"
        );
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn trash_root_failure_keeps_the_source_intact() {
        let vault = std::env::temp_dir().join(format!("amby-trash-failure-{}", Ulid::generate()));
        fs::create_dir_all(vault.join(".amby")).unwrap();
        let source = vault.join("Note.md");
        fs::write(&source, "precious content").unwrap();
        fs::write(root(&vault), "blocks trash directory creation").unwrap();

        assert!(move_to_trash(&vault, &source).is_err());
        assert_eq!(fs::read_to_string(&source).unwrap(), "precious content");
        assert!(root(&vault).is_file());
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn restore_collision_keeps_both_original_and_trashed_bytes() {
        let vault = std::env::temp_dir().join(format!("amby-trash-collision-{}", Ulid::generate()));
        fs::create_dir_all(&vault).unwrap();
        let source = vault.join("Note.md");
        fs::write(&source, "original bytes").unwrap();
        move_to_trash(&vault, &source).unwrap();
        let entry = list(&vault).pop().unwrap();
        fs::write(&source, "new external bytes").unwrap();

        assert!(restore(&vault, &entry.id).is_err());
        assert_eq!(fs::read_to_string(&source).unwrap(), "new external bytes");
        assert_eq!(
            fs::read_to_string(root(&vault).join(&entry.id).join("Note.md")).unwrap(),
            "original bytes"
        );
        assert_eq!(list(&vault).len(), 1);
        fs::remove_dir_all(vault).unwrap();
    }

    /// A vault with one file in the trash, the check of its restore already passed.
    fn checked_restore() -> (PathBuf, String, TrashRestorePreview) {
        let vault = std::env::temp_dir().join(format!("amby-restore-taken-{}", Ulid::generate()));
        fs::create_dir_all(&vault).unwrap();
        let vault = vault.canonicalize().unwrap();
        let id = Ulid::generate().to_string();
        let container = root(&vault).join(&id);
        fs::create_dir_all(&container).unwrap();
        fs::write(container.join("Note.md"), "trashed").unwrap();
        let entry = TrashEntry {
            id: id.clone(),
            original_path: "Note.md".to_owned(),
            deleted_at_ms: 1,
            name: "Note.md".to_owned(),
        };
        fs::write(
            manifest_path(&root(&vault), &id),
            serde_json::to_vec(&entry).unwrap(),
        )
        .unwrap();
        let preview = preview_restore(&vault, &id).unwrap();
        (vault, id, preview)
    }

    #[test]
    fn a_name_taken_after_the_check_is_not_replaced_and_the_entry_stays() {
        let (vault, id, preview) = checked_restore();
        let note = vault.join("Note.md");
        fs::write(&note, "new").unwrap();
        let result = move_back(&vault, &id, preview);
        assert_eq!(fs::read_to_string(&note).unwrap(), "new");
        assert!(matches!(result, Err(TrashError::Occupied(_))));
        assert_eq!(list(&vault).len(), 1);
        fs::remove_file(&note).unwrap();
        restore(&vault, &id).unwrap();
        assert_eq!(fs::read_to_string(&note).unwrap(), "trashed");
        fs::remove_dir_all(vault).unwrap();
    }
}
