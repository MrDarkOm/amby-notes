//! A ready "Task board" and grouped views, over MCP and `amby db`
//! (docs/road/agent-tasks.md, step 5).
#![allow(
    clippy::unwrap_used,
    reason = "a fixture that cannot be set up fails the test"
)]

mod common;

use amby_core::cli_ipc;
use common::{vault, Vault};
use serde_json::{json, Value};
use std::fs;
use std::time::Duration;

const WRITE: Option<&str> = Some("--allow-write");

fn manifest(vault: &Vault, folder: &str) -> Value {
    serde_json::from_slice(&fs::read(vault.root.join(format!("{folder}/{folder}.json"))).unwrap())
        .unwrap()
}

fn names(manifest: &Value) -> Vec<String> {
    manifest["properties"]
        .as_array()
        .unwrap()
        .iter()
        .map(|property| property["name"].as_str().unwrap().to_owned())
        .collect()
}

fn option_names(manifest: &Value, property: &str) -> Vec<String> {
    manifest["properties"]
        .as_array()
        .unwrap()
        .iter()
        .find(|candidate| candidate["name"] == property)
        .unwrap()["config"]["options"]
        .as_array()
        .unwrap()
        .iter()
        .map(|option| option["name"].as_str().unwrap().to_owned())
        .collect()
}

fn board(vault: &Vault, name: &str) -> Value {
    let created = vault.tool(
        WRITE,
        "create_database",
        json!({"parent":".","name":name,"kind":"taskBoard"}),
    );
    assert!(created.get("error").is_none(), "{created}");
    created
}

#[test]
fn create_database_stays_empty_unless_a_kind_is_asked_for() {
    let vault = vault(false);
    let plain = vault.tool(
        WRITE,
        "create_database",
        json!({"parent":".","name":"Plain"}),
    );
    let explicit = vault.tool(
        WRITE,
        "create_database",
        json!({"parent":".","name":"Explicit","kind":"empty"}),
    );
    let keys = |value: &Value| -> Vec<String> {
        let mut keys: Vec<_> = value.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        keys
    };
    assert_eq!(keys(&plain), keys(&explicit), "{plain} {explicit}");
    assert!(plain.get("kind").is_none(), "{plain}");
    for folder in ["Plain", "Explicit"] {
        let manifest = manifest(&vault, folder);
        assert!(manifest["properties"].as_array().unwrap().is_empty());
        assert_eq!(manifest["views"].as_array().unwrap().len(), 1);
        assert!(manifest["templates"].as_array().unwrap().is_empty());
    }
}

#[test]
fn a_task_board_over_mcp_is_complete_and_its_rows_start_at_to_do() {
    let vault = vault(false);
    let created = board(&vault, "Tasks");
    assert_eq!(created["kind"], "taskBoard", "{created}");
    assert_eq!(created["path"], "Tasks", "{created}");
    let read = vault.tool(None, "read_database", json!({"databaseId":"Tasks"}));
    assert_eq!(read["database"]["revision"], created["revision"], "{read}");
    let manifest = manifest(&vault, "Tasks");
    assert_eq!(
        names(&manifest),
        [
            "Status",
            "Assignee",
            "Labels",
            "Depends on",
            "Blocks",
            "Session"
        ]
    );
    assert_eq!(
        option_names(&manifest, "Status"),
        ["To Do", "In Progress", "Review", "Done"]
    );
    assert_eq!(manifest["views"][0]["layout"], "board");

    let row = vault.tool(
        WRITE,
        "create_database_row",
        json!({"databaseId":created["databaseId"],"title":"First"}),
    );
    assert!(row.get("error").is_none(), "{row}");
    assert!(vault.read("Tasks/First.md").contains("Status: To Do"));
    let rows = vault.ok(&["db", "rows", "Tasks", "--where", "Status=To Do"]);
    assert_eq!(rows["rows"].as_array().unwrap().len(), 1, "{rows}");

    // The rest of steps 1-4 work on it.
    let moved = vault.ok(&[
        "db",
        "set",
        "Tasks",
        "First",
        "Status",
        "In Progress",
        "--if",
        "To Do",
    ]);
    assert_eq!(moved["to"], "In Progress", "{moved}");
    let second = vault.ok(&["db", "new", "Tasks", "Second", "--set", "Assignee=agent"]);
    assert_eq!(second["title"], "Second", "{second}");
    let file = vault.read("Tasks/Second.md");
    assert!(
        file.contains("Status: To Do") && file.contains("## Acceptance criteria"),
        "{file}"
    );
    vault.ok(&["db", "link", "Tasks", "Second", "Depends on", "First"]);
    let blocks = vault.ok(&["db", "rows", "Tasks", "--where", "Blocks=Second"]);
    assert_eq!(blocks["rows"][0]["title"], "First", "{blocks}");
}

#[test]
fn labels_name_a_russian_board_and_cyrillic_names_work_with_the_commands() {
    let vault = vault(false);
    let created = vault.tool(
        WRITE,
        "create_database",
        json!({"parent":".","name":"Задачи","kind":"taskBoard","labels":{
            "property:status":"Статус","status:todo":"К выполнению","status:inProgress":"В работе",
            "status:review":"На проверке","status:done":"Готово","property:assignee":"Исполнитель",
            "assignee:agent":"Агент","assignee:owner":"Владелец","property:labels":"Метки",
            "property:dependsOn":"Зависит от","property:blocks":"Блокирует",
            "property:session":"Сессия","view:board":"Доска","view:table":"Таблица",
            "template:task":"Задача","heading:description":"Описание",
            "heading:criteria":"Критерии приёмки","heading:notes":"Заметки"}}),
    );
    assert!(created.get("error").is_none(), "{created}");
    let created_row = vault.ok(&[
        "db",
        "new",
        "Задачи",
        "Починить каску",
        "--set",
        "Исполнитель=агент",
    ]);
    assert_eq!(created_row["title"], "Починить каску", "{created_row}");
    let file = vault.read("Задачи/Починить каску.md");
    assert!(
        file.contains("Статус: К выполнению") && file.contains("## Критерии приёмки"),
        "{file}"
    );
    let taken = vault.ok(&[
        "db",
        "set",
        "Задачи",
        "Починить каску",
        "Статус",
        "в работе",
        "--if",
        "к выполнению",
    ]);
    assert_eq!(taken["to"], "В работе", "{taken}");
}

#[test]
fn cli_task_board_labels_match_the_desktop_dictionary() {
    use amby_core::database::mutations::{kind_label_keys, DatabaseKind};

    let vault = vault(false);
    for (language, dictionary) in [
        ("ru", include_str!("../../../src/locales/ru.ts")),
        ("en", include_str!("../../../src/locales/en.ts")),
    ] {
        vault.ok(&[
            "--lang",
            language,
            "db",
            "create",
            ".",
            language,
            "--kind",
            "task-board",
        ]);
        let schema = manifest(&vault, language);
        let row = vault.ok(&["db", "new", language, "Task"]);
        let body = vault.read(row["path"].as_str().unwrap());
        let properties = names(&schema);
        let statuses = option_names(&schema, &properties[0]);
        let assignees = option_names(&schema, &properties[1]);
        let actual: Vec<_> = [&properties[0]]
            .into_iter()
            .chain(&statuses)
            .chain([&properties[1]])
            .chain(&assignees)
            .chain(&properties[2..])
            .map(String::as_str)
            .chain(
                schema["views"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|view| view["name"].as_str().unwrap()),
            )
            .chain(
                schema["templates"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|template| template["name"].as_str().unwrap()),
            )
            .chain(body.lines().filter_map(|line| line.strip_prefix("## ")))
            .chain(body.lines().filter_map(|line| line.strip_prefix("- [ ] ")))
            .collect();
        let keys = kind_label_keys(DatabaseKind::TaskBoard);
        assert_eq!(actual.len(), keys.len(), "{schema} {body}");
        for (key, actual) in keys.into_iter().zip(actual) {
            let prefix = format!("\"{key}\": ");
            let label = dictionary
                .lines()
                .find_map(|line| line.trim().strip_prefix(&prefix))
                .unwrap();
            let expected: String = serde_json::from_str(label.trim_end_matches(',')).unwrap();
            assert_eq!(actual, expected, "{language} {key}");
        }
        let status = &properties[0];
        let todo = &statuses[0];
        let guide = vault.ok(&["db", "guide", language]);
        assert!(
            guide.to_string().contains(&format!("{status}={todo}")),
            "{guide}"
        );
    }
}

#[test]
fn db_new_reads_a_relative_description_file_and_previews_it() {
    let vault = vault(false);
    board(&vault, "Tasks");
    let payload = "Add **padding**.\n\n";
    fs::write(vault.root.join("input.md"), payload).unwrap();
    let run = |extra: &[&str]| {
        let output = std::process::Command::new(env!("CARGO_BIN_EXE_amby"))
            .current_dir(&vault.root)
            .env("AMBY_APP_DATA_DIR", &vault.home)
            .arg("--vault")
            .arg(&vault.root)
            .args(["db", "new", "Tasks", "Helmet", "--file", "input.md"])
            .args(extra)
            .output()
            .unwrap();
        assert!(output.status.success(), "{output:?}");
        String::from_utf8(output.stdout).unwrap()
    };
    assert!(run(&["--dry-run"]).contains("Add **padding**."));
    let preview: Value = serde_json::from_str(&run(&["--dry-run", "--json"])).unwrap();
    assert_eq!(preview["data"]["description"], payload, "{preview}");
    assert!(!vault.root.join("Tasks/Helmet.md").exists());
    run(&[]);
    let row = vault.read("Tasks/Helmet.md");
    assert!(
        row.contains("## Description\n\nAdd **padding**.\n\n## Acceptance criteria"),
        "{row}"
    );
    fs::write(vault.root.join("invalid.md"), [0xff]).unwrap();
    let invalid = vault.root.join("invalid.md");
    assert_eq!(
        vault
            .error(&[
                "db",
                "new",
                "Tasks",
                "Invalid",
                "--file",
                invalid.to_str().unwrap()
            ])
            .1,
        "invalidEncoding"
    );
    assert!(!vault.root.join("Tasks/Invalid.md").exists());
}

#[test]
fn mcp_row_description_uses_the_board_language_or_the_whole_body() {
    let vault = vault(false);
    vault.ok(&[
        "--lang",
        "ru",
        "db",
        "create",
        ".",
        "Tasks",
        "--kind",
        "task-board",
    ]);
    vault.ok(&["db", "create", ".", "Plain"]);
    let payload = "Add **padding**.\n";
    for (database, body) in [
        (
            "Tasks",
            "## Описание\n\nAdd **padding**.\n\n## Критерии приёмки",
        ),
        ("Plain", "---\nAdd **padding**.\n"),
    ] {
        let arguments = json!({"databaseId":database,"title":"Helmet","description":payload});
        let mut dry_run = arguments.clone();
        dry_run["dryRun"] = json!(true);
        let preview = vault.tool(WRITE, "create_database_row", dry_run);
        assert_eq!(preview["description"], payload, "{preview}");
        let path = format!("{database}/Helmet.md");
        assert!(!vault.root.join(&path).exists());
        let created = vault.tool(WRITE, "create_database_row", arguments);
        assert_eq!(created["path"], path, "{created}");
        let row = vault.read(&path);
        assert!(row.contains(body), "{row}");
        assert!(row.contains("amby-title: \"Helmet\""), "{row}");
    }
}

#[test]
fn bad_kinds_and_labels_are_refused_and_leave_nothing() {
    let vault = vault(false);
    for (arguments, code) in [
        (
            json!({"parent":".","name":"A","kind":"kanban"}),
            "invalidArguments",
        ),
        (
            json!({"parent":".","name":"B","kind":"taskBoard","labels":{"property:labels":"status"}}),
            "invalidArguments",
        ),
        (
            json!({"parent":".","name":"C","kind":"taskBoard","labels":{"property:status":"amby-x"}}),
            "invalidArguments",
        ),
        (
            json!({"parent":".","name":"D","kind":"taskBoard","labels":{"nope":"x"}}),
            "invalidArguments",
        ),
        (
            json!({"parent":".","name":"E","kind":"taskBoard","labels":{"property:status":7}}),
            "invalidArguments",
        ),
    ] {
        let refused = vault.tool(WRITE, "create_database", arguments.clone());
        assert_eq!(refused["error"], code, "{arguments}: {refused}");
    }
    for folder in ["A", "B", "C", "D", "E"] {
        assert!(!vault.root.join(folder).exists(), "{folder}");
    }
    board(&vault, "Tasks");
    let again = vault.tool(
        WRITE,
        "create_database",
        json!({"parent":".","name":"Tasks","kind":"taskBoard"}),
    );
    assert_eq!(again["error"], "mutationConflict", "{again}");
}

#[test]
fn the_board_needs_the_databases_module_and_a_write_grant() {
    let vault = vault(false);
    assert!(!vault
        .tool_names(None)
        .contains(&"create_database_view".to_owned()));
    assert!(vault
        .tool_names(WRITE)
        .contains(&"create_database_view".to_owned()));
    fs::create_dir_all(vault.root.join(".amby")).unwrap();
    fs::write(
        vault.root.join(".amby/workspace.json"),
        r#"{"profile":{"id":"custom","catalogRevision":"2026-11-20"},"enabledModules":["amby.tags"]}"#,
    )
    .unwrap();
    let refused = vault.tool(
        WRITE,
        "create_database",
        json!({"parent":".","name":"Tasks","kind":"taskBoard"}),
    );
    assert_eq!(refused["error"], "moduleDisabled", "{refused}");
    let refused = vault.tool(
        WRITE,
        "create_database_view",
        json!({"databaseId":"Tasks","name":"Columns","layout":"board","expectedRevision":"x"}),
    );
    assert_eq!(refused["error"], "moduleDisabled", "{refused}");
    assert!(!vault.root.join("Tasks").exists());
}

#[test]
fn create_database_view_groups_by_a_named_property_in_one_write() {
    let vault = vault(false);
    let created = board(&vault, "Tasks");
    let view = vault.tool(
        WRITE,
        "create_database_view",
        json!({"databaseId":"tasks","name":"By person","layout":"board",
            "group":"assignee","expectedRevision":created["revision"]}),
    );
    assert!(view.get("error").is_none(), "{view}");
    assert_eq!(view["layout"], "board", "{view}");
    let manifest = manifest(&vault, "Tasks");
    let assignee = manifest["properties"][1]["id"].clone();
    let written = manifest["views"]
        .as_array()
        .unwrap()
        .iter()
        .find(|candidate| candidate["name"] == "By person")
        .unwrap();
    assert_eq!(
        written["group"],
        json!({"field":{"kind":"property","propertyId":assignee}})
    );
    assert_eq!(view["groupPropertyId"], assignee, "{view}");
    // The view order keeps the board first.
    assert_eq!(manifest["views"][0]["name"], "Board");

    // The revision moved on: the old one is refused and nothing is written.
    let before = fs::read(vault.root.join("Tasks/Tasks.json")).unwrap();
    let stale = vault.tool(
        WRITE,
        "create_database_view",
        json!({"databaseId":"Tasks","name":"Late","layout":"table",
            "expectedRevision":created["revision"]}),
    );
    assert_eq!(stale["error"], "revisionConflict", "{stale}");
    assert_eq!(
        fs::read(vault.root.join("Tasks/Tasks.json")).unwrap(),
        before
    );
}

#[test]
fn create_database_view_refuses_what_cannot_group_or_exist() {
    let vault = vault(false);
    let created = board(&vault, "Tasks");
    let revision = created["revision"].clone();
    for (arguments, code) in [
        (
            json!({"databaseId":"Tasks","name":"V","layout":"board","group":"Session","expectedRevision":revision}),
            "invalidGroup",
        ),
        (
            json!({"databaseId":"Tasks","name":"V","layout":"board","group":"Nope","expectedRevision":revision}),
            "propertyNotFound",
        ),
        (
            json!({"databaseId":"Tasks","name":"V","layout":"calendar","expectedRevision":revision}),
            "invalidArguments",
        ),
        (
            json!({"databaseId":"Tasks","name":"a/b","layout":"table","expectedRevision":revision}),
            "invalidArguments",
        ),
        (
            json!({"databaseId":"Missing","name":"V","layout":"table","expectedRevision":revision}),
            "notFound",
        ),
    ] {
        let refused = vault.tool(WRITE, "create_database_view", arguments.clone());
        assert_eq!(refused["error"], code, "{arguments}: {refused}");
    }
    assert_eq!(
        manifest(&vault, "Tasks")["views"].as_array().unwrap().len(),
        2
    );
}

#[test]
fn a_locked_database_takes_no_view() {
    let vault = vault(false);
    let created = board(&vault, "Tasks");
    let path = vault.root.join("Tasks/Tasks.json");
    let mut manifest: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    manifest["locked"] = json!(true);
    fs::write(&path, serde_json::to_vec_pretty(&manifest).unwrap()).unwrap();
    let revision = vault.tool(None, "read_database", json!({"databaseId":"Tasks"}))["database"]
        ["revision"]
        .clone();
    let refused = vault.tool(
        WRITE,
        "create_database_view",
        json!({"databaseId":"Tasks","name":"V","layout":"table","expectedRevision":revision}),
    );
    assert_eq!(refused["error"], "locked", "{refused} {created}");
}

#[test]
fn options_added_over_mcp_get_distinct_colors() {
    let vault = vault(false);
    let created = vault.tool(
        WRITE,
        "create_database",
        json!({"parent":".","name":"Plain"}),
    );
    let added = vault.tool(
        WRITE,
        "add_database_property",
        json!({"databaseId":created["databaseId"],"name":"Stage","propertyType":"select",
            "options":["A","B","C"],"expectedRevision":created["revision"]}),
    );
    assert!(added.get("error").is_none(), "{added}");
    let manifest = manifest(&vault, "Plain");
    let colors: Vec<_> = manifest["properties"][0]["config"]["options"]
        .as_array()
        .unwrap()
        .iter()
        .map(|option| option["color"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(colors, ["#ef4444", "#f97316", "#f59e0b"]);
}

#[test]
fn db_create_makes_a_board_without_mcp() {
    let vault = vault(false);
    let plain = vault.ok(&["db", "create", ".", "Plain"]);
    assert_eq!(plain["name"], "Plain", "{plain}");
    assert!(manifest(&vault, "Plain")["properties"]
        .as_array()
        .unwrap()
        .is_empty());
    let dry = vault.ok(&[
        "db",
        "create",
        "Projects",
        "Tasks",
        "--kind",
        "task-board",
        "--dry-run",
    ]);
    assert_eq!(dry["dryRun"], true, "{dry}");
    assert!(!vault.root.join("Projects/Tasks").exists());
    let made = vault.ok(&["db", "create", "Projects", "Задачи", "--kind", "task-board"]);
    assert_eq!(made["path"], "Projects/Задачи", "{made}");
    let file: Value =
        serde_json::from_slice(&fs::read(vault.root.join("Projects/Задачи/Задачи.json")).unwrap())
            .unwrap();
    assert_eq!(file["name"], "Задачи");
    assert_eq!(file["views"][0]["layout"], "board");
    let line = String::from_utf8(
        vault
            .run(&[
                "db",
                "create",
                "Projects",
                "Another",
                "--kind",
                "task-board",
            ])
            .stdout,
    )
    .unwrap();
    assert!(line.starts_with("Another\tProjects/Another\t"), "{line}");
    let listed = vault.ok(&["db", "list"]);
    assert_eq!(listed["databases"].as_array().unwrap().len(), 3, "{listed}");
    let rows = vault.ok(&["db", "new", "./Projects/Another", "Work"]);
    assert_eq!(rows["title"], "Work", "{rows}");
}

#[test]
fn db_create_refusals_have_codes_and_leave_nothing() {
    let vault = vault(false);
    vault.ok(&["db", "create", ".", "Tasks", "--kind", "task-board"]);
    let (code, error) = vault.error(&["db", "create", ".", "Tasks"]);
    assert_eq!((code, error.as_str()), (Some(6), "mutationConflict"));
    let (code, error) = vault.error(&["db", "create", "Missing", "X"]);
    assert_eq!((code, error.as_str()), (Some(3), "notFound"));
    let (code, error) = vault.error(&["db", "create", ".", "X", "--kind", "kanban"]);
    assert_eq!((code, error.as_str()), (Some(2), "usage"));
    let (code, error) = vault.error(&["db", "create", ".", "a/b"]);
    assert_eq!((code, error.as_str()), (Some(2), "invalidArguments"));
    for args in [
        ["db", "list", "--kind", "task-board"].as_slice(),
        ["db", "create", ".", "X", "--layout", "board"].as_slice(),
        ["db", "create", ".", "X", "--group", "Status"].as_slice(),
        ["db", "create", "."].as_slice(),
    ] {
        let (code, error) = vault.error(args);
        assert_eq!((code, error.as_str()), (Some(2), "usage"), "{args:?}");
    }
    assert!(!vault.root.join("X").exists() && !vault.root.join("a").exists());
    let said = vault.run(&["db", "create", "Missing", "X"]);
    assert!(!said.status.success());
}

#[test]
fn db_view_add_groups_a_board_and_explains_refusals() {
    let vault = vault(false);
    vault.ok(&["db", "create", ".", "Tasks", "--kind", "task-board"]);
    let dry = vault.ok(&[
        "db",
        "view",
        "add",
        "Tasks",
        "People",
        "--layout",
        "board",
        "--group",
        "Assignee",
        "--dry-run",
    ]);
    assert_eq!(dry["dryRun"], true, "{dry}");
    assert_eq!(
        manifest(&vault, "Tasks")["views"].as_array().unwrap().len(),
        2
    );
    let added = vault.ok(&[
        "db", "view", "add", "Tasks", "People", "--layout", "board", "--group", "assignee",
    ]);
    assert_eq!(added["name"], "People", "{added}");
    let manifest = manifest(&vault, "Tasks");
    assert_eq!(manifest["views"][2]["name"], "People");
    assert_eq!(manifest["views"][2]["layout"], "board");
    assert_eq!(
        manifest["views"][2]["group"]["field"]["propertyId"],
        manifest["properties"][1]["id"]
    );
    let plain = vault.ok(&["db", "view", "add", "Tasks", "Plain table"]);
    assert_eq!(plain["layout"], "table", "{plain}");
    let (code, error) = vault.error(&["db", "view", "add", "Tasks", "X", "--group", "Session"]);
    assert_eq!((code, error.as_str()), (Some(2), "invalidGroup"));
    let (code, error) = vault.error(&["db", "view", "add", "Tasks", "X", "--group", "Nope"]);
    assert_eq!((code, error.as_str()), (Some(3), "propertyNotFound"));
    let (code, error) = vault.error(&["db", "view", "add", "Tasks", "X", "--layout", "calendar"]);
    assert_eq!((code, error.as_str()), (Some(2), "invalidArguments"));
    let (code, error) = vault.error(&["db", "view", "add", "Missing", "X"]);
    assert_eq!((code, error.as_str()), (Some(3), "notFound"));
    let (code, error) = vault.error(&["db", "view", "add", "Tasks", "X", "--kind", "task-board"]);
    assert_eq!((code, error.as_str()), (Some(2), "usage"));
    assert_eq!(manifest_views(&vault), 4);
}

fn manifest_views(vault: &Vault) -> usize {
    manifest(vault, "Tasks")["views"].as_array().unwrap().len()
}

#[test]
fn the_help_and_the_russian_messages_cover_the_new_commands() {
    let vault = vault(false);
    for (args, terms) in [
        (
            &["db", "create", "--help"][..],
            &["db create", "--kind", "task-board"][..],
        ),
        (
            &["db", "view", "add", "--help"][..],
            &["db view add", "--layout", "--group"][..],
        ),
    ] {
        let help = String::from_utf8(vault.run(args).stdout).unwrap();
        for term in terms {
            assert!(help.contains(term), "{term} in {help}");
        }
    }
    vault.ok(&["db", "create", ".", "Tasks", "--kind", "task-board"]);
    let russian = |args: &[&str]| -> String {
        let output = std::process::Command::new(env!("CARGO_BIN_EXE_amby"))
            .env("AMBY_APP_DATA_DIR", &vault.home)
            .env_remove("AMBY_VAULT")
            .env("LANG", "ru_RU.UTF-8")
            .env_remove("AMBY_LANG")
            .env_remove("LC_ALL")
            .env_remove("LC_MESSAGES")
            .arg("--vault")
            .arg(&vault.root)
            .args(args)
            .output()
            .unwrap();
        String::from_utf8(output.stderr).unwrap()
    };
    let said = russian(&["db", "view", "add", "Tasks", "X", "--group", "Session"]);
    assert!(
        !said.contains("The request failed") && !said.contains("Не удалось выполнить запрос"),
        "{said}"
    );
    assert!(said.chars().any(|c| ('а'..='я').contains(&c)), "{said}");
}

#[test]
fn a_desktop_with_the_vault_open_receives_the_additive_requests() {
    let vault = vault(false);
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let mut listener = {
        let _scope = runtime.enter();
        cli_ipc::Listener::bind(&vault.home).unwrap()
    };
    let _lease = amby_core::structural::try_lease(&vault.root).unwrap();
    let mut seen = Vec::new();
    std::thread::scope(|scope| {
        let work =
            scope.spawn(|| vault.json(&["db", "create", ".", "Tasks", "--kind", "task-board"]));
        runtime.block_on(async {
            let mut stream = tokio::time::timeout(Duration::from_secs(20), listener.accept())
                .await
                .expect("the CLI did not ask the desktop")
                .unwrap();
            let request = cli_ipc::read_request(&mut stream).await.unwrap().unwrap();
            seen.push(serde_json::to_value(&request).unwrap());
            let _ = cli_ipc::write_response(&mut stream, Err("mutationConflict".into())).await;
        });
        let (code, reply) = work.join().unwrap();
        assert_eq!(code, Some(6), "{reply}");
    });
    let sent = seen[0].to_string();
    assert!(
        sent.contains("createDatabase") && sent.contains("taskBoard"),
        "{sent}"
    );
    // An empty database sends the request it always sent: no new field.
    let plain = amby_core::vault_tools::Mutation::CreateDatabase {
        parent: ".".into(),
        name: "Plain".into(),
        database_kind: None,
        labels: Default::default(),
    };
    assert_eq!(
        serde_json::to_value(&plain).unwrap(),
        json!({"kind":"createDatabase","parent":".","name":"Plain"})
    );
}
