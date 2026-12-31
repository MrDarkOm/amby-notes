//! "Start over" cleanup (Settings → About): removes only an explicit allow-list of Amby's own
//! local data outside vaults so the app starts like a fresh install, while preserving every vault,
//! installed modules, and unknown entries.

use crate::lock_util::LockExt;
use std::collections::BTreeSet;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::{MutexGuard, TryLockError};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use specta::Type;

use crate::mcp_clients::McpClient;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct StartOverOptions {
    /// Sign out locally and delete sync secrets from the OS keychain; server account stays.
    pub remove_sync_account: bool,
    /// Remove AI connections (`ai-connections.json`, `com.ambynotes.ai` keys, provider configs/sign-ins).
    pub remove_ai_connections: bool,
    /// Remove provider session data in `claude/` and `codex/` inside the app root. Vault-local AI
    /// chats (`.amby/ai/chats`, `consents.json`) are never touched. Ignored when `remove_ai_connections` is false.
    pub remove_ai_chat_history: bool,
    /// Remove pre-sync backups (`backups/` inside the app root).
    pub remove_pre_sync_backups: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum StartOverRefusal {
    /// A vault write, database/project mutation, or app-data write is in progress.
    Busy,
    /// Encrypted sync is currently running a pass or mutating sync state.
    SyncInProgress,
    /// An editor in at least one window has unsaved changes that have not been written to disk.
    UnsavedChanges,
    /// At least one recovery draft exists and must be restored or discarded first.
    RecoveryDraftExists,
    /// Application data root could not be resolved.
    AppDataUnavailable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum StartOverItemKind {
    Settings,
    Workspaces,
    NoticeJournal,
    CliConfig,
    BrowserHistory,
    BrowserData,
    Logs,
    SyncConnection,
    SyncKeychain,
    AiConnections,
    AiKeychain,
    AiProviderConfig,
    AiProviderHistory,
    PreSyncBackups,
    CliPath,
    McpClaudeCode,
    McpCodex,
    McpCursor,
    McpAntigravity,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum StartOverItemStatus {
    Removed,
    Skipped,
    SkippedIsolated,
    NotFound,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct StartOverItemResult {
    pub item: StartOverItemKind,
    pub status: StartOverItemStatus,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct StartOverReport {
    pub items: Vec<StartOverItemResult>,
    pub had_failures: bool,
    pub isolated_profile: bool,
}

pub trait StartOverDeps {
    fn clear_sync_keychain(&self) -> Result<bool, ()>;
    fn clear_sync_connection(&self) -> Result<bool, ()>;
    fn delete_ai_credential(&self, credential_id: &str) -> Result<(), ()>;
    fn logout_ai_providers(&self, app_root: &Path) -> Result<(), ()>;
    fn clear_debug_runtime(&self) -> Result<(), ()>;
    /// Cookies, site data and cache of web tabs; never the application's webview.
    fn clear_web_data(&self) -> Result<bool, ()>;
    fn remove_cli_path(&self) -> Result<bool, ()>;
    fn disconnect_mcp_client(&self, client: McpClient) -> Result<bool, ()>;
}

/// Known log files inside Amby's `logs/` directory.
const KNOWN_LOG_FILES: &[&str] = &[
    "amby-debug.jsonl",
    "amby-debug.jsonl.1",
    "amby-debug.jsonl.2",
    "amby.log",
    "amby.old.log",
    "shadow-mismatch.log",
];

/// Classified sign-in, configuration, and ephemeral runtime files/dirs inside `<app_root>/claude/`.
const CLAUDE_CONFIG_FILES: &[&str] = &[
    ".credentials.json",
    ".claude.json",
    ".claude.json.backup",
    ".claude.json.lock",
    "settings.json",
    "settings.local.json",
];
const CLAUDE_CONFIG_DIRS: &[&str] = &["workspace", "cache", "debug", "statsig", "telemetry"];

/// Classified provider session/chat history files/dirs inside `<app_root>/claude/`.
const CLAUDE_HISTORY_FILES: &[&str] = &["history.jsonl"];
const CLAUDE_HISTORY_DIRS: &[&str] = &[
    "projects",
    "sessions",
    "session-env",
    "transcripts",
    "file-history",
    "todos",
];

/// Classified sign-in, configuration, and ephemeral runtime files/dirs inside `<app_root>/codex/`.
const CODEX_CONFIG_FILES: &[&str] = &[
    "auth.json",
    "config.toml",
    "config.toml.bak",
    "version.json",
    "models_cache.json",
    "internal_storage.json",
    ".codex-global-state.json",
];
const CODEX_CONFIG_DIRS: &[&str] = &["workspace", "cache", "tmp", "log", "logs"];

/// Classified provider session/chat history files/dirs inside `<app_root>/codex/`.
const CODEX_HISTORY_FILES: &[&str] = &["history.jsonl"];
const CODEX_HISTORY_DIRS: &[&str] = &["sessions", "archived_sessions", "sqlite"];

pub fn try_acquire_mutation_gate(
    context: &amby_core::vault_context::VaultContext,
) -> Result<MutexGuard<'_, ()>, StartOverRefusal> {
    match context.mutation_gate.try_lock() {
        Ok(guard) => Ok(guard),
        Err(TryLockError::WouldBlock) => Err(StartOverRefusal::Busy),
        Err(TryLockError::Poisoned(poisoned)) => Ok(poisoned.into_inner()),
    }
}

/// Keeps recovery drafts from being written while they are checked and deleted. A draft that was
/// waiting finds the vault closed and is refused.
pub fn hold_recovery_writes(
    context: &amby_core::vault_context::VaultContext,
) -> MutexGuard<'_, ()> {
    context.recovery_gate.lock_or_recover()
}

pub fn check_not_busy(
    writes_pending: bool,
    sync_busy: bool,
    ai_busy: bool,
) -> Result<(), StartOverRefusal> {
    if sync_busy {
        return Err(StartOverRefusal::SyncInProgress);
    }
    if writes_pending || ai_busy {
        return Err(StartOverRefusal::Busy);
    }
    Ok(())
}

pub fn check_vault_recovery_clear(active_vault: Option<&Path>) -> Result<(), StartOverRefusal> {
    let Some(vault) = active_vault else {
        return Ok(());
    };
    match amby_core::recovery::list_recovery(vault) {
        Ok(entries) if entries.is_empty() => Ok(()),
        Ok(_) | Err(_) => Err(StartOverRefusal::RecoveryDraftExists),
    }
}

fn is_hex_16(name: &str) -> bool {
    name.len() == 16
        && name
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn is_codex_history_db(name: &str) -> bool {
    let has_prefix = name.starts_with("state_") || name.starts_with("logs_");
    let has_suffix =
        name.ends_with(".sqlite") || name.ends_with(".sqlite-wal") || name.ends_with(".sqlite-shm");
    has_prefix && has_suffix
}

fn push_vault_variants(known: &mut Vec<PathBuf>, candidate: &Path) {
    if candidate.as_os_str().is_empty() {
        return;
    }
    known.push(candidate.to_path_buf());
    if let Ok(canon) = candidate.canonicalize() {
        if canon != candidate {
            known.push(canon);
        }
    }
}

fn read_plain_json(path: &Path) -> Option<Value> {
    let meta = fs::symlink_metadata(path).ok()?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return None;
    }
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(raw.strip_prefix('\u{feff}').unwrap_or(&raw)).ok()
}

fn collect_known_vaults(app_root: &Path, active_vault: Option<&Path>) -> Vec<PathBuf> {
    let mut vaults = Vec::new();
    if let Some(active) = active_vault {
        push_vault_variants(&mut vaults, active);
    }
    if let Some(workspaces) = read_plain_json(&app_root.join("workspaces.json")) {
        if let Some(last) = workspaces.get("lastOpened").and_then(Value::as_str) {
            push_vault_variants(&mut vaults, Path::new(last));
        }
        if let Some(recent) = workspaces.get("recent").and_then(Value::as_array) {
            for record in recent {
                if let Some(path) = record.get("path").and_then(Value::as_str) {
                    push_vault_variants(&mut vaults, Path::new(path));
                }
            }
        }
    }
    if let Some(cli) = read_plain_json(&app_root.join("cli.json")) {
        if let Some(vault) = cli.get("vault").and_then(Value::as_str) {
            push_vault_variants(&mut vaults, Path::new(vault));
        }
    }
    vaults
}

fn collect_credential_ids_from_section(section: &Value, ids: &mut BTreeSet<String>) {
    for key in ["connections", "models"] {
        if let Some(items) = section.get(key).and_then(Value::as_array) {
            for item in items {
                if let Some(id) = item.get("credentialId").and_then(Value::as_str) {
                    let trimmed = id.trim();
                    if !trimmed.is_empty() {
                        ids.insert(trimmed.to_owned());
                    }
                }
            }
        }
    }
}

fn collect_ai_credential_ids(app_root: &Path) -> BTreeSet<String> {
    let mut ids = BTreeSet::new();
    if let Some(connections) = read_plain_json(&app_root.join("ai-connections.json")) {
        collect_credential_ids_from_section(&connections, &mut ids);
    }
    if let Some(settings) = read_plain_json(&app_root.join("settings.json")) {
        if let Some(ai) = settings.get("ai") {
            collect_credential_ids_from_section(ai, &mut ids);
        }
    }
    ids
}

fn overlaps_vault(candidate: &Path, vault: &Path) -> bool {
    candidate == vault || candidate.starts_with(vault) || vault.starts_with(candidate)
}

fn is_protected_vault_path(candidate: &Path, known_vaults: &[PathBuf]) -> bool {
    if known_vaults
        .iter()
        .any(|vault| overlaps_vault(candidate, vault))
    {
        return true;
    }
    if let Ok(meta) = fs::symlink_metadata(candidate) {
        if !meta.file_type().is_symlink() {
            if let Ok(canon) = candidate.canonicalize() {
                if known_vaults
                    .iter()
                    .any(|vault| overlaps_vault(&canon, vault))
                {
                    return true;
                }
            }
        }
    }
    false
}

fn ensure_plain_dir_root(root: &Path) -> Result<bool, ()> {
    match fs::symlink_metadata(root) {
        Ok(meta) if !meta.file_type().is_symlink() && meta.is_dir() => Ok(true),
        Ok(_) => Err(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err(()),
    }
}

fn confine_plain_path(root: &Path, rel: &str) -> Result<Option<PathBuf>, ()> {
    if !ensure_plain_dir_root(root)? {
        return Ok(None);
    }
    let rel_path = Path::new(rel);
    let mut current = root.to_path_buf();
    let components: Vec<_> = rel_path.components().collect();
    if components.is_empty() {
        return Err(());
    }
    for (idx, component) in components.iter().enumerate() {
        let Component::Normal(segment) = component else {
            return Err(());
        };
        current.push(segment);
        let is_last = idx + 1 == components.len();
        if !is_last {
            match fs::symlink_metadata(&current) {
                Ok(meta) if !meta.file_type().is_symlink() && meta.is_dir() => {}
                Ok(_) => return Err(()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
                Err(_) => return Err(()),
            }
        }
    }
    Ok(Some(current))
}

fn remove_file_if_plain(root: &Path, rel: &str, known_vaults: &[PathBuf]) -> Result<bool, ()> {
    let Some(target) = confine_plain_path(root, rel)? else {
        return Ok(false);
    };
    let meta = match fs::symlink_metadata(&target) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(_) => return Err(()),
    };
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err(());
    }
    if is_protected_vault_path(&target, known_vaults) {
        return Err(());
    }
    fs::remove_file(&target).map_err(|_| ())?;
    Ok(true)
}

fn remove_dir_tree_no_symlinks(dir: &Path, known_vaults: &[PathBuf]) -> Result<bool, ()> {
    let meta = match fs::symlink_metadata(dir) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(_) => return Err(()),
    };
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err(());
    }
    if is_protected_vault_path(dir, known_vaults) {
        return Err(());
    }
    let entries = fs::read_dir(dir).map_err(|_| ())?;
    let mut had_error = false;
    for entry in entries {
        let Ok(entry) = entry else {
            had_error = true;
            continue;
        };
        let path = entry.path();
        let Ok(file_type) = entry.file_type() else {
            had_error = true;
            continue;
        };
        if file_type.is_symlink() || is_protected_vault_path(&path, known_vaults) {
            had_error = true;
            continue;
        }
        if file_type.is_dir() {
            if remove_dir_tree_no_symlinks(&path, known_vaults).is_err() {
                had_error = true;
            }
        } else if file_type.is_file() {
            if fs::remove_file(&path).is_err() {
                had_error = true;
            }
        } else {
            had_error = true;
        }
    }
    if had_error {
        return Err(());
    }
    fs::remove_dir(dir).map_err(|_| ())?;
    Ok(true)
}

fn remove_dir_if_plain(root: &Path, rel: &str, known_vaults: &[PathBuf]) -> Result<bool, ()> {
    let Some(target) = confine_plain_path(root, rel)? else {
        return Ok(false);
    };
    remove_dir_tree_no_symlinks(&target, known_vaults)
}

fn remove_entry_if_plain(root: &Path, rel: &str, known_vaults: &[PathBuf]) -> Result<bool, ()> {
    let Some(target) = confine_plain_path(root, rel)? else {
        return Ok(false);
    };
    let meta = match fs::symlink_metadata(&target) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(_) => return Err(()),
    };
    if meta.file_type().is_symlink() || is_protected_vault_path(&target, known_vaults) {
        return Err(());
    }
    if meta.is_dir() {
        remove_dir_tree_no_symlinks(&target, known_vaults)
    } else if meta.is_file() {
        fs::remove_file(&target).map_err(|_| ())?;
        Ok(true)
    } else {
        Err(())
    }
}

fn remove_empty_dir_if_plain(dir: &Path, known_vaults: &[PathBuf]) {
    let Ok(meta) = fs::symlink_metadata(dir) else {
        return;
    };
    if meta.file_type().is_symlink() || !meta.is_dir() || is_protected_vault_path(dir, known_vaults)
    {
        return;
    }
    let _ = fs::remove_dir(dir);
}

#[derive(Default)]
struct OutcomeAcc {
    removed: bool,
    failed: bool,
}

impl OutcomeAcc {
    fn record(&mut self, result: Result<bool, ()>) {
        match result {
            Ok(true) => self.removed = true,
            Ok(false) => {}
            Err(()) => self.failed = true,
        }
    }

    fn finish(self) -> StartOverItemStatus {
        if self.failed {
            StartOverItemStatus::Failed
        } else if self.removed {
            StartOverItemStatus::Removed
        } else {
            StartOverItemStatus::NotFound
        }
    }
}

fn remove_file_and_corrupt_backups(
    app_root: &Path,
    base_name: &str,
    known_vaults: &[PathBuf],
) -> StartOverItemStatus {
    let mut acc = OutcomeAcc::default();
    acc.record(remove_file_if_plain(app_root, base_name, known_vaults));
    if ensure_plain_dir_root(app_root) == Ok(true) {
        if let Ok(entries) = fs::read_dir(app_root) {
            for entry in entries.flatten() {
                let name = entry.file_name();
                let Some(name) = name.to_str() else {
                    continue;
                };
                if name != base_name && crate::app_data::strip_corrupt_backup(name) == base_name {
                    acc.record(remove_file_if_plain(app_root, name, known_vaults));
                }
            }
        }
    }
    acc.finish()
}

fn remove_notice_journal(app_root: &Path, known_vaults: &[PathBuf]) -> StartOverItemStatus {
    let Some(dir) = (match confine_plain_path(app_root, "notice-journal") {
        Ok(path) => path,
        Err(()) => return StartOverItemStatus::Failed,
    }) else {
        return StartOverItemStatus::NotFound;
    };
    let meta = match fs::symlink_metadata(&dir) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return StartOverItemStatus::NotFound;
        }
        Err(_) => return StartOverItemStatus::Failed,
    };
    if meta.file_type().is_symlink()
        || !meta.is_dir()
        || is_protected_vault_path(&dir, known_vaults)
    {
        return StartOverItemStatus::Failed;
    }
    let Ok(entries) = fs::read_dir(&dir) else {
        return StartOverItemStatus::Failed;
    };
    let mut acc = OutcomeAcc::default();
    for entry in entries {
        let Ok(entry) = entry else {
            acc.failed = true;
            continue;
        };
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        let stripped = crate::app_data::strip_corrupt_backup(name);
        let is_journal = stripped.strip_suffix(".json").is_some_and(is_hex_16);
        if is_journal {
            acc.record(remove_file_if_plain(&dir, name, known_vaults));
        }
    }
    remove_empty_dir_if_plain(&dir, known_vaults);
    acc.finish()
}

fn remove_logs(
    log_dir: &Path,
    known_vaults: &[PathBuf],
    deps: &dyn StartOverDeps,
) -> StartOverItemStatus {
    let mut acc = OutcomeAcc::default();
    if deps.clear_debug_runtime().is_err() {
        acc.failed = true;
    }
    for name in KNOWN_LOG_FILES {
        acc.record(remove_file_if_plain(log_dir, name, known_vaults));
    }
    remove_empty_dir_if_plain(log_dir, known_vaults);
    acc.finish()
}

fn remove_provider_config(
    app_root: &Path,
    known_vaults: &[PathBuf],
    deps: &dyn StartOverDeps,
) -> StartOverItemStatus {
    let mut acc = OutcomeAcc::default();
    let claude_dir = app_root.join("claude");
    let codex_dir = app_root.join("codex");
    let has_plain_provider = (ensure_plain_dir_root(&claude_dir) == Ok(true)
        && !is_protected_vault_path(&claude_dir, known_vaults))
        || (ensure_plain_dir_root(&codex_dir) == Ok(true)
            && !is_protected_vault_path(&codex_dir, known_vaults));
    if has_plain_provider && deps.logout_ai_providers(app_root).is_err() {
        acc.failed = true;
    }
    acc.record(remove_entry_if_plain(app_root, "claude.lock", known_vaults));

    match ensure_plain_dir_root(&claude_dir) {
        Ok(true) => {
            if is_protected_vault_path(&claude_dir, known_vaults) {
                acc.failed = true;
            } else {
                for file in CLAUDE_CONFIG_FILES {
                    acc.record(remove_file_if_plain(&claude_dir, file, known_vaults));
                }
                for dir in CLAUDE_CONFIG_DIRS {
                    acc.record(remove_dir_if_plain(&claude_dir, dir, known_vaults));
                }
            }
        }
        Ok(false) => {}
        Err(()) => acc.failed = true,
    }

    match ensure_plain_dir_root(&codex_dir) {
        Ok(true) => {
            if is_protected_vault_path(&codex_dir, known_vaults) {
                acc.failed = true;
            } else {
                for file in CODEX_CONFIG_FILES {
                    acc.record(remove_file_if_plain(&codex_dir, file, known_vaults));
                }
                for dir in CODEX_CONFIG_DIRS {
                    acc.record(remove_dir_if_plain(&codex_dir, dir, known_vaults));
                }
            }
        }
        Ok(false) => {}
        Err(()) => acc.failed = true,
    }

    acc.finish()
}

fn remove_provider_history(app_root: &Path, known_vaults: &[PathBuf]) -> StartOverItemStatus {
    let mut acc = OutcomeAcc::default();
    let claude_dir = app_root.join("claude");
    let codex_dir = app_root.join("codex");

    match ensure_plain_dir_root(&claude_dir) {
        Ok(true) => {
            if is_protected_vault_path(&claude_dir, known_vaults) {
                acc.failed = true;
            } else {
                for file in CLAUDE_HISTORY_FILES {
                    acc.record(remove_file_if_plain(&claude_dir, file, known_vaults));
                }
                for dir in CLAUDE_HISTORY_DIRS {
                    acc.record(remove_dir_if_plain(&claude_dir, dir, known_vaults));
                }
                remove_empty_dir_if_plain(&claude_dir, known_vaults);
            }
        }
        Ok(false) => {}
        Err(()) => acc.failed = true,
    }

    match ensure_plain_dir_root(&codex_dir) {
        Ok(true) => {
            if is_protected_vault_path(&codex_dir, known_vaults) {
                acc.failed = true;
            } else {
                for file in CODEX_HISTORY_FILES {
                    acc.record(remove_file_if_plain(&codex_dir, file, known_vaults));
                }
                if let Ok(entries) = fs::read_dir(&codex_dir) {
                    for entry in entries.flatten() {
                        let name = entry.file_name();
                        let Some(name) = name.to_str() else {
                            continue;
                        };
                        if is_codex_history_db(name) {
                            acc.record(remove_file_if_plain(&codex_dir, name, known_vaults));
                        }
                    }
                }
                for dir in CODEX_HISTORY_DIRS {
                    acc.record(remove_dir_if_plain(&codex_dir, dir, known_vaults));
                }
                remove_empty_dir_if_plain(&codex_dir, known_vaults);
            }
        }
        Ok(false) => {}
        Err(()) => acc.failed = true,
    }

    acc.finish()
}

fn mcp_item_kind(client: McpClient) -> StartOverItemKind {
    match client {
        McpClient::ClaudeCode => StartOverItemKind::McpClaudeCode,
        McpClient::Codex => StartOverItemKind::McpCodex,
        McpClient::Cursor => StartOverItemKind::McpCursor,
        McpClient::Antigravity => StartOverItemKind::McpAntigravity,
    }
}

fn removal_status(result: Result<bool, ()>) -> StartOverItemStatus {
    match result {
        Ok(true) => StartOverItemStatus::Removed,
        Ok(false) => StartOverItemStatus::NotFound,
        Err(()) => StartOverItemStatus::Failed,
    }
}

fn global_cleanup(
    isolated_profile: bool,
    remove: impl FnOnce() -> StartOverItemStatus,
) -> StartOverItemStatus {
    if isolated_profile {
        StartOverItemStatus::SkippedIsolated
    } else {
        remove()
    }
}

/// Runs the explicit allow-list removal against `app_root` and `log_dir`.
/// Continues past individual failures and returns a per-item report.
pub fn execute_in_roots(
    app_root: &Path,
    log_dir: &Path,
    isolated_profile: bool,
    active_vault: Option<&Path>,
    options: &StartOverOptions,
    deps: &dyn StartOverDeps,
) -> StartOverReport {
    // Capture known vaults and AI credential IDs BEFORE deleting any config files.
    let known_vaults = collect_known_vaults(app_root, active_vault);
    let ai_credential_ids = if options.remove_ai_connections && !isolated_profile {
        collect_ai_credential_ids(app_root)
    } else {
        BTreeSet::new()
    };

    let mut items = Vec::with_capacity(19);
    let mut push = |item: StartOverItemKind, status: StartOverItemStatus| {
        items.push(StartOverItemResult { item, status });
    };

    // Always removed (never modules, never vaults, never unknown entries)
    push(
        StartOverItemKind::Settings,
        remove_file_and_corrupt_backups(app_root, "settings.json", &known_vaults),
    );
    push(
        StartOverItemKind::Workspaces,
        remove_file_and_corrupt_backups(app_root, "workspaces.json", &known_vaults),
    );
    push(
        StartOverItemKind::NoticeJournal,
        remove_notice_journal(app_root, &known_vaults),
    );
    push(
        StartOverItemKind::CliConfig,
        match remove_file_if_plain(app_root, "cli.json", &known_vaults) {
            Ok(true) => StartOverItemStatus::Removed,
            Ok(false) => StartOverItemStatus::NotFound,
            Err(()) => StartOverItemStatus::Failed,
        },
    );
    push(
        StartOverItemKind::BrowserHistory,
        remove_file_and_corrupt_backups(
            app_root,
            crate::web_view::history::HISTORY_FILE,
            &known_vaults,
        ),
    );
    // The web tabs' store belongs to this app data folder, so a test profile clears its own.
    push(
        StartOverItemKind::BrowserData,
        removal_status(deps.clear_web_data()),
    );
    // Clearing the debug runtime also removes its configured log files. Check the directory
    // before invoking it so an isolated profile cannot clear logs reached through a symlink.
    let unsafe_isolated_log_dir = isolated_profile
        && (ensure_plain_dir_root(app_root).is_err()
            || ensure_plain_dir_root(log_dir).is_err()
            || is_protected_vault_path(log_dir, &known_vaults));
    push(
        StartOverItemKind::Logs,
        if unsafe_isolated_log_dir {
            StartOverItemStatus::Failed
        } else {
            remove_logs(log_dir, &known_vaults, deps)
        },
    );

    // Optional: Sync account on this device (local only)
    if options.remove_sync_account {
        push(
            StartOverItemKind::SyncKeychain,
            global_cleanup(isolated_profile, || {
                removal_status(deps.clear_sync_keychain())
            }),
        );
        // Check sync-connection.json is not a symlink or protected vault before clearing
        let sync_conn_status =
            match confine_plain_path(app_root, crate::sync::connection::CONNECTION_FILE) {
                Ok(Some(path)) => match fs::symlink_metadata(&path) {
                    Ok(meta) if meta.file_type().is_symlink() || !meta.is_file() => {
                        StartOverItemStatus::Failed
                    }
                    Ok(_) if is_protected_vault_path(&path, &known_vaults) => {
                        StartOverItemStatus::Failed
                    }
                    Ok(_) => match deps.clear_sync_connection() {
                        Ok(true) => StartOverItemStatus::Removed,
                        Ok(false) => StartOverItemStatus::NotFound,
                        Err(()) => StartOverItemStatus::Failed,
                    },
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                        match deps.clear_sync_connection() {
                            Ok(true) => StartOverItemStatus::Removed,
                            Ok(false) => StartOverItemStatus::NotFound,
                            Err(()) => StartOverItemStatus::Failed,
                        }
                    }
                    Err(_) => StartOverItemStatus::Failed,
                },
                Ok(None) => StartOverItemStatus::NotFound,
                Err(()) => StartOverItemStatus::Failed,
            };
        push(StartOverItemKind::SyncConnection, sync_conn_status);
    } else {
        push(
            StartOverItemKind::SyncKeychain,
            StartOverItemStatus::Skipped,
        );
        push(
            StartOverItemKind::SyncConnection,
            StartOverItemStatus::Skipped,
        );
    }

    // Optional: AI connections (+ nested provider chat history)
    if options.remove_ai_connections {
        push(
            StartOverItemKind::AiKeychain,
            global_cleanup(isolated_profile, || {
                let mut key_acc = OutcomeAcc::default();
                for credential_id in &ai_credential_ids {
                    key_acc.record(deps.delete_ai_credential(credential_id).map(|()| true));
                }
                key_acc.finish()
            }),
        );
        push(
            StartOverItemKind::AiConnections,
            remove_file_and_corrupt_backups(app_root, "ai-connections.json", &known_vaults),
        );
        push(
            StartOverItemKind::AiProviderConfig,
            remove_provider_config(app_root, &known_vaults, deps),
        );
        if options.remove_ai_chat_history {
            push(
                StartOverItemKind::AiProviderHistory,
                remove_provider_history(app_root, &known_vaults),
            );
        } else {
            push(
                StartOverItemKind::AiProviderHistory,
                StartOverItemStatus::Skipped,
            );
        }
    } else {
        push(StartOverItemKind::AiKeychain, StartOverItemStatus::Skipped);
        push(
            StartOverItemKind::AiConnections,
            StartOverItemStatus::Skipped,
        );
        push(
            StartOverItemKind::AiProviderConfig,
            StartOverItemStatus::Skipped,
        );
        push(
            StartOverItemKind::AiProviderHistory,
            StartOverItemStatus::Skipped,
        );
    }

    // Optional: Pre-sync backups (default OFF)
    if options.remove_pre_sync_backups {
        push(
            StartOverItemKind::PreSyncBackups,
            match remove_dir_if_plain(app_root, "backups", &known_vaults) {
                Ok(true) => StartOverItemStatus::Removed,
                Ok(false) => StartOverItemStatus::NotFound,
                Err(()) => StartOverItemStatus::Failed,
            },
        );
    } else {
        push(
            StartOverItemKind::PreSyncBackups,
            StartOverItemStatus::Skipped,
        );
    }

    // Always: CLI PATH integration
    push(
        StartOverItemKind::CliPath,
        global_cleanup(isolated_profile, || removal_status(deps.remove_cli_path())),
    );

    // Always: MCP client entries
    for client in crate::mcp_clients::CLIENTS {
        push(
            mcp_item_kind(client),
            global_cleanup(isolated_profile, || {
                removal_status(deps.disconnect_mcp_client(client))
            }),
        );
    }

    let had_failures = items
        .iter()
        .any(|entry| entry.status == StartOverItemStatus::Failed);
    StartOverReport {
        items,
        had_failures,
        isolated_profile,
    }
}

#[cfg(test)]
#[path = "start_over_tests.rs"]
mod tests;
