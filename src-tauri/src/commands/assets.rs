#[cfg(test)]
use crate::lock_util::LockExt;
use crate::storage_error::StorageError;
use std::fs;
use std::path::Path;

use crate::bundle::*;
use crate::frontmatter;
use crate::model::*;
use crate::paths;
use crate::vault_context::VaultContext;
use crate::watcher::{self, WatcherState};
use tauri::Manager;

#[tauri::command]
#[specta::specta]
pub async fn pick_asset_file(
    app: tauri::AppHandle,
    images_only: bool,
) -> Result<Option<String>, StorageError> {
    use tauri_plugin_dialog::DialogExt;
    use tokio::sync::oneshot;

    let (tx, rx) = oneshot::channel();
    #[cfg(target_os = "android")]
    let generation = app.state::<VaultContext>().generation()?;
    let mut builder = app.dialog().file();
    if images_only {
        builder = builder.add_filter("Image", IMAGE_EXTS);
    }
    builder.pick_file(move |path| {
        let _ = tx.send(path);
    });
    let result = rx.await.map_err(|e| e.to_string())?;
    #[cfg(target_os = "android")]
    if let Some(tauri_plugin_dialog::FilePath::Url(uri)) = &result {
        return Ok(Some(
            super::mobile_import::asset(app, uri.clone(), images_only, generation).await?,
        ));
    }
    // IPC-03: only a file the dialog gave out can be imported later.
    if let Some(Ok(real)) = result.clone().map(|p| p.into_path()) {
        app.state::<crate::path_grants::PathGrants>()
            .grant_sources([real]);
    }
    Ok(result.map(|p| p.to_string()))
}

#[tauri::command]
#[specta::specta]
pub async fn import_asset(
    app: tauri::AppHandle,
    note_path: String,
    source_path: String,
) -> Result<ImportedAsset, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        let context = app.state::<VaultContext>();
        let watcher_state = app.state::<WatcherState>();
        let grants = app.state::<crate::path_grants::PathGrants>();
        let note = paths::guard(&context, &note_path)?;
        let vault = context.root()?;
        #[cfg(target_os = "android")]
        if source_path.starts_with(super::mobile_import::PREFIX) {
            let pick = grants.mobile.take(&source_path, context.generation()?)?;
            return Ok(super::mobile_import::publish(
                pick,
                &vault,
                &note,
                &watcher_state,
            )?);
        }
        let source = Path::new(&source_path);
        // IPC-03: the webview names the file, but only a file picked or dropped by the person is copied.
        if !grants.source_granted(source) {
            return Err(crate::path_grants::ERR_PATH_NOT_GRANTED.into());
        }
        if !source.is_file() {
            return Err(format!("Source is not a file: {source_path}").into());
        }
        let meta = source
            .metadata()
            .map_err(|e| format!("Failed to read source metadata: {e}"))?;
        if meta.len() > MAX_ATTACHMENT_FILE_SIZE {
            return Err(format!(
                "Imported file ({} MB) exceeds maximum allowed limit ({} MB)",
                meta.len() / (1024 * 1024),
                MAX_ATTACHMENT_FILE_SIZE / (1024 * 1024)
            )
            .into());
        }

        let dir = assets_dir_for(&vault, &note);
        let dir = paths::confine(&vault, &dir)?;
        fs::create_dir_all(&dir).map_err(|error| StorageError::from_io(&error))?;

        let original_name = source
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_else(|| "asset".to_owned());
        let raw_ext = source
            .extension()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        let ext = sanitize_ext(&raw_ext);

        for _ in 0..1_000 {
            let name = random_asset_name(&ext);
            let dest = dir.join(&name);
            let dest = paths::confine(&vault, &dest)?;
            let expected = watcher::path_fingerprint(source);
            let prepared = watcher_state.self_writes.prepare_write([(&dest, expected)]);
            match frontmatter::atomic_copy_file_new(source, &dest, MAX_ATTACHMENT_FILE_SIZE) {
                Ok(_) => {
                    watcher_state.self_writes.confirm_prepared_write(&prepared);
                    return Ok(build_imported_asset(
                        &vault,
                        &note,
                        dest,
                        original_name.clone(),
                    ));
                }
                Err(frontmatter::AtomicCreateError::AlreadyExists) => {
                    watcher_state.self_writes.cancel_prepared_write(&prepared);
                    continue;
                }
                Err(frontmatter::AtomicCreateError::Other(error)) => {
                    watcher_state.self_writes.cancel_prepared_write(&prepared);
                    return Err(error.into());
                }
            }
        }
        Err("Could not allocate a unique asset filename".into())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn import_asset_bytes(
    app: tauri::AppHandle,
    note_path: String,
    bytes: Vec<u8>,
    suggested_ext: String,
) -> Result<ImportedAsset, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        let context = app.state::<VaultContext>();
        let watcher_state = app.state::<WatcherState>();
        import_asset_bytes_locked(&context, &watcher_state, &note_path, &bytes, &suggested_ext)
    })
    .await
}

/// The body of `import_asset_bytes` without the Tauri state wrappers.
#[cfg(test)]
pub(crate) fn import_asset_bytes_inner(
    context: &VaultContext,
    watcher_state: &WatcherState,
    note_path: &str,
    bytes: &[u8],
    suggested_ext: &str,
) -> Result<ImportedAsset, StorageError> {
    let _mutation_guard = context.mutation_gate.lock_or_recover();
    import_asset_bytes_locked(context, watcher_state, note_path, bytes, suggested_ext)
}

/// Caller holds the vault mutation gate.
pub(crate) fn import_asset_bytes_locked(
    context: &VaultContext,
    watcher_state: &WatcherState,
    note_path: &str,
    bytes: &[u8],
    suggested_ext: &str,
) -> Result<ImportedAsset, StorageError> {
    if bytes.len() > MAX_PASTED_BYTES {
        return Err(format!(
            "Pasted payload ({} MB) exceeds maximum allowed limit ({} MB)",
            bytes.len() / (1024 * 1024),
            MAX_PASTED_BYTES / (1024 * 1024)
        )
        .into());
    }
    let note = paths::guard(context, note_path)?;
    let vault = context.root()?;
    let dir = assets_dir_for(&vault, &note);
    let dir = paths::confine(&vault, &dir)?;
    fs::create_dir_all(&dir).map_err(|error| StorageError::from_io(&error))?;

    let sniffed = sniff_image_format(bytes);
    let raw_ext = if let Some(fmt) = sniffed {
        fmt
    } else {
        suggested_ext
    };
    let ext = sanitize_ext(raw_ext);
    for _ in 0..1_000 {
        let name = random_asset_name(&ext);
        let dest = dir.join(&name);
        let dest = paths::confine(&vault, &dest)?;
        let prepared = watcher_state
            .self_writes
            .prepare_write([(&dest, watcher::fingerprint_for_bytes(bytes))]);
        match frontmatter::atomic_write_bytes_new(&dest, bytes) {
            Ok(()) => {
                watcher_state.self_writes.confirm_prepared_write(&prepared);
                return Ok(build_imported_asset(&vault, &note, dest, name));
            }
            Err(frontmatter::AtomicCreateError::AlreadyExists) => {
                watcher_state.self_writes.cancel_prepared_write(&prepared);
                continue;
            }
            Err(frontmatter::AtomicCreateError::Other(error)) => {
                watcher_state.self_writes.cancel_prepared_write(&prepared);
                return Err(error.into());
            }
        }
    }
    Err("Could not allocate a unique asset filename".into())
}

#[tauri::command]
#[specta::specta]
pub fn open_in_explorer(
    scope: tauri::State<paths::VaultScope>,
    path: String,
) -> Result<(), crate::external_error::ExternalError> {
    let path = paths::guard(&scope, &path)?;
    Ok(crate::system_open::reveal_path(&path)?)
}

#[tauri::command]
#[specta::specta]
pub async fn export_text_file(
    app: tauri::AppHandle,
    contents: String,
    default_name: String,
) -> Result<Option<String>, StorageError> {
    use tauri_plugin_dialog::DialogExt;
    use tokio::sync::oneshot;

    let (tx, rx) = oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(&default_name)
        .save_file(move |path| {
            let _ = tx.send(path);
        });
    let Some(path) = rx.await.map_err(|e| e.to_string())? else {
        return Ok(None);
    };
    let path = path.to_string();
    frontmatter::atomic_write(Path::new(&path), &contents)?;
    Ok(Some(path))
}

#[tauri::command]
#[specta::specta]
pub async fn import_text_file(app: tauri::AppHandle) -> Result<Option<String>, StorageError> {
    use tauri_plugin_dialog::DialogExt;
    use tokio::sync::oneshot;

    let (tx, rx) = oneshot::channel();
    app.dialog()
        .file()
        .add_filter("JSON", &["json"])
        .pick_file(move |path| {
            let _ = tx.send(path);
        });
    let Some(path) = rx.await.map_err(|e| e.to_string())? else {
        return Ok(None);
    };
    #[cfg(target_os = "android")]
    if let tauri_plugin_dialog::FilePath::Url(uri) = path {
        return Ok(Some(super::mobile_import::text(app, uri).await?));
    }
    let contents =
        fs::read_to_string(path.to_string()).map_err(|error| StorageError::from_io(&error))?;
    Ok(Some(contents))
}
