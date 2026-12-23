//! Native harness side of the web tab check: the page of the application asks about the native
//! views through events, since no command reaches inside them.

use tauri::{Emitter, Listener, Manager};

#[cfg(any(target_os = "macos", target_os = "windows"))]
pub fn install(app: &tauri::App) {
    use crate::web_view::host::{self, probe};

    if let Ok(origin) = std::env::var("AMBY_NATIVE_WEB_ORIGIN") {
        if origin.starts_with("http://127.0.0.1:") {
            let _ = crate::web_view::TEST_ORIGIN.set(origin);
        }
    }
    let handle = app.handle().clone();
    app.listen("amby:web-probe", move |event| {
        let Ok(request) = serde_json::from_str::<serde_json::Value>(event.payload()) else {
            return;
        };
        let app = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            let number = request["number"].as_u64().unwrap_or_default();
            let id = request["tabId"].as_str().unwrap_or_default().to_owned();
            let reply = {
                let app = app.clone();
                move |value: serde_json::Value| {
                    let _ = app.emit_to(
                        "main",
                        "amby:web-probe-reply",
                        serde_json::json!({ "number": number, "value": value }),
                    );
                }
            };
            match request["kind"].as_str().unwrap_or_default() {
                "eval" => {
                    let script = request["script"].as_str().unwrap_or_default();
                    let answer = reply.clone();
                    if let Err(code) = probe::evaluate(&id, script, move |json| {
                        answer(serde_json::from_str(&json).unwrap_or(serde_json::Value::Null))
                    }) {
                        reply(serde_json::json!({ "error": code }));
                    }
                }
                "facts" => {
                    let windows = app.webview_windows();
                    let plan = crate::state::quit_plan(windows.keys().map(String::as_str));
                    let pages: serde_json::Map<_, _> = probe::ids()
                        .into_iter()
                        .map(|id| {
                            let native = probe::native(&id).unwrap_or(serde_json::Value::Null);
                            (id, native)
                        })
                        .collect();
                    reply(serde_json::json!({
                        "webviewWindows": windows.keys().collect::<Vec<_>>(),
                        "mainIsWebviewWindow": app.get_webview_window("main").is_some(),
                        "quitPlan": format!("{plan:?}"),
                        "pages": pages,
                        "notes": probe::notes(),
                    }));
                }
                "focusPage" => {
                    probe::focus_page(&id);
                    reply(serde_json::Value::Null);
                }
                "resize" => {
                    if let Some(window) = app.get_webview_window("main") {
                        let width = request["width"].as_f64().unwrap_or(1280.0);
                        let height = request["height"].as_f64().unwrap_or(820.0);
                        let _ = window.set_min_size(None::<tauri::LogicalSize<f64>>);
                        let _ = window.set_max_size(None::<tauri::LogicalSize<f64>>);
                        let _ = window.set_size(tauri::LogicalSize::new(width, height));
                    }
                    reply(serde_json::Value::Null);
                }
                "quit" => crate::state::request_quit(&app),
                "closeAll" => {
                    host::close(None);
                    reply(serde_json::Value::Null);
                }
                _ => {}
            }
        });
    });
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub fn install(_app: &tauri::App) {}
