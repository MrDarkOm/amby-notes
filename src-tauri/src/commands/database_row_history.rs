//! Undo and redo of a row the app created (a step of a database's in-memory history). The
//! decision is `database::row_history`; this file runs it under the vault's mutation gate and
//! removes the file through the same restorable path as the app's delete (system trash or
//! archive, by the person's setting), so the sidecars, the note index and the relations are
//! cleaned by that one path and no second deletion exists.
use std::path::PathBuf;

use crate::commands::database::refused_file;
use crate::commands::mutations::delete_item_locked;
use crate::database::history::{DatabaseCreatedRow, DatabaseHistoryState, DatabaseUndoRedoResult};
use crate::database::model::DatabaseError;
use crate::database::mutation_run::{active_generation, DatabaseScope};
use crate::database::row_history::{check_row_undo, redo_row};
use crate::database::runtime_state::DatabaseRuntimeState;
#[cfg(test)]
use crate::lock_util::LockExt;
use crate::model::MutationOutcome;
use crate::recycle_bin::DeleteMode;
use crate::vault_context::VaultContext;
use crate::watcher::WatcherState;

/// Removal is never permanent from an undo, whatever the setting says: the person did not confirm
/// a permanent deletion, so "permanent" falls back to the system trash.
fn restorable(mode: DeleteMode) -> DeleteMode {
    match mode {
        DeleteMode::Archive => DeleteMode::Archive,
        DeleteMode::System | DeleteMode::Permanent => DeleteMode::System,
    }
}

/// Undoes the creation `row` on top of the database's undo stack. Returns the result and, when
/// the file was removed, the removal outcome (for the tree and index notifications). A refusal
/// changes nothing and is part of the result; see [`crate::database::history::RowUndoRefusal::keeps_entry`].
#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub(crate) fn undo_created_row(
    context: &VaultContext,
    runtime: &DatabaseRuntimeState,
    watcher: &WatcherState,
    history: &DatabaseHistoryState,
    database_id: &str,
    row: &DatabaseCreatedRow,
    mode: DeleteMode,
    unsaved_paths: &[String],
) -> Result<(DatabaseUndoRedoResult, Option<MutationOutcome>), DatabaseError> {
    undo_created_row_with(
        context,
        runtime,
        watcher,
        history,
        database_id,
        row,
        mode,
        unsaved_paths,
        &|| {},
    )
}

/// [`undo_created_row`] for a caller that already holds `VaultContext::mutation_gate`.
#[allow(clippy::too_many_arguments)]
pub(crate) fn undo_created_row_locked(
    context: &VaultContext,
    runtime: &DatabaseRuntimeState,
    watcher: &WatcherState,
    history: &DatabaseHistoryState,
    database_id: &str,
    row: &DatabaseCreatedRow,
    mode: DeleteMode,
    unsaved_paths: &[String],
) -> Result<(DatabaseUndoRedoResult, Option<MutationOutcome>), DatabaseError> {
    undo_created_row_locked_with(
        context,
        runtime,
        watcher,
        history,
        database_id,
        row,
        mode,
        unsaved_paths,
        &|| {},
    )
}

/// [`undo_created_row`] with a hook that runs between the two looks at the file.
#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub(crate) fn undo_created_row_with(
    context: &VaultContext,
    runtime: &DatabaseRuntimeState,
    watcher: &WatcherState,
    history: &DatabaseHistoryState,
    database_id: &str,
    row: &DatabaseCreatedRow,
    mode: DeleteMode,
    unsaved_paths: &[String],
    between: &dyn Fn(),
) -> Result<(DatabaseUndoRedoResult, Option<MutationOutcome>), DatabaseError> {
    // The mutation gate is the vault lease of the desktop: every desktop write, and every CLI
    // write it takes over, waits here. The text-write lock covers the saves of other processes.
    let _gate = context.mutation_gate.lock_or_recover();
    undo_created_row_locked_with(
        context,
        runtime,
        watcher,
        history,
        database_id,
        row,
        mode,
        unsaved_paths,
        between,
    )
}

#[allow(clippy::too_many_arguments)]
fn undo_created_row_locked_with(
    context: &VaultContext,
    runtime: &DatabaseRuntimeState,
    watcher: &WatcherState,
    history: &DatabaseHistoryState,
    database_id: &str,
    row: &DatabaseCreatedRow,
    mode: DeleteMode,
    unsaved_paths: &[String],
    between: &dyn Fn(),
) -> Result<(DatabaseUndoRedoResult, Option<MutationOutcome>), DatabaseError> {
    let generation = active_generation(context).ok_or(DatabaseError::VaultNotOpen)?;
    if !runtime.state(Some(generation)).enabled {
        return Err(DatabaseError::ModuleDisabled);
    }
    let root = context
        .root()
        .map_err(|sentence| DatabaseError::failed("undoDatabaseMutationFailed", sentence))?;
    let _text_write =
        crate::paths::lock_text_write(&root).map_err(refused_file("undoDatabaseMutationFailed"))?;
    let unsaved: Vec<PathBuf> = unsaved_paths.iter().map(PathBuf::from).collect();
    // Twice: the second look is immediately before the move, so an edit that landed while the
    // first one ran is still seen. A rename into the trash cannot lose a later edit either: the
    // file is restorable from there. `between` runs between the two looks (a test edits the file
    // there, deterministically).
    for look in 0..2 {
        if let Err(refusal) = check_row_undo(&root, row, &unsaved) {
            if !refusal.keeps_entry() {
                history.drop_undo_top(database_id);
            }
            return Ok((history.result(database_id, Vec::new(), Some(refusal)), None));
        }
        if look == 0 {
            between();
        }
    }
    let outcome = delete_item_locked(
        context,
        watcher,
        Some(runtime),
        row.path.to_string_lossy().into_owned(),
        restorable(mode),
    )
    .map_err(|error| DatabaseError::failed("undoDatabaseMutationFailed", error.detail))?;
    history.finish_row_undo(database_id);
    Ok((
        history.result(database_id, vec![row.note_id.clone()], None),
        Some(outcome),
    ))
}

/// Redoes an undone creation: the same row, path and bytes come back when the path and ID are
/// free; otherwise nothing is written and the entry stays on the redo stack.
pub(crate) fn redo_created_row(
    scope: &DatabaseScope,
    watcher: &WatcherState,
    history: &DatabaseHistoryState,
    database_id: &str,
    row: &DatabaseCreatedRow,
) -> Result<DatabaseUndoRedoResult, DatabaseError> {
    let _text_write = crate::paths::lock_text_write(&scope.active.root)
        .map_err(refused_file("redoDatabaseMutationFailed"))?;
    let restored = redo_row(&scope.active.root, &watcher.self_writes, database_id, row)
        .map_err(|error| DatabaseError::refused("redoDatabaseMutationFailed", error))?;
    match restored {
        Err(refusal) => Ok(history.result(database_id, Vec::new(), Some(refusal))),
        Ok(mut created) => {
            scope.index_created_row(&mut created);
            scope.rebuild_databases_or_warn(&[database_id], &mut created.warnings);
            history.finish_row_redo(database_id);
            Ok(history.result(database_id, vec![row.note_id.clone()], None))
        }
    }
}
