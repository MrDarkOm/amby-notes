//! Undo and redo of a row the app created. A creation is one step of the database's history
//! (see [`DatabaseCreatedRow`]); this file decides, without changing anything, whether the step
//! may be undone or redone. The removal itself goes through the same restorable path as the
//! app's delete (trash or archive, chosen by the person's setting) and lives in the desktop
//! command, which owns the vault context.
use std::fs;
use std::path::{Path, PathBuf};

use super::discovery::discover_vault;
use super::failure::Refusal;
use super::format::raw_revision;
use super::history::{DatabaseCreatedRow, RowUndoRefusal};
use super::rows::{publish_database_row, CreatedDatabaseRow, PlannedRow};
use crate::self_write::SelfWriteTracker;

/// The record of a row creation: what was published, never a later read of the file.
pub(crate) fn created_record(planned: &PlannedRow) -> DatabaseCreatedRow {
    DatabaseCreatedRow {
        path: planned.note_path.clone(),
        note_id: planned.note_id.clone(),
        revision: raw_revision(&planned.bytes),
        bytes: planned.bytes.clone(),
    }
}

fn same_path(left: &Path, right: &Path) -> bool {
    left == right
        || matches!((fs::canonicalize(left), fs::canonicalize(right)), (Ok(a), Ok(b)) if a == b)
}

/// Is any other note a holder of this row's ID (a relation value points at it)? Conservative:
/// any other file of the vault that contains the ID counts, so removing the row never leaves a
/// dangling relation. Read errors count as "referenced".
fn is_referenced(vault: &Path, row: &DatabaseCreatedRow) -> bool {
    let Ok(discovery) = discover_vault(vault) else {
        return true;
    };
    let needle = row.note_id.as_bytes();
    discovery
        .notes
        .iter()
        .filter(|note| !same_path(&note.path, &row.path))
        .any(|note| match fs::read(&note.path) {
            Ok(bytes) => bytes.windows(needle.len()).any(|window| window == needle),
            Err(_) => true,
        })
}

/// May the creation be undone right now? Call it under the vault's mutation gate and the text
/// write lock, and again immediately before the removal. `unsaved` are the paths the interface
/// holds open with unsaved edits. `Ok` changes nothing.
pub fn check_row_undo(
    vault: &Path,
    row: &DatabaseCreatedRow,
    unsaved: &[PathBuf],
) -> Result<(), RowUndoRefusal> {
    if crate::paths::confine(vault, &row.path).is_err() {
        return Err(RowUndoRefusal::Missing);
    }
    if unsaved.iter().any(|path| same_path(path, &row.path)) {
        return Err(RowUndoRefusal::Unsaved);
    }
    let current = fs::read(&row.path).map_err(|_| RowUndoRefusal::Missing)?;
    if raw_revision(&current) != row.revision || current != row.bytes {
        return Err(RowUndoRefusal::Changed);
    }
    if is_referenced(vault, row) {
        return Err(RowUndoRefusal::Referenced);
    }
    Ok(())
}

/// Puts the row back: the same ID, the same path and exactly the same bytes, written once and
/// without replacing anything. Refused when the path or the ID is taken again, or the database
/// is gone or read-only (then nothing is written).
pub fn redo_row(
    vault: &Path,
    watcher: &SelfWriteTracker,
    database_id: &str,
    row: &DatabaseCreatedRow,
) -> Result<Result<CreatedDatabaseRow, RowUndoRefusal>, Refusal> {
    super::recovery_scope::ensure_databases_writable(vault, &[database_id])?;
    if crate::paths::confine(vault, &row.path).is_err() {
        return Ok(Err(RowUndoRefusal::Occupied));
    }
    let discovery = discover_vault(vault)?;
    let Some(database) = discovery
        .databases
        .iter()
        .find(|database| database.database_id == database_id && !database.read_only)
    else {
        return Ok(Err(RowUndoRefusal::Occupied));
    };
    let taken = fs::symlink_metadata(&row.path).is_ok()
        || discovery
            .notes
            .iter()
            .any(|note| note.note_id.as_deref() == Some(row.note_id.as_str()))
        || !row.path.starts_with(&database.container_path)
        || row.path.parent().is_none_or(|parent| !parent.is_dir());
    if taken {
        return Ok(Err(RowUndoRefusal::Occupied));
    }
    let title = row
        .path
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_default();
    let planned = PlannedRow {
        note_id: row.note_id.clone(),
        title,
        note_path: row.path.clone(),
        bytes: row.bytes.clone(),
    };
    publish_database_row(watcher, database_id, &planned).map(Ok)
}
