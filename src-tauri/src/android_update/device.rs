//! What only Android can answer: the network, and the installation through `AppUpdatePlugin.kt`.
//! The plugin has no webview commands, so no capability grants it to a page.
use std::path::Path;

use super::commands::AndroidInstallStatus;

#[derive(serde::Deserialize)]
pub(super) struct Network {
    pub metered: bool,
    pub sdk: u32,
}

#[cfg(target_os = "android")]
mod android {
    use super::*;
    use tauri::Manager;

    pub struct Handle(tauri::plugin::PluginHandle<tauri::Wry>);

    #[derive(serde::Deserialize)]
    struct Status {
        status: AndroidInstallStatus,
    }

    pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
        tauri::plugin::Builder::new("app-update")
            .setup(|app, api| {
                let handle = api.register_android_plugin("local.amby.spike", "AppUpdatePlugin")?;
                app.manage(Handle(handle));
                Ok(())
            })
            .build()
    }

    fn call<T: serde::de::DeserializeOwned>(
        app: &tauri::AppHandle,
        command: &str,
        args: serde_json::Value,
    ) -> Result<T, String> {
        app.try_state::<Handle>()
            .ok_or("update_unavailable")?
            .0
            .run_mobile_plugin(command, args)
            .map_err(|_| "update_unavailable".into())
    }

    async fn worker<T: serde::de::DeserializeOwned + Send + 'static>(
        app: &tauri::AppHandle,
        command: &'static str,
        args: serde_json::Value,
    ) -> Result<T, String> {
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || call(&app, command, args))
            .await
            .map_err(|_| "update_unavailable")?
    }

    pub async fn network(app: &tauri::AppHandle) -> Result<Network, String> {
        worker(app, "network", serde_json::json!({})).await
    }

    /// An unknown network counts as metered.
    pub fn metered(app: &tauri::AppHandle) -> bool {
        call::<Network>(app, "network", serde_json::json!({})).map_or(true, |net| net.metered)
    }

    pub async fn install(
        app: &tauri::AppHandle,
        path: &Path,
    ) -> Result<AndroidInstallStatus, String> {
        let args = serde_json::json!({ "path": path });
        worker::<Status>(app, "install", args)
            .await
            .map(|result| result.status)
    }

    pub async fn install_status(app: &tauri::AppHandle) -> Result<AndroidInstallStatus, String> {
        worker::<Status>(app, "installStatus", serde_json::json!({}))
            .await
            .map(|result| result.status)
    }

    pub async fn abandon(app: &tauri::AppHandle) -> Result<(), String> {
        worker::<serde_json::Value>(app, "abandon", serde_json::json!({}))
            .await
            .map(|_| ())
    }

    pub async fn open_install_settings(app: &tauri::AppHandle) -> Result<(), String> {
        worker::<serde_json::Value>(app, "openInstallSettings", serde_json::json!({}))
            .await
            .map(|_| ())
    }
}

#[cfg(not(target_os = "android"))]
mod android {
    use super::*;

    const UNSUPPORTED: &str = "unsupported_platform";

    pub async fn network(_: &tauri::AppHandle) -> Result<Network, String> {
        Err(UNSUPPORTED.into())
    }
    pub fn metered(_: &tauri::AppHandle) -> bool {
        true
    }
    pub async fn install(_: &tauri::AppHandle, _: &Path) -> Result<AndroidInstallStatus, String> {
        Err(UNSUPPORTED.into())
    }
    pub async fn install_status(_: &tauri::AppHandle) -> Result<AndroidInstallStatus, String> {
        Err(UNSUPPORTED.into())
    }
    pub async fn abandon(_: &tauri::AppHandle) -> Result<(), String> {
        Err(UNSUPPORTED.into())
    }
    pub async fn open_install_settings(_: &tauri::AppHandle) -> Result<(), String> {
        Err(UNSUPPORTED.into())
    }
}

pub(super) use android::{
    abandon, install, install_status, metered, network, open_install_settings,
};

/// Register the Kotlin plugin; other systems have nothing to register.
pub(crate) fn plugin_if_android(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    #[cfg(target_os = "android")]
    let builder = builder.plugin(android::plugin());
    builder
}
