#![allow(clippy::unwrap_used, reason = "an invalid test fixture fails the test")]

mod common;

use std::fs;

use amby_core::history;
use common::{vault, Vault};
use serde_json::json;

const PATH: &str = "Projects/Meeting.md";
const OTHER: &str = "Projects/Plan.md";
const ORIGINAL: &str =
    "\u{feff}---\r\namby-id: 01JC0000000000000000000001\r\n---\r\n# Meeting\r\n\r\nOriginal";
const VERSION_ID: &str = "01JC0000000000000000000001";

fn legacy(vault: &Vault) {
    let root = vault.root.join(".amby/history");
    fs::create_dir_all(&root).expect("history dir");
    fs::write(root.join(format!("{VERSION_ID}.snapshot")), ORIGINAL).expect("snapshot bytes");
    fs::write(
        root.join(format!("{VERSION_ID}.json")),
        serde_json::to_vec(&json!({
            "version": 1,
            "id": VERSION_ID,
            "source_path": PATH,
            "created_at_ms": 1,
            "reason": "cli-edit",
            "size_bytes": ORIGINAL.len(),
        }))
        .expect("legacy metadata"),
    )
    .expect("metadata file");
}

fn snapshot(vault: &Vault, before: &str, after: &str) -> String {
    let note = vault.root.join(PATH);
    fs::write(&note, before).expect("version source");
    let id = history::snapshot_before_write(&vault.root, &note, after.as_bytes(), "cli-edit")
        .expect("write fixture snapshot")
        .expect("snapshot ID");
    fs::write(note, after).expect("edit note");
    id
}

#[test]
fn list_and_show_read_legacy_history_without_migration() {
    let vault = vault(false);
    assert_eq!(
        vault.ok(&["history", "list", "Meeting"]),
        json!({"path": PATH, "versions": [], "total": 0})
    );
    assert!(!vault.root.join(".amby").exists());
    legacy(&vault);

    let listed = vault.ok(&["history", "list", "Meeting", "--limit=1"]);
    assert_eq!(listed["versions"][0]["id"], VERSION_ID);
    let output = vault.run(&["history", "show", "Meeting", VERSION_ID]);
    assert!(output.status.success(), "{output:?}");
    assert_eq!(output.stdout, ORIGINAL.as_bytes());
    let shown = vault.ok(&["history", "show", PATH, VERSION_ID]);
    assert_eq!(
        shown,
        json!({"path": PATH, "id": VERSION_ID, "content": ORIGINAL})
    );

    let (exit, refused) = vault.json(&["history", "show", OTHER, VERSION_ID]);
    assert_eq!(exit, Some(3), "{refused}");
    assert_eq!(refused["error"]["code"], "notFound");
    assert!(!vault.root.join(".amby/history/manifest.json").exists());
    assert!(!vault.root.join(".amby/history/.lock").exists());
    assert!(!vault.root.join(".amby/operation.lock").exists());
}

#[test]
fn a_read_leaves_history_recovery_journals_untouched() {
    let vault = vault(false);
    let id = snapshot(&vault, ORIGINAL, "changed");
    let journal = vault.root.join(".amby/history/snapshot-journal.json");
    fs::write(&journal, b"preserve this unfinished journal").expect("history journal");

    let listed = vault.ok(&["history", "list", PATH]);
    assert_eq!(listed["versions"][0]["id"], id);
    assert_eq!(
        vault.ok(&["history", "show", PATH, &id])["content"],
        ORIGINAL
    );
    assert_eq!(
        fs::read(journal).expect("history journal still exists"),
        b"preserve this unfinished journal"
    );
    assert_eq!(vault.read(PATH), "changed");
}

#[test]
fn mcp_version_preview_does_not_migrate_legacy_history() {
    let vault = vault(false);
    legacy(&vault);
    let note = vault.read(PATH);
    let preview = vault.tool(
        Some("--allow-write"),
        "restore_version",
        json!({"id": VERSION_ID, "dryRun": true}),
    );
    assert_eq!(preview["dryRun"], true, "{preview}");
    assert_eq!(preview["changed"], true);
    assert_eq!(vault.read(PATH), note);
    assert!(!vault.root.join(".amby/history/manifest.json").exists());
    assert!(!vault.root.join(".amby/history/.lock").exists());
    assert!(!vault.root.join(".amby/operation.lock").exists());
}

#[test]
fn mcp_version_preview_leaves_an_unfinished_history_journal_alone() {
    let vault = vault(false);
    let id = snapshot(&vault, ORIGINAL, "changed");
    let history_dir = vault.root.join(".amby/history");
    let journal = history_dir.join("snapshot-journal.json");
    let lock = history_dir.join(".lock");
    fs::remove_file(&lock).unwrap();
    fs::write(&journal, b"preserve unfinished history evidence").unwrap();
    let manifest = fs::read(history_dir.join("manifest.json")).unwrap();

    let preview = vault.tool(
        Some("--allow-write"),
        "restore_version",
        json!({"id": id, "dryRun": true}),
    );
    assert_eq!(preview["dryRun"], true, "{preview}");
    assert_eq!(
        fs::read(journal).unwrap(),
        b"preserve unfinished history evidence"
    );
    assert_eq!(
        fs::read(history_dir.join("manifest.json")).unwrap(),
        manifest
    );
    assert!(!lock.exists());
    assert!(!vault.root.join(".amby/operation.lock").exists());
    assert_eq!(vault.read(PATH), "changed");
}

#[test]
fn list_can_limit_the_result_without_changing_the_total() {
    let vault = vault(false);
    let first = snapshot(&vault, ORIGINAL, "changed");
    let second = snapshot(&vault, "changed", "latest");
    let listed = vault.ok(&["history", "list", PATH, "--limit=1"]);
    assert_eq!(listed["total"], 2);
    let versions = listed["versions"].as_array().expect("versions");
    assert_eq!(versions.len(), 1);
    // Both writes can have the same timestamp on a sufficiently fast filesystem.
    assert!(versions[0]["id"] == first || versions[0]["id"] == second);
}

#[test]
fn restore_previews_restores_exact_bytes_snapshots_current_and_rejects_other_note() {
    let vault = vault(false);
    let current =
        "\u{feff}---\r\namby-id: 01JC0000000000000000000001\r\n---\r\n# Meeting\r\n\r\nCurrent";
    let version = snapshot(&vault, ORIGINAL, current);

    // A version that belongs to Meeting must be refused when asked under Plan.
    let (exit, refused) = vault.json(&["history", "restore", OTHER, &version]);
    assert_eq!(exit, Some(3), "{refused}");
    assert_eq!(refused["error"]["code"], "notFound");
    assert_eq!(fs::read(vault.root.join(PATH)).unwrap(), current.as_bytes());

    // Malformed version ID is rejected locally as invalidArguments (exit 2) without olderDesktop.
    let (exit, invalid) = vault.json(&["history", "restore", PATH, "not-a-ulid"]);
    assert_eq!(exit, Some(2), "{invalid}");
    assert_eq!(invalid["error"]["code"], "invalidArguments");
    assert!(invalid["error"].get("olderDesktop").is_none());

    // --dry-run previews without modifying the note or adding snapshots.
    let preview = vault.ok(&["history", "restore", "Meeting", &version, "--dry-run"]);
    assert_eq!(preview["dryRun"], true);
    assert_eq!(preview["changed"], true);
    assert_eq!(preview["path"], PATH);
    assert_eq!(fs::read(vault.root.join(PATH)).unwrap(), current.as_bytes());
    assert_eq!(vault.ok(&["history", "list", PATH])["total"], 1);

    // Real restore puts ORIGINAL back byte-for-byte and saves `current` as a new safety snapshot.
    let restored = vault.ok(&["history", "restore", "Meeting", &version]);
    assert_eq!(restored["restored"], true);
    assert_eq!(restored["changed"], true);
    assert_eq!(restored["dryRun"], false);
    assert_eq!(
        fs::read(vault.root.join(PATH)).unwrap(),
        ORIGINAL.as_bytes()
    );

    let listed = vault.ok(&["history", "list", PATH]);
    assert_eq!(listed["total"], 2);
    let safety_id = listed["versions"][0]["id"].as_str().unwrap();
    assert_ne!(safety_id, version);
    assert_eq!(
        vault.ok(&["history", "show", PATH, safety_id])["content"],
        current
    );

    // Restoring the same version again is a no-op and writes no extra snapshot.
    let again = vault.ok(&["history", "restore", PATH, &version]);
    assert_eq!(again["changed"], false);
    assert!(again.get("restored").is_none());
    assert_eq!(vault.ok(&["history", "list", PATH])["total"], 2);
}

#[tokio::test]
async fn restore_delegates_to_desktop_while_vault_lease_is_held() {
    use amby_core::cli_ipc::{self, Action, Payload};
    use std::time::Duration;

    let vault = vault(false);
    let current =
        "\u{feff}---\r\namby-id: 01JC0000000000000000000001\r\n---\r\n# Meeting\r\n\r\nCurrent";
    let version = snapshot(&vault, ORIGINAL, current);
    let _lease = amby_core::structural::try_lease(&vault.root).unwrap();
    let mut listener = cli_ipc::Listener::bind(&vault.home).unwrap();
    let root = vault.root.clone();
    let version_for_cli = version.clone();
    let work = tokio::task::spawn_blocking(move || {
        let reply = vault.ok(&["history", "restore", PATH, &version_for_cli]);
        let bytes = fs::read(vault.root.join(PATH)).unwrap();
        (reply, bytes)
    });

    let mut stream = tokio::time::timeout(Duration::from_secs(10), listener.accept())
        .await
        .unwrap()
        .unwrap();
    let request = cli_ipc::read_request(&mut stream).await.unwrap().unwrap();
    assert_eq!(request.vault, root);
    match request.action {
        Action::RestoreVersion { path, id } => {
            assert_eq!(path, PATH);
            assert_eq!(id, version);
            let output = amby_core::note_versions::restore_for_note(&root, &path, &id, false)
                .expect("desktop restore");
            cli_ipc::write_response(&mut stream, Ok(Payload::RestoreVersion(output)))
                .await
                .unwrap();
        }
        _ => panic!("expected Action::RestoreVersion"),
    }
    let (reply, bytes) = work.await.unwrap();
    assert_eq!(reply["restored"], true);
    assert_eq!(bytes, ORIGINAL.as_bytes());
}
