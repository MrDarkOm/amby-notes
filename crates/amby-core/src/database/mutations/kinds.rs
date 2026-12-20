//! Ready-made databases ("kinds"): one builder for what a new database starts with.
//!
//! `Empty` is exactly what [`create_database`] writes. `TaskBoard` is a manifest built whole in
//! memory (properties, relation, views, template), checked by the validators and published with
//! the same no-replace creation, so a failure leaves nothing behind. The names come from the
//! caller (the interface language); the English ones here are for callers without a language.

use crate::database::failure::{FailureReason, Refusal};
use std::collections::BTreeMap;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::*;
use crate::database::format::{
    is_reserved_system_key, parse_manifest, DatabaseManifest, PropertyDefinition,
};
use crate::database::validation::validate_manifest;
use crate::self_write::SelfWriteTracker;

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum DatabaseKind {
    #[default]
    Empty,
    TaskBoard,
}

/// Names by key (`property:status`, `status:todo`, ...); see [`kind_label_keys`].
pub type KindLabels = BTreeMap<String, String>;

/// A standalone database of a kind, from the desktop.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CreateDatabaseOfKindRequest {
    pub expected_generation: u64,
    pub parent_path: String,
    pub name: String,
    pub kind: DatabaseKind,
    #[serde(default)]
    pub labels: KindLabels,
}

/// What the option editor offers (`DATABASE_OPTION_COLORS` in `src/themes/palettes.ts`; a test
/// keeps the two equal). The first is the neutral gray.
pub const OPTION_PALETTE: [&str; 9] = [
    "#94a3b8", "#ef4444", "#f97316", "#f59e0b", "#22c55e", "#14b8a6", "#3b82f6", "#8b5cf6",
    "#ec4899",
];

/// The color a new option gets: the least used one, so neighbours differ; gray only when every
/// other color is used at least as often (`nextOptionColor` of the option editor).
pub fn next_option_color(existing: &[&str]) -> &'static str {
    let used = |hex: &str| {
        existing
            .iter()
            .filter(|color| color.eq_ignore_ascii_case(hex))
            .count()
    };
    let order = OPTION_PALETTE[1..].iter().chain(&OPTION_PALETTE[..1]);
    let mut best = OPTION_PALETTE[1];
    for color in order {
        if used(color) < used(best) {
            best = color;
        }
    }
    best
}

const TASK_BOARD_LABELS: [(&str, &str); 19] = [
    ("property:status", "Status"),
    ("status:todo", "To Do"),
    ("status:inProgress", "In Progress"),
    ("status:review", "Review"),
    ("status:done", "Done"),
    ("property:assignee", "Assignee"),
    ("assignee:agent", "Agent"),
    ("assignee:owner", "Owner"),
    ("property:labels", "Labels"),
    ("property:dependsOn", "Depends on"),
    ("property:blocks", "Blocks"),
    ("property:session", "Session"),
    ("view:board", "Board"),
    ("view:table", "Table"),
    ("template:task", "Task"),
    ("heading:description", "Description"),
    ("heading:criteria", "Acceptance criteria"),
    ("heading:notes", "Notes"),
    ("item:criterion", "What must be true when this is done"),
];

/// The localized names of the task board's session property. A test compares
/// these names with the locale dictionaries. The agent guide matches them case-insensitively.
pub const SESSION_LABELS: [&str; 12] = [
    "Session",
    "Сессия",
    "Sitzung",
    "Sesión",
    "Sessione",
    "Sesja",
    "Sessão",
    "Oturum",
    "Сеанс",
    "セッション",
    "会话",
    "세션",
];

/// The keys a kind takes names for, in the order of its schema.
pub fn kind_label_keys(kind: DatabaseKind) -> Vec<&'static str> {
    match kind {
        DatabaseKind::Empty => Vec::new(),
        DatabaseKind::TaskBoard => TASK_BOARD_LABELS.iter().map(|(key, _)| *key).collect(),
    }
}

/// The English name behind a label key.
pub fn default_kind_label(key: &str) -> Option<&'static str> {
    TASK_BOARD_LABELS
        .iter()
        .find(|(candidate, _)| *candidate == key)
        .map(|(_, name)| *name)
}

/// To Do, In Progress, Review, Done.
const STATUS_COLORS: [&str; 4] = ["#94a3b8", "#3b82f6", "#f59e0b", "#22c55e"];

const MAX_LABEL_CHARS: usize = 100;

fn invalid_label(key: &str, reason: &str) -> Refusal {
    Refusal::new(
        FailureReason::InvalidName,
        format!("Label name is invalid: {key} ({reason})"),
    )
}

/// The name for `key`: the caller's, else the English one. Names are plain one-line text.
fn label(labels: &KindLabels, key: &str) -> Result<String, Refusal> {
    let name = labels
        .get(key)
        .map(String::as_str)
        .or_else(|| default_kind_label(key))
        .ok_or_else(|| invalid_label(key, "unknown"))?
        .trim();
    if name.is_empty() {
        return Err(invalid_label(key, "empty"));
    }
    if name.chars().count() > MAX_LABEL_CHARS {
        return Err(invalid_label(key, "too long"));
    }
    if name.chars().any(char::is_control) {
        return Err(invalid_label(key, "control character"));
    }
    Ok(name.to_owned())
}

/// Names that must differ inside one list, in any case and script.
fn ensure_distinct(key: &str, names: &[&str]) -> Result<(), Refusal> {
    for (index, name) in names.iter().enumerate() {
        let lower = name.to_lowercase();
        if names[..index]
            .iter()
            .any(|seen| seen.to_lowercase() == lower)
        {
            return Err(invalid_label(key, "duplicate"));
        }
    }
    Ok(())
}

pub fn create_database_of_kind(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &CreateDatabaseRequest,
    kind: DatabaseKind,
    labels: &KindLabels,
) -> Result<CreatedDatabase, Refusal> {
    create_database_of_kind_with_ids(
        vault,
        watcher,
        request,
        kind,
        labels,
        &PlannedDatabaseIds::generate(),
    )
}

/// What [`create_database_of_kind`] would write, checked as it would be and written nowhere: the
/// names of the properties, views and templates.
pub fn preview_database_of_kind(
    vault: &Path,
    request: &CreateDatabaseRequest,
    kind: DatabaseKind,
    labels: &KindLabels,
) -> Result<Value, Refusal> {
    let planned = PlannedDatabaseIds::generate();
    let extras = match kind {
        DatabaseKind::Empty => NewDatabaseExtras::default(),
        DatabaseKind::TaskBoard => {
            if request.mode != DatabaseCreateMode::Standalone {
                return Err(Refusal::new(
                    FailureReason::InvalidConfig,
                    "Unsupported database kind for an attached database",
                ));
            }
            task_board_extras(vault, request.name.trim(), &planned, labels)?
        }
    };
    let name = request.name.trim();
    let bytes = new_database_manifest_bytes(name, "standalone", &planned, &extras)?;
    let parsed = parse_manifest(&bytes)?;
    if !validate_manifest(&parsed.value).errors.is_empty() {
        return Err(Refusal::new(
            FailureReason::InvalidConfig,
            "The database kind would make the manifest invalid",
        ));
    }
    let list = |values: Vec<Option<&str>>| -> Vec<String> {
        values.into_iter().flatten().map(str::to_owned).collect()
    };
    Ok(json!({
        "properties": list(parsed.value.properties.iter().map(|p| p.name()).collect()),
        "views": parsed.value.views.iter().map(|view| view.name.clone()).collect::<Vec<_>>(),
        "templates": parsed.value.templates().unwrap_or_default().iter().map(|t| t.name.clone()).collect::<Vec<_>>(),
    }))
}

pub(crate) fn create_database_of_kind_with_ids(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &CreateDatabaseRequest,
    kind: DatabaseKind,
    labels: &KindLabels,
    planned: &PlannedDatabaseIds,
) -> Result<CreatedDatabase, Refusal> {
    match kind {
        DatabaseKind::Empty => create_database_with_ids(
            vault,
            watcher,
            request,
            Some(planned),
            &NewDatabaseExtras::default(),
        ),
        DatabaseKind::TaskBoard => {
            if request.mode != DatabaseCreateMode::Standalone {
                return Err(Refusal::new(
                    FailureReason::InvalidConfig,
                    "Unsupported database kind for an attached database",
                ));
            }
            let name = request.name.trim();
            let extras = task_board_extras(vault, name, planned, labels)?;
            // The whole manifest is checked as the database layer will read it, before anything
            // is written.
            let bytes = new_database_manifest_bytes(name, "standalone", planned, &extras)?;
            let parsed = parse_manifest(&bytes)?;
            if !validate_manifest(&parsed.value).errors.is_empty() {
                return Err(Refusal::new(
                    FailureReason::InvalidConfig,
                    "The database kind would make the manifest invalid",
                ));
            }
            create_database_with_ids(vault, watcher, request, Some(planned), &extras)
        }
    }
}

/// A property whose header key is no safe key can never be written: refuse its name now, not
/// when its first value is set (the same rule `amby db set` applies).
fn ensure_writable(name: &str, definition: &PropertyDefinition) -> Result<(), Refusal> {
    match definition.frontmatter_key() {
        Some(key) if crate::frontmatter::is_safe_binding_key(key) => Ok(()),
        _ => Err(invalid_label(name, "not a usable header key")),
    }
}

/// Adds one property the way `create_database_property` makes it, and returns its definition.
struct Schema<'a> {
    vault: &'a Path,
    database_id: String,
    manifest: DatabaseManifest,
    properties: Vec<Value>,
}

impl Schema<'_> {
    fn add(
        &mut self,
        property_type: &str,
        name: &str,
        options: &[&str],
        two_way: bool,
    ) -> Result<Value, Refusal> {
        if is_reserved_system_key(name) {
            return Err(invalid_label(name, "reserved header key"));
        }
        if property_type == "relation" {
            ensure_relation_name_available(&self.manifest, name)?;
        }
        let request = CreateDatabasePropertyRequest {
            database_id: self.database_id.clone(),
            property_type: property_type.to_owned(),
            options: options.iter().map(|option| (*option).to_owned()).collect(),
            relation_two_way: Some(two_way),
            ..Default::default()
        };
        let (definition, _, _) = build_new_property(
            self.vault,
            &self.manifest,
            &request,
            name,
            two_way,
            None,
            &[],
            true,
        )?;
        ensure_writable(name, &definition)?;
        let value = serde_json::to_value(&definition).map_err(|error| error.to_string())?;
        self.manifest.properties.push(definition);
        Ok(value)
    }

    /// Records a definition built by hand (the other side of a relation).
    fn push(&mut self, value: Value) -> Result<(), Refusal> {
        let definition =
            serde_json::from_value(value.clone()).map_err(|error| error.to_string())?;
        self.manifest.properties.push(definition);
        self.properties.push(value);
        Ok(())
    }
}

fn task_board_extras(
    vault: &Path,
    name: &str,
    ids: &PlannedDatabaseIds,
    labels: &KindLabels,
) -> Result<NewDatabaseExtras, Refusal> {
    let allowed = kind_label_keys(DatabaseKind::TaskBoard);
    if let Some(key) = labels.keys().find(|key| !allowed.contains(&key.as_str())) {
        return Err(invalid_label(key, "unknown"));
    }
    let text = |key: &str| label(labels, key);
    let (status, todo, in_progress, review, done) = (
        text("property:status")?,
        text("status:todo")?,
        text("status:inProgress")?,
        text("status:review")?,
        text("status:done")?,
    );
    let (assignee, agent, owner) = (
        text("property:assignee")?,
        text("assignee:agent")?,
        text("assignee:owner")?,
    );
    let (tags, depends, blocks, session) = (
        text("property:labels")?,
        text("property:dependsOn")?,
        text("property:blocks")?,
        text("property:session")?,
    );
    let (board_view, table_view, template_name) = (
        text("view:board")?,
        text("view:table")?,
        text("template:task")?,
    );
    let (h_description, h_criteria, h_notes, criterion) = (
        text("heading:description")?,
        text("heading:criteria")?,
        text("heading:notes")?,
        text("item:criterion")?,
    );
    ensure_distinct(
        "property",
        &[&status, &assignee, &tags, &depends, &blocks, &session],
    )?;
    ensure_distinct("status", &[&todo, &in_progress, &review, &done])?;
    ensure_distinct("assignee", &[&agent, &owner])?;
    ensure_distinct("view", &[&board_view, &table_view])?;

    let base = new_database_manifest_bytes(name, "standalone", ids, &NewDatabaseExtras::default())?;
    let mut schema = Schema {
        vault,
        database_id: ids.database_id.clone(),
        manifest: parse_manifest(&base)?.value,
        properties: Vec::new(),
    };

    // The first option is the default of every new row (To Do); with four options the groups the
    // property builder gives are not started, started, started, done.
    let mut status_property = schema.add(
        "status",
        &status,
        &[&todo, &in_progress, &review, &done],
        false,
    )?;
    let status_id = status_property["id"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    // Status colors carry meaning (not started gray, started blue and amber, done green), so
    // they are not the rotation that tells apart the options of other properties.
    for (option, color) in status_property["config"]["options"]
        .as_array_mut()
        .into_iter()
        .flatten()
        .zip(STATUS_COLORS)
    {
        option["color"] = json!(color);
    }
    let todo_id = status_property["config"]["options"][0]["id"].clone();
    status_property["config"]["defaultOptionIds"] = json!([todo_id]);
    schema.properties.push(status_property);
    let property = schema.add("select", &assignee, &[&agent, &owner], false)?;
    schema.properties.push(property);
    let property = schema.add("multiSelect", &tags, &[], false)?;
    schema.properties.push(property);

    // One relation of the database to itself, with its reverse side.
    let depends_property = schema.add("relation", &depends, &[], true)?;
    let depends_id = depends_property["id"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    let blocks_id = depends_property["config"]["inversePropertyId"].clone();
    schema.properties.push(depends_property);
    ensure_relation_name_available(&schema.manifest, &blocks)?;
    if is_reserved_system_key(&blocks) {
        return Err(invalid_label(&blocks, "reserved header key"));
    }
    let blocks_property = json!({
        "type": "relation",
        "id": blocks_id,
        "name": blocks,
        "pageVisibility": "alwaysShow",
        "yamlBinding": null,
        "config": {
            "targetDatabaseId": ids.database_id,
            "maxItems": null,
            "inversePropertyId": depends_id,
        },
    });
    schema.push(blocks_property)?;
    let session_property = schema.add("text", &session, &[], false)?;
    let session_id = session_property["id"].clone();
    schema.properties.push(session_property);

    // Cards show who and what; the links and the session stay on the table.
    let hidden_on_cards = [json!(depends_id), blocks_id, session_id].map(|id| {
        json!({"field": {"kind": "property", "propertyId": id}, "visible": false, "width": null, "frozen": false})
    });

    // The columns come from Status, as the app writes a view after a column property is picked.
    let mut board = default_table_view(ids);
    board["name"] = json!(board_view);
    board["layout"] = json!("board");
    board["group"] = json!({"field": {"kind": "property", "propertyId": status_id}});
    if let Some(fields) = board["fields"].as_array_mut() {
        fields.extend(hidden_on_cards);
    }
    let table_ids = PlannedDatabaseIds {
        database_id: ids.database_id.clone(),
        view_id: ulid::Ulid::generate().to_string(),
    };
    let mut table = default_table_view(&table_ids);
    table["name"] = json!(table_view);

    let template_id = ulid::Ulid::generate().to_string();
    let template = json!({
        "format": "amby-database-template",
        "formatVersion": 1,
        "databaseId": ids.database_id,
        "templateId": template_id,
        "name": template_name,
        "body": format!("## {h_description}\n\n## {h_criteria}\n\n- [ ] {criterion}\n\n## {h_notes}\n\n"),
        "values": {},
    });

    Ok(NewDatabaseExtras {
        layout_version: 2,
        template: Some(template),
        properties: schema.properties,
        view: Some(board),
        icon: None,
        template_id: Some(template_id),
        extra_views: vec![table],
    })
}
