//! Application icon management across desktop platforms.
//!
//! Supports 3 built-in styles (`default`, `writer`, `legacy`), each with both
//! light and dark variants controlled by `AppIconAppearance` (`auto`, `light`, `dark`),
//! plus a user-uploaded `custom` icon.
//!
//! Phase 1 (runtime):
//! - macOS: sets `NSApplication::setApplicationIconImage` (Dock + Cmd+Tab).
//! - Windows / Linux: sets `WebviewWindow::set_icon` on every open window.
//!
//! Phase 2 (persistent OS-wide):
//! - macOS: sets Finder/Spotlight/closed-Dock icon on the `.app` bundle via
//!   `NSWorkspace::setIcon:forFile:options:` without touching signed bundle internals,
//!   and re-applies automatically after an auto-update replaces the bundle.
//! - Windows: writes `active.ico` and updates Amby's existing Desktop / Start Menu `.lnk`
//!   shortcuts pointing to the current executable.
//! - Linux: writes a user hicolor icon and `~/.local/share/applications/amby-notes.desktop`
//!   override so Wayland compositors and launchers pick up the selected icon.
//!
//! Isolated profiles (dev overrides and native-contract test harnesses) never mutate
//! host OS bundles, shortcuts, or `.desktop` files.

use std::fs;
use std::path::{Path, PathBuf};
#[cfg(target_os = "macos")]
use std::sync::mpsc;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
#[cfg(any(target_os = "windows", target_os = "linux", test))]
use sha2::{Digest, Sha256};
#[cfg(all(desktop, not(target_os = "macos")))]
use tauri::Manager;

use crate::app_data;

#[cfg(any(target_os = "linux", test))]
mod desktop_entry;

const CONFIG_FILE: &str = "app-icon.json";
const CUSTOM_DESKTOP_PNG: &str = "custom-desktop.png";
const CUSTOM_MACOS_PNG: &str = "custom-macos.png";
const CUSTOM_ICO: &str = "custom.ico";

const MAX_CUSTOM_PNG_BYTES: usize = 4 * 1024 * 1024;
const MAX_CUSTOM_PNG_DIMENSION: u32 = 1024;
const PNG_SIGNATURE: [u8; 8] = [137, 80, 78, 71, 13, 10, 26, 10];

#[cfg(target_os = "macos")]
const PRESET_DEFAULT_DARK_PNG: &[u8] = include_bytes!("../icons/variants/macos/default.png");
#[cfg(target_os = "macos")]
const PRESET_DEFAULT_LIGHT_PNG: &[u8] = include_bytes!("../icons/variants/macos/default-light.png");
#[cfg(target_os = "macos")]
const PRESET_WRITER_LIGHT_PNG: &[u8] = include_bytes!("../icons/variants/macos/writer.png");
#[cfg(target_os = "macos")]
const PRESET_WRITER_DARK_PNG: &[u8] = include_bytes!("../icons/variants/macos/writer-dark.png");
#[cfg(target_os = "macos")]
const PRESET_LEGACY_LIGHT_PNG: &[u8] = include_bytes!("../icons/variants/macos/legacy-light.png");
#[cfg(target_os = "macos")]
const PRESET_LEGACY_DARK_PNG: &[u8] = include_bytes!("../icons/variants/macos/legacy.png");

#[cfg(not(target_os = "macos"))]
const PRESET_DEFAULT_DARK_PNG: &[u8] = include_bytes!("../icons/variants/desktop/default.png");
#[cfg(not(target_os = "macos"))]
const PRESET_DEFAULT_LIGHT_PNG: &[u8] =
    include_bytes!("../icons/variants/desktop/default-light.png");
#[cfg(not(target_os = "macos"))]
const PRESET_WRITER_LIGHT_PNG: &[u8] = include_bytes!("../icons/variants/desktop/writer.png");
#[cfg(not(target_os = "macos"))]
const PRESET_WRITER_DARK_PNG: &[u8] = include_bytes!("../icons/variants/desktop/writer-dark.png");
#[cfg(not(target_os = "macos"))]
const PRESET_LEGACY_LIGHT_PNG: &[u8] = include_bytes!("../icons/variants/desktop/legacy-light.png");
#[cfg(not(target_os = "macos"))]
const PRESET_LEGACY_DARK_PNG: &[u8] = include_bytes!("../icons/variants/desktop/legacy.png");

#[cfg(target_os = "windows")]
const PRESET_DEFAULT_DARK_ICO: &[u8] = include_bytes!("../icons/variants/desktop/default.ico");
#[cfg(target_os = "windows")]
const PRESET_DEFAULT_LIGHT_ICO: &[u8] =
    include_bytes!("../icons/variants/desktop/default-light.ico");
#[cfg(target_os = "windows")]
const PRESET_WRITER_LIGHT_ICO: &[u8] = include_bytes!("../icons/variants/desktop/writer.ico");
#[cfg(target_os = "windows")]
const PRESET_WRITER_DARK_ICO: &[u8] = include_bytes!("../icons/variants/desktop/writer-dark.ico");
#[cfg(target_os = "windows")]
const PRESET_LEGACY_LIGHT_ICO: &[u8] = include_bytes!("../icons/variants/desktop/legacy-light.ico");
#[cfg(target_os = "windows")]
const PRESET_LEGACY_DARK_ICO: &[u8] = include_bytes!("../icons/variants/desktop/legacy.ico");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum AppIconId {
    #[default]
    Default,
    Writer,
    /// The icon that was the default before the profile axolotl.
    Legacy,
    Custom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum AppIconAppearance {
    Auto,
    Light,
    /// The bundled look. `Auto` is opt-in: it rewrites the icon of the installed app.
    #[default]
    Dark,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ResolvedThemeTone {
    Light,
    #[default]
    Dark,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum AppIconPersistenceStatus {
    Applied,
    RuntimeOnly,
    Unsupported,
    SkippedIsolated,
    PermissionDenied,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppIconState {
    pub active: AppIconId,
    pub appearance: AppIconAppearance,
    pub effective_tone: ResolvedThemeTone,
    pub has_custom: bool,
    pub custom_preview_data_url: Option<String>,
    pub persistence: AppIconPersistenceStatus,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredAppIconConfig {
    #[serde(default, deserialize_with = "deserialize_stored_icon")]
    active: AppIconId,
    #[serde(default)]
    appearance: AppIconAppearance,
    #[serde(default)]
    last_theme_tone: ResolvedThemeTone,
    #[serde(default)]
    applied_version: Option<String>,
}

fn resolve_tone(
    appearance: AppIconAppearance,
    last_theme_tone: ResolvedThemeTone,
) -> ResolvedThemeTone {
    match appearance {
        AppIconAppearance::Light => ResolvedThemeTone::Light,
        AppIconAppearance::Dark => ResolvedThemeTone::Dark,
        AppIconAppearance::Auto => last_theme_tone,
    }
}

/// True when the active icon matches the native bundled icon (Default + Dark).
fn is_native_bundle_default(active: AppIconId, tone: ResolvedThemeTone) -> bool {
    active == AppIconId::Default && tone == ResolvedThemeTone::Dark
}

fn icon_dir(app_root: &Path) -> PathBuf {
    app_root.join("app-icon")
}

/// The `minimal` style was replaced by the current default. A stored choice of it reads as
/// the default and keeps the chosen appearance.
fn deserialize_stored_icon<'de, D>(deserializer: D) -> Result<AppIconId, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = String::deserialize(deserializer)?;
    Ok(match value.as_str() {
        "writer" => AppIconId::Writer,
        "legacy" => AppIconId::Legacy,
        "custom" => AppIconId::Custom,
        _ => AppIconId::Default,
    })
}

fn read_config(dir: &Path) -> StoredAppIconConfig {
    let path = dir.join(CONFIG_FILE);
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<StoredAppIconConfig>(&text).ok())
        .unwrap_or_default()
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension(format!("tmp-{}", std::process::id()));
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

fn write_config(dir: &Path, config: &StoredAppIconConfig) -> Result<(), String> {
    let json = serde_json::to_vec_pretty(config).map_err(|e| e.to_string())?;
    write_atomic(&dir.join(CONFIG_FILE), &json)
}

/// Validates that `bytes` is a safe PNG image within size and dimension limits.
pub(crate) fn validate_png_bytes(bytes: &[u8]) -> Result<(u32, u32), String> {
    if bytes.is_empty() || bytes.len() > MAX_CUSTOM_PNG_BYTES {
        return Err("invalidAppIconSize".into());
    }
    if bytes.len() < 24 || bytes[0..8] != PNG_SIGNATURE {
        return Err("invalidAppIconFormat".into());
    }
    if &bytes[12..16] != b"IHDR" {
        return Err("invalidAppIconFormat".into());
    }
    let width = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let height = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    if width == 0
        || height == 0
        || width > MAX_CUSTOM_PNG_DIMENSION
        || height > MAX_CUSTOM_PNG_DIMENSION
    {
        return Err("invalidAppIconDimensions".into());
    }
    Ok((width, height))
}

/// Wraps a PNG image (typically 256×256 or 512×512) into a single-entry PNG-encoded Windows `.ico`.
pub(crate) fn wrap_png_as_ico(png_bytes: &[u8], width: u32, height: u32) -> Vec<u8> {
    let w_byte = if width >= 256 { 0u8 } else { width as u8 };
    let h_byte = if height >= 256 { 0u8 } else { height as u8 };
    let mut ico = Vec::with_capacity(22 + png_bytes.len());
    ico.extend_from_slice(&0u16.to_le_bytes());
    ico.extend_from_slice(&1u16.to_le_bytes());
    ico.extend_from_slice(&1u16.to_le_bytes());
    ico.push(w_byte);
    ico.push(h_byte);
    ico.push(0);
    ico.push(0);
    ico.extend_from_slice(&1u16.to_le_bytes());
    ico.extend_from_slice(&32u16.to_le_bytes());
    ico.extend_from_slice(&(png_bytes.len() as u32).to_le_bytes());
    ico.extend_from_slice(&22u32.to_le_bytes());
    ico.extend_from_slice(png_bytes);
    ico
}

fn custom_png_path(dir: &Path) -> PathBuf {
    #[cfg(target_os = "macos")]
    {
        dir.join(CUSTOM_MACOS_PNG)
    }
    #[cfg(not(target_os = "macos"))]
    {
        dir.join(CUSTOM_DESKTOP_PNG)
    }
}

fn has_custom_icon(dir: &Path) -> bool {
    dir.join(CUSTOM_DESKTOP_PNG).is_file()
}

fn custom_preview_data_url(dir: &Path) -> Option<String> {
    let bytes = fs::read(dir.join(CUSTOM_DESKTOP_PNG)).ok()?;
    validate_png_bytes(&bytes).ok()?;
    Some(format!("data:image/png;base64,{}", BASE64.encode(bytes)))
}

fn resolve_active_png_bytes(dir: &Path, active: AppIconId, tone: ResolvedThemeTone) -> Vec<u8> {
    match (active, tone) {
        (AppIconId::Default, ResolvedThemeTone::Dark) => PRESET_DEFAULT_DARK_PNG.to_vec(),
        (AppIconId::Default, ResolvedThemeTone::Light) => PRESET_DEFAULT_LIGHT_PNG.to_vec(),
        (AppIconId::Writer, ResolvedThemeTone::Light) => PRESET_WRITER_LIGHT_PNG.to_vec(),
        (AppIconId::Writer, ResolvedThemeTone::Dark) => PRESET_WRITER_DARK_PNG.to_vec(),
        (AppIconId::Legacy, ResolvedThemeTone::Light) => PRESET_LEGACY_LIGHT_PNG.to_vec(),
        (AppIconId::Legacy, ResolvedThemeTone::Dark) => PRESET_LEGACY_DARK_PNG.to_vec(),
        (AppIconId::Custom, _) => fs::read(custom_png_path(dir))
            .or_else(|_| fs::read(dir.join(CUSTOM_DESKTOP_PNG)))
            .unwrap_or_else(|_| PRESET_DEFAULT_DARK_PNG.to_vec()),
    }
}

#[cfg(target_os = "windows")]
fn resolve_active_ico_bytes(dir: &Path, active: AppIconId, tone: ResolvedThemeTone) -> Vec<u8> {
    match (active, tone) {
        (AppIconId::Default, ResolvedThemeTone::Dark) => PRESET_DEFAULT_DARK_ICO.to_vec(),
        (AppIconId::Default, ResolvedThemeTone::Light) => PRESET_DEFAULT_LIGHT_ICO.to_vec(),
        (AppIconId::Writer, ResolvedThemeTone::Light) => PRESET_WRITER_LIGHT_ICO.to_vec(),
        (AppIconId::Writer, ResolvedThemeTone::Dark) => PRESET_WRITER_DARK_ICO.to_vec(),
        (AppIconId::Legacy, ResolvedThemeTone::Light) => PRESET_LEGACY_LIGHT_ICO.to_vec(),
        (AppIconId::Legacy, ResolvedThemeTone::Dark) => PRESET_LEGACY_DARK_ICO.to_vec(),
        (AppIconId::Custom, _) => {
            fs::read(dir.join(CUSTOM_ICO)).unwrap_or_else(|_| PRESET_DEFAULT_DARK_ICO.to_vec())
        }
    }
}

#[cfg(target_os = "macos")]
fn apply_macos_dock_icon_on_main_thread(png_bytes: &[u8]) {
    use objc2::{AllocAnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::NSData;

    let marker = unsafe { MainThreadMarker::new_unchecked() };
    let application = NSApplication::sharedApplication(marker);
    let data = NSData::with_bytes(png_bytes);
    if let Some(icon) = NSImage::initWithData(NSImage::alloc(), &data) {
        unsafe { application.setApplicationIconImage(Some(&icon)) };
    }
}

#[cfg(any(target_os = "windows", target_os = "linux", test))]
pub(crate) fn cache_bust_tag(active: AppIconId, tone: ResolvedThemeTone, bytes: &[u8]) -> String {
    let kind = match active {
        AppIconId::Default => "default",
        AppIconId::Writer => "writer",
        AppIconId::Legacy => "legacy",
        AppIconId::Custom => "custom",
    };
    let tone_str = match tone {
        ResolvedThemeTone::Light => "light",
        ResolvedThemeTone::Dark => "dark",
    };
    let hash = Sha256::digest(bytes);
    let short = hex::encode(&hash[..4]);
    format!("{kind}-{tone_str}-{short}")
}

#[cfg(any(target_os = "windows", target_os = "linux", test))]
fn cleanup_prefixed_files(dir: &Path, prefix: &str, suffix: &str, keep_name: Option<&str>) -> bool {
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    let mut removed = false;
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        if name_str.starts_with(prefix) && name_str.ends_with(suffix) && keep_name != Some(name_str)
        {
            removed |= fs::remove_file(entry.path()).is_ok();
        }
    }
    removed
}

#[cfg(target_os = "macos")]
fn apply_macos_bundle_icon_at_path_on_main_thread(
    bundle_path: &str,
    active: AppIconId,
    tone: ResolvedThemeTone,
    png_bytes: &[u8],
    notify_launch_services: bool,
) -> AppIconPersistenceStatus {
    if !bundle_path.ends_with(".app") {
        return AppIconPersistenceStatus::RuntimeOnly;
    }

    use objc2::AllocAnyThread;
    use objc2_app_kit::{NSImage, NSWorkspace, NSWorkspaceIconCreationOptions};
    use objc2_foundation::{NSData, NSString};

    let ns_path = NSString::from_str(bundle_path);
    let workspace = NSWorkspace::sharedWorkspace();
    let ok = if is_native_bundle_default(active, tone) {
        workspace.setIcon_forFile_options(None, &ns_path, NSWorkspaceIconCreationOptions::empty())
    } else {
        let data = NSData::with_bytes(png_bytes);
        match NSImage::initWithData(NSImage::alloc(), &data) {
            Some(icon) => workspace.setIcon_forFile_options(
                Some(&icon),
                &ns_path,
                NSWorkspaceIconCreationOptions::empty(),
            ),
            None => false,
        }
    };

    if !ok {
        return AppIconPersistenceStatus::PermissionDenied;
    }

    // Touch the `.app` directory and re-register with LaunchServices in the background
    // so Finder, Spotlight, and the closed Dock pick up the updated bundle icon.
    if notify_launch_services {
        let path_owned = bundle_path.to_string();
        std::thread::spawn(move || {
            let _ = std::process::Command::new("/usr/bin/touch")
                .arg(&path_owned)
                .status();
            let lsregister = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
            if Path::new(lsregister).is_file() {
                let _ = std::process::Command::new(lsregister)
                    .args(["-f", &path_owned])
                    .status();
            }
        });
    }

    AppIconPersistenceStatus::Applied
}

#[cfg(target_os = "macos")]
fn apply_macos_persistent_bundle_icon_on_main_thread(
    active: AppIconId,
    tone: ResolvedThemeTone,
    png_bytes: &[u8],
    isolated: bool,
) -> AppIconPersistenceStatus {
    if isolated {
        return AppIconPersistenceStatus::SkippedIsolated;
    }

    use objc2_foundation::NSBundle;
    let bundle_path = NSBundle::mainBundle().bundlePath().to_string();
    apply_macos_bundle_icon_at_path_on_main_thread(&bundle_path, active, tone, png_bytes, true)
}

#[cfg(target_os = "windows")]
fn known_folder_path(folder_id: &windows_core::GUID) -> Option<PathBuf> {
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::UI::Shell::{SHGetKnownFolderPath, KF_FLAG_DEFAULT};

    unsafe {
        let raw = SHGetKnownFolderPath(folder_id, KF_FLAG_DEFAULT, None).ok()?;
        let path_str = raw.to_string().ok();
        CoTaskMemFree(Some(raw.0.cast()));
        path_str.map(PathBuf::from)
    }
}

#[cfg(target_os = "windows")]
fn update_windows_shortcut_icon(lnk_path: &Path, expected_exe: &Path, icon_target: &Path) -> bool {
    use windows::Win32::System::Com::{
        CoCreateInstance, IPersistFile, CLSCTX_INPROC_SERVER, STGM_READWRITE,
    };
    use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};
    use windows_core::{Interface, HSTRING};

    unsafe {
        let Ok(link) = CoCreateInstance::<_, IShellLinkW>(&ShellLink, None, CLSCTX_INPROC_SERVER)
        else {
            return false;
        };
        let Ok(persist) = link.cast::<IPersistFile>() else {
            return false;
        };
        let lnk_hstr = HSTRING::from(lnk_path.as_os_str());
        if persist.Load(&lnk_hstr, STGM_READWRITE).is_err() {
            return false;
        }

        let mut buf = [0u16; 1024];
        if link.GetPath(&mut buf, std::ptr::null_mut(), 0).is_err() {
            return false;
        }
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        let target = PathBuf::from(String::from_utf16_lossy(&buf[..len]));
        let target_norm = fs::canonicalize(&target).unwrap_or(target);
        let exe_norm =
            fs::canonicalize(expected_exe).unwrap_or_else(|_| expected_exe.to_path_buf());
        if !target_norm
            .to_string_lossy()
            .eq_ignore_ascii_case(&exe_norm.to_string_lossy())
        {
            return false;
        }

        let icon_hstr = HSTRING::from(icon_target.as_os_str());
        if link.SetIconLocation(&icon_hstr, 0).is_err() {
            return false;
        }
        persist.Save(&lnk_hstr, true).is_ok()
    }
}

#[cfg(target_os = "windows")]
fn apply_windows_persistent_shortcuts(
    dir: &Path,
    active: AppIconId,
    tone: ResolvedThemeTone,
    isolated: bool,
) -> AppIconPersistenceStatus {
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::{
        FOLDERID_CommonPrograms, FOLDERID_Desktop, FOLDERID_Programs, FOLDERID_PublicDesktop,
        SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST,
    };

    if isolated {
        return AppIconPersistenceStatus::SkippedIsolated;
    }
    let Ok(exe_path) = std::env::current_exe() else {
        return AppIconPersistenceStatus::RuntimeOnly;
    };

    let ico_bytes = resolve_active_ico_bytes(dir, active, tone);
    let ico_name = format!("active-{}.ico", cache_bust_tag(active, tone, &ico_bytes));
    let ico_path = dir.join(&ico_name);
    if write_atomic(&ico_path, &ico_bytes).is_err() {
        return AppIconPersistenceStatus::PermissionDenied;
    }
    cleanup_prefixed_files(dir, "active-", ".ico", Some(&ico_name));

    let icon_target = if is_native_bundle_default(active, tone) {
        exe_path.as_path()
    } else {
        ico_path.as_path()
    };

    struct ComGuard(bool);
    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    let _com = ComGuard(hr.is_ok());

    let dirs: Vec<PathBuf> = [
        FOLDERID_Desktop,
        FOLDERID_Programs,
        FOLDERID_PublicDesktop,
        FOLDERID_CommonPrograms,
    ]
    .iter()
    .filter_map(known_folder_path)
    .collect();

    let mut updated = 0u32;
    for folder in dirs {
        for entry in walkdir::WalkDir::new(folder)
            .max_depth(3)
            .into_iter()
            .flatten()
        {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let lower = name.to_ascii_lowercase();
            if lower.starts_with("amby")
                && lower.ends_with(".lnk")
                && update_windows_shortcut_icon(path, &exe_path, icon_target)
            {
                updated += 1;
            }
        }
    }

    if updated > 0 {
        unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None) };
        AppIconPersistenceStatus::Applied
    } else {
        AppIconPersistenceStatus::RuntimeOnly
    }
}

/// Per the XDG Base Directory Specification, ignore empty or relative `XDG_DATA_HOME`
/// values and fall back to `$HOME/.local/share`.
#[cfg(target_os = "linux")]
fn linux_data_home(
    xdg_data_home: Option<&std::ffi::OsStr>,
    home: Option<&std::ffi::OsStr>,
) -> Option<PathBuf> {
    let absolute_dir = |value: &std::ffi::OsStr| {
        let path = PathBuf::from(value);
        (!value.is_empty() && path.is_absolute()).then_some(path)
    };
    xdg_data_home.and_then(absolute_dir).or_else(|| {
        home.and_then(absolute_dir)
            .map(|h| h.join(".local").join("share"))
    })
}

#[cfg(target_os = "linux")]
fn refresh_linux_desktop_caches(data_home: &Path, icons: bool, applications: bool) {
    if icons {
        let _ = std::process::Command::new("gtk-update-icon-cache")
            .args(["-f", "-t"])
            .arg(data_home.join("icons").join("hicolor"))
            .status();
    }
    if applications {
        let _ = std::process::Command::new("update-desktop-database")
            .arg(data_home.join("applications"))
            .status();
    }
}

#[cfg(target_os = "linux")]
fn apply_linux_persistent_desktop_entry(
    active: AppIconId,
    tone: ResolvedThemeTone,
    png_bytes: &[u8],
    isolated: bool,
) -> AppIconPersistenceStatus {
    if isolated {
        return AppIconPersistenceStatus::SkippedIsolated;
    }
    if std::env::var_os("FLATPAK_ID").is_some() || std::env::var_os("SNAP").is_some() {
        return AppIconPersistenceStatus::RuntimeOnly;
    }

    let Some(data_home) = linux_data_home(
        std::env::var_os("XDG_DATA_HOME").as_deref(),
        std::env::var_os("HOME").as_deref(),
    ) else {
        return AppIconPersistenceStatus::RuntimeOnly;
    };

    let system_dirs = [
        PathBuf::from("/usr/share/applications"),
        PathBuf::from("/usr/local/share/applications"),
    ];
    if is_native_bundle_default(active, tone) {
        let outcome = desktop_entry::reset_with_changes(&data_home, &system_dirs);
        if outcome.status == AppIconPersistenceStatus::Applied {
            refresh_linux_desktop_caches(
                &data_home,
                outcome.icons_changed,
                outcome.desktop_changed,
            );
        }
        return outcome.status;
    }
    let icon_stem = format!(
        "amby-notes-icon-{}",
        cache_bust_tag(active, tone, png_bytes)
    );
    let status = desktop_entry::apply(&data_home, &system_dirs, &icon_stem, png_bytes);
    if status != AppIconPersistenceStatus::Applied {
        return status;
    }

    refresh_linux_desktop_caches(&data_home, true, true);

    status
}

#[cfg(desktop)]
fn apply_runtime_icon(app: &tauri::AppHandle, png_bytes: Vec<u8>) {
    #[cfg(target_os = "macos")]
    {
        let _ = app.run_on_main_thread(move || {
            apply_macos_dock_icon_on_main_thread(&png_bytes);
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        if let Ok(icon) = tauri::image::Image::from_bytes(&png_bytes) {
            for window in app.webview_windows().values() {
                let _ = window.set_icon(icon.clone());
            }
        }
    }
}

#[cfg(desktop)]
fn apply_persistent_icon(
    #[allow(unused_variables)] app: &tauri::AppHandle,
    #[allow(unused_variables)] dir: &Path,
    #[allow(unused_variables)] active: AppIconId,
    #[allow(unused_variables)] tone: ResolvedThemeTone,
    #[allow(unused_variables)] png_bytes: &[u8],
    isolated: bool,
    #[allow(unused_variables)] already_on_main_thread: bool,
) -> AppIconPersistenceStatus {
    #[cfg(target_os = "macos")]
    {
        if already_on_main_thread {
            return apply_macos_persistent_bundle_icon_on_main_thread(
                active, tone, png_bytes, isolated,
            );
        }
        let bytes_owned = png_bytes.to_vec();
        let (tx, rx) = mpsc::channel();
        if app
            .run_on_main_thread(move || {
                let status = apply_macos_persistent_bundle_icon_on_main_thread(
                    active,
                    tone,
                    &bytes_owned,
                    isolated,
                );
                let _ = tx.send(status);
            })
            .is_err()
        {
            return AppIconPersistenceStatus::RuntimeOnly;
        }
        rx.recv().unwrap_or(AppIconPersistenceStatus::RuntimeOnly)
    }
    #[cfg(target_os = "windows")]
    {
        apply_windows_persistent_shortcuts(dir, active, tone, isolated)
    }
    #[cfg(target_os = "linux")]
    {
        apply_linux_persistent_desktop_entry(active, tone, png_bytes, isolated)
    }
}

#[cfg(not(desktop))]
fn apply_runtime_icon(_app: &tauri::AppHandle, _png_bytes: Vec<u8>) {}

#[cfg(not(desktop))]
fn apply_persistent_icon(
    _app: &tauri::AppHandle,
    _dir: &Path,
    _active: AppIconId,
    _tone: ResolvedThemeTone,
    _png_bytes: &[u8],
    _isolated: bool,
    _already_on_main_thread: bool,
) -> AppIconPersistenceStatus {
    AppIconPersistenceStatus::Unsupported
}

/// Applies the saved app icon on desktop startup (called from `lib.rs` `setup()`).
pub fn apply_saved_icon_on_startup(app: &tauri::AppHandle) {
    let Ok((root, isolated)) = app_data::app_root_with_isolation(app) else {
        #[cfg(target_os = "macos")]
        apply_macos_dock_icon_on_main_thread(PRESET_DEFAULT_DARK_PNG);
        return;
    };

    let dir = icon_dir(&root);
    let mut config = read_config(&dir);
    let active = if config.active == AppIconId::Custom && !has_custom_icon(&dir) {
        AppIconId::Default
    } else {
        config.active
    };
    let tone = resolve_tone(config.appearance, config.last_theme_tone);
    let png_bytes = resolve_active_png_bytes(&dir, active, tone);

    #[cfg(target_os = "macos")]
    apply_macos_dock_icon_on_main_thread(&png_bytes);
    #[cfg(all(desktop, not(target_os = "macos")))]
    apply_runtime_icon(app, png_bytes.clone());

    let current_version = app.package_info().version.to_string();
    if !is_native_bundle_default(active, tone)
        && config.applied_version.as_deref() != Some(&current_version)
    {
        let status = apply_persistent_icon(app, &dir, active, tone, &png_bytes, isolated, true);
        if status == AppIconPersistenceStatus::Applied {
            config.applied_version = Some(current_version);
            let _ = write_config(&dir, &config);
        }
    }
}

/// Applies the active icon to a newly created secondary window on Windows/Linux.
#[cfg(all(desktop, not(target_os = "macos")))]
pub fn apply_saved_icon_to_window<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    window: &tauri::WebviewWindow<R>,
) {
    let Ok((root, _)) = app_data::app_root_with_isolation(app) else {
        return;
    };
    let dir = icon_dir(&root);
    let config = read_config(&dir);
    let tone = resolve_tone(config.appearance, config.last_theme_tone);
    if is_native_bundle_default(config.active, tone) {
        return;
    }
    let png_bytes = resolve_active_png_bytes(&dir, config.active, tone);
    if let Ok(icon) = tauri::image::Image::from_bytes(&png_bytes) {
        let _ = window.set_icon(icon);
    }
}

pub fn get_state(app: &tauri::AppHandle) -> Result<AppIconState, String> {
    let (root, isolated) = app_data::app_root_with_isolation(app)?;
    let dir = icon_dir(&root);
    let config = read_config(&dir);
    let has_custom = has_custom_icon(&dir);
    let active = if config.active == AppIconId::Custom && !has_custom {
        AppIconId::Default
    } else {
        config.active
    };
    let effective_tone = resolve_tone(config.appearance, config.last_theme_tone);

    let persistence = if cfg!(not(desktop)) {
        AppIconPersistenceStatus::Unsupported
    } else if isolated {
        AppIconPersistenceStatus::SkippedIsolated
    } else if config.applied_version.is_some() {
        AppIconPersistenceStatus::Applied
    } else {
        AppIconPersistenceStatus::RuntimeOnly
    };

    Ok(AppIconState {
        active,
        appearance: config.appearance,
        effective_tone,
        has_custom,
        custom_preview_data_url: custom_preview_data_url(&dir),
        persistence,
    })
}

pub fn set_icon(
    app: &tauri::AppHandle,
    icon_id: AppIconId,
    appearance: AppIconAppearance,
) -> Result<AppIconState, String> {
    let (root, isolated) = app_data::app_root_with_isolation(app)?;
    let dir = icon_dir(&root);
    let has_custom = has_custom_icon(&dir);
    if icon_id == AppIconId::Custom && !has_custom {
        return Err("customAppIconMissing".into());
    }

    let previous = read_config(&dir);
    let effective_tone = resolve_tone(appearance, previous.last_theme_tone);
    let png_bytes = resolve_active_png_bytes(&dir, icon_id, effective_tone);
    apply_runtime_icon(app, png_bytes.clone());
    let persistence = apply_persistent_icon(
        app,
        &dir,
        icon_id,
        effective_tone,
        &png_bytes,
        isolated,
        false,
    );

    let config = StoredAppIconConfig {
        active: icon_id,
        appearance,
        last_theme_tone: previous.last_theme_tone,
        applied_version: (persistence == AppIconPersistenceStatus::Applied)
            .then(|| app.package_info().version.to_string()),
    };
    write_config(&dir, &config)?;

    Ok(AppIconState {
        active: icon_id,
        appearance,
        effective_tone,
        has_custom,
        custom_preview_data_url: custom_preview_data_url(&dir),
        persistence,
    })
}

pub fn sync_theme(app: &tauri::AppHandle, tone: ResolvedThemeTone) -> Result<AppIconState, String> {
    let (root, isolated) = app_data::app_root_with_isolation(app)?;
    let dir = icon_dir(&root);
    let mut config = read_config(&dir);
    let has_custom = has_custom_icon(&dir);
    let active = if config.active == AppIconId::Custom && !has_custom {
        AppIconId::Default
    } else {
        config.active
    };

    let prev_tone = resolve_tone(config.appearance, config.last_theme_tone);
    let changed_stored = config.last_theme_tone != tone;
    config.last_theme_tone = tone;
    let next_tone = resolve_tone(config.appearance, config.last_theme_tone);

    let persistence = if config.appearance == AppIconAppearance::Auto
        && active != AppIconId::Custom
        && prev_tone != next_tone
    {
        let png_bytes = resolve_active_png_bytes(&dir, active, next_tone);
        apply_runtime_icon(app, png_bytes.clone());
        let p = apply_persistent_icon(app, &dir, active, next_tone, &png_bytes, isolated, false);
        config.applied_version = (p == AppIconPersistenceStatus::Applied)
            .then(|| app.package_info().version.to_string());
        write_config(&dir, &config)?;
        p
    } else {
        if changed_stored {
            write_config(&dir, &config)?;
        }
        if cfg!(not(desktop)) {
            AppIconPersistenceStatus::Unsupported
        } else if isolated {
            AppIconPersistenceStatus::SkippedIsolated
        } else if config.applied_version.is_some() {
            AppIconPersistenceStatus::Applied
        } else {
            AppIconPersistenceStatus::RuntimeOnly
        }
    };

    Ok(AppIconState {
        active,
        appearance: config.appearance,
        effective_tone: next_tone,
        has_custom,
        custom_preview_data_url: custom_preview_data_url(&dir),
        persistence,
    })
}

pub fn set_custom_icon(
    app: &tauri::AppHandle,
    desktop_png_bytes: Vec<u8>,
    macos_png_bytes: Vec<u8>,
) -> Result<AppIconState, String> {
    let (w, h) = validate_png_bytes(&desktop_png_bytes)?;
    validate_png_bytes(&macos_png_bytes)?;

    let (root, isolated) = app_data::app_root_with_isolation(app)?;
    let dir = icon_dir(&root);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    write_atomic(&dir.join(CUSTOM_DESKTOP_PNG), &desktop_png_bytes)?;
    write_atomic(&dir.join(CUSTOM_MACOS_PNG), &macos_png_bytes)?;
    let ico_bytes = wrap_png_as_ico(&desktop_png_bytes, w, h);
    write_atomic(&dir.join(CUSTOM_ICO), &ico_bytes)?;

    let previous = read_config(&dir);
    let effective_tone = resolve_tone(previous.appearance, previous.last_theme_tone);
    let active_png = resolve_active_png_bytes(&dir, AppIconId::Custom, effective_tone);
    apply_runtime_icon(app, active_png.clone());
    let persistence = apply_persistent_icon(
        app,
        &dir,
        AppIconId::Custom,
        effective_tone,
        &active_png,
        isolated,
        false,
    );

    let config = StoredAppIconConfig {
        active: AppIconId::Custom,
        appearance: previous.appearance,
        last_theme_tone: previous.last_theme_tone,
        applied_version: (persistence == AppIconPersistenceStatus::Applied)
            .then(|| app.package_info().version.to_string()),
    };
    write_config(&dir, &config)?;

    Ok(AppIconState {
        active: AppIconId::Custom,
        appearance: previous.appearance,
        effective_tone,
        has_custom: true,
        custom_preview_data_url: custom_preview_data_url(&dir),
        persistence,
    })
}

pub fn clear_custom_icon(app: &tauri::AppHandle) -> Result<AppIconState, String> {
    let (root, isolated) = app_data::app_root_with_isolation(app)?;
    let dir = icon_dir(&root);
    let _ = fs::remove_file(dir.join(CUSTOM_DESKTOP_PNG));
    let _ = fs::remove_file(dir.join(CUSTOM_MACOS_PNG));
    let _ = fs::remove_file(dir.join(CUSTOM_ICO));

    let config = read_config(&dir);
    let next_active = if config.active == AppIconId::Custom {
        AppIconId::Default
    } else {
        config.active
    };
    let effective_tone = resolve_tone(config.appearance, config.last_theme_tone);

    let png_bytes = resolve_active_png_bytes(&dir, next_active, effective_tone);
    apply_runtime_icon(app, png_bytes.clone());
    let persistence = apply_persistent_icon(
        app,
        &dir,
        next_active,
        effective_tone,
        &png_bytes,
        isolated,
        false,
    );

    let next_config = StoredAppIconConfig {
        active: next_active,
        appearance: config.appearance,
        last_theme_tone: config.last_theme_tone,
        applied_version: (persistence == AppIconPersistenceStatus::Applied)
            .then(|| app.package_info().version.to_string()),
    };
    write_config(&dir, &next_config)?;

    Ok(AppIconState {
        active: next_active,
        appearance: config.appearance,
        effective_tone,
        has_custom: false,
        custom_preview_data_url: None,
        persistence,
    })
}

#[cfg(test)]
mod tests {
    use super::{
        cache_bust_tag, is_native_bundle_default, read_config, resolve_tone, validate_png_bytes,
        wrap_png_as_ico, AppIconAppearance, AppIconId, ResolvedThemeTone, StoredAppIconConfig,
        CONFIG_FILE, PRESET_DEFAULT_DARK_PNG, PRESET_DEFAULT_LIGHT_PNG, PRESET_LEGACY_DARK_PNG,
        PRESET_LEGACY_LIGHT_PNG, PRESET_WRITER_DARK_PNG, PRESET_WRITER_LIGHT_PNG,
    };

    #[test]
    fn cache_bust_tag_changes_when_icon_or_bytes_change() {
        let a = cache_bust_tag(
            AppIconId::Writer,
            ResolvedThemeTone::Dark,
            PRESET_WRITER_DARK_PNG,
        );
        let b = cache_bust_tag(
            AppIconId::Writer,
            ResolvedThemeTone::Light,
            PRESET_WRITER_LIGHT_PNG,
        );
        assert!(a.starts_with("writer-dark-"));
        assert!(b.starts_with("writer-light-"));
        assert_ne!(a, b);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_bundle_icon_sets_and_clears_custom_icon_resource() {
        use super::{apply_macos_bundle_icon_at_path_on_main_thread, AppIconPersistenceStatus};

        let tmp = tempfile::tempdir().unwrap();
        let app_bundle = tmp.path().join("AmbyTest.app");
        std::fs::create_dir_all(&app_bundle).unwrap();
        let bundle_str = app_bundle.to_str().unwrap();

        let status = apply_macos_bundle_icon_at_path_on_main_thread(
            bundle_str,
            AppIconId::Writer,
            ResolvedThemeTone::Dark,
            PRESET_WRITER_DARK_PNG,
            false,
        );
        assert_eq!(status, AppIconPersistenceStatus::Applied);
        assert!(app_bundle.join("Icon\r").exists());

        let reset = apply_macos_bundle_icon_at_path_on_main_thread(
            bundle_str,
            AppIconId::Default,
            ResolvedThemeTone::Dark,
            PRESET_DEFAULT_DARK_PNG,
            false,
        );
        assert_eq!(reset, AppIconPersistenceStatus::Applied);
        assert!(!app_bundle.join("Icon\r").exists());
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn default_mac_tiles_have_no_internal_transparency_that_triggers_a_second_frame() {
        for bytes in [PRESET_DEFAULT_DARK_PNG, PRESET_DEFAULT_LIGHT_PNG] {
            let icon = tauri::image::Image::from_bytes(bytes).unwrap();
            let edge = icon.width() as usize;
            let alpha = |x: usize, y: usize| icon.rgba()[(y * edge + x) * 4 + 3];
            assert_eq!(alpha(0, 0), 0);
            // Stay inside the rounded corners while crossing the gills, eye and neck.
            for y in edge / 5..edge * 4 / 5 {
                for x in edge / 5..edge * 4 / 5 {
                    assert_eq!(alpha(x, y), 255, "gap at ({x}, {y})");
                }
            }
        }
    }

    #[test]
    fn validates_all_six_embedded_preset_pngs() {
        for bytes in [
            PRESET_DEFAULT_DARK_PNG,
            PRESET_DEFAULT_LIGHT_PNG,
            PRESET_WRITER_LIGHT_PNG,
            PRESET_WRITER_DARK_PNG,
            PRESET_LEGACY_LIGHT_PNG,
            PRESET_LEGACY_DARK_PNG,
        ] {
            let (w, h) = validate_png_bytes(bytes).unwrap();
            assert_eq!((w, h), (512, 512));
        }
    }

    #[test]
    fn the_icon_follows_the_theme_only_after_the_user_chose_auto() {
        let dir = tempfile::tempdir().unwrap();
        let tone = |config: &StoredAppIconConfig| {
            resolve_tone(config.appearance, ResolvedThemeTone::Light)
        };

        assert_eq!(tone(&read_config(dir.path())), ResolvedThemeTone::Dark);

        std::fs::write(
            dir.path().join(CONFIG_FILE),
            r#"{"active":"default","lastThemeTone":"light"}"#,
        )
        .unwrap();
        let untouched = read_config(dir.path());
        assert!(is_native_bundle_default(untouched.active, tone(&untouched)));

        std::fs::write(dir.path().join(CONFIG_FILE), r#"{"appearance":"auto"}"#).unwrap();
        assert_eq!(tone(&read_config(dir.path())), ResolvedThemeTone::Light);
    }

    #[test]
    fn a_stored_minimal_icon_becomes_the_default_and_keeps_its_appearance() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(CONFIG_FILE);
        std::fs::write(&path, r#"{"active":"minimal","appearance":"light"}"#).unwrap();
        let config = read_config(dir.path());
        assert_eq!(config.active, AppIconId::Default);
        assert_eq!(config.appearance, AppIconAppearance::Light);

        std::fs::write(&path, r#"{"active":"legacy"}"#).unwrap();
        assert_eq!(read_config(dir.path()).active, AppIconId::Legacy);
    }

    #[test]
    fn resolves_auto_light_and_dark_tones() {
        assert_eq!(
            resolve_tone(AppIconAppearance::Auto, ResolvedThemeTone::Light),
            ResolvedThemeTone::Light
        );
        assert_eq!(
            resolve_tone(AppIconAppearance::Auto, ResolvedThemeTone::Dark),
            ResolvedThemeTone::Dark
        );
        assert_eq!(
            resolve_tone(AppIconAppearance::Light, ResolvedThemeTone::Dark),
            ResolvedThemeTone::Light
        );
        assert_eq!(
            resolve_tone(AppIconAppearance::Dark, ResolvedThemeTone::Light),
            ResolvedThemeTone::Dark
        );
    }

    #[test]
    fn rejects_non_png_and_oversized_dimensions() {
        assert_eq!(
            validate_png_bytes(b"not a png").unwrap_err(),
            "invalidAppIconFormat"
        );
        assert_eq!(validate_png_bytes(&[]).unwrap_err(), "invalidAppIconSize");

        let mut bad_dims = PRESET_DEFAULT_DARK_PNG[0..24].to_vec();
        bad_dims[16..20].copy_from_slice(&4096u32.to_be_bytes());
        assert_eq!(
            validate_png_bytes(&bad_dims).unwrap_err(),
            "invalidAppIconDimensions"
        );
    }

    #[test]
    fn wraps_png_into_valid_single_entry_ico() {
        let ico = wrap_png_as_ico(PRESET_DEFAULT_DARK_PNG, 512, 512);
        assert_eq!(&ico[0..6], &[0, 0, 1, 0, 1, 0]);
        assert_eq!(ico[6], 0);
        assert_eq!(ico[7], 0);
        let size = u32::from_le_bytes([ico[14], ico[15], ico[16], ico[17]]) as usize;
        assert_eq!(size, PRESET_DEFAULT_DARK_PNG.len());
        assert_eq!(&ico[22..], PRESET_DEFAULT_DARK_PNG);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_data_home_ignores_empty_and_relative_values() {
        use super::linux_data_home;
        use std::ffi::OsStr;
        use std::path::PathBuf;

        let home = Some(OsStr::new("/home/tester"));
        let fallback = Some(PathBuf::from("/home/tester/.local/share"));

        assert_eq!(linux_data_home(None, home), fallback);
        assert_eq!(linux_data_home(Some(OsStr::new("")), home), fallback);
        assert_eq!(
            linux_data_home(Some(OsStr::new("relative/xdg")), home),
            fallback
        );
        assert_eq!(
            linux_data_home(Some(OsStr::new("/custom/data")), home),
            Some(PathBuf::from("/custom/data"))
        );
        assert_eq!(linux_data_home(Some(OsStr::new("")), None), None);
        assert_eq!(
            linux_data_home(Some(OsStr::new("")), Some(OsStr::new(""))),
            None
        );
        assert_eq!(
            linux_data_home(None, Some(OsStr::new("relative/home"))),
            None
        );
    }
}
