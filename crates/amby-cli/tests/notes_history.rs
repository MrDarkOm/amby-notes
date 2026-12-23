//! MCP contract for working inside a note: fragment edits, outline and sections, versions,
//! opening in desktop Amby, and deleting a database row (docs/mcp.md).

mod common;

use common::*;
use serde_json::json;
use std::fs;

const WRITE: Option<&str> = Some("--allow-write");
const PROJECTS: Option<&str> = Some("--allow-write=Projects");

#[test]
fn n1_new_tools_are_offered_by_grant() {
    let vault = vault(true);
    let read_only = vault.tool_names(None);
    for name in [
        "get_outline",
        "read_section",
        "list_versions",
        "read_version",
        "open_in_amby",
    ] {
        assert!(read_only.contains(&name.to_owned()), "{name}");
    }
    for name in ["edit_note", "restore_version", "delete_database_row"] {
        assert!(!read_only.contains(&name.to_owned()), "{name}");
        assert!(vault.tool_names(WRITE).contains(&name.to_owned()), "{name}");
    }
}

#[test]
fn n2_edit_note_replaces_one_fragment_and_keeps_the_crlf_header() {
    let vault = vault(true);
    let preview = vault.tool(
        WRITE,
        "edit_note",
        json!({"path":"Projects/Meeting.md","oldText":"Agenda for","newText":"Notes on","dryRun":true}),
    );
    assert_eq!(preview["replacements"], 1, "{preview}");
    assert!(
        preview["diff"]
            .as_str()
            .is_some_and(|d| d.contains("+Notes on")),
        "{preview}"
    );
    assert_eq!(vault.read("Projects/Meeting.md"), MEETING);

    let done = vault.tool(
        WRITE,
        "edit_note",
        json!({"path":"Projects/Meeting.md","oldText":"# Meeting\n\nAgenda","newText":"# Meeting\n\nThe agenda"}),
    );
    assert!(done["snapshotId"].is_string(), "{done}");
    assert_eq!(
        vault.read("Projects/Meeting.md"),
        MEETING.replace("\r\nAgenda", "\r\nThe agenda")
    );

    for (old, code) in [("status: active", "textNotFound"), ("e", "textNotUnique")] {
        let refused = vault.tool(
            WRITE,
            "edit_note",
            json!({"path":"Projects/Meeting.md","oldText":old,"newText":"x"}),
        );
        assert_eq!(refused["error"], code, "{refused}");
    }
    let outside = vault.tool(
        PROJECTS,
        "edit_note",
        json!({"path":"Daily/My note.md","oldText":"a","newText":"b"}),
    );
    assert!(outside["error"].is_string(), "{outside}");
}

#[test]
fn n3_an_ai_edit_is_listed_and_restored() {
    let vault = vault(true);
    vault.tool(
        WRITE,
        "edit_note",
        json!({"path":"Projects/Meeting.md","oldText":"Agenda","newText":"Plan"}),
    );
    let versions = vault.tool(None, "list_versions", json!({"path":"Projects/Meeting.md"}));
    assert_eq!(versions["versions"][0]["reason"], "ai-edit", "{versions}");
    let id = versions["versions"][0]["id"]
        .as_str()
        .unwrap_or_else(|| panic!("{versions}"))
        .to_owned();
    let text = vault.tool(None, "read_version", json!({"id":id}));
    assert_eq!(text["content"], MEETING, "{text}");

    let read_only = vault.tool(None, "restore_version", json!({"id":id}));
    assert!(read_only["error"].is_string(), "{read_only}");
    let preview = vault.tool(WRITE, "restore_version", json!({"id":id,"dryRun":true}));
    assert_eq!(preview["changed"], true, "{preview}");
    assert_ne!(vault.read("Projects/Meeting.md"), MEETING);
    let restored = vault.tool(PROJECTS, "restore_version", json!({"id":id}));
    assert_eq!(restored["restored"], true, "{restored}");
    assert_eq!(vault.read("Projects/Meeting.md"), MEETING);
    let after = vault.tool(None, "list_versions", json!({"path":"Projects/Meeting.md"}));
    assert_eq!(after["total"], 2, "{after}");
}

#[test]
fn n4_outline_and_section_read_a_note_by_parts() {
    let vault = vault(true);
    fs::write(
        vault.root.join("Projects/Long.md"),
        "# Long\nintro\n## Goals\none\n### Detail\ntwo\n## Risks\nthree\n",
    )
    .unwrap_or_else(|error| panic!("{error}"));
    let outline = vault.tool(None, "get_outline", json!({"path":"Projects/Long.md"}));
    assert_eq!(outline["total"], 4, "{outline}");
    assert_eq!(
        outline["headings"][1],
        json!({"level":2,"text":"Goals","line":3})
    );
    let goals = vault.tool(
        None,
        "read_section",
        json!({"path":"Projects/Long.md","heading":"goals"}),
    );
    assert_eq!(
        goals["content"], "## Goals\none\n### Detail\ntwo\n",
        "{goals}"
    );
    let missing = vault.tool(
        None,
        "read_section",
        json!({"path":"Projects/Long.md","heading":"Nope"}),
    );
    assert_eq!(missing["error"], "headingNotFound", "{missing}");
}

#[test]
fn n5_open_in_amby_refuses_hidden_and_missing_notes() {
    let vault = vault(true);
    for path in [".amby/properties/layout.json", "Projects/Nope.md"] {
        let refused = vault.tool(None, "open_in_amby", json!({"path":path}));
        assert!(refused["error"].is_string(), "{path}: {refused}");
    }
}

#[test]
fn n6_delete_database_row_previews_inside_the_grant_only() {
    let vault = vault(true);
    fs::create_dir_all(vault.root.join("Projects/Work")).unwrap_or_else(|error| panic!("{error}"));
    let db = vault.tool(
        WRITE,
        "create_database",
        json!({"parent":"Daily","name":"Log"}),
    );
    let db_id = db["databaseId"].as_str().unwrap_or_else(|| panic!("{db}"));
    let row = vault.tool(
        WRITE,
        "create_database_row",
        json!({"databaseId":db_id,"title":"Entry"}),
    );
    let request = json!({"databaseId":db_id,"noteId":row["noteId"],"dryRun":true});
    let preview = vault.tool(WRITE, "delete_database_row", request.clone());
    assert_eq!(preview["destination"], "systemTrash", "{preview}");
    assert_eq!(preview["affectedPaths"], json!([row["path"]]), "{preview}");
    let outside = vault.tool(PROJECTS, "delete_database_row", request);
    assert_eq!(outside["error"], "outsideWriteScope", "{outside}");
    let missing = vault.tool(
        WRITE,
        "delete_database_row",
        json!({"databaseId":db_id,"noteId":"01JC0000000000000000000099","dryRun":true}),
    );
    assert!(missing["error"].is_string(), "{missing}");
    assert!(vault
        .root
        .join(row["path"].as_str().unwrap_or_default())
        .exists());
}

#[test]
fn n7_a_subscribed_note_reports_its_change_and_an_unsubscribed_one_does_not() {
    use std::io::{BufRead, BufReader, Write};
    use std::process::{Command, Stdio};
    use std::sync::mpsc;
    use std::time::Duration;

    let vault = vault(true);
    let mut child = Command::new(env!("CARGO_BIN_EXE_amby"))
        .env("AMBY_APP_DATA_DIR", &vault.home)
        .arg("--vault")
        .arg(&vault.root)
        .arg("mcp")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap_or_else(|error| panic!("{error}"));
    let mut input = child.stdin.take().unwrap_or_else(|| panic!("stdin"));
    let stdout = child.stdout.take().unwrap_or_else(|| panic!("stdout"));
    let (lines, received) = mpsc::channel::<serde_json::Value>();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Ok(value) = serde_json::from_str(&line) {
                if lines.send(value).is_err() {
                    return;
                }
            }
        }
    });
    let next = || {
        received
            .recv_timeout(Duration::from_secs(10))
            .unwrap_or_else(|error| panic!("no message: {error}"))
    };
    let mut send = |message: serde_json::Value| {
        writeln!(input, "{message}").unwrap_or_else(|error| panic!("{error}"));
    };
    send(
        json!({"jsonrpc":"2.0","id":0,"method":"initialize","params":{
        "protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}),
    );
    let init = next();
    assert_eq!(
        init["result"]["capabilities"]["resources"]["subscribe"], true,
        "{init}"
    );
    for (id, uri) in [
        (1, "amby://vault/Projects/Meeting.md"),
        (2, "amby://vault/Projects/Plan.md"),
    ] {
        send(json!({"jsonrpc":"2.0","id":id,"method":"resources/subscribe","params":{"uri":uri}}));
        assert_eq!(next()["result"], json!({}));
    }
    send(
        json!({"jsonrpc":"2.0","id":3,"method":"resources/subscribe","params":{"uri":"amby://vault/.amby/x.md"}}),
    );
    assert!(next()["error"].is_object());
    send(
        json!({"jsonrpc":"2.0","id":4,"method":"resources/unsubscribe","params":{"uri":"amby://vault/Projects/Plan.md"}}),
    );
    assert_eq!(next()["result"], json!({}));

    fs::write(vault.root.join("Projects/Plan.md"), "changed plan\n")
        .unwrap_or_else(|e| panic!("{e}"));
    fs::write(
        vault.root.join("Projects/Meeting.md"),
        "changed meeting, longer\n",
    )
    .unwrap_or_else(|e| panic!("{e}"));
    let note = next();
    assert_eq!(note["method"], "notifications/resources/updated", "{note}");
    assert_eq!(
        note["params"]["uri"], "amby://vault/Projects/Meeting.md",
        "{note}"
    );
    assert!(received.recv_timeout(Duration::from_millis(2500)).is_err());
    drop(send);
    drop(input);
    assert!(child.wait().unwrap_or_else(|e| panic!("{e}")).success());
}

const TASK: &str = "\u{feff}---\r\namby-id: 01JC0000000000000000000009\r\n---\r\n# Task\r\n\r\n## Acceptance criteria\r\n\r\n- [ ] one\r\n- [X] two\r\n\r\n## Notes\r\n\r\nold\r\n";

fn task_vault() -> Vault {
    let vault = vault(true);
    fs::write(vault.root.join("Projects/Task.md"), TASK).unwrap_or_else(|error| panic!("{error}"));
    vault
}

#[test]
fn n6_edit_section_is_a_write_tool_hidden_without_a_grant() {
    let vault = task_vault();
    assert!(!vault.tool_names(None).contains(&"edit_section".to_owned()));
    assert!(vault.tool_names(WRITE).contains(&"edit_section".to_owned()));
    let refused = vault.tool(
        None,
        "edit_section",
        json!({"path":"Projects/Task.md","heading":"Notes","append":"x"}),
    );
    assert!(refused["error"].is_string(), "{refused}");
    assert_eq!(vault.read("Projects/Task.md"), TASK);
}

#[test]
fn n7_edit_section_appends_replaces_and_ticks_keeping_bom_and_crlf() {
    let vault = task_vault();
    let snapshots = vault.snapshots();
    let ticked = vault.tool(
        WRITE,
        "edit_section",
        json!({"path":"Projects/Task.md","heading":"acceptance criteria","check":[1,2]}),
    );
    assert_eq!(ticked["changed"], true, "{ticked}");
    assert!(ticked["snapshotId"].is_string(), "{ticked}");
    // `[X]` stays as it was; only the unchecked item changes.
    assert_eq!(
        vault.read("Projects/Task.md"),
        TASK.replace("- [ ] one", "- [x] one")
    );
    assert_eq!(vault.snapshots(), snapshots + 1);
    let versions = vault.tool(WRITE, "list_versions", json!({"path":"Projects/Task.md"}));
    assert_eq!(versions["versions"][0]["reason"], "ai-edit", "{versions}");

    let unticked = vault.tool(
        PROJECTS,
        "edit_section",
        json!({"path":"Projects/Task.md","heading":"Acceptance criteria","uncheck":[1],"check":[2]}),
    );
    assert_eq!(unticked["changed"], true, "{unticked}");
    assert!(vault
        .read("Projects/Task.md")
        .contains("- [ ] one\r\n- [X] two"));

    let appended = vault.tool(
        WRITE,
        "edit_section",
        json!({"path":"Projects/Task.md","heading":"Notes","append":"more"}),
    );
    assert_eq!(appended["changed"], true, "{appended}");
    assert!(vault
        .read("Projects/Task.md")
        .ends_with("## Notes\r\n\r\nold\r\nmore\r\n"));
    let replaced = vault.tool(
        WRITE,
        "edit_section",
        json!({"path":"Projects/Task.md","heading":"Notes","replace":"fresh\nlines"}),
    );
    assert_eq!(replaced["changed"], true, "{replaced}");
    let text = vault.read("Projects/Task.md");
    assert!(
        text.ends_with("## Notes\r\n\r\nfresh\r\nlines\r\n"),
        "{text:?}"
    );
    assert!(text.starts_with("\u{feff}---\r\namby-id:"));

    // The same state again changes nothing and takes no snapshot.
    let count = vault.snapshots();
    let again = vault.tool(
        WRITE,
        "edit_section",
        json!({"path":"Projects/Task.md","heading":"Acceptance criteria","uncheck":[1]}),
    );
    assert_eq!(again["changed"], false, "{again}");
    assert_eq!(vault.snapshots(), count);
}

#[test]
fn n8_edit_section_previews_without_writing() {
    let vault = task_vault();
    let snapshots = vault.snapshots();
    let preview = vault.tool(
        WRITE,
        "edit_section",
        json!({"path":"Projects/Task.md","heading":"Notes","append":"- fresh","dryRun":true}),
    );
    assert_eq!(preview["dryRun"], true, "{preview}");
    assert!(
        preview["diff"]
            .as_str()
            .is_some_and(|diff| diff.contains("+- fresh")),
        "{preview}"
    );
    assert_eq!(vault.read("Projects/Task.md"), TASK);
    assert_eq!(vault.snapshots(), snapshots);
}

#[test]
fn n9_edit_section_refuses_clearly() {
    let vault = task_vault();
    fs::write(vault.root.join("Projects/Twice.md"), "## A\n1\n## A\n2\n")
        .unwrap_or_else(|error| panic!("{error}"));
    for (path, extra, code) in [
        (
            "Projects/Task.md",
            json!({"heading":"Nope","append":"x"}),
            "headingNotFound",
        ),
        (
            "Projects/Task.md",
            json!({"heading":"Notes","check":[1]}),
            "itemNotFound",
        ),
        (
            "Projects/Task.md",
            json!({"heading":"Acceptance criteria","check":[3]}),
            "itemNotFound",
        ),
        (
            "Projects/Twice.md",
            json!({"heading":"A","append":"x"}),
            "headingNotUnique",
        ),
        (
            "Projects/Task.md",
            json!({"heading":"Notes"}),
            "invalidArguments",
        ),
        (
            "Projects/Task.md",
            json!({"heading":"Notes","append":"x","replace":"y"}),
            "invalidArguments",
        ),
        (
            "Projects/Task.md",
            json!({"heading":"Notes","append":"x","check":[1]}),
            "invalidArguments",
        ),
        (
            "Projects/Task.md",
            json!({"heading":"Notes","check":[0]}),
            "invalidArguments",
        ),
        (
            "Projects/Task.md",
            json!({"heading":"Notes","check":[]}),
            "invalidArguments",
        ),
        (
            "Projects/Gone.md",
            json!({"heading":"Notes","append":"x"}),
            "notFound",
        ),
    ] {
        let mut arguments = extra;
        arguments["path"] = json!(path);
        let refused = vault.tool(WRITE, "edit_section", arguments.clone());
        assert_eq!(refused["error"], code, "{arguments}: {refused}");
    }
    assert_eq!(vault.read("Projects/Task.md"), TASK);
    let second = vault.tool(
        WRITE,
        "edit_section",
        json!({"path":"Projects/Twice.md","heading":"A","occurrence":2,"append":"x"}),
    );
    assert_eq!(second["changed"], true, "{second}");
    assert_eq!(vault.read("Projects/Twice.md"), "## A\n1\n## A\n2\nx\n");
}

#[test]
fn n10_edit_section_stays_inside_a_folder_grant() {
    let vault = task_vault();
    let outside = vault.tool(
        Some("--allow-write=Daily"),
        "edit_section",
        json!({"path":"Projects/Task.md","heading":"Notes","append":"x"}),
    );
    assert_eq!(outside["error"], "accessDenied", "{outside}");
    assert_eq!(vault.read("Projects/Task.md"), TASK);
}
