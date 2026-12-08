use crate::package_manager::{self, *};
use std::collections::BTreeMap;
use tauri::Manager;

#[tauri::command]
#[specta::specta]
pub async fn pick_plugin_package_file(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    use tokio::sync::oneshot;

    let (tx, rx) = oneshot::channel();
    app.dialog()
        .file()
        .add_filter("Amby Plugin", &["zip", "amby-pkg"])
        .pick_file(move |path| {
            let _ = tx.send(path);
        });
    let result = rx.await.map_err(|e| e.to_string())?;
    // IPC-03: only a file the system file picker gave out can be inspected or installed.
    if let Some(Ok(real)) = result.clone().map(|p| p.into_path()) {
        app.state::<crate::path_grants::PathGrants>()
            .grant_sources([real]);
    }
    Ok(result.map(|p| p.to_string()))
}

#[tauri::command]
#[specta::specta]
pub fn inspect_community_plugin_file(
    app: tauri::AppHandle,
    grants: tauri::State<'_, crate::path_grants::PathGrants>,
    path: String,
) -> Result<CommunityPluginPreview, PluginPackageError> {
    package_manager::inspect_community_plugin_file(&app, &grants, path)
}

#[tauri::command]
#[specta::specta]
pub fn install_community_plugin_file(
    app: tauri::AppHandle,
    grants: tauri::State<'_, crate::path_grants::PathGrants>,
    path: String,
) -> Result<CommunityInstallResult, PluginPackageError> {
    package_manager::install_community_plugin_file(&app, &grants, path)
}

#[tauri::command]
#[specta::specta]
pub async fn install_community_plugin_from_github(
    app: tauri::AppHandle,
    repo: String,
    version: String,
) -> Result<CommunityInstallResult, PluginPackageError> {
    package_manager::install_community_plugin_from_github(&app, repo, version).await
}

#[tauri::command]
#[specta::specta]
pub fn read_community_module(
    app: tauri::AppHandle,
    module_id: String,
) -> Result<VerifiedCommunityModuleBundle, PluginPackageError> {
    package_manager::read_community_module(&app, module_id)
}

#[tauri::command]
#[specta::specta]
pub fn stage_module_package(
    app: tauri::AppHandle,
    staging_id: String,
    manifest: ModuleManifest,
    files: BTreeMap<String, String>,
) -> Result<StagedPackageInfo, String> {
    package_manager::stage_module(&app, staging_id, manifest, files)
}

#[tauri::command]
#[specta::specta]
pub async fn download_and_stage_module_package(
    app: tauri::AppHandle,
    url: String,
) -> Result<StagedPackageInfo, String> {
    package_manager::download_remote_package(&app, url).await
}

#[tauri::command]
#[specta::specta]
pub fn publish_staged_module(
    app: tauri::AppHandle,
    staging_id: String,
    module_id: String,
    version: String,
) -> Result<PublishModuleResult, String> {
    package_manager::publish_module(&app, staging_id, module_id, version)
}

#[tauri::command]
#[specta::specta]
pub fn rollback_module(
    app: tauri::AppHandle,
    module_id: String,
) -> Result<RollbackModuleResult, String> {
    package_manager::rollback_module(&app, module_id)
}

#[tauri::command]
#[specta::specta]
pub fn uninstall_module_package(app: tauri::AppHandle, module_id: String) -> Result<(), String> {
    package_manager::uninstall_module(&app, module_id)
}

#[tauri::command]
#[specta::specta]
pub fn list_installed_module_packages(
    app: tauri::AppHandle,
) -> Result<Vec<InstalledModuleInfo>, String> {
    package_manager::list_installed_modules(&app)
}

#[tauri::command]
#[specta::specta]
pub fn get_module_entry_path(app: tauri::AppHandle, module_id: String) -> Result<String, String> {
    package_manager::get_module_entry_path(&app, module_id)
}

#[tauri::command]
#[specta::specta]
pub fn read_verified_official_module(
    app: tauri::AppHandle,
    module_id: String,
) -> Result<VerifiedOfficialModuleBundle, String> {
    package_manager::read_verified_official_module(&app, module_id)
}

#[tauri::command]
#[specta::specta]
pub async fn fetch_plugin_registry() -> Result<Vec<PluginRegistryEntry>, String> {
    package_manager::fetch_plugin_registry().await
}

#[tauri::command]
#[specta::specta]
pub async fn fetch_community_plugin_registry() -> Result<Vec<PluginRegistryEntry>, String> {
    package_manager::fetch_community_plugin_registry().await
}

#[tauri::command]
#[specta::specta]
pub async fn fetch_plugin_manifest(repo: String) -> Result<PluginRepoManifest, String> {
    package_manager::fetch_plugin_manifest(repo).await
}

#[tauri::command]
#[specta::specta]
pub async fn fetch_plugin_versions(repo: String) -> Result<BTreeMap<String, String>, String> {
    package_manager::fetch_plugin_versions(repo).await
}

#[tauri::command]
#[specta::specta]
pub fn verify_module_signature(
    public_key_hex: String,
    message_hex: String,
    signature_str: String,
) -> Result<bool, String> {
    let msg_bytes = package_manager::hex_decode(&message_hex)?;
    package_manager::verify_ed25519(&public_key_hex, &msg_bytes, &signature_str)
}
