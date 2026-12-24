use crate::app_icon::{self, AppIconAppearance, AppIconId, AppIconState, ResolvedThemeTone};

#[tauri::command]
#[specta::specta]
pub fn get_app_icon_state(app: tauri::AppHandle) -> Result<AppIconState, String> {
    app_icon::get_state(&app)
}

#[tauri::command]
#[specta::specta]
pub fn set_app_icon(
    app: tauri::AppHandle,
    icon_id: AppIconId,
    appearance: AppIconAppearance,
) -> Result<AppIconState, String> {
    app_icon::set_icon(&app, icon_id, appearance)
}

#[tauri::command]
#[specta::specta]
pub fn sync_app_icon_theme(
    app: tauri::AppHandle,
    tone: ResolvedThemeTone,
) -> Result<AppIconState, String> {
    app_icon::sync_theme(&app, tone)
}

#[tauri::command]
#[specta::specta]
pub fn set_custom_app_icon(
    app: tauri::AppHandle,
    desktop_png_bytes: Vec<u8>,
    macos_png_bytes: Vec<u8>,
) -> Result<AppIconState, String> {
    app_icon::set_custom_icon(&app, desktop_png_bytes, macos_png_bytes)
}

#[tauri::command]
#[specta::specta]
pub fn clear_custom_app_icon(app: tauri::AppHandle) -> Result<AppIconState, String> {
    app_icon::clear_custom_icon(&app)
}
