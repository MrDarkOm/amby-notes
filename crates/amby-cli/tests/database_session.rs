//! A taken task is bound to the agent that took it: `db set --also` takes a task and writes the
//! agent's name in one publication, and `--only-if` refuses a command whose guard does not hold
//! (docs/road/agent-tasks.md, step 6). A catch for mistakes, not access control.
#![allow(
    clippy::unwrap_used,
    reason = "a fixture that cannot be set up fails the test"
)]

mod common;

use common::{vault, Vault};
use serde_json::{json, Value};
use std::fs;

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

fn take(vault: &Vault, agent: &str) -> (Option<i32>, Value) {
    vault.json(&[
        "db",
        "set",
        "Tasks",
        "Row",
        "Status",
        "In Progress",
        "--if",
        "To Do",
        "--also",
        &format!("Session={agent}"),
    ])
}

fn append(vault: &Vault, agent: &str, text: &str) -> (Option<i32>, Value) {
    let file = vault.root.join("note.txt");
    fs::write(&file, text).unwrap();
    vault.json(&[
        "db",
        "append",
        "Tasks",
        "Row",
        "--file",
        file.to_str().unwrap(),
        "--only-if",
        &format!("Session={agent}"),
    ])
}

fn code(reply: &(Option<i32>, Value)) -> (Option<i32>, &str) {
    (reply.0, reply.1["error"]["code"].as_str().unwrap_or("ok"))
}

#[test]
fn a_take_writes_two_header_lines_and_nothing_else() {
    let vault = board();
    let before = String::from_utf8(bytes(&vault)).unwrap();
    let reply = take(&vault, "agent-A");
    assert_eq!(reply.0, Some(0), "{reply:?}");
    assert_eq!(
        reply.1["data"]["cells"].as_array().unwrap().len(),
        2,
        "{reply:?}"
    );
    let after = String::from_utf8(bytes(&vault)).unwrap();
    assert!(after.starts_with('\u{feff}'), "BOM kept");
    assert!(
        !after.replace("\r\n", "").contains('\n'),
        "CRLF kept: {after:?}"
    );
    let rest = |text: &str| -> String {
        text.split_inclusive("\r\n")
            .filter(|line| !line.starts_with("Status:") && !line.starts_with("Session:"))
            .collect()
    };
    assert_eq!(rest(&after), rest(&before), "{after:?}");
    assert!(after.contains("Status: In Progress\r\n"), "{after:?}");
    assert!(after.contains("Session: agent-A\r\n"), "{after:?}");
    assert!(before.contains("Status: To Do\r\n") && !before.contains("Session"));
    // A text line is printed with both cells.
    let again = vault.run(&[
        "db",
        "set",
        "Tasks",
        "Row",
        "Status",
        "To Do",
        "--if",
        "In Progress",
        "--also",
        "Session=agent-B",
    ]);
    let line = String::from_utf8(again.stdout).unwrap();
    assert!(
        line.contains("Status=To Do") && line.contains("Session=agent-B"),
        "{line}"
    );
}

#[test]
fn a_bad_also_writes_nothing() {
    let vault = board();
    let before = bytes(&vault);
    for (also, expected) in [
        ("Assignee=Nobody", "unknownOption"),
        ("Status=Done", "repeatedProperty"),
        ("Depends on=x", "relationValue"),
        ("Nope=1", "propertyNotFound"),
        ("Session", "invalidAssignment"),
    ] {
        let reply = vault.json(&[
            "db",
            "set",
            "Tasks",
            "Row",
            "Status",
            "In Progress",
            "--if",
            "To Do",
            "--also",
            also,
        ]);
        assert_eq!(code(&reply).1, expected, "{also}: {reply:?}");
        assert_eq!(
            reply.0,
            Some(if expected == "propertyNotFound" { 3 } else { 2 }),
            "{also}"
        );
        assert_eq!(bytes(&vault), before, "{also}");
    }
    // The same property twice in `--also`.
    let reply = vault.json(&[
        "db",
        "set",
        "Tasks",
        "Row",
        "Status",
        "In Progress",
        "--if",
        "To Do",
        "--also",
        "Session=a",
        "--also",
        "session=b",
    ]);
    assert_eq!(code(&reply).1, "repeatedProperty", "{reply:?}");
    assert_eq!(bytes(&vault), before);
}

#[test]
fn a_guard_that_holds_lets_the_command_through_and_one_that_does_not_refuses_it() {
    let vault = board();
    assert_eq!(take(&vault, "agent-A").0, Some(0));
    // Met.
    assert_eq!(append(&vault, "agent-A", "one\n").0, Some(0));
    let written = bytes(&vault);
    // Not met: the task is another agent's.
    let refused = append(&vault, "agent-B", "two\n");
    assert_eq!(code(&refused), (Some(6), "valueChanged"), "{refused:?}");
    assert_eq!(refused.1["error"]["property"], "Session", "{refused:?}");
    assert_eq!(refused.1["error"]["current"], "agent-A", "{refused:?}");
    assert_eq!(bytes(&vault), written);
    // An empty guard needs an empty cell.
    let empty = vault.json(&[
        "db",
        "append",
        "Tasks",
        "Row",
        "--file",
        vault.root.join("note.txt").to_str().unwrap(),
        "--only-if",
        "Session=",
    ]);
    assert_eq!(code(&empty), (Some(6), "valueChanged"), "{empty:?}");
    // A guard on `set` too, and nothing is written when it is not met.
    let refused = vault.json(&[
        "db",
        "set",
        "Tasks",
        "Row",
        "Status",
        "Review",
        "--if",
        "In Progress",
        "--only-if",
        "Session=agent-B",
    ]);
    assert_eq!(code(&refused), (Some(6), "valueChanged"), "{refused:?}");
    assert_eq!(bytes(&vault), written);
    let handed = vault.json(&[
        "db",
        "set",
        "Tasks",
        "Row",
        "Status",
        "Review",
        "--if",
        "In Progress",
        "--only-if",
        "Session=agent-A",
    ]);
    assert_eq!(handed.0, Some(0), "{handed:?}");
    // A guard value that is no option is refused as such, and nothing is written.
    let written = bytes(&vault);
    let unknown = vault.json(&[
        "db",
        "set",
        "Tasks",
        "Row",
        "Status",
        "Done",
        "--if",
        "Review",
        "--only-if",
        "Assignee=Nobody",
    ]);
    assert_eq!(code(&unknown), (Some(2), "unknownOption"), "{unknown:?}");
    assert_eq!(bytes(&vault), written);
    // An empty cell is met by `NAME=` where the cell is empty.
    let fresh = board();
    let ok = fresh.json(&[
        "db",
        "set",
        "Tasks",
        "Row",
        "Status",
        "Review",
        "--if",
        "To Do",
        "--only-if",
        "Session=",
    ]);
    assert_eq!(ok.0, Some(0), "{ok:?}");
}

#[test]
fn two_agents_take_one_task_and_exactly_one_wins() {
    for round in 0..20 {
        let vault = board();
        let outcomes: Vec<_> = std::thread::scope(|scope| {
            let handles: Vec<_> = ["agent-A", "agent-B"]
                .into_iter()
                .map(|agent| {
                    let vault = &vault;
                    scope.spawn(move || (agent, take(vault, agent)))
                })
                .collect();
            handles.into_iter().map(|h| h.join().unwrap()).collect()
        });
        let winners: Vec<_> = outcomes.iter().filter(|(_, r)| r.0 == Some(0)).collect();
        assert_eq!(winners.len(), 1, "round {round}: {outcomes:?}");
        for (_, reply) in outcomes.iter().filter(|(_, r)| r.0 != Some(0)) {
            assert_eq!(code(reply), (Some(6), "valueChanged"), "{reply:?}");
        }
        let text = String::from_utf8(bytes(&vault)).unwrap();
        assert!(
            text.contains(&format!("Session: {}\r\n", winners[0].0)),
            "{text:?}"
        );
        assert_eq!(text.matches("Session:").count(), 1, "{text:?}");
    }
}

#[test]
fn the_pilot_case_a_refused_agent_cannot_touch_the_task_of_another() {
    let vault = board();
    // B takes the task; A's take is refused.
    assert_eq!(take(&vault, "agent-B").0, Some(0));
    let refused = take(&vault, "agent-A");
    assert_eq!(code(&refused), (Some(6), "valueChanged"), "{refused:?}");
    let theirs = bytes(&vault);
    // A script that does not stop at the refusal: the append and the hand-over, with A's name.
    let appended = append(&vault, "agent-A", "A's report\n");
    assert_eq!(code(&appended), (Some(6), "valueChanged"), "{appended:?}");
    let handed = vault.json(&[
        "db",
        "set",
        "Tasks",
        "Row",
        "Status",
        "Review",
        "--if",
        "In Progress",
        "--only-if",
        "Session=agent-A",
    ]);
    assert_eq!(code(&handed), (Some(6), "valueChanged"), "{handed:?}");
    assert_eq!(bytes(&vault), theirs, "byte-identical to what B left");
}

#[test]
fn a_dry_run_writes_nothing_and_a_person_can_still_move_a_task_without_a_guard() {
    let vault = board();
    let before = bytes(&vault);
    let preview = vault.ok(&[
        "db",
        "set",
        "Tasks",
        "Row",
        "Status",
        "In Progress",
        "--if",
        "To Do",
        "--also",
        "Session=agent-A",
        "--dry-run",
    ]);
    assert_eq!(preview["dryRun"], true, "{preview}");
    assert_eq!(bytes(&vault), before);
    let file = vault.root.join("note.txt");
    fs::write(&file, "x\n").unwrap();
    let preview = vault.ok(&[
        "db",
        "append",
        "Tasks",
        "Row",
        "--file",
        file.to_str().unwrap(),
        "--only-if",
        "Session=",
        "--dry-run",
    ]);
    assert_eq!(preview["dryRun"], true, "{preview}");
    assert_eq!(bytes(&vault), before);
    // A refused guard is refused in a dry run too.
    let refused = vault.json(&[
        "db",
        "append",
        "Tasks",
        "Row",
        "--file",
        file.to_str().unwrap(),
        "--only-if",
        "Session=agent-Z",
        "--dry-run",
    ]);
    assert_eq!(code(&refused), (Some(6), "valueChanged"));
    // Plain commands, and the plain `set`, work as before; a new take replaces an old name.
    assert_eq!(take(&vault, "agent-A").0, Some(0));
    let moved = vault.json(&["db", "set", "Tasks", "Row", "Status", "To Do"]);
    assert_eq!(moved.0, Some(0), "{moved:?}");
    assert!(String::from_utf8(bytes(&vault))
        .unwrap()
        .contains("Session: agent-A"));
    assert_eq!(take(&vault, "agent-B").0, Some(0));
    assert!(String::from_utf8(bytes(&vault))
        .unwrap()
        .contains("Session: agent-B"));
    let plain = vault.json(&[
        "db",
        "append",
        "Tasks",
        "Row",
        "--file",
        file.to_str().unwrap(),
    ]);
    assert_eq!(plain.0, Some(0), "no guard, no check: {plain:?}");
}

#[test]
fn the_options_belong_to_set_and_append_only() {
    let vault = board();
    for args in [
        vec!["db", "rows", "Tasks", "--only-if", "Session=a"],
        vec!["db", "cat", "Tasks", "Row", "--only-if", "Session=a"],
        vec!["db", "new", "Tasks", "X", "--also", "Session=a"],
        vec!["db", "append", "Tasks", "Row", "--also", "Session=a"],
        vec![
            "db",
            "link",
            "Tasks",
            "Row",
            "Depends on",
            "--only-if",
            "Session=a",
        ],
        vec!["ls", "--also", "Session=a"],
    ] {
        let (code, error) = vault.error(&args);
        assert_eq!((code, error.as_str()), (Some(2), "usage"), "{args:?}");
    }
}

#[test]
fn a_session_property_that_is_missing_makes_the_option_a_refusal() {
    let vault = vault(false);
    vault.tool(
        WRITE,
        "create_database",
        json!({"parent":".","name":"Plain"}),
    );
    vault.ok(&["db", "new", "Plain", "Row"]);
    let before = fs::read(vault.root.join("Plain/Row.md")).unwrap();
    let input = vault.home.join("empty.txt");
    fs::write(&input, "").unwrap();
    let reply = vault.json(&[
        "db",
        "append",
        "Plain",
        "Row",
        "--file",
        input.to_str().unwrap(),
        "--only-if",
        "Session=a",
    ]);
    assert_eq!(code(&reply), (Some(3), "propertyNotFound"), "{reply:?}");
    assert_eq!(fs::read(vault.root.join("Plain/Row.md")).unwrap(), before);
}
