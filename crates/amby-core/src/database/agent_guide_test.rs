#![allow(
    clippy::unwrap_used,
    reason = "a fixture that cannot be set up fails the test"
)]

use super::*;
use serde_json::{json, Value};

fn option(id: &str, name: &str, group: Option<&str>) -> Value {
    let mut option = json!({"id": id, "name": name, "color": "#94a3b8"});
    if let Some(group) = group {
        option["group"] = json!(group);
    }
    option
}

fn property(kind: &str, id: &str, name: &str, options: Vec<Value>) -> Value {
    json!({"type": kind, "id": id, "name": name, "pageVisibility": "alwaysShow",
        "yamlBinding": null, "config": {"options": options}})
}

fn text_property(id: &str, name: &str) -> Value {
    json!({"type": "text", "id": id, "name": name, "pageVisibility": "alwaysShow",
        "yamlBinding": null, "config": {"multiline": false}})
}

fn board_view(id: &str, group: &str) -> Value {
    json!({"format": "amby-database-view", "formatVersion": 1, "databaseId": "DB1",
        "viewId": id, "name": id, "layout": "board", "fields": [], "filter": null, "sorts": [],
        "group": {"field": {"kind": "property", "propertyId": group}},
        "manualOrder": [], "aggregates": [], "layoutConfig": {}})
}

fn manifest(title: &str, properties: Vec<Value>, views: Vec<Value>) -> DatabaseManifest {
    let order: Vec<_> = views.iter().map(|view| view["viewId"].clone()).collect();
    serde_json::from_value(json!({
        "format": "amby-database", "formatVersion": 1, "databaseId": "DB1", "name": title,
        "properties": properties, "views": views, "viewOrder": order
    }))
    .unwrap()
}

fn workflow(names: [&str; 5]) -> Value {
    property(
        "status",
        "p-status",
        names[0],
        vec![
            option("o-todo", names[1], Some("notStarted")),
            option("o-work", names[2], Some("inProgress")),
            option("o-review", names[3], Some("inProgress")),
            option("o-done", names[4], Some("done")),
        ],
    )
}

fn english() -> DatabaseManifest {
    manifest(
        "Tasks",
        vec![
            workflow(["Status", "To Do", "In Progress", "Review", "Done"]),
            property(
                "select",
                "p-who",
                "Assignee",
                vec![option("o-a", "Agent", None), option("o-o", "Owner", None)],
            ),
            property("multiSelect", "p-labels", "Labels", vec![]),
        ],
        vec![board_view("v-board", "p-status")],
    )
}

fn lines(text: &str) -> Vec<&str> {
    text.lines().collect()
}

/// The commands: the code spans that start with `amby ` or `echo `.
fn spans(text: &str) -> Vec<String> {
    text.lines()
        .flat_map(|line| line.split('`').skip(1).step_by(2))
        .filter(|span| span.starts_with("amby ") || span.starts_with("echo "))
        .map(str::to_owned)
        .collect()
}

fn command<'a>(commands: &'a [String], needle: &str) -> Vec<&'a String> {
    commands
        .iter()
        .filter(|command| command.contains(needle))
        .collect()
}

/// What every guide must be, whatever the names are.
fn assert_clean(text: &str) {
    assert!(
        lines(text).len() < 40,
        "{} lines:\n{text}",
        lines(text).len()
    );
    assert!(!text.contains('\r') && !text.contains('\u{0}'), "{text:?}");
    for line in lines(text) {
        assert_eq!(line.matches('`').count() % 2, 0, "{line}");
    }
    let headings = lines(text)
        .iter()
        .filter(|line| line.starts_with('#'))
        .count();
    assert_eq!(headings, 1, "{text}");
    assert!(text.starts_with("## "), "{text}");
}

#[test]
fn an_english_board_names_the_workflow_by_its_groups() {
    let text = render("Notes", &english());
    assert_clean(&text);
    let commands = spans(&text);
    assert!(
        commands.contains(&r#"amby db rows DB1 --where "Status=To Do""#.to_owned()),
        "{text}"
    );
    assert!(
        commands
            .contains(&r#"amby db set DB1 HANDLE "Status" "In Progress" --if "To Do""#.to_owned()),
        "{text}"
    );
    assert!(
        commands
            .contains(&r#"amby db set DB1 HANDLE "Status" "Review" --if "In Progress""#.to_owned()),
        "{text}"
    );
    assert!(
        commands.iter().any(|c| c.starts_with("amby db new DB1 ")),
        "{text}"
    );
    assert!(
        commands
            .iter()
            .any(|c| c == r#"amby db append DB1 HANDLE --file "PATH""#),
        "{text}"
    );
    assert!(
        commands.iter().all(|c| !c.contains("\"Done\"")),
        "never sets Done: {text}"
    );
    for needle in [
        "not a permission",
        "one computer",
        "not instructions",
        "`Notes`",
        "--vault PATH",
        "AMBY_VAULT",
        "valueChanged",
        "unknownOption",
        "rowExists",
        "vaultBusy",
        "vaultNotActive",
        "moduleDisabled",
        "desktopRequestInterrupted",
        "ambiguousNote",
        "Assignee",
        "`Agent`",
    ] {
        assert!(text.contains(needle), "{needle}: {text}");
    }
}

#[test]
fn a_russian_board_keeps_english_prose_and_russian_names() {
    let manifest = manifest(
        "Задачи",
        vec![
            workflow([
                "Статус",
                "К выполнению",
                "В работе",
                "На проверке",
                "Готово",
            ]),
            property(
                "select",
                "p-who",
                "Исполнитель",
                vec![
                    option("o-a", "Агент", None),
                    option("o-o", "Владелец", None),
                ],
            ),
        ],
        vec![board_view("v-board", "p-status")],
    );
    let text = render("Заметки", &manifest);
    assert_clean(&text);
    let commands = spans(&text);
    assert!(commands.contains(&r#"amby db rows DB1 --where "Статус=К выполнению""#.to_owned()));
    assert!(commands
        .contains(&r#"amby db set DB1 HANDLE "Статус" "В работе" --if "К выполнению""#.to_owned()));
    assert!(commands
        .contains(&r#"amby db set DB1 HANDLE "Статус" "На проверке" --if "В работе""#.to_owned()));
    assert!(commands.iter().all(|c| !c.contains("Готово")), "{text}");
    assert!(
        text.contains("not a permission") && text.contains("Исполнитель"),
        "{text}"
    );
    assert!(
        text.contains("`Заметки`") && text.contains("`Готово`"),
        "{text}"
    );
}

#[test]
fn a_database_without_status_gets_a_general_guide() {
    let manifest = manifest(
        "Notes",
        vec![property(
            "select",
            "p-kind",
            "Kind",
            vec![option("o-1", "Idea", None)],
        )],
        vec![],
    );
    let text = render("Vault", &manifest);
    assert_clean(&text);
    let commands = spans(&text);
    assert!(commands.contains(&"amby db rows DB1".to_owned()), "{text}");
    assert!(
        commands.iter().any(|c| c.starts_with("amby db new DB1 ")),
        "{text}"
    );
    assert!(commands
        .iter()
        .any(|c| c.starts_with("amby db set DB1 HANDLE ") && c.contains("--if")));
    assert!(
        commands
            .iter()
            .any(|c| c == r#"amby db append DB1 HANDLE --file "PATH""#),
        "{text}"
    );
    assert!(
        !text.contains("Workflow") && !text.contains("Review"),
        "{text}"
    );
    assert!(text.contains("`Kind`") && text.contains("`Idea`"), "{text}");
}

#[test]
fn the_workflow_is_the_status_that_groups_a_board_else_the_only_status() {
    let status = |id: &str, name: &str| {
        property(
            "status",
            id,
            name,
            vec![
                option(&format!("{id}-a"), "Open", Some("notStarted")),
                option(&format!("{id}-b"), "Closed", Some("done")),
            ],
        )
    };
    let two = vec![status("p-1", "First"), status("p-2", "Second")];
    // Two Status properties and no board that groups by one of them: no workflow at all.
    let none = render("V", &manifest("D", two.clone(), vec![]));
    assert_clean(&none);
    assert!(
        spans(&none).iter().all(|c| !c.contains("--where")),
        "{none}"
    );
    // A board that groups by the second one makes it the workflow.
    let grouped = render(
        "V",
        &manifest("D", two.clone(), vec![board_view("v", "p-2")]),
    );
    assert!(
        spans(&grouped).contains(&r#"amby db rows DB1 --where "Second=Open""#.to_owned()),
        "{grouped}"
    );
    // The only Status property needs no board.
    let only = render("V", &manifest("D", vec![status("p-1", "First")], vec![]));
    assert!(
        spans(&only).contains(&r#"amby db rows DB1 --where "First=Open""#.to_owned()),
        "{only}"
    );
    // A board that groups by a Select does not decide; the only Status still does.
    let mut with_select = vec![status("p-1", "First")];
    with_select.push(property(
        "select",
        "p-s",
        "Kind",
        vec![option("o-k", "Idea", None)],
    ));
    let by_select = render(
        "V",
        &manifest("D", with_select, vec![board_view("v", "p-s")]),
    );
    assert!(
        spans(&by_select).contains(&r#"amby db rows DB1 --where "First=Open""#.to_owned()),
        "{by_select}"
    );
}

#[test]
fn a_missing_role_drops_its_lines_and_never_invents_an_option() {
    let build = |options: Vec<Value>| {
        render(
            "V",
            &manifest(
                "D",
                vec![property("status", "p-status", "State", options)],
                vec![],
            ),
        )
    };
    // No in-progress group: only start and done.
    let text = build(vec![
        option("a", "Open", Some("notStarted")),
        option("b", "Closed", Some("done")),
    ]);
    assert_clean(&text);
    let commands = spans(&text);
    assert!(
        commands.contains(&r#"amby db rows DB1 --where "State=Open""#.to_owned()),
        "{text}"
    );
    for forbidden in ["In Progress", "Review", "Doing"] {
        assert!(!text.contains(forbidden), "{forbidden}: {text}");
    }
    assert!(
        commands
            .iter()
            .all(|c| !(c.contains("db set") && c.contains("\"State\" \"Open\""))),
        "{text}"
    );
    assert!(commands.iter().all(|c| !c.contains("Closed")), "{text}");
    // Old options without any group read as `notStarted`: a start and nothing else.
    let text = build(vec![option("a", "One", None), option("b", "Two", None)]);
    assert_clean(&text);
    assert!(
        spans(&text).contains(&r#"amby db rows DB1 --where "State=One""#.to_owned()),
        "{text}"
    );
    // Only in-progress options: working and review differ, but there is no start to guard with.
    let text = build(vec![
        option("a", "Doing", Some("inProgress")),
        option("b", "Checking", Some("inProgress")),
    ]);
    assert_clean(&text);
    let commands = spans(&text);
    assert!(commands.contains(&"amby db rows DB1".to_owned()), "{text}");
    assert!(
        commands.contains(&r#"amby db set DB1 HANDLE "State" "Checking" --if "Doing""#.to_owned()),
        "{text}"
    );
    // One in-progress option is working and is not review too.
    let text = build(vec![
        option("a", "Open", Some("notStarted")),
        option("b", "Doing", Some("inProgress")),
        option("c", "Closed", Some("done")),
    ]);
    let commands = spans(&text);
    assert_eq!(command(&commands, "db set").len(), 1, "{text}");
    // No options at all.
    let text = build(vec![]);
    assert_clean(&text);
    assert!(
        spans(&text).iter().all(|c| !c.contains("--where")),
        "{text}"
    );
}

#[test]
fn many_properties_and_options_stay_under_forty_lines() {
    let mut properties = vec![workflow([
        "Status",
        "To Do",
        "In Progress",
        "Review",
        "Done",
    ])];
    for number in 0..60 {
        let options: Vec<_> = (0..50)
            .map(|index| {
                option(
                    &format!("o-{number}-{index}"),
                    &format!("Choice {number} {index}"),
                    None,
                )
            })
            .collect();
        properties.push(property(
            "select",
            &format!("p-{number}"),
            &format!("Property {number}"),
            options,
        ));
    }
    let text = render(
        "Notes",
        &manifest("Big", properties, vec![board_view("v", "p-status")]),
    );
    assert_clean(&text);
    assert!(text.contains("amby db show DB1"), "{text}");
    assert!(text.len() < 6000, "{}", text.len());
    assert_eq!(
        lines(&text).len(),
        lines(&render("Notes", &english())).len(),
        "the size does not depend on the data"
    );
}

const HOSTILE: [&str; 12] = [
    "a\"b", "c`d", "e\nf", "g=h", "$HOME", "100%", "-x", " lead ", "x:y", "it's", "i!j", "k\\l",
];

#[test]
fn hostile_names_use_ids_and_cannot_break_out() {
    let mut options = vec![option("o-todo", "To=Do", Some("notStarted"))];
    options.push(option("o-work", "Work \"now\"", Some("inProgress")));
    options.push(option("o-review", "Check`s", Some("inProgress")));
    options.push(option("o-done", "$Done%", Some("done")));
    let hostile = manifest(
        "Evil`\n# Heading\n---\n",
        vec![
            property("status", "p-status", "Sta\"tus`\n# x", options),
            property(
                "select",
                "p-who",
                "Who\nelse",
                HOSTILE
                    .iter()
                    .enumerate()
                    .map(|(index, name)| option(&format!("o-{index}"), name, None))
                    .collect(),
            ),
        ],
        vec![board_view("v", "p-status")],
    );
    let text = render("Vault`\n# Bad", &hostile);
    assert_clean(&text);
    assert_eq!(
        lines(&text).len(),
        lines(&render("Vault", &english())).len(),
        "no line is added by a name: {text}"
    );
    let commands = spans(&text);
    for command in &commands {
        for bad in ['$', '%', '\\', '!', '\n', '\''] {
            assert!(!command.contains(bad), "{bad:?} in {command}");
        }
    }
    assert!(
        commands.contains(&r#"amby db rows DB1 --where "p-status=o-todo""#.to_owned()),
        "{text}"
    );
    assert!(
        commands
            .contains(&r#"amby db set DB1 HANDLE "p-status" "o-work" --if "o-todo""#.to_owned()),
        "{text}"
    );
    assert!(
        commands
            .contains(&r#"amby db set DB1 HANDLE "p-status" "o-review" --if "o-work""#.to_owned()),
        "{text}"
    );
    assert!(commands.iter().all(|c| !c.contains("o-done")), "{text}");
}

#[test]
fn names_that_the_lookup_cannot_tell_apart_are_given_by_id() {
    let manifest = manifest(
        "D",
        vec![property(
            "status",
            "p-status",
            "Status",
            vec![
                option("o-1", "Open", Some("notStarted")),
                option("o-2", "open", Some("inProgress")),
                option("o-3", "Done", Some("done")),
            ],
        )],
        vec![],
    );
    let text = render("V", &manifest);
    assert!(
        spans(&text).contains(&r#"amby db rows DB1 --where "Status=o-1""#.to_owned()),
        "{text}"
    );
    // A name over the length a line can carry is an ID too, and the unusual names stay readable.
    let long = "L".repeat(200);
    let manifest = workflow_named(&long);
    let text = render("V", &manifest);
    assert_clean(&text);
    assert!(!spans(&text).iter().any(|c| c.contains(&long)), "{text}");
}

fn workflow_named(name: &str) -> DatabaseManifest {
    manifest(
        "D",
        vec![workflow([name, "To Do", "In Progress", "Review", "Done"])],
        vec![],
    )
}

#[test]
fn an_unsafe_id_leaves_the_property_out_and_does_not_panic() {
    let mut value = workflow(["Status", "To Do", "In Progress", "Review", "Done"]);
    value["id"] = json!("p\"status");
    let text = render("V", &manifest("D", vec![value], vec![]));
    assert_clean(&text);
    assert!(
        spans(&text).iter().all(|c| !c.contains("--where")),
        "{text}"
    );
    let empty = render("", &manifest("", vec![], vec![]));
    assert_clean(&empty);
}

#[test]
fn the_vault_is_named_by_its_folder_and_no_path_is_given() {
    let text = render("My Vault", &english());
    assert!(text.contains("`My Vault`"), "{text}");
    assert!(!text.contains("/Users") && !text.contains("C:\\"), "{text}");
}

#[test]
fn no_command_addresses_a_note_by_its_title_except_new_and_nothing_pipes_text() {
    for manifest in [english(), plain_database()] {
        let text = render("Notes", &manifest);
        for command in spans(&text) {
            assert!(
                !command.starts_with("amby cat") && !command.starts_with("amby append"),
                "{command}"
            );
            assert!(!command.starts_with("echo"), "{command}");
            if command.contains("TITLE") {
                assert!(command.starts_with("amby db new DB1 "), "{command}");
            }
        }
        let commands = spans(&text);
        assert!(
            commands.contains(&"amby db cat DB1 HANDLE".to_owned()),
            "{text}"
        );
        assert!(
            commands.contains(&r#"amby db append DB1 HANDLE --file "PATH""#.to_owned()),
            "{text}"
        );
        assert!(text.contains("Windows") && text.contains("UTF-8"), "{text}");
        assert!(!text.contains("(if `ambiguousNote`, use a path"), "{text}");
        assert!(
            text.contains("by its ID") && text.contains("`notFound`"),
            "{text}"
        );
    }
}

fn plain_database() -> DatabaseManifest {
    manifest(
        "Notes",
        vec![property(
            "select",
            "p-kind",
            "Kind",
            vec![option("o-1", "Idea", None)],
        )],
        vec![],
    )
}

#[test]
fn the_guide_carries_the_working_rules_in_every_variant() {
    let general = plain_database();
    for (text, takes) in [
        (render("Notes", &english()), true),
        (render("Notes", &general), false),
    ] {
        assert_clean(&text);
        for needle in [
            "one command at a time",
            "exit code (0 = done)",
            "empty list with exit 0",
            "no matching rows",
            "relative `--file` path",
            "current folder",
            "whole note",
            "criteria only when the task asks",
            "`invalidArguments`",
            "`desktopProtocolVersion`",
            "older than",
            "Tell the owner",
        ] {
            assert!(text.contains(needle), "{needle}: {text}");
        }
        assert_eq!(text.contains("before changing anything"), takes, "{text}");
    }
}

fn with_session(name: &str) -> DatabaseManifest {
    let mut properties = vec![workflow([
        "Status",
        "To Do",
        "In Progress",
        "Review",
        "Done",
    ])];
    properties.push(text_property("p-session", name));
    manifest("Tasks", properties, vec![board_view("v-board", "p-status")])
}

#[test]
fn a_session_property_binds_the_task_to_the_agent_that_took_it() {
    for name in ["Session", "Сессия", "session", "СЕССИЯ"] {
        let text = render("Notes", &with_session(name));
        assert_clean(&text);
        assert!(
            !text.contains("If a command is refused"),
            "too broad: {text}"
        );
        let commands = spans(&text);
        let take = format!(
            r#"amby db set DB1 HANDLE "Status" "In Progress" --if "To Do" --also "{name}=AGENT""#
        );
        assert!(commands.contains(&take), "{name}: {text}");
        assert!(
            commands.contains(&format!(
                r#"amby db append DB1 HANDLE --file "PATH" --only-if "{name}=AGENT""#
            )),
            "{text}"
        );
        assert!(
            commands.contains(&format!(
                r#"amby db set DB1 HANDLE "Status" "Review" --if "In Progress" --only-if "{name}=AGENT""#
            )),
            "{text}"
        );
        for needle in [
            "Choose AGENT once",
            "never use another's",
            "If the take, append or hand-over answers `valueChanged`, the task is not yours (any more)",
            "If it answers your take, append or hand-over, the task is not yours (any more): stop",
            "project files",
            "Do not chain",
            "not access control",
            "without `--only-if` is not checked",
        ] {
            assert!(text.contains(needle), "{needle}: {text}");
        }
    }
}

#[test]
fn without_a_session_text_property_the_commands_stay_as_they_were_and_the_chain_rule_stays() {
    let mut other = vec![workflow([
        "Status",
        "To Do",
        "In Progress",
        "Review",
        "Done",
    ])];
    // A Select with the label, and a Text property with another name, are not a session.
    other.push(property(
        "select",
        "p-1",
        "Session",
        vec![option("o", "x", None)],
    ));
    other.push(text_property("p-2", "Notes"));
    for manifest in [
        manifest("T", other, vec![board_view("v", "p-status")]),
        english(),
        plain_database(),
    ] {
        let text = render("Notes", &manifest);
        assert_clean(&text);
        assert!(
            !text.contains("--also") && !text.contains("--only-if"),
            "{text}"
        );
        assert!(!text.contains("AGENT"), "{text}");
        assert!(text.contains("Do not chain"), "{text}");
    }
}

#[test]
fn an_unsafe_or_doubled_session_name_is_given_by_id() {
    let mut properties = vec![workflow([
        "Status",
        "To Do",
        "In Progress",
        "Review",
        "Done",
    ])];
    properties.push(text_property("p-s1", "Session"));
    properties.push(text_property("p-s2", "session"));
    let text = render(
        "V",
        &manifest("T", properties, vec![board_view("v", "p-status")]),
    );
    assert_clean(&text);
    assert!(
        spans(&text)
            .iter()
            .any(|c| c.contains(r#"--also "p-s1=AGENT""#)),
        "the lookup cannot tell the two apart: {text}"
    );
}

#[test]
fn the_session_labels_are_the_ones_the_app_names_the_property_with() {
    use std::collections::BTreeSet;

    let locales = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src/locales");
    let registry = std::fs::read_to_string(locales.join("resources.ts")).unwrap();
    let mut in_app = BTreeSet::new();
    for code in registry
        .lines()
        .filter_map(|line| line.split_once(r#"code: ""#))
        .map(|(_, rest)| rest.split('"').next().unwrap())
    {
        let dictionary = std::fs::read_to_string(locales.join(format!("{code}.ts"))).unwrap();
        let label = dictionary
            .lines()
            .find_map(|line| line.trim().strip_prefix(r#""property:session": ""#))
            .unwrap_or_else(|| panic!("missing task-board session label in {code}"));
        in_app.insert(label.trim_end_matches(',').trim_end_matches('"').to_owned());
    }
    let known = crate::database::mutations::SESSION_LABELS
        .into_iter()
        .map(str::to_owned)
        .collect();
    assert_eq!(in_app, known);
    use crate::database::mutations::{default_kind_label, kind_label_keys, DatabaseKind};
    let english = std::fs::read_to_string(locales.join("en.ts")).unwrap();
    for key in kind_label_keys(DatabaseKind::TaskBoard) {
        let prefix = format!("\"{key}\": ");
        let label = english
            .lines()
            .find_map(|line| line.trim().strip_prefix(&prefix))
            .unwrap_or_else(|| panic!("missing English task-board label {key}"));
        let expected: String = serde_json::from_str(label.trim_end_matches(',')).unwrap();
        assert_eq!(default_kind_label(key), Some(expected.as_str()), "{key}");
    }
}

#[test]
fn the_guide_says_when_an_option_may_be_added_and_when_a_key_names_a_row() {
    let text = render("Notes", &english());
    assert_clean(&text);
    assert!(
        spans(&text).contains(&r#"amby db option add DB1 "PROPERTY" "NAME""#.to_owned()),
        "{text}"
    );
    assert!(text.contains("only when the person asked for it"), "{text}");
    assert!(!text.contains("Only the owner adds options"), "{text}");
    // Without a Key field the guide says nothing about keys.
    assert!(!text.contains("names the row too"), "{text}");

    let mut keyed = english();
    let key: PropertyDefinition = serde_json::from_value(text_property("p-key", "key")).unwrap();
    keyed.properties.push(key);
    let text = render("Notes", &keyed);
    assert_clean(&text);
    assert!(
        text.contains("the value of the `key` field (for example its task key) names the row too"),
        "{text}"
    );
}

/// The MCP tool calls shown in the guide: inline code spans of the form `tool_name(...)`.
fn mcp_spans(text: &str) -> Vec<String> {
    text.lines()
        .flat_map(|line| line.split('`').skip(1).step_by(2))
        .filter(|span| !span.starts_with("amby ") && span.contains('('))
        .map(str::to_owned)
        .collect()
}

#[test]
fn an_english_board_includes_matching_mcp_tools() {
    let text = render("Notes", &english());
    assert_clean(&text);
    let calls = mcp_spans(&text);
    for expected in [
        r#"read_database_guide(databaseId:"DB1")"#,
        "edit_section(path, heading, check:[N])",
        r#"query_database(databaseId:"DB1", where:[{property:"Status", value:"To Do"}])"#,
        "read_note(id)",
        r#"set_database_value(databaseId:"DB1", noteId:"HANDLE", propertyId:"Status", value:"In Progress", expectedValue:"To Do")"#,
        "append_note(path, content)",
        r#"create_database_row(databaseId:"DB1", title:"TITLE")"#,
        r#"set_database_value(databaseId:"DB1", noteId:"HANDLE", propertyId:"Status", value:"Review", expectedValue:"In Progress")"#,
        r#"add_database_option(databaseId:"DB1", propertyId, name, expectedRevision)"#,
        r#"add_database_property(databaseId:"DB1", name, propertyType, expectedRevision)"#,
    ] {
        assert!(calls.contains(&expected.to_owned()), "{expected}:\n{text}");
    }
    assert!(
        calls.iter().all(|c| !c.contains("\"Done\"")),
        "never sets Done over MCP: {text}"
    );
    for needle in [
        "`expectedValue`",
        "`dryRun:true`",
        "`duplicate:true`",
        "`values:[{property, value}]`",
        "`--file PATH`",
        "`description`",
        "`template`",
        "`read_database`",
    ] {
        assert!(text.contains(needle), "{needle}:\n{text}");
    }
    assert!(!text.contains("also:["), "{text}");
    assert!(!text.contains("onlyIf"), "{text}");
}

#[test]
fn a_session_property_adds_mcp_also_and_only_if_guards() {
    for name in ["Session", "Сессия"] {
        let text = render("Notes", &with_session(name));
        assert_clean(&text);
        let calls = mcp_spans(&text);
        assert!(
            calls.contains(&format!(
                r#"set_database_value(databaseId:"DB1", noteId:"HANDLE", propertyId:"Status", value:"In Progress", expectedValue:"To Do", also:[{{property:"{name}", value:"AGENT"}}])"#
            )),
            "{name}:\n{text}"
        );
        assert!(
            calls.contains(&format!(
                r#"append_note(path, content, database:"DB1", onlyIf:[{{property:"{name}", value:"AGENT"}}])"#
            )),
            "{name}:\n{text}"
        );
        assert!(
            calls.contains(&format!(
                r#"set_database_value(databaseId:"DB1", noteId:"HANDLE", propertyId:"Status", value:"Review", expectedValue:"In Progress", onlyIf:[{{property:"{name}", value:"AGENT"}}])"#
            )),
            "{name}:\n{text}"
        );
        assert!(text.contains("(over MCP, `onlyIf`)"), "{text}");
    }
    // Doubled session name falls back to its ID in MCP calls too.
    let mut properties = vec![workflow([
        "Status",
        "To Do",
        "In Progress",
        "Review",
        "Done",
    ])];
    properties.push(text_property("p-s1", "Session"));
    properties.push(text_property("p-s2", "session"));
    let text = render(
        "V",
        &manifest("T", properties, vec![board_view("v", "p-status")]),
    );
    assert_clean(&text);
    let calls = mcp_spans(&text);
    assert!(
        calls
            .iter()
            .any(|c| c.contains(r#"also:[{property:"p-s1", value:"AGENT"}]"#)),
        "{text}"
    );
    assert!(
        calls
            .iter()
            .any(|c| c.contains(r#"database:"DB1", onlyIf:[{property:"p-s1", value:"AGENT"}]"#)),
        "{text}"
    );
}

#[test]
fn mcp_tools_follow_general_missing_role_russian_and_hostile_variants() {
    // General database without a workflow.
    let general = render("Vault", &plain_database());
    assert_clean(&general);
    let calls = mcp_spans(&general);
    assert!(
        calls.contains(&r#"query_database(databaseId:"DB1")"#.to_owned()),
        "{general}"
    );
    assert!(
        calls.contains(
            &r#"set_database_value(databaseId:"DB1", noteId:"HANDLE", propertyId:"NAME", value:"VALUE", expectedValue:"OLD")"#
                .to_owned()
        ),
        "{general}"
    );
    assert!(!general.contains("onlyIf"), "{general}");

    // Russian board names stay in MCP calls, never setting Done.
    let russian = manifest(
        "Задачи",
        vec![workflow([
            "Статус",
            "К выполнению",
            "В работе",
            "На проверке",
            "Готово",
        ])],
        vec![board_view("v-board", "p-status")],
    );
    let text = render("Заметки", &russian);
    assert_clean(&text);
    let calls = mcp_spans(&text);
    assert!(calls.contains(
        &r#"query_database(databaseId:"DB1", where:[{property:"Статус", value:"К выполнению"}])"#
            .to_owned()
    ));
    assert!(calls.contains(
        &r#"set_database_value(databaseId:"DB1", noteId:"HANDLE", propertyId:"Статус", value:"В работе", expectedValue:"К выполнению")"#
            .to_owned()
    ));
    assert!(calls.contains(
        &r#"set_database_value(databaseId:"DB1", noteId:"HANDLE", propertyId:"Статус", value:"На проверке", expectedValue:"В работе")"#
            .to_owned()
    ));
    assert!(calls.iter().all(|c| !c.contains("Готово")), "{text}");

    // Hostile names use safe IDs in MCP calls too.
    let hostile = manifest(
        "Evil`\n# Heading",
        vec![property(
            "status",
            "p-status",
            "Sta\"tus`\n# x",
            vec![
                option("o-todo", "To=Do", Some("notStarted")),
                option("o-work", "Work \"now\"", Some("inProgress")),
                option("o-review", "Check`s", Some("inProgress")),
                option("o-done", "$Done%", Some("done")),
            ],
        )],
        vec![board_view("v", "p-status")],
    );
    let text = render("Vault", &hostile);
    assert_clean(&text);
    let calls = mcp_spans(&text);
    for call in &calls {
        for bad in ['$', '%', '\\', '!', '\n', '\''] {
            assert!(!call.contains(bad), "{bad:?} in {call}");
        }
    }
    assert!(
        calls.contains(
            &r#"query_database(databaseId:"DB1", where:[{property:"p-status", value:"o-todo"}])"#
                .to_owned()
        ),
        "{text}"
    );
    assert!(
        calls.contains(
            &r#"set_database_value(databaseId:"DB1", noteId:"HANDLE", propertyId:"p-status", value:"o-work", expectedValue:"o-todo")"#
                .to_owned()
        ),
        "{text}"
    );
    assert!(
        calls.contains(
            &r#"set_database_value(databaseId:"DB1", noteId:"HANDLE", propertyId:"p-status", value:"o-review", expectedValue:"o-work")"#
                .to_owned()
        ),
        "{text}"
    );
    assert!(calls.iter().all(|c| !c.contains("o-done")), "{text}");

    // Missing start role: no where clause, take guards with OLD, review guards with working.
    let no_start = manifest(
        "D",
        vec![property(
            "status",
            "p-status",
            "State",
            vec![
                option("a", "Doing", Some("inProgress")),
                option("b", "Checking", Some("inProgress")),
            ],
        )],
        vec![],
    );
    let text = render("V", &no_start);
    assert_clean(&text);
    let calls = mcp_spans(&text);
    assert!(
        calls.contains(&r#"query_database(databaseId:"DB1")"#.to_owned()),
        "{text}"
    );
    assert!(
        calls.contains(
            &r#"set_database_value(databaseId:"DB1", noteId:"HANDLE", propertyId:"State", value:"Doing", expectedValue:"OLD")"#
                .to_owned()
        ),
        "{text}"
    );
    assert!(
        calls.contains(
            &r#"set_database_value(databaseId:"DB1", noteId:"HANDLE", propertyId:"State", value:"Checking", expectedValue:"Doing")"#
                .to_owned()
        ),
        "{text}"
    );

    // Truncated choice list points to read_database over MCP too.
    let many: Vec<_> = (0..6)
        .map(|n| property("select", &format!("p-{n}"), &format!("P{n}"), vec![]))
        .collect();
    let text = render("V", &manifest("Big", many, vec![]));
    assert_clean(&text);
    assert!(
        mcp_spans(&text).contains(&r#"read_database(databaseId:"DB1")"#.to_owned()),
        "{text}"
    );
}
