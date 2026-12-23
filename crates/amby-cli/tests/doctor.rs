//! CLI vault selection and read-only diagnosis, including the authenticated desktop exchange.
#![allow(clippy::unwrap_used, reason = "an invalid test fixture fails the test")]

mod common;

use std::fs;
use std::process::Command;
use std::time::Duration;

use amby_core::cli_ipc::{self, Action, Payload};
use common::{vault, Vault};
use serde_json::{json, Value};

fn cli(vault: &Vault) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_amby"));
    command
        .env("AMBY_APP_DATA_DIR", &vault.home)
        .env_remove("AMBY_VAULT")
        .arg("--lang=en");
    command
}

/// What `vault current` and `doctor` print: the canonical root without the Windows
/// verbatim prefix (temporary test vaults always fit the plain form).
fn shown(path: &std::path::Path) -> String {
    let text = path.to_str().unwrap();
    text.strip_prefix(r"\\?\").unwrap_or(text).to_owned()
}

fn put_json(path: &std::path::Path, value: Value) {
    fs::write(path, serde_json::to_vec(&value).unwrap()).unwrap();
}

#[test]
fn current_and_doctor_follow_the_same_vault_selection_order() {
    let flag = vault(false);
    let environment = vault(false);
    let saved = vault(false);
    let last = vault(false);
    let record = flag.home.join("cli.json");
    put_json(&record, json!({"schemaVersion": 1, "vault": saved.root}));
    put_json(
        &flag.home.join("workspaces.json"),
        json!({"lastOpened": last.root}),
    );

    for (expected, source) in [
        (&flag.root, "flag"),
        (&environment.root, "environment"),
        (&saved.root, "cliDefault"),
        (&last.root, "desktopLastOpened"),
    ] {
        let selection = || {
            let mut command = cli(&flag);
            if matches!(source, "flag" | "environment") {
                command.env("AMBY_VAULT", &environment.root);
            }
            if source == "flag" {
                command.arg("--vault").arg(&flag.root);
            }
            command
        };
        let current = selection().args(["vault", "current"]).output().unwrap();
        assert!(current.status.success(), "{current:?}");
        assert_eq!(
            String::from_utf8(current.stdout).unwrap(),
            format!("{}\n", shown(expected))
        );
        let report = selection().args(["doctor", "--json"]).output().unwrap();
        assert!(report.status.success(), "{report:?}");
        let report: Value = serde_json::from_slice(&report.stdout).unwrap();
        assert_eq!(report["data"]["source"], source);
        assert_eq!(report["data"]["vault"], json!(shown(expected)));
        if source == "cliDefault" {
            fs::remove_file(&record).unwrap();
        }
    }
    assert_eq!(
        flag.ok(&["vault", "current"]),
        json!({"vault": shown(&flag.root)})
    );
    assert!(!flag.root.join(".amby").exists());
    assert!(!last.root.join(".amby").exists());
}

#[test]
fn reports_modules_snapshot_fallback_and_pending_journal_without_writes() {
    let vault = vault(false);
    let initial = vault.ok(&["doctor"]);
    assert_eq!(initial["indexSnapshot"], "fallback");
    assert_eq!(initial["pendingRecovery"], false);
    assert_eq!(
        initial["desktop"],
        json!({"reachable": false, "protocol": "unknown", "holdsLease": null})
    );
    assert!(!vault.root.join(".amby").exists());

    let index = amby_core::index::open_connection(&vault.root).unwrap();
    amby_core::index::sync_vault(&index, &vault.root).unwrap();
    let metadata = vault.root.join(".amby");
    put_json(
        &metadata.join("workspace.json"),
        json!({
            "profile": {"id": "standard", "catalogRevision": "2026-12-02"},
            "enabledModules": ["amby.databases", "amby.daily", "amby.creative"]
        }),
    );
    let journal = metadata.join("recovery/cli/structural.json");
    fs::create_dir_all(journal.parent().unwrap()).unwrap();
    fs::write(&journal, b"pending input must remain byte-exact").unwrap();
    let index_files = ["notes.db", "notes.db-shm", "notes.db-wal"];
    let index_bytes = index_files.map(|name| fs::read(metadata.join(name)).unwrap());

    let report = vault.ok(&["doctor"]);
    assert_eq!(report["indexSnapshot"], "fresh");
    assert_eq!(report["pendingRecovery"], true);
    assert_eq!(
        report["modules"],
        json!({"databases": true, "templates": false, "daily": true, "bundles": false, "creative": true})
    );
    fs::write(vault.root.join("new.md"), b"new note").unwrap();
    assert_eq!(vault.ok(&["doctor"])["indexSnapshot"], "fallback");
    assert_eq!(
        index_bytes,
        index_files.map(|name| fs::read(metadata.join(name)).unwrap())
    );
    assert_eq!(
        fs::read(&journal).unwrap(),
        b"pending input must remain byte-exact"
    );
    assert!(!metadata.join("operation.lock").exists());

    let russian = vault.run(&["doctor", "--lang=ru"]);
    assert!(russian.status.success(), "{russian:?}");
    let text = String::from_utf8(russian.stdout).unwrap();
    assert!(text.contains("Источник выбора\t--vault"));
    assert!(text.contains("Ожидает восстановления\tда"));
}

#[tokio::test]
async fn desktop_status_is_read_only_and_an_older_reply_is_unknown() {
    for (result, expected) in [
        (
            Ok(Payload::Status { holds_lease: true }),
            json!({"reachable": true, "protocol": "match", "holdsLease": true}),
        ),
        (
            Ok(Payload::Status { holds_lease: false }),
            json!({"reachable": true, "protocol": "match", "holdsLease": false}),
        ),
        (
            Err("invalidArguments".into()),
            json!({"reachable": true, "protocol": "unknown", "holdsLease": null}),
        ),
        (
            Err("desktopProtocolVersion".into()),
            json!({"reachable": true, "protocol": "mismatch", "holdsLease": null}),
        ),
    ] {
        let vault = vault(false);
        let mut listener = cli_ipc::Listener::bind(&vault.home).unwrap();
        let root = vault.root.clone();
        let work = tokio::task::spawn_blocking(move || {
            let report = vault.ok(&["doctor"]);
            assert!(!vault.root.join(".amby").exists());
            report
        });
        let mut stream = tokio::time::timeout(Duration::from_secs(10), listener.accept())
            .await
            .unwrap()
            .unwrap();
        let request = cli_ipc::read_request(&mut stream).await.unwrap().unwrap();
        assert_eq!(request.vault, root);
        assert!(matches!(request.action, Action::Status));
        cli_ipc::write_response(&mut stream, result).await.unwrap();
        assert_eq!(work.await.unwrap()["desktop"], expected);
    }
}

#[tokio::test]
async fn doctor_succeeds_after_earlier_piped_errors_on_the_same_listener() {
    let vault = vault(false);
    let mut listener = cli_ipc::Listener::bind(&vault.home).unwrap();
    let root = vault.root.clone();
    let server = tokio::spawn(async move {
        for _ in 0..3 {
            let mut stream = tokio::time::timeout(Duration::from_secs(10), listener.accept())
                .await
                .unwrap()
                .unwrap();
            let request = cli_ipc::read_request(&mut stream).await.unwrap();
            let result = match request {
                Ok(req) if matches!(req.action, Action::Status) => {
                    assert_eq!(req.vault, root);
                    Ok(Payload::Status { holds_lease: true })
                }
                Ok(_) => Err("vaultNotActive".to_owned()),
                Err(code) => Err(code.to_owned()),
            };
            cli_ipc::write_response(&mut stream, result).await.unwrap();
        }
    });

    for (version, expected) in [
        (cli_ipc::VERSION, "vaultNotActive"),
        (cli_ipc::VERSION + 1, "desktopProtocolVersion"),
    ] {
        let res = cli_ipc::dispatch(
            &vault.home,
            cli_ipc::Request {
                version,
                vault: vault.root.clone(),
                action: Action::Recover,
            },
        )
        .await;
        assert!(matches!(res, Err(ref code) if code == expected));
    }

    let report = tokio::task::spawn_blocking(move || vault.ok(&["doctor"]))
        .await
        .unwrap();
    server.await.unwrap();
    assert_eq!(
        report["desktop"],
        json!({"reachable": true, "protocol": "match", "holdsLease": true})
    );
}
