/// Open the renderer's detached note view. Like the previous window capability,
/// only the desktop main window can create one.
#[tauri::command]
#[specta::specta]
pub async fn open_note_window(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    file_id: String,
    title: String,
) -> Result<(), String> {
    #[cfg(not(desktop))]
    {
        let _ = (app, window, file_id, title);
        Err("NoteWindowUnavailable".into())
    }
    #[cfg(desktop)]
    {
        if window.label() != crate::state::MAIN_WINDOW_LABEL || file_id.is_empty() {
            return Err("NoteWindowUnavailable".into());
        }
        let query = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("ambyFile", &file_id)
            .finish();
        let builder = tauri::WebviewWindowBuilder::new(
            &app,
            format!("note-{}", ulid::Ulid::generate()),
            tauri::WebviewUrl::App(format!("index.html?{query}").into()),
        )
        .title(title)
        .inner_size(1120.0, 760.0)
        .min_inner_size(720.0, 480.0)
        .center()
        .focused(true)
        .decorations(cfg!(target_os = "macos"));
        #[cfg(target_os = "macos")]
        let builder = builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .traffic_light_position(tauri::LogicalPosition::new(12.0, 24.0));

        crate::devtools::build_window(builder)
            .map(|_| ())
            .map_err(|error| {
                tracing::warn!(event = "open_note_window_failed", %error);
                "OpenNoteWindowFailed".into()
            })
    }
}
