use std::path::{Path, PathBuf};

use super::error::ItemError;
use crate::icons_favorites::{FolderRemap, MovedFolderMetadata};
use crate::model::{FsMutationResult, PathChange};

use super::notes::{ensure_bundle_path, resolve_item_root, rollback_bundle_promotion};
use super::path_ops::{
    ensure_rename_target_available, file_name, file_stem, rename_path_case_safe,
};
use super::path_string;
use super::planning::{
    bundle_rename_path_changes, collect_refactor_paths, path_changes_for_prefix,
};
use super::scan::{is_bundle_main_note, is_bundle_main_note_in, is_vault_root};

#[cfg(test)]
thread_local! {
    static FAIL_BUNDLE_RENAME_BEFORE_INNER_STEP: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

#[cfg(test)]
pub(super) fn fail_bundle_rename_before_inner_step(step: usize) {
    FAIL_BUNDLE_RENAME_BEFORE_INNER_STEP.with(|requested| requested.set(step));
}

fn rename_bundle_file(current: &Path, renamed: &Path, _step: usize) -> Result<(), ItemError> {
    #[cfg(test)]
    if FAIL_BUNDLE_RENAME_BEFORE_INNER_STEP.with(|requested| requested.get()) == _step {
        return Err(ItemError::Refused(format!(
            "injected bundle rename failure before inner step {_step}"
        )));
    }
    rename_path_case_safe(current, renamed)
}

fn rollback_partial_bundle_rename(
    new_dir: &Path,
    old_dir: &Path,
    renamed_inside_new_dir: &[(PathBuf, PathBuf)],
) -> Result<(), ItemError> {
    for (current, previous) in renamed_inside_new_dir.iter().rev() {
        if current.exists() {
            rename_path_case_safe(current, previous)?;
        }
    }
    rename_path_case_safe(new_dir, old_dir)
}

pub fn rename_item_impl(
    vault: &Path,
    path: &Path,
    new_name: &str,
) -> Result<FsMutationResult, ItemError> {
    rename_item_recording_metadata(vault, path, new_name, &mut MovedFolderMetadata::default())
}

pub fn rename_item_recording_metadata(
    vault: &Path,
    path: &Path,
    new_name: &str,
    moved_metadata: &mut MovedFolderMetadata,
) -> Result<FsMutationResult, ItemError> {
    let trimmed = super::path_ops::validate_item_name("item", new_name)?;
    if is_vault_root(vault, path) {
        return Err(ItemError::Refused(
            "The vault itself cannot be renamed".to_string(),
        ));
    }

    if is_bundle_main_note_in(vault, path) {
        let bundle_dir = path
            .parent()
            .ok_or_else(|| ItemError::Refused("Bundle note has no parent".to_string()))?;
        let parent = bundle_dir
            .parent()
            .ok_or_else(|| ItemError::Refused("Bundle has no parent".to_string()))?;
        let old_stem = file_stem(path)?;
        let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("md");
        let new_dir = parent.join(trimmed);
        crate::paths::confine(vault, &new_dir)?;
        let new_main = new_dir.join(format!("{trimmed}.{ext}"));

        ensure_rename_target_available(bundle_dir, &new_dir)?;

        let old_paths = collect_refactor_paths(bundle_dir)?;
        let path_changes =
            bundle_rename_path_changes(&old_paths, bundle_dir, &new_dir, &old_stem, trimmed);

        let rename_specs = path_changes
            .iter()
            .filter_map(|change| {
                let old_path = Path::new(&change.old_path);
                let new_path = Path::new(&change.new_path);
                let old_name = old_path.file_name()?;
                let new_name = new_path.file_name()?;
                if old_path.parent() != Some(bundle_dir) || old_name == new_name {
                    return None;
                }
                Some((old_path.to_path_buf(), bundle_dir.join(new_name)))
            })
            .collect::<Vec<_>>();
        for (old_path, new_path) in &rename_specs {
            ensure_rename_target_available(old_path, new_path)?;
        }

        let metadata = FolderRemap::prepare(vault, bundle_dir, &new_dir)?;
        rename_path_case_safe(bundle_dir, &new_dir)?;

        let mut renamed_inside_new_dir = Vec::new();
        let mut inner_step = 0;
        for (old_path, new_path) in rename_specs {
            let old_name = old_path
                .file_name()
                .ok_or_else(|| ItemError::Refused("Bundle file has no name".into()))?;
            let new_name = new_path
                .file_name()
                .ok_or_else(|| ItemError::Refused("Bundle file has no name".into()))?;
            let current = new_dir.join(old_name);
            let renamed = new_dir.join(new_name);
            if current == renamed {
                continue;
            }
            inner_step += 1;
            if let Err(error) = rename_bundle_file(&current, &renamed, inner_step) {
                return Err(
                    match rollback_partial_bundle_rename(
                        &new_dir,
                        bundle_dir,
                        &renamed_inside_new_dir,
                    ) {
                        Ok(()) => error.context("Could not rename bundle file"),
                        Err(rollback_error) => ItemError::Unfinished(format!(
                            "Could not rename bundle file: {error}; rollback failed: {rollback_error}"
                        )),
                    },
                );
            }
            renamed_inside_new_dir.push((renamed, current));
        }

        *moved_metadata = match metadata.publish(vault) {
            Ok(moved) => moved,
            Err(error) => {
                rollback_partial_bundle_rename(&new_dir, bundle_dir, &renamed_inside_new_dir)
                    .map_err(|rollback| {
                        ItemError::Unfinished(format!(
                            "{error}; folder rollback failed: {rollback}"
                        ))
                    })?;
                return Err(error.into());
            }
        };

        // A same-stem JSON file may belong to another app. Preserve its bytes
        // while moving it with the group; only the legacy manifest was already
        // updated here before same-stem files became part of the rename.
        let manifest_path = new_dir.join("ambd.json");
        // The folder rename already happened and must be reported; a manifest
        // display-name that could not be refreshed is logged, not fatal.
        if let Err(error) = rewrite_manifest_name(&manifest_path, trimmed) {
            tracing::warn!(event = "database_manifest_name_update_failed", error = %error);
        }

        Ok(FsMutationResult {
            tree_patch: None,
            also_touched: Vec::new(),
            undo: None,
            primary_id: None,
            primary_path: Some(path_string(&new_main)),
            path_changes,
            deleted_paths: Vec::new(),
            deleted_ids: Vec::new(),
        })
    } else if path.is_file() {
        let parent = path
            .parent()
            .ok_or_else(|| ItemError::Refused("File has no parent".to_string()))?;
        let ext = path
            .extension()
            .map(|e| format!(".{}", e.to_string_lossy()))
            .unwrap_or_default();
        let new_path = parent.join(format!("{trimmed}{ext}"));
        crate::paths::confine(vault, &new_path)?;
        ensure_rename_target_available(path, &new_path)?;
        rename_path_case_safe(path, &new_path)?;
        Ok(FsMutationResult {
            tree_patch: None,
            also_touched: Vec::new(),
            undo: None,
            primary_id: None,
            primary_path: Some(path_string(&new_path)),
            path_changes: vec![PathChange {
                old_path: path_string(path),
                new_path: path_string(&new_path),
            }],
            deleted_paths: Vec::new(),
            deleted_ids: Vec::new(),
        })
    } else if path.is_dir() {
        let parent = path
            .parent()
            .ok_or_else(|| ItemError::Refused("Folder has no parent".to_string()))?;
        let new_path = parent.join(trimmed);
        crate::paths::confine(vault, &new_path)?;
        ensure_rename_target_available(path, &new_path)?;
        let old_markdown_paths = collect_refactor_paths(path)?;
        let path_changes = path_changes_for_prefix(&old_markdown_paths, path, &new_path);
        let metadata = FolderRemap::prepare(vault, path, &new_path)?;
        rename_path_case_safe(path, &new_path)?;
        *moved_metadata = match metadata.publish(vault) {
            Ok(moved) => moved,
            Err(error) => {
                rename_path_case_safe(&new_path, path).map_err(|rollback| {
                    ItemError::Unfinished(format!("{error}; folder rollback failed: {rollback}"))
                })?;
                return Err(error.into());
            }
        };
        let old_name = file_name(path).unwrap_or_default();
        let old_named_json = new_path.join(format!("{old_name}.json"));
        let new_named_json = new_path.join(format!("{trimmed}.json"));
        if old_named_json.is_file() && old_named_json != new_named_json {
            let _ = rename_path_case_safe(&old_named_json, &new_named_json);
        }
        let old_named_db = new_path.join(format!("{old_name}.database"));
        let new_named_db = new_path.join(format!("{trimmed}.database"));
        if old_named_db.is_file() && old_named_db != new_named_db {
            let _ = rename_path_case_safe(&old_named_db, &new_named_db);
        }
        let manifest_path = if new_named_json.is_file() {
            new_named_json
        } else if new_named_db.is_file() {
            new_named_db
        } else {
            new_path.join("ambd.json")
        };
        // The folder rename already happened and must be reported; a manifest
        // display-name that could not be refreshed is logged, not fatal.
        if let Err(error) = rewrite_manifest_name(&manifest_path, trimmed) {
            tracing::warn!(event = "database_manifest_name_update_failed", error = %error);
        }
        Ok(FsMutationResult {
            tree_patch: None,
            also_touched: Vec::new(),
            undo: None,
            primary_id: None,
            primary_path: Some(path_string(&new_path)),
            path_changes,
            deleted_paths: Vec::new(),
            deleted_ids: Vec::new(),
        })
    } else {
        Err(ItemError::NotFound(format!(
            "Path not found: {}",
            path_string(path)
        )))
    }
}

pub fn move_item_impl(
    vault: &Path,
    source_path: &Path,
    target_path: &Path,
) -> Result<FsMutationResult, ItemError> {
    move_item_recording_metadata(
        vault,
        source_path,
        target_path,
        &mut MovedFolderMetadata::default(),
    )
}

pub fn move_item_recording_metadata(
    vault: &Path,
    source_path: &Path,
    target_path: &Path,
    moved_metadata: &mut MovedFolderMetadata,
) -> Result<FsMutationResult, ItemError> {
    let target_dir = if target_path.is_file() {
        let promoted_target = !is_bundle_main_note(target_path);
        let (main_note, mut target_changes) = ensure_bundle_path(target_path)?;
        let dir = main_note
            .parent()
            .ok_or_else(|| {
                ItemError::Refused(format!(
                    "Bundle note has no parent: {}",
                    path_string(&main_note)
                ))
            })?
            .to_path_buf();
        let mut result = match move_item_to_dir(vault, source_path, &dir, moved_metadata) {
            Ok(result) => result,
            Err(error) => {
                if promoted_target {
                    if let Err(rollback_error) = rollback_bundle_promotion(target_path, &main_note)
                    {
                        return Err(ItemError::Unfinished(format!(
                            "Move failed: {error}; target bundle rollback failed: {rollback_error}"
                        )));
                    }
                }
                return Err(error);
            }
        };
        result.path_changes.splice(0..0, target_changes.drain(..));
        return Ok(result);
    } else {
        target_path.to_path_buf()
    };

    move_item_to_dir(vault, source_path, &target_dir, moved_metadata)
}

fn move_item_to_dir(
    vault: &Path,
    source_path: &Path,
    target_dir: &Path,
    moved_metadata: &mut MovedFolderMetadata,
) -> Result<FsMutationResult, ItemError> {
    if !target_dir.is_dir() {
        return Err(ItemError::Refused(format!(
            "Target is not a directory: {}",
            path_string(target_dir)
        )));
    }

    let source_root = resolve_item_root(vault, source_path);
    if is_vault_root(vault, &source_root) {
        return Err(ItemError::Refused(
            "The vault itself cannot be moved".to_string(),
        ));
    }
    if !source_root.exists() {
        return Err(ItemError::NotFound(format!(
            "Source not found: {}",
            path_string(source_path)
        )));
    }
    if target_dir.starts_with(&source_root) {
        return Err(ItemError::Refused(
            "Cannot move an item into itself".to_string(),
        ));
    }

    let source_name = file_name(&source_root)?;
    let destination = target_dir.join(source_name);
    if destination.exists() {
        return Err(ItemError::AlreadyExists(format!(
            "Target already exists: {}",
            path_string(&destination)
        )));
    }

    let markdown_paths = collect_refactor_paths(&source_root)?;
    let path_changes = path_changes_for_prefix(&markdown_paths, &source_root, &destination);
    let metadata = source_root
        .is_dir()
        .then(|| FolderRemap::prepare(vault, &source_root, &destination))
        .transpose()?;
    let bundle_main = is_bundle_main_note_in(vault, source_path);
    crate::atomic_fs::rename_no_replace(&source_root, &destination)?;
    if let Some(metadata) = metadata {
        *moved_metadata = match metadata.publish(vault) {
            Ok(moved) => moved,
            Err(error) => {
                crate::atomic_fs::rename_no_replace(&destination, &source_root).map_err(
                    |rollback| {
                        ItemError::Unfinished(format!(
                            "{error}; folder rollback failed: {rollback}"
                        ))
                    },
                )?;
                return Err(error.into());
            }
        };
    }

    let primary_path = if bundle_main {
        let stem = file_stem(source_path)?;
        let ext = source_path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("md");
        Some(path_string(&destination.join(format!("{stem}.{ext}"))))
    } else {
        Some(path_string(&destination))
    };

    Ok(FsMutationResult {
        tree_patch: None,
        also_touched: Vec::new(),
        undo: None,
        primary_id: None,
        primary_path,
        path_changes,
        deleted_paths: Vec::new(),
        deleted_ids: Vec::new(),
    })
}

// ── Assets ────────────────────────────────────────────────────────────────

/// Updates the display `name` of a renamed database manifest. A manifest that
/// cannot be parsed is left untouched (preserved, not repaired). The write is
/// atomic so a crash can never leave a truncated manifest, and a failure is
/// returned so callers can log it; the folder rename already happened.
pub(super) fn rewrite_manifest_name(manifest_path: &Path, name: &str) -> Result<(), ItemError> {
    if !manifest_path.is_file() {
        return Ok(());
    }
    let Ok(bytes) = std::fs::read(manifest_path) else {
        return Ok(());
    };
    let Some(pretty) = render_manifest_name(&bytes, name)? else {
        return Ok(());
    };
    crate::atomic_fs::replace_unchanged(manifest_path, &bytes, pretty.as_bytes()).map_err(|error| {
        let detail = format!("Renamed, but could not update the database manifest name: {error}");
        ItemError::Refused(detail)
    })
}

pub(crate) fn render_manifest_name(bytes: &[u8], name: &str) -> Result<Option<String>, ItemError> {
    let Ok(mut value) = serde_json::from_slice::<serde_json::Value>(bytes) else {
        return Ok(None);
    };
    let Some(object) = value.as_object_mut() else {
        return Ok(None);
    };
    if object.get("name").and_then(serde_json::Value::as_str) == Some(name) {
        return Ok(None);
    }
    object.insert(
        "name".to_string(),
        serde_json::Value::String(name.to_string()),
    );
    serde_json::to_string_pretty(&value)
        .map(Some)
        .map_err(|error| ItemError::Refused(error.to_string()))
}
