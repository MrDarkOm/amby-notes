//! The CLI <-> MCP parity gaps that were closed (docs/cli.md#parity): what the CLI had and MCP did
//! not (`onlyIf`, `also`, `values`, `template`, `duplicate`, `dryRun`, `limit`, the database guide,
//! recovery) and what MCP had and the CLI did not (`attachments read`, `db rename`,
//! `db field rename`, `db relation add`). Each surface must answer with the same codes and bytes
//! as the other, because both call the same `amby-core` function.
#![allow(
    clippy::unwrap_used,
    reason = "a fixture that cannot be set up fails the test"
)]

mod common;

use base64::Engine as _;
use common::{vault, Vault};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::process::{Command, Stdio};

const WRITE: Option<&str> = Some("--allow-write");
const ROW_ID: &str = "01JD0000000000000000000001";

/// A task board "Tasks" and a row "Row" at To Do, written as a Windows editor would: a BOM and
/// CRLF line ends.
fn board() -> Vault {
    let vault = vault(false);
    let created = vault.tool(
        WRITE,
        "create_database",
        json!({"parent":".","name":"Tasks","kind":"taskBoard"}),
    );
    assert!(created.get("error").is_none(), "{created}");
    fs::write(
        vault.root.join("Tasks/Row.md"),
        format!("\u{feff}---\r\namby-id: {ROW_ID}\r\nStatus: To Do\r\n---\r\nBody\r\n"),
    )
    .unwrap();
    vault
}

fn bytes(vault: &Vault) -> Vec<u8> {
    fs::read(vault.root.join("Tasks/Row.md")).unwrap()
}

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

fn written(result: &Value) {
    assert!(result.get("error").is_none(), "{result}");
    assert!(result["revisions"][0]["revision"].is_string(), "{result}");
}

// ----- set_database_value: also, onlyIf, dryRun -----

fn take(vault: &Vault, agent: &str) -> Value {
    vault.tool(
        WRITE,
        "set_database_value",
        json!({"databaseId":"Tasks","noteId":"Row","propertyId":"Status","value":"In Progress",
            "expectedValue":"To Do","also":[{"property":"Session","value":agent}]}),
    )
}

#[test]
fn set_database_value_also_writes_both_cells_in_one_publication() {
    let vault = board();
    let before = String::from_utf8(bytes(&vault)).unwrap();
    let reply = take(&vault, "agent-A");
    written(&reply);
    assert_eq!(reply["cells"].as_array().unwrap().len(), 2, "{reply}");
    let after = String::from_utf8(bytes(&vault)).unwrap();
    assert!(after.starts_with('\u{feff}'), "BOM kept");
    assert!(
        !after.replace("\r\n", "").contains('\n'),
        "CRLF kept: {after:?}"
    );
    assert!(after.contains("Status: In Progress"), "{after:?}");
    assert!(after.contains("Session: agent-A"), "{after:?}");
    assert!(after.len() > before.len());
    // One write: one revision of the one row.
    assert_eq!(reply["revisions"].as_array().unwrap().len(), 1, "{reply}");
}

#[test]
fn set_database_value_only_if_refuses_exactly_like_the_cli() {
    let vault = board();
    written(&take(&vault, "agent-A"));
    let before = bytes(&vault);
    let refused = vault.tool(
        WRITE,
        "set_database_value",
        json!({"databaseId":"Tasks","noteId":"Row","propertyId":"Status","value":"Done",
            "expectedValue":"In Progress","onlyIf":[{"property":"Session","value":"agent-B"}]}),
    );
    assert_eq!(refused["error"], "valueChanged", "{refused}");
    assert_eq!(refused["property"], "Session", "{refused}");
    assert_eq!(refused["current"], "agent-A", "{refused}");
    assert_eq!(bytes(&vault), before);
    // The CLI refuses the same change with the same code and the same detail.
    let (code, cli) = vault.json(&[
        "db",
        "set",
        "Tasks",
        "Row",
        "Status",
        "Done",
        "--if",
        "In Progress",
        "--only-if",
        "Session=agent-B",
    ]);
    assert_eq!(code, Some(6), "{cli}");
    assert_eq!(cli["error"]["code"], refused["error"], "{cli}");
    assert_eq!(cli["error"]["property"], refused["property"], "{cli}");
    assert_eq!(cli["error"]["current"], refused["current"], "{cli}");
    assert_eq!(bytes(&vault), before);

    let done = vault.tool(
        WRITE,
        "set_database_value",
        json!({"databaseId":"Tasks","noteId":"Row","propertyId":"Status","value":"Done",
            "expectedValue":"In Progress","onlyIf":[{"property":"Session","value":"agent-A"}]}),
    );
    written(&done);
    assert!(String::from_utf8(bytes(&vault))
        .unwrap()
        .contains("Status: Done"));
    // A guard on an unknown property or option is refused with what there is to choose from.
    let refused = vault.tool(
        WRITE,
        "set_database_value",
        json!({"databaseId":"Tasks","noteId":"Row","propertyId":"Status","value":"Review",
            "expectedValue":"Done","onlyIf":[{"property":"Nope","value":"x"}]}),
    );
    assert_eq!(refused["error"], "propertyNotFound", "{refused}");
    assert!(refused["properties"].is_array(), "{refused}");
}

#[test]
fn set_database_value_also_and_only_if_need_the_value_guard_and_a_clean_shape() {
    let vault = board();
    let before = bytes(&vault);
    for arguments in [
        // Only the revision guards: the several-cell write is guarded by the value.
        json!({"also":[{"property":"Session","value":"a"}],"expectedRevision":"x"}),
        json!({"also":[{"property":"Session","value":"a"}]}),
        json!({"onlyIf":[{"property":"Session","value":"a"}],"expectedRevision":"x"}),
        // Not a list, a cell without a value, an unknown key.
        json!({"also":"Session=a","expectedValue":"To Do"}),
        json!({"also":[{"property":"Session"}],"expectedValue":"To Do"}),
        json!({"also":[{"property":"Session","value":"a","extra":1}],"expectedValue":"To Do"}),
        json!({"onlyIf":{"property":"Session","value":"a"},"expectedValue":"To Do"}),
        json!({"dryRun":"yes","expectedValue":"To Do"}),
    ] {
        let mut all = json!({"databaseId":"Tasks","noteId":"Row","propertyId":"Status",
            "value":"In Progress"});
        for (key, value) in arguments.as_object().unwrap() {
            all[key] = value.clone();
        }
        let refused = vault.tool(WRITE, "set_database_value", all);
        assert_eq!(
            refused["error"], "invalidArguments",
            "{arguments}: {refused}"
        );
    }
    // The same property twice is refused, as in the CLI.
    let refused = vault.tool(
        WRITE,
        "set_database_value",
        json!({"databaseId":"Tasks","noteId":"Row","propertyId":"Session","value":"a",
            "expectedValue":null,"also":[{"property":"Session","value":"b"}]}),
    );
    assert_eq!(refused["error"], "repeatedProperty", "{refused}");
    assert_eq!(bytes(&vault), before);
}

#[test]
fn set_database_value_dry_run_changes_nothing_and_shows_every_cell() {
    let vault = board();
    let before = snapshot(&vault.root);
    let preview = vault.tool(
        WRITE,
        "set_database_value",
        json!({"databaseId":"Tasks","noteId":"Row","propertyId":"Status","value":"In Progress",
            "expectedValue":"To Do","also":[{"property":"Session","value":"agent-A"}],
            "dryRun":true}),
    );
    assert_eq!(preview["dryRun"], true, "{preview}");
    assert_eq!(preview["cells"].as_array().unwrap().len(), 2, "{preview}");
    let plain = vault.tool(
        WRITE,
        "set_database_value",
        json!({"databaseId":"Tasks","noteId":"Row","propertyId":"Status","value":"Review",
            "expectedValue":"To Do","dryRun":true}),
    );
    assert_eq!(plain["dryRun"], true, "{plain}");
    assert_eq!(plain["from"], "To Do", "{plain}");
    assert_eq!(plain["to"], "Review", "{plain}");
    // A preview refuses what the write would refuse.
    let refused = vault.tool(
        WRITE,
        "set_database_value",
        json!({"databaseId":"Tasks","noteId":"Row","propertyId":"Status","value":"Review",
            "expectedValue":"Done","dryRun":true}),
    );
    assert_eq!(refused["error"], "valueChanged", "{refused}");
    assert_eq!(snapshot(&vault.root), before);
}

// ----- append_note: database + onlyIf -----

#[test]
fn append_note_only_if_checks_a_row_cell_like_db_append() {
    let vault = board();
    written(&take(&vault, "agent-A"));
    let before = bytes(&vault);
    let refused = vault.tool(
        WRITE,
        "append_note",
        json!({"path":"Tasks/Row.md","content":"\nprogress\n","database":"Tasks",
            "onlyIf":[{"property":"Session","value":"agent-B"}]}),
    );
    assert_eq!(refused["error"], "valueChanged", "{refused}");
    assert_eq!(refused["property"], "Session", "{refused}");
    assert_eq!(refused["current"], "agent-A", "{refused}");
    assert_eq!(bytes(&vault), before);
    let file = vault.root.join("note.txt");
    fs::write(&file, "\nprogress\n").unwrap();
    let (code, cli) = vault.json(&[
        "db",
        "append",
        "Tasks",
        "Row",
        "--file",
        file.to_str().unwrap(),
        "--only-if",
        "Session=agent-B",
    ]);
    assert_eq!(code, Some(6), "{cli}");
    assert_eq!(cli["error"]["code"], refused["error"], "{cli}");
    assert_eq!(cli["error"]["current"], refused["current"], "{cli}");

    let preview = vault.tool(
        WRITE,
        "append_note",
        json!({"path":"Tasks/Row.md","content":"\nprogress\n","database":"Tasks",
            "onlyIf":[{"property":"Session","value":"agent-A"}],"dryRun":true}),
    );
    assert!(preview.get("error").is_none(), "{preview}");
    assert_eq!(bytes(&vault), before);
    let appended = vault.tool(
        WRITE,
        "append_note",
        json!({"path":"Tasks/Row.md","content":"\nprogress\n","database":"Tasks",
            "onlyIf":[{"property":"Session","value":"agent-A"}]}),
    );
    assert!(appended.get("error").is_none(), "{appended}");
    let after = String::from_utf8(bytes(&vault)).unwrap();
    assert!(after.contains("progress"), "{after:?}");
    assert!(after.starts_with('\u{feff}'), "BOM kept");

    // A guard needs the database, and a database needs a guard; a note that is not a row of the
    // database is not written.
    let before = bytes(&vault);
    for arguments in [
        json!({"path":"Tasks/Row.md","content":"x","onlyIf":[{"property":"Session","value":"agent-A"}]}),
        json!({"path":"Tasks/Row.md","content":"x","database":"Tasks"}),
        json!({"path":"Tasks/Row.md","content":"x","database":"Tasks","onlyIf":[]}),
    ] {
        let refused = vault.tool(WRITE, "append_note", arguments.clone());
        assert_eq!(
            refused["error"], "invalidArguments",
            "{arguments}: {refused}"
        );
    }
    let other = vault.tool(
        WRITE,
        "append_note",
        json!({"path":"Projects/Plan.md","content":"x","database":"Tasks",
            "onlyIf":[{"property":"Session","value":"agent-A"}]}),
    );
    assert_eq!(other["error"], "notFound", "{other}");
    assert_eq!(bytes(&vault), before);
    assert!(!vault.read("Projects/Plan.md").ends_with('x'));
    // Without a guard append_note is what it was.
    let plain = vault.tool(
        WRITE,
        "append_note",
        json!({"path":"Projects/Plan.md","content":"\nmore\n"}),
    );
    assert!(plain.get("error").is_none(), "{plain}");
}

// ----- create_database_row: values, template, duplicate, dryRun -----

/// A task board with a "Bug" template.
fn board_with_template() -> Vault {
    let vault = vault(false);
    let created = vault.tool(
        WRITE,
        "create_database",
        json!({"parent":".","name":"Tasks","kind":"taskBoard"}),
    );
    assert!(created.get("error").is_none(), "{created}");
    let path = vault.root.join("Tasks/Tasks.json");
    let mut manifest: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    let status = manifest["properties"]
        .as_array()
        .unwrap()
        .iter()
        .find(|property| property["name"] == "Status")
        .unwrap()
        .clone();
    let in_progress = status["config"]["options"]
        .as_array()
        .unwrap()
        .iter()
        .find(|option| option["name"] == "In Progress")
        .unwrap()["id"]
        .clone();
    let id = "01JD0000000000000000000901";
    let database_id = manifest["databaseId"].clone();
    manifest["templateOrder"]
        .as_array_mut()
        .unwrap()
        .push(json!(id));
    manifest["templates"].as_array_mut().unwrap().push(json!({
        "format":"amby-database-template","formatVersion":1,
        "databaseId":database_id,"templateId":id,"name":"Bug",
        "body":"## Steps\n\n## Expected\n",
        "values":{status["id"].as_str().unwrap():{"type":"status","optionId":in_progress}}
    }));
    fs::write(&path, serde_json::to_vec_pretty(&manifest).unwrap()).unwrap();
    vault
}

#[test]
fn create_database_row_takes_values_and_a_template_like_db_new() {
    let vault = board_with_template();
    let row = vault.tool(
        WRITE,
        "create_database_row",
        json!({"databaseId":"Tasks","title":"Crash","template":"bug",
            "values":[{"property":"Assignee","value":"Owner"}]}),
    );
    assert!(row.get("error").is_none(), "{row}");
    assert_eq!(row["values"]["Status"], "In Progress", "{row}");
    let mcp_file = vault.read("Tasks/Crash.md");
    assert!(
        mcp_file.ends_with("## Steps\n\n## Expected\n"),
        "{mcp_file}"
    );

    // The CLI makes the same row: the same bytes but the title and the ID.
    vault.ok(&[
        "db",
        "new",
        "Tasks",
        "Crash CLI",
        "--template",
        "bug",
        "--set",
        "Assignee=Owner",
    ]);
    let normalize = |text: String, title: &str| {
        text.lines()
            .filter(|line| !line.starts_with("amby-id:"))
            .collect::<Vec<_>>()
            .join("\n")
            .replace(title, "T")
    };
    assert_eq!(
        normalize(mcp_file, "Crash"),
        normalize(vault.read("Tasks/Crash CLI.md"), "Crash CLI")
    );

    // A value is checked as `--set` is: an unknown option is refused with the options, a cell
    // given twice and a relation are refused, and nothing is created.
    let before = snapshot(&vault.root);
    for (values, code) in [
        (
            json!([{"property":"Status","value":"Revew"}]),
            "unknownOption",
        ),
        (json!([{"property":"Status","value":""}]), "statusRequired"),
        (
            json!([{"property":"Session","value":"a"},{"property":"Session","value":"b"}]),
            "repeatedProperty",
        ),
        (json!([{"property":"Nope","value":"a"}]), "propertyNotFound"),
    ] {
        let refused = vault.tool(
            WRITE,
            "create_database_row",
            json!({"databaseId":"Tasks","title":"Refused","values":values}),
        );
        assert_eq!(refused["error"], code, "{values}: {refused}");
        let sets: Vec<String> = values
            .as_array()
            .unwrap()
            .iter()
            .map(|cell| {
                format!(
                    "{}={}",
                    cell["property"].as_str().unwrap(),
                    cell["value"].as_str().unwrap()
                )
            })
            .collect();
        let mut args = vec!["db", "new", "Tasks", "Refused"];
        for set in &sets {
            args.extend(["--set", set.as_str()]);
        }
        let (_, cli) = vault.json(&args);
        assert_eq!(cli["error"]["code"], code, "{values}: {cli}");
    }
    let unknown = vault.tool(
        WRITE,
        "create_database_row",
        json!({"databaseId":"Tasks","title":"Refused","values":[{"property":"Status","value":"Revew"}]}),
    );
    assert_eq!(unknown["options"][0], "To Do", "{unknown}");
    let refused = vault.tool(
        WRITE,
        "create_database_row",
        json!({"databaseId":"Tasks","title":"Refused","template":"nope"}),
    );
    assert_eq!(refused["error"], "unknownTemplate", "{refused}");
    assert!(
        refused["templates"]
            .as_array()
            .unwrap()
            .contains(&json!("Bug")),
        "{refused}"
    );
    assert_eq!(snapshot(&vault.root), before);
}

#[test]
fn create_database_row_refuses_a_title_the_database_has_unless_duplicate() {
    let vault = board();
    let before = snapshot(&vault.root);
    // `Row` exists: the default is the CLI's default, a refusal.
    let refused = vault.tool(
        WRITE,
        "create_database_row",
        json!({"databaseId":"Tasks","title":"row"}),
    );
    assert_eq!(refused["error"], "rowExists", "{refused}");
    assert_eq!(snapshot(&vault.root), before);
    let (code, cli) = vault.json(&["db", "new", "Tasks", "row"]);
    assert_eq!(code, Some(6), "{cli}");
    assert_eq!(cli["error"]["code"], "rowExists");

    let twin = vault.tool(
        WRITE,
        "create_database_row",
        json!({"databaseId":"Tasks","title":"Row","duplicate":true}),
    );
    assert!(twin.get("error").is_none(), "{twin}");
    assert_eq!(
        vault.ok(&["db", "rows", "Tasks"])["rows"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    for arguments in [
        json!({"databaseId":"Tasks","title":"X","duplicate":"yes"}),
        json!({"databaseId":"Tasks","title":"X","values":"Status=To Do"}),
        json!({"databaseId":"Tasks","title":"X","values":[{"property":"Status"}]}),
        json!({"databaseId":"Tasks","title":"X","template":""}),
        json!({"databaseId":"Tasks","title":"X","dryRun":1}),
    ] {
        let refused = vault.tool(WRITE, "create_database_row", arguments.clone());
        assert_eq!(
            refused["error"], "invalidArguments",
            "{arguments}: {refused}"
        );
    }
}

#[test]
fn create_database_row_dry_run_creates_nothing_and_matches_the_write() {
    let vault = board();
    let before = snapshot(&vault.root);
    let preview = vault.tool(
        WRITE,
        "create_database_row",
        json!({"databaseId":"Tasks","title":"Fresh","dryRun":true,
            "values":[{"property":"Status","value":"Review"}]}),
    );
    assert_eq!(preview["dryRun"], true, "{preview}");
    assert_eq!(preview["values"]["Status"], "Review", "{preview}");
    assert_eq!(snapshot(&vault.root), before);
    let refused = vault.tool(
        WRITE,
        "create_database_row",
        json!({"databaseId":"Tasks","title":"Row","dryRun":true}),
    );
    assert_eq!(refused["error"], "rowExists", "{refused}");
    let made = vault.tool(
        WRITE,
        "create_database_row",
        json!({"databaseId":"Tasks","title":"Fresh",
            "values":[{"property":"Status","value":"Review"}]}),
    );
    assert!(made.get("error").is_none(), "{made}");
    assert!(vault.read("Tasks/Fresh.md").contains("Status: Review"));
}

// ----- create_database, create_database_view: dryRun -----

#[test]
fn create_database_and_view_dry_run_change_nothing() {
    let vault = board();
    let before = snapshot(&vault.root);
    let database = vault.tool(
        WRITE,
        "create_database",
        json!({"parent":".","name":"Epics","kind":"taskBoard","dryRun":true}),
    );
    assert_eq!(database["dryRun"], true, "{database}");
    assert_eq!(database["name"], "Epics", "{database}");
    let (_, cli) = vault.json(&[
        "db",
        "create",
        ".",
        "Epics",
        "--kind",
        "task-board",
        "--dry-run",
    ]);
    assert_eq!(cli["data"]["path"], database["path"], "{cli}");
    let refused = vault.tool(
        WRITE,
        "create_database",
        json!({"parent":".","name":"Tasks","dryRun":true}),
    );
    assert!(refused.get("error").is_some(), "{refused}");

    let revision = vault.tool(None, "read_database", json!({"databaseId":"Tasks"}))["database"]
        ["revision"]
        .clone();
    let view = vault.tool(
        WRITE,
        "create_database_view",
        json!({"databaseId":"Tasks","name":"Mine","layout":"board","group":"Status",
            "expectedRevision":revision,"dryRun":true}),
    );
    assert_eq!(view["dryRun"], true, "{view}");
    assert_eq!(view["layout"], "board", "{view}");
    let stale = vault.tool(
        WRITE,
        "create_database_view",
        json!({"databaseId":"Tasks","name":"Mine","layout":"board","expectedRevision":"stale",
            "dryRun":true}),
    );
    assert_eq!(stale["error"], "revisionConflict", "{stale}");
    assert_eq!(snapshot(&vault.root), before);
    let made = vault.tool(
        WRITE,
        "create_database_view",
        json!({"databaseId":"Tasks","name":"Mine","layout":"board","group":"Status",
            "expectedRevision":revision}),
    );
    assert!(made.get("error").is_none(), "{made}");
}

// ----- list_versions: limit -----

#[test]
fn list_versions_limit_matches_history_list_limit() {
    let vault = vault(false);
    for text in ["one", "two", "three", "four"] {
        let written = vault.tool(
            WRITE,
            "write_note",
            json!({"path":"Projects/Plan.md","content":format!("{text}\n")}),
        );
        assert!(written.get("error").is_none(), "{written}");
    }
    let all = vault.tool(None, "list_versions", json!({"path":"Projects/Plan.md"}));
    let total = all["versions"].as_array().unwrap().len();
    assert!(total >= 3, "{all}");
    let two = vault.tool(
        None,
        "list_versions",
        json!({"path":"Projects/Plan.md","limit":2}),
    );
    assert_eq!(two["versions"].as_array().unwrap().len(), 2, "{two}");
    assert_eq!(two["total"], all["total"], "{two}");
    assert_eq!(two["versions"][0], all["versions"][0], "newest first");
    let cli = vault.ok(&["history", "list", "Projects/Plan.md", "--limit", "2"]);
    assert_eq!(cli["versions"], two["versions"]);
    for limit in [json!(0), json!(1001), json!("2"), json!(1.5)] {
        let refused = vault.tool(
            None,
            "list_versions",
            json!({"path":"Projects/Plan.md","limit":limit}),
        );
        assert_eq!(refused["error"], "invalidArguments", "{limit}: {refused}");
    }
}

// ----- read_database_guide -----

#[test]
fn read_database_guide_returns_the_text_of_db_guide() {
    let vault = board();
    let guide = vault.tool(None, "read_database_guide", json!({"databaseId":"Tasks"}));
    assert!(guide.get("error").is_none(), "{guide}");
    let cli = vault.ok(&["db", "guide", "Tasks"]);
    assert_eq!(guide, cli);
    assert!(guide["text"].as_str().unwrap().contains("Status"));
    // A read: offered without a write grant, and it writes nothing.
    assert!(vault
        .tool_names(None)
        .contains(&"read_database_guide".to_owned()));
    let before = snapshot(&vault.root);
    let missing = vault.tool(None, "read_database_guide", json!({"databaseId":"Nope"}));
    assert_eq!(missing["error"], "notFound", "{missing}");
    let bad = vault.tool(None, "read_database_guide", json!({}));
    assert_eq!(bad["error"], "invalidArguments", "{bad}");
    assert_eq!(snapshot(&vault.root), before);
}

// ----- recover_operations -----

fn mcp_with_busy_wait(root: &Path, home: &Path, flag: &str, call: &Value) -> Value {
    use std::io::Write;
    let mut child = Command::new(env!("CARGO_BIN_EXE_amby"))
        .env("AMBY_APP_DATA_DIR", home)
        .env("AMBY_LOCK_WAIT_MS", "100")
        .arg("--vault")
        .arg(root)
        .arg("mcp")
        .arg(flag)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let initialize = json!({"jsonrpc":"2.0","id":0,"method":"initialize","params":{
        "protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test","version":"1"}}});
    writeln!(input, "{initialize}").unwrap();
    writeln!(input, "{call}").unwrap();
    drop(input);
    let output = child.wait_with_output().unwrap();
    let replies: Vec<Value> = String::from_utf8(output.stdout)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    let text = replies[1]["result"]["content"][0]["text"].as_str().unwrap();
    serde_json::from_str(text).unwrap()
}

#[test]
fn recover_operations_is_a_write_tool_with_the_cli_rules() {
    let vault = vault(false);
    let call = json!({"jsonrpc":"2.0","id":1,"method":"tools/call",
        "params":{"name":"recover_operations","arguments":{}}});
    // Not offered to a read-only session, which cannot call it either.
    assert!(!vault
        .tool_names(None)
        .contains(&"recover_operations".to_owned()));
    assert!(vault
        .tool_names(WRITE)
        .contains(&"recover_operations".to_owned()));
    let denied = vault.tool(None, "recover_operations", json!({}));
    assert_eq!(denied["error"], "accessDenied", "{denied}");
    // A clean vault: nothing to recover, as `amby recover`.
    let clean = vault.tool(WRITE, "recover_operations", json!({}));
    assert_eq!(clean["recovered"], false, "{clean}");
    assert_eq!(vault.ok(&["recover"])["recovered"], false);
    let bad = vault.tool(WRITE, "recover_operations", json!({"x":1}));
    assert_eq!(bad["error"], "invalidArguments", "{bad}");
    // A recovery may finish an operation anywhere in the vault: a folder grant is not enough.
    let scoped = vault.tool(
        Some("--allow-write=Projects"),
        "recover_operations",
        json!({}),
    );
    assert_eq!(scoped["error"], "outsideWriteScope", "{scoped}");
    // Desktop Amby holds the vault: like the CLI, the tool asks it and, finding none that serves
    // this vault, reports the vault busy instead of touching the journal.
    let context = amby_core::vault_context::VaultContext::default();
    let lease = context.reserve_desktop(&vault.root).unwrap();
    let busy = mcp_with_busy_wait(&vault.root, &vault.home, "--allow-write", &call);
    assert_eq!(busy["error"], "vaultBusy", "{busy}");
    drop((lease, context));
}

// ----- attachments read -----

const PNG: &[u8] = &[
    0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, b'I', b'H', b'D', b'R', 0, 0, 0,
    1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89,
];

fn with_attachments() -> Vault {
    let vault = vault(false);
    fs::create_dir_all(vault.root.join("assets")).unwrap();
    fs::write(vault.root.join("assets/diagram.png"), PNG).unwrap();
    fs::write(vault.root.join("assets/spec.pdf"), b"%PDF-1.4 tiny\xff\x00").unwrap();
    fs::write(vault.root.join("assets/log.txt"), "line one\nстрока два\n").unwrap();
    fs::write(vault.root.join("assets/big.bin"), vec![7u8; 129 * 1024]).unwrap();
    vault
}

#[test]
fn attachments_read_prints_text_and_describes_binary_files() {
    let vault = with_attachments();
    // Redirected: a text attachment is its exact text, a binary one its exact bytes.
    let text = vault.run(&["attachments", "read", "assets/log.txt"]);
    assert!(text.status.success(), "{text:?}");
    assert_eq!(text.stdout, "line one\nстрока два\n".as_bytes());
    let binary = vault.run(&["attachments", "read", "assets/spec.pdf"]);
    assert!(binary.status.success(), "{binary:?}");
    assert_eq!(binary.stdout, b"%PDF-1.4 tiny\xff\x00");
    let raw = vault.run(&["attachments", "read", "assets/diagram.png", "--raw"]);
    assert_eq!(raw.stdout, PNG);

    // `--json` carries the metadata and the base64 data of the MCP tool.
    let data = vault.ok(&["attachments", "read", "assets/spec.pdf"]);
    let tool = vault.tool(None, "read_attachment", json!({"path":"assets/spec.pdf"}));
    assert_eq!(data, tool);
    assert_eq!(data["mimeType"], "application/pdf");
    assert_eq!(
        base64::engine::general_purpose::STANDARD
            .decode(data["data"].as_str().unwrap())
            .unwrap(),
        b"%PDF-1.4 tiny\xff\x00"
    );
    let image = vault.ok(&["attachments", "read", "assets/diagram.png"]);
    assert_eq!(image["kind"], "image");
    assert_eq!(
        base64::engine::general_purpose::STANDARD
            .decode(image["data"].as_str().unwrap())
            .unwrap(),
        PNG
    );
    assert_eq!(image["size"], PNG.len());

    // The limits and refusals are the tool's.
    for (path, code, exit) in [
        ("assets/big.bin", "resultTooLarge", 1),
        ("Projects/Plan.md", "notAnAttachment", 1),
        (".amby/properties/layout.json", "accessDenied", 5),
        ("assets/gone.png", "notFound", 3),
    ] {
        let (status, error) = vault.error(&["attachments", "read", path]);
        assert_eq!((status, error.as_str()), (Some(exit), code), "{path}");
        let refused = vault.tool(None, "read_attachment", json!({"path":path}));
        assert_eq!(refused["error"], code, "{path}: {refused}");
    }
    // `attachments NOTE` still lists the attachments of a note.
    let listed = vault.ok(&["attachments", "Projects/Plan.md"]);
    assert_eq!(listed["note"], "Projects/Plan.md");
}

// ----- db rename, db field rename, db relation add -----

#[test]
fn db_rename_renames_the_title_like_rename_database() {
    let vault = board();
    let before_row = bytes(&vault);
    let data = vault.ok(&["db", "rename", "Tasks", "Backlog"]);
    assert_eq!(data["name"], "Backlog", "{data}");
    let shown = vault.ok(&["db", "show", "Backlog"]);
    assert_eq!(shown["database"]["name"], "Backlog");
    assert_eq!(bytes(&vault), before_row, "rows are not touched");
    // The tool gives the same refusals: a stale revision, an empty name.
    let id = shown["database"]["databaseId"].as_str().unwrap();
    let stale = vault.tool(
        WRITE,
        "rename_database",
        json!({"databaseId":id,"name":"Again","expectedRevision":"stale"}),
    );
    assert_eq!(stale["error"], "revisionConflict", "{stale}");
    let (code, error) = vault.error(&["db", "rename", "Nope", "X"]);
    assert_eq!((code, error.as_str()), (Some(3), "notFound"));
    let (code, _) = vault.error(&["db", "rename", "Backlog"]);
    assert_eq!(code, Some(2));
    let text = vault.run(&["db", "rename", "Backlog", "Tasks"]);
    assert!(text.status.success(), "{text:?}");
    assert!(String::from_utf8(text.stdout).unwrap().contains("Tasks"));
    assert_eq!(
        vault.ok(&["db", "show", "Tasks"])["database"]["name"],
        "Tasks"
    );
}

#[test]
fn db_field_rename_keeps_the_storage_key_and_the_values() {
    let vault = board();
    let before_row = bytes(&vault);
    let data = vault.ok(&["db", "field", "rename", "Tasks", "Session", "Agent session"]);
    assert_eq!(data["name"], "Agent session", "{data}");
    let shown = vault.ok(&["db", "show", "Tasks"]);
    let names: Vec<_> = shown["properties"]
        .as_array()
        .unwrap()
        .iter()
        .map(|property| property["name"].as_str().unwrap().to_owned())
        .collect();
    assert!(names.contains(&"Agent session".to_owned()), "{names:?}");
    assert!(!names.contains(&"Session".to_owned()), "{names:?}");
    assert_eq!(bytes(&vault), before_row, "values keep their key");
    // The new name works for a value, the old one no longer does.
    let set = vault.ok(&[
        "db",
        "set",
        "Tasks",
        "Row",
        "Agent session",
        "x",
        "--if",
        "",
    ]);
    assert!(set.get("error").is_none(), "{set}");
    let (code, error) = vault.error(&["db", "field", "rename", "Tasks", "Nope", "Z"]);
    assert_eq!((code, error.as_str()), (Some(3), "propertyNotFound"));
    let (code, _) = vault.error(&["db", "field", "rename", "Tasks", "Status"]);
    assert_eq!(code, Some(2));
}

#[test]
fn db_relation_add_creates_a_reciprocal_relation_like_the_tool() {
    let vault = board();
    vault.ok(&["db", "create", ".", "Epics"]);
    let before_row = bytes(&vault);
    let data = vault.ok(&[
        "db", "relation", "add", "Tasks", "Epics", "Epic", "Tasks", "--single",
    ]);
    assert!(data["propertyId"].is_string(), "{data}");
    assert!(data["inversePropertyId"].is_string(), "{data}");
    let tasks = vault.ok(&["db", "show", "Tasks"]);
    let epic = tasks["properties"]
        .as_array()
        .unwrap()
        .iter()
        .find(|property| property["name"] == "Epic")
        .unwrap();
    assert_eq!(epic["type"], "relation", "{epic}");
    let epics = vault.ok(&["db", "show", "Epics"]);
    assert!(
        epics["properties"]
            .as_array()
            .unwrap()
            .iter()
            .any(|property| property["name"] == "Tasks" && property["type"] == "relation"),
        "{epics}"
    );
    assert_eq!(bytes(&vault), before_row);
    // A second relation without `--single` takes many targets; the tool reports the same code
    // for a name that is taken.
    vault.ok(&[
        "db", "relation", "add", "Tasks", "Epics", "Epics", "Tasks 2",
    ]);
    // A name the database has is refused with the code of the tool.
    let (_, error) = vault.error(&["db", "relation", "add", "Tasks", "Epics", "Epic", "Back"]);
    let tool = vault.tool(
        WRITE,
        "create_database_relation",
        json!({"databaseId":"Tasks","targetDatabaseId":"Epics","name":"Epic","inverseName":"Back",
            "expectedRevision":tasks["database"]["revision"],
            "expectedTargetRevision":epics["database"]["revision"],"operationId":"again"}),
    );
    assert!(tool["error"].is_string(), "{tool}");
    assert!(!error.is_empty());
    let (code, error) = vault.error(&["db", "relation", "add", "Tasks", "Nope", "X", "Y"]);
    assert_eq!((code, error.as_str()), (Some(3), "notFound"));
    let (code, _) = vault.error(&["db", "relation", "add", "Tasks", "Epics", "X"]);
    assert_eq!(code, Some(2));
    // The relation is usable.
    vault.ok(&["db", "new", "Epics", "Launch"]);
    let linked = vault.ok(&["db", "link", "Tasks", "Row", "Epic", "Launch"]);
    assert!(linked.get("error").is_none(), "{linked}");
}
