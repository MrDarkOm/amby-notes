//! Tiered settings storage commands.
//!
//! Two roots, both fail-closed via `paths::confine_rel`:
//! - **Global** `{local_data_dir}/Amby/` — workspace list, last opened, global
//!   settings. Survives across all vaults and machines-per-user.
//! - **Per-vault** `{vault}/.amby/` — workspace settings, session memory and
//!   per-note block sidecars (`blocks/<id>.json`). Travels with the vault folder.
//!
//! These wrap `std::fs` directly (no JS fs-plugin capability needed). The webview
//! only ever supplies a relative file name; absolute paths and `..` are rejected.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

static APP_DATA_WRITE_LOCK: Mutex<()> = Mutex::new(());

pub(crate) fn lock_app_data_writes() -> Result<MutexGuard<'static, ()>, String> {
    APP_DATA_WRITE_LOCK
        .lock()
        .map_err(|_| "appDataLockFailed".into())
}

pub(crate) fn try_lock_app_data_writes() -> Result<Option<MutexGuard<'static, ()>>, String> {
    match APP_DATA_WRITE_LOCK.try_lock() {
        Ok(guard) => Ok(Some(guard)),
        Err(std::sync::TryLockError::WouldBlock) => Ok(None),
        Err(std::sync::TryLockError::Poisoned(_)) => Err("appDataLockFailed".into()),
    }
}

use tauri::Manager;

use crate::frontmatter;
#[cfg(test)]
use crate::lock_util::LockExt;
use crate::paths;
use crate::storage_error::{StorageError, StorageErrorCode};
use crate::vault_context::{NoVaultOpen, VaultContext};

/// Root of the global app-data area: `{local_data_dir}/Amby/notes`. Created if missing.
pub fn app_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app_root_with_isolation(app).map(|(root, _)| root)
}

/// Resolve the path and its isolation together so callers cannot disagree about the profile.
pub(crate) fn app_root_with_isolation<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> Result<(PathBuf, bool), String> {
    #[cfg(feature = "native-contract")]
    let override_root = Some(
        app.try_state::<crate::native_contract::NativeAppDataRoot>()
            .ok_or("Native harness requires isolated app data")?
            .0
            .clone(),
    );
    #[cfg(not(feature = "native-contract"))]
    let override_root = debug_app_data_override(
        std::env::var_os("AMBY_APP_DATA_DIR"),
        cfg!(debug_assertions),
    );

    resolve_app_root(override_root, || {
        Ok(app
            .path()
            .local_data_dir()
            .map_err(|e| e.to_string())?
            .join("Amby")
            .join("notes"))
    })
}

fn resolve_app_root(
    override_root: Option<PathBuf>,
    default_root: impl FnOnce() -> Result<PathBuf, String>,
) -> Result<(PathBuf, bool), String> {
    let (root, isolated) = match override_root {
        Some(root) => (root, true),
        None => (default_root()?, false),
    };
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    Ok((root, isolated))
}

/// A debug build can redirect its app data via the CLI's variable. Release builds ignore it.
#[cfg(any(not(feature = "native-contract"), test))]
fn debug_app_data_override(path: Option<std::ffi::OsString>, debug: bool) -> Option<PathBuf> {
    if !debug {
        return None;
    }
    path.map(PathBuf::from).filter(|path| path.is_absolute())
}

/// Root of the per-vault metadata area: `{vault}/.amby`. Created if missing.
fn vault_meta_root(context: &VaultContext) -> Result<PathBuf, String> {
    let root = context.root()?.join(".amby");
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    Ok(root)
}

/// Read an opt-in from persisted global settings, failing closed.
pub(crate) fn read_bool_pref(root: &Path, key: &str) -> bool {
    let Ok(raw) = fs::read_to_string(root.join("settings.json")) else {
        return false;
    };
    bool_pref(&raw, key)
}

fn bool_pref(raw: &str, key: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(raw.trim_start_matches('\u{feff}'))
        .ok()
        .and_then(|value| value.get("prefs")?.get(key)?.as_bool())
        == Some(true)
}

pub(crate) use read_bool_pref as plugin_pref;

/// Names the renderer may use in the app-data area. Everything else there (the
/// sign-in files of Codex and Claude, for one) is out of reach of these commands.
/// Keep in step with the constants in `app-config.ts`, `modules/types.ts`,
/// `package-manager/catalog.ts`, `package-manager/registry.ts` and `notices/journal-storage.ts`.
const APP_DATA_FILES: &[&str] = &[
    "workspaces.json",
    "settings.json",
    "ai-connections.json",
    "modules.json",
    "module-catalog.json",
    "plugin-registry-cache.json",
    "plugin-community-registry-cache.json",
    crate::plugin_development::LIST_FILE,
];

/// Names the renderer may use inside `.amby/` (`app-config.ts`, `graph-layout-store.ts`,
/// `preset-migration.ts`). Synchronized icons and favorites have dedicated Rust commands.
const VAULT_META_FILES: &[&str] = &[
    "workspace.json",
    "session.json",
    "graph-layout.json",
    "migrations/preset-own-v1/backup.json",
    "migrations/preset-own-v1/outcome.json",
];

fn is_hex_name(name: &str, len: usize) -> bool {
    name.len() == len
        && name
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// `settings.json.corrupt-1700000000000.json` is the backup the renderer makes
/// of a damaged file; the name it is a backup of comes back.
pub(crate) fn strip_corrupt_backup(rel: &str) -> &str {
    if let Some(head) = rel.strip_suffix(".json") {
        if let Some((name, stamp)) = head.rsplit_once(".corrupt-") {
            if !stamp.is_empty() && stamp.bytes().all(|b| b.is_ascii_digit()) {
                return name;
            }
        }
    }
    rel
}

/// Is `rel` one of the files the renderer keeps in the app-data area?
pub(crate) fn app_data_name_allowed(rel: &str) -> bool {
    let name = strip_corrupt_backup(rel);
    if APP_DATA_FILES.contains(&name) {
        return true;
    }
    // The notice journal of one vault: `notice-journal/<16 hex digits>.json`.
    name.strip_prefix("notice-journal/")
        .and_then(|rest| rest.strip_suffix(".json"))
        .is_some_and(|key| is_hex_name(key, 16))
}

/// Is `rel` one of the files the renderer keeps in `.amby/`?
pub(crate) fn vault_meta_name_allowed(rel: &str) -> bool {
    let name = strip_corrupt_backup(rel);
    if VAULT_META_FILES.contains(&name) {
        return true;
    }
    // A sidecar of a database block: `blocks/<id>.json`, the id being a UUID or
    // `blk-<ms>-<base36>`: letters, digits, `-` and `_`, at most 128 characters.
    name.strip_prefix("blocks/")
        .and_then(|rest| rest.strip_suffix(".json"))
        .is_some_and(|id| {
            !id.is_empty()
                && id.len() <= 128
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        })
}

fn refuse_unknown(allowed: bool) -> Result<(), StorageError> {
    if allowed {
        Ok(())
    } else {
        Err(StorageError::new(
            StorageErrorCode::InvalidPath,
            "appDataNameNotAllowed",
        ))
    }
}

fn read_opt(path: &PathBuf) -> Result<Option<String>, StorageError> {
    match fs::read_to_string(path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(StorageError::from_io(&error)),
    }
}

fn write_all(path: &Path, contents: &str) -> Result<(), StorageError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| StorageError::from_io(&error))?;
    }
    Ok(frontmatter::atomic_write(path, contents)?)
}

#[tauri::command]
#[specta::specta]
pub fn read_app_data(app: tauri::AppHandle, rel: String) -> Result<Option<String>, StorageError> {
    refuse_unknown(app_data_name_allowed(&rel))?;
    let path = paths::confine_rel(&app_root(&app)?, &rel)?;
    read_opt(&path)
}

#[tauri::command]
#[specta::specta]
pub fn write_app_data(
    app: tauri::AppHandle,
    rel: String,
    contents: String,
) -> Result<(), StorageError> {
    // A renderer may read the development list, but only picker-backed commands can write it.
    refuse_unknown(app_data_name_allowed(&rel) && rel != crate::plugin_development::LIST_FILE)?;
    let guard = lock_app_data_writes()?;
    let root = app_root(&app)?;
    let path = paths::confine_rel(&root, &rel)?;
    let file = ai_file(&root, &path)?;
    if let Some(file) = file {
        guard_ai_version(&path, &contents, file)?;
    }
    let settings = matches!(file, Some(AiFile::Settings));
    #[cfg(desktop)]
    let devtools_changed = settings
        && read_bool_pref(&root, crate::devtools::PREF)
            != bool_pref(&contents, crate::devtools::PREF);
    write_all(&path, &contents)?;
    drop(guard);
    #[cfg(desktop)]
    if devtools_changed {
        crate::devtools::refresh_windows(&app);
    }
    if settings {
        crate::plugin_development::refresh_watchers(&app);
    }
    Ok(())
}

/// Compare and publish while holding the same lock as all app-data writers.
#[tauri::command]
#[specta::specta]
pub fn compare_write_app_data(
    app: tauri::AppHandle,
    rel: String,
    expected: Option<String>,
    contents: String,
) -> Result<bool, StorageError> {
    // A renderer may read the development list, but only picker-backed commands can write it.
    refuse_unknown(app_data_name_allowed(&rel) && rel != crate::plugin_development::LIST_FILE)?;
    let guard = lock_app_data_writes()?;
    let root = app_root(&app)?;
    let path = paths::confine_rel(&root, &rel)?;
    if read_opt(&path)? != expected {
        return Ok(false);
    }
    let file = ai_file(&root, &path)?;
    if let Some(file) = file {
        guard_ai_version(&path, &contents, file)?;
    }
    let settings = matches!(file, Some(AiFile::Settings));
    #[cfg(desktop)]
    let devtools_changed = settings
        && expected
            .as_deref()
            .is_some_and(|raw| bool_pref(raw, crate::devtools::PREF))
            != bool_pref(&contents, crate::devtools::PREF);
    write_all(&path, &contents)?;
    drop(guard);
    #[cfg(desktop)]
    if devtools_changed {
        crate::devtools::refresh_windows(&app);
    }
    if settings {
        crate::plugin_development::refresh_watchers(&app);
    }
    Ok(true)
}

/// Which file the version guard is looking at.
#[derive(Clone, Copy)]
enum AiFile {
    /// settings.json, whose `ai` section may still hold a migrated version.
    Settings,
    /// ai-connections.json, which is an AI section of its own.
    Connections,
}

fn ai_file(root: &Path, path: &Path) -> Result<Option<AiFile>, StorageError> {
    if path == paths::confine_rel(root, "settings.json")? {
        Ok(Some(AiFile::Settings))
    } else if path == paths::confine_rel(root, crate::ai::connections::CONNECTIONS)? {
        Ok(Some(AiFile::Connections))
    } else {
        Ok(None)
    }
}

/// Do not let an older renderer overwrite a migrated or future AI section.
fn guard_ai_version(path: &Path, next: &str, file: AiFile) -> Result<(), StorageError> {
    fn version(raw: &str, file: AiFile) -> Option<serde_json::Value> {
        let root: serde_json::Value =
            serde_json::from_str(raw.strip_prefix('\u{feff}').unwrap_or(raw)).ok()?;
        match file {
            AiFile::Settings => root.get("ai")?.get("version").cloned(),
            AiFile::Connections => root.get("version").cloned(),
        }
    }
    let existing = match fs::read_to_string(path) {
        Ok(raw) => Some(raw),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => {
            // The name of the failure goes to the log of the interface, so it stays a bare word.
            return Err(StorageError::new(
                StorageError::from_io(&error).code,
                "settingsUnavailable",
            ));
        }
    };
    if matches!(file, AiFile::Connections) && version(next, file) != Some(1.into()) {
        // The file is only ever a version 1 section, whether or not it exists yet.
        return Err("unsupportedAiVersion".into());
    }
    if let Some(current) = existing.as_deref().and_then(|raw| version(raw, file)) {
        if current != 1 || version(next, file) != Some(current) {
            return Err("unsupportedAiVersion".into());
        }
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn read_vault_meta(
    app: tauri::AppHandle,
    rel: String,
) -> Result<Option<String>, StorageError> {
    crate::commands::blocking_storage(move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        refuse_unknown(vault_meta_name_allowed(&rel))?;
        let path = paths::confine_rel(&vault_meta_root(&context)?, &rel)?;
        read_opt(&path)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn write_vault_meta(
    app: tauri::AppHandle,
    rel: String,
    contents: String,
    expected_generation: Option<u64>,
) -> Result<(), StorageError> {
    crate::commands::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let watcher = app.state::<crate::watcher::WatcherState>();
        write_vault_meta_locked(
            || vault_meta_root(&context),
            || context.generation(),
            expected_generation,
            &rel,
            &contents,
            Some(&watcher),
        )
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn compare_write_workspace_config(
    app: tauri::AppHandle,
    expected: Option<String>,
    contents: String,
    expected_generation: Option<u64>,
) -> Result<bool, StorageError> {
    crate::commands::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let watcher = app.state::<crate::watcher::WatcherState>();
        refuse_stale_generation(|| context.generation(), expected_generation)?;
        let root = context.root()?;
        let path = root.join(".amby/workspace.json");
        let own_write = watcher.self_writes.prepare_write([(
            &path,
            crate::watcher::fingerprint_for_bytes(contents.as_bytes()),
        )]);
        let result = amby_core::vault_tools::modules::compare_write_workspace(
            &root,
            expected.as_deref(),
            &contents,
        );
        if matches!(result, Ok(true)) {
            watcher.self_writes.confirm_prepared_write(&own_write);
        } else {
            watcher.self_writes.cancel_prepared_write(&own_write);
        }
        result.map_err(StorageError::from)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_vault_meta(
    app: tauri::AppHandle,
    rel: String,
    expected_generation: Option<u64>,
) -> Result<(), StorageError> {
    refuse_unknown(vault_meta_name_allowed(&rel))?;
    let expected_generation = expected_generation.ok_or("vaultGenerationConflict")?;
    crate::commands::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        delete_vault_meta_locked(
            || vault_meta_root(&context),
            || context.generation(),
            Some(expected_generation),
            &rel,
        )
    })
    .await
}

/// A write that names the vault generation it was made for is refused when another vault
/// (or the same one, reopened) is active now, so a late save cannot land in the wrong `.amby/`.
/// `None` is for a caller that does not know the vault generation; deletion
/// never accepts it.
fn refuse_stale_generation(
    current: impl FnOnce() -> Result<u64, NoVaultOpen>,
    expected: Option<u64>,
) -> Result<(), StorageError> {
    match expected {
        Some(expected) if current()? != expected => Err("vaultGenerationConflict".into()),
        _ => Ok(()),
    }
}

/// Writes under `mutation_gate`, as every other write into the vault does, and
/// only for the names the renderer really keeps in `.amby/`.
#[cfg(test)]
fn write_vault_meta_under_gate(
    gate: &Mutex<()>,
    root: impl FnOnce() -> Result<PathBuf, String>,
    current_generation: impl FnOnce() -> Result<u64, NoVaultOpen>,
    expected_generation: Option<u64>,
    rel: &str,
    contents: &str,
    watcher: Option<&crate::watcher::WatcherState>,
) -> Result<(), StorageError> {
    refuse_unknown(vault_meta_name_allowed(rel))?;
    let _guard = gate.lock_or_recover();
    write_vault_meta_locked(
        root,
        current_generation,
        expected_generation,
        rel,
        contents,
        watcher,
    )
}

fn write_vault_meta_locked(
    root: impl FnOnce() -> Result<PathBuf, String>,
    current_generation: impl FnOnce() -> Result<u64, NoVaultOpen>,
    expected_generation: Option<u64>,
    rel: &str,
    contents: &str,
    watcher: Option<&crate::watcher::WatcherState>,
) -> Result<(), StorageError> {
    refuse_unknown(vault_meta_name_allowed(rel))?;
    refuse_stale_generation(current_generation, expected_generation)?;
    let path = paths::confine_rel(&root()?, rel)?;
    let Some(watcher) = watcher.filter(|_| rel == "workspace.json") else {
        return write_all(&path, contents);
    };
    let own_write = watcher.self_writes.prepare_write([(
        &path,
        crate::watcher::fingerprint_for_bytes(contents.as_bytes()),
    )]);
    let result = write_all(&path, contents);
    if result.is_ok() {
        watcher.self_writes.confirm_prepared_write(&own_write);
    } else {
        watcher.self_writes.cancel_prepared_write(&own_write);
    }
    result
}

#[cfg(test)]
fn delete_vault_meta_under_gate(
    gate: &Mutex<()>,
    root: impl FnOnce() -> Result<PathBuf, String>,
    current_generation: impl FnOnce() -> Result<u64, NoVaultOpen>,
    expected_generation: Option<u64>,
    rel: &str,
) -> Result<(), StorageError> {
    refuse_unknown(vault_meta_name_allowed(rel))?;
    let expected_generation = expected_generation.ok_or("vaultGenerationConflict")?;
    let _guard = gate.lock_or_recover();
    delete_vault_meta_locked(root, current_generation, Some(expected_generation), rel)
}

fn delete_vault_meta_locked(
    root: impl FnOnce() -> Result<PathBuf, String>,
    current_generation: impl FnOnce() -> Result<u64, NoVaultOpen>,
    expected_generation: Option<u64>,
    rel: &str,
) -> Result<(), StorageError> {
    refuse_unknown(vault_meta_name_allowed(rel))?;
    let expected_generation = expected_generation.ok_or("vaultGenerationConflict")?;
    refuse_stale_generation(current_generation, Some(expected_generation))?;
    let path = paths::confine_rel(&root()?, rel)?;
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(StorageError::from_io(&error)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ulid::Ulid;

    #[test]
    fn device_preferences_require_a_persisted_boolean_opt_in() {
        let root = tempfile::tempdir().unwrap();
        let settings = root.path().join("settings.json");
        assert!(!read_bool_pref(root.path(), "devtools"));
        for raw in [
            "malformed",
            r#"{"prefs":{}}"#,
            r#"{"prefs":{"devtools":false}}"#,
            r#"{"prefs":{"devtools":"true"}}"#,
        ] {
            fs::write(&settings, raw).unwrap();
            assert!(!read_bool_pref(root.path(), "devtools"), "{raw}");
        }
        fs::write(&settings, "\u{feff}{\"prefs\":{\"devtools\":true}}").unwrap();
        assert!(read_bool_pref(root.path(), "devtools"));
    }

    #[test]
    fn only_a_valid_override_marks_the_resolved_root_as_isolated() {
        let dir = temp_test_dir("override");
        let debug_path = dir.join("debug");
        let debug_root = debug_app_data_override(Some(debug_path.clone().into()), true);
        let harness_root = dir.join("harness").join(".app-data");
        for (root, expected_path) in [
            (debug_root, debug_path.clone()),
            (Some(harness_root.clone()), harness_root),
        ] {
            let resolved = resolve_app_root(root, || panic!("override must not use default root"));
            assert_eq!(resolved.unwrap(), (expected_path.clone(), true));
            assert!(expected_path.is_dir());
        }

        let default_path = dir.join("default");
        for (path, debug) in [
            (Some(debug_path.into()), false),
            (Some("relative/path".into()), true),
            (Some("".into()), true),
            (None, true),
        ] {
            let root = debug_app_data_override(path, debug);
            let resolved = resolve_app_root(root, || Ok(default_path.clone())).unwrap();
            assert_eq!(resolved, (default_path.clone(), false));
        }
        fs::remove_dir_all(dir).unwrap();
    }

    fn temp_test_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("amby-appdata-{name}-{}", Ulid::generate()));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn test_write_and_read_app_data() {
        let dir = temp_test_dir("readwrite");
        let file_path = dir.join("test.json");

        assert_eq!(read_opt(&file_path).unwrap(), None);

        write_all(&file_path, "{\"key\":\"value\"}").expect("write");
        assert_eq!(
            read_opt(&file_path).unwrap(),
            Some("{\"key\":\"value\"}".to_string())
        );

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn test_write_creates_intermediate_parent_directories() {
        let dir = temp_test_dir("nested");
        let file_path = dir.join("nested").join("sub").join("config.json");

        write_all(&file_path, "{\"schemaVersion\":1}").expect("write");
        assert_eq!(
            read_opt(&file_path).unwrap(),
            Some("{\"schemaVersion\":1}".to_string())
        );

        let _ = fs::remove_dir_all(dir);
    }
    #[test]
    fn refuses_old_or_future_ai_writes() {
        let dir = temp_test_dir("ai-version");
        let path = dir.join("settings.json");
        fs::write(&path, r#"{"ai":{"version":1}}"#).unwrap();
        assert!(guard_ai_version(&path, r#"{"ai":{"models":[]}}"#, AiFile::Settings).is_err());
        assert!(guard_ai_version(&path, r#"{"ai":{"version":1}}"#, AiFile::Settings).is_ok());
        fs::write(&path, r#"{"ai":{"version":2}}"#).unwrap();
        assert!(guard_ai_version(&path, r#"{"ai":{"version":2}}"#, AiFile::Settings).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn the_connections_file_only_ever_holds_version_one() {
        let dir = temp_test_dir("ai-connections-version");
        let path = dir.join("ai-connections.json");
        // Even before it exists, an older shape or another version is refused.
        assert!(guard_ai_version(&path, r#"{"models":[]}"#, AiFile::Connections).is_err());
        assert!(guard_ai_version(&path, r#"{"version":2}"#, AiFile::Connections).is_err());
        assert!(
            guard_ai_version(&path, r#"{"version":1,"models":[]}"#, AiFile::Connections).is_ok()
        );
        fs::write(&path, r#"{"version":1}"#).unwrap();
        assert!(guard_ai_version(&path, r#"{"models":[]}"#, AiFile::Connections).is_err());
        assert!(guard_ai_version(&path, r#"{"version":1,"x":1}"#, AiFile::Connections).is_ok());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn app_data_names_are_a_closed_list() {
        for rel in [
            "workspaces.json",
            "settings.json",
            "ai-connections.json",
            "modules.json",
            "module-catalog.json",
            "plugin-registry-cache.json",
            "plugin-registry-cache.json.corrupt-1700000000000.json",
            "plugin-development.json",
            "plugin-development.json.corrupt-1700000000000.json",
            "plugin-community-registry-cache.json",
            "plugin-community-registry-cache.json.corrupt-1700000000000.json",
            "settings.json.corrupt-1700000000000.json",
            "notice-journal/0123456789abcdef.json",
        ] {
            assert!(app_data_name_allowed(rel), "{rel} must be allowed");
        }
        for rel in [
            "codex/auth.json",
            "claude/settings.json",
            "../x",
            "/etc/passwd",
            "C:/x.json",
            "notice-journal/../codex/auth.json",
            "notice-journal/xyz.json",
            "notice-journal/0123456789abcdef.json.bak",
            "settings.json/../codex/auth.json",
            "codex/auth.json.corrupt-1.json",
            "",
        ] {
            assert!(!app_data_name_allowed(rel), "{rel} must be refused");
        }
    }

    #[test]
    fn frontend_global_file_constants_are_allowed() {
        let config = include_str!("../../src/components/workspace/app-config.ts");
        for (source, constant) in [
            (config, "WORKSPACES_FILE"),
            (config, "SETTINGS_FILE"),
            (config, "AI_CONNECTIONS_FILE"),
            (
                include_str!("../../src/lib/modules/types.ts"),
                "MODULES_REGISTRY_FILE",
            ),
            (
                include_str!("../../src/lib/modules/package-manager/catalog.ts"),
                "MODULE_CATALOG_FILE",
            ),
            (
                include_str!("../../src/lib/modules/package-manager/registry.ts"),
                "PLUGIN_REGISTRY_CACHE_FILE",
            ),
            (
                include_str!("../../src/lib/modules/package-manager/registry.ts"),
                "PLUGIN_COMMUNITY_REGISTRY_CACHE_FILE",
            ),
        ] {
            let prefix = format!("const {constant} = \"");
            let file = source
                .lines()
                .find_map(|line| {
                    line.trim_start_matches("export ")
                        .strip_prefix(&prefix)?
                        .split_once('"')
                        .map(|(file, _)| file)
                })
                .unwrap_or_else(|| panic!("missing static frontend filename for {constant}"));
            assert!(
                app_data_name_allowed(file),
                "{constant} ({file}) must be allowed"
            );
        }
    }

    #[test]
    fn vault_meta_names_are_a_closed_list() {
        for rel in [
            "workspace.json",
            "session.json",
            "graph-layout.json",
            "session.json.corrupt-42.json",
            "blocks/0b1f6a9c-1111-4222-8333-444455556666.json",
            "blocks/blk-1700000000000-ab12cd34.json",
        ] {
            assert!(vault_meta_name_allowed(rel), "{rel} must be allowed");
        }
        for rel in [
            "notes.db",
            "sync/state.db",
            "history/manifest.json",
            "recovery/x.json",
            "migrations/x.json",
            "properties/layout.json",
            "blocks/../notes.db",
            "blocks/a/b.json",
            "blocks/.json",
            "../x",
            "/abs.json",
            "",
        ] {
            assert!(!vault_meta_name_allowed(rel), "{rel} must be refused");
        }
    }

    #[test]
    fn a_vault_meta_write_outside_the_list_is_refused_and_writes_nothing() {
        let root = temp_test_dir("meta-refused");
        let gate = Mutex::new(());
        assert!(write_vault_meta_under_gate(
            &gate,
            || Ok(root.clone()),
            || Ok(1),
            None,
            "notes.db",
            "x",
            None,
        )
        .is_err());
        assert!(write_vault_meta_under_gate(
            &gate,
            || Ok(root.clone()),
            || Ok(1),
            None,
            "history/manifest.json",
            "x",
            None,
        )
        .is_err());
        assert!(!root.join("notes.db").exists());
        assert!(!root.join("history").exists());
        fs::write(root.join("keep.json"), "k").unwrap();
        assert!(delete_vault_meta_under_gate(
            &gate,
            || Ok(root.clone()),
            || Ok(1),
            None,
            "keep.json"
        )
        .is_err());
        assert!(root.join("keep.json").exists());
        write_vault_meta_under_gate(
            &gate,
            || Ok(root.clone()),
            || Ok(1),
            None,
            "workspace.json",
            "{}",
            None,
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(root.join("workspace.json")).unwrap(),
            "{}"
        );
        delete_vault_meta_under_gate(
            &gate,
            || Ok(root.clone()),
            || Ok(1),
            Some(1),
            "workspace.json",
        )
        .unwrap();
        assert!(!root.join("workspace.json").exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn stale_vault_meta_backups_and_unbound_deletes_are_refused() {
        let root = temp_test_dir("meta-generation");
        let gate = Mutex::new(());
        fs::write(root.join("session.json"), "old").unwrap();
        let backup = "session.json.corrupt-42.json";
        let raw = "\u{feff}{\r\n";
        // A backup bound to a stale generation is refused. An unbound one (`None`, the settings
        // window, which does not know the generation) is still written, so a corrupt file is
        // never lost; deletion has no unbound callers and always needs the generation.
        for generation in [Some(6), None] {
            let result = write_vault_meta_under_gate(
                &gate,
                || Ok(root.clone()),
                || Ok(7),
                generation,
                backup,
                raw,
                None,
            );
            if generation.is_some() {
                assert_eq!(result.unwrap_err().detail, "vaultGenerationConflict");
                assert!(!root.join(backup).exists());
            } else {
                result.unwrap();
                assert_eq!(fs::read(root.join(backup)).unwrap(), raw.as_bytes());
                fs::remove_file(root.join(backup)).unwrap();
            }
            let err = delete_vault_meta_under_gate(
                &gate,
                || Ok(root.clone()),
                || Ok(7),
                generation,
                "session.json",
            )
            .unwrap_err();
            assert_eq!(err.detail, "vaultGenerationConflict");
            assert_eq!(
                fs::read_to_string(root.join("session.json")).unwrap(),
                "old"
            );
        }
        write_vault_meta_under_gate(
            &gate,
            || Ok(root.clone()),
            || Ok(7),
            Some(7),
            backup,
            raw,
            None,
        )
        .unwrap();
        assert_eq!(fs::read(root.join(backup)).unwrap(), raw.as_bytes());
        delete_vault_meta_under_gate(
            &gate,
            || Ok(root.clone()),
            || Ok(7),
            Some(7),
            "session.json",
        )
        .unwrap();
        assert!(!root.join("session.json").exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn vault_meta_writes_and_deletes_wait_for_the_mutation_gate() {
        use std::sync::Arc;
        use std::time::Duration;
        let root = temp_test_dir("meta-gate");
        fs::write(root.join("session.json"), "old").unwrap();
        let gate = Arc::new(Mutex::new(()));
        let held = gate.lock().unwrap();
        let writer = {
            let (gate, root) = (gate.clone(), root.clone());
            std::thread::spawn(move || {
                write_vault_meta_under_gate(
                    &gate,
                    || Ok(root.clone()),
                    || Ok(1),
                    None,
                    "workspace.json",
                    "{}",
                    None,
                )
            })
        };
        let deleter = {
            let (gate, root) = (gate.clone(), root.clone());
            std::thread::spawn(move || {
                delete_vault_meta_under_gate(
                    &gate,
                    || Ok(root.clone()),
                    || Ok(1),
                    Some(1),
                    "session.json",
                )
            })
        };
        std::thread::sleep(Duration::from_millis(300));
        assert!(
            !root.join("workspace.json").exists(),
            "the write must wait for the gate"
        );
        assert!(
            root.join("session.json").exists(),
            "the delete must wait for the gate"
        );
        drop(held);
        writer.join().unwrap().unwrap();
        deleter.join().unwrap().unwrap();
        assert!(root.join("workspace.json").exists());
        assert!(!root.join("session.json").exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn preset_migration_files_are_explicitly_allowlisted_under_vault_meta() {
        assert!(vault_meta_name_allowed(
            "migrations/preset-own-v1/backup.json"
        ));
        assert!(vault_meta_name_allowed(
            "migrations/preset-own-v1/outcome.json"
        ));
        assert!(!vault_meta_name_allowed(
            "migrations/preset-own-v1/other.json"
        ));
        assert!(!vault_meta_name_allowed("migrations/../workspace.json"));
    }

    #[test]
    fn a_name_that_is_not_kept_and_an_unreadable_file_are_told_apart() {
        let refused = refuse_unknown(app_data_name_allowed("../secret.json")).unwrap_err();
        assert_eq!(refused.code, StorageErrorCode::InvalidPath);
        assert_eq!(refused.detail, "appDataNameNotAllowed");

        let folder = std::env::temp_dir().join(format!("amby-settings-{}", ulid::Ulid::generate()));
        fs::create_dir_all(&folder).unwrap();
        // A folder in the place of the file is a failure, not a missing setting.
        assert!(read_opt(&folder).is_err());
        assert_eq!(read_opt(&folder.join("settings.json")).unwrap(), None);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let locked = folder.join("settings.json");
            fs::write(&locked, "{}").unwrap();
            fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
            // Root reads everything, so there is nothing to refuse.
            if fs::read(&locked).is_err() {
                assert_eq!(
                    read_opt(&locked).unwrap_err().code,
                    StorageErrorCode::PermissionDenied
                );
            }
        }
        fs::remove_dir_all(folder).unwrap();
    }
}
