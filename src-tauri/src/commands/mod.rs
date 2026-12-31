pub mod ai_chats;
pub mod android_vault;
pub mod app_icon;
pub mod assets;
pub mod backups;
pub mod cli_path;
pub mod database;
pub mod database_row_history;
pub mod debug;
pub mod external;
pub mod history;
pub mod icons_favorites;
pub mod import_files;
pub mod mcp_clients;
#[cfg(any(test, target_os = "android"))]
pub(crate) mod mobile_import;
pub mod mobile_vault;
pub mod modules;
pub mod mutations;
pub mod note_templates;
pub mod notes;
pub mod plugin_host;
pub mod plugin_notes;
pub mod project;
pub mod properties;
pub mod secure_storage;
pub mod start_over;
pub mod sync;
pub mod undo;
pub mod vault;
pub mod web_view;
mod whole_vault_reads;

#[cfg(desktop)]
async fn pick_folder(
    app: &tauri::AppHandle,
) -> Result<Option<tauri_plugin_dialog::FilePath>, String> {
    use tauri_plugin_dialog::DialogExt;

    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_folder(move |path| {
        let _ = tx.send(path);
    });
    rx.await.map_err(|error| error.to_string())
}

#[cfg(mobile)]
async fn pick_folder(
    _app: &tauri::AppHandle,
) -> Result<Option<tauri_plugin_dialog::FilePath>, String> {
    // A document-provider URI cannot grant the filesystem access these commands require.
    Err("folder_picker_unavailable".into())
}
