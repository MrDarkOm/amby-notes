use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use ulid::Ulid;

use super::*;
use crate::mcp_clients::McpClient;
use crate::sync::connection::{ConnectionRecord, ConnectionStore, FileConnectionStore};
use crate::sync::secrets::{
    BundledSecrets, SecretError, SecretStore, SECRET_ACCOUNT_KEY, SECRET_BUNDLE,
    SECRET_DEVICE_TOKEN,
};
use crate::sync::test_support::MemorySecrets;

#[derive(Clone)]
struct SharedSecrets(Arc<MemorySecrets>);

impl SecretStore for SharedSecrets {
    fn get(&self, name: &str) -> Result<Option<String>, SecretError> {
        self.0.get(name)
    }
    fn set(&self, name: &str, value: &str) -> Result<(), SecretError> {
        self.0.set(name, value)
    }
    fn delete(&self, name: &str) -> Result<(), SecretError> {
        self.0.delete(name)
    }
}

#[test]
fn browsing_history_and_web_data_are_always_removed() {
    let base = temp_dir("web");
    let (app_root, log_dir) = seed_full_app_root(&base);
    write_file(&app_root.join("web-history.json"), "{}");
    let (mut deps, _) = FakeDeps::new(&app_root);
    let options = StartOverOptions {
        remove_sync_account: false,
        remove_ai_connections: false,
        remove_ai_chat_history: false,
        remove_pre_sync_backups: false,
    };
    // A test profile has a web store of its own, so it is cleared there too.
    let report = execute_in_roots(&app_root, &log_dir, true, None, &options, &deps);
    assert!(!app_root.join("web-history.json").exists());
    assert_eq!(*deps.web_cleared.lock().unwrap(), 1);
    assert_eq!(
        item_status(&report, StartOverItemKind::BrowserHistory),
        StartOverItemStatus::Removed
    );
    assert_eq!(
        item_status(&report, StartOverItemKind::BrowserData),
        StartOverItemStatus::Removed
    );

    deps.fail_web_data = true;
    let report = execute_in_roots(&app_root, &log_dir, false, None, &options, &deps);
    assert!(report.had_failures);
    assert_eq!(
        item_status(&report, StartOverItemKind::BrowserData),
        StartOverItemStatus::Failed
    );
    let _ = fs::remove_dir_all(base);
}

fn temp_dir(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("amby-start-over-{label}-{}", Ulid::generate()));
    fs::create_dir_all(&dir).unwrap();
    dir.canonicalize().unwrap()
}

fn write_file(path: &Path, contents: &str) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).unwrap();
    }
    fs::write(path, contents).unwrap();
}

struct FakeDeps {
    global_calls: Mutex<Vec<StartOverItemKind>>,
    sync_secrets: Arc<BundledSecrets<SharedSecrets>>,
    sync_connection: Arc<FileConnectionStore>,
    ai_keys: Mutex<HashMap<String, String>>,
    fail_ai_keys: Mutex<HashSet<String>>,
    provider_logouts: Mutex<usize>,
    fail_provider_logout: bool,
    debug_cleared: Mutex<bool>,
    fail_cli_path: bool,
    cli_path_present: bool,
    mcp_connected: HashSet<McpClient>,
    fail_mcp: HashSet<McpClient>,
    mcp_disconnected: Mutex<Vec<McpClient>>,
    web_cleared: Mutex<usize>,
    fail_web_data: bool,
}

impl FakeDeps {
    fn new(app_root: &Path) -> (Self, Arc<MemorySecrets>) {
        let raw_secrets = Arc::new(MemorySecrets::default());
        let bundled = Arc::new(BundledSecrets::new(SharedSecrets(raw_secrets.clone())));
        let connection = Arc::new(FileConnectionStore::new(
            app_root.join(crate::sync::connection::CONNECTION_FILE),
        ));
        (
            Self {
                global_calls: Mutex::new(Vec::new()),
                sync_secrets: bundled,
                sync_connection: connection,
                ai_keys: Mutex::new(HashMap::new()),
                fail_ai_keys: Mutex::new(HashSet::new()),
                provider_logouts: Mutex::new(0),
                fail_provider_logout: false,
                debug_cleared: Mutex::new(false),
                fail_cli_path: false,
                cli_path_present: true,
                mcp_connected: HashSet::from([McpClient::ClaudeCode, McpClient::Cursor]),
                fail_mcp: HashSet::new(),
                mcp_disconnected: Mutex::new(Vec::new()),
                web_cleared: Mutex::new(0),
                fail_web_data: false,
            },
            raw_secrets,
        )
    }
}

impl StartOverDeps for FakeDeps {
    fn clear_web_data(&self) -> Result<bool, ()> {
        *self.web_cleared.lock().unwrap() += 1;
        if self.fail_web_data {
            Err(())
        } else {
            Ok(true)
        }
    }

    fn clear_sync_keychain(&self) -> Result<bool, ()> {
        self.global_calls
            .lock()
            .unwrap()
            .push(StartOverItemKind::SyncKeychain);
        let had_any = self
            .sync_secrets
            .get(SECRET_ACCOUNT_KEY)
            .map_err(|_| ())?
            .is_some()
            || self
                .sync_secrets
                .get(SECRET_DEVICE_TOKEN)
                .map_err(|_| ())?
                .is_some();
        self.sync_secrets
            .delete(SECRET_ACCOUNT_KEY)
            .map_err(|_| ())?;
        self.sync_secrets
            .delete(SECRET_DEVICE_TOKEN)
            .map_err(|_| ())?;
        Ok(had_any)
    }

    fn clear_sync_connection(&self) -> Result<bool, ()> {
        let existed = self.sync_connection.path().exists();
        self.sync_connection.clear().map_err(|_| ())?;
        Ok(existed)
    }

    fn delete_ai_credential(&self, credential_id: &str) -> Result<(), ()> {
        self.global_calls
            .lock()
            .unwrap()
            .push(StartOverItemKind::AiKeychain);
        if self.fail_ai_keys.lock().unwrap().contains(credential_id) {
            return Err(());
        }
        self.ai_keys.lock().unwrap().remove(credential_id);
        Ok(())
    }

    fn logout_ai_providers(&self, _app_root: &Path) -> Result<(), ()> {
        *self.provider_logouts.lock().unwrap() += 1;
        if self.fail_provider_logout {
            Err(())
        } else {
            Ok(())
        }
    }

    fn clear_debug_runtime(&self) -> Result<(), ()> {
        *self.debug_cleared.lock().unwrap() = true;
        Ok(())
    }

    fn remove_cli_path(&self) -> Result<bool, ()> {
        self.global_calls
            .lock()
            .unwrap()
            .push(StartOverItemKind::CliPath);
        if self.fail_cli_path {
            Err(())
        } else {
            Ok(self.cli_path_present)
        }
    }

    fn disconnect_mcp_client(&self, client: McpClient) -> Result<bool, ()> {
        self.global_calls
            .lock()
            .unwrap()
            .push(mcp_item_kind(client));
        if !self.mcp_connected.contains(&client) {
            return Ok(false);
        }
        if self.fail_mcp.contains(&client) {
            return Err(());
        }
        self.mcp_disconnected.lock().unwrap().push(client);
        Ok(true)
    }
}

fn item_status(report: &StartOverReport, kind: StartOverItemKind) -> StartOverItemStatus {
    report
        .items
        .iter()
        .find(|entry| entry.item == kind)
        .map(|entry| entry.status)
        .unwrap_or_else(|| panic!("missing item {kind:?} in report"))
}

fn default_options() -> StartOverOptions {
    StartOverOptions {
        remove_sync_account: true,
        remove_ai_connections: true,
        remove_ai_chat_history: true,
        remove_pre_sync_backups: false,
    }
}

fn seed_full_app_root(base: &Path) -> (PathBuf, PathBuf) {
    let app_root = base.join("notes");
    let log_dir = base.join("logs");
    fs::create_dir_all(&app_root).unwrap();
    fs::create_dir_all(&log_dir).unwrap();

    // Always-removed entries
    write_file(
        &app_root.join("settings.json"),
        r#"{"prefs":{"language":"en"}}"#,
    );
    write_file(
        &app_root.join("settings.json.corrupt-1700000000000.json"),
        "{broken",
    );
    write_file(
        &app_root.join("workspaces.json"),
        r#"{"recent":[],"lastOpened":null}"#,
    );
    write_file(
        &app_root.join("workspaces.json.corrupt-1700000000001.json"),
        "{broken",
    );
    write_file(&app_root.join("notice-journal/0123456789abcdef.json"), "[]");
    write_file(
        &app_root.join("cli.json"),
        r#"{"schemaVersion":1,"vault":"/tmp/v"}"#,
    );

    // Logs
    write_file(&log_dir.join("amby-debug.jsonl"), "{}\n");
    write_file(&log_dir.join("amby-debug.jsonl.1"), "{}\n");
    write_file(&log_dir.join("amby.log"), "legacy\n");
    write_file(&log_dir.join("shadow-mismatch.log"), "mismatch\n");

    // Sync
    write_file(
        &app_root.join("sync-connection.json"),
        r#"{"serverUrl":"https://sync.example","allowHttp":false,"username":"alice","deviceId":"dev1"}"#,
    );

    // AI connections + provider dirs
    write_file(
        &app_root.join("ai-connections.json"),
        r#"{"version":1,"connections":[{"id":"c1","provider":"openai","method":"api","credentialId":"cred-openai"}],"models":[]}"#,
    );
    write_file(
        &app_root.join("ai-connections.json.corrupt-1700000000002.json"),
        "{broken",
    );
    write_file(
        &app_root.join("claude/.credentials.json"),
        r#"{"token":"secret"}"#,
    );
    write_file(
        &app_root.join("claude/.claude.json"),
        r#"{"oauthAccount":{}}"#,
    );
    write_file(&app_root.join("claude/settings.json"), r#"{}"#);
    write_file(&app_root.join("claude/workspace/temp.txt"), "tmp");
    write_file(
        &app_root.join("claude/projects/p1/session.jsonl"),
        "{\"msg\":1}\n",
    );
    write_file(
        &app_root.join("claude/history.jsonl"),
        "{\"prompt\":\"hi\"}\n",
    );
    write_file(&app_root.join("claude.lock/lock"), "1");

    write_file(&app_root.join("codex/auth.json"), r#"{"tokens":{}}"#);
    write_file(
        &app_root.join("codex/config.toml"),
        "web_search = \"disabled\"\n",
    );
    write_file(&app_root.join("codex/workspace/temp.txt"), "tmp");
    write_file(
        &app_root.join("codex/sessions/2026/rollout.jsonl"),
        "{\"msg\":1}\n",
    );
    write_file(
        &app_root.join("codex/archived_sessions/old.jsonl"),
        "{\"msg\":0}\n",
    );
    write_file(
        &app_root.join("codex/history.jsonl"),
        "{\"prompt\":\"hi\"}\n",
    );
    write_file(&app_root.join("codex/state_5.sqlite"), "sqlite");
    write_file(&app_root.join("codex/logs_1.sqlite"), "sqlite");

    // Backups (default OFF)
    write_file(
        &app_root.join("backups/abcd/receipt.json"),
        r#"{"version":1}"#,
    );
    write_file(&app_root.join("backups/abcd/01J/vault/Note.md"), "# Backup");

    // Modules (MUST ALWAYS SURVIVE)
    write_file(
        &app_root.join("modules/my-mod/versions.json"),
        r#"{"active":"1.0.0"}"#,
    );
    write_file(&app_root.join("modules/my-mod/1.0.0/index.js"), "export {}");
    write_file(&app_root.join("modules.json"), r#"{"installed":[]}"#);
    write_file(
        &app_root.join("modules.json.corrupt-1700000000003.json"),
        "{broken",
    );
    write_file(&app_root.join("module-catalog.json"), r#"{"entries":[]}"#);
    write_file(
        &app_root.join("module-catalog.json.corrupt-1700000000004.json"),
        "{broken",
    );

    // Unknown user entry (MUST ALWAYS SURVIVE)
    write_file(&app_root.join("custom-note.txt"), "do not touch");
    write_file(&app_root.join("unknown-folder/file.txt"), "keep me");

    (app_root, log_dir)
}

#[test]
fn allow_list_deletes_exact_items_keeps_modules_unknowns_and_backups_by_default() {
    let base = temp_dir("allowlist");
    let (app_root, log_dir) = seed_full_app_root(&base);
    let (deps, raw_secrets) = FakeDeps::new(&app_root);
    deps.sync_secrets.set(SECRET_ACCOUNT_KEY, "ak-hex").unwrap();
    deps.sync_secrets
        .set(SECRET_DEVICE_TOKEN, "tok-hex")
        .unwrap();
    deps.ai_keys
        .lock()
        .unwrap()
        .insert("cred-openai".into(), "sk-secret".into());

    let report = execute_in_roots(&app_root, &log_dir, false, None, &default_options(), &deps);
    assert!(
        !report.had_failures,
        "unexpected failures: {:?}",
        report.items
    );

    // Always-removed entries are gone
    assert!(!app_root.join("settings.json").exists());
    assert!(!app_root
        .join("settings.json.corrupt-1700000000000.json")
        .exists());
    assert!(!app_root.join("workspaces.json").exists());
    assert!(!app_root
        .join("workspaces.json.corrupt-1700000000001.json")
        .exists());
    assert!(!app_root.join("notice-journal").exists());
    assert!(!app_root.join("cli.json").exists());
    assert!(!log_dir.join("amby-debug.jsonl").exists());
    assert!(!log_dir.join("amby-debug.jsonl.1").exists());
    assert!(!log_dir.join("amby.log").exists());
    assert!(!log_dir.join("shadow-mismatch.log").exists());

    // Sync & AI removed (default ON)
    assert!(!app_root.join("sync-connection.json").exists());
    assert_eq!(raw_secrets.len(), 0);
    assert!(!app_root.join("ai-connections.json").exists());
    assert!(!app_root
        .join("ai-connections.json.corrupt-1700000000002.json")
        .exists());
    assert!(deps.ai_keys.lock().unwrap().is_empty());
    assert!(!app_root.join("claude").exists());
    assert!(!app_root.join("claude.lock").exists());
    assert!(!app_root.join("codex").exists());
    assert_eq!(*deps.provider_logouts.lock().unwrap(), 1);
    assert_eq!(
        *deps.mcp_disconnected.lock().unwrap(),
        vec![McpClient::ClaudeCode, McpClient::Cursor]
    );

    // Backups survive by default (default OFF)
    assert!(app_root.join("backups/abcd/receipt.json").exists());
    assert!(app_root.join("backups/abcd/01J/vault/Note.md").exists());
    assert_eq!(
        item_status(&report, StartOverItemKind::PreSyncBackups),
        StartOverItemStatus::Skipped
    );

    // Module-related files and backups MUST survive
    assert!(app_root.join("modules/my-mod/versions.json").exists());
    assert!(app_root.join("modules/my-mod/1.0.0/index.js").exists());
    assert!(app_root.join("modules.json").exists());
    assert!(app_root
        .join("modules.json.corrupt-1700000000003.json")
        .exists());
    assert!(app_root.join("module-catalog.json").exists());
    assert!(app_root
        .join("module-catalog.json.corrupt-1700000000004.json")
        .exists());

    // Unknown entries MUST survive
    assert_eq!(
        fs::read_to_string(app_root.join("custom-note.txt")).unwrap(),
        "do not touch"
    );
    assert_eq!(
        fs::read_to_string(app_root.join("unknown-folder/file.txt")).unwrap(),
        "keep me"
    );

    let _ = fs::remove_dir_all(base);
}

#[test]
fn removes_backups_when_explicitly_requested() {
    let base = temp_dir("backups-on");
    let (app_root, log_dir) = seed_full_app_root(&base);
    let (deps, _) = FakeDeps::new(&app_root);
    let mut options = default_options();
    options.remove_pre_sync_backups = true;

    let report = execute_in_roots(&app_root, &log_dir, false, None, &options, &deps);
    assert!(
        !report.had_failures,
        "unexpected failures: {:?}",
        report.items
    );
    assert!(!app_root.join("backups").exists());
    assert_eq!(
        item_status(&report, StartOverItemKind::PreSyncBackups),
        StartOverItemStatus::Removed
    );
    // Modules still survive
    assert!(app_root.join("modules/my-mod/versions.json").exists());
    let _ = fs::remove_dir_all(base);
}

#[test]
fn keeps_ai_provider_chat_history_when_sub_checkbox_is_unchecked() {
    let base = temp_dir("ai-history-off");
    let (app_root, log_dir) = seed_full_app_root(&base);
    let (deps, _) = FakeDeps::new(&app_root);
    deps.ai_keys
        .lock()
        .unwrap()
        .insert("cred-openai".into(), "sk-secret".into());

    let options = StartOverOptions {
        remove_sync_account: false,
        remove_ai_connections: true,
        remove_ai_chat_history: false,
        remove_pre_sync_backups: false,
    };
    let report = execute_in_roots(&app_root, &log_dir, false, None, &options, &deps);
    assert!(
        !report.had_failures,
        "unexpected failures: {:?}",
        report.items
    );

    // Connections, keys, and provider sign-ins/configs removed
    assert!(!app_root.join("ai-connections.json").exists());
    assert!(deps.ai_keys.lock().unwrap().is_empty());
    assert!(!app_root.join("claude/.credentials.json").exists());
    assert!(!app_root.join("claude/.claude.json").exists());
    assert!(!app_root.join("claude/settings.json").exists());
    assert!(!app_root.join("claude/workspace").exists());
    assert!(!app_root.join("claude.lock").exists());
    assert!(!app_root.join("codex/auth.json").exists());
    assert!(!app_root.join("codex/config.toml").exists());
    assert!(!app_root.join("codex/workspace").exists());

    // Provider session / history data KEPT
    assert!(app_root.join("claude/projects/p1/session.jsonl").exists());
    assert!(app_root.join("claude/history.jsonl").exists());
    assert!(app_root.join("codex/sessions/2026/rollout.jsonl").exists());
    assert!(app_root.join("codex/archived_sessions/old.jsonl").exists());
    assert!(app_root.join("codex/history.jsonl").exists());
    assert!(app_root.join("codex/state_5.sqlite").exists());
    assert!(app_root.join("codex/logs_1.sqlite").exists());
    assert_eq!(
        item_status(&report, StartOverItemKind::AiProviderHistory),
        StartOverItemStatus::Skipped
    );

    let _ = fs::remove_dir_all(base);
}

#[test]
fn unchecking_ai_connections_keeps_everything_ai_even_if_chat_history_flag_is_true() {
    let base = temp_dir("ai-parent-off");
    let (app_root, log_dir) = seed_full_app_root(&base);
    let (deps, _) = FakeDeps::new(&app_root);
    deps.ai_keys
        .lock()
        .unwrap()
        .insert("cred-openai".into(), "sk-secret".into());

    let options = StartOverOptions {
        remove_sync_account: false,
        remove_ai_connections: false,
        remove_ai_chat_history: true,
        remove_pre_sync_backups: false,
    };
    let report = execute_in_roots(&app_root, &log_dir, false, None, &options, &deps);
    assert!(!report.had_failures);
    assert!(app_root.join("ai-connections.json").exists());
    assert!(deps.ai_keys.lock().unwrap().contains_key("cred-openai"));
    assert!(app_root.join("claude/.credentials.json").exists());
    assert!(app_root.join("claude/projects/p1/session.jsonl").exists());
    assert!(app_root.join("codex/auth.json").exists());
    assert!(app_root.join("codex/sessions/2026/rollout.jsonl").exists());
    assert_eq!(*deps.provider_logouts.lock().unwrap(), 0);
    assert_eq!(
        item_status(&report, StartOverItemKind::AiConnections),
        StartOverItemStatus::Skipped
    );
    assert_eq!(
        item_status(&report, StartOverItemKind::AiProviderHistory),
        StartOverItemStatus::Skipped
    );
    let _ = fs::remove_dir_all(base);
}

#[test]
fn never_touches_vault_placed_next_to_or_inside_app_root() {
    let base = temp_dir("vault-protection");
    let (app_root, log_dir) = seed_full_app_root(&base);

    // Vault placed next to app_root
    let sibling_vault = base.join("SiblingVault");
    write_file(&sibling_vault.join("Note.md"), "# Precious");
    write_file(&sibling_vault.join(".amby/workspace.json"), "{}");
    write_file(
        &sibling_vault.join(".amby/ai/chats/01J.json"),
        r#"{"messages":[]}"#,
    );
    write_file(
        &sibling_vault.join(".amby/ai/consents.json"),
        r#"{"version":1}"#,
    );
    write_file(&sibling_vault.join(".amby/history/manifest.json"), "{}");

    // Vault placed directly inside app_root
    let inside_vault = app_root.join("InsideVault");
    write_file(&inside_vault.join("Inside.md"), "# Inside");
    write_file(
        &inside_vault.join(".amby/ai/chats/02J.json"),
        r#"{"messages":[]}"#,
    );

    // Vault placed inside an allow-listed folder (backups/)
    let nested_vault = app_root.join("backups/NestedVault");
    write_file(&nested_vault.join("Nested.md"), "# Nested");

    // Record all three vaults in workspaces.json
    write_file(
        &app_root.join("workspaces.json"),
        &serde_json::json!({
            "schemaVersion": 1,
            "lastOpened": sibling_vault.to_string_lossy(),
            "recent": [
                { "path": sibling_vault.to_string_lossy() },
                { "path": inside_vault.to_string_lossy() },
                { "path": nested_vault.to_string_lossy() }
            ]
        })
        .to_string(),
    );

    let (deps, _) = FakeDeps::new(&app_root);
    let mut options = default_options();
    options.remove_pre_sync_backups = true;

    let report = execute_in_roots(
        &app_root,
        &log_dir,
        false,
        Some(&sibling_vault),
        &options,
        &deps,
    );

    // Sibling vault and its .amby/ (including AI chats!) are completely intact
    assert_eq!(
        fs::read_to_string(sibling_vault.join("Note.md")).unwrap(),
        "# Precious"
    );
    assert!(sibling_vault.join(".amby/workspace.json").exists());
    assert!(sibling_vault.join(".amby/ai/chats/01J.json").exists());
    assert!(sibling_vault.join(".amby/ai/consents.json").exists());
    assert!(sibling_vault.join(".amby/history/manifest.json").exists());

    // Vault directly inside app_root is intact
    assert_eq!(
        fs::read_to_string(inside_vault.join("Inside.md")).unwrap(),
        "# Inside"
    );
    assert!(inside_vault.join(".amby/ai/chats/02J.json").exists());

    // Vault nested inside backups/ is NEVER deleted, and backups deletion reports failure
    assert_eq!(
        fs::read_to_string(nested_vault.join("Nested.md")).unwrap(),
        "# Nested"
    );
    assert_eq!(
        item_status(&report, StartOverItemKind::PreSyncBackups),
        StartOverItemStatus::Failed
    );
    assert!(report.had_failures);

    let _ = fs::remove_dir_all(base);
}

#[cfg(unix)]
#[test]
fn does_not_follow_symlinks_out_of_app_root() {
    use std::os::unix::fs::symlink;

    let base = temp_dir("symlinks");
    let app_root = base.join("notes");
    let log_dir = base.join("logs");
    let outside = base.join("outside");
    fs::create_dir_all(&app_root).unwrap();
    fs::create_dir_all(&log_dir).unwrap();
    fs::create_dir_all(&outside).unwrap();

    let outside_file = outside.join("secret.txt");
    write_file(&outside_file, "outside file");
    let outside_dir = outside.join("important");
    write_file(&outside_dir.join("data.md"), "outside dir data");

    // Replace settings.json and backups with symlinks pointing outside app_root
    symlink(&outside_file, app_root.join("settings.json")).unwrap();
    symlink(&outside_dir, app_root.join("backups")).unwrap();
    // Valid regular file that should still be removed
    write_file(&app_root.join("cli.json"), "{}");

    let (deps, _) = FakeDeps::new(&app_root);
    let mut options = default_options();
    options.remove_pre_sync_backups = true;

    let report = execute_in_roots(&app_root, &log_dir, false, None, &options, &deps);

    // External targets MUST NOT be touched
    assert_eq!(fs::read_to_string(&outside_file).unwrap(), "outside file");
    assert_eq!(
        fs::read_to_string(outside_dir.join("data.md")).unwrap(),
        "outside dir data"
    );
    assert_eq!(
        item_status(&report, StartOverItemKind::Settings),
        StartOverItemStatus::Failed
    );
    assert_eq!(
        item_status(&report, StartOverItemKind::PreSyncBackups),
        StartOverItemStatus::Failed
    );
    // Other independent items still succeeded
    assert!(!app_root.join("cli.json").exists());
    assert_eq!(
        item_status(&report, StartOverItemKind::CliConfig),
        StartOverItemStatus::Removed
    );
    assert!(report.had_failures);

    let _ = fs::remove_dir_all(base);
}

#[test]
fn reports_partial_failures_and_continues_removing_other_items() {
    let base = temp_dir("partial-fail");
    let (app_root, log_dir) = seed_full_app_root(&base);
    let (mut deps, raw_secrets) = FakeDeps::new(&app_root);
    deps.sync_secrets.set(SECRET_ACCOUNT_KEY, "ak").unwrap();
    deps.sync_secrets.set(SECRET_DEVICE_TOKEN, "tok").unwrap();
    raw_secrets
        .fail
        .store(true, std::sync::atomic::Ordering::SeqCst);
    deps.fail_mcp.insert(McpClient::Cursor);
    deps.fail_cli_path = true;

    let report = execute_in_roots(&app_root, &log_dir, false, None, &default_options(), &deps);
    assert!(report.had_failures);
    assert_eq!(
        item_status(&report, StartOverItemKind::SyncKeychain),
        StartOverItemStatus::Failed
    );
    assert_eq!(
        item_status(&report, StartOverItemKind::McpCursor),
        StartOverItemStatus::Failed
    );
    assert_eq!(
        item_status(&report, StartOverItemKind::CliPath),
        StartOverItemStatus::Failed
    );
    // Independent items still removed
    assert_eq!(
        item_status(&report, StartOverItemKind::Settings),
        StartOverItemStatus::Removed
    );
    assert_eq!(
        item_status(&report, StartOverItemKind::McpClaudeCode),
        StartOverItemStatus::Removed
    );
    assert!(!app_root.join("settings.json").exists());

    let _ = fs::remove_dir_all(base);
}

#[test]
fn keychain_test_double_deletes_bundled_and_legacy_sync_entries_only_when_checked() {
    let base = temp_dir("keychain");
    let (app_root, log_dir) = seed_full_app_root(&base);
    let (deps, raw_secrets) = FakeDeps::new(&app_root);
    // Put bundled entry + legacy leftovers + an unrelated entry name in the test double
    deps.sync_secrets.set(SECRET_ACCOUNT_KEY, "ak1").unwrap();
    deps.sync_secrets.set(SECRET_DEVICE_TOKEN, "tok1").unwrap();
    raw_secrets.set(SECRET_ACCOUNT_KEY, "legacy-ak").unwrap();
    raw_secrets.set(SECRET_DEVICE_TOKEN, "legacy-tok").unwrap();
    raw_secrets.set("other-entry", "keep").unwrap();
    deps.sync_connection
        .save(&ConnectionRecord {
            server_url: "https://sync.example".into(),
            allow_http: false,
            username: "alice".into(),
            device_id: "dev1".into(),
        })
        .unwrap();

    // First run with remove_sync_account = false: everything sync stays
    let mut keep_sync = default_options();
    keep_sync.remove_sync_account = false;
    let report = execute_in_roots(&app_root, &log_dir, false, None, &keep_sync, &deps);
    assert_eq!(
        item_status(&report, StartOverItemKind::SyncKeychain),
        StartOverItemStatus::Skipped
    );
    assert!(raw_secrets.peek(SECRET_BUNDLE).is_some());
    assert!(app_root.join("sync-connection.json").exists());

    // Second run with remove_sync_account = true: removes bundle + legacy sync entries, keeps unrelated
    let report = execute_in_roots(&app_root, &log_dir, false, None, &default_options(), &deps);
    assert_eq!(
        item_status(&report, StartOverItemKind::SyncKeychain),
        StartOverItemStatus::Removed
    );
    assert_eq!(raw_secrets.peek(SECRET_BUNDLE), None);
    assert_eq!(raw_secrets.peek(SECRET_ACCOUNT_KEY), None);
    assert_eq!(raw_secrets.peek(SECRET_DEVICE_TOKEN), None);
    assert_eq!(raw_secrets.peek("other-entry").as_deref(), Some("keep"));
    assert!(!app_root.join("sync-connection.json").exists());

    let _ = fs::remove_dir_all(base);
}

#[test]
fn reset_only_calls_global_dependencies_for_the_system_profile() {
    let global_items = [
        StartOverItemKind::SyncKeychain,
        StartOverItemKind::AiKeychain,
        StartOverItemKind::CliPath,
        StartOverItemKind::McpClaudeCode,
        StartOverItemKind::McpCodex,
        StartOverItemKind::McpCursor,
        StartOverItemKind::McpAntigravity,
    ];
    for isolated in [true, false] {
        let base = temp_dir("profile");
        let (app_root, log_dir) = seed_full_app_root(&base);
        let (deps, _) = FakeDeps::new(&app_root);
        let report = execute_in_roots(
            &app_root,
            &log_dir,
            isolated,
            None,
            &default_options(),
            &deps,
        );

        assert_eq!(report.isolated_profile, isolated);
        let calls = deps.global_calls.lock().unwrap();
        if isolated {
            assert!(calls.is_empty(), "isolated global calls: {calls:?}");
            for item in global_items {
                assert_eq!(
                    item_status(&report, item),
                    StartOverItemStatus::SkippedIsolated
                );
            }
        } else {
            assert_eq!(calls.as_slice(), global_items);
            assert_eq!(
                item_status(&report, StartOverItemKind::CliPath),
                StartOverItemStatus::Removed
            );
        }

        assert!(!report.had_failures);
        for path in [
            "settings.json",
            "sync-connection.json",
            "ai-connections.json",
            "claude/.credentials.json",
            "codex/auth.json",
        ] {
            assert!(!app_root.join(path).exists(), "did not remove {path}");
        }
        assert_eq!(*deps.provider_logouts.lock().unwrap(), 1);
        assert!(!log_dir.join("amby-debug.jsonl").exists());
        fs::remove_dir_all(base).unwrap();
    }
}

#[cfg(unix)]
#[test]
fn isolated_log_cleanup_does_not_call_the_runtime_on_a_linked_directory() {
    let base = temp_dir("linked-logs");
    let app_root = base.join("profile");
    let outside = base.join("outside");
    let log_file = outside.join("amby-debug.jsonl");
    write_file(&log_file, "keep");
    fs::create_dir(&app_root).unwrap();
    let log_dir = app_root.join("logs");
    std::os::unix::fs::symlink(&outside, &log_dir).unwrap();
    let (deps, _) = FakeDeps::new(&app_root);

    let report = execute_in_roots(&app_root, &log_dir, true, None, &default_options(), &deps);

    assert_eq!(
        item_status(&report, StartOverItemKind::Logs),
        StartOverItemStatus::Failed
    );
    assert!(!*deps.debug_cleared.lock().unwrap());
    assert_eq!(fs::read_to_string(log_file).unwrap(), "keep");
    fs::remove_dir_all(base).unwrap();
}

#[test]
fn recovered_staging_files_are_not_a_recovery_draft_and_stay_in_place() {
    let vault = temp_dir("staging-recovery-scope");
    let directory = vault.join(".amby/recovery/staging");
    fs::create_dir_all(&directory).unwrap();
    let recovered = directory.join("01ARZ3NDEKTSV4RRFFQ69G5FAV.a.md.amby-tmp-1-2");
    fs::write(&recovered, "only copy").unwrap();
    fs::write(
        directory.join("01ARZ3NDEKTSV4RRFFQ69G5FAV.origin.txt"),
        "a.md\n",
    )
    .unwrap();
    assert_eq!(check_vault_recovery_clear(Some(&vault)), Ok(()));
    assert_eq!(fs::read_to_string(&recovered).unwrap(), "only copy");
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn refuses_when_vault_has_a_recovery_draft() {
    let vault = temp_dir("recovery-refusal");
    amby_core::recovery::save_recovery(&vault, 1, "note-1", "markdown", "Note.md", "unsaved", None)
        .unwrap();
    assert_eq!(
        check_vault_recovery_clear(Some(&vault)),
        Err(StartOverRefusal::RecoveryDraftExists)
    );
    amby_core::recovery::delete_recovery(&vault, "note-1", None).unwrap();
    assert_eq!(check_vault_recovery_clear(Some(&vault)), Ok(()));
    assert_eq!(check_vault_recovery_clear(None), Ok(()));
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn refuses_while_mutation_gate_or_sync_is_busy() {
    let context = amby_core::vault_context::VaultContext::new();
    let held = context.mutation_gate.lock().unwrap();
    assert_eq!(
        try_acquire_mutation_gate(&context).unwrap_err(),
        StartOverRefusal::Busy
    );
    drop(held);
    assert!(try_acquire_mutation_gate(&context).is_ok());
    assert_eq!(
        check_not_busy(true, false, false),
        Err(StartOverRefusal::Busy)
    );
    assert_eq!(
        check_not_busy(false, true, false),
        Err(StartOverRefusal::SyncInProgress)
    );
    assert_eq!(
        check_not_busy(false, false, true),
        Err(StartOverRefusal::Busy)
    );
    assert_eq!(check_not_busy(false, false, false), Ok(()));
}

#[test]
fn close_under_gate_releases_active_vault_and_desktop_lease() {
    let vault = temp_dir("close-under-gate");
    write_file(&vault.join("Note.md"), "# Note\n");
    let context = amby_core::vault_context::VaultContext::new();
    context
        .activate(vault.to_str().unwrap(), |_| Ok(()), |_, _| ())
        .unwrap();
    assert!(amby_core::structural::try_lease(&vault).is_err());

    let gate = try_acquire_mutation_gate(&context).unwrap();
    let closed = context.close_under_gate(&gate);
    assert_eq!(closed.as_deref(), Some(vault.as_path()));
    assert!(context.root().is_err());
    drop(gate);
    assert!(
        amby_core::structural::try_lease(&vault).is_ok(),
        "closing under gate must release the desktop lease"
    );
    let _ = fs::remove_dir_all(vault);
}
