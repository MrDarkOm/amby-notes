//! IPC of the Android updater. Every command is for the main window of the Android app; on other
//! systems they answer `unsupported_platform`. JavaScript never supplies an address or a path.
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{Manager, State};

use super::*;
use crate::lock_util::LockExt;
use crate::updater::{current_release, is_update_window};

pub(crate) use super::device::plugin_if_android;

/// What the last check offered, and whether a download is running.
#[derive(Default)]
pub struct AndroidUpdates {
    offered: Mutex<Option<Feed>>,
    downloading: AtomicBool,
    cancel: AtomicBool,
}

/// Holds the single download slot.
struct Slot<'a>(&'a AtomicBool);

impl<'a> Slot<'a> {
    fn take(flag: &'a AtomicBool) -> Result<Self, String> {
        flag.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map(|_| Self(flag))
            .map_err(|_| "busy".into())
    }
}

impl Drop for Slot<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AndroidUpdateInfo {
    current_version: String,
    version: String,
    notes: String,
}

#[derive(Clone, Serialize, specta::Type)]
pub struct AndroidDownloadProgress {
    received: u64,
    total: u64,
}

/// Where the installation stands, as Android reports it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum AndroidInstallStatus {
    #[default]
    Idle,
    Installing,
    /// The system's confirmation is on the screen or waits for the app to return to it.
    Confirm,
    Success,
    Cancelled,
    Blocked,
    Conflict,
    Storage,
    Invalid,
    /// Installs from this app are not allowed in the system settings.
    PermissionNeeded,
    Failed,
}

fn guard(webview: &tauri::Webview) -> Result<(), String> {
    if !cfg!(target_os = "android") {
        return Err("unsupported_platform".into());
    }
    if !is_update_window(webview.label()) {
        return Err("unsupported_window".into());
    }
    Ok(())
}

fn downloads_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|_| "storage")?
        .join("updates");
    std::fs::create_dir_all(&dir).map_err(|_| "storage")?;
    Ok(dir)
}

fn file_name(feed: &Feed) -> String {
    format!("Amby_{}.apk", feed.version)
}

/// HTTPS only (but for a loopback test build), redirects included: release files are served from
/// GitHub's file host.
fn client(source: &Source) -> Result<reqwest::Client, ()> {
    crate::tls::client_builder()
        .https_only(source.https_only)
        .user_agent("AmbyNotes")
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| ())
}

async fn fetch_feed(client: reqwest::Client, url: String) -> Option<Vec<u8>> {
    let mut response = client.get(url).send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        body.extend_from_slice(&chunk);
        if body.len() > MAX_FEED_BYTES {
            return None;
        }
    }
    Some(body)
}

/// Check one fixed channel. Old downloads are removed; nothing is downloaded.
#[tauri::command]
#[specta::specta]
pub async fn check_android_update(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    state: State<'_, AndroidUpdates>,
    channel: UpdateChannel,
    timeout_ms: u64,
) -> Result<Option<AndroidUpdateInfo>, String> {
    guard(&webview)?;
    let _slot = Slot::take(&state.downloading)?;
    let current = current_release()?;
    let sdk = device::network(&app).await?.sdk;
    let source = Source::current();
    let client = client(&source).map_err(|()| "update_check_failed")?;
    let budget = Duration::from_millis(timeout_ms.clamp(100, 30_000));
    let found = tokio::time::timeout(
        budget,
        first_offer(&source, channel, &current, sdk, |url| {
            fetch_feed(client.clone(), url)
        }),
    )
    .await
    .map_err(|_| "update_check_failed")?
    .map_err(|()| "update_check_failed")?;
    remove_downloads(
        &downloads_dir(&app)?,
        found.as_ref().map(file_name).as_deref(),
    );
    let info = found.as_ref().map(|feed| AndroidUpdateInfo {
        current_version: current.to_string(),
        version: feed.version.clone(),
        notes: feed.notes.clone(),
    });
    *state.offered.lock_or_recover() = found;
    Ok(info)
}

/// Download the offered release into the private cache and check it.
#[tauri::command]
#[specta::specta]
pub async fn download_android_update(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    state: State<'_, AndroidUpdates>,
    allow_mobile_data: bool,
    on_progress: Channel<AndroidDownloadProgress>,
) -> Result<(), String> {
    guard(&webview)?;
    let _slot = Slot::take(&state.downloading)?;
    state.cancel.store(false, Ordering::SeqCst);
    let feed = state.offered.lock_or_recover().clone().ok_or("no_update")?;
    let dir = downloads_dir(&app)?;
    let target = dir.join(file_name(&feed));
    // A finished download needs no network at all.
    if is_complete(&target, feed.size, &feed.sha256) {
        return Ok(());
    }
    remove_downloads(&dir, None);
    let network = device::network(&app).await?;
    if !may_download(allow_mobile_data, network.metered) {
        return Err(DownloadError::Metered.code().into());
    }
    let part = dir.join(format!("{}.part", file_name(&feed)));
    let result = fetch_apk(
        &app,
        &state.cancel,
        &feed,
        &part,
        allow_mobile_data,
        on_progress,
    )
    .await
    .and_then(|()| std::fs::rename(&part, &target).map_err(|_| DownloadError::Storage));
    if let Err(error) = result {
        remove_downloads(&dir, None);
        return Err(error.code().into());
    }
    Ok(())
}

async fn fetch_apk(
    app: &tauri::AppHandle,
    cancel: &AtomicBool,
    feed: &Feed,
    part: &std::path::Path,
    allow_mobile_data: bool,
    on_progress: Channel<AndroidDownloadProgress>,
) -> Result<(), DownloadError> {
    let client = client(&Source::current()).map_err(|()| DownloadError::Failed)?;
    let response = client
        .get(&feed.url)
        .send()
        .await
        .map_err(|_| DownloadError::Failed)?;
    if !response.status().is_success() {
        return Err(DownloadError::Failed);
    }
    if response
        .content_length()
        .is_some_and(|length| length != feed.size)
    {
        return Err(DownloadError::Mismatch);
    }
    let mut file = std::fs::File::create(part).map_err(|_| DownloadError::Storage)?;
    let metered = Arc::new(AtomicBool::new(false));
    let watched = app.clone();
    let watch = async {
        if allow_mobile_data {
            std::future::pending::<()>().await;
        }
        watch_network(metered.clone(), Duration::from_secs(1), move || {
            device::metered(&watched)
        })
        .await;
    };
    let mut reported = 0;
    let download = receive(
        response.bytes_stream(),
        &mut file,
        feed.size,
        &feed.sha256,
        cancel,
        || may_download(allow_mobile_data, metered.load(Ordering::SeqCst)),
        |received| {
            if received == feed.size || received - reported >= 256 * 1024 {
                reported = received;
                // A page that went away does not stop the download.
                let _ = on_progress.send(AndroidDownloadProgress {
                    received,
                    total: feed.size,
                });
            }
        },
    );
    tokio::select! {
        result = download => result?,
        () = watch => return Err(DownloadError::Failed),
    }
    file.sync_all().map_err(|_| DownloadError::Storage)
}

#[tauri::command]
#[specta::specta]
pub fn cancel_android_update(
    webview: tauri::Webview,
    state: State<'_, AndroidUpdates>,
) -> Result<(), String> {
    guard(&webview)?;
    state.cancel.store(true, Ordering::SeqCst);
    Ok(())
}

/// Hand the checked file to Android. The page has saved the person's text before this call.
#[tauri::command]
#[specta::specta]
pub async fn install_android_update(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    state: State<'_, AndroidUpdates>,
) -> Result<AndroidInstallStatus, String> {
    guard(&webview)?;
    let _slot = Slot::take(&state.downloading)?;
    let feed = state.offered.lock_or_recover().clone().ok_or("no_update")?;
    let path = downloads_dir(&app)?.join(file_name(&feed));
    if !is_complete(&path, feed.size, &feed.sha256) {
        return Err(DownloadError::Mismatch.code().into());
    }
    device::install(&app, &path).await
}

#[tauri::command]
#[specta::specta]
pub async fn android_update_install_status(
    webview: tauri::Webview,
    app: tauri::AppHandle,
) -> Result<AndroidInstallStatus, String> {
    guard(&webview)?;
    device::install_status(&app).await
}

#[tauri::command]
#[specta::specta]
pub async fn abandon_android_update_install(
    webview: tauri::Webview,
    app: tauri::AppHandle,
) -> Result<(), String> {
    guard(&webview)?;
    device::abandon(&app).await
}

/// The system screen where installs from Amby are allowed.
#[tauri::command]
#[specta::specta]
pub async fn open_android_install_settings(
    webview: tauri::Webview,
    app: tauri::AppHandle,
) -> Result<(), String> {
    guard(&webview)?;
    device::open_install_settings(&app).await
}
