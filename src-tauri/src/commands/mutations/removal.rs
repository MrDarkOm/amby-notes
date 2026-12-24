//! Deleting and archiving items (`delete_item`, `archive_item`).

use super::{
    notify_project_removal, notify_structural_mutation, reject_blocked_database_paths,
    sync_mutation_result,
};
use crate::bundle::{path_string, resolve_item_root};
use crate::database::runtime_state::DatabaseRuntimeState;
use crate::lock_util::LockExt;
use crate::model::*;
use crate::paths;
use crate::recycle_bin;
use crate::storage_error::{StorageError, TRASH_UNAVAILABLE};
use crate::system_recycle_bin;
use crate::vault_context::VaultContext;
use crate::watcher::{PathFingerprint, WatcherState};
use amby_core::vault_tools::modules::{Module, Modules};
use std::path::{Path, PathBuf};

#[tauri::command]
#[specta::specta]
pub fn delete_item(
    app: tauri::AppHandle,
    db: tauri::State<'_, VaultContext>,
    runtime: tauri::State<'_, DatabaseRuntimeState>,
    watcher_state: tauri::State<'_, WatcherState>,
    path: String,
    mode: recycle_bin::DeleteMode,
) -> Result<MutationOutcome, StorageError> {
    let outcome = delete_item_inner(&db, &watcher_state, Some(&runtime), path, mode)?;
    notify_structural_mutation(&app, &db, &outcome);
    notify_project_removal(&app, &db, &outcome);
    Ok(outcome)
}

fn removal_scope(vault: &Path, path: &Path) -> Result<recycle_bin::TrashScope, String> {
    if path.is_file()
        && resolve_item_root(vault, path) != path
        && !Modules::read(vault)?.includes(Module::Supernotes)
    {
        Ok(recycle_bin::TrashScope::ExactFile)
    } else {
        Ok(recycle_bin::TrashScope::Item)
    }
}

/// Self-written removals do not trigger the watcher projection rebuild. A removed
/// manifest changes database ownership even though its neighboring files remain.
fn refresh_removed_manifest_projection(
    db: &VaultContext,
    runtime: &DatabaseRuntimeState,
    outcome: &mut MutationOutcome,
) {
    if !outcome
        .mutation
        .also_touched
        .iter()
        .any(|path| !path.exists() && crate::database::discovery::is_manifest_file_candidate(path))
    {
        return;
    }
    let guard = db.conn.lock_or_recover();
    let Some(conn) = guard.as_ref() else { return };
    if !runtime.state(Some(conn.generation)).enabled {
        return;
    }
    match crate::database::projection::rebuild_database_projection(&conn.connection, &conn.root) {
        Ok(report) => {
            runtime.set_projection(
                conn.generation,
                Some(crate::database::model::ProjectionVersion {
                    epoch: report.epoch,
                    seq: report.seq,
                }),
            );
        }
        Err(error) => {
            tracing::warn!(event = "database_projection_rebuild_failed", %error);
            outcome
                .warnings
                .push(OperationWarning::IndexRebuildRequired);
        }
    }
}

/// A removal reports the notes and layers it took (`deleted_paths`), and a folder with none of
/// them (empty, or a workshop of `.json` files) reports nothing. The removed root goes into
/// `also_touched` so the tree patch drops the item itself, whatever was inside (TREE-01).
fn with_removed_root(
    mut result: FsMutationResult,
    preview: &recycle_bin::TrashMovePreview,
) -> FsMutationResult {
    if !result.also_touched.contains(&preview.original_path) {
        result.also_touched.push(preview.original_path.clone());
    }
    result
}

/// The catalog of workshops is an index of the files; a removed folder that held a workshop (or
/// was one) must leave it, and the watcher ignores our own writes, so it is rebuilt here. Only a
/// removal that touches an indexed workshop pays for the scan. A failure is a warning: the next
/// `refresh_projects` reads the disk again.
fn forget_removed_workshops(db: &VaultContext, vault: &Path, root: &Path) {
    let Ok(guard) = db.conn.lock() else {
        return;
    };
    let Some(active) = guard.as_ref() else {
        return;
    };
    forget_removed_workshops_in(&active.connection, &active.root, vault, root);
}

/// [`forget_removed_workshops`] for a caller that already holds the active connection.
pub(crate) fn forget_removed_workshops_in(
    connection: &rusqlite::Connection,
    active_root: &Path,
    vault: &Path,
    root: &Path,
) {
    let Ok(relative) = root.strip_prefix(vault) else {
        return;
    };
    let relative = relative.to_string_lossy().replace('\\', "/");
    let held: Result<i64, _> = connection.query_row(
        "SELECT COUNT(*) FROM project_workshops
         WHERE path = ?1 OR path LIKE ?2 ESCAPE '\\' OR ?1 = ''",
        rusqlite::params![
            relative,
            format!(
                "{}/%",
                relative
                    .replace('\\', "\\\\")
                    .replace('%', "\\%")
                    .replace('_', "\\_")
            )
        ],
        |row| row.get(0),
    );
    if held.is_ok_and(|count| count > 0) {
        if let Err(error) = crate::project::index::rebuild_project_index(connection, active_root) {
            tracing::warn!(event = "project_index_rebuild_failed", %error);
        }
    }
}

/// The body of `delete_item` without the Tauri state wrappers (see `rename_item_inner`).
pub(crate) fn delete_item_inner(
    db: &VaultContext,
    watcher_state: &WatcherState,
    runtime: Option<&DatabaseRuntimeState>,
    path: String,
    mode: recycle_bin::DeleteMode,
) -> Result<MutationOutcome, String> {
    let _mutation_guard = db.mutation_gate.lock_or_recover();
    delete_item_locked(db, watcher_state, runtime, path, mode)
}

/// The body of `delete_item_inner` for a caller that already holds the mutation gate (the undo of
/// a created row removes the row through the very same path as the app's delete).
pub(crate) fn delete_item_locked(
    db: &VaultContext,
    watcher_state: &WatcherState,
    runtime: Option<&DatabaseRuntimeState>,
    path: String,
    mode: recycle_bin::DeleteMode,
) -> Result<MutationOutcome, String> {
    if mode == recycle_bin::DeleteMode::Permanent {
        recycle_bin::reject_symlink_for_permanent_delete(Path::new(&path))?;
    }
    let path = paths::guard(db, &path)?;
    let vault = db.root()?;
    let scope = removal_scope(&vault, &path)?;
    let preview = recycle_bin::preview_move_to_trash_scoped(&vault, &path, scope)?;
    reject_blocked_database_paths(
        &vault,
        [path.as_path(), preview.original_path.as_path()]
            .into_iter()
            .chain(preview.deleted_paths.iter().map(PathBuf::as_path)),
    )?;
    let mut writes = vec![(preview.original_path.clone(), PathFingerprint::Missing)];
    writes.extend(
        preview
            .deleted_paths
            .iter()
            .cloned()
            .map(|path| (path, PathFingerprint::Missing)),
    );
    let archive_id = (mode == recycle_bin::DeleteMode::Archive)
        .then(|| crate::archive::planned_id(&vault, &preview.original_path).ok())
        .flatten();
    let delete_snapshot_id = (mode == recycle_bin::DeleteMode::System)
        .then(|| crate::history::snapshot_before_delete(&vault, &preview.original_path))
        .flatten();
    let prepared = watcher_state.self_writes.prepare_write(writes);
    let removal = match mode {
        recycle_bin::DeleteMode::System => {
            system_recycle_bin::move_to_system_trash_scoped(&vault, &path, scope)
                .map_err(|error| format!("{TRASH_UNAVAILABLE}{error}"))
        }
        // К4: the setting «Переносить в архив» does what «В архив» does.
        recycle_bin::DeleteMode::Archive => {
            crate::archive::move_to_archive_scoped(&vault, &path, scope)
        }
        recycle_bin::DeleteMode::Permanent => {
            recycle_bin::delete_permanently_scoped(&vault, &path, scope)
        }
    };
    let result = match removal {
        Ok(result) => {
            watcher_state.self_writes.confirm_prepared_write(&prepared);
            result
        }
        Err(error) => {
            watcher_state.self_writes.cancel_prepared_write(&prepared);
            return Err(error);
        }
    };
    let vault = db.root()?;
    forget_removed_workshops(db, &vault, &preview.original_path);
    let mut outcome = sync_mutation_result(db, &vault, with_removed_root(result, &preview));
    outcome.mutation.undo = if let Some(archive_id) = archive_id {
        Some(UndoRecord::Archive {
            source_path: path_string(&preview.original_path),
            archive_id,
        })
    } else {
        delete_snapshot_id.map(|snapshot_id| UndoRecord::DeleteSnapshot {
            source_path: path_string(&preview.original_path),
            snapshot_id,
        })
    };
    if let Some(runtime) = runtime {
        refresh_removed_manifest_projection(db, runtime, &mut outcome);
    }
    outcome.rewritten_notes = Some((db.generation()?, Vec::new()));
    Ok(outcome)
}

#[tauri::command]
#[specta::specta]
pub fn archive_item(
    app: tauri::AppHandle,
    db: tauri::State<'_, VaultContext>,
    runtime: tauri::State<'_, DatabaseRuntimeState>,
    watcher_state: tauri::State<'_, WatcherState>,
    path: String,
) -> Result<MutationOutcome, StorageError> {
    let outcome = archive_item_inner(&db, &watcher_state, Some(&runtime), path)?;
    notify_structural_mutation(&app, &db, &outcome);
    notify_project_removal(&app, &db, &outcome);
    Ok(outcome)
}

/// The body of `archive_item` without the Tauri state wrappers (see `delete_item_inner`): «В архив»
/// (docs/sync-plan.md, К1).
pub(crate) fn archive_item_inner(
    db: &VaultContext,
    watcher_state: &WatcherState,
    runtime: Option<&DatabaseRuntimeState>,
    path: String,
) -> Result<MutationOutcome, String> {
    let _mutation_guard = db.mutation_gate.lock_or_recover();
    archive_item_locked(db, watcher_state, runtime, &path).map(|archived| archived.outcome)
}

/// The body of `archive_item_inner` for a caller that already holds the mutation gate (a merge).
/// Also says what went into the archive and under which archive identifier.
pub(crate) fn archive_item_locked(
    db: &VaultContext,
    watcher_state: &WatcherState,
    runtime: Option<&DatabaseRuntimeState>,
    path: &str,
) -> Result<ArchivedItem, String> {
    let path = paths::guard(db, path)?;
    let vault = db.root()?;
    let scope = removal_scope(&vault, &path)?;
    let preview = recycle_bin::preview_move_to_trash_scoped(&vault, &path, scope)?;
    reject_blocked_database_paths(
        &vault,
        [path.as_path(), preview.original_path.as_path()]
            .into_iter()
            .chain(preview.deleted_paths.iter().map(PathBuf::as_path)),
    )?;
    let mut writes = vec![(preview.original_path.clone(), PathFingerprint::Missing)];
    writes.extend(
        preview
            .deleted_paths
            .iter()
            .cloned()
            .map(|path| (path, PathFingerprint::Missing)),
    );
    // The identifier is fixed before the move: afterwards its own name is taken.
    let archive_id = crate::archive::planned_id(&vault, &preview.original_path).ok();
    let prepared = watcher_state.self_writes.prepare_write(writes);
    let result = match crate::archive::move_to_archive_scoped(&vault, &path, scope) {
        Ok(result) => {
            watcher_state.self_writes.confirm_prepared_write(&prepared);
            result
        }
        Err(error) => {
            watcher_state.self_writes.cancel_prepared_write(&prepared);
            return Err(error);
        }
    };
    let vault = db.root()?;
    forget_removed_workshops(db, &vault, &preview.original_path);
    let mut outcome = sync_mutation_result(db, &vault, with_removed_root(result, &preview));
    if let Some(id) = &archive_id {
        outcome.mutation.undo = Some(UndoRecord::Archive {
            source_path: path_string(&preview.original_path),
            archive_id: id.clone(),
        });
    }
    if let Some(runtime) = runtime {
        refresh_removed_manifest_projection(db, runtime, &mut outcome);
    }
    outcome.rewritten_notes = Some((db.generation()?, Vec::new()));
    Ok(ArchivedItem {
        outcome,
        original_path: preview.original_path,
        archive_id,
    })
}

pub(crate) struct ArchivedItem {
    pub(crate) outcome: MutationOutcome,
    /// The file or folder that went into the archive (the group folder of a main note).
    pub(crate) original_path: PathBuf,
    pub(crate) archive_id: Option<String>,
}
