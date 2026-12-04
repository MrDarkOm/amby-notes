//! Authoring from the command line: options and fields of a database, rows named by a Key,
//! section edits of a note, and the clearer refusals (docs/cli.md).
#![allow(
    clippy::unwrap_used,
    reason = "a fixture that cannot be set up fails the test"
)]

mod common;

use common::{vault, Vault};
use serde_json::{json, Value};
use std::fs;

fn tasks() -> Vault {
    let vault = vault(false);
    vault.ok(&["db", "create", ".", "Tasks"]);
    vault.ok(&["db", "field", "add", "Tasks", "Key", "--type", "text"]);
    vault.ok(&[
        "db", "field", "add", "Tasks", "Status", "--type", "status", "--option", "To Do",
        "--option", "Done",
    ]);
    vault
}

fn manifest(vault: &Vault) -> String {
    vault.read("Tasks/Tasks.json")
}

fn stderr(vault: &Vault, args: &[&str]) -> (Option<i32>, String) {
    let output = vault.run(args);
    (
        output.status.code(),
        String::from_utf8(output.stderr).unwrap(),
    )
}

#[test]
fn a_field_is_added_with_its_type_and_options_and_a_preview_writes_nothing() {
    let vault = tasks();
    let before = manifest(&vault);
    let preview = vault.ok(&[
        "db",
        "field",
        "add",
        "Tasks",
        "Area",
        "--type",
        "multi-select",
        "--option",
        "A",
        "--option",
        "B",
        "--dry-run",
    ]);
    assert_eq!(preview["dryRun"], true);
    assert_eq!(preview["name"], "Area");
    assert_eq!(preview["propertyType"], "multiSelect");
    assert_eq!(manifest(&vault), before);

    let made = vault.ok(&[
        "db",
        "field",
        "add",
        "Tasks",
        "Area",
        "--type",
        "multi-select",
        "--option",
        "A",
        "--option",
        "B",
    ]);
    assert_eq!(made["name"], "Area");
    let shown = String::from_utf8(vault.run(&["db", "show", "Tasks"]).stdout).unwrap();
    assert!(shown.contains("Area\tmultiSelect\tA, B"), "{shown}");

    // A name in use, a type that does not exist and a field without a type are refused.
    let (exit, reply) = vault.json(&["db", "field", "add", "Tasks", "area", "--type", "text"]);
    assert_eq!(exit, Some(6), "{reply}");
    assert_eq!(reply["error"]["code"], "propertyExists");
    let (exit, reply) = vault.json(&["db", "field", "add", "Tasks", "Zed", "--type", "formula"]);
    assert_eq!(exit, Some(1), "{reply}");
    assert_eq!(reply["error"]["code"], "unsupportedProperty");
    let (exit, reply) = vault.json(&["db", "field", "add", "Tasks", "Zed"]);
    assert_eq!(exit, Some(2), "{reply}");
    assert_eq!(reply["error"]["code"], "usage");
}

#[test]
fn an_option_is_added_by_a_command_and_a_typo_is_still_refused() {
    let vault = tasks();
    let refused = vault.json(&["db", "new", "Tasks", "One", "--set", "Status=Blocked"]);
    assert_eq!(refused.0, Some(2), "{}", refused.1);
    assert_eq!(refused.1["error"]["code"], "unknownOption");
    assert_eq!(
        refused.1["error"]["options"],
        serde_json::json!(["To Do", "Done"])
    );

    let before = manifest(&vault);
    let preview = vault.ok(&[
        "db",
        "option",
        "add",
        "Tasks",
        "Status",
        "Blocked",
        "--dry-run",
    ]);
    assert_eq!(preview["dryRun"], true);
    assert_eq!(preview["option"]["name"], "Blocked");
    assert_eq!(manifest(&vault), before);

    let added = vault.ok(&[
        "db",
        "option",
        "add",
        "Tasks",
        "Status",
        "Blocked",
        "--color",
        "#ef4444",
        "--group",
        "inProgress",
    ]);
    assert_eq!(added["option"]["name"], "Blocked");
    assert_eq!(added["option"]["color"], "#ef4444");
    assert_eq!(added["option"]["group"], "inProgress");
    let row = vault.ok(&["db", "new", "Tasks", "One", "--set", "Status=Blocked"]);
    assert_eq!(row["values"]["Status"], "Blocked");

    // The same name again, a bad colour and a property without options are refused.
    let (exit, code) = vault.error(&["db", "option", "add", "Tasks", "Status", "blocked"]);
    assert_eq!((exit, code.as_str()), (Some(6), "optionExists"));
    let (exit, code) = vault.error(&[
        "db", "option", "add", "Tasks", "Status", "X", "--color", "red",
    ]);
    assert_eq!((exit, code.as_str()), (Some(2), "invalidValue"));
    let (exit, code) = vault.error(&["db", "option", "add", "Tasks", "Key", "X"]);
    assert_eq!((exit, code.as_str()), (Some(1), "unsupportedProperty"));
    // The typo protection of a value is unchanged.
    let (exit, code) = vault.error(&["db", "set", "Tasks", "One", "Status", "Blokced"]);
    assert_eq!((exit, code.as_str()), (Some(2), "unknownOption"));
}

#[test]
fn a_property_without_options_says_so_instead_of_listing_nothing() {
    let vault = tasks();
    vault.ok(&["db", "field", "add", "Tasks", "Area", "--type", "select"]);
    let (exit, text) = stderr(&vault, &["db", "new", "Tasks", "One", "--set", "Area=x"]);
    assert_eq!(exit, Some(2), "{text}");
    assert!(text.contains("no options yet"), "{text}");
    assert!(text.contains("amby db option add"), "{text}");
    assert!(!text.contains("Choose one of these"), "{text}");
    let (_, text) = stderr(
        &vault,
        &[
            "db", "new", "Tasks", "One", "--set", "Area=x", "--lang", "ru",
        ],
    );
    assert!(text.contains("пока нет вариантов"), "{text}");
    assert!(!text.contains("Выберите из этих"), "{text}");
}

#[test]
fn a_row_is_named_by_the_value_of_its_key_property() {
    let vault = tasks();
    vault.ok(&["db", "new", "Tasks", "Alpha", "--set", "Key=TASK-1"]);
    vault.ok(&["db", "new", "Tasks", "Beta", "--set", "Key=TASK-2"]);
    vault.ok(&["db", "new", "Tasks", "Twin A", "--set", "Key=DUP"]);
    vault.ok(&["db", "new", "Tasks", "Twin B", "--set", "Key=DUP"]);
    let set = vault.ok(&["db", "set", "Tasks", "TASK-1", "Status", "Done"]);
    assert_eq!(set["title"], "Alpha");
    // Any case finds the row; a title that happens to be the key never beats the exact key.
    assert_eq!(
        vault.ok(&["db", "set", "Tasks", "task-2", "Status", "Done"])["title"],
        "Beta"
    );
    assert!(vault.read("Tasks/Alpha.md").contains("Done"));
    let cat = vault.run(&["db", "cat", "Tasks", "TASK-2"]);
    assert!(cat.status.success(), "{cat:?}");
    // A relation target is named the same way.
    let (exit, reply) = vault.json(&["db", "set", "Tasks", "DUP", "Status", "Done"]);
    assert_eq!(exit, Some(4), "{reply}");
    assert_eq!(reply["error"]["code"], "ambiguousNote");
    assert_eq!(reply["error"]["candidates"].as_array().unwrap().len(), 2);
    let (exit, code) = vault.error(&["db", "set", "Tasks", "TASK-9", "Status", "Done"]);
    assert_eq!((exit, code.as_str()), (Some(3), "notFound"));
}

#[test]
fn a_relation_to_an_archived_row_shows_its_title() {
    let vault = vault(false);
    vault.ok(&["db", "create", ".", "Tasks", "--kind", "task-board"]);
    vault.ok(&["db", "new", "Tasks", "Alpha"]);
    vault.ok(&["db", "new", "Tasks", "Beta"]);
    vault.ok(&["db", "link", "Tasks", "Alpha", "Depends on", "Beta"]);
    let archived = vault.ok(&["archive", "Tasks/Beta.md"]);
    assert_eq!(archived["source"], "Tasks/Beta.md");
    let rows = vault.ok(&["db", "rows", "Tasks"]);
    let alpha = rows["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["title"] == "Alpha")
        .unwrap();
    assert_eq!(
        alpha["display"]["Depends on"],
        serde_json::json!(["Beta"]),
        "{rows}"
    );
    let text = String::from_utf8(vault.run(&["db", "rows", "Tasks"]).stdout).unwrap();
    assert!(text.contains("Depends on=Beta"), "{text}");
}

#[test]
fn a_title_with_a_forbidden_character_is_refused_with_the_characters() {
    let vault = tasks();
    let before = manifest(&vault);
    let (exit, reply) = vault.json(&["db", "new", "Tasks", "Fix: a/b"]);
    assert_eq!(exit, Some(2), "{reply}");
    assert_eq!(reply["error"]["code"], "invalidTitle");
    assert_eq!(reply["error"]["characters"], serde_json::json!([":", "/"]));
    let (_, text) = stderr(&vault, &["db", "new", "Tasks", "Fix: a/b"]);
    assert!(text.contains("[invalidTitle]"), "{text}");
    assert!(!text.contains("Invalid arguments"), "{text}");
    assert!(text.contains(":, /"), "{text}");
    let (_, russian) = stderr(&vault, &["db", "new", "Tasks", "Fix: a/b", "--lang", "ru"]);
    assert!(russian.contains("имя файла"), "{russian}");
    assert_eq!(manifest(&vault), before);
    assert!(!vault.root.join("Tasks/Fix").exists());
    // A title that only needs trimming is still fine.
    vault.ok(&["db", "new", "Tasks", "Fix - a-b"]);
}

#[test]
fn archive_and_restore_name_the_real_places() {
    let vault = vault(false);
    let archived = String::from_utf8(vault.run(&["archive", "Projects/Plan.md"]).stdout).unwrap();
    assert_eq!(
        archived.lines().next().unwrap(),
        "Projects/Plan.md → .amby/archive/Projects/Plan.md"
    );
    let restored = String::from_utf8(vault.run(&["restore", "Projects/Plan.md"]).stdout).unwrap();
    assert_eq!(
        restored.lines().next().unwrap(),
        ".amby/archive/Projects/Plan.md → Projects/Plan.md"
    );
    // The JSON keeps the identifiers `restore` takes.
    let data = vault.ok(&["archive", "Projects/Plan.md"]);
    assert_eq!(data["destination"], "Projects/Plan.md");
}

#[test]
fn a_changed_cell_message_is_a_whole_sentence() {
    let vault = tasks();
    vault.ok(&["db", "new", "Tasks", "One", "--set", "Key=K-1"]);
    for (args, ends) in [
        (
            vec!["db", "set", "Tasks", "One", "Key", "x", "--if", "wrong"],
            ".",
        ),
        (
            vec![
                "db", "set", "Tasks", "One", "Key", "x", "--if", "wrong", "--lang", "ru",
            ],
            ".",
        ),
    ] {
        let (exit, text) = stderr(&vault, &args);
        assert_eq!(exit, Some(6), "{text}");
        let first = text.lines().next().unwrap();
        let sentence = first.strip_suffix(" [valueChanged]").unwrap();
        assert!(sentence.ends_with(ends), "{first}");
    }
}

#[test]
fn a_note_path_without_the_extension_names_the_note() {
    let vault = vault(false);
    fs::write(vault.home.join("more.md"), "More.\n").unwrap();
    let more = vault.home.join("more.md");
    let more = more.to_str().unwrap();
    let appended = vault.ok(&["append", "Projects/Plan", "--file", more]);
    assert_eq!(appended["path"], "Projects/Plan.md");
    assert!(vault.read("Projects/Plan.md").ends_with("More.\n"));
    let cat = vault.ok(&["cat", "Projects/Plan"]);
    assert_eq!(cat["note"]["path"], "Projects/Plan.md");
    vault.ok(&["prop", "list", "Projects/Plan"]);
    vault.ok(&["info", "Projects/Plan"]);
    let (exit, code) = vault.error(&["append", "Projects/Nothing", "--file", more]);
    assert_eq!((exit, code.as_str()), (Some(3), "notFound"));
}

const SECTIONED: &str = "\u{feff}---\r\namby-id: 01JC0000000000000000000009\r\n---\r\n# Task\r\n\r\n## Acceptance criteria\r\n\r\n- [ ] one\r\n- [ ] two\r\n\r\n## Notes\r\n\r\nold\r\n";

fn sectioned() -> Vault {
    let vault = vault(false);
    fs::write(vault.root.join("Projects/Task.md"), SECTIONED).unwrap();
    vault
}

#[test]
fn a_section_is_extended_replaced_and_ticked_without_touching_the_rest() {
    let vault = sectioned();
    let snapshots = vault.snapshots();
    let ticked = vault.ok(&[
        "section",
        "Projects/Task",
        "Acceptance criteria",
        "--check",
        "2",
    ]);
    assert_eq!(ticked["changed"], true);
    assert_eq!(
        vault.read("Projects/Task.md"),
        SECTIONED.replace("- [ ] two", "- [x] two")
    );
    assert_eq!(vault.snapshots(), snapshots + 1);
    let listed = vault.ok(&["history", "list", "Projects/Task.md"]);
    assert_eq!(listed["versions"][0]["reason"], "cli-edit", "{listed}");
    // The same state again changes nothing and takes no snapshot.
    let again = vault.ok(&[
        "section",
        "Projects/Task",
        "Acceptance criteria",
        "--check",
        "2",
    ]);
    assert_eq!(again["changed"], false);
    assert_eq!(vault.snapshots(), snapshots + 1);
    vault.ok(&[
        "section",
        "Task",
        "Acceptance criteria",
        "--uncheck",
        "2",
        "--check",
        "1",
    ]);
    assert_eq!(
        vault.read("Projects/Task.md"),
        SECTIONED.replace("- [ ] one", "- [x] one")
    );

    vault.ok(&[
        "section",
        "Task",
        "Acceptance criteria",
        "--append",
        "- [ ] three",
    ]);
    assert!(vault
        .read("Projects/Task.md")
        .contains("- [ ] two\r\n- [ ] three\r\n\r\n## Notes\r\n"));
    vault.ok(&["section", "Task", "Notes", "--replace", "fresh\nlines"]);
    assert!(vault
        .read("Projects/Task.md")
        .ends_with("## Notes\r\n\r\nfresh\r\nlines\r\n"));
    assert!(vault
        .read("Projects/Task.md")
        .starts_with("\u{feff}---\r\namby-id:"));

    // Text from a file, and a preview that writes nothing.
    let text = vault.home.join("section.md");
    fs::write(&text, "from a file\n").unwrap();
    let before = vault.read("Projects/Task.md");
    let preview = vault.ok(&[
        "section",
        "Task",
        "Notes",
        "--append",
        "-",
        "--file",
        text.to_str().unwrap(),
        "--dry-run",
    ]);
    assert_eq!(preview["dryRun"], true);
    assert!(preview["diff"].as_str().unwrap().contains("+from a file"));
    assert_eq!(vault.read("Projects/Task.md"), before);
}

#[test]
fn a_section_edit_refuses_what_it_cannot_do_clearly() {
    let vault = sectioned();
    let before = vault.read("Projects/Task.md");
    for (args, exit, code) in [
        (
            vec!["section", "Task", "Nope", "--append", "x"],
            3,
            "headingNotFound",
        ),
        (
            vec!["section", "Task", "Notes", "--check", "1"],
            3,
            "itemNotFound",
        ),
        (
            vec!["section", "Task", "Acceptance criteria", "--check", "3"],
            3,
            "itemNotFound",
        ),
        (
            vec![
                "section",
                "Task",
                "Notes",
                "--append",
                "x",
                "--replace",
                "y",
            ],
            2,
            "usage",
        ),
        (
            vec!["section", "Task", "Notes", "--append", "x", "--check", "1"],
            2,
            "usage",
        ),
        (vec!["section", "Task", "Notes", "--check", "0"], 2, "usage"),
        (
            vec!["section", "Task", "Notes", "--file", "x.md"],
            2,
            "usage",
        ),
    ] {
        let (status, got) = vault.error(&args);
        assert_eq!((status, got.as_str()), (Some(exit), code), "{args:?}");
    }
    assert_eq!(vault.read("Projects/Task.md"), before);
    // Two equal headings need --occurrence.
    fs::write(vault.root.join("Projects/Twice.md"), "## A\n1\n## A\n2\n").unwrap();
    let (status, code) = vault.error(&["section", "Twice", "A", "--append", "x"]);
    assert_eq!((status, code.as_str()), (Some(4), "headingNotUnique"));
    vault.ok(&[
        "section",
        "Twice",
        "A",
        "--append",
        "x",
        "--occurrence",
        "2",
    ]);
    assert_eq!(vault.read("Projects/Twice.md"), "## A\n1\n## A\n2\nx\n");
    // The read form is unchanged.
    let read = vault.ok(&["section", "Twice", "A", "--occurrence", "1"]);
    assert_eq!(read["content"], "## A\n1\n");
    let _: Value = read;
}

#[test]
fn mcp_adds_an_option_only_with_a_write_grant_and_checks_the_revision() {
    let vault = tasks();
    assert!(!vault
        .tool_names(None)
        .contains(&"add_database_option".to_owned()));
    assert!(vault
        .tool_names(Some("--allow-write"))
        .contains(&"add_database_option".to_owned()));
    let read = |vault: &Vault| vault.tool(None, "read_database", json!({"databaseId":"Tasks"}));
    let revision = |vault: &Vault| read(vault)["database"]["revision"].clone();
    let id = read(&vault)["database"]["databaseId"].clone();
    let call = |vault: &Vault, revision: Value, extra: Value| {
        let id = id.clone();
        let mut arguments = json!({"databaseId":id,"propertyId":"status","name":"Blocked",
            "expectedRevision":revision});
        for (key, value) in extra.as_object().unwrap() {
            arguments[key] = value.clone();
        }
        vault.tool(Some("--allow-write"), "add_database_option", arguments)
    };
    let before = manifest(&vault);
    let preview = call(&vault, revision(&vault), json!({"dryRun": true}));
    assert_eq!(preview["dryRun"], true, "{preview}");
    assert_eq!(manifest(&vault), before);
    let stale = call(&vault, json!("stale"), json!({}));
    assert_eq!(stale["error"], "revisionConflict", "{stale}");
    let added = call(&vault, revision(&vault), json!({"group": "done"}));
    assert_eq!(added["option"]["name"], "Blocked", "{added}");
    assert_eq!(added["option"]["group"], "done");
    let again = call(&vault, added["revision"].clone(), json!({}));
    assert_eq!(again["error"], "optionExists", "{again}");
    // A property field added over MCP can be previewed too.
    let preview = vault.tool(
        Some("--allow-write"),
        "add_database_property",
        json!({"databaseId":id,"name":"Area","propertyType":"text",
            "expectedRevision":revision(&vault),"dryRun":true}),
    );
    assert_eq!(preview["dryRun"], true, "{preview}");
}
