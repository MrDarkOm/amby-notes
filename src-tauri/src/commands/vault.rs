use crate::lock_util::LockExt;
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{Emitter, Manager};

use crate::path_grants::{self, PathGrants};
use crate::storage_error::StorageError;
use crate::vault_context;
use crate::vault_index;
use crate::watcher::{self, WatcherState};

/// The folder the webview names, in its real form, if and only if Rust itself vouches for it: the
/// open vault, a folder the system dialog gave out, or a known vault (IPC-03, CORE-06). The webview
/// can write any string, so a string alone is never enough to open, migrate or recover a folder.
fn trusted_vault_folder(
    app: &tauri::AppHandle,
    context: &vault_context::VaultContext,
    grants: &PathGrants,
    vault_path: &str,
) -> Result<std::path::PathBuf, String> {
    let canonical = Path::new(vault_path)
        .canonicalize()
        .map_err(|error| format!("Vault not accessible: {error}"))?;
    #[cfg(target_os = "android")]
    super::android_vault::check_shared_folder(app, &canonical)?;
    let active_root = context
        .conn
        .lock_or_recover()
        .as_ref()
        .map(|active| active.root.clone());
    let registry = crate::app_data::app_root(app)
        .ok()
        .and_then(|root| std::fs::read_to_string(root.join(path_grants::WORKSPACES_FILE)).ok())
        .unwrap_or_default();
    if path_grants::vault_path_trusted(&canonical, active_root.as_deref(), grants, &registry) {
        Ok(canonical)
    } else {
        Err(path_grants::ERR_PATH_NOT_GRANTED.to_string())
    }
}

#[tauri::command]
#[specta::specta]
pub async fn open_vault(app: tauri::AppHandle) -> Result<Option<String>, StorageError> {
    #[cfg(mobile)]
    {
        // The private default remains available without shared storage permission.
        let real = super::mobile_vault::ensure_mobile_vault(&mobile_vault_base(&app)?)?;
        app.state::<PathGrants>().grant_folder(&real);
        Ok(Some(real.to_string_lossy().into_owned()))
    }
    #[cfg(not(mobile))]
    {
        let Some(path) = super::pick_folder(&app).await? else {
            return Ok(None);
        };
        if let Ok(real) = path.clone().into_path() {
            app.state::<PathGrants>().grant_folder(&real);
        }
        Ok(Some(path.to_string()))
    }
}

/// Android keeps the vault in `no_backup/`, which Auto Backup and device transfer never read:
/// the vault is plaintext and must not reach a cloud backup. It stays app-private, survives
/// updates and goes away with the app.
#[cfg(mobile)]
fn mobile_vault_base(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .local_data_dir()
        .map_err(|error| error.to_string())?
        .join("no_backup")
        .join("Amby")
        .join("vaults"))
}

const VAULT_OPENING_EVENT: &str = "amby:vault-opening";
/// Often enough to look alive, seldom enough to cost nothing.
const OPENING_EVENT_EVERY: std::time::Duration = std::time::Duration::from_millis(100);

/// What a vault that is being opened is busy with; `total` is 0 where nothing is counted.
#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct VaultOpeningProgress {
    stage: &'static str,
    done: usize,
    total: usize,
}

/// Open a vault away from the main thread: a first opening builds the index and can take long.
/// Without `assign_ids` a note that has no `amby-id` refuses the opening with `vaultNeedsIds`
/// before any note is written; the renderer then runs the ID migration and opens again.
#[tauri::command]
#[specta::specta]
pub async fn load_vault(
    app: tauri::AppHandle,
    vault_path: String,
    assign_ids: bool,
) -> Result<vault_index::LoadVaultResult, StorageError> {
    super::mutation_queue::ordered_mutation_storage(move || {
        load_vault_blocking(&app, &vault_path, assign_ids)
    })
    .await
}

fn load_vault_blocking(
    app: &tauri::AppHandle,
    vault_path: &str,
    assign_ids: bool,
) -> Result<vault_index::LoadVaultResult, StorageError> {
    use vault_context::OpeningStage;
    let context = app.state::<vault_context::VaultContext>();
    let grants = app.state::<PathGrants>();
    let canonical = trusted_vault_folder(app, &context, &grants, vault_path)?;
    let mut told = std::time::Instant::now();
    let mut progress = |stage| {
        let stage = match stage {
            OpeningStage::Notes { done, total } => {
                if told.elapsed() < OPENING_EVENT_EVERY {
                    return;
                }
                told = std::time::Instant::now();
                VaultOpeningProgress {
                    stage: "notes",
                    done,
                    total,
                }
            }
            OpeningStage::Search => VaultOpeningProgress {
                stage: "search",
                done: 0,
                total: 0,
            },
            OpeningStage::Databases => VaultOpeningProgress {
                stage: "databases",
                done: 0,
                total: 0,
            },
        };
        let _ = app.emit(VAULT_OPENING_EVENT, stage);
    };
    let loaded = context.activate_with(
        canonical.to_str().ok_or("Invalid vault path encoding")?,
        vault_context::Opening {
            assign_ids,
            progress: &mut progress,
        },
        |_| Ok(()),
        |mut loaded, generation| {
            if context
                .active_desktop_lease()
                .is_some_and(|(previous, _)| previous != canonical)
            {
                crate::sync::deactivate_for_closed_vault(app);
            }
            loaded.generation = generation;
            loaded
        },
    )?;
    // What was picked for the old vault (folders, files to import) does not carry over.
    grants.forget_all();
    publish_database_state(&context, &app.state(), loaded.generation);
    if let Some(history) = app.try_state::<crate::database::history::DatabaseHistoryState>() {
        history.clear(None);
    }
    crate::shadow_check::note_full_tree(
        Path::new(&loaded.vault_path),
        loaded.generation,
        &loaded.tree,
    );
    Ok(loaded)
}

/// Tell the database module what the opened vault holds. Nothing is told when another vault was
/// opened in between: that would reset the state of the newer one.
fn publish_database_state(
    context: &vault_context::VaultContext,
    runtime: &crate::database::runtime_state::DatabaseRuntimeState,
    generation: u64,
) {
    let active = context.conn.lock_or_recover();
    let Some(active) = active
        .as_ref()
        .filter(|active| active.generation == generation)
    else {
        return;
    };
    if let Ok(Some(projection)) =
        crate::database::projection::cached_projection_version(&active.connection, &active.root)
    {
        runtime.set_enabled(generation, true);
        runtime.set_projection(generation, Some(projection));
    } else {
        runtime.reset_for_generation(Some(generation));
    }
}

/// Read the vault that another window has already activated without replacing
/// the process-wide backend context a second time. Runs away from the main
/// thread because refreshing a large vault can walk disk and update SQLite.
#[tauri::command]
#[specta::specta]
pub async fn load_active_vault(
    app: tauri::AppHandle,
) -> Result<vault_index::LoadVaultResult, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        let context = app.state::<vault_context::VaultContext>();
        let runtime = app.state::<crate::database::runtime_state::DatabaseRuntimeState>();
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or("No vault open")?;
        let loaded = active.refresh()?;
        if let Ok(Some(projection)) =
            crate::database::projection::cached_projection_version(&active.connection, &active.root)
        {
            runtime.set_enabled(loaded.generation, true);
            runtime.set_projection(loaded.generation, Some(projection));
        } else {
            runtime.reset_for_generation(Some(loaded.generation));
        }
        crate::shadow_check::note_full_tree(&active.root, loaded.generation, &loaded.tree);
        Ok(loaded)
    })
    .await
}

/// Bring the index and the sidebar tree up to date for the paths the watcher reported, without
/// reading the rest of the vault. `null` means a point refresh cannot cover them (the vault
/// root, a bulk change, an identity clash): the renderer then runs `load_active_vault`.
/// Runs away from the main thread so watcher bursts do not stall typing or animations.
#[tauri::command]
#[specta::specta]
pub async fn refresh_vault_paths(
    app: tauri::AppHandle,
    paths: Vec<String>,
) -> Result<Option<vault_context::PathsRefresh>, StorageError> {
    let mut changed = std::collections::HashSet::new();
    for path in paths {
        let path = std::path::PathBuf::from(path);
        if path
            .components()
            .any(|part| matches!(part, std::path::Component::ParentDir))
        {
            return Err("A path may not leave the vault".into());
        }
        changed.insert(path);
    }
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        let context = app.state::<vault_context::VaultContext>();
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or("No vault open")?;
        let refreshed = active.refresh_paths(changed)?;
        if let Some(refresh) = &refreshed {
            crate::shadow_check::note_patch(
                &active.root,
                active.generation,
                "refresh_paths",
                refresh.sync.path_to_id.len(),
                &refresh.patch,
            );
        }
        Ok(refreshed)
    })
    .await
}

fn reindex_staged_error(error: vault_context::ReindexStagedError) -> StorageError {
    match error {
        vault_context::ReindexStagedError::NoVaultOpen => vault_context::NoVaultOpen.into(),
        vault_context::ReindexStagedError::StaleGeneration => "vaultGenerationConflict".into(),
        vault_context::ReindexStagedError::Index(error) => error.into(),
    }
}

/// Rebuild the vault index and database projections away from the main thread and outside the
/// vault mutation queue during disk walking and projection preparation. Only publication holds
/// the queue and `mutation_gate`, after re-verifying generation and mutation epoch.
#[tauri::command]
#[specta::specta]
pub async fn reindex_vault(
    app: tauri::AppHandle,
) -> Result<vault_index::LoadVaultResult, StorageError> {
    super::mutation_queue::reindex_vault_staged(
        app,
        move |app, expected_generation, acquire_publish_turn| {
            let context = app.state::<vault_context::VaultContext>();
            let runtime = app.state::<crate::database::runtime_state::DatabaseRuntimeState>();
            let loaded = context
                .reindex_staged(expected_generation, acquire_publish_turn, |generation| {
                    publish_database_state(&context, &runtime, generation);
                })
                .map_err(reindex_staged_error)?;
            crate::shadow_check::note_full_tree(
                Path::new(&loaded.vault_path),
                loaded.generation,
                &loaded.tree,
            );
            Ok(loaded)
        },
    )
    .await
}

const ID_MIGRATION_PROGRESS_EVENT: &str = "amby:id-migration-progress";

#[derive(serde::Serialize, Clone)]
struct IdMigrationProgress {
    done: usize,
    total: usize,
}

/// Runs an ID migration away from the main thread, where it would freeze the window for as long
/// as it writes, and reports how many notes are done.
async fn run_id_migration<T: Send + 'static>(
    app: tauri::AppHandle,
    vault_path: String,
    run: impl FnOnce(&Path, vault_index::MigrationProgress) -> Result<T, vault_index::MigrationError>
        + Send
        + 'static,
) -> Result<T, StorageError> {
    super::mutation_queue::ordered_mutation_storage(move || {
        let context = app.state::<vault_context::VaultContext>();
        let _mutation_guard = context.mutation_gate.lock_or_recover();
        let canonical =
            trusted_vault_folder(&app, &context, &app.state::<PathGrants>(), &vault_path)?;
        if !canonical.is_dir() {
            return Err(format!("Vault is not a directory: {}", canonical.display()).into());
        }
        let _lease = context.reserve_desktop(&canonical)?;
        amby_core::structural::recover_desktop(&canonical)?;
        Ok(run(&canonical, &mut |done, total| {
            let _ = app.emit(
                ID_MIGRATION_PROGRESS_EVENT,
                IdMigrationProgress { done, total },
            );
        })?)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn apply_id_migration(
    app: tauri::AppHandle,
    vault_path: String,
) -> Result<vault_index::IdMigrationResult, StorageError> {
    run_id_migration(
        app,
        vault_path,
        vault_index::apply_id_migration_with_progress,
    )
    .await
}

/// Opening one note: gives it an `amby-id` if it has none, without walking the vault (CORE-04).
#[tauri::command]
#[specta::specta]
pub async fn apply_note_id_migration(
    app: tauri::AppHandle,
    note_id: String,
) -> Result<(), StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        let context = app.state::<vault_context::VaultContext>();
        migrate_note_id_locked(&context, &note_id)
    })
    .await
}

/// Caller holds the vault mutation gate across identity assignment and the subsequent read.
pub(super) fn migrate_note_id_locked(
    context: &vault_context::VaultContext,
    note_id: &str,
) -> Result<(), StorageError> {
    let (root, rel_path) = {
        let conn_guard = context.conn.lock_or_recover();
        let conn = conn_guard.as_ref().ok_or("No vault open")?;
        let note = vault_index::note_by_id(conn, &conn.root, note_id)?;
        let rel = Path::new(&note.path)
            .strip_prefix(&conn.root)
            .map(vault_index::normalize_rel_path)
            .map_err(|error| error.to_string())?;
        (conn.root.clone(), rel)
    };
    let _text_write = crate::paths::lock_text_write(&root)?;
    amby_core::structural::ensure_clean_for_text_edit(&root)?;
    Ok(vault_index::apply_note_id_migration(&root, &rel_path)?)
}

#[tauri::command]
#[specta::specta]
pub async fn inspect_id_migrations(
    app: tauri::AppHandle,
    context: tauri::State<'_, vault_context::VaultContext>,
    grants: tauri::State<'_, PathGrants>,
    vault_path: String,
) -> Result<Vec<vault_index::IdMigrationRecovery>, StorageError> {
    let canonical = trusted_vault_folder(&app, &context, &grants, &vault_path)?;
    Ok(vault_index::unfinished_id_migrations(&canonical)?)
}

#[tauri::command]
#[specta::specta]
pub async fn recover_id_migration(
    app: tauri::AppHandle,
    vault_path: String,
    journal_path: String,
    action: vault_index::IdMigrationRecoveryAction,
) -> Result<vault_index::IdMigrationRecovery, StorageError> {
    run_id_migration(app, vault_path, move |vault, progress| {
        vault_index::recover_id_migration_with_progress(vault, &journal_path, action, progress)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn list_files(app: tauri::AppHandle) -> Result<Vec<vault_index::TreeItem>, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        let db = app.state::<vault_context::VaultContext>();
        let conn_guard = db.conn.lock_or_recover();
        let conn = conn_guard.as_ref().ok_or("No vault open")?;
        Ok(conn.refresh().map(|loaded| {
            crate::shadow_check::note_full_tree(&conn.root, loaded.generation, &loaded.tree);
            loaded.tree
        })?)
    })
    .await
}

/// Capture the watcher identity on the event thread. Reading the vault connection
/// can wait for SQLite, so do that on a worker and recheck the identity there.
#[cfg(target_os = "android")]
pub(crate) fn resume_vault(app: &tauri::AppHandle) {
    let generation = app
        .state::<WatcherState>()
        .self_writes
        .active_generation
        .load(Ordering::Acquire);
    if generation == 0 {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let context = app.state::<vault_context::VaultContext>();
        let (root, index) = {
            let conn = context.conn.lock_or_recover();
            let Some(active) = conn.as_ref().filter(|v| v.generation == generation) else {
                return;
            };
            (active.root.clone(), Arc::clone(&active.index_changes))
        };
        let state = app.state::<WatcherState>();
        let Some(changes) = state.resume_changes(&root, generation, &index) else {
            return;
        };
        if let Some(runtime) = app.try_state::<crate::sync::runtime::SyncRuntime>() {
            runtime.notify_path(&root);
        }
        watcher::emit_workspace_config_changed(&app, generation);
        for change in changes {
            watcher::emit_external_change(&app, &root, generation, change);
        }
    });
}

#[tauri::command]
#[specta::specta]
pub async fn start_vault_watcher(app: tauri::AppHandle) -> Result<(), StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        use notify::Watcher;
        let state = app.state::<WatcherState>();
        let context = app.state::<vault_context::VaultContext>();
        let (vault, generation, index_changes) = {
            let active = context.conn.lock_or_recover();
            let active = active.as_ref().ok_or("No vault open")?;
            (
                active.root.clone(),
                active.generation,
                Arc::clone(&active.index_changes),
            )
        };
        state
            .self_writes
            .active_generation
            .store(generation, Ordering::Release);
        let own_writes = Arc::clone(&state.self_writes.own_writes);
        let active_generation = Arc::clone(&state.self_writes.active_generation);
        let batch = Arc::clone(&state.batch);
        let app_handle = app.clone();
        let watched_vault = vault.clone();

        let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
            if active_generation.load(Ordering::Acquire) != generation {
                return;
            }

            // Synchronisation hears about every change in the vault: also the ones Amby made itself
            // (the self-write records below only keep the renderer from reloading its own saves) and
            // the documented files in `.amby/` (docs/sync-plan.md, Р4, Р10).
            crate::sync::notify_watch_event(&app_handle, &watched_vault, &res);
            if watcher::workspace_config_changed(&res, &watched_vault, &own_writes, generation) {
                watcher::emit_workspace_config_changed(&app_handle, generation);
            }
            let changes = watcher::queue_external_changes(
                res,
                &watched_vault,
                &own_writes,
                generation,
                &index_changes,
            );
            // All renderer notifications, including database and project invalidation,
            // are released together after a sync batch is complete.
            for change in batch.push(changes) {
                watcher::emit_external_change(&app_handle, &watched_vault, generation, change);
            }
        })
        .map_err(|e| e.to_string())?;

        watcher
            .watch(&vault, notify::RecursiveMode::Recursive)
            .map_err(|error| {
                state
                    .self_writes
                    .active_generation
                    .store(0, Ordering::Release);
                error.to_string()
            })?;

        *state.watcher.lock_or_recover() = Some(watcher);
        context.set_watcher_identity(Some(generation))?;
        crate::sync::activate_for_open_vault(app, vault);
        Ok(())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn stop_vault_watcher(app: tauri::AppHandle) -> Result<(), StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        let state = app.state::<WatcherState>();
        let context = app.state::<vault_context::VaultContext>();
        crate::sync::deactivate_for_closed_vault(app);
        *state.watcher.lock_or_recover() = None;
        state
            .self_writes
            .active_generation
            .store(0, Ordering::Release);
        context.set_watcher_identity(None)?;
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::publish_database_state;
    use crate::database::runtime_state::DatabaseRuntimeState;
    use crate::vault_context::VaultContext;

    #[test]
    fn a_vault_opened_later_keeps_its_database_state() {
        let folders = [0, 1].map(|index| {
            let id = ulid::Ulid::generate();
            let folder = std::env::temp_dir().join(format!("amby-open-{index}-{id}"));
            std::fs::create_dir_all(&folder).unwrap();
            folder
        });
        let context = VaultContext::new();
        let runtime = DatabaseRuntimeState::default();
        let [first, second] = folders.each_ref().map(|folder| {
            context
                .activate(
                    folder.to_str().unwrap(),
                    |_| Ok(()),
                    |_, generation| generation,
                )
                .unwrap()
        });
        publish_database_state(&context, &runtime, second);
        assert!(runtime.state(Some(second)).enabled);
        // The end of the first opening arrives late.
        publish_database_state(&context, &runtime, first);
        assert!(runtime.state(Some(second)).enabled);
        // Windows does not delete the folder of an index that is still open.
        drop(context);
        for folder in folders {
            std::fs::remove_dir_all(folder).unwrap();
        }
    }

    #[test]
    fn a_vault_is_never_opened_on_the_main_thread() {
        assert!(include_str!("vault.rs").contains("pub async fn load_vault("));
    }
}
