//! IPC of the Android "Reset secure storage" action. Registered on every target so the generated
//! bindings carry it, but only Android does anything: elsewhere it fails with `unsupported` and
//! touches nothing. The orchestration is in [`crate::secure_reset`].

use crate::sync::types::SyncError;

/// Empties the Keystore-backed stores of sync secrets and AI keys. Never touches the vault.
#[tauri::command]
#[specta::specta]
pub async fn reset_secure_storage(app: tauri::AppHandle) -> Result<(), SyncError> {
    reset(app).await
}

#[cfg(not(target_os = "android"))]
async fn reset(_app: tauri::AppHandle) -> Result<(), SyncError> {
    Err(SyncError::new("unsupported"))
}

#[cfg(target_os = "android")]
async fn reset(app: tauri::AppHandle) -> Result<(), SyncError> {
    use tauri::Manager;

    let result = {
        let runtime = app.state::<crate::sync::runtime::SyncRuntime>();
        let service = app.state::<crate::sync::service::SyncService>();
        let ai = app.state::<crate::credentials::AiCredentials>();
        crate::secure_reset::reset_secure_storage(|| runtime.deactivate_vault(), &service, &ai)
    };
    // The vault stays open; its sync restarts from what the (now empty) key store holds.
    super::sync::resume_open_vault(&app);
    result
}
