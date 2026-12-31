use std::collections::HashSet;
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{Emitter, Listener, Manager};

use crate::lock_util::LockExt;
use crate::mcp_clients::{self, McpClient};
use crate::start_over::{self, StartOverDeps, StartOverOptions, StartOverRefusal, StartOverReport};
use crate::sync::runtime::SyncRuntime;
use crate::sync::service::SyncService;
use crate::vault_context::VaultContext;
use crate::watcher::WatcherState;

const VERIFY_CLEAN_EVENT: &str = "amby:start-over-verify-clean";
const VERIFY_CLEAN_REPLY_EVENT: &str = "amby:start-over-verify-reply";
const VERIFY_CLEAN_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Clone, Serialize)]
struct VerifyCleanRequest {
    id: String,
}

#[derive(Deserialize)]
struct VerifyCleanReply {
    id: String,
    label: String,
    clean: bool,
}

/// Asks every live editing window whether it has zero unsaved
/// editor/layer buffers while `mutation_gate` is already held. Editing windows answer from in-memory
/// state without acquiring `mutation_gate`, so no deadlock is possible.
fn verify_editing_windows_clean(app: &tauri::AppHandle) -> Result<(), StartOverRefusal> {
    let mut expected: HashSet<String> = app.webview_windows().into_keys().collect();
    if expected.is_empty() {
        return Ok(());
    }

    let request_id = ulid::Ulid::generate().to_string();
    let (tx, rx) = mpsc::channel::<VerifyCleanReply>();
    let expected_id = request_id.clone();
    let listener_id = app.listen(VERIFY_CLEAN_REPLY_EVENT, move |event| {
        if let Ok(reply) = serde_json::from_str::<VerifyCleanReply>(event.payload()) {
            if reply.id == expected_id {
                let _ = tx.send(reply);
            }
        }
    });

    let emit_result = app.emit(
        VERIFY_CLEAN_EVENT,
        VerifyCleanRequest {
            id: request_id.clone(),
        },
    );
    if emit_result.is_err() {
        app.unlisten(listener_id);
        return Err(StartOverRefusal::UnsavedChanges);
    }

    let deadline = Instant::now() + VERIFY_CLEAN_TIMEOUT;
    while !expected.is_empty() {
        let now = Instant::now();
        if now >= deadline {
            app.unlisten(listener_id);
            return Err(StartOverRefusal::UnsavedChanges);
        }
        match rx.recv_timeout(deadline - now) {
            Ok(reply) => {
                if !reply.clean {
                    app.unlisten(listener_id);
                    return Err(StartOverRefusal::UnsavedChanges);
                }
                expected.remove(&reply.label);
            }
            Err(_) => {
                app.unlisten(listener_id);
                return Err(StartOverRefusal::UnsavedChanges);
            }
        }
    }
    app.unlisten(listener_id);
    Ok(())
}

struct LiveStartOverDeps<'a> {
    app: &'a tauri::AppHandle,
    handle: tokio::runtime::Handle,
}

impl StartOverDeps for LiveStartOverDeps<'_> {
    fn clear_sync_keychain(&self) -> Result<bool, ()> {
        let Some(service) = self.app.try_state::<SyncService>() else {
            return Ok(false);
        };
        service.forget_local_secrets().map_err(|_| ())
    }

    fn clear_sync_connection(&self) -> Result<bool, ()> {
        let Some(service) = self.app.try_state::<SyncService>() else {
            return Ok(false);
        };
        service.clear_local_connection().map_err(|_| ())
    }

    fn delete_ai_credential(&self, credential_id: &str) -> Result<(), ()> {
        self.app
            .state::<crate::credentials::AiCredentials>()
            .delete(credential_id)
            .map_err(|_| ())
    }

    fn logout_ai_providers(&self, app_root: &Path) -> Result<(), ()> {
        let mut had_error = false;
        let is_plain_dir = |path: &Path| {
            std::fs::symlink_metadata(path)
                .is_ok_and(|meta| !meta.file_type().is_symlink() && meta.is_dir())
        };
        let claude_dir = app_root.join("claude");
        if is_plain_dir(&claude_dir) {
            if let Some(binary) = crate::ai::claude_code::launch::find_binary() {
                if let Ok(home) = crate::ai::claude_code::home::prepare_home(app_root) {
                    let signed_in = self.handle.block_on(async {
                        crate::ai::claude_code::launch::login_status(&binary, &home)
                            .await
                            .is_ok()
                    });
                    if signed_in
                        && self
                            .handle
                            .block_on(crate::ai::claude_code::launch::logout_claude(
                                &binary, &home,
                            ))
                            .is_err()
                    {
                        had_error = true;
                    }
                }
            }
        }
        let codex_dir = app_root.join("codex");
        if is_plain_dir(&codex_dir) {
            if let Some(binary) = crate::ai::codex::launch::find_binary() {
                if let Ok(home) = crate::ai::codex::home::prepare_home(app_root) {
                    let signed_in = self.handle.block_on(async {
                        crate::ai::codex::launch::login_status(&binary, &home)
                            .await
                            .is_ok()
                    });
                    if signed_in
                        && self
                            .handle
                            .block_on(crate::ai::codex::launch::logout_codex(&binary, &home))
                            .is_err()
                    {
                        had_error = true;
                    }
                }
            }
        }
        if had_error {
            Err(())
        } else {
            Ok(())
        }
    }

    fn clear_debug_runtime(&self) -> Result<(), ()> {
        let Some(debug) = self.app.try_state::<crate::logging::DebugState>() else {
            return Ok(());
        };
        let _ = debug.0.configure(crate::logging::DebugConfig::default());
        debug.0.clear().map_err(|_| ())
    }

    fn clear_web_data(&self) -> Result<bool, ()> {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        {
            let window = self
                .app
                .get_webview_window(crate::state::MAIN_WINDOW_LABEL)
                .ok_or(())?;
            self.handle
                .block_on(super::web_view::close_and_clear_all(&window))
                .map_err(|_| ())
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            Ok(false)
        }
    }

    fn remove_cli_path(&self) -> Result<bool, ()> {
        #[cfg(unix)]
        {
            let env = crate::cli_path::UnixEnv::current();
            let before = crate::cli_path::status(&env);
            let was_present = matches!(
                before.state,
                crate::cli_path::CliPathState::On | crate::cli_path::CliPathState::NeedsPath
            );
            match crate::cli_path::remove(&env) {
                Ok(_) => Ok(was_present),
                Err(crate::cli_path::CliPathError::Unavailable) => Ok(false),
                Err(_) => Err(()),
            }
        }
        #[cfg(windows)]
        {
            let before = crate::cli_path::status();
            let was_present = before.state == crate::cli_path::CliPathState::On;
            match crate::cli_path::remove() {
                Ok(_) => Ok(was_present),
                Err(crate::cli_path::CliPathError::Unavailable) => Ok(false),
                Err(_) => Err(()),
            }
        }
    }

    fn disconnect_mcp_client(&self, client: McpClient) -> Result<bool, ()> {
        if !mcp_clients::status(client).connected {
            return Ok(false);
        }
        mcp_clients::disconnect(client)
            .map(|_| true)
            .map_err(|_| ())
    }
}

#[tauri::command]
#[specta::specta]
pub async fn start_over(
    app: tauri::AppHandle,
    options: StartOverOptions,
) -> Result<StartOverReport, StartOverRefusal> {
    let handle = tokio::runtime::Handle::current();
    let app_clone = app.clone();
    tokio::task::spawn_blocking(move || start_over_blocking(&app_clone, handle, options))
        .await
        .map_err(|_| StartOverRefusal::Busy)?
}

fn start_over_blocking(
    app: &tauri::AppHandle,
    handle: tokio::runtime::Handle,
    options: StartOverOptions,
) -> Result<StartOverReport, StartOverRefusal> {
    let context = app.state::<VaultContext>();
    let watcher = app.state::<WatcherState>();
    let grants = app.state::<crate::path_grants::PathGrants>();
    let db_runtime = app.state::<crate::database::runtime_state::DatabaseRuntimeState>();
    let db_history = app.state::<crate::database::history::DatabaseHistoryState>();
    let ai_streams = app.state::<crate::ai::AiStreamState>();
    let sync_runtime = app.try_state::<SyncRuntime>();

    // Hold `mutation_gate` continuously from the final clean verification through vault close and
    // deletion so no window or CLI request can write in between.
    let mutation_guard = start_over::try_acquire_mutation_gate(&context)?;

    let writes_pending = crate::commands::notes::write_sequencer().has_pending();
    let sync_busy = sync_runtime
        .as_ref()
        .is_some_and(|runtime| runtime.is_busy());
    let ai_busy = options.remove_ai_connections && ai_streams.has_active();
    start_over::check_not_busy(writes_pending, sync_busy, ai_busy)?;

    let _claude_guard = if options.remove_ai_connections {
        Some(
            crate::ai::claude_code::CLAUDE_HOME_LOCK
                .try_lock()
                .map_err(|_| StartOverRefusal::Busy)?,
        )
    } else {
        None
    };
    let _codex_guard = if options.remove_ai_connections {
        Some(
            crate::ai::codex::CODEX_HOME_LOCK
                .try_lock()
                .map_err(|_| StartOverRefusal::Busy)?,
        )
    } else {
        None
    };

    let _app_data_guard = crate::app_data::try_lock_app_data_writes()
        .map_err(|_| StartOverRefusal::Busy)?
        .ok_or(StartOverRefusal::Busy)?;

    // Verify every editing window still has zero dirty/unsaved buffers while `mutation_gate` is held.
    verify_editing_windows_clean(app)?;

    // Recovery drafts do not take `mutation_gate`: hold them off from this check until the vault
    // is closed. Taken after the windows answered, so none of them can be waiting on it.
    let _drafts = start_over::hold_recovery_writes(&context);

    // Refuse if the active vault has any pending recovery draft in `.amby/recovery/`.
    let active_vault = context
        .conn
        .lock_or_recover()
        .as_ref()
        .map(|active| active.root.clone());
    start_over::check_vault_recovery_clear(active_vault.as_deref())?;

    let (app_root, isolated_profile) = crate::app_data::app_root_with_isolation(app)
        .map_err(|_| StartOverRefusal::AppDataUnavailable)?;
    let log_dir = super::debug::log_dir_for_root(&app_root, isolated_profile);

    // Close the open vault cleanly while still holding `mutation_gate`.
    *watcher.watcher.lock_or_recover() = None;
    watcher
        .self_writes
        .active_generation
        .store(0, Ordering::Release);
    if let Some(runtime) = &sync_runtime {
        runtime.deactivate_vault();
    }
    grants.forget_all();
    db_runtime.reset_for_generation(None);
    db_history.clear(None);
    let closed_vault = context.close_under_gate(&mutation_guard);
    let protected_active = closed_vault.or(active_vault);

    let deps = LiveStartOverDeps { app, handle };
    let report = start_over::execute_in_roots(
        &app_root,
        &log_dir,
        isolated_profile,
        protected_active.as_deref(),
        &options,
        &deps,
    );
    #[cfg(desktop)]
    crate::devtools::refresh_windows(app);
    Ok(report)
}
