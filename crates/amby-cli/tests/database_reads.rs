//! Reading database rows over MCP: names instead of IDs, filters, order and pages
//! (docs/road/agent-tasks.md, step 3).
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
}

impl Tasks {
    /// Five tasks; "Delta" has no values and "Echo" has an option the database does not know.
    fn new() -> Self {
        let vault = vault(false);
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
            ("Assignee", "select", json!(["owner", "agent"])),
            ("Labels", "multiSelect", json!(["characters", "props"])),
            ("Estimate", "number", json!([])),
            ("Ready", "checkbox", json!([])),
            ("Due", "date", json!([])),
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
        let related = vault.tool(
            WRITE,
            "create_database_relation",
            json!({"databaseId":database,"targetDatabaseId":database,"name":"Depends on",
                "inverseName":"Blocks","expectedRevision":revision,
                "expectedTargetRevision":revision,"operationId":"depends"}),
        );
        for title in ["Alpha", "Bravo", "Charlie", "Delta", "Echo"] {
            vault.tool(
                WRITE,
                "create_database_row",
                json!({"databaseId":database,"title":title}),
            );
        }
        let tasks = Self { vault, database };
        for (row, property, value) in [
            ("Alpha", "Status", json!("Done")),
            ("Alpha", "Assignee", json!("agent")),
            ("Alpha", "Labels", json!(["characters", "props"])),
            ("Alpha", "Estimate", json!(10)),
            ("Alpha", "Ready", json!(true)),
            ("Alpha", "Due", json!("2026-12-01")),
            ("Alpha", "Session", json!("s-1")),
            ("Bravo", "Status", json!("To Do")),
            ("Bravo", "Assignee", json!("agent")),
            ("Bravo", "Labels", json!(["props"])),
            ("Bravo", "Estimate", json!(9)),
            ("Charlie", "Status", json!("In Progress")),
            ("Charlie", "Assignee", json!("owner")),
        ] {
            let result = vault_set(&tasks, row, property, value);
            assert!(result.get("error").is_none(), "{row} {property}: {result}");
        }
        let echo = tasks.vault.root.join("Tasks/Echo.md");
        // A new row already holds its default Status line; the legacy text replaces it.
        let text = fs::read_to_string(&echo).unwrap();
        assert!(text.contains("Status: To Do"), "{text}");
        fs::write(&echo, text.replacen("Status: To Do", "Status: Legacy", 1)).unwrap();
        let ids = |title: &str| -> Value { tasks.row(title)["noteId"].clone() };
        let linked = tasks.vault.tool(
            WRITE,
            "set_database_relation",
            json!({"databaseId":tasks.database,"noteId":ids("Bravo"),
                "propertyId":related["propertyId"],"targetNoteIds":[ids("Alpha")],
                "expectedRevision":tasks.row("Bravo")["revision"],"operationId":"link"}),
        );
        assert!(linked.get("error").is_none(), "{linked}");
        tasks
    }

    fn query(&self, extra: Value) -> Value {
        let mut arguments = json!({"databaseId":"Tasks"});
        for (key, value) in extra.as_object().unwrap() {
            arguments[key] = value.clone();
        }
        self.vault.tool(None, "query_database", arguments)
    }

    fn row(&self, title: &str) -> Value {
        self.vault.tool(
            None,
            "query_database",
            json!({"databaseId":self.database,"search":title}),
        )["rows"][0]
            .clone()
    }

    /// The titles a filter finds.
    fn found(&self, conditions: Value) -> Vec<String> {
        titles(&self.query(json!({"where":conditions})))
    }
}

fn vault_set(tasks: &Tasks, row: &str, property: &str, value: Value) -> Value {
    tasks.vault.tool(
        WRITE,
        "set_database_value",
        json!({"databaseId":tasks.database,"noteId":row,"propertyId":property,
            "value":value,"expectedValue":if property == "Status" { json!("To Do") } else { Value::Null }}),
    )
}

fn titles(result: &Value) -> Vec<String> {
    result["rows"]
        .as_array()
        .unwrap_or_else(|| panic!("{result}"))
        .iter()
        .map(|row| row["title"].as_str().unwrap().to_owned())
        .collect()
}

#[test]
fn a_row_is_shown_by_names_and_has_a_handle_that_finds_it() {
    let tasks = Tasks::new();
    let result = tasks.query(json!({}));
    let row = |title: &str| {
        result["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["title"] == title)
            .unwrap()
            .clone()
    };
    let alpha = row("Alpha");
    assert_eq!(
        alpha["display"],
        json!({"Status":"Done","Assignee":"agent","Labels":["characters","props"],
            "Estimate":"10","Ready":true,"Due":"2026-12-01","Session":"s-1","Blocks":["Bravo"]}),
        "{alpha}"
    );
    assert_eq!(row("Bravo")["display"]["Depends on"], json!(["Alpha"]));
    // No stored Status: the row reads as the default option.
    assert_eq!(row("Delta")["display"], json!({"Status":"To Do"}));
    assert_eq!(row("Echo")["display"], json!({"Status":"Legacy"}));
    // The typed values stay for clients that use them.
    assert!(alpha["values"].as_object().unwrap().len() >= 7, "{alpha}");
    let id = alpha["noteId"].as_str().unwrap();
    let handle = alpha["handle"].as_str().unwrap();
    assert_eq!(handle, id[20..].to_lowercase());
    let set = tasks.vault.tool(
        WRITE,
        "set_database_value",
        json!({"databaseId":"Tasks","noteId":handle,"propertyId":"Status",
            "value":"Review","expectedValue":"Done"}),
    );
    assert_eq!(set["revisions"][0]["noteId"], id, "{set}");
}

#[test]
fn a_filter_uses_names_and_every_condition_must_hold() {
    let tasks = Tasks::new();
    for (conditions, expected) in [
        (
            json!([{"property":"status","value":"to do"}]),
            // Delta has no stored Status: it reads as the default, To Do.
            &["Bravo", "Delta"][..],
        ),
        (
            json!([{"property":"Assignee","value":"agent"},
                {"property":"Status","operator":"notEquals","value":"Done"}]),
            &["Bravo"],
        ),
        // "Is not" includes rows without a value and rows with an unknown one.
        (
            json!([{"property":"Status","operator":"notEquals","value":"Done"}]),
            &["Bravo", "Charlie", "Delta", "Echo"],
        ),
        // A Status is never empty: no row matches an empty Status.
        (json!([{"property":"Status","value":null}]), &[][..]),
        (
            json!([{"property":"Assignee","operator":"notEquals","value":null}]),
            &["Alpha", "Bravo", "Charlie"],
        ),
        (
            json!([{"property":"Labels","value":"PROPS"}]),
            &["Alpha", "Bravo"],
        ),
        (
            json!([{"property":"Labels","value":["props","characters"]}]),
            &["Alpha"],
        ),
        (json!([{"property":"Estimate","value":"9"}]), &["Bravo"]),
        (json!([{"property":"Estimate","value":10}]), &["Alpha"]),
        (json!([{"property":"Ready","value":true}]), &["Alpha"]),
        (json!([{"property":"Due","value":"2026-12-01"}]), &["Alpha"]),
        (json!([{"property":"Session","value":"s-1"}]), &["Alpha"]),
        (
            json!([{"property":"Depends on","value":"alpha"}]),
            &["Bravo"],
        ),
        (json!([]), &["Alpha", "Bravo", "Charlie", "Delta", "Echo"]),
    ] {
        assert_eq!(tasks.found(conditions.clone()), expected, "{conditions}");
    }
    let both = tasks.query(json!({"search":"a","where":[{"property":"Status","value":"Done"}]}));
    assert_eq!(titles(&both), ["Alpha"]);
    assert_eq!(both["totalCount"], 1);
}

#[test]
fn a_wrong_filter_is_an_error_that_says_what_there_is() {
    let tasks = Tasks::new();
    let refused = tasks.query(json!({"where":[{"property":"Assignee","value":"agent"},
        {"property":"Status","value":"Revew"}]}));
    assert_eq!(refused["error"], "unknownOption", "{refused}");
    assert_eq!(refused["property"], "Status", "{refused}");
    assert_eq!(
        refused["options"],
        json!(["To Do", "In Progress", "Review", "Done"])
    );
    let refused = tasks.query(json!({"where":[{"property":"Stat","value":"Done"}]}));
    assert_eq!(refused["error"], "propertyNotFound", "{refused}");
    assert_eq!(refused["properties"][0], "Status", "{refused}");
    let refused = tasks.query(json!({"sort":[{"property":"Stat"}]}));
    assert_eq!(refused["error"], "propertyNotFound", "{refused}");
    for (conditions, code) in [
        (
            json!([{"property":"Estimate","value":"many"}]),
            "invalidValue",
        ),
        (
            json!([{"property":"Labels","operator":"notEquals","value":"props"}]),
            "unsupportedFilter",
        ),
        (
            json!([{"property":"Status","operator":"like","value":"Done"}]),
            "invalidArguments",
        ),
        (json!([{"property":"Status"}]), "invalidArguments"),
        (
            json!([{"property":"Status","value":"Done","sql":"1"}]),
            "invalidArguments",
        ),
        (json!({"property":"Status"}), "invalidArguments"),
        (
            json!([{"property":"Depends on","value":"Nope"}]),
            "notFound",
        ),
    ] {
        let refused = tasks.query(json!({"where":conditions}));
        assert_eq!(refused["error"], code, "{conditions}: {refused}");
    }
    let many = vec![json!({"property":"Status","value":"Done"}); 21];
    assert_eq!(
        tasks.query(json!({"where":many}))["error"],
        "invalidArguments"
    );
    let named = tasks
        .vault
        .tool(None, "read_database", json!({"databaseId":"tasks"}));
    assert_eq!(named["database"]["databaseId"], tasks.database, "{named}");
    tasks.vault.tool(
        WRITE,
        "create_database",
        json!({"parent":"Projects","name":"Tasks"}),
    );
    for tool in ["read_database", "query_database"] {
        let refused = tasks.vault.tool(None, tool, json!({"databaseId":"Tasks"}));
        assert_eq!(refused["error"], "ambiguousDatabase", "{refused}");
        assert_eq!(refused["candidates"], json!(["Projects/Tasks", "Tasks"]));
    }
}

#[test]
fn rows_are_ordered_by_options_numbers_and_titles() {
    let tasks = Tasks::new();
    let sorted = |sort: Value| titles(&tasks.query(json!({"sort":sort})));
    // Options follow their order in the property (a row without a stored Status is the default
    // option, To Do); unknown ones come after.
    assert_eq!(
        sorted(json!([{"property":"Status"}])),
        ["Bravo", "Delta", "Charlie", "Alpha", "Echo"]
    );
    assert_eq!(
        sorted(json!([{"property":"Status","direction":"desc"}])),
        ["Echo", "Alpha", "Charlie", "Bravo", "Delta"]
    );
    assert_eq!(
        sorted(json!([{"property":"Estimate"}]))[..2],
        ["Bravo", "Alpha"]
    );
    assert_eq!(
        sorted(json!([{"property":"title","direction":"desc"}])),
        ["Echo", "Delta", "Charlie", "Bravo", "Alpha"]
    );
    assert_eq!(
        sorted(json!([{"property":"Assignee"},{"property":"Title","direction":"desc"}]))[..3],
        ["Charlie", "Bravo", "Alpha"]
    );
    let refused = tasks.query(json!({"sort":[{"property":"Labels"}]}));
    assert_eq!(refused["error"], "invalidSortField", "{refused}");
}

#[test]
fn every_page_can_be_read_under_a_filter_and_an_order() {
    let tasks = Tasks::new();
    for number in 0..7 {
        let title = format!("Extra {number}");
        tasks.vault.tool(
            WRITE,
            "create_database_row",
            json!({"databaseId":tasks.database,"title":title}),
        );
        let option = ["Done", "To Do", "Review"][number % 3];
        vault_set(&tasks, &title, "Status", json!(option));
    }
    for base in [
        json!({}),
        json!({"sort":[{"property":"Status","direction":"desc"}]}),
        json!({"sort":[{"property":"Status"},{"property":"title","direction":"desc"}],
            "where":[{"property":"Status","operator":"notEquals","value":"Done"}]}),
    ] {
        let whole = tasks.query(base.clone());
        let mut paged = Vec::new();
        let mut cursor = Value::Null;
        for _ in 0..20 {
            let mut request = base.clone();
            request["limit"] = json!(2);
            if !cursor.is_null() {
                request["cursor"] = cursor;
            }
            let page = tasks.query(request);
            paged.extend(titles(&page));
            assert_eq!(page["totalCount"], whole["totalCount"]);
            cursor = page["nextCursor"].clone();
            if cursor.is_null() {
                break;
            }
        }
        assert_eq!(paged, titles(&whole), "{base}");
    }
    // A cursor belongs to its query, and to the properties it was made with.
    let first = tasks.query(json!({"limit":2}));
    let other = tasks.query(json!({"limit":2,"cursor":first["nextCursor"],
        "where":[{"property":"Status","value":"Done"}]}));
    assert_eq!(other["error"], "staleCursor", "{other}");
    let read = tasks
        .vault
        .tool(None, "read_database", json!({"databaseId":"Tasks"}));
    tasks.vault.tool(
        WRITE,
        "add_database_property",
        json!({"databaseId":tasks.database,"name":"New","propertyType":"text",
            "expectedRevision":read["database"]["revision"]}),
    );
    let changed = tasks.query(json!({"limit":2,"cursor":first["nextCursor"]}));
    assert_eq!(changed["error"], "staleCursor", "{changed}");
}

#[test]
fn reading_writes_nothing() {
    let tasks = Tasks::new();
    let list = || {
        let mut files: Vec<_> = walk(&tasks.vault.root);
        files.sort();
        files
    };
    let before = list();
    tasks.query(json!({"where":[{"property":"Status","value":"Done"}],
        "sort":[{"property":"Status"}]}));
    assert_eq!(list(), before);
}

fn walk(folder: &std::path::Path) -> Vec<(std::path::PathBuf, Vec<u8>)> {
    fs::read_dir(folder)
        .unwrap()
        .flat_map(|entry| {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(&path)
            } else {
                let bytes = fs::read(&path).unwrap();
                vec![(path, bytes)]
            }
        })
        .collect()
}
