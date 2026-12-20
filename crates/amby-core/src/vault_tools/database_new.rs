//! A new database row with its values, for the CLI (`amby db new`): the database, the properties,
//! the options and the template are found by name, every value is checked before anything is
//! written, and the note is published once, values included (docs/cli.md, "Databases").

use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::database::{refusal_error, writable_database};
use super::database_values::{
    self as values, convert, convert_for_write, find_database, find_property, is_scalar, names,
    options, stored, Found,
};
use super::{allowed, relative, Published};
use crate::database::discovery::DiscoveredDatabase;
use crate::database::format::{parse_manifest, raw_revision, PropertyDefinition};
use crate::database::rows::{
    plan_database_row, publish_database_row, CreateDatabaseRowRequest, DatabaseRowTemplate,
    Overrides,
};
use crate::frontmatter::split_frontmatter_envelope;
use crate::note_outline::first_matching_heading;
use crate::note_section_edit::{self, SectionEdit};
use crate::self_write::SelfWriteTracker;

include!(concat!(env!("OUT_DIR"), "/task_description_headings.rs"));

/// A new row with its values. `createDatabaseRow` (the MCP tool) stays as it was: an empty row, the
/// database's default options and no check of the title.
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewRow {
    /// The database by ID, name or folder.
    pub database_id: String,
    pub title: String,
    /// Plain values by property name or ID. A multi-select takes several entries; an empty
    /// value (`null`) is an empty cell, also where the property has a default.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub values: Vec<NewValue>,
    /// A database template by name; the database's default template when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub template: Option<String>,
    /// Markdown for the template's Description section or the entire note body.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Refuse a title the database already has (trimmed, in any case and script).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub unique: bool,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewValue {
    pub property: String,
    pub value: Value,
}

/// A refusal: its code and what it leaves to choose from.
struct Refusal {
    code: &'static str,
    detail: Map<String, Value>,
}

impl From<&'static str> for Refusal {
    fn from(code: &'static str) -> Self {
        Self {
            code,
            detail: Map::new(),
        }
    }
}

impl Refusal {
    fn with(code: &'static str, detail: Value) -> Self {
        Self {
            code,
            detail: match detail {
                Value::Object(detail) => detail,
                _ => Map::new(),
            },
        }
    }
}

struct Plan {
    database: DiscoveredDatabase,
    properties: Vec<PropertyDefinition>,
    request: CreateDatabaseRowRequest,
    initial: Overrides,
}

fn same(left: &str, right: &str) -> bool {
    left.trim().to_lowercase() == right.trim().to_lowercase()
}

/// The ID of the template `name` stands for: the exact name first, then any case.
fn template(database: &DiscoveredDatabase, name: &str) -> Result<DatabaseRowTemplate, Refusal> {
    let bytes = std::fs::read(&database.manifest_path).map_err(|_| "unavailable")?;
    let manifest = parse_manifest(&bytes).map_err(|_| "invalidDatabase")?;
    let all = manifest.value.templates().map_err(|_| "invalidDatabase")?;
    // Only the templates in the order are offered, as the app does.
    let listed: Vec<_> = manifest
        .value
        .template_order
        .iter()
        .filter_map(|id| all.iter().find(|template| template.template_id == *id))
        .collect();
    let every = || json!({"templates": listed.iter().map(|t| t.name.as_str()).collect::<Vec<_>>()});
    for exact in [true, false] {
        let found: Vec<_> = listed
            .iter()
            .filter(|template| {
                if exact {
                    template.name == name
                } else {
                    same(&template.name, name)
                }
            })
            .collect();
        match found.as_slice() {
            [] => {}
            [one] => {
                return Ok(DatabaseRowTemplate::Template {
                    template_id: one.template_id.clone(),
                })
            }
            many => {
                return Err(Refusal::with(
                    "ambiguousTemplate",
                    json!({"templates": many.iter().map(|t| t.name.as_str()).collect::<Vec<_>>()}),
                ))
            }
        }
    }
    Err(Refusal::with("unknownTemplate", every()))
}

/// The value of one `--set`, or of several for a multi-select, as the property's type.
fn initial_value(
    property: &PropertyDefinition,
    entries: &[&Value],
) -> Result<Option<crate::database::format::PropertyValue>, Refusal> {
    let converted = if property.kind() == "multiSelect" {
        let mut items = Vec::new();
        for entry in entries {
            match entry {
                Value::Null => {}
                Value::Array(list) => items.extend(list.iter().cloned()),
                other => items.push((*other).clone()),
            }
        }
        if items.is_empty() {
            Ok(None)
        } else {
            convert(property, &Value::Array(items))
        }
    } else {
        convert_for_write(property, entries[0])
    };
    converted.map_err(|code| match code {
        "unknownOption" => Refusal::with(code, options(property)),
        "statusRequired" => Refusal::with(code, values::required_detail(property)),
        code => code.into(),
    })
}

/// The characters a file name cannot hold, which a row title becomes.
const FORBIDDEN_IN_TITLES: [char; 9] = ['/', '\\', ':', '*', '?', '"', '<', '>', '|'];

/// A title that cannot be a file name because of characters it holds: `invalidTitle` with those
/// characters, in order of appearance. Another reason (empty, too long, a leading or trailing dot,
/// a reserved name) stays `invalidArguments`.
fn invalid_title(title: &str) -> Refusal {
    let mut found: Vec<String> = Vec::new();
    for ch in title.chars().filter(|ch| FORBIDDEN_IN_TITLES.contains(ch)) {
        if !found.contains(&ch.to_string()) {
            found.push(ch.to_string());
        }
    }
    if found.is_empty() {
        return "invalidArguments".into();
    }
    Refusal::with("invalidTitle", json!({"characters": found}))
}

fn plan(root: &Path, scope: &Path, new: &NewRow) -> Result<Plan, Refusal> {
    let database = match find_database(root, &new.database_id)? {
        Found::One(database) => database,
        Found::Many(all) => {
            return Err(Refusal::with(
                "ambiguousDatabase",
                values::database_candidates(all),
            ))
        }
        Found::None => return Err("notFound".into()),
    };
    writable_database(root, scope, &database.database_id)?;
    let title = crate::project::names::normalize_entry_name("title", &new.title)
        .map_err(|_| invalid_title(&new.title))?;
    let all = values::properties(&database)?;

    let mut groups: Vec<(&PropertyDefinition, Vec<&Value>)> = Vec::new();
    for entry in &new.values {
        let property = find_property(&all, &entry.property).map_err(|code| match code {
            "propertyNotFound" => Refusal::with(code, json!({"properties": names(all.iter())})),
            code => code.into(),
        })?;
        let detail = json!({"property": property.name()});
        if property.kind() == "relation" {
            return Err(Refusal::with("relationValue", detail));
        }
        if !is_scalar(property) {
            return Err("unsupportedProperty".into());
        }
        values::writable_key(property).map_err(|code| Refusal::with(code, detail.clone()))?;
        match groups
            .iter_mut()
            .find(|(known, _)| known.id() == property.id())
        {
            Some((_, entries)) if property.kind() == "multiSelect" => entries.push(&entry.value),
            Some(_) => return Err(Refusal::with("repeatedProperty", detail)),
            None => groups.push((property, vec![&entry.value])),
        }
    }
    let mut initial = Overrides::new();
    for (property, entries) in groups {
        let id = property.id().ok_or("unsupportedProperty")?;
        initial.insert(id.to_owned(), initial_value(property, &entries)?);
    }

    let template = match &new.template {
        None => DatabaseRowTemplate::Default,
        Some(name) => template(&database, name)?,
    };
    if new.unique {
        let existing = values::rows(root, &database)?
            .into_iter()
            .find(|row| same(&row.title, &title));
        if let Some(existing) = existing {
            return Err(Refusal::with(
                "rowExists",
                json!({"existing": existing.describe()}),
            ));
        }
    }
    Ok(Plan {
        request: CreateDatabaseRowRequest {
            expected_generation: 0,
            database_id: database.database_id.clone(),
            title,
            template,

            lane: None,
        },
        database,
        properties: all,
        initial,
    })
}

/// The values of a row as a person reads them, by property name; empty cells are left out.
fn display(properties: &[PropertyDefinition], bytes: &[u8]) -> Map<String, Value> {
    let text = String::from_utf8_lossy(bytes);
    let mut display = Map::new();
    for property in properties.iter().filter(|property| is_scalar(property)) {
        let value = stored(&text, property).shown(property);
        if let (false, Some(name)) = (value.is_null(), property.name()) {
            display.insert(name.to_owned(), value);
        }
    }
    display
}

/// Builds the final note for both preview and publication.
fn planned_note(
    root: &Path,
    plan: &Plan,
    description: Option<&str>,
) -> Result<crate::database::rows::PlannedRow, &'static str> {
    let mut row =
        plan_database_row(root, &plan.request, &plan.initial, None).map_err(refusal_error)?;
    if let Some(description) = description {
        let source = std::str::from_utf8(&row.bytes).map_err(|_| "invalidEncoding")?;
        let heading = first_matching_heading(source, |name| {
            let name = name.to_lowercase();
            DESCRIPTION_HEADINGS
                .iter()
                .any(|label| label.to_lowercase() == name)
        });
        let content = if let Some(heading) = heading {
            note_section_edit::apply(
                source,
                &heading,
                Some(1),
                &SectionEdit::Replace(description),
            )?
        } else {
            let (envelope, _) = split_frontmatter_envelope(source).ok_or("invalidEncoding")?;
            let body = description.strip_prefix('\u{feff}').unwrap_or(description);
            format!("{envelope}{body}")
        };
        row.bytes = content.into_bytes();
    }
    Ok(row)
}

/// Creates a row with its values and publishes it once. The caller holds the vault's write lock,
/// so a title that was free when it was checked is still free when the note is written.
pub fn create(
    root: &Path,
    scope: &Path,
    watcher: &SelfWriteTracker,
    new: &NewRow,
) -> Result<Published, &'static str> {
    let plan = plan(root, scope, new).map_err(|refusal| refusal.code)?;
    let planned = planned_note(root, &plan, new.description.as_deref())?;
    // Everything that can fail is done before the write: after it the row exists.
    let output = json!({
        "databaseId": plan.database.database_id, "database": plan.database.name,
        "noteId": planned.note_id, "handle": values::handle(&planned.note_id),
        "title": planned.title, "path": relative(root, &planned.note_path)?,
        "revision": raw_revision(&planned.bytes),
        "values": display(&plan.properties, &planned.bytes), "dryRun": false
    });
    let created = publish_database_row(watcher, &plan.database.database_id, &planned)
        .map_err(refusal_error)?;
    Ok(Published::one(output, created.note_path.into()))
}

/// What [`create`] would do, with the same refusals; nothing is written.
pub fn preview(root: &Path, scope: &Path, new: &NewRow) -> Result<Value, &'static str> {
    let plan = plan(root, scope, new).map_err(|refusal| refusal.code)?;
    let planned = planned_note(root, &plan, new.description.as_deref())?;
    allowed(scope, &planned.note_path)?;
    let mut preview = json!({
        "databaseId": plan.database.database_id, "database": plan.database.name,
        "title": planned.title, "path": relative(root, &planned.note_path)?,
        "values": display(&plan.properties, &planned.bytes), "dryRun": true
    });
    if let Some(description) = &new.description {
        preview["description"] = json!(description);
    }
    Ok(preview)
}

/// What a refused creation leaves to choose from.
pub fn explain(root: &Path, new: &NewRow) -> Option<Map<String, Value>> {
    plan(root, root, new).err().map(|refusal| refusal.detail)
}

#[cfg(test)]
mod tests {
    use super::super::Mutation;
    use serde_json::json;

    #[test]
    fn a_request_with_values_is_a_new_kind_that_leaves_the_old_one_alone() {
        let plain = json!({"kind":"createDatabaseRowWith","databaseId":"Tasks","title":"A"});
        let request: Mutation = serde_json::from_value(plain.clone()).unwrap();
        // Defaults are not written, so a desktop reads what the CLI sends.
        assert_eq!(serde_json::to_value(&request).unwrap(), plain);
        assert!(request.required_module().is_some());
        let full = json!({"kind":"createDatabaseRowWith","databaseId":"Tasks","title":"A",
            "values":[{"property":"Status","value":null}],"template":"Bug","unique":true,"description":"Text"});
        let request: Mutation = serde_json::from_value(full.clone()).unwrap();
        assert_eq!(serde_json::to_value(&request).unwrap(), full);
        // Unknown fields are refused, here and on the old kind.
        let mut wrong = plain.clone();
        wrong["surprise"] = json!(1);
        assert!(serde_json::from_value::<Mutation>(wrong).is_err());
        let old = json!({"kind":"createDatabaseRow","databaseId":"T","title":"A","unique":true});
        assert!(serde_json::from_value::<Mutation>(old).is_err());
    }
}
