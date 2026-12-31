use std::fs;
use std::path::Path;

use super::error::ItemError;
use crate::icons_favorites::{FolderRemap, MovedFolderMetadata};
use crate::model::FsMutationResult;

use super::path_ops::{file_name, file_stem, rename_path_case_safe};
use super::scan::{is_bundle_main_note, is_bundle_main_path_in, is_markdown};

pub fn rollback_rename_item(
    vault: &Path,
    original_path: &Path,
    result: &FsMutationResult,
) -> Result<(), ItemError> {
    rollback_rename_with_metadata(vault, original_path, result, None)
}

pub fn rollback_rename_with_metadata(
    vault: &Path,
    original_path: &Path,
    result: &FsMutationResult,
    moved: Option<&MovedFolderMetadata>,
) -> Result<(), ItemError> {
    let current = result
        .primary_path
        .as_deref()
        .map(Path::new)
        .ok_or_else(|| ItemError::Refused("Rename result has no primary path".into()))?;
    // A root note named like the vault was renamed as a plain file (CORE-01).
    if is_bundle_main_path_in(vault, original_path) {
        let old_dir = original_path
            .parent()
            .ok_or_else(|| ItemError::Refused("Bundle note has no parent".into()))?;
        let new_dir = current
            .parent()
            .ok_or_else(|| ItemError::Refused("Renamed bundle note has no parent".into()))?;
        let metadata = FolderRemap::prepare_selected(vault, new_dir, old_dir, moved)?;
        metadata.reverse_with(vault, || {
            for change in &result.path_changes {
                let previous = Path::new(&change.old_path);
                let renamed = Path::new(&change.new_path);
                if previous.parent() == Some(old_dir) && renamed.parent() == Some(new_dir) {
                    let old_name = previous
                        .file_name()
                        .ok_or_else(|| ItemError::Refused("Bundle file has no name".into()))?;
                    let new_name = renamed
                        .file_name()
                        .ok_or_else(|| ItemError::Refused("Bundle file has no name".into()))?;
                    if old_name != new_name {
                        rename_path_case_safe(renamed, &new_dir.join(old_name))?;
                    }
                }
            }
            rename_path_case_safe(new_dir, old_dir)
        })
    } else if current.is_dir() {
        let metadata = FolderRemap::prepare_selected(vault, current, original_path, moved)?;
        metadata.reverse_with(vault, || rename_path_case_safe(current, original_path))
    } else {
        rename_path_case_safe(current, original_path)
    }
}

pub(crate) fn converted_move_target(
    original_target: &Path,
    path_changes: &[crate::model::PathChange],
) -> Option<std::path::PathBuf> {
    if !is_markdown(original_target) {
        return None;
    }
    let dir = original_target.parent()?.join(original_target.file_stem()?);
    path_changes
        .iter()
        .any(|change| {
            Path::new(&change.old_path) == original_target
                && Path::new(&change.new_path).parent() == Some(dir.as_path())
        })
        .then_some(dir)
}

/// Undo a completed move after a later transaction stage fails.
pub fn rollback_move_item(
    vault: &Path,
    original_source: &Path,
    original_target: &Path,
    result: &FsMutationResult,
) -> Result<(), ItemError> {
    rollback_move_with_metadata(vault, original_source, original_target, result, None)
}

pub fn rollback_move_with_metadata(
    vault: &Path,
    original_source: &Path,
    original_target: &Path,
    result: &FsMutationResult,
    moved: Option<&MovedFolderMetadata>,
) -> Result<(), ItemError> {
    let source_root = if is_bundle_main_path_in(vault, original_source) {
        original_source
            .parent()
            .ok_or_else(|| ItemError::Refused("Bundle note has no parent".into()))?
            .to_path_buf()
    } else {
        original_source.to_path_buf()
    };
    let converted_target = converted_move_target(original_target, &result.path_changes);
    let target_dir = if let Some(dir) = &converted_target {
        dir.clone()
    } else if original_target.is_file() {
        if is_bundle_main_note(original_target) {
            original_target
                .parent()
                .ok_or_else(|| ItemError::Refused("Bundle note has no parent".into()))?
                .to_path_buf()
        } else {
            original_target
                .parent()
                .ok_or_else(|| ItemError::Refused("Note has no parent".into()))?
                .join(file_stem(original_target)?)
        }
    } else {
        original_target.to_path_buf()
    };
    let moved_root = target_dir.join(file_name(&source_root)?);
    let move_back = || -> Result<(), ItemError> {
        Ok(crate::atomic_fs::rename_no_replace(
            &moved_root,
            &source_root,
        )?)
    };
    if moved_root.is_dir() {
        let metadata = FolderRemap::prepare_selected(vault, &moved_root, &source_root, moved)?;
        metadata.reverse_with(vault, move_back)?;
    } else {
        move_back()?;
    }

    // A standalone target was temporarily made into a bundle for the move.
    if converted_target.is_some() {
        let stem = file_stem(original_target)?;
        let bundled_target = target_dir.join(format!("{stem}.md"));
        crate::atomic_fs::rename_no_replace(&bundled_target, original_target)?;
        fs::remove_dir(&target_dir)?;
    }
    Ok(())
}
