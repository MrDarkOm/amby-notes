use crate::bundle::path_string;
use crate::model::FsMutationResult;
use crate::recycle_bin::TrashError;
use std::path::Path;

/// Move a vault item into the operating system's trash instead of keeping a
/// second application-owned copy. The preview is shared with the archive
/// implementation so bundles and their Markdown index entries are handled in
/// exactly the same way.
pub fn move_to_system_trash_scoped(
    vault: &Path,
    path: &Path,
    scope: crate::recycle_bin::TrashScope,
) -> Result<FsMutationResult, TrashError> {
    move_to_system_trash_with(vault, path, scope, move_path)
}

fn move_to_system_trash_with(
    vault: &Path,
    path: &Path,
    scope: crate::recycle_bin::TrashScope,
    trash: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<FsMutationResult, TrashError> {
    let preview = crate::recycle_bin::preview_move_to_trash_scoped(vault, path, scope)?;
    let deleted_paths = preview
        .deleted_paths
        .iter()
        .map(|path| path_string(path))
        .collect();
    trash(&preview.original_path).map_err(TrashError::SystemRefused)?;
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

/// The operating system's trash as a port (docs/sync-plan.md, К3, К6): macOS Trash, Windows Recycle
/// Bin, freedesktop `trash`. Tests inject their own so no test touches the real trash.
pub trait SystemTrash: Send + Sync {
    /// Moves the file or folder at the absolute `path` into the system trash. `Err` means the
    /// trash cannot take it (no such trash, a network volume, a refusal of the system): the caller
    /// then never destroys the item (К3: a remote deletion falls back to `.amby/trash/`).
    fn trash(&self, path: &Path) -> Result<(), String>;
}

/// The real system trash (К3, К6).
pub struct OsTrash;

impl SystemTrash for OsTrash {
    fn trash(&self, path: &Path) -> Result<(), String> {
        move_path(path)
    }
}

/// A system trash that refuses everything: what `VaultFs` asks in the tests of the application
/// (К11 (и)), so no test touches the real trash.
#[cfg(any(test, feature = "test-support"))]
pub struct RefusingTrash;

#[cfg(any(test, feature = "test-support"))]
impl SystemTrash for RefusingTrash {
    fn trash(&self, _path: &Path) -> Result<(), String> {
        Err("the system trash is not used in tests".to_string())
    }
}

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows::move_path;

#[cfg(any(test, target_os = "windows"))]
const FIXED_DRIVE_REQUIRED: &str = "The system Recycle Bin requires a fixed local drive";
#[cfg(any(test, target_os = "windows"))]
const BIN_UNAVAILABLE: &str = "The volume's Recycle Bin is unavailable";

#[cfg(any(test, target_os = "windows"))]
fn check_recycle_eligibility(
    fixed_drive: bool,
    bin_present: bool,
    nuke_on_delete: bool,
    capacity_bytes: u64,
    item_bytes: u64,
) -> Result<(), &'static str> {
    if !fixed_drive {
        return Err(FIXED_DRIVE_REQUIRED);
    }
    if !bin_present {
        return Err(BIN_UNAVAILABLE);
    }
    if nuke_on_delete {
        return Err("The Recycle Bin is configured to delete items immediately");
    }
    if capacity_bytes == 0 || item_bytes > capacity_bytes {
        return Err("The item is too large for the volume's Recycle Bin");
    }
    Ok(())
}

#[cfg(any(test, target_os = "windows"))]
fn recycle_entry_bytes(
    is_symlink: bool,
    is_dir: bool,
    _has_reparse_attribute: bool,
    len: u64,
) -> u64 {
    // The reparse attribute alone says nothing about the logical file size.
    if is_symlink || is_dir {
        0
    } else {
        len
    }
}

#[cfg(target_os = "macos")]
fn move_path(path: &Path) -> Result<(), String> {
    // The system call first: it needs neither Finder nor the Automation permission and
    // reports why it failed. Finder remains a second try, and the error that comes back
    // names both reasons, so a failure can be understood instead of guessed.
    let direct = trash_with_file_manager(path);
    let Err(direct_error) = direct else {
        return Ok(());
    };
    match trash_with_finder(path) {
        Ok(()) => Ok(()),
        Err(finder_error) => {
            let message = format!(
                "Could not move {} to the system Trash: {direct_error}; Finder: {finder_error}",
                path_string(path)
            );
            tracing::warn!(event = "system_trash_failed", path = %path.display(), error = %message);
            Err(message)
        }
    }
}

#[cfg(target_os = "macos")]
fn trash_with_file_manager(path: &Path) -> Result<(), String> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};

    let text = NSString::from_str(&path.to_string_lossy());
    let url = NSURL::fileURLWithPath(&text);
    NSFileManager::defaultManager()
        .trashItemAtURL_resultingItemURL_error(&url, None)
        .map_err(|error| error.localizedDescription().to_string())
}

#[cfg(target_os = "macos")]
fn trash_with_finder(path: &Path) -> Result<(), String> {
    let path_text = path.to_string_lossy().into_owned();
    let script = r#"on run argv
tell application "Finder" to delete (POSIX file (item 1 of argv) as alias)
end run"#;
    let output = std::process::Command::new("osascript")
        .args(["-e", script, &path_text])
        .output()
        .map_err(|error| error.to_string())?;
    if output.status.success() {
        return Ok(());
    }
    let reason = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Err(if reason.is_empty() {
        format!("osascript exited with {}", output.status)
    } else {
        reason
    })
}

#[cfg(target_os = "linux")]
fn move_path(path: &Path) -> Result<(), String> {
    let status = std::process::Command::new("gio")
        .arg("trash")
        .arg(path)
        .status()
        .map_err(|error| error.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err(format!(
            "Could not move {} to the system Trash",
            path_string(path)
        ))
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
fn move_path(path: &Path) -> Result<(), String> {
    Err(format!(
        "Moving {} to the system Trash is not supported on this platform",
        path_string(path)
    ))
}

#[cfg(all(test, target_os = "macos"))]
mod macos_tests {
    use super::{trash_with_file_manager, trash_with_finder};

    #[test]
    fn missing_item_reports_why_instead_of_failing_silently() {
        let missing = std::env::temp_dir().join("amby-trash-missing-item.md");
        let direct = trash_with_file_manager(&missing).unwrap_err();
        assert!(!direct.trim().is_empty());
        let finder = trash_with_finder(&missing).unwrap_err();
        assert!(!finder.trim().is_empty());
    }

    #[test]
    fn file_manager_moves_a_file_with_a_non_ascii_name_without_finder() {
        let dir = std::env::temp_dir().join(format!("amby-trash-{}", ulid::Ulid::generate()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("Тест файл.md");
        std::fs::write(&file, "x").unwrap();
        trash_with_file_manager(&file).unwrap();
        assert!(!file.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod windows_policy_tests {
    use super::{check_recycle_eligibility, recycle_entry_bytes};

    #[test]
    fn recycling_counts_links_and_directories_as_zero_bytes() {
        for has_reparse_attribute in [false, true] {
            assert_eq!(
                recycle_entry_bytes(true, false, has_reparse_attribute, 4096),
                0
            );
            assert_eq!(
                recycle_entry_bytes(true, true, has_reparse_attribute, 4096),
                0
            );
            assert_eq!(
                recycle_entry_bytes(false, true, has_reparse_attribute, 4096),
                0
            );
        }
    }

    #[test]
    fn recycling_counts_logical_file_size_regardless_of_reparse_attribute() {
        assert_eq!(recycle_entry_bytes(false, false, true, 4096), 4096);
        assert_eq!(recycle_entry_bytes(false, false, false, 4096), 4096);
    }

    #[test]
    fn recycling_requires_a_fixed_drive_and_an_available_bin() {
        for fixed_drive in [false, true] {
            for bin_present in [false, true] {
                assert_eq!(
                    check_recycle_eligibility(fixed_drive, bin_present, false, 10, 1).is_ok(),
                    fixed_drive && bin_present
                );
            }
        }
    }

    #[test]
    fn recycling_refuses_immediate_deletion_and_items_over_capacity() {
        assert!(check_recycle_eligibility(true, true, true, 10, 1).is_err());
        assert!(check_recycle_eligibility(true, true, false, 10, 11).is_err());
        assert!(check_recycle_eligibility(true, true, false, 0, 0).is_err());
        assert!(check_recycle_eligibility(true, true, false, 10, 10).is_ok());
    }
}

#[cfg(test)]
mod scope_tests {
    use super::*;
    use crate::recycle_bin::TrashScope;
    use std::fs;

    #[test]
    fn exact_file_scope_sends_only_the_selected_file_to_system_trash() {
        let vault = std::env::temp_dir().join(format!(
            "amby-system-trash-scope-{}",
            ulid::Ulid::generate()
        ));
        let bundle = vault.join("Note");
        fs::create_dir_all(&bundle).unwrap();
        let note = bundle.join("Note.md");
        fs::write(&note, "note").unwrap();
        let canonical_note = note.canonicalize().unwrap();
        fs::write(bundle.join("Note.canvas"), "canvas").unwrap();
        let result = move_to_system_trash_with(&vault, &note, TrashScope::ExactFile, |path| {
            assert_eq!(path, canonical_note);
            fs::remove_file(path).map_err(|error| error.to_string())
        })
        .unwrap();
        assert_eq!(result.deleted_paths, vec![path_string(&canonical_note)]);
        assert!(bundle.join("Note.canvas").is_file());
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn a_refusal_of_the_system_has_its_own_code_and_a_wrong_path_does_not() {
        use crate::storage_error::{StorageError, StorageErrorCode};
        let vault = std::env::temp_dir().join(format!("amby-no-trash-{}", ulid::Ulid::generate()));
        fs::create_dir_all(vault.join("Folder")).unwrap();
        let note = vault.join("Folder/Note.md");
        fs::write(&note, "note").unwrap();
        let refuse = |_: &Path| Err("No such file or directory (os error 2)".to_string());

        let refused = move_to_system_trash_with(&vault, &note, TrashScope::ExactFile, refuse)
            .err()
            .unwrap();
        assert_eq!(
            StorageError::from(refused).code,
            StorageErrorCode::TrashUnavailable
        );
        assert_eq!(fs::read_to_string(&note).unwrap(), "note");
        let whole = move_to_system_trash_with(&vault, &vault, TrashScope::Item, refuse)
            .err()
            .unwrap();
        assert_ne!(
            StorageError::from(whole).code,
            StorageErrorCode::TrashUnavailable
        );
        fs::remove_dir_all(vault).unwrap();
    }
}
