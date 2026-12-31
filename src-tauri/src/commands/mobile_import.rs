//! Android's document picker returns a transient provider URI. Read it on a worker
//! while the permission is live, outside the vault mutation gate. Only a one-use
//! handle crosses IPC. A dropped or interrupted import leaves no named cache file.
use crate::bundle::{
    assets_dir_for, build_imported_asset, random_asset_name, sanitize_ext, sniff_image_format,
    MAX_ATTACHMENT_FILE_SIZE,
};
use crate::lock_util::LockExt;
use crate::model::ImportedAsset;
use crate::path_grants::ERR_PATH_NOT_GRANTED;
use crate::paths;
use crate::watcher::{self, WatcherState};
use amby_core::atomic_fs::{atomic_copy_reader_new, AtomicCreateError};
use std::io::{Read, Seek};
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const MAX_PENDING: usize = 4;
const TTL: Duration = Duration::from_secs(15 * 60);
const MAX_TEXT: u64 = 8 * 1024 * 1024;
pub const PREFIX: &str = "picked-asset:";

pub struct Pick {
    file: std::fs::File,
    display: String,
    extension: String,
}
struct Pending {
    key: String,
    generation: u64,
    created: Instant,
    pick: Pick,
}
#[derive(Default)]
pub struct Picks(Mutex<Vec<Pending>>);

impl Picks {
    fn insert(&self, pick: Pick, generation: u64) -> String {
        let key = format!("{PREFIX}{}", ulid::Ulid::generate());
        let mut pending = self.0.lock_or_recover();
        pending.retain(|entry| entry.created.elapsed() < TTL);
        if pending.len() >= MAX_PENDING {
            pending.remove(0);
        }
        pending.push(Pending {
            key: key.clone(),
            generation,
            created: Instant::now(),
            pick,
        });
        key
    }
    pub fn take(&self, key: &str, generation: u64) -> Result<Pick, String> {
        let mut pending = self.0.lock_or_recover();
        pending.retain(|entry| entry.created.elapsed() < TTL);
        let index = pending
            .iter()
            .position(|p| p.key == key && p.generation == generation)
            .ok_or_else(|| ERR_PATH_NOT_GRANTED.to_string())?;
        Ok(pending.swap_remove(index).pick)
    }
    pub fn clear(&self) {
        self.0.lock_or_recover().clear();
    }
}

fn read_text(source: impl Read, limit: u64) -> Result<String, String> {
    let mut text = String::new();
    source
        .take(limit + 1)
        .read_to_string(&mut text)
        .map_err(|_| "Invalid text import".to_string())?;
    if text.len() as u64 > limit {
        return Err("Text import too large".into());
    }
    Ok(text)
}

/// What the document provider reports about a picked document. Both fields are
/// advisory text from another app: they only choose a display label and a file
/// extension and never take part in a path.
#[derive(Debug, Default, Clone, serde::Deserialize)]
pub struct DocInfo {
    pub name: Option<String>,
    pub mime: Option<String>,
}

/// The last path component of `raw` when it is a usable label.
fn clean_label(raw: &str) -> Option<&str> {
    let label = raw
        .rsplit(['/', '\\', ':'])
        .next()
        .unwrap_or_default()
        .trim();
    (!label.is_empty()
        && label.len() <= 255
        && !label.chars().any(char::is_control)
        && !matches!(label, "." | ".."))
    .then_some(label)
}

fn mime_extension(mime: &str) -> Option<&'static str> {
    let essence = mime.split(';').next().unwrap_or_default().trim();
    Some(match essence.to_ascii_lowercase().as_str() {
        "application/pdf" => "pdf",
        "text/plain" => "txt",
        "text/markdown" | "text/x-markdown" => "md",
        "text/csv" => "csv",
        "text/html" => "html",
        "application/json" => "json",
        "application/zip" => "zip",
        "application/rtf" | "text/rtf" => "rtf",
        "application/msword" => "doc",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" => "docx",
        "application/vnd.ms-excel" => "xls",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" => "xlsx",
        "application/vnd.ms-powerpoint" => "ppt",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation" => "pptx",
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/avif" => "avif",
        "audio/mpeg" => "mp3",
        "video/mp4" => "mp4",
        _ => return None,
    })
}

#[cfg(test)]
fn stage(
    source: impl Read,
    cache: &Path,
    uri: &url::Url,
    images_only: bool,
    limit: u64,
) -> Result<Pick, String> {
    stage_named(source, cache, uri, images_only, limit, &DocInfo::default())
}

fn stage_named(
    source: impl Read,
    cache: &Path,
    uri: &url::Url,
    images_only: bool,
    limit: u64,
    info: &DocInfo,
) -> Result<Pick, String> {
    std::fs::create_dir_all(cache).map_err(|_| "Import cache unavailable")?;
    let mut file = tempfile::tempfile_in(cache).map_err(|_| "Import cache unavailable")?;
    let size = std::io::copy(&mut source.take(limit + 1), &mut file)
        .map_err(|_| "Cannot read picked file")?;
    if size > limit {
        return Err("Attachment exceeds maximum allowed limit".into());
    }
    file.rewind().map_err(|_| "Cannot rewind picked file")?;
    let mut header = [0; 12];
    let len = size.min(12) as usize;
    file.read_exact(&mut header[..len])
        .map_err(|_| "Cannot read picked file")?;
    let image = sniff_image_format(&header[..len])
        .or_else(|| matches!(&header[4..12], b"ftypavif" | b"ftypavis").then_some("avif"));
    if images_only && image.is_none() {
        return Err("Unsupported image format".into());
    }
    // The provider's display name wins. Some document IDs also end in a filename,
    // others only in a provider-specific ID. The label is never a path or destination.
    let segment = uri
        .path_segments()
        .and_then(|mut segments| segments.next_back())
        .unwrap_or_default();
    let decoded = percent_encoding::percent_decode_str(segment).decode_utf8_lossy();
    let from_provider = info.name.as_deref().and_then(clean_label);
    let label = from_provider.or_else(|| clean_label(&decoded).filter(|l| l.contains('.')));
    let from_mime = info.mime.as_deref().and_then(mime_extension);
    let label_ext = label
        .and_then(|l| l.rsplit_once('.'))
        .map(|(_, ext)| sanitize_ext(ext))
        .filter(|ext| ext != "bin");
    let extension = image
        .or(from_mime.filter(|_| label_ext.is_none()))
        .map(str::to_owned)
        .or(label_ext.clone())
        .unwrap_or_else(|| "bin".to_owned());
    let display = match label {
        Some(l) if l.contains('.') || extension == "bin" => l.to_owned(),
        Some(l) => format!("{l}.{extension}"),
        None => format!("asset.{extension}"),
    };
    Ok(Pick {
        file,
        display,
        extension,
    })
}

pub fn publish(
    mut pick: Pick,
    vault: &Path,
    note: &Path,
    watcher_state: &WatcherState,
) -> Result<ImportedAsset, String> {
    let dir = paths::confine(vault, &assets_dir_for(vault, note))?;
    for _ in 0..1000 {
        let dest = paths::confine(vault, &dir.join(random_asset_name(&pick.extension)))?;
        pick.file
            .rewind()
            .map_err(|_| "Cannot rewind picked file")?;
        let tracker = &watcher_state.self_writes;
        let mut prepared = None;
        let result =
            atomic_copy_reader_new(&mut pick.file, &dest, MAX_ATTACHMENT_FILE_SIZE, |tmp| {
                prepared = Some(tracker.prepare_write([(&dest, watcher::path_fingerprint(tmp))]));
            });
        if let Some(record) = prepared {
            if result.is_ok() {
                tracker.confirm_prepared_write(&record)
            } else {
                tracker.cancel_prepared_write(&record)
            }
        }
        match result {
            Ok(_) => return Ok(build_imported_asset(vault, note, dest, pick.display)),
            Err(AtomicCreateError::AlreadyExists) => continue,
            Err(AtomicCreateError::Other(error)) => return Err(error.into()),
        }
    }
    Err("Could not allocate a unique asset filename".into())
}

/// App-level Android plugin (`DisplayInfoPlugin.kt`): asks the ContentResolver for the
/// document's display name and MIME type. Called from Rust only, so it exposes no
/// webview permission.
#[cfg(target_os = "android")]
pub struct DisplayInfoHandle(tauri::plugin::PluginHandle<tauri::Wry>);

#[cfg(target_os = "android")]
pub fn display_info_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    use tauri::Manager;
    tauri::plugin::Builder::new("display-info")
        .setup(|app, api| {
            let handle = api.register_android_plugin("local.amby.spike", "DisplayInfoPlugin")?;
            app.manage(DisplayInfoHandle(handle));
            Ok(())
        })
        .build()
}

/// Missing, revoked or failing lookups are not errors: the opaque fallback applies.
#[cfg(target_os = "android")]
fn lookup_info(app: &tauri::AppHandle, uri: &url::Url) -> DocInfo {
    use tauri::Manager;
    app.try_state::<DisplayInfoHandle>()
        .and_then(|plugin| {
            plugin
                .0
                .run_mobile_plugin::<DocInfo>("displayInfo", serde_json::json!({ "uri": uri }))
                .ok()
        })
        .unwrap_or_default()
}

#[cfg(target_os = "android")]
fn open(app: &tauri::AppHandle, uri: url::Url) -> Result<std::fs::File, String> {
    use tauri_plugin_fs::{FsExt, OpenOptions};
    if uri.scheme() != "content" || uri.host_str().is_none() {
        return Err("Unsupported document provider".into());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    app.fs()
        .open(tauri_plugin_dialog::FilePath::Url(uri), options)
        .map_err(|_| "Cannot open picked document".into())
}

#[cfg(target_os = "android")]
pub async fn asset(
    app: tauri::AppHandle,
    uri: url::Url,
    images_only: bool,
    generation: u64,
) -> Result<String, String> {
    use crate::{path_grants::PathGrants, vault_context::VaultContext};
    use tauri::Manager;
    let (key, picks) = tauri::async_runtime::spawn_blocking(move || {
        let cache = app
            .path()
            .app_cache_dir()
            .map_err(|_| "Import cache unavailable")?;
        let info = lookup_info(&app, &uri);
        let pick = stage_named(
            open(&app, uri.clone())?,
            &cache,
            &uri,
            images_only,
            MAX_ATTACHMENT_FILE_SIZE,
            &info,
        )?;
        let context = app.state::<VaultContext>();
        let _guard = context.mutation_gate.lock_or_recover();
        if context.generation()? != generation {
            return Err(ERR_PATH_NOT_GRANTED.to_string());
        }
        let picks = app.state::<PathGrants>().mobile.clone();
        Ok((picks.insert(pick, generation), picks))
    })
    .await
    .map_err(|_| "Import worker unavailable")??;
    let pending = std::sync::Arc::downgrade(&picks);
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(TTL).await;
        if let Some(picks) = pending.upgrade() {
            picks
                .0
                .lock_or_recover()
                .retain(|p| p.created.elapsed() < TTL);
        }
    });
    Ok(key)
}

#[cfg(target_os = "android")]
pub async fn text(app: tauri::AppHandle, uri: url::Url) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || read_text(open(&app, uri)?, MAX_TEXT))
        .await
        .map_err(|_| "Import worker unavailable")?
}

#[cfg(test)]
#[path = "mobile_import_tests.rs"]
mod tests;
