//! Values of database rows over MCP and `amby prop set`: a wrong value is refused and never
//! written (docs/road/agent-tasks.md, step 1).
#![allow(
    clippy::unwrap_used,
    reason = "a fixture that cannot be set up fails the test"
)]

mod common;

use common::{vault, Vault};
use serde_json::{json, Value};
use std::fs;

const WRITE: Option<&str> = Some("--allow-write");

struct Tasks {
    vault: Vault,
    database: String,
    row: String,
}

impl Tasks {
    /// A "Tasks" database with Status, «Этап», Labels, Estimate, Ready and Session, and one row.
    fn new() -> Self {
        Self::with_groups(false)
    }

    fn with_groups(groups: bool) -> Self {
        let vault = vault(groups);
        let created = vault.tool(
            WRITE,
            "create_database",
            json!({"parent":".","name":"Tasks"}),
        );
        let database = created["databaseId"].as_str().unwrap().to_owned();
        let mut revision = created["revision"].clone();
        for (name, kind, options) in [
            (
                "Status",
                "status",
                json!(["To Do", "In Progress", "Review", "Done"]),
            ),
            ("Этап", "select", json!(["Черновик", "Готово"])),
            ("Labels", "multiSelect", json!(["characters", "props"])),
            ("Estimate", "number", json!([])),
            ("Ready", "checkbox", json!([])),
            ("Session", "text", json!([])),
        ] {
            let property = vault.tool(
                WRITE,
                "add_database_property",
                json!({"databaseId":database,"name":name,"propertyType":kind,
                    "options":options,"expectedRevision":revision}),
            );
            revision = property["revision"].clone();
        }
        let row = vault.tool(
            WRITE,
            "create_database_row",
            json!({"databaseId":database,"title":"Miner clothes"}),
        )["noteId"]
            .as_str()
            .unwrap()
            .to_owned();
        Self {
            vault,
            database,
            row,
        }
    }

    fn file(&self) -> String {
        self.vault.read("Tasks/Miner clothes.md")
    }

    fn bytes(&self) -> Vec<u8> {
        fs::read(self.vault.root.join("Tasks/Miner clothes.md")).unwrap()
    }

    fn revision(&self) -> Value {
        self.vault.tool(
            None,
            "query_database",
            json!({"databaseId":self.database,"search":"Miner"}),
        )["rows"][0]["revision"]
            .clone()
    }

    fn property(&self, name: &str) -> Value {
        self.vault
            .tool(None, "read_database", json!({"databaseId":self.database}))["properties"]
            .as_array()
            .unwrap()
            .iter()
            .find(|property| property["name"] == name)
            .unwrap()
            .clone()
    }

    /// Sets a property of the row by names, guarded by the current revision.
    fn set(&self, property: &str, value: Value) -> Value {
        self.call(json!({"propertyId":property,"value":value,
            "expectedRevision":self.revision()}))
    }

    /// `set_database_value` on the row; `extra` overrides the defaults.
    fn call(&self, extra: Value) -> Value {
        let mut arguments = json!({"databaseId":self.database,"noteId":self.row});
        for (key, value) in extra.as_object().unwrap() {
            arguments[key] = value.clone();
        }
        self.vault.tool(WRITE, "set_database_value", arguments)
    }
}

fn written(result: &Value) {
    assert!(result["revisions"][0]["revision"].is_string(), "{result}");
}

#[test]
fn an_unknown_option_is_refused_with_the_allowed_ones_and_nothing_is_written() {
    let tasks = Tasks::new();
    written(&tasks.set("Status", json!("To Do")));
    let before = tasks.bytes();
    for value in [
        json!("Revew"),
        json!({"type":"status","optionId":"Revew"}),
        json!({"type":"status","optionId":"01JC0000000000000000000009"}),
    ] {
        let refused = tasks.set("Status", value.clone());
        assert_eq!(refused["error"], "unknownOption", "{value}: {refused}");
        assert_eq!(refused["property"], "Status", "{refused}");
        assert_eq!(
            refused["options"],
            json!(["To Do", "In Progress", "Review", "Done"]),
            "{refused}"
        );
    }
    // A Status is never empty: an empty value (or null) is not an unknown option, it is refused as such.
    for value in [json!(""), Value::Null] {
        let refused = tasks.set("Status", value.clone());
        assert_eq!(refused["error"], "statusRequired", "{value}: {refused}");
        assert_eq!(refused["default"], "To Do", "{refused}");
    }
    assert_eq!(tasks.bytes(), before);
    let refused = tasks.set("Labels", json!(["props", "prop"]));
    assert_eq!(refused["error"], "unknownOption", "{refused}");
    assert_eq!(refused["options"], json!(["characters", "props"]));
    assert_eq!(tasks.bytes(), before);
}

#[test]
fn an_option_is_found_by_id_name_or_alias_in_any_case_and_stored_by_its_name() {
    let tasks = Tasks::new();
    let status = tasks.property("Status");
    let review = status["config"]["options"][2]["id"].clone();
    for (value, stored) in [
        (json!("in progress"), "Status: In Progress"),
        (json!(" DONE "), "Status: Done"),
        (review.clone(), "Status: Review"),
        (json!({"type":"status","optionId":"to do"}), "Status: To Do"),
        (json!({"type":"status","optionId":review}), "Status: Review"),
    ] {
        written(&tasks.set("Status", value));
        assert!(tasks.file().contains(stored), "{stored}: {}", tasks.file());
    }
    written(&tasks.set("этап", json!("ГОТОВО")));
    assert!(tasks.file().contains("Этап: Готово"), "{}", tasks.file());

    let manifest = tasks.vault.root.join("Tasks/Tasks.json");
    let text = fs::read_to_string(&manifest).unwrap();
    let mut value: Value = serde_json::from_str(&text).unwrap();
    value["properties"][0]["config"]["options"][0]["aliases"] = json!(["Очередь"]);
    fs::write(&manifest, serde_json::to_vec_pretty(&value).unwrap()).unwrap();
    written(&tasks.set("Status", json!("очередь")));
    assert!(tasks.file().contains("Status: To Do"), "{}", tasks.file());
}

#[test]
fn plain_values_are_converted_by_the_property_type() {
    let tasks = Tasks::new();
    for (property, value, stored) in [
        (
            "Labels",
            json!(["Props", "characters"]),
            "Labels: [props, characters]",
        ),
        ("Labels", json!("props"), "Labels: [props]"),
        ("Estimate", json!(3), "Estimate: 3"),
        ("Estimate", json!("5"), "Estimate: 5"),
        ("Ready", json!(true), "Ready: true"),
        ("Ready", json!("false"), "Ready: false"),
        ("Session", json!("sess-123"), "Session: sess-123"),
    ] {
        let result = tasks.set(property, value);
        written(&result);
        assert!(tasks.file().contains(stored), "{stored}: {}", tasks.file());
    }
    let before = tasks.bytes();
    for (property, value) in [
        ("Estimate", json!("three")),
        ("Estimate", json!(true)),
        ("Ready", json!("maybe")),
        ("Session", json!(["a", "b"])),
        ("Status", json!(["Done", "Review"])),
        ("Status", json!({"type":"text","value":"Done"})),
        ("Labels", json!(["props", "PROPS"])),
    ] {
        let refused = tasks.set(property, value.clone());
        assert_eq!(
            refused["error"], "invalidValue",
            "{property} {value}: {refused}"
        );
    }
    assert_eq!(tasks.bytes(), before);
    written(&tasks.set("Session", Value::Null));
    assert!(!tasks.file().contains("Session"), "{}", tasks.file());
}

#[test]
fn a_database_a_property_and_a_row_can_be_named() {
    let tasks = Tasks::new();
    let handle = tasks.row[20..].to_lowercase();
    for (database, row) in [
        ("tasks", "Miner clothes"),
        ("Tasks", "miner CLOTHES"),
        ("Tasks", "Tasks/Miner clothes.md"),
        ("Tasks", handle.as_str()),
    ] {
        let result = tasks.call(json!({"databaseId":database,"noteId":row,
            "propertyId":"status","value":"Done","expectedRevision":tasks.revision()}));
        written(&result);
        assert_eq!(result["revisions"][0]["noteId"], tasks.row, "{result}");
    }
    let result = tasks.call(
        json!({"databaseId":"Nope","propertyId":"Status","value":"Done",
        "expectedRevision":tasks.revision()}),
    );
    assert_eq!(result["error"], "notFound", "{result}");
    let result = tasks.call(json!({"noteId":"Projects/Plan.md","propertyId":"Status",
        "value":"Done","expectedRevision":tasks.revision()}));
    assert_eq!(result["error"], "notFound", "{result}");
    let result = tasks.set("Nope", json!("Done"));
    assert_eq!(result["error"], "propertyNotFound", "{result}");
    assert_eq!(result["properties"][0], "Status", "{result}");
}

#[test]
fn an_ambiguous_row_or_database_is_an_error_that_lists_the_candidates() {
    let tasks = Tasks::new();
    tasks.vault.tool(
        WRITE,
        "create_database_row",
        json!({"databaseId":tasks.database,"title":"Miner clothes","duplicate":true}),
    );
    let before = tasks.bytes();
    let refused = tasks.call(json!({"noteId":"Miner clothes","propertyId":"Status",
        "value":"Done","expectedValue":"To Do"}));
    assert_eq!(refused["error"], "ambiguousNote", "{refused}");
    assert_eq!(
        refused["candidates"],
        json!(["Tasks/Miner clothes 2.md", "Tasks/Miner clothes.md"]),
        "{refused}"
    );
    tasks.vault.tool(
        WRITE,
        "create_database",
        json!({"parent":"Projects","name":"Tasks"}),
    );
    let refused = tasks.call(json!({"databaseId":"Tasks","propertyId":"Status",
        "value":"Done","expectedValue":"To Do"}));
    assert_eq!(refused["error"], "ambiguousDatabase", "{refused}");
    assert_eq!(
        refused["candidates"],
        json!(["Projects/Tasks", "Tasks"]),
        "{refused}"
    );
    assert_eq!(tasks.bytes(), before);
    // The folder tells them apart; `./` starts at the vault root.
    let other = tasks.call(json!({"databaseId":"Projects/Tasks","propertyId":"Status",
        "value":"Done","expectedValue":"To Do"}));
    assert_eq!(other["error"], "notFound", "{other}");
    written(
        &tasks.call(json!({"databaseId":"./Tasks","propertyId":"Status",
        "value":"Done","expectedValue":"To Do"})),
    );
}

#[test]
fn expected_value_takes_a_task_only_once() {
    let tasks = Tasks::new();
    let take = |from: Value| {
        tasks.call(json!({"propertyId":"Status","value":"In Progress","expectedValue":from}))
    };
    // A row without a stored Status reads as its default, To Do; a new row has it written.
    written(&tasks.call(json!({"propertyId":"Status","value":"To Do","expectedValue":"To Do"})));
    written(&take(json!("to do")));
    let before = tasks.bytes();
    let refused = take(json!("To Do"));
    assert_eq!(refused["error"], "valueChanged", "{refused}");
    assert_eq!(refused["current"], "In Progress", "{refused}");
    assert_eq!(take(Value::Null)["error"], "valueChanged");
    let refused = take(json!("Tudu"));
    assert_eq!(refused["error"], "unknownOption", "{refused}");
    assert_eq!(tasks.bytes(), before);
    // The same for a list, a number and an empty cell.
    written(&tasks.call(json!({"propertyId":"Labels","value":["props"],"expectedValue":null})));
    written(
        &tasks
            .call(json!({"propertyId":"Labels","value":["characters"],"expectedValue":["Props"]})),
    );
    written(&tasks.call(json!({"propertyId":"Estimate","value":1,"expectedValue":null})));
    written(&tasks.call(json!({"propertyId":"Estimate","value":2,"expectedValue":"1"})));
}

#[test]
fn a_value_needs_a_guard_and_a_lost_answer_can_be_asked_again() {
    let tasks = Tasks::new();
    let refused = tasks.call(json!({"propertyId":"Status","value":"Done"}));
    assert_eq!(refused["error"], "invalidArguments", "{refused}");
    let refused =
        tasks.call(json!({"propertyId":"Status","value":"Done","operationId":"only-an-id"}));
    assert_eq!(refused["error"], "invalidArguments", "{refused}");

    let request = json!({"propertyId":"Status","value":"In Progress","expectedValue":"To Do",
        "operationId":"take-it"});
    let first = tasks.call(request.clone());
    written(&first);
    // Someone moves the task on; the repeated request answers as before and changes nothing.
    written(&tasks.set("Status", json!("Done")));
    let before = tasks.bytes();
    let again = tasks.call(request);
    assert_eq!(again["revisions"], first["revisions"], "{again}");
    assert_eq!(tasks.bytes(), before);
    let reused = tasks.call(json!({"propertyId":"Status","value":"Review",
        "expectedValue":null,"operationId":"take-it"}));
    assert_eq!(reused["error"], "operationIdReused", "{reused}");
    // A stale revision is refused as before, whatever else is given.
    let stale = tasks.call(json!({"propertyId":"Status","value":"Review",
        "expectedRevision":first["revisions"][0]["revision"],"expectedValue":"Done"}));
    assert_eq!(stale["error"], "revisionConflict", "{stale}");
    assert_eq!(tasks.bytes(), before);
}

#[test]
fn typed_values_with_ids_and_a_revision_work_as_before() {
    let tasks = Tasks::new();
    let status = tasks.property("Status");
    let request = json!({"propertyId":status["id"],"expectedRevision":tasks.revision(),
        "operationId":"old-client",
        "value":{"type":"status","optionId":status["config"]["options"][1]["id"]}});
    let first = tasks.call(request.clone());
    written(&first);
    assert_eq!(first["operationId"], "old-client");
    assert!(tasks.file().contains("Status: In Progress"));
    assert_eq!(tasks.call(request)["revisions"], first["revisions"]);
}

#[test]
fn another_cell_keeps_an_unknown_value_the_bom_and_line_endings() {
    let tasks = Tasks::new();
    let path = tasks.vault.root.join("Tasks/Miner clothes.md");
    let source = format!(
        "\u{feff}---\r\namby-id: {}\r\nStatus: Legacy\r\ncustom: {{a: 1}}\r\n---\r\n# Miner\r\n\r\nBody",
        tasks.row
    );
    fs::write(&path, &source).unwrap();
    written(&tasks.set("Session", json!("s1")));
    assert_eq!(
        tasks.file(),
        source.replace("custom: {a: 1}\r\n", "custom: {a: 1}\r\nSession: s1\r\n")
    );
    // The stored unknown value can be named as the expected one, and replaced.
    written(&tasks.call(json!({"propertyId":"Status","value":"Done","expectedValue":"Legacy"})));
    assert!(tasks.file().contains("\r\nStatus: Done\r\n"));
}

#[test]
fn prop_set_checks_a_database_row_and_needs_no_property_groups() {
    for groups in [false, true] {
        let tasks = Tasks::with_groups(groups);
        let note = "Tasks/Miner clothes.md";
        tasks
            .vault
            .ok(&["prop", "set", note, "status", "in progress"]);
        assert!(
            tasks.file().contains("Status: In Progress"),
            "{}",
            tasks.file()
        );
        assert!(!tasks.file().contains("\nstatus:"), "{}", tasks.file());
        let before = tasks.bytes();
        let (code, reply) = tasks.vault.json(&["prop", "set", note, "Status", "Revew"]);
        assert_eq!(code, Some(2), "{reply}");
        assert_eq!(reply["error"]["code"], "unknownOption", "{reply}");
        assert_eq!(
            reply["error"]["options"],
            json!(["To Do", "In Progress", "Review", "Done"]),
            "{reply}"
        );
        let (_, reply) = tasks
            .vault
            .json(&["prop", "set", note, "Labels", "props", "nope"]);
        assert_eq!(reply["error"]["code"], "unknownOption", "{reply}");
        let (_, reply) = tasks
            .vault
            .json(&["prop", "set", note, "Estimate", "three"]);
        assert_eq!(reply["error"]["code"], "invalidValue", "{reply}");
        let typed = tasks
            .vault
            .json(&["prop", "set", note, "Status", "Revew", "--type", "text"]);
        assert_eq!(typed.1["error"]["code"], "unknownOption", "{}", typed.1);
        assert_eq!(tasks.bytes(), before);
        let text = tasks.vault.run(&["prop", "set", note, "Status", "Revew"]);
        let text = String::from_utf8(text.stderr).unwrap();
        assert!(
            text.contains("Status") && text.contains("To Do, In Progress, Review, Done"),
            "{text}"
        );
        tasks.vault.ok(&["prop", "set", note, "Labels", "Props"]);
        assert!(tasks.file().contains("Labels: [props]"), "{}", tasks.file());
        // A Status is never empty: clearing it is refused and the file keeps its Status.
        let before = tasks.file();
        let (code, reply) = tasks.vault.json(&["prop", "set", note, "Status"]);
        assert_eq!(code, Some(2), "{reply}");
        assert_eq!(reply["error"]["code"], "statusRequired", "{reply}");
        assert_eq!(reply["error"]["default"], "To Do", "{reply}");
        assert_eq!(tasks.file(), before);
    }
}

#[test]
fn prop_set_leaves_other_notes_and_other_properties_alone() {
    let tasks = Tasks::with_groups(true);
    tasks
        .vault
        .ok(&["prop", "set", "Projects/Plan.md", "status", "Revew"]);
    assert!(tasks
        .vault
        .read("Projects/Plan.md")
        .contains("status: Revew"));
    tasks
        .vault
        .ok(&["prop", "set", "Tasks/Miner clothes.md", "mood", "good"]);
    assert!(tasks.file().contains("mood: good"), "{}", tasks.file());
}

#[test]
fn set_property_and_bulk_edits_check_database_rows_too() {
    let tasks = Tasks::with_groups(true);
    let before = tasks.bytes();
    let refused = tasks.vault.tool(
        WRITE,
        "set_property",
        json!({"path":"Tasks/Miner clothes.md","name":"Status","value":"Revew"}),
    );
    assert_eq!(refused["error"], "unknownOption", "{refused}");
    assert_eq!(refused["options"][2], "Review", "{refused}");
    let bulk = tasks.vault.tool(
        WRITE,
        "bulk_set_property",
        json!({"filter":{"folder":"Tasks"},"name":"Status","value":"Revew"}),
    );
    assert_eq!(bulk["notes"][0]["error"], "unknownOption", "{bulk}");
    assert_eq!(tasks.bytes(), before);
    // A folder grant still bounds the write.
    let refused = tasks.vault.tool(
        Some("--allow-write=Projects"),
        "set_property",
        json!({"path":"Tasks/Miner clothes.md","name":"Status","value":"Done"}),
    );
    assert_eq!(refused["error"], "outsideWriteScope", "{refused}");
    assert_eq!(tasks.bytes(), before);
}
