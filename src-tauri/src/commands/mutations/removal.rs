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
use crate::storage_error::StorageError;
use crate::system_recycle_bin;
use crate::vault_context::VaultContext;
use crate::watcher::{PathFingerprint, WatcherState};
use amby_core::vault_tools::modules::{Module, Modules};
use std::path::{Path, PathBuf};

#[tauri::command]
#[specta::specta]
pub async fn delete_item(
    app: tauri::AppHandle,
    path: String,
    mode: recycle_bin::DeleteMode,
) -> Result<MutationOutcome, StorageError> {
    crate::commands::mutation_queue::vault_mutation_storage(app, move |app, _gen, gate| {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher_state = app.state::<WatcherState>();
        let outcome = delete_item_locked(&db, &watcher_state, Some(&runtime), path, mode)?;
        drop(gate);
        notify_structural_mutation(app, &db, &outcome);
        notify_project_removal(app, &db, &outcome);
        Ok(outcome)
    })
    .await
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

/// An item about to leave its place, checked and ready: what [`delete_item_locked`] and
/// [`archive_item_locked`] share around the move itself.
struct Removal {
    vault: PathBuf,
    path: PathBuf,
    scope: recycle_bin::TrashScope,
    preview: recycle_bin::TrashMovePreview,
}

impl Removal {
    /// Resolves the item and refuses one that a pending database recovery holds. Changes nothing.
    fn prepare(db: &VaultContext, path: &str) -> Result<Self, StorageError> {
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
        Ok(Self {
            vault,
            path,
            scope,
            preview,
        })
    }

    /// The identifier the item gets in the archive. It is fixed before the move: afterwards its
    /// own name is taken.
    fn planned_archive_id(&self) -> Option<String> {
        crate::archive::planned_id(&self.vault, &self.preview.original_path).ok()
    }

    fn archive_undo(&self, archive_id: String) -> UndoRecord {
        UndoRecord::Archive {
            source_path: path_string(&self.preview.original_path),
            archive_id,
        }
    }

    /// Announces the removal to the watcher, runs it, and brings the index and the projections up
    /// to date. A refused removal is taken back from the watcher and changes nothing else.
    fn run(
        &self,
        db: &VaultContext,
        watcher_state: &WatcherState,
        runtime: Option<&DatabaseRuntimeState>,
        undo: Option<UndoRecord>,
        remove: impl FnOnce(&Self) -> Result<FsMutationResult, StorageError>,
    ) -> Result<MutationOutcome, StorageError> {
        let preview = &self.preview;
        let mut writes = vec![(preview.original_path.clone(), PathFingerprint::Missing)];
        writes.extend(
            preview
                .deleted_paths
                .iter()
                .cloned()
                .map(|path| (path, PathFingerprint::Missing)),
        );
        let prepared = watcher_state.self_writes.prepare_write(writes);
        let result = match remove(self) {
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
        let mut outcome = sync_mutation_result(db, &vault, with_removed_root(result, preview));
        outcome.mutation.undo = undo;
        if let Some(runtime) = runtime {
            refresh_removed_manifest_projection(db, runtime, &mut outcome);
        }
        outcome.rewritten_notes = Some((db.generation()?, Vec::new()));
        Ok(outcome)
    }
}

/// The body of `delete_item` without the Tauri state wrappers (see `rename_item_inner`).
#[cfg(test)]
pub(crate) fn delete_item_inner(
    db: &VaultContext,
    watcher_state: &WatcherState,
    runtime: Option<&DatabaseRuntimeState>,
    path: String,
    mode: recycle_bin::DeleteMode,
) -> Result<MutationOutcome, StorageError> {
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
) -> Result<MutationOutcome, StorageError> {
    if mode == recycle_bin::DeleteMode::Permanent {
        recycle_bin::reject_symlink_for_permanent_delete(Path::new(&path))?;
    }
    let removal = Removal::prepare(db, &path)?;
    let undo = match mode {
        recycle_bin::DeleteMode::Archive => removal
            .planned_archive_id()
            .map(|id| removal.archive_undo(id)),
        recycle_bin::DeleteMode::System => {
            let source = &removal.preview.original_path;
            crate::history::snapshot_before_delete(&removal.vault, source).map(|snapshot_id| {
                UndoRecord::DeleteSnapshot {
                    source_path: path_string(source),
                    snapshot_id,
                }
            })
        }
        recycle_bin::DeleteMode::Permanent => None,
    };
    removal.run(db, watcher_state, runtime, undo, |item| match mode {
        recycle_bin::DeleteMode::System => Ok(system_recycle_bin::move_to_system_trash_scoped(
            &item.vault,
            &item.path,
            item.scope,
        )?),
        // К4: the setting «Переносить в архив» does what «В архив» does.
        recycle_bin::DeleteMode::Archive => Ok(crate::archive::move_to_archive_scoped(
            &item.vault,
            &item.path,
            item.scope,
        )?),
        recycle_bin::DeleteMode::Permanent => Ok(recycle_bin::delete_permanently_scoped(
            &item.vault,
            &item.path,
            item.scope,
        )?),
    })
}

#[tauri::command]
#[specta::specta]
pub async fn archive_item(
    app: tauri::AppHandle,
    path: String,
) -> Result<MutationOutcome, StorageError> {
    crate::commands::mutation_queue::vault_mutation_storage(app, move |app, _gen, gate| {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher_state = app.state::<WatcherState>();
        let outcome = archive_item_locked(&db, &watcher_state, Some(&runtime), &path)?.outcome;
        drop(gate);
        notify_structural_mutation(app, &db, &outcome);
        notify_project_removal(app, &db, &outcome);
        Ok(outcome)
    })
    .await
}

/// The body of `archive_item` without the Tauri state wrappers (see `delete_item_inner`): «В архив»
/// (docs/sync-plan.md, К1).
#[cfg(test)]
pub(crate) fn archive_item_inner(
    db: &VaultContext,
    watcher_state: &WatcherState,
    runtime: Option<&DatabaseRuntimeState>,
    path: String,
) -> Result<MutationOutcome, StorageError> {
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
) -> Result<ArchivedItem, StorageError> {
    let removal = Removal::prepare(db, path)?;
    let archive_id = removal.planned_archive_id();
    let undo = archive_id.clone().map(|id| removal.archive_undo(id));
    let outcome = removal.run(db, watcher_state, runtime, undo, |item| {
        Ok(crate::archive::move_to_archive_scoped(
            &item.vault,
            &item.path,
            item.scope,
        )?)
    })?;
    Ok(ArchivedItem {
        outcome,
        original_path: removal.preview.original_path,
        archive_id,
    })
}

pub(crate) struct ArchivedItem {
    pub(crate) outcome: MutationOutcome,
    /// The file or folder that went into the archive (the group folder of a main note).
    pub(crate) original_path: PathBuf,
    pub(crate) archive_id: Option<String>,
}
