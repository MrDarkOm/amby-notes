use serde_json::Value;

use super::*;
use crate::database::rows::{create_database_row, CreateDatabaseRowRequest, DatabaseRowTemplate};

fn request(vault: &Path, name: &str) -> CreateDatabaseRequest {
    CreateDatabaseRequest {
        expected_generation: 1,
        mode: DatabaseCreateMode::Standalone,
        parent_path: Some(vault.to_string_lossy().to_string()),
        note_path: None,
        name: name.to_owned(),
    }
}

fn labels(pairs: &[(&str, &str)]) -> KindLabels {
    pairs
        .iter()
        .map(|(key, value)| ((*key).to_owned(), (*value).to_owned()))
        .collect()
}

fn board(vault: &Path, name: &str, labels: &KindLabels) -> Result<CreatedDatabase, String> {
    create_database_of_kind(
        vault,
        &SelfWriteTracker::new(),
        &request(vault, name),
        DatabaseKind::TaskBoard,
        labels,
    )
    .map_err(String::from)
}

fn manifest_json(created: &CreatedDatabase) -> Value {
    serde_json::from_slice(&fs::read(&created.manifest_path).unwrap()).unwrap()
}

fn property<'a>(manifest: &'a Value, name: &str) -> &'a Value {
    manifest["properties"]
        .as_array()
        .unwrap()
        .iter()
        .find(|property| property["name"] == name)
        .unwrap_or_else(|| panic!("no property {name}"))
}

fn option_names(property: &Value) -> Vec<String> {
    property["config"]["options"]
        .as_array()
        .unwrap()
        .iter()
        .map(|option| option["name"].as_str().unwrap().to_owned())
        .collect()
}

#[test]
fn the_empty_kind_is_exactly_what_create_database_writes() {
    let vault = temp_vault();
    let ids = PlannedDatabaseIds::generate();
    let plain = create_database_with_ids(
        &vault,
        &SelfWriteTracker::new(),
        &request(&vault, "Plain"),
        Some(&ids),
        &NewDatabaseExtras::default(),
    )
    .unwrap();
    let kind = create_database_of_kind_with_ids(
        &vault,
        &SelfWriteTracker::new(),
        &request(&vault, "Kind"),
        DatabaseKind::Empty,
        &KindLabels::new(),
        &PlannedDatabaseIds {
            database_id: ids.database_id.clone(),
            view_id: ids.view_id.clone(),
        },
    )
    .unwrap();
    let plain = fs::read_to_string(&plain.manifest_path).unwrap();
    let kind = fs::read_to_string(&kind.manifest_path).unwrap();
    assert_eq!(plain.replace("Plain", "Kind"), kind);
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn the_task_board_is_one_valid_manifest_with_the_planned_schema() {
    let vault = temp_vault();
    let created = board(&vault, "Tasks", &KindLabels::new()).unwrap();
    let bytes = fs::read(&created.manifest_path).unwrap();
    let parsed = parse_manifest(&bytes).unwrap();
    assert!(validate_manifest(&parsed.value).errors.is_empty());
    assert_eq!(created.manifest_revision, raw_revision(&bytes));
    let manifest = manifest_json(&created);
    assert_eq!(manifest["formatVersion"], 2);

    let names: Vec<_> = manifest["properties"]
        .as_array()
        .unwrap()
        .iter()
        .map(|property| property["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        names,
        [
            "Status",
            "Assignee",
            "Labels",
            "Depends on",
            "Blocks",
            "Session"
        ]
    );
    let status = property(&manifest, "Status");
    assert_eq!(status["type"], "status");
    assert_eq!(
        option_names(status),
        ["To Do", "In Progress", "Review", "Done"]
    );
    let groups: Vec<_> = status["config"]["options"]
        .as_array()
        .unwrap()
        .iter()
        .map(|option| option["group"].as_str().unwrap())
        .collect();
    assert_eq!(groups, ["notStarted", "inProgress", "inProgress", "done"]);
    let todo_id = status["config"]["options"][0]["id"].as_str().unwrap();
    assert_eq!(
        status["config"]["defaultOptionIds"],
        serde_json::json!([todo_id])
    );

    let assignee = property(&manifest, "Assignee");
    assert_eq!(assignee["type"], "select");
    assert_eq!(option_names(assignee), ["Agent", "Owner"]);
    let labels = property(&manifest, "Labels");
    assert_eq!(labels["type"], "multiSelect");
    assert!(option_names(labels).is_empty());
    assert_eq!(property(&manifest, "Session")["type"], "text");

    let depends = property(&manifest, "Depends on");
    let blocks = property(&manifest, "Blocks");
    assert_eq!(depends["type"], "relation");
    assert_eq!(
        depends["config"]["targetDatabaseId"],
        manifest["databaseId"]
    );
    assert_eq!(blocks["config"]["targetDatabaseId"], manifest["databaseId"]);
    assert_eq!(depends["config"]["inversePropertyId"], blocks["id"]);
    assert_eq!(blocks["config"]["inversePropertyId"], depends["id"]);
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn option_colors_are_distinct_inside_each_property() {
    let vault = temp_vault();
    let created = board(&vault, "Tasks", &KindLabels::new()).unwrap();
    let manifest = manifest_json(&created);
    for name in ["Status", "Assignee"] {
        let colors: Vec<_> = property(&manifest, name)["config"]["options"]
            .as_array()
            .unwrap()
            .iter()
            .map(|option| option["color"].as_str().unwrap().to_owned())
            .collect();
        let mut unique = colors.clone();
        unique.sort();
        unique.dedup();
        assert_eq!(unique.len(), colors.len(), "{name}: {colors:?}");
        if name == "Assignee" {
            assert!(colors.iter().all(|color| color != "#94a3b8"), "{colors:?}");
        }
    }
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn the_status_colors_carry_meaning_and_assignee_follows_the_rotation() {
    let vault = temp_vault();
    let created = board(&vault, "Tasks", &KindLabels::new()).unwrap();
    let manifest = manifest_json(&created);
    let colors = |name: &str| -> Vec<String> {
        property(&manifest, name)["config"]["options"]
            .as_array()
            .unwrap()
            .iter()
            .map(|option| option["color"].as_str().unwrap().to_owned())
            .collect()
    };
    assert_eq!(
        colors("Status"),
        ["#94a3b8", "#3b82f6", "#f59e0b", "#22c55e"]
    );
    assert_eq!(colors("Assignee"), ["#ef4444", "#f97316"]);
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn the_board_view_is_first_default_and_really_groups_by_status() {
    let vault = temp_vault();
    let created = board(&vault, "Tasks", &KindLabels::new()).unwrap();
    let manifest = manifest_json(&created);
    let views = manifest["views"].as_array().unwrap();
    assert_eq!(views.len(), 2);
    assert_eq!(views[0]["name"], "Board");
    assert_eq!(views[0]["layout"], "board");
    assert_eq!(views[1]["name"], "Table");
    assert_eq!(views[1]["layout"], "table");
    assert_eq!(
        manifest["viewOrder"],
        serde_json::json!([views[0]["viewId"], views[1]["viewId"]])
    );
    assert_eq!(manifest["defaultViewId"], views[0]["viewId"]);
    assert_eq!(created.view_id, views[0]["viewId"].as_str().unwrap());

    // The same shape the app writes after a column property is picked.
    let status_id = property(&manifest, "Status")["id"].clone();
    assert_eq!(
        views[0]["group"],
        serde_json::json!({"field": {"kind": "property", "propertyId": status_id}})
    );
    // Cards show who and what; the dependency and session fields stay on the table.
    let hidden: Vec<_> = views[0]["fields"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|field| field["visible"] == false)
        .map(|field| field["field"]["propertyId"].clone())
        .collect();
    let id = |name: &str| property(&manifest, name)["id"].clone();
    assert_eq!(hidden, [id("Depends on"), id("Blocks"), id("Session")]);
    assert!(views[1]["fields"]
        .as_array()
        .unwrap()
        .iter()
        .all(|field| field["visible"] == true));
    assert!(views[1]["group"].is_null());
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn the_default_template_has_the_task_headings_and_a_checklist() {
    let vault = temp_vault();
    let created = board(&vault, "Tasks", &KindLabels::new()).unwrap();
    let manifest = manifest_json(&created);
    let template = &manifest["templates"][0];
    assert_eq!(
        manifest["templateOrder"],
        serde_json::json!([template["templateId"]])
    );
    assert_eq!(manifest["defaultTemplateId"], template["templateId"]);
    assert_eq!(template["name"], "Task");
    assert_eq!(
        template["body"],
        "## Description\n\n## Acceptance criteria\n\n- [ ] What must be true when this is done\n\n## Notes\n\n"
    );
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn the_checklist_item_has_text_the_editor_reads_as_a_task() {
    let vault = temp_vault();
    let created = board(
        &vault,
        "Custom",
        &labels(&[("item:criterion", "  Ready to ship ")]),
    )
    .unwrap();
    let manifest = manifest_json(&created);
    let body = manifest["templates"][0]["body"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(body.contains("\n- [ ] Ready to ship\n"), "{body}");
    // Exactly one item, and no item without text.
    assert_eq!(body.matches("- [ ]").count(), 1, "{body}");
    assert!(
        !body.lines().any(|line| line.trim_end() == "- [ ]"),
        "{body}"
    );
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn a_new_row_starts_with_to_do_and_the_default_template_adds_the_headings() {
    let vault = temp_vault();
    let created = board(&vault, "Tasks", &KindLabels::new()).unwrap();
    let watcher = SelfWriteTracker::new();
    let row = |title: &str, template| {
        let row = create_database_row(
            &vault,
            &watcher,
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: created.database_id.clone(),
                title: title.to_owned(),
                template,

                lane: None,
            },
        )
        .unwrap();
        fs::read_to_string(row.note_path).unwrap()
    };
    let plain = row("Plain", DatabaseRowTemplate::Empty);
    assert!(plain.contains("Status: To Do"), "{plain}");
    assert!(!plain.contains("## Description"));
    let templated = row("Templated", DatabaseRowTemplate::Default);
    assert!(templated.contains("Status: To Do"), "{templated}");
    assert!(
        templated.contains("## Acceptance criteria\n\n- [ ] What must be true when this is done\n"),
        "{templated}"
    );
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn labels_in_another_language_name_everything_including_cyrillic() {
    let vault = temp_vault();
    let all = labels(&[
        ("property:status", "Статус"),
        ("status:todo", "К выполнению"),
        ("status:inProgress", "В работе"),
        ("status:review", "На проверке"),
        ("status:done", "Готово"),
        ("property:assignee", "Исполнитель"),
        ("assignee:agent", "Агент"),
        ("assignee:owner", "Владелец"),
        ("property:labels", "Метки"),
        ("property:dependsOn", "Зависит от"),
        ("property:blocks", "Блокирует"),
        ("property:session", "Сессия"),
        ("view:board", "Доска"),
        ("view:table", "Таблица"),
        ("template:task", "Задача"),
        ("heading:description", "Описание"),
        ("heading:criteria", "Критерии приёмки"),
        ("heading:notes", "Заметки"),
        ("item:criterion", "Что должно быть готово"),
    ]);
    let created = board(&vault, "Задачи", &all).unwrap();
    let manifest = manifest_json(&created);
    assert_eq!(manifest["name"], "Задачи");
    assert_eq!(
        option_names(property(&manifest, "Статус")),
        ["К выполнению", "В работе", "На проверке", "Готово"]
    );
    assert_eq!(manifest["views"][0]["name"], "Доска");
    assert!(manifest["templates"][0]["body"]
        .as_str()
        .unwrap()
        .starts_with("## Описание\n\n## Критерии приёмки\n\n- [ ] Что должно быть готово\n"));
    let parsed = parse_manifest(&fs::read(&created.manifest_path).unwrap()).unwrap();
    assert!(validate_manifest(&parsed.value).errors.is_empty());
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn a_partial_label_set_falls_back_to_the_english_defaults() {
    let vault = temp_vault();
    let created = board(&vault, "Tasks", &labels(&[("property:status", "Stage")])).unwrap();
    let manifest = manifest_json(&created);
    assert_eq!(property(&manifest, "Stage")["type"], "status");
    assert_eq!(property(&manifest, "Assignee")["type"], "select");
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn bad_labels_are_refused_and_nothing_is_created() {
    let long = "x".repeat(101);
    let cases: Vec<(KindLabels, &str)> = vec![
        (labels(&[("property:status", "  ")]), "empty"),
        (labels(&[("property:status", long.as_str())]), "too long"),
        (
            labels(&[("property:status", "Sta\ntus")]),
            "control character",
        ),
        (
            labels(&[("property:status", "amby-status")]),
            "reserved header key",
        ),
        (
            labels(&[("property:labels", "assignee")]),
            "duplicate property name",
        ),
        (
            labels(&[
                ("property:labels", "ЗАВИСИТ ОТ"),
                ("property:dependsOn", "зависит от"),
            ]),
            "duplicate Cyrillic",
        ),
        (labels(&[("status:todo", "Done")]), "duplicate option"),
        (labels(&[("assignee:agent", "owner")]), "duplicate option"),
        (labels(&[("view:table", "board")]), "duplicate view"),
        (labels(&[("property:unknown", "x")]), "unknown key"),
        (
            labels(&[("heading:notes", "Notes\n# x")]),
            "heading injection",
        ),
        (
            labels(&[("item:criterion", "Done\n## x")]),
            "checklist item injection",
        ),
        (labels(&[("item:criterion", "  ")]), "empty checklist item"),
        (
            labels(&[("item:criterion", &"x".repeat(101))]),
            "too long checklist item",
        ),
    ];
    for (labels, why) in cases {
        let vault = temp_vault();
        let result = board(&vault, "Tasks", &labels);
        assert!(result.is_err(), "{why}: expected a refusal");
        if why.starts_with("no safe header key") {
            let error = result.unwrap_err();
            assert!(error.contains("not a usable header key"), "{why}: {error}");
        }
        assert!(!vault.join("Tasks").exists(), "{why}: left a folder behind");
        let _ = fs::remove_dir_all(vault);
    }
}

#[test]
fn an_occupied_path_is_refused_and_left_as_it_was() {
    let vault = temp_vault();
    let first = board(&vault, "Tasks", &KindLabels::new()).unwrap();
    let before = fs::read(&first.manifest_path).unwrap();
    let error = board(&vault, "Tasks", &KindLabels::new()).unwrap_err();
    assert!(error.contains("already exists"), "{error}");
    assert_eq!(fs::read(&first.manifest_path).unwrap(), before);
    let entries = fs::read_dir(vault.join("Tasks")).unwrap().count();
    assert_eq!(entries, 1);
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn a_manifest_that_cannot_be_built_leaves_no_folder() {
    let vault = temp_vault();
    let result = create_database_with_ids(
        &vault,
        &SelfWriteTracker::new(),
        &request(&vault, "Huge"),
        None,
        &NewDatabaseExtras {
            template: Some(json!({"body": "x".repeat(6 * 1024 * 1024)})),
            ..NewDatabaseExtras::default()
        },
    );
    assert!(result.is_err());
    assert!(!vault.join("Huge").exists());
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn a_board_is_refused_for_an_attached_database() {
    let vault = temp_vault();
    let note = vault.join("Note.md");
    fs::write(&note, "text\n").unwrap();
    let result = create_database_of_kind(
        &vault,
        &SelfWriteTracker::new(),
        &CreateDatabaseRequest {
            expected_generation: 1,
            mode: DatabaseCreateMode::Attached,
            parent_path: None,
            note_path: Some(note.to_string_lossy().to_string()),
            name: "Note".to_owned(),
        },
        DatabaseKind::TaskBoard,
        &KindLabels::new(),
    );
    assert!(result.is_err());
    assert_eq!(fs::read_to_string(&note).unwrap(), "text\n");
    assert!(!vault.join("Note").exists());
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn next_option_color_follows_the_rule_of_the_option_editor() {
    assert_eq!(next_option_color(&[]), "#ef4444");
    assert_eq!(next_option_color(&["#ef4444"]), "#f97316");
    assert_eq!(next_option_color(&["#EF4444", "#f97316"]), "#f59e0b");
    // Every color taken once: gray is used only then.
    let all: Vec<&str> = OPTION_PALETTE[1..].to_vec();
    assert_eq!(next_option_color(&all), "#94a3b8");
    let mut twice: Vec<&str> = OPTION_PALETTE.to_vec();
    twice.extend(&OPTION_PALETTE[1..]);
    // Gray is least used (once), so it wins over a color used twice.
    assert_eq!(next_option_color(&twice), "#94a3b8");
    assert_eq!(next_option_color(&["#123456"]), "#ef4444");
}

/// `DATABASE_OPTION_COLORS` is what the option editor offers; the core rule must use the same list.
#[test]
fn the_palette_equals_the_one_of_the_interface() {
    let source = fs::read_to_string(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src/themes/palettes.ts"),
    )
    .unwrap();
    let start = source.find("export const DATABASE_OPTION_COLORS").unwrap();
    let block = &source[start..source[start..].find("] as const").unwrap() + start];
    let hexes: Vec<_> = block
        .split("hex: \"")
        .skip(1)
        .map(|rest| rest.split('"').next().unwrap().to_owned())
        .collect();
    assert_eq!(hexes, OPTION_PALETTE);
}

#[test]
fn options_added_to_a_property_get_distinct_colors() {
    let vault = temp_vault();
    let watcher = SelfWriteTracker::new();
    let created = create_database(&vault, &watcher, &request(&vault, "Plain")).unwrap();
    let added = create_database_property(
        &vault,
        &watcher,
        &CreateDatabasePropertyRequest {
            database_id: created.database_id.clone(),
            expected_manifest_revision: created.manifest_revision.clone(),
            name: "Stage".to_owned(),
            property_type: "status".to_owned(),
            options: vec!["A".into(), "B".into(), "C".into()],
            ..Default::default()
        },
    )
    .unwrap();
    let manifest: Value =
        serde_json::from_slice(&fs::read(&created.manifest_path).unwrap()).unwrap();
    let stage = property(&manifest, "Stage");
    let colors: Vec<_> = stage["config"]["options"]
        .as_array()
        .unwrap()
        .iter()
        .map(|option| option["color"].as_str().unwrap())
        .collect();
    assert_eq!(colors, ["#ef4444", "#f97316", "#f59e0b"]);
    assert_eq!(added.property_type, "status");
    let _ = fs::remove_dir_all(vault);
}
