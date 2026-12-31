//! Commands of the built-in browser module. They carry only a tab id, an address that is checked
//! here, and the rectangle of the page. Only the main window on macOS and Windows may call them,
//! and creating or using a view requires the `amby.browser` module to be enabled in the open vault.
//! Looking at, clearing and switching off what the module keeps works whether it is enabled or not.

// Elsewhere the commands only refuse, so much of what they describe is never used.
#![cfg_attr(not(any(target_os = "macos", target_os = "windows")), allow(dead_code))]

use amby_core::vault_tools::modules::{Module, Modules};
use serde::{Deserialize, Serialize};
use tauri::Manager;

use crate::state::MAIN_WINDOW_LABEL;
use crate::vault_context::VaultContext;
use crate::web_view::history::{self, WebHistory};
use crate::web_view::WebData;

pub const ERR_UNAVAILABLE: &str = "WebViewUnavailable";

/// The rectangle of the page in the main window, in CSS pixels of the application.
#[derive(Debug, Clone, Copy, Deserialize, specta::Type)]
pub struct WebViewBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum WebViewNavigation {
    Load { address: String },
    Back,
    Reload,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WebViewStatus {
    pub address: Option<String>,
    pub loading: bool,
    pub failed: bool,
    pub can_go_back: bool,
}

fn check_caller(window: &tauri::WebviewWindow) -> Result<(), String> {
    if crate::web_view::ENABLED && window.label() == MAIN_WINDOW_LABEL {
        Ok(())
    } else {
        Err(ERR_UNAVAILABLE.into())
    }
}

fn check_module_enabled(db: &VaultContext) -> Result<(), String> {
    let root = db.root().map_err(|_| ERR_UNAVAILABLE.to_string())?;
    Modules::require(&root, Module::Browser).map_err(str::to_string)
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
mod desktop {
    use super::{WebData, WebViewBounds, ERR_UNAVAILABLE};
    use crate::web_view::host;
    pub use host::{back, close, load, open, place, reload, status};
    use tauri::Manager;

    impl From<WebViewBounds> for host::Bounds {
        fn from(b: WebViewBounds) -> Self {
            Self {
                x: b.x,
                y: b.y,
                width: b.width,
                height: b.height,
            }
        }
    }

    /// Runs `f` on the main thread, where the views live.
    pub async fn on_main<T: Send + 'static>(
        window: &tauri::WebviewWindow,
        f: impl FnOnce(&tauri::WebviewWindow) -> T + Send + 'static,
    ) -> Result<T, String> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let target = window.clone();
        window
            .app_handle()
            .run_on_main_thread(move || {
                let _ = tx.send(f(&target));
            })
            .map_err(|_| ERR_UNAVAILABLE.to_string())?;
        rx.await.map_err(|_| ERR_UNAVAILABLE.to_string())
    }

    /// How long the engine may take to forget what it keeps.
    const CLEAR_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(20);

    pub async fn clear(window: &tauri::WebviewWindow, what: WebData) -> Result<(), String> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let done: host::Cleared = Box::new(move |cleared| {
            let _ = tx.send(cleared);
        });
        let ticket = on_main(window, move |window| host::clear_data(window, what, done))
            .await?
            .map_err(str::to_string)?;
        let cleared = tokio::time::timeout(CLEAR_TIMEOUT, rx).await;
        on_main(window, move |_| host::release(ticket)).await?;
        match cleared {
            Ok(Ok(true)) => Ok(()),
            _ => Err(host::ERR_FAILED.into()),
        }
    }

    /// For "Start over": every page is destroyed first. Tells whether there was a store to clear.
    pub async fn close_and_clear_all(window: &tauri::WebviewWindow) -> Result<bool, String> {
        on_main(window, |_| host::close(None)).await?;
        if !host::has_data(window) {
            return Ok(false);
        }
        clear(window, WebData::All).await.map(|()| true)
    }

    /// A hidden or destroyed page must not keep the keyboard: hand it back to the application.
    /// Only the first responder moves; the window is not activated.
    pub fn focus_application(window: &tauri::WebviewWindow) {
        let webview: &tauri::Webview = window.as_ref();
        if let Err(error) = webview.set_focus() {
            tracing::warn!(event = "web_view_focus_return_failed", error = %error);
        }
    }
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
pub(crate) use desktop::close_and_clear_all;

fn app_data(window: &tauri::WebviewWindow) -> Result<std::path::PathBuf, String> {
    crate::app_data::app_root(window.app_handle()).map_err(|_| history::ERR_HISTORY.into())
}

fn record_visit(window: &tauri::WebviewWindow, visit: &history::Visit) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0.0, |since| since.as_millis() as f64);
    let recorded = app_data(window)
        .and_then(|root| history::record(&root, visit, now).map_err(str::to_string));
    if let Err(code) = recorded {
        // Never the address or the title.
        tracing::warn!(event = "web_history_write_failed", code = %code);
    }
}

#[tauri::command]
#[specta::specta]
pub async fn web_history_list(window: tauri::WebviewWindow) -> Result<WebHistory, String> {
    check_caller(&window)?;
    history::list(&app_data(&window)?).map_err(str::to_string)
}

#[tauri::command]
#[specta::specta]
pub async fn web_history_set_recording(
    window: tauri::WebviewWindow,
    record: bool,
) -> Result<(), String> {
    check_caller(&window)?;
    history::set_recording(&app_data(&window)?, record).map_err(str::to_string)
}

/// Removes one entry of the history, or all of it.
#[tauri::command]
#[specta::specta]
pub async fn web_history_remove(
    window: tauri::WebviewWindow,
    entry_id: Option<String>,
) -> Result<(), String> {
    check_caller(&window)?;
    history::remove(&app_data(&window)?, entry_id.as_deref()).map_err(str::to_string)
}

/// Clears what web tabs keep in their own store. No tab has to be open.
#[tauri::command]
#[specta::specta]
pub async fn web_data_clear(window: tauri::WebviewWindow, what: WebData) -> Result<(), String> {
    check_caller(&window)?;
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        desktop::clear(&window, what).await
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = what;
        Err(ERR_UNAVAILABLE.into())
    }
}

#[tauri::command]
#[specta::specta]
pub async fn web_view_open(
    window: tauri::WebviewWindow,
    db: tauri::State<'_, VaultContext>,
    tab_id: String,
    address: String,
    bounds: WebViewBounds,
    visible: bool,
) -> Result<(), String> {
    check_caller(&window)?;
    check_module_enabled(&db)?;
    let address = crate::web_view::allowed_address(&address).map_err(str::to_string)?;
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        desktop::on_main(&window, move |window| {
            desktop::open(window, tab_id, &address, bounds.into(), visible)
        })
        .await?
        .map_err(str::to_string)
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (tab_id, address, bounds, visible);
        Err(ERR_UNAVAILABLE.into())
    }
}

/// Moves the page to `bounds`; without bounds it is hidden.
#[tauri::command]
#[specta::specta]
pub async fn web_view_place(
    window: tauri::WebviewWindow,
    db: tauri::State<'_, VaultContext>,
    tab_id: String,
    bounds: Option<WebViewBounds>,
) -> Result<(), String> {
    check_caller(&window)?;
    if bounds.is_some() {
        check_module_enabled(&db)?;
    }
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        desktop::on_main(&window, move |window| {
            let result = desktop::place(&tab_id, bounds.map(Into::into));
            if bounds.is_none() {
                desktop::focus_application(window);
            }
            result
        })
        .await?
        .map_err(str::to_string)
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (tab_id, bounds);
        Err(ERR_UNAVAILABLE.into())
    }
}

#[tauri::command]
#[specta::specta]
pub async fn web_view_navigate(
    window: tauri::WebviewWindow,
    db: tauri::State<'_, VaultContext>,
    tab_id: String,
    navigation: WebViewNavigation,
) -> Result<(), String> {
    check_caller(&window)?;
    check_module_enabled(&db)?;
    let navigation = match navigation {
        WebViewNavigation::Load { address } => WebViewNavigation::Load {
            address: crate::web_view::allowed_address(&address).map_err(str::to_string)?,
        },
        other => other,
    };
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        desktop::on_main(&window, move |_| match navigation {
            WebViewNavigation::Load { address } => desktop::load(&tab_id, &address),
            WebViewNavigation::Back => desktop::back(&tab_id),
            WebViewNavigation::Reload => desktop::reload(&tab_id),
        })
        .await?
        .map_err(str::to_string)
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (tab_id, navigation);
        Err(ERR_UNAVAILABLE.into())
    }
}

#[tauri::command]
#[specta::specta]
pub async fn web_view_status(
    window: tauri::WebviewWindow,
    db: tauri::State<'_, VaultContext>,
    tab_id: String,
) -> Result<Option<WebViewStatus>, String> {
    check_caller(&window)?;
    check_module_enabled(&db)?;
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        let status = desktop::on_main(&window, move |_| desktop::status(&tab_id)).await?;
        Ok(status.map(|s| {
            if let Some(visit) = &s.visit {
                record_visit(&window, visit);
            }
            WebViewStatus {
                address: s.address,
                loading: s.loading,
                failed: s.failed,
                can_go_back: s.can_go_back,
            }
        }))
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = tab_id;
        Err(ERR_UNAVAILABLE.into())
    }
}

/// Destroys the page of one tab, or every page (vault switch, reload of the application).
#[tauri::command]
#[specta::specta]
pub async fn web_view_close(
    window: tauri::WebviewWindow,
    tab_id: Option<String>,
) -> Result<(), String> {
    check_caller(&window)?;
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        desktop::on_main(&window, move |window| {
            desktop::close(tab_id.as_deref());
            desktop::focus_application(window);
        })
        .await
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = tab_id;
        Err(ERR_UNAVAILABLE.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault_context::VaultContext;
    use std::fs;
    use std::path::PathBuf;
    use ulid::Ulid;

    struct TempVault(PathBuf);

    impl TempVault {
        fn new(workspace: Option<&str>) -> Self {
            let root = std::env::temp_dir().join(format!("amby-web-view-cmd-{}", Ulid::generate()));
            fs::create_dir_all(&root).unwrap();
            if let Some(workspace) = workspace {
                fs::create_dir_all(root.join(".amby")).unwrap();
                fs::write(root.join(".amby/workspace.json"), workspace).unwrap();
            }
            Self(root.canonicalize().unwrap())
        }
    }

    impl Drop for TempVault {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn activate(vault: &TempVault) -> VaultContext {
        let context = VaultContext::new();
        context
            .activate(vault.0.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();
        context
    }

    #[test]
    fn backend_refuses_web_views_without_vault_or_when_browser_module_is_off() {
        let empty = VaultContext::new();
        assert_eq!(check_module_enabled(&empty), Err(ERR_UNAVAILABLE.into()));

        let default_vault = TempVault::new(None);
        let ctx = activate(&default_vault);
        assert_eq!(check_module_enabled(&ctx), Err("moduleDisabled".into()));

        let off_vault = TempVault::new(Some(
            r#"{"schemaVersion":1,"presetMigrationVersion":1,"enabledModules":["amby.tags"]}"#,
        ));
        let ctx = activate(&off_vault);
        assert_eq!(check_module_enabled(&ctx), Err("moduleDisabled".into()));

        let on_vault = TempVault::new(Some(
            r#"{"schemaVersion":1,"presetMigrationVersion":1,"enabledModules":["amby.browser"]}"#,
        ));
        let ctx = activate(&on_vault);
        assert_eq!(check_module_enabled(&ctx), Ok(()));
    }

    #[test]
    fn browser_is_registered_as_a_builtin_module_id() {
        assert!(crate::package_manager::is_builtin_module_id("amby.browser"));
        assert!(crate::package_manager::is_builtin_module_id("browser"));
    }
}
