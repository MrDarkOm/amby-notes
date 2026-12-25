use crate::package_manager::{self, *};
use std::collections::BTreeMap;
use tauri::Manager;

#[tauri::command]
#[specta::specta]
pub async fn pick_plugin_package_file(
    app: tauri::AppHandle,
) -> Result<Option<String>, PluginPackageError> {
    use tauri_plugin_dialog::DialogExt;
    use tokio::sync::oneshot;

    let (tx, rx) = oneshot::channel();
    app.dialog()
        .file()
        .add_filter("Amby Plugin", &["zip", "amby-pkg"])
        .pick_file(move |path| {
            let _ = tx.send(path);
        });
    let result = rx
        .await
        .map_err(|error| PluginPackageError::new("STAGING_FAILED", error))?;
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
    expected_module_id: Option<String>,
    automatic: Option<bool>,
) -> Result<CommunityInstallResult, PluginPackageError> {
    package_manager::install_community_plugin_from_github(
        &app,
        repo,
        version,
        expected_module_id,
        automatic.unwrap_or(false),
    )
    .await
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
) -> Result<StagedPackageInfo, PluginPackageError> {
    package_manager::stage_module(&app, staging_id, manifest, files)
        .map_err(|error| PluginPackageError::from_operation("STAGING_FAILED", error))
}

#[tauri::command]
#[specta::specta]
pub async fn download_and_stage_module_package(
    app: tauri::AppHandle,
    url: String,
) -> Result<StagedPackageInfo, PluginPackageError> {
    package_manager::download_remote_package(&app, url)
        .await
        .map_err(|error| PluginPackageError::from_operation("STAGING_FAILED", error))
}

#[tauri::command]
#[specta::specta]
pub fn publish_staged_module(
    app: tauri::AppHandle,
    staging_id: String,
    module_id: String,
    version: String,
    automatic: Option<bool>,
) -> Result<PublishModuleResult, PluginPackageError> {
    package_manager::publish_module(
        &app,
        staging_id,
        module_id,
        version,
        automatic.unwrap_or(false),
    )
    .map_err(|error| PluginPackageError::from_operation("PUBLISH_FAILED", error))
}

#[tauri::command]
#[specta::specta]
pub fn rollback_module(
    app: tauri::AppHandle,
    module_id: String,
) -> Result<RollbackModuleResult, PluginPackageError> {
    package_manager::rollback_module(&app, module_id)
        .map_err(|error| PluginPackageError::from_operation("CATALOG_ERROR", error))
}

#[tauri::command]
#[specta::specta]
pub fn uninstall_module_package(
    app: tauri::AppHandle,
    module_id: String,
) -> Result<(), PluginPackageError> {
    package_manager::uninstall_module(&app, module_id)
        .map_err(|error| PluginPackageError::new("UNINSTALL_FAILED", error))
}

#[tauri::command]
#[specta::specta]
pub fn list_installed_module_packages(
    app: tauri::AppHandle,
) -> Result<Vec<InstalledModuleInfo>, PluginPackageError> {
    package_manager::list_installed_modules(&app)
        .map_err(|error| PluginPackageError::from_operation("CATALOG_ERROR", error))
}

#[tauri::command]
#[specta::specta]
pub fn get_module_entry_path(
    app: tauri::AppHandle,
    module_id: String,
) -> Result<String, PluginPackageError> {
    package_manager::get_module_entry_path(&app, module_id)
        .map_err(|error| PluginPackageError::from_operation("CATALOG_ERROR", error))
}

#[tauri::command]
#[specta::specta]
pub fn read_verified_official_module(
    app: tauri::AppHandle,
    module_id: String,
) -> Result<VerifiedOfficialModuleBundle, PluginPackageError> {
    package_manager::read_verified_official_module(&app, module_id)
        .map_err(|error| PluginPackageError::from_operation("INVALID_PACKAGE", error))
}

/// Fails with a code: `partRefused`, `partVersionChanged`, `partMissing` or `partUnreadable`.
#[tauri::command]
#[specta::specta]
pub async fn read_module_part(
    app: tauri::AppHandle,
    module_id: String,
    version: String,
    path: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        package_manager::read_module_part(&app, &module_id, &version, &path)
    })
    .await
    .map_err(|_| "partUnreadable".to_string())?
}

#[tauri::command]
#[specta::specta]
pub async fn fetch_plugin_registry() -> Result<Vec<PluginRegistryEntry>, PluginPackageError> {
    package_manager::fetch_plugin_registry()
        .await
        .map_err(|error| PluginPackageError::from_operation("CATALOG_ERROR", error))
}

#[tauri::command]
#[specta::specta]
pub async fn fetch_community_plugin_registry(
) -> Result<Vec<PluginRegistryEntry>, PluginPackageError> {
    package_manager::fetch_community_plugin_registry()
        .await
        .map_err(|error| PluginPackageError::from_operation("CATALOG_ERROR", error))
}

#[tauri::command]
#[specta::specta]
pub async fn fetch_plugin_manifest(repo: String) -> Result<PluginRepoManifest, PluginPackageError> {
    package_manager::fetch_plugin_manifest(repo)
        .await
        .map_err(|error| PluginPackageError::from_operation("RELEASE_NOT_FOUND", error))
}

#[tauri::command]
#[specta::specta]
pub async fn fetch_plugin_store_details(
    repo: String,
) -> Result<PluginStoreDetails, PluginPackageError> {
    package_manager::fetch_plugin_store_details(repo)
        .await
        .map_err(|error| PluginPackageError::from_operation("RELEASE_NOT_FOUND", error))
}

#[tauri::command]
#[specta::specta]
pub async fn fetch_plugin_readme_image(url: String) -> Result<String, String> {
    package_manager::fetch_plugin_readme_image(url).await
}

#[tauri::command]
#[specta::specta]
pub async fn fetch_plugin_versions(
    repo: String,
) -> Result<BTreeMap<String, String>, PluginPackageError> {
    package_manager::fetch_plugin_versions(repo)
        .await
        .map_err(|error| PluginPackageError::from_operation("RELEASE_NOT_FOUND", error))
}

#[tauri::command]
#[specta::specta]
pub fn verify_module_signature(
    public_key_hex: String,
    message_hex: String,
    signature_str: String,
) -> Result<bool, PluginPackageError> {
    package_manager::hex_decode(&message_hex)
        .and_then(|message| {
            package_manager::verify_ed25519(&public_key_hex, &message, &signature_str)
        })
        .map_err(|error| PluginPackageError::from_operation("INVALID_SIGNATURE", error))
}

#[tauri::command]
#[specta::specta]
pub async fn pick_development_plugin(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<crate::plugin_development::DevelopmentPluginSelection>, PluginPackageError> {
    let picker_error = |detail: String| PluginPackageError::new("INVALID_ARCHIVE", detail);
    let Some(path) = super::pick_folder(&app).await.map_err(picker_error)? else {
        return Ok(None);
    };
    let path = path
        .into_path()
        .map_err(|error| picker_error(error.to_string()))?;
    let label = window.label().to_owned();
    tauri::async_runtime::spawn_blocking(move || crate::plugin_development::pick(&app, label, path))
        .await
        .map_err(|error| picker_error(error.to_string()))?
        .map(Some)
}

#[tauri::command]
#[specta::specta]
pub async fn connect_development_plugin(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    token: String,
) -> Result<(), PluginPackageError> {
    let label = window.label().to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        crate::plugin_development::connect(&app, &label, &token)
    })
    .await
    .map_err(|error| PluginPackageError::new("STAGING_FAILED", error.to_string()))?
}

#[tauri::command]
#[specta::specta]
pub fn list_development_plugins(
    app: tauri::AppHandle,
) -> Result<crate::plugin_development::DevelopmentPluginSnapshot, PluginPackageError> {
    crate::plugin_development::snapshot(&app)
}

#[tauri::command]
#[specta::specta]
pub fn disconnect_development_plugin(
    app: tauri::AppHandle,
    id: String,
) -> Result<(), PluginPackageError> {
    crate::plugin_development::disconnect(&app, &id)
}

#[tauri::command]
#[specta::specta]
pub fn reload_development_plugin(
    app: tauri::AppHandle,
    id: String,
) -> Result<(), PluginPackageError> {
    crate::plugin_development::reload(&app, id)
}

#[tauri::command]
#[specta::specta]
pub async fn read_development_plugin(
    app: tauri::AppHandle,
    id: String,
) -> Result<VerifiedCommunityModuleBundle, PluginPackageError> {
    tauri::async_runtime::spawn_blocking(move || crate::plugin_development::read(&app, &id))
        .await
        .map_err(|error| PluginPackageError::new("STAGING_FAILED", error.to_string()))?
}
