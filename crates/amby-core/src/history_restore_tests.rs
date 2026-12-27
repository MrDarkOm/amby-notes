//! A restore replaces only the bytes it has kept in the history (card 16, finding 1).

use super::*;
use crate::storage_error::StorageError;
use std::fs;

const EXTERNAL: &str = "second\nsaved by another program\n";

/// A note that holds `second` and has a version of `first`.
fn restorable() -> (PathBuf, PathBuf, String) {
    let vault = std::env::temp_dir().join(format!("amby-restore-{}", Ulid::generate()));
    fs::create_dir_all(&vault).unwrap();
    let vault = vault.canonicalize().unwrap();
    let note = vault.join("Note.md");
    fs::write(&note, "first\n").unwrap();
    let id = snapshot_before_write(&vault, &note, b"second\n", CLI_EDIT_REASON)
        .unwrap()
        .unwrap();
    fs::write(&note, "second\n").unwrap();
    (vault, note, id)
}

fn kept(vault: &Path, note: &Path) -> Vec<Vec<u8>> {
    list_snapshots(vault, note)
        .unwrap()
        .iter()
        .filter(|entry| entry.reason == RESTORE_REASON)
        .map(|entry| read_snapshot_bytes(vault, &entry.id).unwrap())
        .collect()
}

fn save_from_outside(note: &Path) {
    let other = note.to_path_buf();
    crate::atomic_fs::before_replacing(note, move || fs::write(other, EXTERNAL).unwrap());
}

fn code(error: HistoryError) -> String {
    format!("{:?}", StorageError::from(error).code)
}

#[test]
fn a_save_by_another_program_during_a_restore_is_a_conflict_and_is_not_overwritten() {
    let (vault, note, id) = restorable();
    let prepared = prepare_snapshot_restore(&vault, &id).unwrap();
    save_from_outside(&note);
    let result = commit_snapshot_restore(&vault, prepared);
    assert_eq!(fs::read_to_string(&note).unwrap(), EXTERNAL);
    assert_eq!(code(result.unwrap_err()), "RevisionConflict");
    assert_eq!(kept(&vault, &note), [b"second\n".to_vec()]);
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn restoring_a_deleted_note_does_not_replace_one_that_appeared() {
    let (vault, note, id) = restorable();
    let prepared = prepare_snapshot_restore(&vault, &id).unwrap();
    fs::remove_file(&note).unwrap();
    save_from_outside(&note);
    let result = commit_snapshot_restore(&vault, prepared);
    assert_eq!(fs::read_to_string(&note).unwrap(), EXTERNAL);
    assert_eq!(code(result.unwrap_err()), "RevisionConflict");
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn a_deleted_note_is_restored_and_exact_bytes_and_permissions_stay() {
    let (vault, note, id) = restorable();
    fs::remove_file(&note).unwrap();
    restore_snapshot(&vault, &id).unwrap();
    assert_eq!(fs::read(&note).unwrap(), b"first\n");

    let marked = b"\xEF\xBB\xBFone\r\ntwo\r\n";
    fs::write(&note, marked).unwrap();
    let marked_id = snapshot_current(&vault, &note, MERGE_REASON).unwrap();
    fs::write(&note, "other\n").unwrap();
    let mut permissions = fs::metadata(&note).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&note, permissions).unwrap();
    let result = restore_snapshot(&vault, &marked_id);
    if cfg!(windows) {
        // Windows does not replace a read-only file: the note stays and no temporary file is left.
        assert_eq!(code(result.unwrap_err()), "PermissionDenied");
        assert_eq!(fs::read_to_string(&note).unwrap(), "other\n");
        let files = fs::read_dir(&vault).unwrap().flatten();
        let names: Vec<_> = files.map(|entry| entry.file_name()).collect();
        assert_eq!(names.iter().filter(|name| *name != ".amby").count(), 1);
    } else {
        result.unwrap();
        assert_eq!(fs::read(&note).unwrap(), marked);
        assert!(fs::metadata(&note).unwrap().permissions().readonly());
    }
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn the_command_line_and_agents_hear_a_revision_conflict() {
    let (vault, note, id) = restorable();
    save_from_outside(&note);
    let result = crate::note_versions::restore(&vault, &vault, &id, false);
    assert_eq!(result.unwrap_err(), "revisionConflict");
    assert_eq!(fs::read_to_string(&note).unwrap(), EXTERNAL);
    fs::remove_dir_all(vault).unwrap();
}
