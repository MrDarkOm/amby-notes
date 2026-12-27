//! A restore from the app refuses while a structural operation is unfinished.

use super::*;
use crate::storage_error::StorageErrorCode;
use std::fs;

/// A vault whose note holds `second` and has a version of `first`.
fn restorable() -> (PathBuf, PathBuf, String) {
    let vault = std::env::temp_dir().join(format!("amby-app-restore-{}", ulid::Ulid::generate()));
    fs::create_dir_all(&vault).unwrap();
    let vault = vault.canonicalize().unwrap();
    let note = vault.join("Note.md");
    fs::write(&note, "first\n").unwrap();
    let id = history::snapshot_before_write(&vault, &note, b"second\n", history::CLI_EDIT_REASON)
        .unwrap()
        .unwrap();
    fs::write(&note, "second\n").unwrap();
    (vault, note, id)
}

#[test]
fn a_restore_is_refused_while_a_structural_operation_is_unfinished() {
    let (vault, note, id) = restorable();
    let journal = vault.join(".amby/recovery/cli");
    fs::create_dir_all(&journal).unwrap();
    fs::write(journal.join("structural.json"), "{}").unwrap();
    let result = commit_restore(&WatcherState::default(), &vault, &id);
    assert_eq!(fs::read_to_string(&note).unwrap(), "second\n");
    assert_eq!(result.unwrap_err().code, StorageErrorCode::RecoveryRequired);
    fs::remove_file(journal.join("structural.json")).unwrap();
    commit_restore(&WatcherState::default(), &vault, &id).unwrap();
    assert_eq!(fs::read_to_string(&note).unwrap(), "first\n");
    fs::remove_dir_all(vault).unwrap();
}
