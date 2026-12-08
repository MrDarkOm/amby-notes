//! Absolute vault paths must behave like their vault-relative counterparts.
#![allow(
    clippy::unwrap_used,
    reason = "a fixture that cannot be set up fails the test"
)]

mod common;

use common::{vault, MEETING};
use serde_json::{json, Value};
use std::fs;
use std::process::Command;

#[test]
fn absolute_note_reads() {
    let vault = vault(false);
    let note = vault.root.join("Projects/Meeting.md");
    let note = note.to_str().unwrap();
    let cat = vault.run(&["cat", note]);
    assert!(cat.status.success(), "{cat:?}");
    assert_eq!(cat.stdout, MEETING.as_bytes());
    assert_eq!(
        vault.ok(&["section", note, "Meeting"]),
        vault.ok(&["section", "Projects/Meeting.md", "Meeting"])
    );
}

#[test]
fn absolute_note_edits() {
    let vault = vault(false);
    let note = vault.root.join("Projects/Meeting.md");
    let note = note.to_str().unwrap();
    vault.ok(&["section", note, "Meeting", "--replace", "New agenda"]);
    assert!(vault.read("Projects/Meeting.md").contains("New agenda"));
    let input = vault.home.join("append.txt");
    fs::write(&input, "Follow up").unwrap();
    vault.ok(&["append", note, "--file", input.to_str().unwrap()]);
    assert!(vault.read("Projects/Meeting.md").contains("Follow up"));
}

#[test]
fn absolute_structural_preview() {
    let vault = vault(false);
    let note = vault.root.join("Projects/Meeting.md");
    assert_eq!(
        vault.ok(&["rename", note.to_str().unwrap(), "Minutes", "--dry-run"]),
        vault.ok(&["rename", "Projects/Meeting.md", "Minutes", "--dry-run"])
    );
    assert_eq!(vault.read("Projects/Meeting.md"), MEETING);
}

#[test]
fn absolute_database_row() {
    let vault = vault(false);
    vault.ok(&["db", "create", vault.root.to_str().unwrap(), "Tasks"]);
    vault.ok(&["db", "new", "Tasks", "One"]);
    let database = vault.root.join("Tasks");
    let row = database.join("One.md");
    assert_eq!(
        vault.ok(&[
            "db",
            "cat",
            database.to_str().unwrap(),
            row.to_str().unwrap()
        ]),
        vault.ok(&["db", "cat", "Tasks", "Tasks/One.md"])
    );
}

#[test]
fn absolute_outside_and_service_paths_are_denied() {
    let vault = vault(true);
    let outside = vault.home.join("Outside.md");
    let hidden = vault.root.join(".amby/Hidden.md");
    for path in [&outside, &hidden] {
        fs::write(path, "# Private").unwrap();
        assert_eq!(
            vault.error(&["cat", path.to_str().unwrap()]),
            (Some(5), "accessDenied".into())
        );
    }
}

#[cfg(unix)]
#[test]
fn absolute_paths_respect_symlink_boundaries_and_accept_root_aliases() {
    use std::os::unix::fs::symlink;

    let mut vault = vault(true);
    let outside = vault.home.join("Outside.md");
    fs::write(&outside, "# Private").unwrap();
    let escape = vault.root.join("Escape.md");
    symlink(outside, &escape).unwrap();
    assert_eq!(
        vault.error(&["cat", escape.to_str().unwrap()]),
        (Some(5), "accessDenied".into())
    );

    let inside_link = vault.root.join("Inside.md");
    symlink(vault.root.join("Projects/Meeting.md"), &inside_link).unwrap();
    assert_eq!(
        vault.error(&["cat", inside_link.to_str().unwrap()]),
        (Some(5), "accessDenied".into())
    );

    let alias = vault.home.join("Alias");
    symlink(&vault.root, &alias).unwrap();
    let real_note = vault.root.join("Projects/Meeting.md");
    let alias_note = alias.join("Projects/Meeting.md");
    let expected = vault.ok(&["cat", "Projects/Meeting.md"]);
    assert_eq!(vault.ok(&["cat", alias_note.to_str().unwrap()]), expected);
    vault.root = alias;
    assert_eq!(vault.ok(&["cat", real_note.to_str().unwrap()]), expected);
}

#[test]
fn absolute_paths_keep_lookup_and_creation_rules() {
    let vault = vault(false);
    let note = vault.root.join("Projects/Meeting");
    assert_eq!(
        vault.ok(&["cat", note.to_str().unwrap()]),
        vault.ok(&["cat", "Projects/Meeting"])
    );
    let missing = vault.root.join("Projects/Missing.md");
    assert_eq!(
        vault.error(&["cat", missing.to_str().unwrap()]),
        (Some(3), "notFound".into())
    );
    let input = vault.home.join("new.txt");
    fs::write(&input, "# New note\n").unwrap();
    vault.ok(&[
        "new",
        missing.to_str().unwrap(),
        "--file",
        input.to_str().unwrap(),
    ]);
    assert!(vault.read("Projects/Missing.md").contains("# New note"));

    let folder = vault.root.join("Projects");
    assert_eq!(
        vault.ok(&["ls", folder.to_str().unwrap()]),
        vault.ok(&["ls", "Projects"])
    );
    assert_eq!(
        vault.ok(&["search", "--folder", folder.to_str().unwrap()]),
        vault.ok(&["search", "--folder", "Projects"])
    );
}

#[test]
fn absolute_root_case_follows_filesystem_identity() {
    let mut vault = vault(false);
    let selected = vault.root.join("VaultCase");
    let alternate = vault.root.join("VAULTCASE");
    fs::create_dir(&selected).unwrap();
    fs::write(selected.join("Note.md"), "# Note\n").unwrap();
    vault.root = selected;

    let note = alternate.join("Note.md");
    if alternate.is_dir() {
        assert_eq!(
            vault.ok(&["cat", note.to_str().unwrap()]),
            vault.ok(&["cat", "Note.md"])
        );
    } else {
        fs::create_dir(alternate).unwrap();
        fs::write(&note, "# Outside\n").unwrap();
        assert_eq!(
            vault.error(&["cat", note.to_str().unwrap()]),
            (Some(5), "accessDenied".into())
        );
    }
}

#[test]
fn absolute_paths_require_a_vault_except_for_standalone_view() {
    let vault = vault(false);
    let note = vault.root.join("Projects/Meeting.md");
    let note = note.to_str().unwrap();
    let run = |command| {
        Command::new(env!("CARGO_BIN_EXE_amby"))
            .env("AMBY_APP_DATA_DIR", &vault.home)
            .env_remove("AMBY_VAULT")
            .args(["--json", command, note])
            .output()
            .unwrap()
    };
    let cat = run("cat");
    assert_eq!(cat.status.code(), Some(2));
    let reply: Value = serde_json::from_slice(&cat.stdout).unwrap();
    assert_eq!(reply["error"]["code"], "vaultRequired");
    assert!(run("view").status.success());

    let result = vault.tool(None, "read_note", json!({ "id": note }));
    assert_eq!(result["error"], "notFound");
}
