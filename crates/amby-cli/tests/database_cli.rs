//! `amby db`: short commands for any database (docs/road/agent-tasks.md, step 4).
#![allow(
    clippy::unwrap_used,
    reason = "a fixture that cannot be set up fails the test"
)]

mod common;

use amby_core::cli_ipc;
use common::{vault, Vault};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;
use std::process::{Command, Output};
use std::time::Duration;

const WRITE: Option<&str> = Some("--allow-write");

struct Board {
    vault: Vault,
    tasks: String,
    epics: String,
}

#[test]
fn db_view_formats_the_resolved_row_and_can_show_properties() {
    let board = Board::new();
    let path = board.vault.root.join("Tasks/Read me.md");
    let content = format!(
        "\u{feff}---\r\namby-id: {}\r\ncustom: value\r\n---\r\n# Read me\r\n",
        ulid(48)
    );
    fs::write(&path, &content).unwrap();
    let view = board.vault.run(&["db", "view", "Tasks", "Read me"]);
    assert!(view.status.success(), "{view:?}");
    assert_eq!(view.stdout, "▸ Read me\n".as_bytes());
    let view = board
        .vault
        .run(&["db", "view", "Tasks", "Read me", "--props"]);
    assert!(view.status.success(), "{view:?}");
    let properties = String::from_utf8(view.stdout).unwrap();
    assert!(
        properties.ends_with("    custom: value\n\n▸ Read me\n"),
        "{properties}"
    );
    let envelope = board
        .vault
        .ok(&["db", "view", "Tasks", "Read me", "--props"]);
    assert_eq!(envelope["content"], content);
    assert_eq!(fs::read(path).unwrap(), content.as_bytes());
}

#[test]
fn view_plain_and_mouse_only_change_the_interactive_viewer() {
    let board = Board::new();
    let path = board.vault.root.join("Tasks/Read me.md");
    fs::write(
        &path,
        format!("---\namby-id: {}\n---\n# Read me\n", ulid(50)),
    )
    .unwrap();
    // Redirected output never opens the viewer, so both switches leave it unchanged.
    for args in [
        &["db", "view", "Tasks", "Read me", "--plain"][..],
        &["db", "view", "Tasks", "Read me", "--mouse"],
        &["view", "Tasks/Read me.md", "--plain", "--mouse"],
    ] {
        let view = board.vault.run(args);
        assert!(view.status.success(), "{args:?}: {view:?}");
        assert_eq!(view.stdout, "▸ Read me\n".as_bytes(), "{args:?}");
    }
    for flag in ["--plain", "--mouse"] {
        let (exit, reply) = board.vault.json(&["cat", "Tasks/Read me.md", flag]);
        assert_eq!(exit, Some(2), "{reply}");
        assert_eq!(reply["error"]["reason"], "unsupportedFlagForCommand");
    }
}

#[test]
fn db_delete_previews_by_handle_and_refuses_ambiguous_titles() {
    let board = Board::new();
    board.row(49, "Same", &[]);
    let second = board.vault.root.join("Tasks/Second.md");
    fs::write(
        &second,
        format!("---\namby-id: {}\n---\n# Same\n", ulid(50)),
    )
    .unwrap();
    let before = snapshot(&board.vault.root);
    let handle = board.vault.ok(&["db", "rows", "Tasks"])["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["path"] == "Tasks/Same.md")
        .unwrap()["handle"]
        .as_str()
        .unwrap()
        .to_owned();
    let (exit, refused) = board.vault.json(&["db", "delete", "Tasks", "Same"]);
    assert_eq!(exit, Some(4), "{refused}");
    assert_eq!(refused["error"]["code"], "ambiguousNote");
    assert_eq!(refused["error"]["candidates"].as_array().unwrap().len(), 2);

    let data = board
        .vault
        .ok(&["db", "delete", "Tasks", &handle, "--dry-run"]);
    assert_eq!(data["path"], "Tasks/Same.md");
    assert_eq!(data["destination"], "systemTrash");
    assert_eq!(data["dryRun"], true);
    assert_eq!(data["affectedPaths"], json!(["Tasks/Same.md"]));
    let localized = board
        .vault
        .run(&["db", "delete", "Tasks", &handle, "--dry-run", "--lang=ru"]);
    assert!(localized.status.success(), "{localized:?}");
    assert!(String::from_utf8_lossy(&localized.stdout).contains("системную корзину"));
    assert_eq!(snapshot(&board.vault.root), before);
}

#[test]
fn db_set_reads_a_utf8_file_as_one_guarded_value() {
    let board = Board::new();
    board.row(51, "Entry", &["Session: previous", "unknown: [keep, me]"]);
    let value = "Первый текст\r\nline two = value\r\n";
    let path = board.vault.home.join("value with spaces.txt");
    fs::write(&path, format!("\u{feff}{value}")).unwrap();
    let mut args = vec!["db", "set", "Tasks", "Entry", "Session", "--file"];
    args.push(path.to_str().unwrap());
    let before = board.file("Entry");

    let mut preview = args.clone();
    preview.extend(["--dry-run", "--if", "previous"]);
    let data = board.vault.ok(&preview);
    assert_eq!(data["from"], "previous");
    assert_eq!(data["to"], value);
    assert_eq!(data["dryRun"], true);
    assert_eq!(board.file("Entry"), before);

    let mut conflict = args.clone();
    conflict.extend(["--if", "unexpected"]);
    assert_eq!(
        board.vault.error(&conflict),
        (Some(6), "valueChanged".into())
    );
    assert_eq!(board.file("Entry"), before);
    let mut conflicting_input = args.clone();
    conflicting_input.push("extra value");
    let (exit, misuse) = board.vault.json(&conflicting_input);
    assert_eq!(exit, Some(2), "{misuse}");
    assert_eq!(misuse["error"]["reason"], "conflictingArguments");

    let data = board.vault.ok(&args);
    assert_eq!(data["to"], value);
    assert_eq!(data["dryRun"], false);
    assert!(board.file("Entry").contains("unknown: [keep, me]"));
    let rows = board.vault.ok(&["db", "rows", "Tasks"]);
    let row = rows["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["title"] == "Entry")
        .unwrap();
    assert_eq!(row["display"]["Session"], value);

    let written = board.file("Entry");
    fs::write(&path, [0xff]).unwrap();
    assert_eq!(board.vault.error(&args).1, "invalidEncoding");
    fs::write(&path, "\\\"".repeat(12 * 1024)).unwrap();
    assert_eq!(board.vault.error(&preview).1, "operationTooLarge");
    assert_eq!(board.file("Entry"), written);
}

fn ulid(number: usize) -> String {
    format!("01JD{number:022}")
}

/// Every file of the vault, the service folders included.
fn snapshot(root: &Path) -> BTreeMap<String, Vec<u8>> {
    fn walk(root: &Path, folder: &Path, files: &mut BTreeMap<String, Vec<u8>>) {
        for entry in fs::read_dir(folder).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(root, &path, files);
            } else {
                let name = path
                    .strip_prefix(root)
                    .unwrap()
                    .to_string_lossy()
                    .into_owned();
                files.insert(name, fs::read(&path).unwrap());
            }
        }
    }
    let mut files = BTreeMap::new();
    walk(root, root, &mut files);
    files
}

impl Board {
    /// "Tasks" (Status with To Do as the default, Assignee, Labels, Estimate, Ready, Session, a
    /// relation Epic with room for one, a relation Depends on) and "Epics" with "Launch" and "Beta".
    /// Templates: "Bug", "Spec" and "spec".
    fn new() -> Self {
        let vault = vault(false);
        let epics = vault.tool(
            WRITE,
            "create_database",
            json!({"parent":".","name":"Epics"}),
        );
        let created = vault.tool(
            WRITE,
            "create_database",
            json!({"parent":".","name":"Tasks"}),
        );
        let tasks = created["databaseId"].as_str().unwrap().to_owned();
        let epics_id = epics["databaseId"].as_str().unwrap().to_owned();
        let mut revision = created["revision"].clone();
        for (name, kind, options) in [
            (
                "Status",
                "status",
                json!(["To Do", "In Progress", "Review", "Done"]),
            ),
            ("Assignee", "select", json!(["owner", "agent"])),
            ("Labels", "multiSelect", json!(["characters", "props"])),
            ("Estimate", "number", json!([])),
            ("Ready", "checkbox", json!([])),
            ("Session", "text", json!([])),
        ] {
            let property = vault.tool(
                WRITE,
                "add_database_property",
                json!({"databaseId":tasks,"name":name,"propertyType":kind,
                    "options":options,"expectedRevision":revision}),
            );
            assert!(property.get("error").is_none(), "{property}");
            revision = property["revision"].clone();
        }
        let board = Self {
            vault,
            tasks,
            epics: epics_id,
        };
        let relation = board.vault.tool(
            WRITE,
            "create_database_relation",
            json!({"databaseId":board.tasks,"targetDatabaseId":board.epics,"name":"Epic",
                "inverseName":"Tasks","expectedRevision":revision,
                "expectedTargetRevision":epics["revision"],"operationId":"epic","maxItems":1}),
        );
        assert!(relation.get("error").is_none(), "{relation}");
        let depends = board.vault.tool(
            WRITE,
            "create_database_relation",
            json!({"databaseId":board.tasks,"targetDatabaseId":board.tasks,"name":"Depends on",
                "inverseName":"Blocks","expectedRevision":board.revision(&board.tasks),
                "expectedTargetRevision":board.revision(&board.tasks),"operationId":"depends"}),
        );
        assert!(depends.get("error").is_none(), "{depends}");
        board.edit_manifest(|manifest| {
            let option = |property: &Value, name: &str| -> Value {
                property["config"]["options"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|option| option["name"] == name)
                    .unwrap()["id"]
                    .clone()
            };
            let properties = manifest["properties"].as_array().unwrap().clone();
            let find = |name: &str| -> Value {
                properties
                    .iter()
                    .find(|p| p["name"] == name)
                    .unwrap()
                    .clone()
            };
            let status = find("Status");
            let labels = find("Labels");
            let to_do = option(&status, "To Do");
            for property in manifest["properties"].as_array_mut().unwrap() {
                if property["name"] == "Status" {
                    property["config"]["defaultOptionIds"] = json!([to_do]);
                }
            }
            let database_id = manifest["databaseId"].clone();
            let template = |id: &str, name: &str, body: &str, values: Value| {
                json!({"format":"amby-database-template","formatVersion":1,
                    "databaseId":database_id,"templateId":id,"name":name,
                    "body":body,"values":values})
            };
            manifest["templateOrder"] = json!([ulid(901), ulid(902), ulid(903)]);
            manifest["templates"] = json!([
                template(
                    &ulid(901),
                    "Bug",
                    "## Steps\n\n## Expected\n",
                    json!({
                        status["id"].as_str().unwrap():
                            {"type":"status","optionId":option(&status, "In Progress")},
                        labels["id"].as_str().unwrap():
                            {"type":"multiSelect","optionIds":[option(&labels, "props")]}
                    })
                ),
                template(&ulid(902), "Spec", "## Goal\n", json!({})),
                template(&ulid(903), "spec", "## Other\n", json!({})),
            ]);
        });
        for title in ["Launch", "Beta"] {
            let row = board.vault.tool(
                WRITE,
                "create_database_row",
                json!({"databaseId":board.epics,"title":title}),
            );
            assert!(row.get("error").is_none(), "{row}");
        }
        board
    }

    fn revision(&self, database: &str) -> Value {
        self.vault
            .tool(None, "read_database", json!({"databaseId":database}))["database"]["revision"]
            .clone()
    }

    fn edit_manifest(&self, change: impl FnOnce(&mut Value)) {
        let path = self.vault.root.join("Tasks/Tasks.json");
        let mut manifest: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        change(&mut manifest);
        fs::write(&path, serde_json::to_vec_pretty(&manifest).unwrap()).unwrap();
    }

    /// A row file written directly, as an external editor would; `lines` are header lines.
    fn row(&self, number: usize, title: &str, lines: &[&str]) {
        let header: String = lines.iter().map(|line| format!("{line}\n")).collect();
        fs::write(
            self.vault.root.join(format!("Tasks/{title}.md")),
            format!("---\namby-id: {}\n{header}---\n", ulid(number)),
        )
        .unwrap();
    }

    fn file(&self, title: &str) -> String {
        self.vault.read(&format!("Tasks/{title}.md"))
    }

    /// Stdout lines of a command that succeeded.
    fn lines(&self, args: &[&str]) -> Vec<String> {
        let output = self.vault.run(args);
        assert!(output.status.success(), "{args:?}: {output:?}");
        String::from_utf8(output.stdout)
            .unwrap()
            .lines()
            .map(str::to_owned)
            .collect()
    }

    /// The titles of the rows a command lists, in order.
    fn titles(&self, args: &[&str]) -> Vec<String> {
        self.lines(args)
            .into_iter()
            .filter(|line| !line.starts_with('#'))
            .map(|line| line.split('\t').nth(1).unwrap().to_owned())
            .collect()
    }

    /// The code and the exit code of a refusal, with the JSON error.
    fn refused(&self, args: &[&str]) -> (i32, Value) {
        let (code, reply) = self.vault.json(args);
        assert_eq!(reply["ok"], false, "{args:?}: {reply}");
        (code.unwrap(), reply["error"].clone())
    }

    /// What a refusal says to a person: stderr, with nothing on stdout.
    fn said(&self, args: &[&str]) -> String {
        let output = self.vault.run(args);
        assert!(!output.status.success(), "{args:?}: {output:?}");
        assert!(output.stdout.is_empty(), "{args:?}: {output:?}");
        String::from_utf8(output.stderr).unwrap()
    }

    fn five_rows(&self) {
        self.row(
            1,
            "Alpha",
            &[
                "Status: Done",
                "Assignee: agent",
                "Labels: [characters, props]",
                "Estimate: 10",
                "Session: a=b",
            ],
        );
        self.row(
            2,
            "Bravo",
            &[
                "Status: To Do",
                "Assignee: agent",
                "Labels: [props]",
                "Estimate: 9",
            ],
        );
        self.row(3, "Charlie", &["Status: In Progress", "Assignee: owner"]);
        self.row(4, "Delta", &[]);
        self.row(5, "Echo", &["Status: Legacy"]);
    }
}

#[test]
fn the_help_lists_the_database_commands() {
    let board = Board::new();
    let help = String::from_utf8(board.vault.run(&["db", "--help"]).stdout).unwrap();
    for command in [
        "db list", "db show", "db rows", "db new", "db set", "db link",
    ] {
        assert!(help.contains(command), "{command} in {help}");
    }
    for (command, flags) in [
        ("rows", &["--where", "--sort"][..]),
        ("new", &["--set", "--duplicate"][..]),
        ("set", &["--if"][..]),
    ] {
        let help = String::from_utf8(board.vault.run(&["db", command, "--help"]).stdout).unwrap();
        for flag in flags {
            assert!(help.contains(flag), "{flag} in {help}");
        }
    }
}

#[test]
fn list_and_show_describe_the_databases_and_their_options() {
    let board = Board::new();
    let listing = board.vault.ok(&["db", "list"]);
    let names: BTreeSet<_> = listing["databases"]
        .as_array()
        .unwrap()
        .iter()
        .map(|database| database["name"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(
        names,
        BTreeSet::from(["Epics".to_owned(), "Tasks".to_owned()])
    );
    let text = board.lines(&["db", "list"]);
    assert!(
        text.iter().any(|line| line.starts_with("Tasks\tTasks")),
        "{text:?}"
    );

    let shown = board.vault.ok(&["db", "show", "tasks"]);
    assert_eq!(shown["database"]["name"], "Tasks", "{shown}");
    assert_eq!(shown["properties"][0]["name"], "Status", "{shown}");
    let text = board.lines(&["db", "show", "Tasks"]);
    let status = text
        .iter()
        .find(|line| line.starts_with("Status\t"))
        .unwrap();
    assert!(
        status.contains("status") && status.contains("To Do, In Progress, Review, Done"),
        "{status}"
    );
    assert!(
        text.iter().any(|line| line.starts_with("Epic\trelation")),
        "{text:?}"
    );
    let (code, error) = board.refused(&["db", "show", "Nope"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (3, Some("notFound")),
        "{error}"
    );
}

#[test]
fn rows_are_filtered_and_ordered_by_names_and_printed_one_per_line() {
    let board = Board::new();
    board.five_rows();
    let all = board.lines(&["db", "rows", "Tasks"]);
    assert_eq!(all.len(), 5, "{all:?}");
    let alpha = all.iter().find(|line| line.contains("\tAlpha\t")).unwrap();
    let fields: Vec<_> = alpha.split('\t').collect();
    assert_eq!(fields[0], ulid(1)[20..].to_lowercase(), "{alpha}");
    assert_eq!(fields[1], "Alpha");
    for pair in [
        "Status=Done",
        "Assignee=agent",
        "Labels=characters, props",
        "Estimate=10",
    ] {
        assert!(fields[2..].contains(&pair), "{pair} in {alpha}");
    }
    // A row without a stored Status reads as the default option; nothing else is invented.
    assert!(
        all.iter()
            .any(|line| line.ends_with("\tDelta\tStatus=To Do")),
        "{all:?}"
    );

    assert_eq!(
        board.titles(&["db", "rows", "Tasks", "--where", "Status=To Do"]),
        // Delta has no stored Status: it reads as the default option, To Do.
        ["Bravo", "Delta"]
    );
    assert_eq!(
        board.titles(&["db", "rows", "tasks", "--where", "status=to do"]),
        ["Bravo", "Delta"]
    );
    let not_done = board.titles(&["db", "rows", "Tasks", "--where", "Status!=Done"]);
    assert!(not_done.contains(&"Bravo".to_owned()) && !not_done.contains(&"Alpha".to_owned()));
    let mut empty = board.titles(&["db", "rows", "Tasks", "--where", "Assignee="]);
    empty.sort();
    assert_eq!(empty, ["Delta", "Echo"]);
    let mut set = board.titles(&["db", "rows", "Tasks", "--where", "Assignee!="]);
    set.sort();
    assert_eq!(set, ["Alpha", "Bravo", "Charlie"]);
    // Every condition must hold, a repeated multi-select among them.
    assert_eq!(
        board.titles(&[
            "db",
            "rows",
            "Tasks",
            "--where",
            "Labels=props",
            "--where",
            "Labels=characters"
        ]),
        ["Alpha"]
    );
    assert_eq!(
        board
            .titles(&[
                "db",
                "rows",
                "Tasks",
                "--where",
                "Labels=props",
                "--where",
                "Assignee=agent"
            ])
            .len(),
        2
    );
    let sorted = board.titles(&["db", "rows", "Tasks", "--sort", "Estimate:desc"]);
    assert_eq!(&sorted[..2], ["Alpha", "Bravo"], "{sorted:?}");
    let sorted = board.titles(&["db", "rows", "Tasks", "--sort", "Status"]);
    // Delta has no stored Status: it sorts as its default, To Do, next to Bravo.
    assert_eq!(&sorted[..3], ["Bravo", "Delta", "Charlie"], "{sorted:?}");
    let sorted = board.titles(&["db", "rows", "Tasks", "--sort", "title:desc"]);
    assert_eq!(sorted[0], "Echo", "{sorted:?}");

    // The same by --json: the database, the rows, the total and whether the list was cut.
    let data = board
        .vault
        .ok(&["db", "rows", "Tasks", "--where", "Assignee=agent"]);
    assert_eq!(data["database"]["name"], "Tasks", "{data}");
    assert_eq!(data["totalCount"], 2, "{data}");
    assert_eq!(data["truncated"], false, "{data}");
    assert_eq!(data["rows"][0]["display"]["Assignee"], "agent", "{data}");
    assert!(data["rows"][0]["handle"].is_string() && data["rows"][0]["path"].is_string());
}

#[test]
fn a_condition_splits_at_the_first_not_equals_or_equals() {
    let board = Board::new();
    board.five_rows();
    assert_eq!(
        board.titles(&["db", "rows", "Tasks", "--where", "Session=a=b"]),
        ["Alpha"]
    );
    let others = board.titles(&["db", "rows", "Tasks", "--where", "Session!=a=b"]);
    assert!(!others.contains(&"Alpha".to_owned()), "{others:?}");
    // A value that looks like the other operator is still a value.
    let (_, error) = board.refused(&["db", "rows", "Tasks", "--where", "Status==Done"]);
    assert_eq!(error["code"], "unknownOption", "{error}");
    assert_eq!(error["options"][3], "Done", "{error}");
    let (_, error) = board.refused(&["db", "rows", "Tasks", "--where", "Status!==Done"]);
    assert_eq!(error["code"], "unknownOption", "{error}");
    // A property whose name has `=` is named by its ID.
    let id = board.vault.ok(&["db", "show", "Tasks"])["properties"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(
        board.titles(&["db", "rows", "Tasks", "--where", &format!("{id}=Done")]),
        ["Alpha"]
    );
    for bad in ["Status", "=Done", "!=Done", ""] {
        let (code, error) = board.refused(&["db", "rows", "Tasks", "--where", bad]);
        assert_eq!(
            (code, error["code"].as_str()),
            (2, Some("invalidAssignment")),
            "{bad}: {error}"
        );
    }
    let (code, error) = board.refused(&["db", "rows", "Tasks", "--sort", ":desc"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (2, Some("invalidAssignment")),
        "{error}"
    );
}

#[test]
fn rows_refuses_what_it_cannot_filter_and_says_what_to_choose() {
    let board = Board::new();
    board.five_rows();
    let (code, error) = board.refused(&["db", "rows", "Tasks", "--where", "Status=Revew"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (2, Some("unknownOption")),
        "{error}"
    );
    assert_eq!(
        error["options"],
        json!(["To Do", "In Progress", "Review", "Done"])
    );
    let text = board.said(&["db", "rows", "Tasks", "--where", "Status=Revew"]);
    assert!(
        text.contains("Status") && text.contains("To Do, In Progress, Review, Done"),
        "{text}"
    );
    let (code, error) = board.refused(&["db", "rows", "Tasks", "--where", "Nope=1"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (3, Some("propertyNotFound")),
        "{error}"
    );
    assert_eq!(error["properties"][0], "Status", "{error}");
    let text = board.said(&["db", "rows", "Tasks", "--where", "Nope=1"]);
    assert!(text.contains("Status, Assignee, Labels"), "{text}");
    let (code, error) = board.refused(&["db", "rows", "Tasks", "--where", "Labels!=props"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (2, Some("unsupportedFilter")),
        "{error}"
    );
    let (code, error) = board.refused(&["db", "rows", "Nope"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (3, Some("notFound")),
        "{error}"
    );
}

#[test]
fn rows_follow_the_cursor_up_to_a_thousand_and_say_when_there_is_more() {
    let board = Board::new();
    for number in 0..259 {
        board.row(
            100 + number,
            &format!("Bulk {number:03}"),
            &["Status: To Do"],
        );
    }
    board.row(1, "Alpha", &["Status: Done"]);
    let data = board.vault.ok(&["db", "rows", "Tasks"]);
    assert_eq!(data["rows"].as_array().unwrap().len(), 50, "default limit");
    assert_eq!(
        (data["totalCount"].clone(), data["truncated"].clone()),
        (json!(260), json!(true))
    );
    let text = board.lines(&["db", "rows", "Tasks"]);
    assert_eq!(text.len(), 51, "50 rows and a line about the rest");
    assert!(
        text[50].starts_with('#') && text[50].contains("50 of 260"),
        "{}",
        text[50]
    );

    let data = board.vault.ok(&["db", "rows", "Tasks", "--limit", "250"]);
    let rows = data["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 250);
    let handles: BTreeSet<_> = rows
        .iter()
        .map(|row| row["handle"].as_str().unwrap())
        .collect();
    assert_eq!(handles.len(), 250, "no row twice across pages");
    assert_eq!(data["truncated"], true);
    let data = board.vault.ok(&["db", "rows", "Tasks", "--limit", "1000"]);
    assert_eq!(data["rows"].as_array().unwrap().len(), 260);
    assert_eq!(data["truncated"], false);
    let text = board.lines(&["db", "rows", "Tasks", "--limit", "1000"]);
    assert_eq!(text.len(), 260, "nothing is left to say");
    // A filter keeps the order and the total across pages.
    let data = board.vault.ok(&[
        "db",
        "rows",
        "Tasks",
        "--where",
        "Status=To Do",
        "--sort",
        "title:desc",
        "--limit",
        "230",
    ]);
    let titles: Vec<_> = data["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| row["title"].as_str().unwrap().to_owned())
        .collect();
    let mut expected = titles.clone();
    expected.sort_by(|a, b| b.cmp(a));
    assert_eq!(titles, expected);
    assert_eq!(titles.len(), 230);
}

#[test]
fn new_writes_the_row_and_all_values_in_one_file() {
    let board = Board::new();
    let before = fs::read_dir(board.vault.root.join("Tasks"))
        .unwrap()
        .count();
    let created = board.vault.ok(&[
        "db",
        "new",
        "Tasks",
        "Fix the helmet",
        "--set",
        "Status=in progress",
        "--set",
        "Labels=characters",
        "--set",
        "Labels=Props",
        "--set",
        "Estimate=3",
        "--set",
        "Ready=true",
        "--set",
        "Session=x=y",
        "--set",
        "Assignee=AGENT",
    ]);
    assert_eq!(created["path"], "Tasks/Fix the helmet.md", "{created}");
    assert_eq!(created["title"], "Fix the helmet");
    assert_eq!(created["dryRun"], false);
    assert_eq!(created["values"]["Status"], "In Progress", "{created}");
    assert_eq!(
        created["values"]["Labels"],
        json!(["characters", "props"]),
        "{created}"
    );
    let id = created["noteId"].as_str().unwrap();
    assert_eq!(created["handle"].as_str().unwrap(), id[20..].to_lowercase());
    let file = board.file("Fix the helmet");
    for line in [
        "Status: In Progress",
        "Labels: [characters, props]",
        "Estimate: 3",
        "Ready: true",
        "Session: x=y",
        "Assignee: agent",
        &format!("amby-id: {id}"),
    ] {
        assert!(file.contains(line), "{line} in {file}");
    }
    let entries: Vec<_> = fs::read_dir(board.vault.root.join("Tasks"))
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    assert_eq!(entries.len(), before + 1, "{entries:?}");
    assert!(
        entries.iter().all(|name| !name.contains("tmp")),
        "{entries:?}"
    );
    // The text names the row the way `rows` does.
    let line = board.lines(&["db", "rows", "Tasks", "--where", "Session=x=y"]);
    assert_eq!(line.len(), 1);
    assert!(
        line[0].starts_with(&format!("{}\tFix the helmet\t", id[20..].to_lowercase())),
        "{line:?}"
    );
    let text = board.lines(&["db", "new", "Tasks", "Second", "--set", "Estimate=1"]);
    assert_eq!(text.len(), 1);
    assert!(
        text[0].contains("\tSecond\t") && text[0].contains("Estimate=1"),
        "{text:?}"
    );
}

#[test]
fn new_applies_defaults_and_a_template_and_set_wins() {
    let board = Board::new();
    board.vault.ok(&["db", "new", "Tasks", "Plain"]);
    let plain = board.file("Plain");
    assert!(
        plain.contains("Status: To Do") && !plain.contains("Steps"),
        "{plain}"
    );

    let bug = board
        .vault
        .ok(&["db", "new", "Tasks", "Crash", "--template", "bug"]);
    let file = board.file("Crash");
    assert!(
        file.contains("Status: In Progress") && file.contains("Labels: [props]"),
        "{file}"
    );
    assert!(file.ends_with("## Steps\n\n## Expected\n"), "{file}");
    assert_eq!(bug["values"]["Status"], "In Progress", "{bug}");

    board.vault.ok(&[
        "db",
        "new",
        "Tasks",
        "Override",
        "--template",
        "Bug",
        "--set",
        "Status=Done",
        "--set",
        "Labels=characters",
    ]);
    let file = board.file("Override");
    assert!(
        file.contains("Status: Done") && file.contains("Labels: [characters]"),
        "{file}"
    );
    assert!(
        !file.contains("props"),
        "--set wins over the template, it does not add: {file}"
    );

    // A Status is never empty: an empty value is refused, nothing is created.
    let (code, error) = board.refused(&["db", "new", "Tasks", "Blank", "--set", "Status="]);
    assert_eq!(
        (code, error["code"].as_str()),
        (2, Some("statusRequired")),
        "{error}"
    );
    assert_eq!(error["property"], "Status", "{error}");
    board.vault.ok(&[
        "db",
        "new",
        "Tasks",
        "Unlabelled",
        "--template",
        "bug",
        "--set",
        "Labels=",
    ]);
    assert!(
        !board.file("Unlabelled").contains("Labels"),
        "{}",
        board.file("Unlabelled")
    );

    let (code, error) = board.refused(&["db", "new", "Tasks", "X", "--template", "nope"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (3, Some("unknownTemplate")),
        "{error}"
    );
    assert_eq!(
        error["templates"],
        json!(["Bug", "Spec", "spec"]),
        "{error}"
    );
    let (code, error) = board.refused(&["db", "new", "Tasks", "X", "--template", "SPEC"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (4, Some("ambiguousTemplate")),
        "{error}"
    );
    assert_eq!(error["templates"], json!(["Spec", "spec"]), "{error}");
    let text = board.said(&["db", "new", "Tasks", "X", "--template", "SPEC"]);
    assert!(text.contains("Spec, spec"), "{text}");
    // The exact name wins over the same name in another case.
    board
        .vault
        .ok(&["db", "new", "Tasks", "Exact", "--template", "spec"]);
    assert!(board.file("Exact").contains("## Other"));
    assert!(!board.vault.root.join("Tasks/X.md").exists());
}

#[test]
fn a_bad_new_creates_nothing_and_says_what_to_do() {
    let board = Board::new();
    board.five_rows();
    let before = snapshot(&board.vault.root);
    let cases: [(&[&str], &str, i32); 10] = [
        (&["--set", "Status=Revew"], "unknownOption", 2),
        (
            &["--set", "Labels=props", "--set", "Labels=nope"],
            "unknownOption",
            2,
        ),
        (&["--set", "Nope=1"], "propertyNotFound", 3),
        (&["--set", "Estimate=three"], "invalidValue", 2),
        (
            &["--set", "Status=Done", "--set", "Status=Review"],
            "repeatedProperty",
            2,
        ),
        (
            &["--set", "Estimate=1", "--set", "estimate=2"],
            "repeatedProperty",
            2,
        ),
        (&["--set", "Epic=Launch"], "relationValue", 2),
        (&["--set", "Status"], "invalidAssignment", 2),
        (&["--template", "nope"], "unknownTemplate", 3),
        (&["--set", "Ready=maybe"], "invalidValue", 2),
    ];
    for (extra, code, exit) in cases {
        let mut args = vec!["db", "new", "Tasks", "Refused"];
        args.extend_from_slice(extra);
        let (got, error) = board.refused(&args);
        assert_eq!(
            (got, error["code"].as_str()),
            (exit, Some(code)),
            "{extra:?}: {error}"
        );
        assert_eq!(snapshot(&board.vault.root), before, "{extra:?}");
        let said = board.said(&args);
        assert!(
            said.lines().count() >= 1 && !said.contains("The request failed"),
            "{extra:?}: {said}"
        );
    }
    let said = board.said(&["db", "new", "Tasks", "Refused", "--set", "Epic=Launch"]);
    assert!(
        said.contains("db link"),
        "a relation points at db link: {said}"
    );
    let (_, error) = board.refused(&["db", "new", "Tasks", "Refused", "--set", "Status=Revew"]);
    assert_eq!(error["property"], "Status");
    let (_, error) = board.refused(&["db", "new", "Tasks", "Refused", "--set", "Nope=1"]);
    assert_eq!(error["properties"][0], "Status", "{error}");
    let (code, _) = board.refused(&["db", "new", "Nope", "Refused"]);
    assert_eq!(code, 3);
    let (code, error) = board.refused(&["db", "new", "Tasks", "  "]);
    assert_eq!(
        (code, error["code"].as_str()),
        (2, Some("invalidArguments")),
        "{error}"
    );
    assert_eq!(snapshot(&board.vault.root), before);
}

#[test]
fn a_title_that_exists_is_refused_with_the_row_unless_duplicate() {
    let board = Board::new();
    let first = board.vault.ok(&["db", "new", "Tasks", "Dup"]);
    for title in ["Dup", " dup ", "DUP"] {
        let (code, error) = board.refused(&["db", "new", "Tasks", title]);
        assert_eq!(
            (code, error["code"].as_str()),
            (6, Some("rowExists")),
            "{error}"
        );
        assert_eq!(error["existing"]["path"], "Tasks/Dup.md", "{error}");
        assert_eq!(error["existing"]["handle"], first["handle"], "{error}");
        assert_eq!(error["existing"]["title"], "Dup");
    }
    let said = board.said(&["db", "new", "Tasks", "dup"]);
    assert!(
        said.contains("Tasks/Dup.md")
            && said.contains(first["handle"].as_str().unwrap())
            && said.contains("--duplicate"),
        "{said}"
    );
    board.vault.ok(&["db", "new", "Tasks", "Алекс"]);
    let (_, error) = board.refused(&["db", "new", "Tasks", "алекс"]);
    assert_eq!(error["code"], "rowExists", "{error}");
    let (_, error) = board.refused(&["db", "new", "Tasks", "АЛЕКС", "--dry-run"]);
    assert_eq!(
        error["code"], "rowExists",
        "a preview refuses the same: {error}"
    );
    assert_eq!(
        board.titles(&["db", "rows", "Tasks"]).len(),
        2,
        "Dup and Алекс, no second Алекс"
    );
    // Another database may use the title.
    board.vault.ok(&["db", "new", "Epics", "Dup"]);

    let second = board
        .vault
        .ok(&["db", "new", "Tasks", "Dup", "--duplicate"]);
    assert_eq!(second["path"], "Tasks/Dup 2.md", "{second}");
    assert_ne!(second["noteId"], first["noteId"]);
    // The tool for agents refuses a repeated title like the command and creates another one only
    // when `duplicate` says so (the tool made duplicates silently before the parity change).
    let refused = board.vault.tool(
        WRITE,
        "create_database_row",
        json!({"databaseId":board.tasks,"title":"Dup"}),
    );
    assert_eq!(refused["error"], "rowExists", "{refused}");
    let mcp = board.vault.tool(
        WRITE,
        "create_database_row",
        json!({"databaseId":board.tasks,"title":"Dup","duplicate":true}),
    );
    assert!(mcp.get("error").is_none(), "{mcp}");
    // A second row of the title makes the title ambiguous for a row lookup.
    let (code, error) = board.refused(&["db", "set", "Tasks", "Dup", "Status", "Done"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (4, Some("ambiguousNote")),
        "{error}"
    );
    assert_eq!(error["candidates"].as_array().unwrap().len(), 3, "{error}");
}

#[test]
fn six_parallel_identical_new_create_one_row() {
    let board = Board::new();
    let outcomes: Vec<_> = std::thread::scope(|scope| {
        let handles: Vec<_> = (0..6)
            .map(|_| {
                scope.spawn(|| {
                    board
                        .vault
                        .json(&["db", "new", "Tasks", "Same", "--set", "Status=Review"])
                })
            })
            .collect();
        handles
            .into_iter()
            .map(|handle| handle.join().unwrap())
            .collect()
    });
    let created = outcomes.iter().filter(|(code, _)| *code == Some(0)).count();
    assert_eq!(created, 1, "{outcomes:?}");
    for (code, reply) in outcomes.iter().filter(|(code, _)| *code != Some(0)) {
        assert_eq!(*code, Some(6), "{reply}");
        assert_eq!(reply["error"]["code"], "rowExists", "{reply}");
        assert_eq!(
            reply["error"]["existing"]["path"], "Tasks/Same.md",
            "{reply}"
        );
    }
    let rows: Vec<_> = fs::read_dir(board.vault.root.join("Tasks"))
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .filter(|name| name.starts_with("Same"))
        .collect();
    assert_eq!(rows, ["Same.md"]);
    assert!(board.file("Same").contains("Status: Review"));
}

#[test]
fn new_keeps_a_value_under_the_key_the_database_stores_it_in() {
    let board = Board::new();
    board.row(1, "Old", &["Status: Done"]);
    let status = board.vault.ok(&["db", "show", "Tasks"])["properties"][0].clone();
    let renamed = board.vault.tool(
        WRITE,
        "rename_database_property",
        json!({"databaseId":board.tasks,"propertyId":status["id"],"name":"Phase",
            "expectedRevision":board.revision(&board.tasks)}),
    );
    assert!(renamed.get("error").is_none(), "{renamed}");
    // Reading the old row by the new name works, and so must a new row.
    let key =
        board.vault.ok(&["db", "show", "Tasks"])["properties"][0]["yamlBinding"]["key"].clone();
    assert_eq!(key, "Status", "the rename keeps the stored key");
    board
        .vault
        .ok(&["db", "new", "Tasks", "Fresh", "--set", "Phase=Review"]);
    let file = board.file("Fresh");
    assert!(
        file.contains("Status: Review") && !file.contains("Phase"),
        "{file}"
    );
    let rows = board.lines(&["db", "rows", "Tasks", "--where", "Phase=Review"]);
    assert_eq!(rows.len(), 1, "{rows:?}");
    assert!(rows[0].contains("Phase=Review"), "{rows:?}");
    board
        .vault
        .ok(&["db", "set", "Tasks", "Fresh", "Phase", "Done"]);
    assert!(board.file("Fresh").contains("Status: Done"));
}

#[test]
fn a_preview_writes_nothing_and_shows_the_same_refusals() {
    let board = Board::new();
    board.five_rows();
    board.vault.ok(&["db", "new", "Tasks", "Exists"]);
    let before = snapshot(&board.vault.root);
    let new = board.vault.ok(&[
        "db",
        "new",
        "Tasks",
        "Planned",
        "--set",
        "Status=Review",
        "--set",
        "Labels=props",
        "--dry-run",
    ]);
    assert_eq!(new["dryRun"], true, "{new}");
    assert_eq!(new["path"], "Tasks/Planned.md", "{new}");
    assert_eq!(new["values"]["Status"], "Review", "{new}");
    assert_eq!(snapshot(&board.vault.root), before);
    let text = board.lines(&[
        "db",
        "new",
        "Tasks",
        "Planned",
        "--set",
        "Status=Review",
        "--dry-run",
    ]);
    assert!(
        text[0].contains("\tPlanned\t") && text[0].contains("Status=Review"),
        "{text:?}"
    );

    let set = board.vault.ok(&[
        "db",
        "set",
        "Tasks",
        "Alpha",
        "Status",
        "Review",
        "--dry-run",
    ]);
    assert_eq!(
        (
            set["dryRun"].clone(),
            set["from"].clone(),
            set["to"].clone()
        ),
        (json!(true), json!("Done"), json!("Review")),
        "{set}"
    );
    let set = board.vault.ok(&[
        "db",
        "set",
        "Tasks",
        "Alpha",
        "Labels",
        "props",
        "characters",
        "--dry-run",
    ]);
    assert_eq!(set["to"], json!(["props", "characters"]), "{set}");
    // A Status is never empty: clearing it is refused in the preview as in the real run.
    let (code, error) = board.refused(&[
        "db",
        "set",
        "Tasks",
        "Alpha",
        "Status",
        "--if",
        "Done",
        "--dry-run",
    ]);
    assert_eq!(
        (code, error["code"].as_str()),
        (2, Some("statusRequired")),
        "{error}"
    );
    // Another property clears as before.
    let set = board.vault.ok(&[
        "db",
        "set",
        "Tasks",
        "Alpha",
        "Estimate",
        "--if",
        "10",
        "--dry-run",
    ]);
    assert_eq!(set["to"], Value::Null, "{set}");
    let link = board.vault.ok(&[
        "db",
        "link",
        "Tasks",
        "Alpha",
        "Epic",
        "Launch",
        "--dry-run",
    ]);
    assert_eq!(link["dryRun"], true, "{link}");
    assert_eq!(link["targets"][0]["title"], "Launch", "{link}");
    assert_eq!(
        snapshot(&board.vault.root),
        before,
        "a preview leaves every byte as it was"
    );

    for (args, code) in [
        (
            vec!["db", "new", "Tasks", "Exists", "--dry-run"],
            "rowExists",
        ),
        (
            vec![
                "db",
                "new",
                "Tasks",
                "P",
                "--set",
                "Status=Revew",
                "--dry-run",
            ],
            "unknownOption",
        ),
        (
            vec!["db", "new", "Tasks", "P", "--template", "x", "--dry-run"],
            "unknownTemplate",
        ),
        (
            vec![
                "db",
                "new",
                "Tasks",
                "P",
                "--set",
                "Epic=Launch",
                "--dry-run",
            ],
            "relationValue",
        ),
        (
            vec![
                "db",
                "set",
                "Tasks",
                "Alpha",
                "Status",
                "Revew",
                "--dry-run",
            ],
            "unknownOption",
        ),
        (
            vec![
                "db",
                "set",
                "Tasks",
                "Alpha",
                "Status",
                "Review",
                "--if",
                "To Do",
                "--dry-run",
            ],
            "valueChanged",
        ),
        (
            vec!["db", "set", "Tasks", "Nope", "Status", "Done", "--dry-run"],
            "notFound",
        ),
        (
            vec!["db", "set", "Tasks", "Alpha", "Nope", "Done", "--dry-run"],
            "propertyNotFound",
        ),
        (
            vec![
                "db",
                "link",
                "Tasks",
                "Alpha",
                "Epic",
                "Launch",
                "Beta",
                "--dry-run",
            ],
            "tooManyRelationTargets",
        ),
        (
            vec!["db", "link", "Tasks", "Alpha", "Epic", "Nope", "--dry-run"],
            "notFound",
        ),
        (
            vec![
                "db",
                "link",
                "Tasks",
                "Alpha",
                "Status",
                "Beta",
                "--dry-run",
            ],
            "unsupportedProperty",
        ),
    ] {
        let (_, error) = board.refused(&args);
        assert_eq!(error["code"], code, "{args:?}: {error}");
        assert_eq!(snapshot(&board.vault.root), before, "{args:?}");
        let real: Vec<_> = args
            .iter()
            .copied()
            .filter(|arg| *arg != "--dry-run")
            .collect();
        let (_, real_error) = board.refused(&real);
        assert_eq!(
            real_error["code"], code,
            "{real:?}: the real run refuses the same"
        );
    }
}

#[test]
fn set_changes_one_cell_by_names_handles_and_paths() {
    let board = Board::new();
    board.five_rows();
    let set = board
        .vault
        .ok(&["db", "set", "Tasks", "Alpha", "Status", "review"]);
    assert_eq!(
        (
            set["from"].clone(),
            set["to"].clone(),
            set["dryRun"].clone()
        ),
        (json!("Done"), json!("Review"), json!(false)),
        "{set}"
    );
    assert!(board.file("Alpha").contains("Status: Review"));
    let handle = ulid(2)[20..].to_lowercase();
    board
        .vault
        .ok(&["db", "set", "tasks", &handle, "Estimate", "12"]);
    assert!(board.file("Bravo").contains("Estimate: 12"));
    board
        .vault
        .ok(&["db", "set", "Tasks", "Tasks/Charlie.md", "Ready", "true"]);
    assert!(board.file("Charlie").contains("Ready: true"));
    board.vault.ok(&[
        "db",
        "set",
        "Tasks",
        &ulid(3),
        "Labels",
        "props",
        "Characters",
    ]);
    assert!(board
        .file("Charlie")
        .contains("Labels: [props, characters]"));
    let text = board.lines(&["db", "set", "Tasks", "Alpha", "Status", "Done"]);
    assert_eq!(
        text,
        [format!(
            "{}\tAlpha\tStatus=Done",
            ulid(1)[20..].to_lowercase()
        )]
    );
    // A Status is never empty: no value is refused and the file keeps its Status.
    let before = board.file("Alpha");
    let (code, error) = board.refused(&["db", "set", "Tasks", "Alpha", "Status"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (2, Some("statusRequired")),
        "{error}"
    );
    assert_eq!(board.file("Alpha"), before);
    // Another property is cleared by giving no value.
    let cleared = board.vault.ok(&["db", "set", "Tasks", "Alpha", "Estimate"]);
    assert_eq!(cleared["to"], Value::Null, "{cleared}");
    // Several values only for a multi-select.
    let (code, error) = board.refused(&["db", "set", "Tasks", "Alpha", "Status", "Done", "Review"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (2, Some("invalidValue")),
        "{error}"
    );
}

#[test]
fn if_takes_a_task_once_and_names_the_value_it_found() {
    let board = Board::new();
    board.five_rows();
    board.vault.ok(&[
        "db",
        "set",
        "Tasks",
        "Bravo",
        "Status",
        "In Progress",
        "--if",
        "to do",
    ]);
    let before = board.file("Bravo");
    let (code, error) = board.refused(&[
        "db",
        "set",
        "Tasks",
        "Bravo",
        "Status",
        "In Progress",
        "--if",
        "To Do",
    ]);
    assert_eq!(
        (code, error["code"].as_str()),
        (6, Some("valueChanged")),
        "{error}"
    );
    assert_eq!(error["current"], "In Progress", "{error}");
    assert_eq!(error["property"], "Status", "{error}");
    let said = board.said(&[
        "db",
        "set",
        "Tasks",
        "Bravo",
        "Status",
        "In Progress",
        "--if",
        "To Do",
    ]);
    assert!(
        said.contains("In Progress") && said.contains("Status"),
        "{said}"
    );
    let (_, error) = board.refused(&[
        "db", "set", "Tasks", "Bravo", "Status", "Done", "--if", "Tudu",
    ]);
    assert_eq!(error["code"], "unknownOption", "{error}");
    assert_eq!(board.file("Bravo"), before);
    // An empty cell is `--if ""`; an unknown stored value can be named as it is.
    board
        .vault
        .ok(&["db", "set", "Tasks", "Delta", "Session", "mine", "--if", ""]);
    let (_, error) = board.refused(&[
        "db", "set", "Tasks", "Delta", "Session", "yours", "--if", "",
    ]);
    assert_eq!(
        (error["code"].as_str(), error["current"].as_str()),
        (Some("valueChanged"), Some("mine")),
        "{error}"
    );
    board.vault.ok(&[
        "db", "set", "Tasks", "Echo", "Status", "Done", "--if", "Legacy",
    ]);
    // A multi-select repeats --if, in any order and case.
    board.vault.ok(&[
        "db",
        "set",
        "Tasks",
        "Alpha",
        "Labels",
        "props",
        "--if",
        "props",
        "--if",
        "Characters",
    ]);
    let (_, error) = board.refused(&[
        "db",
        "set",
        "Tasks",
        "Alpha",
        "Labels",
        "characters",
        "--if",
        "characters",
    ]);
    assert_eq!(
        (error["code"].as_str(), error["current"].clone()),
        (Some("valueChanged"), json!(["props"])),
        "{error}"
    );
    let said = board.said(&[
        "db",
        "set",
        "Tasks",
        "Alpha",
        "Labels",
        "characters",
        "--if",
        "characters",
    ]);
    assert!(said.contains("props"), "{said}");
    // Without --if more than one value is not a way to name an old value.
    let (_, error) = board.refused(&[
        "db", "set", "Tasks", "Alpha", "Status", "Done", "--if", "To Do", "--if", "Done",
    ]);
    assert_eq!(error["code"], "invalidValue", "{error}");
}

#[test]
fn six_agents_take_one_task_only_one_gets_it() {
    let board = Board::new();
    board.five_rows();
    board
        .vault
        .ok(&["db", "set", "Tasks", "Bravo", "Status", "To Do"]);
    let outcomes: Vec<_> = std::thread::scope(|scope| {
        let handles: Vec<_> = (0..6)
            .map(|_| {
                scope.spawn(|| {
                    board.vault.json(&[
                        "db",
                        "set",
                        "Tasks",
                        "Bravo",
                        "Status",
                        "In Progress",
                        "--if",
                        "To Do",
                    ])
                })
            })
            .collect();
        handles
            .into_iter()
            .map(|handle| handle.join().unwrap())
            .collect()
    });
    assert_eq!(
        outcomes.iter().filter(|(code, _)| *code == Some(0)).count(),
        1,
        "{outcomes:?}"
    );
    for (code, reply) in outcomes.iter().filter(|(code, _)| *code != Some(0)) {
        assert_eq!(
            (*code, reply["error"]["code"].as_str()),
            (Some(6), Some("valueChanged")),
            "{reply}"
        );
    }
}

#[test]
fn set_without_if_is_guarded_by_the_value_it_has_just_read() {
    let board = Board::new();
    board.five_rows();
    let lease = amby_core::structural::try_lease(&board.vault.root).unwrap();
    let outcome = std::thread::scope(|scope| {
        let command = scope.spawn(|| {
            let output = Command::new(env!("CARGO_BIN_EXE_amby"))
                .env("AMBY_APP_DATA_DIR", &board.vault.home)
                .env("AMBY_LOCK_WAIT_MS", "20000")
                .env("LANG", "en_US.UTF-8")
                .env_remove("AMBY_LANG")
                .env_remove("LC_ALL")
                .env_remove("LC_MESSAGES")
                .args(["--json", "--vault"])
                .arg(&board.vault.root)
                .args(["db", "set", "Tasks", "Bravo", "Status", "Done"])
                .output()
                .unwrap();
            output
        });
        std::thread::sleep(Duration::from_millis(800));
        assert!(
            !command.is_finished(),
            "the command did not wait for the lease"
        );
        // Someone else moves the task on while the command waits.
        fs::write(
            board.vault.root.join("Tasks/Bravo.md"),
            board
                .file("Bravo")
                .replace("Status: To Do", "Status: Review"),
        )
        .unwrap();
        drop(lease);
        command.join().unwrap()
    });
    let reply: Value = serde_json::from_slice(&outcome.stdout).unwrap();
    assert_eq!(reply["error"]["code"], "valueChanged", "{reply}");
    assert_eq!(reply["error"]["current"], "Review", "{reply}");
    assert!(board.file("Bravo").contains("Status: Review"));
}

#[test]
fn a_refusal_carries_the_detail_in_json_and_in_text() {
    let board = Board::new();
    board.five_rows();
    let (code, error) = board.refused(&["db", "set", "Tasks", "Alpha", "Status", "Revew"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (2, Some("unknownOption")),
        "{error}"
    );
    assert_eq!(
        error["options"],
        json!(["To Do", "In Progress", "Review", "Done"])
    );
    let said = board.said(&["db", "set", "Tasks", "Alpha", "Status", "Revew"]);
    assert!(
        said.contains("Status: To Do, In Progress, Review, Done"),
        "{said}"
    );
    let (code, error) = board.refused(&["db", "set", "Tasks", "Alpha", "Nope", "x"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (3, Some("propertyNotFound")),
        "{error}"
    );
    assert_eq!(error["properties"][1], "Assignee", "{error}");
    let said = board.said(&["db", "set", "Tasks", "Alpha", "Nope", "x"]);
    assert!(said.contains("Status, Assignee"), "{said}");

    board.vault.ok(&["db", "new", "Tasks", "Twin"]);
    board
        .vault
        .ok(&["db", "new", "Tasks", "Twin", "--duplicate"]);
    let (code, error) = board.refused(&["db", "set", "Tasks", "Twin", "Status", "Done"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (4, Some("ambiguousNote")),
        "{error}"
    );
    assert_eq!(
        error["candidates"],
        json!(["Tasks/Twin 2.md", "Tasks/Twin.md"]),
        "{error}"
    );
    let said = board.said(&["db", "set", "Tasks", "Twin", "Status", "Done"]);
    assert!(
        said.contains("Tasks/Twin 2.md") && said.contains("Tasks/Twin.md"),
        "{said}"
    );

    board.vault.ok(&["db", "new", "Epics", "Tasks"]);
    fs::create_dir_all(board.vault.root.join("Projects")).unwrap();
    board.vault.tool(
        WRITE,
        "create_database",
        json!({"parent":"Projects","name":"Tasks"}),
    );
    let (code, error) = board.refused(&["db", "set", "Tasks", "Alpha", "Status", "Done"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (4, Some("ambiguousDatabase")),
        "{error}"
    );
    assert_eq!(
        error["candidates"],
        json!(["Projects/Tasks", "Tasks"]),
        "{error}"
    );
    let said = board.said(&["db", "set", "Tasks", "Alpha", "Status", "Done"]);
    assert!(said.contains("Projects/Tasks"), "{said}");
    // The folder tells them apart.
    board
        .vault
        .ok(&["db", "set", "./Tasks", "Alpha", "Status", "Done"]);
    for args in [
        &["db", "rows", "Tasks"][..],
        &["db", "show", "Tasks"],
        &["db", "new", "Tasks", "Q"],
    ] {
        let (code, error) = board.refused(args);
        assert_eq!(
            (code, error["code"].as_str()),
            (4, Some("ambiguousDatabase")),
            "{args:?}: {error}"
        );
    }
    let (code, error) = board.refused(&["db", "set", "./Tasks", "Nobody", "Status", "Done"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (3, Some("notFound")),
        "{error}"
    );
    let said = board.said(&["db", "set", "./Tasks", "Nobody", "Status", "Done"]);
    assert!(
        said.contains("db rows"),
        "a missing row says where to look: {said}"
    );
}

#[test]
fn messages_come_in_russian_too() {
    let board = Board::new();
    board.five_rows();
    let output = Command::new(env!("CARGO_BIN_EXE_amby"))
        .env("AMBY_APP_DATA_DIR", &board.vault.home)
        .env("LANG", "ru_RU.UTF-8")
        .env_remove("AMBY_LANG")
        .env_remove("LC_ALL")
        .env_remove("LC_MESSAGES")
        .arg("--vault")
        .arg(&board.vault.root)
        .args(["db", "set", "Tasks", "Alpha", "Status", "Revew"])
        .output()
        .unwrap();
    let said = String::from_utf8(output.stderr).unwrap();
    assert!(
        said.contains("варианта") && said.contains("Status: To Do"),
        "{said}"
    );
    for (args, word) in [
        (vec!["db", "new", "Tasks", "Alpha"], "--duplicate"),
        (
            vec!["db", "new", "Tasks", "Z", "--set", "Epic=Launch"],
            "db link",
        ),
        (
            vec!["db", "new", "Tasks", "Z", "--template", "nope"],
            "Bug, Spec, spec",
        ),
        (
            vec![
                "db", "set", "Tasks", "Alpha", "Status", "Done", "--if", "To Do",
            ],
            "Done",
        ),
    ] {
        let output = Command::new(env!("CARGO_BIN_EXE_amby"))
            .env("AMBY_APP_DATA_DIR", &board.vault.home)
            .env("LANG", "ru_RU.UTF-8")
            .env_remove("AMBY_LANG")
            .env_remove("LC_ALL")
            .env_remove("LC_MESSAGES")
            .arg("--vault")
            .arg(&board.vault.root)
            .args(&args)
            .output()
            .unwrap();
        let said = String::from_utf8(output.stderr).unwrap();
        assert!(
            said.contains(word) && said.chars().any(|c| ('а'..='я').contains(&c)),
            "{args:?}: {said}"
        );
    }
}

#[test]
fn set_keeps_unknown_values_the_bom_and_line_endings_of_a_row() {
    let board = Board::new();
    let source = format!(
        "\u{feff}---\r\namby-id: {}\r\nStatus: Legacy\r\ncustom: {{a: 1}}\r\n---\r\n# Miner\r\n\r\nBody",
        ulid(7)
    );
    fs::write(board.vault.root.join("Tasks/Miner.md"), &source).unwrap();
    board
        .vault
        .ok(&["db", "set", "Tasks", "Miner", "Session", "s1"]);
    assert_eq!(
        board.file("Miner"),
        source.replace("custom: {a: 1}\r\n", "custom: {a: 1}\r\nSession: s1\r\n")
    );
    let before = fs::read(board.vault.root.join("Tasks/Miner.md")).unwrap();
    board
        .vault
        .ok(&["db", "set", "Tasks", "Miner", "Session", "s1"]);
    assert_eq!(
        fs::read(board.vault.root.join("Tasks/Miner.md")).unwrap(),
        before
    );
    board.vault.ok(&[
        "db", "set", "Tasks", "Miner", "Status", "Done", "--if", "Legacy",
    ]);
    assert!(board.file("Miner").contains("\r\nStatus: Done\r\n"));
    assert!(board.file("Miner").starts_with('\u{feff}'));
    // The row reads by its handle although it has no `amby-title`.
    let rows = board.lines(&["db", "rows", "Tasks"]);
    assert!(rows.iter().any(|line| line.contains("Status=Done")));
}

#[test]
fn link_replaces_the_targets_in_both_directions_and_unlinks() {
    let board = Board::new();
    board.five_rows();
    let linked = board
        .vault
        .ok(&["db", "link", "Tasks", "Alpha", "Epic", "launch"]);
    assert_eq!(linked["dryRun"], false, "{linked}");
    assert_eq!(linked["targets"][0]["title"], "Launch", "{linked}");
    assert!(
        linked["targets"][0]["handle"].is_string()
            && linked["targets"][0]["path"] == "Epics/Launch.md",
        "{linked}"
    );
    let text = board.lines(&["db", "rows", "Tasks", "--where", "Epic=Launch"]);
    assert_eq!(text.len(), 1, "{text:?}");
    assert!(text[0].contains("Epic=Launch"), "{text:?}");
    // The other side lists the row, by its title.
    let epics = board.lines(&["db", "rows", "Epics", "--where", "Tasks=Alpha"]);
    assert_eq!(epics.len(), 1, "{epics:?}");
    assert!(
        epics[0].contains("\tLaunch\t") && epics[0].contains("Tasks=Alpha"),
        "{epics:?}"
    );
    let line = board.lines(&["db", "link", "Tasks", "Alpha", "Epic", "Beta"]);
    assert_eq!(line.len(), 1);
    assert!(
        line[0].contains("\tAlpha\t") && line[0].contains("Epic=Beta"),
        "{line:?}"
    );
    assert!(
        board.lines(&["db", "rows", "Epics", "--where", "Tasks=Alpha"])[0].contains("\tBeta\t")
    );
    let launch = board.lines(&["db", "rows", "Epics"]);
    assert!(
        launch
            .iter()
            .find(|l| l.contains("\tLaunch"))
            .unwrap()
            .ends_with("\tLaunch"),
        "replaced, so Launch lost it: {launch:?}"
    );
    // No target unlinks.
    board.vault.ok(&["db", "link", "Tasks", "Alpha", "Epic"]);
    assert!(
        board
            .lines(&["db", "rows", "Tasks", "--where", "Epic="])
            .len()
            == 5
    );
    // A relation without a limit takes several targets, by title, handle or path.
    let handle = ulid(3)[20..].to_lowercase();
    let result = board.vault.ok(&[
        "db",
        "link",
        "Tasks",
        "Alpha",
        "Depends on",
        "Bravo",
        &handle,
        "Tasks/Delta.md",
    ]);
    assert_eq!(result["targets"].as_array().unwrap().len(), 3, "{result}");
    let blocks = board.lines(&["db", "rows", "Tasks", "--where", "Blocks=Alpha"]);
    assert_eq!(blocks.len(), 3, "{blocks:?}");
}

#[test]
fn link_refuses_too_many_unknown_and_ambiguous_targets() {
    let board = Board::new();
    board.five_rows();
    board
        .vault
        .ok(&["db", "new", "Epics", "Launch", "--duplicate"]);
    board
        .vault
        .ok(&["db", "link", "Tasks", "Alpha", "Epic", "Beta"]);
    let before = snapshot(&board.vault.root);
    let (code, error) = board.refused(&[
        "db",
        "link",
        "Tasks",
        "Alpha",
        "Epic",
        "Beta",
        "Epics/Launch.md",
    ]);
    assert_eq!(
        (code, error["code"].as_str()),
        (2, Some("tooManyRelationTargets")),
        "{error}"
    );
    let said = board.said(&[
        "db",
        "link",
        "Tasks",
        "Alpha",
        "Epic",
        "Beta",
        "Epics/Launch.md",
    ]);
    assert!(said.contains("db show"), "{said}");
    let (code, error) = board.refused(&["db", "link", "Tasks", "Alpha", "Epic", "Launch"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (4, Some("ambiguousNote")),
        "{error}"
    );
    assert_eq!(
        error["candidates"],
        json!(["Epics/Launch 2.md", "Epics/Launch.md"]),
        "{error}"
    );
    let (code, error) = board.refused(&["db", "link", "Tasks", "Alpha", "Epic", "Nobody"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (3, Some("notFound")),
        "{error}"
    );
    let (_, error) = board.refused(&["db", "link", "Tasks", "Alpha", "Status", "Done"]);
    assert_eq!(error["code"], "unsupportedProperty", "{error}");
    let (_, error) = board.refused(&["db", "link", "Tasks", "Alpha", "Nope", "Beta"]);
    assert_eq!(error["code"], "propertyNotFound", "{error}");
    assert_eq!(error["properties"].as_array().unwrap().len(), 9, "{error}");
    // A target of this database is not a target of the Epic relation.
    let (_, error) = board.refused(&["db", "link", "Tasks", "Alpha", "Epic", "Bravo"]);
    assert_eq!(error["code"], "notFound", "{error}");
    assert_eq!(snapshot(&board.vault.root), before);
}

#[test]
fn link_refuses_a_row_that_changed_instead_of_forcing_it() {
    let board = Board::new();
    board.five_rows();
    let lease = amby_core::structural::try_lease(&board.vault.root).unwrap();
    let outcome = std::thread::scope(|scope| {
        let command = scope.spawn(|| {
            Command::new(env!("CARGO_BIN_EXE_amby"))
                .env("AMBY_APP_DATA_DIR", &board.vault.home)
                .env("AMBY_LOCK_WAIT_MS", "20000")
                .env("LANG", "en_US.UTF-8")
                .env_remove("AMBY_LANG")
                .env_remove("LC_ALL")
                .env_remove("LC_MESSAGES")
                .args(["--json", "--vault"])
                .arg(&board.vault.root)
                .args(["db", "link", "Tasks", "Alpha", "Epic", "Launch"])
                .output()
                .unwrap()
        });
        std::thread::sleep(Duration::from_millis(800));
        assert!(
            !command.is_finished(),
            "the command did not wait for the lease"
        );
        fs::write(
            board.vault.root.join("Tasks/Alpha.md"),
            format!("{}Edited meanwhile\n", board.file("Alpha")),
        )
        .unwrap();
        drop(lease);
        command.join().unwrap()
    });
    let reply: Value = serde_json::from_slice(&outcome.stdout).unwrap();
    assert_eq!(reply["error"]["code"], "revisionConflict", "{reply}");
    assert_eq!(outcome.status.code(), Some(6));
    assert!(
        !board.file("Alpha").contains("Epic"),
        "{}",
        board.file("Alpha")
    );
}

#[test]
fn every_database_command_answers_module_disabled_with_how_to_turn_it_on() {
    let board = Board::new();
    board.five_rows();
    fs::write(
        board.vault.root.join(".amby/workspace.json"),
        r#"{"profile":{"id":"custom","catalogRevision":"2026-11-20"},"enabledModules":["amby.tags"]}"#,
    )
    .unwrap();
    let before = snapshot(&board.vault.root);
    for args in [
        vec!["db", "list"],
        vec!["db", "show", "Tasks"],
        vec!["db", "rows", "Tasks"],
        vec!["db", "new", "Tasks", "X"],
        vec!["db", "new", "Tasks", "X", "--dry-run"],
        vec!["db", "set", "Tasks", "Alpha", "Status", "Done"],
        vec!["db", "set", "Tasks", "Alpha", "Status", "Done", "--dry-run"],
        vec!["db", "link", "Tasks", "Alpha", "Epic", "Launch"],
        vec![
            "db",
            "link",
            "Tasks",
            "Alpha",
            "Epic",
            "Launch",
            "--dry-run",
        ],
    ] {
        let (_, error) = board.refused(&args);
        assert_eq!(error["code"], "moduleDisabled", "{args:?}: {error}");
        let said = board.said(&args);
        assert!(
            said.contains("Settings") && said.contains("Modules"),
            "{args:?}: {said}"
        );
    }
    assert_eq!(snapshot(&board.vault.root), before);
}

#[test]
fn an_option_belongs_only_to_the_commands_that_use_it() {
    let board = Board::new();
    for args in [
        vec!["db", "list", "--where", "a=b"],
        vec!["db", "list", "--limit", "5"],
        vec!["db", "list", "--dry-run"],
        vec!["db", "show", "Tasks", "--sort", "Status"],
        vec!["db", "show", "Tasks", "--dry-run"],
        vec!["db", "rows", "Tasks", "--set", "a=b"],
        vec!["db", "rows", "Tasks", "--dry-run"],
        vec!["db", "rows", "Tasks", "--template", "x"],
        vec!["db", "rows", "Tasks", "--if", "x"],
        vec!["db", "rows", "Tasks", "--duplicate"],
        vec!["db", "new", "Tasks", "T", "--where", "a=b"],
        vec!["db", "new", "Tasks", "T", "--limit", "5"],
        vec!["db", "new", "Tasks", "T", "--sort", "a"],
        vec!["db", "new", "Tasks", "T", "--if", "x"],
        vec!["db", "guide", "Tasks", "--file", "f"],
        vec!["db", "set", "Tasks", "R", "Status", "--set", "a=b"],
        vec!["db", "set", "Tasks", "R", "Status", "--template", "x"],
        vec!["db", "set", "Tasks", "R", "Status", "--duplicate"],
        vec!["db", "set", "Tasks", "R", "Status", "--where", "a=b"],
        vec!["db", "set", "Tasks", "R", "Status", "--limit", "5"],
        vec!["db", "link", "Tasks", "R", "Epic", "--if", "x"],
        vec!["db", "link", "Tasks", "R", "Epic", "--set", "a=b"],
        vec!["db", "link", "Tasks", "R", "Epic", "--duplicate"],
        vec!["db", "link", "Tasks", "R", "Epic", "--template", "x"],
        vec!["ls", "--where", "a=b"],
        vec!["ls", "--sort", "a"],
        vec!["search", "x", "--set", "a=b"],
        vec!["cat", "x", "--if", "a"],
        vec!["prop", "set", "n", "a", "--if", "x"],
        vec!["new", "Projects/X", "--duplicate"],
        vec!["append", "Projects/Plan.md", "--set", "a=b"],
        vec!["tags", "--duplicate"],
        vec!["db"],
        vec!["db", "rows"],
        vec!["db", "set", "Tasks", "R"],
        vec!["db", "new", "Tasks"],
        vec!["db", "nope"],
        vec!["db", "rows", "Tasks", "--where"],
        vec!["db", "rows", "Tasks", "--limit", "1001"],
    ] {
        let (code, error) = board.refused(&args);
        assert_eq!(
            (code, error["code"].as_str()),
            (2, Some("usage")),
            "{args:?}: {error}"
        );
    }
    // The options of the existing commands are as before.
    board.vault.ok(&["search", "Plan", "--limit", "3"]);
    board
        .vault
        .ok(&["db", "new", "Tasks", "Ok", "--template", "bug", "--dry-run"]);
}

#[test]
fn a_plain_request_of_the_old_tool_still_works_with_no_new_fields() {
    let board = Board::new();
    let created = board.vault.tool(
        WRITE,
        "create_database_row",
        json!({"databaseId":board.tasks,"title":"Old way"}),
    );
    assert_eq!(created["title"], "Old way", "{created}");
    let file = board.file("Old way");
    assert!(
        file.contains("Status: To Do"),
        "defaults apply as before: {file}"
    );
    let refused = board.vault.tool(
        WRITE,
        "create_database_row",
        json!({"databaseId":board.tasks,"title":"Old way 2","values":"Status=Done"}),
    );
    assert_eq!(refused["error"], "invalidArguments", "{refused}");
}

#[test]
fn a_desktop_with_the_vault_open_gets_the_new_requests() {
    // A desktop that holds the lease is asked for a row with values; it answers with the code
    // of a refusal, which the CLI explains by reading the vault.
    let board = Board::new();
    let description = board.vault.root.join("description.md");
    fs::write(&description, "Starting text.\n").unwrap();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let mut listener = {
        let _scope = runtime.enter();
        cli_ipc::Listener::bind(&board.vault.home).unwrap()
    };
    let _lease = amby_core::structural::try_lease(&board.vault.root).unwrap();
    let mut seen = Vec::new();
    std::thread::scope(|scope| {
        let work = scope.spawn(|| {
            board.vault.json(&[
                "db",
                "new",
                "Tasks",
                "Via desktop",
                "--set",
                "Status=Review",
                "--file",
                description.to_str().unwrap(),
            ])
        });
        runtime.block_on(async {
            let mut stream = tokio::time::timeout(Duration::from_secs(20), listener.accept())
                .await
                .expect("the CLI did not ask the desktop")
                .unwrap();
            let request = cli_ipc::read_request(&mut stream).await.unwrap().unwrap();
            seen.push(serde_json::to_value(&request).unwrap());
            let _ = cli_ipc::write_response(&mut stream, Err("rowExists".into())).await;
        });
        let (code, reply) = work.join().unwrap();
        assert_eq!(code, Some(6), "{reply}");
        assert_eq!(reply["error"]["code"], "rowExists", "{reply}");
    });
    let sent = seen[0].to_string();
    assert!(
        sent.contains("createDatabaseRow")
            && sent.contains("Status")
            && sent.contains(r#""description":"Starting text.\n""#),
        "{sent}"
    );
}

#[allow(dead_code)]
fn unused(_: Output) {}

/// A row whose header holds values the properties cannot read.
fn unreadable(board: &Board) -> String {
    board.row(
        20,
        "Odd",
        &[
            "Status: [Done, Review]",
            "Assignee: {a: 1}",
            "Estimate: three",
            "Ready: maybe",
            "Labels: [props]",
        ],
    );
    board.file("Odd")
}

#[test]
fn an_unreadable_stored_value_is_never_taken_for_an_empty_cell() {
    let board = Board::new();
    let before = unreadable(&board);
    // MCP: an empty expected value does not match, and the raw value is shown.
    let refused = board.vault.tool(
        WRITE,
        "set_database_value",
        json!({"databaseId":"Tasks","noteId":"Odd","propertyId":"Status","value":"To Do",
            "expectedValue":null}),
    );
    assert_eq!(refused["error"], "valueChanged", "{refused}");
    assert_eq!(refused["current"], json!(["Done", "Review"]), "{refused}");
    let refused = board.vault.tool(
        WRITE,
        "set_database_value",
        json!({"databaseId":"Tasks","noteId":"Odd","propertyId":"Assignee","value":"owner",
            "expectedValue":null}),
    );
    assert_eq!(refused["error"], "valueChanged", "{refused}");
    // A list is not matched by a plain value either.
    let (code, error) = board.refused(&[
        "db", "set", "Tasks", "Odd", "Status", "Done", "--if", "Done",
    ]);
    assert_eq!(
        (code, error["code"].as_str()),
        (6, Some("valueChanged")),
        "{error}"
    );
    // Without --if the cell was never read as a value, so it is refused with the raw value.
    for (name, value, current) in [
        ("Status", "To Do", json!(["Done", "Review"])),
        ("Assignee", "owner", json!({"a": 1})),
        ("Estimate", "5", json!("three")),
        ("Ready", "true", json!("maybe")),
    ] {
        let (code, error) = board.refused(&["db", "set", "Tasks", "Odd", name, value]);
        assert_eq!(
            (code, error["code"].as_str()),
            (6, Some("unreadableValue")),
            "{name}: {error}"
        );
        assert_eq!(error["current"], current, "{name}: {error}");
        let said = board.said(&["db", "set", "Tasks", "Odd", name, value]);
        assert!(
            said.contains(name) && !said.contains("The request failed"),
            "{said}"
        );
        let (_, error) = board.refused(&["db", "set", "Tasks", "Odd", name, value, "--dry-run"]);
        assert_eq!(error["code"], "unreadableValue", "{name}: {error}");
    }
    assert_eq!(board.file("Odd"), before);
    // A plain value is replaced by naming it; a list or mapping only in the app.
    board.vault.ok(&[
        "db", "set", "Tasks", "Odd", "Estimate", "5", "--if", "three",
    ]);
    board.vault.ok(&[
        "db", "set", "Tasks", "Odd", "Ready", "true", "--if", "maybe",
    ]);
    let file = board.file("Odd");
    assert!(
        file.contains("Estimate: 5") && file.contains("Ready: true"),
        "{file}"
    );
    assert!(
        file.contains("Status: [Done, Review]") && file.contains("Assignee: {a: 1}"),
        "{file}"
    );
    // An absent key, null and "" are empty cells.
    board
        .vault
        .ok(&["db", "set", "Tasks", "Odd", "Session", "x", "--if", ""]);
    board.row(21, "Blank", &["Session: \"\""]);
    board
        .vault
        .ok(&["db", "set", "Tasks", "Blank", "Session", "y", "--if", ""]);
    // A legacy option stays a value of the property.
    board.row(22, "Old", &["Status: Legacy"]);
    board
        .vault
        .ok(&["db", "set", "Tasks", "Old", "Status", "Done"]);
    // The listing shows what is stored.
    board.row(23, "Shown", &["Status: [Done, Review]", "Estimate: three"]);
    let all = board.lines(&["db", "rows", "Tasks"]);
    let shown = all.iter().find(|line| line.contains("\tShown")).unwrap();
    assert!(
        shown.contains("Status=") && shown.contains("Review") && shown.contains("Estimate=three"),
        "{shown}"
    );
}

#[test]
fn a_property_edit_does_not_replace_an_unreadable_list_but_keeps_working_for_scalars() {
    let board = Board::new();
    let before = unreadable(&board);
    let note = "Tasks/Odd.md";
    let (code, error) = board.refused(&["prop", "set", note, "Status", "Done"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (6, Some("unreadableValue")),
        "{error}"
    );
    assert_eq!(error["current"], json!(["Done", "Review"]), "{error}");
    let refused = board.vault.tool(
        WRITE,
        "set_property",
        json!({"path":note,"name":"Assignee","value":"owner"}),
    );
    assert_eq!(refused["error"], "unreadableValue", "{refused}");
    let bulk = board.vault.tool(
        WRITE,
        "bulk_set_property",
        json!({"filter":{"folder":"Tasks"},"name":"Status","value":"Done"}),
    );
    assert_eq!(bulk["notes"][0]["error"], "unreadableValue", "{bulk}");
    assert_eq!(board.file("Odd"), before);
    board.vault.ok(&["prop", "set", note, "Estimate", "7"]);
    board
        .vault
        .ok(&["prop", "set", note, "Labels", "characters"]);
    assert!(
        board.file("Odd").contains("Estimate: 7"),
        "{}",
        board.file("Odd")
    );
}

#[test]
fn existing_codes_keep_their_exit_codes_and_not_found_stays_true_for_every_command() {
    let board = Board::new();
    board.five_rows();
    let (code, _) = board.refused(&["db", "link", "Tasks", "Alpha", "Status", "Beta"]);
    assert_eq!(code, 1, "unsupportedProperty was 1 before");
    fs::write(
        board.vault.root.join(".amby/workspace.json"),
        r#"{"profile":{"id":"custom","catalogRevision":"2026-11-20"},"enabledModules":["amby.tags"]}"#,
    )
    .unwrap();
    let (code, error) = board.refused(&["templates"]);
    assert_eq!(
        (code, error["code"].as_str()),
        (1, Some("moduleDisabled")),
        "{error}"
    );
    let (code, _) = board.refused(&["db", "list"]);
    assert_eq!(code, 1);
    let said = board.said(&["cat", "Nope"]);
    assert!(!said.contains("amby db"), "{said}");
    let board = Board::new();
    let said = board.said(&["db", "rows", "Nope"]);
    assert!(
        said.contains("amby db list"),
        "a missing database says where to look: {said}"
    );
}

#[test]
fn a_completed_relation_request_is_answered_again_after_its_rows_are_gone() {
    let board = Board::new();
    board.five_rows();
    let tasks = board
        .vault
        .ok(&["db", "rows", "Tasks", "--where", "Status=Done"]);
    let row = tasks["rows"][0]["noteId"].clone();
    let revision = tasks["rows"][0]["revision"].clone();
    let property = board.vault.ok(&["db", "show", "Tasks"])["properties"]
        .as_array()
        .unwrap()
        .iter()
        .find(|property| property["name"] == "Epic")
        .unwrap()["id"]
        .clone();
    let epics = board.vault.ok(&["db", "rows", "Epics"]);
    let target = epics["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["title"] == "Launch")
        .unwrap()["noteId"]
        .clone();
    let call = json!({"databaseId":board.tasks,"noteId":row,"propertyId":property,
        "targetNoteIds":[target],"expectedRevision":revision,"operationId":"link-once"});
    let first = board
        .vault
        .tool(WRITE, "set_database_relation", call.clone());
    assert!(first.get("error").is_none(), "{first}");
    fs::remove_file(board.vault.root.join("Epics/Launch.md")).unwrap();
    let again = board.vault.tool(WRITE, "set_database_relation", call);
    assert!(again.get("error").is_none(), "{again}");
    assert_eq!(again["revisions"], first["revisions"], "{again}");
}

#[test]
fn a_property_that_cannot_be_written_has_its_own_code() {
    let board = Board::new();
    board.five_rows();
    board.edit_manifest(|manifest| {
        let properties = manifest["properties"].as_array_mut().unwrap();
        for (number, name) in [(31, "Next: step"), (32, "amby-note")] {
            properties.push(json!({"type":"text","id":ulid(number),"name":name,
                "pageVisibility":"alwaysShow","config":{"multiline":false}}));
        }
    });
    let before = snapshot(&board.vault.root);
    for name in ["Next: step", "amby-note"] {
        let set = format!("{name}=1");
        let (code, error) = board.refused(&["db", "new", "Tasks", "Fresh", "--set", &set]);
        assert_eq!(
            (code, error["code"].as_str()),
            (2, Some("unwritableProperty")),
            "{name}: {error}"
        );
        assert_eq!(error["property"], name, "{error}");
        let said = board.said(&["db", "new", "Tasks", "Fresh", "--set", &set]);
        assert!(
            said.contains(name) && !said.contains("The request failed"),
            "{said}"
        );
        let (_, error) = board.refused(&["db", "set", "Tasks", "Alpha", name, "1"]);
        assert_eq!(error["code"], "unwritableProperty", "{name}: {error}");
    }
    assert_eq!(snapshot(&board.vault.root), before);
}

#[test]
fn a_database_list_that_is_cut_says_so_in_both_languages() {
    let board = Board::new();
    let calls: Vec<_> = (0..100)
        .map(|number| {
            json!({"jsonrpc":"2.0","id":number + 1,"method":"tools/call","params":{
                "name":"create_database","arguments":{"parent":".","name":format!("Extra {number:03}")}}})
        })
        .collect();
    board.vault.mcp(WRITE, &calls);
    let data = board.vault.ok(&["db", "list"]);
    assert_eq!(
        (data["truncated"].clone(), data["total"].clone()),
        (json!(true), json!(102)),
        "{data}"
    );
    let text = board.lines(&["db", "list"]);
    assert!(text.last().unwrap().contains("100 of 102"), "{text:?}");
    let output = Command::new(env!("CARGO_BIN_EXE_amby"))
        .env("AMBY_APP_DATA_DIR", &board.vault.home)
        .env("LANG", "ru_RU.UTF-8")
        .env_remove("AMBY_LANG")
        .env_remove("LC_ALL")
        .env_remove("LC_MESSAGES")
        .arg("--vault")
        .arg(&board.vault.root)
        .args(["db", "list"])
        .output()
        .unwrap();
    let last = String::from_utf8(output.stdout)
        .unwrap()
        .lines()
        .last()
        .unwrap()
        .to_owned();
    assert!(
        last.contains("100 из 102") && last.chars().any(|c| ('а'..='я').contains(&c)),
        "{last}"
    );
}

#[test]
fn a_list_that_reading_would_shorten_is_unreadable_and_is_never_replaced() {
    let board = Board::new();
    for (number, header) in [
        (40, "Labels: [1, 2]"),
        (41, "Labels: [props, 1]"),
        (42, "Labels: [props, {a: 1}]"),
        (43, "Labels: [props, props]"),
    ] {
        let title = format!("List {number}");
        board.row(number, &title, &[header]);
        let before = board.file(&title);
        let refused = board.vault.tool(
            WRITE,
            "set_database_value",
            json!({"databaseId":"Tasks","noteId":title,"propertyId":"Labels","value":["props"],
                "expectedValue":null}),
        );
        assert_eq!(refused["error"], "valueChanged", "{header}: {refused}");
        let (code, error) = board.refused(&["db", "set", "Tasks", &title, "Labels", "characters"]);
        assert_eq!(
            (code, error["code"].as_str()),
            (6, Some("unreadableValue")),
            "{header}: {error}"
        );
        let (_, error) =
            board.refused(&["db", "set", "Tasks", &title, "Labels", "props", "--if", ""]);
        assert_eq!(error["code"], "valueChanged", "{header}: {error}");
        let note = format!("Tasks/{title}.md");
        let (_, error) = board.refused(&["prop", "set", &note, "Labels", "characters"]);
        assert_eq!(error["code"], "unreadableValue", "{header}: {error}");
        let said = board.said(&["prop", "set", &note, "Labels", "characters"]);
        assert!(
            said.contains("amby db set") && !said.contains("use --if"),
            "{said}"
        );
        assert_eq!(board.file(&title), before, "{header}");
    }
    // A plain string that reads completely is a value.
    board.row(44, "Plain", &["Labels: props, characters"]);
    board.vault.ok(&[
        "db",
        "set",
        "Tasks",
        "Plain",
        "Labels",
        "props",
        "--if",
        "props",
        "--if",
        "characters",
    ]);
    // So is a whole number in a text, but not a decimal.
    board.row(45, "Whole", &["Session: 5"]);
    board
        .vault
        .ok(&["db", "set", "Tasks", "Whole", "Session", "x", "--if", "5"]);
    board.row(46, "Decimal", &["Session: 1.50"]);
    let (_, error) = board.refused(&["db", "set", "Tasks", "Decimal", "Session", "x"]);
    assert_eq!(error["code"], "unreadableValue", "{error}");
}

#[test]
fn renaming_a_field_to_a_taken_name_keeps_its_code() {
    let board = Board::new();
    let status = board.vault.ok(&["db", "show", "Tasks"])["properties"][0].clone();
    let refused = board.vault.tool(
        WRITE,
        "rename_database_property",
        json!({"databaseId":board.tasks,"propertyId":status["id"],"name":"assignee",
            "expectedRevision":board.revision(&board.tasks)}),
    );
    assert_eq!(refused["error"], "mutationConflict", "{refused}");
}
