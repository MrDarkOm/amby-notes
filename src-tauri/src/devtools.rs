//! Device opt-in for the native inspector in each desktop WebView.
use tauri::{Manager, Runtime, WebviewWindow};

pub(crate) const PREF: &str = "devtools";

pub(crate) fn enabled<R: Runtime>(app: &tauri::AppHandle<R>) -> bool {
    crate::app_data::app_root_with_isolation(app)
        .is_ok_and(|(root, _)| crate::app_data::read_bool_pref(&root, PREF))
}

pub(crate) fn build_window<R: Runtime, M: Manager<R>>(
    builder: tauri::WebviewWindowBuilder<'_, R, M>,
) -> tauri::Result<WebviewWindow<R>> {
    // Wry sets this while constructing the WebView, before its initial navigation.
    // The native callback enables it only after reading the current device opt-in.
    let window = builder.devtools(false).build()?;
    apply(&window);
    Ok(window)
}

pub(crate) fn refresh_windows(app: &tauri::AppHandle) {
    for window in app.webview_windows().values() {
        apply(window);
    }
}

fn apply<R: Runtime>(window: &WebviewWindow<R>) {
    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    if let Err(error) = window.with_webview(move |webview| {
        // Read inside the main-thread callback so a delayed window creation or update
        // cannot apply an older opt-in after the user has turned it off.
        if let Err(error) = set_native(webview, enabled(&app)) {
            tracing::warn!(event = "webview_devtools_update_failed", %label, %error);
        }
    }) {
        tracing::warn!(event = "webview_devtools_access_failed", label = window.label(), %error);
    }
}

#[cfg(target_os = "macos")]
fn set_native(webview: tauri::webview::PlatformWebview, enabled: bool) -> Result<(), &'static str> {
    use objc2::{msg_send, rc::Retained, runtime::AnyObject, sel};
    use objc2_foundation::{NSNumber, NSString};

    // The WebView is alive and on its owning thread for this callback.
    unsafe {
        let view = &*webview.inner().cast::<AnyObject>();
        let config: Retained<AnyObject> = msg_send![view, configuration];
        let preferences: Retained<AnyObject> = msg_send![&config, preferences];
        let key = NSString::from_str("developerExtrasEnabled");
        let was_enabled: Retained<NSNumber> = msg_send![&preferences, valueForKey: &*key];
        if !enabled && was_enabled.boolValue() {
            // Same WebKit inspector used by Wry's close_devtools.
            let inspector: Retained<AnyObject> = msg_send![view, _inspector];
            let () = msg_send![&inspector, close];
        }
        let value = NSNumber::new_bool(enabled);
        let () = msg_send![&preferences, setValue: &*value, forKey: &*key];
        // Safari's remote inspector API was added in macOS 13.3.
        let supports_inspectable: bool = msg_send![view, respondsToSelector: sel!(setInspectable:)];
        if supports_inspectable {
            let () = msg_send![view, setInspectable: enabled];
        }
    }
    Ok(())
}

#[cfg(any(
    target_os = "linux",
    target_os = "dragonfly",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd"
))]
fn set_native(webview: tauri::webview::PlatformWebview, enabled: bool) -> Result<(), &'static str> {
    use webkit2gtk::{SettingsExt, WebInspectorExt, WebViewExt};

    let view = webview.inner();
    let settings = view.settings().ok_or("WebViewSettingsUnavailable")?;
    if !enabled && settings.enables_developer_extras() {
        if let Some(inspector) = view.inspector() {
            inspector.close();
        }
    }
    settings.set_enable_developer_extras(enabled);
    Ok(())
}

#[cfg(target_os = "windows")]
pub(crate) fn guard_windows_context_menu(
    core: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2,
    root: Option<std::path::PathBuf>,
) -> windows_core::Result<()> {
    use webview2_com::{
        take_pwstr, ContextMenuRequestedEventHandler,
        Microsoft::Web::WebView2::Win32::ICoreWebView2_11,
    };
    use windows_core::{Interface, PWSTR};

    // Settings changes can take effect only at the next navigation in WebView2.
    // Filter the live menu when the saved setting is off, without reloading editors.
    let handler = ContextMenuRequestedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else {
            return Ok(());
        };
        if root
            .as_deref()
            .is_some_and(|root| crate::app_data::read_bool_pref(root, PREF))
        {
            return Ok(());
        }

        unsafe {
            let remove_inspect = || -> windows_core::Result<()> {
                let items = args.MenuItems()?;
                let mut count = 0;
                items.Count(&mut count)?;
                for index in (0..count).rev() {
                    let mut name = PWSTR::null();
                    items.GetValueAtIndex(index)?.Name(&mut name)?;
                    if matches!(take_pwstr(name).as_str(), "inspect" | "inspectElement") {
                        items.RemoveValueAtIndex(index)?;
                    }
                }
                Ok(())
            };
            if let Err(error) = remove_inspect() {
                tracing::warn!(event = "webview_inspect_menu_filter_failed", %error);
                args.SetHandled(true)?;
            }
        }
        Ok(())
    }));
    let webview: ICoreWebView2_11 = core.cast()?;
    // Registration belongs to this WebView2 instance and dies with it.
    unsafe { webview.add_ContextMenuRequested(&handler, &mut 0) }
}

#[cfg(target_os = "windows")]
fn set_native(webview: tauri::webview::PlatformWebview, enabled: bool) -> windows_core::Result<()> {
    use windows_core::BOOL;

    // Tauri provides the controller on its WebView2 apartment thread.
    unsafe {
        let core = webview.controller().CoreWebView2()?;
        let settings = core.Settings()?;
        let mut was_enabled = BOOL(0);
        settings.AreDevToolsEnabled(&mut was_enabled)?;
        settings.SetAreDevToolsEnabled(enabled)?;
        if !enabled && was_enabled.as_bool() {
            let mut process_id = 0;
            core.BrowserProcessId(&mut process_id)?;
            close_webview2_inspectors(process_id)?;
        }
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn close_webview2_inspectors(process_id: u32) -> windows_core::Result<()> {
    use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowTextW, GetWindowThreadProcessId, PostMessageW,
        WM_CLOSE,
    };
    use windows_core::BOOL;

    // WebView2 has no close counterpart to OpenDevToolsWindow. Its inspector is a
    // separate Chromium window, so limit the close request to inspector windows
    // owned by this profile's WebView2 browser process.
    unsafe extern "system" fn close_inspector(hwnd: HWND, expected_pid: LPARAM) -> BOOL {
        unsafe {
            let mut pid = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 || pid != expected_pid.0 as u32 {
                return true.into();
            }

            let mut class = [0; 32];
            let class_len = GetClassNameW(hwnd, &mut class) as usize;
            if String::from_utf16_lossy(&class[..class_len]) != "Chrome_WidgetWin_1" {
                return true.into();
            }

            let mut title = [0; 32];
            let title_len = GetWindowTextW(hwnd, &mut title) as usize;
            let title = String::from_utf16_lossy(&title[..title_len]);
            if title == "DevTools" || title.starts_with("DevTools - ") {
                if let Err(error) = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0)) {
                    tracing::warn!(event = "webview_devtools_close_failed", %error);
                }
            }
        }
        true.into()
    }

    unsafe { EnumWindows(Some(close_inspector), LPARAM(process_id as isize)) }
}
