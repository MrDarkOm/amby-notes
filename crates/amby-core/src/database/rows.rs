//! Structural row operations. A database row remains an ordinary Markdown
//! note; its values live in frontmatter (legacy record shards are read-only input).

use crate::database::failure::{FailureReason, Refusal};
use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

use super::discovery::discover_vault;
use super::format::{parse_manifest, parse_template, PropertyDefinition, PropertyValue};
use crate::frontmatter::{self, AtomicCreateError};
use crate::self_write::{self, SelfWriteTracker};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DatabaseRowTemplate {
    Empty,
    Default,
    Template {
        #[serde(rename = "templateId")]
        template_id: String,
    },
}

/// The board lane a page is added from: the group property's option the new row starts with, or
/// no value (`option_id` absent) for the "No value" lane. It wins over the template's value and
/// the database's default, and it is written together with the note, so the page never exists
/// half-placed and one history entry covers the whole creation.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct NewRowLane {
    pub property_id: String,
    #[specta(optional)]
    pub option_id: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CreateDatabaseRowRequest {
    pub expected_generation: u64,
    pub database_id: String,
    pub title: String,
    pub template: DatabaseRowTemplate,
    /// Set when the page is added from a board lane.
    #[serde(default)]
    #[specta(optional)]
    pub lane: Option<NewRowLane>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CreatedDatabaseRow {
    pub database_id: String,
    pub note_id: String,
    pub title: String,
    pub note_path: String,
    pub record_path: String,
    pub record_revision: String,
    pub warnings: Vec<String>,
}

/// The value a new row gets for a Select, Multi-select or Status that has default options.
fn default_value_of(property: &PropertyDefinition) -> Option<PropertyValue> {
    let listed = |extra: &super::format::ExtraFields, exists: &dyn Fn(&str) -> bool| {
        extra
            .get("defaultOptionIds")
            .and_then(serde_json::Value::as_array)
            .map(|ids| {
                ids.iter()
                    .filter_map(serde_json::Value::as_str)
                    .filter(|id| exists(id))
                    .map(str::to_owned)
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default()
    };
    match property {
        PropertyDefinition::Select(fields) => {
            let ids = listed(&fields.config.extra, &|id| {
                fields.config.options.iter().any(|option| option.id == id)
            });
            ids.into_iter()
                .next()
                .map(|option_id| PropertyValue::Select {
                    option_id,
                    extra: Default::default(),
                })
        }
        // A Status always has a value: the configured default, else the first option of the
        // "not started" group, else the first option (`status_default_option_id`).
        PropertyDefinition::Status(_) => {
            super::format::status_default_option_id(property).map(|option_id| {
                PropertyValue::Status {
                    option_id,
                    extra: Default::default(),
                }
            })
        }
        PropertyDefinition::MultiSelect(fields) => {
            let option_ids = listed(&fields.config.extra, &|id| {
                fields.config.options.iter().any(|option| option.id == id)
            });
            (!option_ids.is_empty()).then(|| PropertyValue::MultiSelect {
                option_ids,
                extra: Default::default(),
            })
        }
        _ => None,
    }
}

pub fn create_database_row(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &CreateDatabaseRowRequest,
) -> Result<CreatedDatabaseRow, Refusal> {
    create_database_row_with_values(vault, watcher, request, &Default::default())
}

/// Creates a row for the app: like [`create_database_row`], and the creation becomes a step of
/// the database's undo history, recorded from the bytes it published. Rows made by the CLI, MCP,
/// agents or another process never go through here, so they never enter a person's history.
pub fn create_database_row_recorded(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &CreateDatabaseRowRequest,
    history: &super::history::DatabaseHistoryState,
) -> Result<CreatedDatabaseRow, Refusal> {
    let planned = plan_database_row(vault, request, &Default::default(), None)?;
    let created = publish_database_row(watcher, &request.database_id, &planned)?;
    history.push_created(
        &request.database_id,
        super::row_history::created_record(&planned),
    );
    Ok(created)
}

/// The values a new row starts with by property ID. `None` is an empty cell: it removes the
/// value of the template and the property's default option.
pub(crate) type Overrides = std::collections::BTreeMap<String, Option<PropertyValue>>;

/// Creates a row that already carries `initial` values (by property ID), written together
/// with the note, so the page never exists half-set. They win over the template's values.
pub(crate) fn create_database_row_with_values(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &CreateDatabaseRowRequest,
    initial: &std::collections::BTreeMap<String, PropertyValue>,
) -> Result<CreatedDatabaseRow, Refusal> {
    create_database_row_in_directory(vault, watcher, request, initial, None)
}

/// Like `create_database_row_with_values`, but the note is written into `directory` (a folder
/// inside the database's container, such as a notebook) instead of the container's root. The
/// caller has validated the folder; this refuses one that is not inside the container.
pub(crate) fn create_database_row_in_directory(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &CreateDatabaseRowRequest,
    initial: &std::collections::BTreeMap<String, PropertyValue>,
    directory: Option<&Path>,
) -> Result<CreatedDatabaseRow, Refusal> {
    let initial = initial
        .iter()
        .map(|(id, value)| (id.clone(), Some(value.clone())))
        .collect();
    create_database_row_with_overrides(vault, watcher, request, &initial, directory)
}

/// A row that is ready to be written: nothing exists on disk yet.
pub(crate) struct PlannedRow {
    pub note_id: String,
    pub title: String,
    pub note_path: std::path::PathBuf,
    pub bytes: Vec<u8>,
}

/// Builds the note of a new row with all its values, and checks that each value in `initial`
/// can be written. A value of `initial` that has no property to go to, or no header key it can
/// be written under, is an error, never silently dropped: nothing has been written then.
pub(crate) fn plan_database_row(
    vault: &Path,
    request: &CreateDatabaseRowRequest,
    initial: &Overrides,
    directory: Option<&Path>,
) -> Result<PlannedRow, Refusal> {
    let title = request.title.trim();
    if title.is_empty()
        || title.contains('/')
        || title.contains('\\')
        || title == "."
        || title == ".."
    {
        return Err(Refusal::new(
            FailureReason::InvalidName,
            "Invalid row title",
        ));
    }
    crate::database::recovery_scope::ensure_databases_writable(
        vault,
        &[request.database_id.as_str()],
    )?;
    let database = discover_vault(vault)?
        .databases
        .into_iter()
        .find(|database| database.database_id == request.database_id)
        .ok_or_else(|| Refusal::new(FailureReason::NotFound, "Database was not found"))?;
    if database.read_only {
        return Err(Refusal::new(
            FailureReason::ReadOnly,
            "Database is read-only",
        ));
    }
    let note_id = ulid::Ulid::generate().to_string();
    // The stable ID belongs to the row metadata, not the user's filename.
    // Resolve duplicate titles with the familiar numeric suffix used by file
    // managers, while the frontmatter ID remains the durable identity.
    let stem = safe_row_stem(title);
    let parent = match directory {
        Some(directory) => {
            if !directory.starts_with(&database.container_path)
                || directory
                    .components()
                    .any(|part| matches!(part, std::path::Component::ParentDir))
                || !directory.is_dir()
            {
                return Err(Refusal::new(
                    FailureReason::Failed,
                    "The folder is not inside the database",
                ));
            }
            directory
        }
        None => database.container_path.as_path(),
    };
    let note_path = unique_row_path(parent, &stem)?;
    if note_path.exists() {
        return Err(Refusal::new(
            FailureReason::NameTaken,
            "A row with this title or ID already exists",
        ));
    }
    let (template_body, mut template_values) = match &request.template {
        DatabaseRowTemplate::Empty => (String::new(), std::collections::BTreeMap::new()),
        DatabaseRowTemplate::Default => load_default_template(&database, &request.database_id),
        DatabaseRowTemplate::Template { template_id } => {
            load_template(&database, &request.database_id, template_id)
        }
    };
    // A template's empty Status is no value: the default below applies.
    template_values.retain(|_, value| {
        !matches!(value, PropertyValue::Status { option_id, .. } if option_id.trim().is_empty())
    });
    let mut cleared = std::collections::BTreeSet::new();
    for (property_id, value) in initial {
        match value {
            Some(value) => {
                template_values.insert(property_id.clone(), value.clone());
            }
            None => {
                template_values.remove(property_id);
                cleared.insert(property_id.as_str());
            }
        }
    }
    let manifest = fs::read(&database.manifest_path)
        .ok()
        .and_then(|bytes| parse_manifest(&bytes).ok());
    // The lane the page is added from decides its group value.
    let mut lane_property = None;
    if let Some(lane) = &request.lane {
        let property = manifest
            .as_ref()
            .and_then(|manifest| {
                manifest
                    .value
                    .properties
                    .iter()
                    .find(|property| property.id() == Some(lane.property_id.as_str()))
            })
            .ok_or_else(|| {
                Refusal::new(FailureReason::NotFound, "The lane's property was not found")
            })?;
        match (&lane.option_id, property) {
            (None, PropertyDefinition::Select(_) | PropertyDefinition::Status(_)) => {
                template_values.remove(&lane.property_id);
                cleared.insert(lane.property_id.as_str());
            }
            (Some(option_id), PropertyDefinition::Select(fields)) => {
                if !fields.config.options.iter().any(|o| &o.id == option_id) {
                    return Err(Refusal::new(
                        FailureReason::NotFound,
                        "The lane's option was not found",
                    ));
                }
                template_values.insert(
                    lane.property_id.clone(),
                    PropertyValue::Select {
                        option_id: option_id.clone(),
                        extra: Default::default(),
                    },
                );
            }
            (Some(option_id), PropertyDefinition::Status(fields)) => {
                if !fields.config.options.iter().any(|o| &o.id == option_id) {
                    return Err(Refusal::new(
                        FailureReason::NotFound,
                        "The lane's option was not found",
                    ));
                }
                template_values.insert(
                    lane.property_id.clone(),
                    PropertyValue::Status {
                        option_id: option_id.clone(),
                        extra: Default::default(),
                    },
                );
            }
            _ => {
                return Err(Refusal::new(
                    FailureReason::Failed,
                    "The lane's property cannot group a board",
                ))
            }
        }
        lane_property = Some(lane.property_id.as_str());
    }
    // Every new row starts with the options the database marks as defaults, unless the template
    // already sets that property.
    if let Some(manifest) = &manifest {
        for property in &manifest.value.properties {
            if let (Some(id), Some(value)) = (property.id(), default_value_of(property)) {
                if !cleared.contains(id) {
                    template_values.entry(id.to_owned()).or_insert(value);
                }
            }
        }
    }
    let encoded_title = serde_json::to_string(title).map_err(|error| error.to_string())?;
    let mut note_content =
        format!("---\namby-id: {note_id}\namby-title: {encoded_title}\n---\n{template_body}");

    // A value the caller asked for must land; one of the template or a default that has nowhere
    // to go (its property is gone, or its name is no header key) is left out as it always was.
    for (prop_id, prop_val) in &template_values {
        let asked = initial.contains_key(prop_id) || lane_property == Some(prop_id.as_str());
        let written = manifest
            .as_ref()
            .and_then(|manifest| {
                manifest
                    .value
                    .properties
                    .iter()
                    .find(|property| property.id() == Some(prop_id.as_str()))
            })
            .and_then(|property| {
                // The key the value is read and written under elsewhere: a property that was
                // renamed keeps the key its values are stored in.
                let key = property.frontmatter_key()?;
                let value = super::format::property_value_to_frontmatter_value(prop_val, property);
                Some((key, value))
            });
        match written {
            None if asked => {
                return Err(Refusal::new(
                    FailureReason::Failed,
                    format!("Property cannot be written: {prop_id}"),
                ))
            }
            // An empty value has no line, like a cleared cell.
            None | Some((_, None)) => {}
            Some((key, Some(value))) => {
                match frontmatter::replace_yaml_binding_lossless_typed(&note_content, key, &value) {
                    Ok(updated) => note_content = updated,
                    Err(error) if asked => {
                        return Err(Refusal::yaml_binding(
                            &error,
                            format!("Value cannot be written under {key}: {error}"),
                        ))
                    }
                    Err(_) => {}
                }
            }
        }
    }
    Ok(PlannedRow {
        note_id,
        title: title.to_owned(),
        note_path,
        bytes: note_content.into_bytes(),
    })
}

/// Creates a row whose values are `initial`; see [`plan_database_row`].
pub(crate) fn create_database_row_with_overrides(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &CreateDatabaseRowRequest,
    initial: &Overrides,
    directory: Option<&Path>,
) -> Result<CreatedDatabaseRow, Refusal> {
    let planned = plan_database_row(vault, request, initial, directory)?;
    publish_database_row(watcher, &request.database_id, &planned)
}

/// Writes a planned row once and without replacing anything.
pub(crate) fn publish_database_row(
    watcher: &SelfWriteTracker,
    database_id: &str,
    planned: &PlannedRow,
) -> Result<CreatedDatabaseRow, Refusal> {
    let prepared = watcher.prepare_write([(
        &planned.note_path,
        self_write::fingerprint_for_bytes(&planned.bytes),
    )]);
    if let Err(error) = write_new(&planned.note_path, &planned.bytes) {
        watcher.cancel_prepared_write(&prepared);
        return Err(error);
    }
    watcher.confirm_prepared_write(&prepared);
    Ok(CreatedDatabaseRow {
        database_id: database_id.to_owned(),
        note_id: planned.note_id.clone(),
        title: planned.title.clone(),
        note_path: planned.note_path.to_string_lossy().to_string(),
        record_path: String::new(),
        record_revision: String::new(),
        warnings: Vec::new(),
    })
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateDatabaseRowRequest {
    pub expected_generation: u64,
    pub database_id: String,
    pub note_id: String,
    /// Title of the copy; the caller localizes the "copy" wording.
    pub title: String,
}

/// Copies a row next to the original: the same property values and body, a new stable ID and
/// the given title. The original is only read. Relation values are copied as they are, so a
/// two-way Relation's other side does not list the copy until it is linked there.
pub fn duplicate_database_row(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &DuplicateDatabaseRowRequest,
) -> Result<CreatedDatabaseRow, Refusal> {
    duplicate_database_row_in(vault, watcher, request, None)
}

/// [`duplicate_database_row`] for the app: the copy becomes a step of the database's history.
pub fn duplicate_database_row_recorded(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &DuplicateDatabaseRowRequest,
    history: &super::history::DatabaseHistoryState,
) -> Result<CreatedDatabaseRow, Refusal> {
    duplicate_database_row_in(vault, watcher, request, Some(history))
}

fn duplicate_database_row_in(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &DuplicateDatabaseRowRequest,
    history: Option<&super::history::DatabaseHistoryState>,
) -> Result<CreatedDatabaseRow, Refusal> {
    crate::database::recovery_scope::ensure_databases_writable(
        vault,
        &[request.database_id.as_str()],
    )?;
    let title = request.title.trim();
    if title.is_empty()
        || title.contains('/')
        || title.contains('\\')
        || title == "."
        || title == ".."
    {
        return Err(Refusal::new(
            FailureReason::InvalidName,
            "Invalid row title",
        ));
    }
    let discovery = discover_vault(vault)?;
    let database = discovery
        .databases
        .iter()
        .find(|database| database.database_id == request.database_id)
        .ok_or_else(|| Refusal::new(FailureReason::NotFound, "Database was not found"))?;
    if database.read_only {
        return Err(Refusal::new(
            FailureReason::ReadOnly,
            "Database is read-only",
        ));
    }
    let source = discovery
        .notes
        .iter()
        .find(|note| {
            note.note_id.as_deref() == Some(request.note_id.as_str())
                && note.owner_database_id.as_deref() == Some(request.database_id.as_str())
        })
        .ok_or_else(|| {
            Refusal::new(
                FailureReason::NotFound,
                "Row was not found in this database",
            )
        })?;
    let directory = source
        .path
        .parent()
        .ok_or_else(|| Refusal::new(FailureReason::Failed, "Row has no parent folder"))?;
    let content = fs::read_to_string(&source.path)
        .map_err(|error| format!("Could not read the row: {error}"))?;
    let note_id = ulid::Ulid::generate().to_string();
    let with_id = frontmatter::replace_yaml_binding_lossless_typed(
        &content,
        frontmatter::AMBY_ID_FIELD,
        &serde_yaml::Value::String(note_id.clone()),
    )?;
    let note_content = frontmatter::replace_yaml_binding_lossless_typed(
        &with_id,
        frontmatter::AMBY_TITLE_FIELD,
        &serde_yaml::Value::String(title.to_owned()),
    )?;
    let note_path = unique_row_path(directory, &safe_row_stem(title))?;
    let note_bytes = note_content.into_bytes();
    let prepared =
        watcher.prepare_write([(&note_path, self_write::fingerprint_for_bytes(&note_bytes))]);
    if let Err(error) = write_new(&note_path, &note_bytes) {
        watcher.cancel_prepared_write(&prepared);
        return Err(error);
    }
    watcher.confirm_prepared_write(&prepared);
    if let Some(history) = history {
        history.push_created(
            &request.database_id,
            super::history::DatabaseCreatedRow {
                path: note_path.clone(),
                note_id: note_id.clone(),
                revision: super::format::raw_revision(&note_bytes),
                bytes: note_bytes.clone(),
            },
        );
    }
    Ok(CreatedDatabaseRow {
        database_id: request.database_id.clone(),
        note_id,
        title: title.to_owned(),
        note_path: note_path.to_string_lossy().to_string(),
        record_path: String::new(),
        record_revision: String::new(),
        warnings: Vec::new(),
    })
}

/// Publish a newly created Markdown row into the primary note index before the
/// database projection is rebuilt. The watcher suppresses the app's own file
/// event, so waiting for a later refresh would otherwise leave `db_members`
/// empty even though the note already exists on disk.
pub fn index_created_database_row(
    connection: &rusqlite::Connection,
    vault: &Path,
    created: &CreatedDatabaseRow,
) -> Result<(), String> {
    let note_path = Path::new(&created.note_path);
    let source = fs::read_to_string(note_path).map_err(|error| error.to_string())?;
    crate::vault_index::index_update_note(connection, vault, note_path, &source)
}

fn load_default_template(
    database: &super::discovery::DiscoveredDatabase,
    database_id: &str,
) -> (String, std::collections::BTreeMap<String, PropertyValue>) {
    let Ok(manifest_bytes) = fs::read(&database.manifest_path) else {
        return (String::new(), std::collections::BTreeMap::new());
    };
    let Ok(manifest) = parse_manifest(&manifest_bytes) else {
        return (String::new(), std::collections::BTreeMap::new());
    };
    let Some(template_id) = manifest.value.default_template_id else {
        return (String::new(), std::collections::BTreeMap::new());
    };
    load_template(database, database_id, &template_id)
}

fn load_template(
    database: &super::discovery::DiscoveredDatabase,
    database_id: &str,
    template_id: &str,
) -> (String, std::collections::BTreeMap<String, PropertyValue>) {
    let Ok(manifest_bytes) = fs::read(&database.manifest_path) else {
        return (String::new(), std::collections::BTreeMap::new());
    };
    let Ok(manifest) = parse_manifest(&manifest_bytes) else {
        return (String::new(), std::collections::BTreeMap::new());
    };
    if manifest.value.database_id != database_id
        || !manifest
            .value
            .template_order
            .iter()
            .any(|id| id == template_id)
    {
        return (String::new(), std::collections::BTreeMap::new());
    }
    if let Ok(templates) = manifest.value.templates() {
        if let Some(template) = templates
            .into_iter()
            .find(|item| item.template_id == template_id && item.database_id == database_id)
        {
            return (template.body, template.values);
        }
    }
    if manifest.value.format_version >= 2 {
        return (String::new(), Default::default());
    }
    load_template_file(database, database_id, template_id)
}

fn load_template_file(
    database: &super::discovery::DiscoveredDatabase,
    database_id: &str,
    template_id: &str,
) -> (String, std::collections::BTreeMap<String, PropertyValue>) {
    let path = database
        .container_path
        .join(".ambd/templates")
        .join(format!("{template_id}.json"));
    let Ok(bytes) = fs::read(path) else {
        return (String::new(), std::collections::BTreeMap::new());
    };
    let Ok(template) = parse_template(&bytes) else {
        return (String::new(), std::collections::BTreeMap::new());
    };
    if template.value.database_id != database_id || template.value.template_id != template_id {
        return (String::new(), std::collections::BTreeMap::new());
    }
    (template.value.body, template.value.values)
}

fn safe_row_stem(title: &str) -> String {
    let readable = title
        .chars()
        .map(|character| {
            if character.is_control() || matches!(character, '/' | '\\' | ':') {
                '-'
            } else {
                character
            }
        })
        .collect::<String>();
    let stem = truncate_row_stem(readable.trim(), MAX_ROW_STEM_BYTES);
    let uppercase = stem.to_ascii_uppercase();
    let reserved = matches!(uppercase.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || matches!(
            uppercase.as_bytes(),
            [b'C', b'O', b'M', b'1'..=b'9'] | [b'L', b'P', b'T', b'1'..=b'9']
        );
    if reserved || stem.is_empty() {
        "row".to_owned()
    } else {
        stem.to_owned()
    }
}

const MAX_ROW_STEM_BYTES: usize = 96;

fn truncate_row_stem(stem: &str, limit: usize) -> &str {
    let end = stem.floor_char_boundary(limit);
    let prefix = &stem[..end];
    let trimmed = prefix.trim_end_matches(|ch: char| ch.is_whitespace() || ch == '.');
    if end == stem.len()
        || trimmed.len() != prefix.len()
        || stem[end..].starts_with(char::is_whitespace)
    {
        return trimmed;
    }
    prefix
        .rfind(char::is_whitespace)
        .filter(|&boundary| boundary >= limit.saturating_sub(24) && boundary > 0)
        .map_or(trimmed, |boundary| {
            prefix[..boundary].trim_end_matches(|ch: char| ch.is_whitespace() || ch == '.')
        })
}

fn unique_row_path(container: &Path, stem: &str) -> Result<std::path::PathBuf, Refusal> {
    for number in 1..=10_000_u32 {
        let suffix = if number == 1 {
            String::new()
        } else {
            format!(" {number}")
        };
        let base = truncate_row_stem(stem, MAX_ROW_STEM_BYTES - suffix.len());
        let candidate = container.join(format!("{base}{suffix}.md"));
        if !candidate.exists() {
            return Ok(candidate);
        }
    }
    Err(Refusal::new(
        FailureReason::Failed,
        "Could not find an available filename for the database row",
    ))
}

fn write_new(path: &Path, bytes: &[u8]) -> Result<(), Refusal> {
    match frontmatter::atomic_write_bytes_new(path, bytes) {
        Ok(()) => Ok(()),
        Err(AtomicCreateError::AlreadyExists) => Err(Refusal::new(
            FailureReason::NameTaken,
            format!("File already exists: {}", path.display()),
        )),
        Err(AtomicCreateError::Other(error)) => Err(error.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::mutations::{create_database, CreateDatabaseRequest, DatabaseCreateMode};
    use serde_json::json;
    use std::path::PathBuf;

    fn json_bytes(value: &serde_json::Value) -> Result<Vec<u8>, String> {
        let mut bytes = serde_json::to_vec_pretty(value).map_err(|error| error.to_string())?;
        bytes.push(b'\n');
        Ok(bytes)
    }

    fn temp_vault() -> PathBuf {
        let path = std::env::temp_dir().join(format!("amby-db-row-{}", ulid::Ulid::generate()));
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn row_filename_truncation_respects_word_boundaries_and_suffixes() {
        let vault = temp_vault();
        let cyrillic = "публикация ".repeat(4);
        let latin = "Implementation ".repeat(6);
        for (prefix, tail, expected) in [
            (
                cyrillic.as_str(),
                "Tailwind testing",
                format!("{cyrillic}Tailwind"),
            ),
            (
                latin.as_str(),
                "verification continues",
                latin.trim_end().to_owned(),
            ),
            (&format!("{} ", "a".repeat(95)), "zipped", "a".repeat(95)),
            (&format!("{}.", "a".repeat(95)), "zipped", "a".repeat(95)),
            ("", &"я".repeat(60), "я".repeat(48)),
        ] {
            let title = format!("{prefix}{tail}");
            let stem = safe_row_stem(&title);
            let first = unique_row_path(&vault, &stem).unwrap();
            assert_eq!(
                first.file_name().unwrap(),
                format!("{expected}.md").as_str()
            );
            fs::write(&first, "").unwrap();
            let second = unique_row_path(&vault, &stem).unwrap();
            let expected_base = if expected.len() > 94 {
                &expected[..94]
            } else {
                &expected
            };
            assert_eq!(
                second.file_name().unwrap(),
                format!("{expected_base} 2.md").as_str()
            );
            fs::remove_file(first).unwrap();
        }
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn creates_real_markdown_row_and_record_with_stable_id() {
        let vault = temp_vault();
        let database = create_database(
            &vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Standalone,
                parent_path: Some(vault.to_string_lossy().to_string()),
                note_path: None,
                name: "Projects".to_owned(),
            },
        )
        .unwrap();
        let row = create_database_row(
            &vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: database.database_id,
                title: "First project".to_owned(),
                template: DatabaseRowTemplate::Default,

                lane: None,
            },
        )
        .unwrap();
        assert_eq!(row.note_id.len(), 26);
        assert!(Path::new(&row.note_path).is_file());
        assert!(!Path::new(&row.note_path)
            .parent()
            .unwrap()
            .join(".ambd/records")
            .exists());
        assert!(String::from_utf8(fs::read(&row.note_path).unwrap())
            .unwrap()
            .contains(&row.note_id));
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn duplicates_a_row_with_a_new_id_the_same_body_and_values() {
        let vault = temp_vault();
        let database = create_database(
            &vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Standalone,
                parent_path: Some(vault.to_string_lossy().to_string()),
                note_path: None,
                name: "Projects".to_owned(),
            },
        )
        .unwrap();
        let row = create_database_row(
            &vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: database.database_id.clone(),
                title: "Plan".to_owned(),
                template: DatabaseRowTemplate::Empty,

                lane: None,
            },
        )
        .unwrap();
        // The original gains a custom key and a body the copy must carry over.
        let original = fs::read_to_string(&row.note_path).unwrap();
        let edited = original.replacen("---\n", "---\nowner: Ann\n", 1) + "Body text\n";
        fs::write(&row.note_path, &edited).unwrap();

        let copy = duplicate_database_row(
            &vault,
            &SelfWriteTracker::new(),
            &DuplicateDatabaseRowRequest {
                expected_generation: 1,
                database_id: database.database_id.clone(),
                note_id: row.note_id.clone(),
                title: "Plan — copy".to_owned(),
            },
        )
        .unwrap();
        assert_ne!(copy.note_id, row.note_id);
        assert_eq!(copy.note_id.len(), 26);
        let copied = fs::read_to_string(&copy.note_path).unwrap();
        assert!(copied.contains(&copy.note_id));
        assert!(!copied.contains(&row.note_id));
        assert!(copied.contains("owner: Ann"));
        assert!(copied.ends_with("Body text\n"));
        assert!(copied.contains("Plan — copy"));
        // The original is untouched and the copy sits next to it.
        assert_eq!(fs::read_to_string(&row.note_path).unwrap(), edited);
        assert_eq!(
            Path::new(&copy.note_path).parent(),
            Path::new(&row.note_path).parent()
        );

        // A second copy with the same title gets its own file.
        let second = duplicate_database_row(
            &vault,
            &SelfWriteTracker::new(),
            &DuplicateDatabaseRowRequest {
                expected_generation: 1,
                database_id: database.database_id,
                note_id: row.note_id,
                title: "Plan — copy".to_owned(),
            },
        )
        .unwrap();
        assert_ne!(second.note_path, copy.note_path);
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn refuses_to_duplicate_a_row_of_another_database() {
        let vault = temp_vault();
        let request = DuplicateDatabaseRowRequest {
            expected_generation: 1,
            database_id: ulid::Ulid::generate().to_string(),
            note_id: ulid::Ulid::generate().to_string(),
            title: "Copy".to_owned(),
        };
        assert!(duplicate_database_row(&vault, &SelfWriteTracker::new(), &request).is_err());
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn applies_the_default_template_once_when_creating_a_row() {
        let vault = temp_vault();
        let database = create_database(
            &vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Standalone,
                parent_path: Some(vault.to_string_lossy().to_string()),
                note_path: None,
                name: "Projects".to_owned(),
            },
        )
        .unwrap();
        let container = vault.join("Projects");
        let property_id = ulid::Ulid::generate().to_string();
        let template_id = ulid::Ulid::generate().to_string();
        let manifest_path = crate::database::discovery::manifest_path_for_container(&container);
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
        manifest["properties"] = json!([{
            "type": "text",
            "id": property_id.clone(),
            "name": "Status",
            "pageVisibility": "alwaysShow",
            "config": { "multiline": false }
        }]);
        manifest["templateOrder"] = json!([template_id.clone()]);
        manifest["defaultTemplateId"] = json!(template_id.clone());
        manifest["templates"] = json!([{
            "format": "amby-database-template",
            "formatVersion": 1,
            "databaseId": database.database_id,
            "templateId": template_id,
            "name": "Project",
            "body": "# Project\n",
            "values": {(property_id.clone()): {"type": "text", "value": "todo"}}
        }]);
        fs::write(&manifest_path, json_bytes(&manifest).unwrap()).unwrap();
        let row = create_database_row(
            &vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: database.database_id,
                title: "Templated".to_owned(),
                template: DatabaseRowTemplate::Default,

                lane: None,
            },
        )
        .unwrap();
        let note = String::from_utf8(fs::read(row.note_path).unwrap()).unwrap();
        assert!(note.ends_with("# Project\n"));
        assert!(note.contains("Status: todo"));
        assert!(!container.join(".ambd/records").exists());
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn creates_an_empty_row_without_template_body_or_values() {
        let vault = temp_vault();
        let database = create_database(
            &vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Standalone,
                parent_path: Some(vault.to_string_lossy().to_string()),
                note_path: None,
                name: "Empty pages".to_owned(),
            },
        )
        .unwrap();
        let row = create_database_row(
            &vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: database.database_id,
                title: "Blank".to_owned(),
                template: DatabaseRowTemplate::Empty,

                lane: None,
            },
        )
        .unwrap();
        let note = String::from_utf8(fs::read(&row.note_path).unwrap()).unwrap();
        assert_eq!(
            note,
            format!(
                "---\namby-id: {}\namby-title: \"Blank\"\n---\n",
                row.note_id
            )
        );
        assert!(!Path::new(&row.note_path)
            .parent()
            .unwrap()
            .join(".ambd/records")
            .exists());
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn duplicate_titles_get_readable_numbered_paths_and_display_titles() {
        let vault = temp_vault();
        let database = create_database(
            &vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Standalone,
                parent_path: Some(vault.to_string_lossy().to_string()),
                note_path: None,
                name: "Duplicate names".to_owned(),
            },
        )
        .unwrap();
        let first = create_database_row(
            &vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: database.database_id.clone(),
                title: "Алекс".to_owned(),
                template: DatabaseRowTemplate::Empty,

                lane: None,
            },
        )
        .unwrap();
        let second = create_database_row(
            &vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: database.database_id,
                title: "Алекс".to_owned(),
                template: DatabaseRowTemplate::Empty,

                lane: None,
            },
        )
        .unwrap();
        assert_ne!(first.note_id, second.note_id);
        assert_ne!(first.note_path, second.note_path);
        assert!(first.note_path.ends_with("Алекс.md"));
        assert!(second.note_path.ends_with("Алекс 2.md"));
        assert!(String::from_utf8(fs::read(first.note_path).unwrap())
            .unwrap()
            .contains("amby-title: \"Алекс\""));
        assert!(String::from_utf8(fs::read(second.note_path).unwrap())
            .unwrap()
            .contains("amby-title: \"Алекс\""));
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn indexes_an_attached_row_before_rebuilding_database_membership() {
        let vault = temp_vault().canonicalize().unwrap();
        let note_path = vault.join("People.md");
        fs::write(&note_path, "People\n").unwrap();
        let connection = crate::index::open_connection(&vault).unwrap();
        crate::index::sync_vault(&connection, &vault).unwrap();
        let database = create_database(
            &vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Attached,
                parent_path: None,
                note_path: Some(note_path.to_string_lossy().to_string()),
                name: "People".to_owned(),
            },
        )
        .unwrap();
        let row = create_database_row(
            &vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: database.database_id.clone(),
                title: "Alice".to_owned(),
                template: DatabaseRowTemplate::Default,

                lane: None,
            },
        )
        .unwrap();

        index_created_database_row(&connection, &vault, &row).unwrap();
        crate::database::projection::rebuild_database_projection(&connection, &vault).unwrap();
        let members: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM db_members WHERE database_id = ?1",
                [database.database_id],
                |result| result.get(0),
            )
            .unwrap();
        assert_eq!(members, 1);
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn row_creation_and_moving_for_inner_database_and_subfolder() {
        let vault = temp_vault().canonicalize().unwrap();
        let stories_dir = vault.join("Истории");
        let my_story_dir = stories_dir.join("Моя история");
        fs::create_dir_all(&my_story_dir).unwrap();

        // 1. Outer database: "Истории"
        let _stories_db = create_database(
            &vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Standalone,
                parent_path: Some(vault.to_string_lossy().to_string()),
                note_path: None,
                name: "Истории".to_owned(),
            },
        )
        .unwrap();

        // 2. Attached inner database inside "Истории": "Моя история"
        let story_card_path = my_story_dir.join("Моя история.md");
        fs::write(&story_card_path, "# Моя история\n").unwrap();
        let my_story_db = create_database(
            &vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Attached,
                parent_path: None,
                note_path: Some(story_card_path.to_string_lossy().to_string()),
                name: "Моя история".to_owned(),
            },
        )
        .unwrap();

        // 3. Standalone "Заметки" database
        let notes_db = create_database(
            &vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Standalone,
                parent_path: Some(vault.to_string_lossy().to_string()),
                note_path: None,
                name: "Заметки".to_owned(),
            },
        )
        .unwrap();

        // Test create_database_row in inner database: "Моя история"
        let chapter = create_database_row(
            &vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: my_story_db.database_id.clone(),
                title: "Глава 1".to_owned(),
                template: DatabaseRowTemplate::Empty,

                lane: None,
            },
        )
        .unwrap();

        assert!(chapter.note_path.ends_with("Глава 1.md"));
        assert!(std::path::Path::new(&chapter.note_path).starts_with(&my_story_dir));

        // Test create_database_row in "Заметки" database
        let note = create_database_row(
            &vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: notes_db.database_id.clone(),
                title: "Идея сюжета".to_owned(),
                template: DatabaseRowTemplate::Empty,

                lane: None,
            },
        )
        .unwrap();

        let notes_dir = vault.join("Заметки");
        assert!(std::path::Path::new(&note.note_path).starts_with(&notes_dir));

        // Move the note into subfolder "Заметки/Идеи/" (W7 notepad)
        let notepad_dir = notes_dir.join("Идеи");
        fs::create_dir_all(&notepad_dir).unwrap();
        let target_note_path = notepad_dir.join("Идея сюжета.md");
        fs::rename(&note.note_path, &target_note_path).unwrap();

        // Discover and verify ownership and categories
        let discovery = discover_vault(&vault).unwrap();
        let chapter_disc = discovery
            .notes
            .iter()
            .find(|n| n.path == chapter.note_path)
            .expect("chapter found in discovery");
        assert_eq!(
            chapter_disc.owner_database_id.as_deref(),
            Some(my_story_db.database_id.as_str())
        );

        let note_disc = discovery
            .notes
            .iter()
            .find(|n| n.path == target_note_path)
            .expect("moved note found in discovery");
        assert_eq!(
            note_disc.owner_database_id.as_deref(),
            Some(notes_db.database_id.as_str())
        );
        assert_eq!(note_disc.category_path, vec!["Идеи".to_string()]);

        let _ = fs::remove_dir_all(vault);
    }

    const P1: &str = "01JC0000000000000000000011";
    const P9: &str = "01JC0000000000000000000019";
    const O1: &str = "01JC0000000000000000000021";
    const O2: &str = "01JC0000000000000000000022";

    /// A database "Projects" whose manifest has `properties`; returns its ID and manifest path.
    fn database_with(vault: &Path, properties: serde_json::Value) -> (String, PathBuf) {
        let database = create_database(
            vault,
            &SelfWriteTracker::new(),
            &CreateDatabaseRequest {
                expected_generation: 1,
                mode: DatabaseCreateMode::Standalone,
                parent_path: Some(vault.to_string_lossy().to_string()),
                note_path: None,
                name: "Projects".to_owned(),
            },
        )
        .unwrap();
        let manifest_path =
            crate::database::discovery::manifest_path_for_container(&vault.join("Projects"));
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
        manifest["properties"] = properties;
        fs::write(&manifest_path, json_bytes(&manifest).unwrap()).unwrap();
        (database.database_id, manifest_path)
    }

    fn select(
        id: &str,
        name: &str,
        key: Option<&str>,
        options: &[(&str, &str)],
    ) -> serde_json::Value {
        let mut property = json!({
            "type": "select", "id": id, "name": name, "pageVisibility": "alwaysShow",
            "config": {"options": options.iter()
                .map(|(id, name)| json!({"id": id, "name": name, "color": "gray"}))
                .collect::<Vec<_>>()}
        });
        if let Some(key) = key {
            property["yamlBinding"] = json!({"key": key, "direction": "twoWay"});
        }
        property
    }

    fn request(database_id: &str, title: &str) -> CreateDatabaseRowRequest {
        CreateDatabaseRowRequest {
            expected_generation: 1,
            database_id: database_id.to_owned(),
            title: title.to_owned(),
            template: DatabaseRowTemplate::Empty,
            lane: None,
        }
    }

    fn selected(option_id: &str) -> PropertyValue {
        PropertyValue::Select {
            option_id: option_id.to_owned(),
            extra: Default::default(),
        }
    }

    fn rows_in(vault: &Path) -> usize {
        fs::read_dir(vault.join("Projects"))
            .unwrap()
            .filter(|entry| {
                entry
                    .as_ref()
                    .unwrap()
                    .path()
                    .extension()
                    .is_some_and(|extension| extension == "md")
            })
            .count()
    }

    #[test]
    fn writes_a_value_under_the_stored_key_of_a_renamed_property() {
        let vault = temp_vault();
        let (id, _) = database_with(
            &vault,
            json!([select(P1, "Phase", Some("Status"), &[(O1, "Done")])]),
        );
        let initial = std::collections::BTreeMap::from([(P1.to_owned(), Some(selected(O1)))]);
        let row = create_database_row_with_overrides(
            &vault,
            &SelfWriteTracker::new(),
            &request(&id, "Fresh"),
            &initial,
            None,
        )
        .unwrap();
        let note = fs::read_to_string(row.note_path).unwrap();
        assert!(note.contains("\nStatus: Done\n"), "{note}");
        assert!(!note.contains("Phase"), "{note}");
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn a_value_that_cannot_be_written_creates_no_row() {
        let vault = temp_vault();
        // A name with a colon is no header key, so the value has nowhere to go.
        let (id, _) = database_with(
            &vault,
            json!([select(P1, "Next: step", None, &[(O1, "Done")])]),
        );
        let initial = std::collections::BTreeMap::from([(P1.to_owned(), Some(selected(O1)))]);
        let result = create_database_row_with_overrides(
            &vault,
            &SelfWriteTracker::new(),
            &request(&id, "Lost"),
            &initial,
            None,
        );
        assert!(result.unwrap_err().message.contains("cannot be written"));
        assert_eq!(rows_in(&vault), 0);
        // So does a value for a property the database does not have.
        let initial = std::collections::BTreeMap::from([(P9.to_owned(), Some(selected(O1)))]);
        let result = create_database_row_with_overrides(
            &vault,
            &SelfWriteTracker::new(),
            &request(&id, "Lost"),
            &initial,
            None,
        );
        assert!(result.unwrap_err().message.contains("cannot be written"));
        assert_eq!(rows_in(&vault), 0);
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn an_empty_override_removes_a_default_and_a_template_value() {
        let vault = temp_vault();
        let mut property = select(P1, "Status", None, &[(O1, "Todo"), (O2, "Done")]);
        property["config"]["defaultOptionIds"] = json!([O1]);
        let (id, _) = database_with(&vault, json!([property]));
        let plain =
            create_database_row(&vault, &SelfWriteTracker::new(), &request(&id, "Plain")).unwrap();
        assert!(fs::read_to_string(plain.note_path)
            .unwrap()
            .contains("Status: Todo"));
        let initial = std::collections::BTreeMap::from([(P1.to_owned(), None)]);
        let blank = create_database_row_with_overrides(
            &vault,
            &SelfWriteTracker::new(),
            &request(&id, "Blank"),
            &initial,
            None,
        )
        .unwrap();
        assert!(!fs::read_to_string(blank.note_path)
            .unwrap()
            .contains("Status"));
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn a_planned_row_is_built_without_writing_anything() {
        let vault = temp_vault();
        let (id, _) = database_with(&vault, json!([select(P1, "Status", None, &[(O1, "Done")])]));
        let initial = std::collections::BTreeMap::from([(P1.to_owned(), Some(selected(O1)))]);
        let planned = plan_database_row(&vault, &request(&id, "Later"), &initial, None).unwrap();
        assert!(String::from_utf8(planned.bytes.clone())
            .unwrap()
            .contains("Status: Done"));
        assert!(planned.note_path.ends_with("Later.md"));
        assert_eq!(rows_in(&vault), 0);
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn row_refusal_contract() {
        use crate::database::failure::check_refusal;
        let vault = temp_vault();
        let watcher = SelfWriteTracker::new();
        let (id, _) = database_with(&vault, serde_json::json!([]));
        check_refusal(
            create_database_row(&vault, &watcher, &request(&id, "../escape")).unwrap_err(),
            "databaseRowCreateFailed",
            "Invalid row title",
            "invalid_name",
            "invalidArguments",
        );
        let mut lane = request(&id, "Task");
        lane.lane = Some(NewRowLane {
            property_id: P9.into(),
            option_id: None,
        });
        check_refusal(
            create_database_row(&vault, &watcher, &lane).unwrap_err(),
            "databaseRowCreateFailed",
            "The lane's property was not found",
            "not_found",
            "notFound",
        );
        let copy = DuplicateDatabaseRowRequest {
            expected_generation: 1,
            database_id: id,
            note_id: P9.into(),
            title: "Copy".into(),
        };
        check_refusal(
            duplicate_database_row(&vault, &watcher, &copy).unwrap_err(),
            "databaseRowDuplicateFailed",
            "Row was not found in this database",
            "not_found",
            "notFound",
        );
        assert_eq!(rows_in(&vault), 0);
        fs::remove_dir_all(vault).unwrap();
    }
}
