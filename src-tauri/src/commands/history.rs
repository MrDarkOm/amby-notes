use crate::history;
use crate::lock_util::LockExt;
use crate::model::*;
use crate::paths;
use crate::recovery::RecoveryEntry;
use crate::recycle_bin;
use crate::storage_error::StorageError;
use crate::vault_context::VaultContext;
use crate::vault_index;
use crate::watcher::{self, WatcherState};
use amby_core::file_error::FileError;
use std::path::{Path, PathBuf};

use super::mutations::{mutation_paths, sync_mutation_result};

fn scoped_recovery_root(
    context: &VaultContext,
    expected_generation: Option<u64>,
    expected_vault: Option<&str>,
) -> Result<(std::path::PathBuf, u64), StorageError> {
    let active = context.conn.lock_or_recover();
    let active = active.as_ref().ok_or("No vault is open")?;
    if let Some(expected) = expected_generation {
        if active.generation != expected {
            return Err("Recovery draft belongs to an older vault activation".into());
        }
    }
    if let Some(expected) = expected_vault {
        let expected = Path::new(expected)
            .canonicalize()
            .map_err(|error| FileError::from(error).context("Recovery vault is not accessible"))?;
        if expected != active.root {
            return Err("Recovery draft belongs to a different vault".into());
        }
    }
    Ok((active.root.clone(), active.generation))
}

#[tauri::command]
#[specta::specta]
pub async fn list_snapshots(
    app: tauri::AppHandle,
    source_path: String,
) -> Result<Vec<history::SnapshotEntry>, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        let source_path = paths::guard(&scope, &source_path)?;
        Ok(history::list_snapshots(&scope.get()?, &source_path)?)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn get_history_stats(
    app: tauri::AppHandle,
) -> Result<history::HistoryStats, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        Ok(history::get_history_stats(&scope.get()?)?)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn cleanup_history(
    app: tauri::AppHandle,
    retention: history::HistoryRetention,
    source_path: Option<String>,
) -> Result<history::HistoryCleanupResult, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        let source_path = source_path
            .as_deref()
            .map(|path| paths::guard(&scope, path))
            .transpose()?;
        Ok(history::cleanup_history_for_source(
            &scope.get()?,
            retention,
            source_path.as_deref(),
        )?)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn preview_history_cleanup(
    app: tauri::AppHandle,
    retention: history::HistoryRetention,
    source_path: Option<String>,
) -> Result<history::HistoryCleanupPreview, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        let source_path = source_path
            .as_deref()
            .map(|path| paths::guard(&scope, path))
            .transpose()?;
        Ok(history::preview_history_cleanup_for_source(
            &scope.get()?,
            retention,
            source_path.as_deref(),
        )?)
    })
    .await
}

/// Puts a version back into its note and tells the watcher about the write. The caller holds the
/// `mutation_gate`.
fn commit_restore(
    watcher_state: &WatcherState,
    vault: &Path,
    snapshot_id: &str,
) -> Result<PathBuf, StorageError> {
    // The same check, under the same lock, as a save of a note.
    let _text_write = amby_core::paths::hold_text_write(vault)?;
    amby_core::structural::ensure_clean_for_text_edit(vault)?;
    let prepared_restore = history::prepare_snapshot_restore(vault, snapshot_id)?;
    let prepared_write = watcher_state.self_writes.prepare_write([(
        &prepared_restore.path,
        watcher::fingerprint_for_bytes(&prepared_restore.bytes),
    )]);
    let original = prepared_restore.path.clone();
    let path = match history::commit_snapshot_restore(vault, prepared_restore) {
        Ok(path) if path != original => {
            watcher_state
                .self_writes
                .cancel_prepared_write(&prepared_write);
            path
        }
        Ok(path) => {
            watcher_state
                .self_writes
                .confirm_prepared_write(&prepared_write);
            path
        }
        Err(error) => {
            watcher_state
                .self_writes
                .cancel_prepared_write(&prepared_write);
            return Err(error.into());
        }
    };
    Ok(path)
}

#[tauri::command]
#[specta::specta]
pub async fn restore_snapshot(
    app: tauri::AppHandle,
    snapshot_id: String,
) -> Result<String, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, generation, gate| {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        let db = app.state::<VaultContext>();
        let watcher_state = app.state::<WatcherState>();
        let vault = scope.get()?;
        let path = commit_restore(&watcher_state, &vault, &snapshot_id)?;
        {
            let conn_guard = db.conn.lock_or_recover();
            let conn = conn_guard.as_ref().ok_or("No vault open")?;
            // One note was restored: re-read it and nothing else. Only a case the point update cannot
            // judge (see `sync_paths`) takes the full scan.
            let changed = std::collections::HashSet::from([path.clone()]);
            if vault_index::sync_paths(conn, &vault, &changed)?.is_none() {
                vault_index::sync_vault(conn, &vault)?;
            }
        }
        drop(gate);
        watcher::notify_published_files(app, &vault, generation, std::slice::from_ref(&path), None);
        Ok(crate::bundle::path_string(&path))
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_snapshot(
    app: tauri::AppHandle,
    snapshot_id: String,
) -> Result<(), StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        Ok(history::delete_snapshot(&scope.get()?, &snapshot_id)?)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn read_snapshot_text(
    app: tauri::AppHandle,
    snapshot_id: String,
) -> Result<history::SnapshotText, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        Ok(history::read_snapshot_text(&scope.get()?, &snapshot_id)?)
    })
    .await
}

#[tauri::command]
#[specta::specta]
#[allow(clippy::too_many_arguments)]
pub async fn save_recovery(
    app: tauri::AppHandle,
    id: String,
    document_kind: String,
    path_hint: String,
    content: String,
    replaces: Option<String>,
    expected_generation: Option<u64>,
    expected_vault: Option<String>,
    base_revision: Option<String>,
) -> Result<RecoveryEntry, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let (vault, generation) =
            scoped_recovery_root(&context, expected_generation, expected_vault.as_deref())?;
        Ok(crate::recovery::save_recovery_from(
            &vault,
            generation,
            &id,
            &document_kind,
            &path_hint,
            &content,
            replaces.as_deref(),
            base_revision.as_deref(),
        )?)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn read_recovery(
    app: tauri::AppHandle,
    id: String,
    except: Option<String>,
    expected_generation: Option<u64>,
    expected_vault: Option<String>,
) -> Result<Option<RecoveryEntry>, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let _mutation_guard = context.mutation_gate.lock_or_recover();
        let (vault, _) =
            scoped_recovery_root(&context, expected_generation, expected_vault.as_deref())?;
        Ok(crate::recovery::read_recovery(
            &vault,
            &id,
            except.as_deref(),
        )?)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_recovery(
    app: tauri::AppHandle,
    id: String,
    expected_content_hash: Option<String>,
    expected_generation: Option<u64>,
    expected_vault: Option<String>,
) -> Result<(), StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let (vault, _) =
            scoped_recovery_root(&context, expected_generation, expected_vault.as_deref())?;
        Ok(crate::recovery::delete_recovery(
            &vault,
            &id,
            expected_content_hash.as_deref(),
        )?)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn list_recovery(
    app: tauri::AppHandle,
    expected_generation: Option<u64>,
    expected_vault: Option<String>,
) -> Result<Vec<RecoveryEntry>, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let _mutation_guard = context.mutation_gate.lock_or_recover();
        let (vault, _) =
            scoped_recovery_root(&context, expected_generation, expected_vault.as_deref())?;
        Ok(crate::recovery::list_recovery(&vault)?)
    })
    .await
}

/// Staging files a crash left behind, kept in `.amby/recovery/staging/` (see
/// `amby_core::staging_recovery`).
#[tauri::command]
#[specta::specta]
pub async fn list_staging_recovery(
    app: tauri::AppHandle,
) -> Result<Vec<amby_core::staging_recovery::StagingRecoveryEntry>, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        let _mutation_guard = scope.mutation_gate.lock_or_recover();
        Ok(amby_core::staging_recovery::list_recovered_staging(
            &scope.get()?,
        )?)
    })
    .await
}

/// Journals that crash recovery could not finish or set aside (see `amby_core::recovery_issues`).
#[tauri::command]
#[specta::specta]
pub async fn list_recovery_issues(
    app: tauri::AppHandle,
    vault_path: String,
) -> Result<Vec<amby_core::recovery_issues::RecoveryIssue>, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let _mutation_guard = db.mutation_gate.lock_or_recover();
        Ok(amby_core::recovery_issues::list(&archive_vault(
            &db,
            &vault_path,
        )?))
    })
    .await
}

/// Tries the recovery of the database journals again and returns what is left. Restored files
/// reach the index through the watcher.
#[tauri::command]
#[specta::specta]
pub async fn retry_recovery(
    app: tauri::AppHandle,
    vault_path: String,
) -> Result<Vec<amby_core::recovery_issues::RecoveryIssue>, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        amby_core::recovery_issues::retry(&archive_vault(&db, &vault_path)?)
    })
    .await
}

/// Writes the recovered bytes as a new file next to the original path; never replaces
/// anything and keeps the recovered entry. Returns the vault-relative path of the copy.
#[tauri::command]
#[specta::specta]
pub async fn restore_staging_recovery_copy(
    app: tauri::AppHandle,
    id: String,
) -> Result<String, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        Ok(amby_core::staging_recovery::restore_recovered_staging_copy(
            &scope.get()?,
            &id,
        )?)
    })
    .await
}

/// Removes one recovered file and its label. The frontend asks the person first.
#[tauri::command]
#[specta::specta]
pub async fn delete_staging_recovery(
    app: tauri::AppHandle,
    id: String,
) -> Result<(), StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        Ok(amby_core::staging_recovery::delete_recovered_staging(
            &scope.get()?,
            &id,
        )?)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn list_trash(
    app: tauri::AppHandle,
) -> Result<Vec<recycle_bin::TrashEntry>, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        Ok(recycle_bin::list(&scope.get()?))
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn read_trash_preview(
    app: tauri::AppHandle,
    trash_id: String,
    relative_path: String,
) -> Result<recycle_bin::TrashPreview, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        let _mutation_guard = scope.mutation_gate.lock_or_recover();
        Ok(recycle_bin::read_preview(
            &scope.get()?,
            &trash_id,
            &relative_path,
        )?)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn restore_trash(
    app: tauri::AppHandle,
    trash_id: String,
) -> Result<MutationOutcome, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, generation, gate| {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        let db = app.state::<VaultContext>();
        let watcher_state = app.state::<WatcherState>();
        let vault = scope.get()?;
        let preview = recycle_bin::preview_restore(&vault, &trash_id)?;
        let mut writes = vec![(
            (preview.destination.clone()),
            watcher::path_fingerprint_for_move(&preview.payload),
        )];
        writes.extend(preview.restored_paths.iter().filter_map(|source| {
            let relative = source.strip_prefix(&preview.payload).ok()?;
            Some((
                preview.destination.join(relative),
                watcher::path_fingerprint_for_move(source),
            ))
        }));
        let mut restored_paths: Vec<_> = writes.iter().map(|(path, _)| path.clone()).collect();
        let prepared = watcher_state.self_writes.prepare_write(writes);
        let result = match recycle_bin::restore(&vault, &trash_id) {
            Ok(result) => {
                watcher_state.self_writes.confirm_prepared_write(&prepared);
                result
            }
            Err(error) => {
                watcher_state.self_writes.cancel_prepared_write(&prepared);
                return Err(error.into());
            }
        };
        let outcome = sync_mutation_result(&db, &vault, result);
        restored_paths.extend(mutation_paths(&outcome.mutation));
        restored_paths.sort();
        restored_paths.dedup();
        drop(gate);
        watcher::notify_published_files(app, &vault, generation, &restored_paths, None);
        Ok(outcome)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn purge_trash(app: tauri::AppHandle, trash_id: String) -> Result<(), StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        Ok(recycle_bin::purge(&scope.get()?, &trash_id)?)
    })
    .await
}

/// The files of the archive `.amby/archive/` (docs/sync-plan.md, К6): the panel shows only these.
#[tauri::command]
#[specta::specta]
pub async fn list_archive(
    app: tauri::AppHandle,
    vault_path: String,
) -> Result<Vec<crate::archive::ArchiveEntry>, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let _mutation_guard = db.mutation_gate.lock_or_recover();
        Ok(crate::archive::list(&archive_vault(&db, &vault_path)?))
    })
    .await
}

fn archive_vault(db: &VaultContext, vault_path: &str) -> Result<PathBuf, StorageError> {
    let vault = db.root()?;
    if Path::new(vault_path).canonicalize().ok().as_ref() != Some(&vault) {
        return Err("Archive belongs to a different workspace".into());
    }
    Ok(vault)
}

/// A read-only look at an archived file (К6).
#[tauri::command]
#[specta::specta]
pub async fn read_archive_preview(
    app: tauri::AppHandle,
    archive_id: String,
    relative_path: String,
) -> Result<recycle_bin::TrashPreview, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        let _mutation_guard = scope.mutation_gate.lock_or_recover();
        Ok(crate::archive::read_preview(
            &scope.get()?,
            &archive_id,
            &relative_path,
        )?)
    })
    .await
}

/// «Вернуть» from the archive (К6): without replacing, a free name when the path is taken; the
/// final path is `primary_path` of the mutation.
#[tauri::command]
#[specta::specta]
pub async fn restore_archive(
    app: tauri::AppHandle,
    archive_id: String,
    vault_path: String,
) -> Result<MutationOutcome, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, gate| {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let watcher_state = app.state::<WatcherState>();
        let ArchiveRestore {
            outcome,
            vault,
            generation,
            restored_paths,
        } = restore_archive_locked(&db, &watcher_state, &archive_id, &vault_path)?;
        drop(gate);
        watcher::notify_published_files(app, &vault, generation, &restored_paths, None);
        Ok(outcome)
    })
    .await
}

pub(crate) struct ArchiveRestore {
    pub(crate) outcome: MutationOutcome,
    vault: PathBuf,
    generation: u64,
    restored_paths: Vec<PathBuf>,
}

#[cfg(test)]
pub(crate) fn restore_archive_inner(
    db: &VaultContext,
    watcher_state: &WatcherState,
    archive_id: &str,
    vault_path: &str,
) -> Result<ArchiveRestore, StorageError> {
    let _mutation_guard = db.mutation_gate.lock_or_recover();
    restore_archive_locked(db, watcher_state, archive_id, vault_path)
}

fn restore_archive_locked(
    db: &VaultContext,
    watcher_state: &WatcherState,
    archive_id: &str,
    vault_path: &str,
) -> Result<ArchiveRestore, StorageError> {
    let vault = archive_vault(db, vault_path)?;
    let generation = db.generation()?;
    let (source, target) = crate::archive::restore_places(&vault, archive_id)?;
    let writes = vec![(target.clone(), watcher::path_fingerprint_for_move(&source))];
    let mut restored_paths = vec![target];
    let prepared = watcher_state.self_writes.prepare_write(writes);
    let result = match crate::archive::restore(&vault, archive_id) {
        Ok(result) => {
            watcher_state.self_writes.confirm_prepared_write(&prepared);
            result
        }
        Err(error) => {
            watcher_state.self_writes.cancel_prepared_write(&prepared);
            return Err(error.into());
        }
    };
    let outcome = sync_mutation_result(db, &vault, result);
    restored_paths.extend(mutation_paths(&outcome.mutation));
    restored_paths.sort();
    restored_paths.dedup();
    Ok(ArchiveRestore {
        outcome,
        vault,
        generation,
        restored_paths,
    })
}

/// Developer command (К9, К11 (е)): puts the entries moved by the migration of the old trash back
/// into `.amby/trash/` by the journal. Not wired to any button; called by hand from the console of
/// the developer tools: `invoke("rollback_archive_migration")`.
#[tauri::command]
#[specta::specta]
pub async fn rollback_archive_migration(
    app: tauri::AppHandle,
) -> Result<Vec<String>, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        let report = crate::archive_migration::rollback(&scope.get()?)?;
        Ok(report.skipped)
    })
    .await
}

/// «Удалить из архива» (К6) by the setting of К4: the system trash, or for good.
#[tauri::command]
#[specta::specta]
pub async fn purge_archive(
    app: tauri::AppHandle,
    archive_id: String,
    mode: recycle_bin::DeleteMode,
) -> Result<(), StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        Ok(crate::archive::purge(
            &scope.get()?,
            &archive_id,
            mode,
            &crate::system_recycle_bin::OsTrash,
        )?)
    })
    .await
}

#[cfg(test)]
#[path = "history_tests.rs"]
mod tests;
