use std::error::Error;
use std::sync::atomic::{AtomicBool, Ordering};

pub const MAIN_WINDOW_LABEL: &str = "main";

/// Tracks whether the main window was minimized so restoring Amby from the taskbar
/// or Dock also brings an open settings window back in front of it.
static MAIN_WAS_MINIMIZED: AtomicBool = AtomicBool::new(false);

pub fn init_logging() {
    crate::logging::init_logging();
}

/// The settings window (`settings-dialog.tsx`). It is created hidden shortly
/// after startup and only hides when closed.
pub const SETTINGS_WINDOW_LABEL: &str = "settings";

/// Windows that serve only the main window and close together with it. A
/// hidden settings window would otherwise keep the process running with
/// nothing on screen. Note windows are left alone: they save their own edits.
pub fn closes_with_main_window(label: &str) -> bool {
    label == SETTINGS_WINDOW_LABEL
}

/// The configured main window, used to create it again after it was closed
/// while the process stayed alive (for example, for an open note window).
pub fn main_window_config(
    windows: &[tauri::utils::config::WindowConfig],
) -> Option<&tauri::utils::config::WindowConfig> {
    windows
        .iter()
        .find(|window| window.label == MAIN_WINDOW_LABEL)
}

/// Whether restoring or focusing the main window should also bring an open
/// settings window back in front of it.
pub fn should_raise_settings_on_main_restore(
    main_was_minimized: bool,
    main_is_minimized: bool,
    settings_visible: bool,
) -> bool {
    main_was_minimized && !main_is_minimized && settings_visible
}

/// Brings an already-open (visible) settings window back in front of the main window.
/// A prewarmed hidden settings window is left untouched.
pub fn raise_visible_settings_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    use tauri::Manager;

    let Some(settings) = app.get_webview_window(SETTINGS_WINDOW_LABEL) else {
        return;
    };
    if !settings.is_visible().unwrap_or(false) {
        return;
    }
    if settings.is_minimized().unwrap_or(false) {
        if let Err(error) = settings.unminimize() {
            tracing::warn!(event = "settings_window_unminimize_failed", error = %error);
        }
    }
    if let Err(error) = settings.show() {
        tracing::warn!(event = "settings_window_show_failed", error = %error);
    }
    if let Err(error) = settings.set_focus() {
        tracing::warn!(event = "settings_window_focus_failed", error = %error);
    }
}

fn sync_settings_on_main_window_event<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    focused_event: Option<bool>,
) {
    use tauri::Manager;

    let Some(main) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        return;
    };
    let is_minimized = main.is_minimized().unwrap_or(false);
    if is_minimized {
        MAIN_WAS_MINIMIZED.store(true, Ordering::SeqCst);
        return;
    }
    let is_focused = focused_event.unwrap_or_else(|| main.is_focused().unwrap_or(false));
    if !is_focused {
        return;
    }
    let was_minimized = MAIN_WAS_MINIMIZED.swap(false, Ordering::SeqCst);
    let settings_visible = app
        .get_webview_window(SETTINGS_WINDOW_LABEL)
        .and_then(|window| window.is_visible().ok())
        .unwrap_or(false);
    if should_raise_settings_on_main_restore(was_minimized, is_minimized, settings_visible) {
        raise_visible_settings_window(app);
    }
}

/// Bring the one application window back to the foreground: restore it when
/// minimized, show it when hidden and create it again when it was closed. This
/// is used at initial startup, when the OS forwards another launch request to
/// the already-running process and when the Dock icon is clicked on macOS.
pub fn show_and_focus_main_window<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> Result<(), Box<dyn Error>> {
    use tauri::Manager;

    let window = match app.get_webview_window(MAIN_WINDOW_LABEL) {
        Some(window) => window,
        None => {
            let config = main_window_config(&app.config().app.windows).ok_or_else(|| {
                std::io::Error::new(
                    std::io::ErrorKind::NotFound,
                    "the main window is not configured",
                )
            })?;
            tracing::info!(event = "main_window_recreated");
            tauri::WebviewWindowBuilder::from_config(app, config)?.build()?
        }
    };
    if window.is_minimized()? {
        window.unminimize()?;
    }
    MAIN_WAS_MINIMIZED.store(false, Ordering::SeqCst);
    window.show()?;
    window.set_focus()?;
    raise_visible_settings_window(app);
    Ok(())
}

/// Close the helper windows of a main window that was just destroyed, so the
/// process exits when nothing else is open.
pub fn close_main_window_helpers<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    use tauri::Manager;

    for (label, window) in app.webview_windows() {
        if closes_with_main_window(&label) {
            if let Err(error) = window.destroy() {
                tracing::warn!(event = "helper_window_close_failed", label = %label, error = %error);
            }
        }
    }
}

/// Id of Amby's own Quit item. On macOS it replaces the predefined Quit item: that one sends
/// `terminate:`, which ends the process without asking any window to close, so the last edits of an
/// open note were never saved (SAVE-04).
pub const QUIT_MENU_ID: &str = "amby-quit";

/// What Quit does with the windows that are open now.
#[derive(Debug, PartialEq, Eq)]
pub enum QuitPlan {
    /// Ask these windows to close. Each saves its edits in its own close handler (and may stay
    /// open when its text would be lost); the process exits once the last one is gone.
    CloseWindows(Vec<String>),
    /// Nothing holds edits: exit at once.
    Exit,
}

pub fn quit_plan<'a>(labels: impl IntoIterator<Item = &'a str>) -> QuitPlan {
    let windows: Vec<String> = labels
        .into_iter()
        .filter(|label| !closes_with_main_window(label))
        .map(str::to_owned)
        .collect();
    if windows.is_empty() {
        QuitPlan::Exit
    } else {
        QuitPlan::CloseWindows(windows)
    }
}

/// Quit through the windows' own close handlers rather than by ending the process.
pub fn request_quit<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    use tauri::Manager;

    let windows = app.webview_windows();
    match quit_plan(windows.keys().map(String::as_str)) {
        QuitPlan::Exit => app.exit(0),
        QuitPlan::CloseWindows(labels) => {
            for label in labels {
                if let Some(window) = windows.get(&label) {
                    if let Err(error) = window.close() {
                        tracing::warn!(event = "quit_window_close_failed", label = %label, error = %error);
                    }
                }
            }
        }
    }
}

/// The default macOS menu with Amby's own Quit item in place of the predefined one (same label,
/// same Cmd+Q shortcut).
#[cfg(target_os = "macos")]
pub fn app_menu<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> tauri::Result<tauri::menu::Menu<R>> {
    use tauri::menu::{Menu, MenuItem, MenuItemKind};

    let menu = Menu::default(app)?;
    if let Some(MenuItemKind::Submenu(app_submenu)) = menu.items()?.into_iter().next() {
        if let Some(MenuItemKind::Predefined(quit)) = app_submenu.items()?.last() {
            let label = quit.text()?;
            app_submenu.remove(quit)?;
            app_submenu.append(&MenuItem::with_id(
                app,
                QUIT_MENU_ID,
                label,
                true,
                Some("CmdOrCtrl+Q"),
            )?)?;
        }
    }
    Ok(menu)
}

pub fn handle_menu_event<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    event: tauri::menu::MenuEvent,
) {
    if event.id() == QUIT_MENU_ID {
        request_quit(app);
    }
}

/// Disable Edge WebView2's built-in browser accelerator keys (Ctrl+P print, Ctrl+F browser find,
/// Ctrl+R/F5 reload, etc.) on every Windows webview so Amby's own shortcuts run instead and the
/// browser print dialog can never appear. Standard editing keys (Ctrl+C/V/X/A/Z/Y) and DOM
/// keydown events remain active.
#[cfg(target_os = "windows")]
pub fn webview_accelerators_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
    use windows_core::Interface;

    tauri::plugin::Builder::new("amby-webview-accelerators")
        .on_webview_ready(|webview| {
            let label = webview.label().to_owned();
            if let Err(error) = webview.with_webview(move |platform_webview| {
                let result: windows_core::Result<()> = (|| unsafe {
                    let core = platform_webview.controller().CoreWebView2()?;
                    let settings = core.Settings()?;
                    let settings3: ICoreWebView2Settings3 = settings.cast()?;
                    settings3.SetAreBrowserAcceleratorKeysEnabled(false)
                })();
                if let Err(error) = result {
                    tracing::warn!(
                        event = "webview_disable_browser_accelerators_failed",
                        label = %label,
                        error = %error,
                    );
                }
            }) {
                tracing::warn!(
                    event = "webview_access_failed",
                    error = %error,
                );
            }
        })
        .build()
}

/// Shared by the production app and the isolated native UI smoke harness.
pub fn handle_run_event<R: tauri::Runtime>(handle: &tauri::AppHandle<R>, event: tauri::RunEvent) {
    match event {
        // The Dock icon was clicked. tao leaves a minimized window alone, and a
        // closed main window is not created again on its own.
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => {
            if let Err(error) = show_and_focus_main_window(handle) {
                tracing::warn!(event = "restore_window_failed", error = %error);
            }
        }
        // SAVE-04: Dock → Quit and logout end the process through `terminate:`, which no window
        // hears. Hook it once the application delegate exists.
        tauri::RunEvent::Ready => crate::terminate_gate::install(handle),
        // The process is ending by itself (the windows saved and closed): nothing is left to release.
        tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit => {
            crate::terminate_gate::note_exiting()
        }
        tauri::RunEvent::WindowEvent {
            label,
            event: tauri::WindowEvent::Resized(_),
            ..
        } if label == MAIN_WINDOW_LABEL => sync_settings_on_main_window_event(handle, None),
        tauri::RunEvent::WindowEvent {
            label,
            event: tauri::WindowEvent::Focused(focused),
            ..
        } if label == MAIN_WINDOW_LABEL => {
            sync_settings_on_main_window_event(handle, Some(focused))
        }
        tauri::RunEvent::WindowEvent {
            label,
            event: tauri::WindowEvent::Destroyed,
            ..
        } if label == MAIN_WINDOW_LABEL => {
            MAIN_WAS_MINIMIZED.store(false, Ordering::SeqCst);
            close_main_window_helpers(handle);
        }
        _ => {}
    }
}

pub fn report_startup_error(error: &tauri::Error) {
    let message = format!(
        "Amby could not create its main window. On Windows, verify that the Microsoft Edge WebView2 Runtime is installed.\n\nDetails: {error}"
    );
    tracing::error!(event = "startup_error", error = %error);
    rfd::MessageDialog::new()
        .set_title("Amby could not start")
        .set_description(&message)
        .set_level(rfd::MessageLevel::Error)
        .show();
}

/// Tauri applies the configured icon to `NSApplication` in development, but
/// leaves release builds to macOS's bundle-icon fallback. On Tahoe that
/// fallback adds a generic background to legacy `.icns` icons, so explicitly
/// apply the same image at runtime for a consistent Dock appearance.
#[cfg(target_os = "macos")]
pub fn set_macos_application_icon() {
    use objc2::{AllocAnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::NSData;

    let marker = unsafe { MainThreadMarker::new_unchecked() };
    let application = NSApplication::sharedApplication(marker);
    let data = NSData::with_bytes(include_bytes!("../icons/icon-macos.png"));
    if let Some(icon) = NSImage::initWithData(NSImage::alloc(), &data) {
        unsafe { application.setApplicationIconImage(Some(&icon)) };
    }
}

#[cfg(test)]
mod tests {
    use super::{
        closes_with_main_window, main_window_config, quit_plan,
        should_raise_settings_on_main_restore, QuitPlan, MAIN_WINDOW_LABEL, QUIT_MENU_ID,
    };

    // SAVE-04: Quit (Cmd+Q, the app menu) asks every window to close, so each one saves its edits
    // through its own close handler, instead of terminating the process under them.
    #[test]
    fn quit_asks_every_editing_window_to_close() {
        let plan = quit_plan(["main", "settings", "note-3f2a"]);
        assert_eq!(
            plan,
            QuitPlan::CloseWindows(vec!["main".to_string(), "note-3f2a".to_string()])
        );
    }

    #[test]
    fn quit_with_no_editing_window_exits() {
        assert_eq!(quit_plan(["settings"]), QuitPlan::Exit);
        assert_eq!(quit_plan(std::iter::empty::<&str>()), QuitPlan::Exit);
    }

    #[test]
    fn the_quit_menu_item_has_its_own_id() {
        // The predefined Quit item terminates the process without a close request.
        assert_eq!(QUIT_MENU_ID, "amby-quit");
    }

    #[test]
    fn main_window_is_created_by_tauri_configuration() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("tauri.conf.json must contain valid JSON");
        let windows = config["app"]["windows"]
            .as_array()
            .expect("app.windows must be an array");
        let main_window = windows
            .iter()
            .find(|window| window["label"] == MAIN_WINDOW_LABEL)
            .expect("the main window must be configured");

        assert_ne!(main_window["create"], false);
        assert_eq!(main_window["dataDirectory"], "WebView");
    }

    #[test]
    fn the_hidden_settings_window_closes_with_the_main_window() {
        // A prewarmed, hidden settings window must not keep the process alive
        // after the main window is closed: the Dock icon would then lead nowhere.
        assert!(closes_with_main_window("settings"));
        assert!(!closes_with_main_window(MAIN_WINDOW_LABEL));
        // Note windows may hold edits still being saved; they close on their own.
        assert!(!closes_with_main_window("note-3f2a"));
    }

    #[test]
    fn the_settings_label_matches_the_frontend() {
        let source = include_str!("../../src/components/workspace/settings-dialog.tsx");
        assert!(
            source.contains(&format!(
                "const SETTINGS_WINDOW_LABEL = \"{}\"",
                super::SETTINGS_WINDOW_LABEL
            )),
            "settings-dialog.tsx must use the same settings window label"
        );
    }

    #[test]
    fn restoring_minimized_main_window_raises_only_visible_settings() {
        assert!(should_raise_settings_on_main_restore(true, false, true));
        assert!(!should_raise_settings_on_main_restore(true, false, false));
        assert!(!should_raise_settings_on_main_restore(false, false, true));
        assert!(!should_raise_settings_on_main_restore(true, true, true));
    }

    #[test]
    fn the_main_window_can_be_created_again_from_configuration() {
        let config: tauri::utils::config::Config =
            serde_json::from_str(include_str!("../tauri.conf.json"))
                .expect("tauri.conf.json must be a valid Tauri configuration");
        let main = main_window_config(&config.app.windows).expect("main window configuration");
        assert_eq!(main.label, MAIN_WINDOW_LABEL);
    }
}
