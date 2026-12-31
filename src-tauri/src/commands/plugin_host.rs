//! What the plugin host asks the system for: web requests and the keys of plugins.

use crate::plugin_network::{self, PluginHttpError, PluginHttpRequest, PluginHttpResponse};
use crate::plugin_secrets::PluginSecrets;

#[tauri::command]
#[specta::specta]
pub async fn plugin_http_request(
    request: PluginHttpRequest,
) -> Result<PluginHttpResponse, PluginHttpError> {
    plugin_network::request(request).await
}

#[tauri::command]
#[specta::specta]
pub fn cancel_plugin_http_request(id: String) {
    plugin_network::cancel(&id);
}

// Async: the system may ask the person to unlock the key store, and the window must not wait for it.
#[tauri::command(async)]
#[specta::specta]
pub fn get_plugin_secret(
    secrets: tauri::State<PluginSecrets>,
    plugin_id: String,
    name: String,
) -> Result<Option<String>, String> {
    secrets.get(&plugin_id, &name)
}

#[tauri::command(async)]
#[specta::specta]
pub fn set_plugin_secret(
    secrets: tauri::State<PluginSecrets>,
    plugin_id: String,
    name: String,
    value: String,
) -> Result<(), String> {
    secrets.set(&plugin_id, &name, &value)
}

#[tauri::command(async)]
#[specta::specta]
pub fn remove_plugin_secret(
    secrets: tauri::State<PluginSecrets>,
    plugin_id: String,
    name: String,
) -> Result<(), String> {
    secrets.remove(&plugin_id, &name)
}
