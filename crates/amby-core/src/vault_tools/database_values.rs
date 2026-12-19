//! Values of database rows for MCP, the CLI and AI proposals: databases, properties and rows
//! are found by ID or name, a plain value is converted by the property type, and an option the
//! property does not have is refused (docs/mcp.md). Validation of stored data stays tolerant:
//! only a new value is checked here.

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

use super::database::{domain_error, refusal_error, writable_database};
use super::{allowed, relative, Mutation, Published};
use crate::database::discovery::{discover_vault, find_manifest_path, DiscoveredDatabase};
use crate::database::format::{
    frontmatter_value_to_property_value, parse_manifest, raw_revision, resolve_property_yaml_value,
    status_default_option_id, PropertyDefinition, PropertyValue,
};
use crate::database::mutations::{
    apply_scoped_value_batch, apply_scoped_value_batch_as, resolve_note_path_for_id,
    DatabaseValueBatchRequest, DatabaseValueMutation, ValueBatchError,
};
use crate::frontmatter;
use crate::self_write::SelfWriteTracker;

/// The length of a row's short handle: the end of its ID, random and kept by a rename.
pub const HANDLE_LENGTH: usize = 6;

fn same(left: &str, right: &str) -> bool {
    left.trim().to_lowercase() == right.trim().to_lowercase()
}

/// What a lookup by name found.
pub(super) enum Found<T> {
    One(T),
    Many(Vec<T>),
    None,
}

impl<T> Found<T> {
    fn of(mut items: Vec<T>) -> Self {
        match items.len() {
            0 => Self::None,
            1 => items.pop().map_or(Self::None, Self::One),
            _ => Self::Many(items),
        }
    }
}

/// A database by ID, by title in any case, or by folder. `./` names a folder from the root.
pub(super) fn find_database(
    root: &Path,
    input: &str,
) -> Result<Found<DiscoveredDatabase>, &'static str> {
    let all = discover_vault(root).map_err(|_| "unavailable")?.databases;
    let by_id: Vec<_> = all
        .iter()
        .filter(|db| db.database_id == input)
        .cloned()
        .collect();
    if !by_id.is_empty() {
        return Ok(Found::of(by_id));
    }
    let path = input.replace('\\', "/");
    let anchored = path.strip_prefix("./");
    let folder = anchored.unwrap_or(&path).trim_end_matches('/');
    Ok(Found::of(
        all.into_iter()
            .filter(|db| {
                db.relative_container_path == folder
                    || (anchored.is_none() && same(&db.name, input))
            })
            .collect(),
    ))
}

pub(super) fn database(root: &Path, input: &str) -> Result<DiscoveredDatabase, &'static str> {
    match find_database(root, input)? {
        Found::One(database) => Ok(database),
        Found::Many(_) => Err("ambiguousDatabase"),
        Found::None => Err("notFound"),
    }
}

/// The short handle of a row, as it is shown and typed.
pub(super) fn handle(id: &str) -> String {
    id.get(id.len().saturating_sub(HANDLE_LENGTH)..)
        .unwrap_or(id)
        .to_lowercase()
}

pub(super) struct Row {
    pub id: String,
    pub path: String,
    pub title: String,
}

impl Row {
    fn has_handle(&self, handle: &str) -> bool {
        handle.len() == HANDLE_LENGTH && self::handle(&self.id) == handle.to_lowercase()
    }

    /// The row as a command names it: ID, handle, title and path.
    pub(super) fn describe(&self) -> Value {
        json!({"noteId": self.id, "handle": handle(&self.id), "title": self.title, "path": self.path})
    }
}

/// The rows of a database with an ID, by path.
pub(super) fn rows(root: &Path, database: &DiscoveredDatabase) -> Result<Vec<Row>, &'static str> {
    let mut rows: Vec<_> = discover_vault(root)
        .map_err(|_| "unavailable")?
        .notes
        .into_iter()
        .filter(|note| note.owner_database_id.as_deref() == Some(&database.database_id))
        .filter_map(|note| {
            note.note_id.map(|id| Row {
                id,
                path: note.relative_path.replace('\\', "/"),
                title: note.title,
            })
        })
        .collect();
    rows.sort_by(|left, right| left.path.cmp(&right.path));
    Ok(rows)
}

/// One row of a database by its ID.
pub(super) fn describe(
    root: &Path,
    database: &DiscoveredDatabase,
    id: &str,
) -> Result<Row, &'static str> {
    rows(root, database)?
        .into_iter()
        .find(|row| row.id == id)
        .ok_or("notFound")
}

/// A row of a database by ID, path, title in any case or short handle. The paths of several
/// matches are the candidates.
fn find_row(
    root: &Path,
    database: &DiscoveredDatabase,
    input: &str,
) -> Result<Found<(String, String)>, &'static str> {
    if ulid::Ulid::from_string(input).is_ok() {
        let path = resolve_note_path_for_id(root, &database.container_path, input)
            .map_err(domain_error)?;
        return Ok(Found::One((input.to_owned(), relative(root, &path)?)));
    }
    let rows = rows(root, database)?;
    let path = input.replace('\\', "/");
    let path = path.strip_prefix("./").unwrap_or(&path);
    let levels: [&dyn Fn(&Row) -> bool; 4] = [
        &|row| row.path == path || row.path.strip_suffix(".md") == Some(path),
        &|row| row.title == input,
        &|row| same(&row.title, input),
        &|row| row.has_handle(input.trim()),
    ];
    for level in levels {
        let matches: Vec<_> = rows
            .iter()
            .filter(|row| level(row))
            .map(|row| (row.id.clone(), row.path.clone()))
            .collect();
        if !matches.is_empty() {
            return Ok(Found::of(matches));
        }
    }
    // Last, the short key: the value of the database's Key property, exactly, then in any case.
    let all = properties(database)?;
    let Some(key) = key_property(&all) else {
        return Ok(Found::None);
    };
    let wanted = input.trim();
    let keys: Vec<(&Row, String)> = rows
        .iter()
        .filter_map(|row| {
            let text = fs::read_to_string(root.join(&row.path)).ok()?;
            match stored(&text, key).value()? {
                PropertyValue::Text { value, .. } => Some((row, value.trim().to_owned())),
                _ => None,
            }
        })
        .collect();
    let found = |matches: &dyn Fn(&str) -> bool| -> Vec<(String, String)> {
        keys.iter()
            .filter(|(_, value)| !value.is_empty() && matches(value))
            .map(|(row, _)| (row.id.clone(), row.path.clone()))
            .collect()
    };
    let exact = found(&|value| value == wanted);
    if !exact.is_empty() {
        return Ok(Found::of(exact));
    }
    Ok(Found::of(found(&|value| same(value, wanted))))
}

/// The property that gives a row a short key (`TASK-124`) to be named by: the first Text property
/// called `Key` or `Ключ`, in any case (docs/cli.md, "Databases").
pub const KEY_PROPERTY_NAMES: [&str; 2] = ["Key", "Ключ"];

pub(super) fn key_property(all: &[PropertyDefinition]) -> Option<&PropertyDefinition> {
    all.iter().find(|property| {
        property.kind() == "text"
            && property
                .name()
                .is_some_and(|name| KEY_PROPERTY_NAMES.iter().any(|key| same(name, key)))
    })
}

pub(super) fn row(
    root: &Path,
    database: &DiscoveredDatabase,
    input: &str,
) -> Result<(String, PathBuf), &'static str> {
    let id = match find_row(root, database, input)? {
        Found::One((id, _)) => id,
        Found::Many(_) => return Err("ambiguousNote"),
        Found::None => return Err("notFound"),
    };
    // The ID must lead to one file of this database, whatever a path or a title said.
    let path =
        resolve_note_path_for_id(root, &database.container_path, &id).map_err(domain_error)?;
    Ok((id, path))
}

pub(super) fn properties(
    database: &DiscoveredDatabase,
) -> Result<Vec<PropertyDefinition>, &'static str> {
    let bytes = fs::read(&database.manifest_path).map_err(|_| "unavailable")?;
    Ok(parse_manifest(&bytes)
        .map_err(|_| "invalidDatabase")?
        .value
        .properties)
}

/// A property by ID, name or header key; an exact name wins over one in another case.
pub(super) fn find_property<'a>(
    all: &'a [PropertyDefinition],
    input: &str,
) -> Result<&'a PropertyDefinition, &'static str> {
    let levels: [&dyn Fn(&PropertyDefinition) -> bool; 3] = [
        &|property| property.id() == Some(input),
        &|property| property.name() == Some(input) || property.frontmatter_key() == Some(input),
        &|property| {
            [property.name(), property.frontmatter_key()]
                .into_iter()
                .flatten()
                .any(|name| same(name, input))
        },
    ];
    for level in levels {
        match Found::of(all.iter().filter(|property| level(property)).collect()) {
            Found::One(property) => return Ok(property),
            Found::Many(_) => return Err("ambiguousProperty"),
            Found::None => {}
        }
    }
    Err("propertyNotFound")
}

fn is_choice(property: &PropertyDefinition) -> bool {
    matches!(property.kind(), "select" | "status" | "multiSelect")
}

/// The types whose values this module writes.
pub(super) fn is_scalar(property: &PropertyDefinition) -> bool {
    is_choice(property)
        || matches!(
            property.kind(),
            "text" | "number" | "checkbox" | "date" | "url"
        )
}

fn option(property: &PropertyDefinition, input: &str) -> Result<String, &'static str> {
    property
        .find_option_id(input)
        .map(str::to_owned)
        .ok_or("unknownOption")
}

/// A value object or a plain value as the property's type, with options by their IDs.
/// `None` clears the cell.
pub(crate) fn convert(
    property: &PropertyDefinition,
    value: &Value,
) -> Result<Option<PropertyValue>, &'static str> {
    if value.is_null() {
        return Ok(None);
    }
    let kind = property.kind();
    let typed = match (kind, value) {
        (_, Value::Object(_)) => value.clone(),
        ("text" | "url", Value::String(text)) => json!({"type":kind,"value":text}),
        ("text", Value::Number(number)) => json!({"type":kind,"value":number.to_string()}),
        ("number", Value::Number(number)) => json!({"type":kind,"decimal":number.to_string()}),
        ("number", Value::String(text)) => json!({"type":kind,"decimal":text.trim()}),
        ("checkbox", Value::Bool(checked)) => json!({"type":kind,"checked":checked}),
        ("checkbox", Value::String(text)) => {
            let checked = match text.trim().to_ascii_lowercase().as_str() {
                "true" => true,
                "false" => false,
                _ => return Err("invalidValue"),
            };
            json!({"type":kind,"checked":checked})
        }
        ("date", Value::String(text)) => {
            json!({"type":kind,"start":text.trim(),"end":null,"timeZone":null})
        }
        ("select" | "status", Value::String(name)) => json!({"type":kind,"optionId":name}),
        ("multiSelect", Value::String(name)) => json!({"type":kind,"optionIds":[name]}),
        ("multiSelect", Value::Array(_)) => json!({"type":kind,"optionIds":value}),
        _ => return Err("invalidValue"),
    };
    let mut typed: PropertyValue = serde_json::from_value(typed).map_err(|_| "invalidValue")?;
    if typed.kind() != kind {
        return Err("invalidValue");
    }
    match &mut typed {
        PropertyValue::Select { option_id, .. } | PropertyValue::Status { option_id, .. } => {
            *option_id = option(property, option_id)?;
        }
        PropertyValue::MultiSelect { option_ids, .. } => {
            for id in option_ids {
                *id = option(property, id)?;
            }
        }
        PropertyValue::Number { decimal, .. } => {
            *decimal = crate::database::validation::canonical_decimal(decimal)
                .map_err(|_| "invalidValue")?;
        }
        _ => {}
    }
    if !crate::database::validation::is_valid_assignment(&typed, property) {
        return Err("invalidValue");
    }
    Ok(Some(typed))
}

/// What a refusal of `statusRequired` says besides the code: the property, and the option a row
/// without a value reads as, so the person knows what an unset Status means.
pub(super) fn required_detail(property: &PropertyDefinition) -> Value {
    let default = status_default_option_id(property)
        .and_then(|id| property.find_option_name(&id).map(str::to_owned));
    json!({"property": property.name(), "default": default})
}

/// [`convert`] for a write: a Status that has options always has a value, so clearing it (a null,
/// or an empty text) is refused with `statusRequired` and nothing is written.
pub(crate) fn convert_for_write(
    property: &PropertyDefinition,
    value: &Value,
) -> Result<Option<PropertyValue>, &'static str> {
    let clearing = value.is_null() || value.as_str().is_some_and(|text| text.trim().is_empty());
    if clearing && crate::database::format::status_is_required(property) {
        return Err("statusRequired");
    }
    convert(property, value)
}

/// What a cell of a row holds, as the app reads it.
pub(super) enum Stored {
    /// No key, `null`, or an empty text.
    Empty,
    Value(PropertyValue),
    /// A value the property's type cannot read (a list in a Status, `three` in a Number, a
    /// mapping in a Select), as it is written. It is never an empty cell.
    Unreadable(Value),
}

impl Stored {
    pub(super) fn value(&self) -> Option<&PropertyValue> {
        match self {
            Self::Value(value) => Some(value),
            _ => None,
        }
    }

    /// The cell as a person reads it; an unreadable one as it is written.
    pub(super) fn shown(&self, property: &PropertyDefinition) -> Value {
        match self {
            Self::Unreadable(raw) => raw.clone(),
            other => shown(property, other.value()),
        }
    }
}

fn is_empty_yaml(yaml: &serde_yaml::Value) -> bool {
    match yaml {
        serde_yaml::Value::Null => true,
        serde_yaml::Value::String(text) => text.trim().is_empty(),
        _ => false,
    }
}

/// A date mapping whose every part the reader takes: text parts, no part given twice.
fn date_mapping_is_complete(map: &serde_yaml::Mapping) -> bool {
    let key = |name: &str| map.get(serde_yaml::Value::String(name.to_owned()));
    let text = |yaml: Option<&serde_yaml::Value>| {
        matches!(
            yaml,
            None | Some(serde_yaml::Value::Null | serde_yaml::Value::String(_))
        )
    };
    let once = |first: &str, second: &str| key(first).is_none() || key(second).is_none();
    matches!(
        key("start").or_else(|| key("from")),
        Some(serde_yaml::Value::String(_))
    ) && once("start", "from")
        && once("end", "to")
        && once("timeZone", "time_zone")
        && text(key("end").or_else(|| key("to")))
        && text(key("timeZone").or_else(|| key("time_zone")))
        && map.keys().all(serde_yaml::Value::is_string)
}

/// Whether reading `yaml` as `value` keeps all of it. The shared reader drops what its type has no
/// place for (an item of a list that is not text) and turns the rest into something else (`1.50`
/// into `1.5`, `maybe` into "not checked"); such a cell is not read as a value.
fn reads_completely(yaml: &serde_yaml::Value, value: &PropertyValue) -> bool {
    match value {
        PropertyValue::Number { decimal, .. } => {
            crate::database::validation::canonical_decimal(decimal).is_ok()
        }
        PropertyValue::Text { .. } => match yaml {
            serde_yaml::Value::String(_) | serde_yaml::Value::Bool(_) => true,
            serde_yaml::Value::Number(number) => number.is_i64() || number.is_u64(),
            _ => false,
        },
        PropertyValue::Checkbox { .. } => match yaml {
            serde_yaml::Value::Bool(_) => true,
            serde_yaml::Value::Number(number) => matches!(number.as_i64(), Some(0 | 1)),
            serde_yaml::Value::String(text) => matches!(
                text.trim().to_ascii_lowercase().as_str(),
                "true" | "false" | "yes" | "no" | "1" | "0"
            ),
            _ => false,
        },
        PropertyValue::Date { .. } => match yaml {
            serde_yaml::Value::Mapping(map) => date_mapping_is_complete(map),
            _ => true,
        },
        PropertyValue::MultiSelect { option_ids, .. } => {
            let given: Vec<&str> = match yaml {
                serde_yaml::Value::Sequence(items) => {
                    let texts: Vec<_> =
                        items.iter().filter_map(serde_yaml::Value::as_str).collect();
                    if texts.len() != items.len() {
                        return false;
                    }
                    texts
                }
                serde_yaml::Value::String(text) => text.split(',').collect(),
                _ => return false,
            };
            let distinct: std::collections::BTreeSet<_> = option_ids.iter().collect();
            given.len() == option_ids.len()
                && distinct.len() == option_ids.len()
                && given.iter().all(|item| !item.trim().is_empty())
        }
        _ => true,
    }
}

/// What the cell holds. A Status without a value reads as its default option, as the projection
/// reads it; the file is never changed for that.
pub(super) fn stored(text: &str, property: &PropertyDefinition) -> Stored {
    match (
        stored_in_file(text, property),
        status_default_option_id(property),
    ) {
        (Stored::Empty, Some(option_id)) => Stored::Value(PropertyValue::Status {
            option_id,
            extra: Default::default(),
        }),
        (other, _) => other,
    }
}

fn stored_in_file(text: &str, property: &PropertyDefinition) -> Stored {
    let Some(mapping) = frontmatter::frontmatter_yaml_mapping(text).ok().flatten() else {
        return Stored::Empty;
    };
    let Some(yaml) = resolve_property_yaml_value(&mapping, property) else {
        return Stored::Empty;
    };
    let multi = property.kind() == "multiSelect";
    if is_empty_yaml(yaml)
        || (multi && matches!(yaml, serde_yaml::Value::Sequence(items) if items.is_empty()))
    {
        return Stored::Empty;
    }
    match frontmatter_value_to_property_value(yaml, property) {
        Some(value) if reads_completely(yaml, &value) => Stored::Value(value),
        _ => Stored::Unreadable(serde_json::to_value(yaml).unwrap_or(Value::Null)),
    }
}

/// A value as a person reads it: option names, text, a decimal, a flag or a date.
pub(super) fn shown(property: &PropertyDefinition, value: Option<&PropertyValue>) -> Value {
    let name = |id: &String| property.find_option_name(id).unwrap_or(id).to_owned();
    match value {
        None => Value::Null,
        Some(PropertyValue::Text { value, .. } | PropertyValue::Url { value, .. }) => {
            if value.is_empty() {
                Value::Null
            } else {
                json!(value)
            }
        }
        Some(PropertyValue::Number { decimal, .. }) => {
            json!(crate::database::validation::canonical_decimal(decimal)
                .unwrap_or_else(|_| decimal.clone()))
        }
        Some(PropertyValue::Checkbox { checked, .. }) => json!(checked),
        Some(PropertyValue::Select { option_id, .. } | PropertyValue::Status { option_id, .. }) => {
            json!(name(option_id))
        }
        Some(PropertyValue::MultiSelect { option_ids, .. }) => {
            if option_ids.is_empty() {
                Value::Null
            } else {
                json!(option_ids.iter().map(name).collect::<Vec<_>>())
            }
        }
        Some(PropertyValue::Date {
            start,
            end: None,
            time_zone: None,
            ..
        }) => json!(start),
        Some(other) => serde_json::to_value(other).unwrap_or(Value::Null),
    }
}

/// The text a checked value is stored and shown as; used by proposals and property edits.
pub(crate) fn shown_input(
    property: &PropertyDefinition,
    value: &Value,
) -> Result<Value, &'static str> {
    Ok(shown(property, convert(property, value)?.as_ref()))
}

/// [`shown_input`] for a value that is about to be written (a proposal): clearing a Status is
/// refused.
pub(crate) fn shown_write_input(
    property: &PropertyDefinition,
    value: &Value,
) -> Result<Value, &'static str> {
    Ok(shown(
        property,
        convert_for_write(property, value)?.as_ref(),
    ))
}

/// Lists compare without order, everything else exactly.
fn sorted(mut value: Value) -> Value {
    if let Value::Array(items) = &mut value {
        items.sort_by_key(Value::to_string);
    }
    value
}

/// Refuses when the cell does not hold `expected`. A stored value that is no option of the
/// property can be named as it is written; so can an unreadable plain value. An unreadable cell
/// is never an empty one, and an unreadable list or mapping matches nothing.
fn check_expected(
    property: &PropertyDefinition,
    current: &Stored,
    expected: &Value,
) -> Result<(), &'static str> {
    if let Stored::Unreadable(raw) = current {
        let named = match (raw, expected) {
            (Value::String(raw), Value::String(expected)) => raw.trim() == expected.trim(),
            (Value::Number(raw), Value::String(expected)) => raw.to_string() == expected.trim(),
            (Value::Number(raw), Value::Number(expected)) => raw == expected,
            (Value::Bool(raw), Value::Bool(expected)) => raw == expected,
            (Value::Bool(raw), Value::String(expected)) => {
                raw.to_string() == expected.trim().to_ascii_lowercase()
            }
            _ => false,
        };
        return if named { Ok(()) } else { Err("valueChanged") };
    }
    let current = sorted(current.shown(property));
    if sorted(expected.clone()) == current {
        return Ok(());
    }
    if sorted(shown_input(property, expected)?) == current {
        Ok(())
    } else {
        Err("valueChanged")
    }
}

/// A property whose header key is reserved or is no safe key has nowhere to write a value.
pub(super) fn writable_key(property: &PropertyDefinition) -> Result<(), &'static str> {
    match property.frontmatter_key() {
        Some(key)
            if !crate::database::format::is_reserved_system_key(key)
                && frontmatter::is_safe_binding_key(key) =>
        {
            Ok(())
        }
        _ => Err("unwritableProperty"),
    }
}

pub(crate) fn batch_error(error: ValueBatchError) -> &'static str {
    match error {
        ValueBatchError::RevisionConflict { .. } => "revisionConflict",
        ValueBatchError::Failed(refusal) => refusal_error(refusal),
    }
}

fn batch(
    database: &DiscoveredDatabase,
    operation_id: String,
    note_id: &str,
    property: &PropertyDefinition,
    revision: String,
    value: Option<&PropertyValue>,
) -> Result<DatabaseValueBatchRequest, &'static str> {
    Ok(DatabaseValueBatchRequest {
        expected_generation: 0,
        database_id: database.database_id.clone(),
        operation_id,
        cells: vec![DatabaseValueMutation {
            note_id: note_id.to_owned(),
            property_id: property.id().ok_or("unsupportedProperty")?.to_owned(),
            expected_revision: revision,
            value_json: value
                .map(serde_json::to_string)
                .transpose()
                .map_err(|_| "invalidValue")?,
        }],
    })
}

/// Sets one cell. The caller holds the vault's write lock, so the value that is compared is the
/// value that is replaced.
pub fn set_value(
    root: &Path,
    scope: &Path,
    watcher: &SelfWriteTracker,
    request: &super::SetDatabaseValue,
) -> Result<Published, &'static str> {
    if request.expected_revision.is_none() && request.expected_value.is_none() {
        return Err("invalidArguments");
    }
    let database = database(root, &request.database_id)?;
    writable_database(root, scope, &database.database_id)?;
    let (note_id, path) = row(root, &database, &request.note_id)?;
    allowed(scope, &path)?;
    let all = properties(&database)?;
    let property = find_property(&all, &request.property_id)?;
    if !is_scalar(property) {
        return Err("unsupportedProperty");
    }
    let client_id = request
        .operation_id
        .clone()
        .unwrap_or_else(|| ulid::Ulid::generate().to_string());
    let operation_id = super::operation_id(root, scope, "database-value", &client_id)?;
    // With `expectedValue` the replay identity is the client's request, because the revision it
    // is written against differs between the first request and a repeated one.
    let identity = match request.expected_value {
        Some(_) => Some(raw_revision(
            &serde_json::to_vec(request).map_err(|_| "invalidArguments")?,
        )),
        None => None,
    };
    let completed = match &identity {
        Some(identity) => {
            crate::database::mutations::scoped_batch_result(root, &operation_id, identity)
                .map_err(refusal_error)?
        }
        None => None,
    };
    let result = match completed {
        Some(result) => result,
        None => {
            let value = convert_for_write(property, &request.value)?;
            writable_key(property)?;
            let bytes = fs::read(&path).map_err(|_| "unavailable")?;
            let current = raw_revision(&bytes);
            let revision = request.expected_revision.clone().unwrap_or(current.clone());
            if let Some(expected) = &request.expected_value {
                if revision != current {
                    return Err("revisionConflict");
                }
                let text = String::from_utf8(bytes).map_err(|_| "invalidEncoding")?;
                check_expected(property, &stored(&text, property), expected)?;
            }
            let batch = batch(
                &database,
                operation_id,
                &note_id,
                property,
                revision,
                value.as_ref(),
            )?;
            match identity {
                Some(identity) => apply_scoped_value_batch_as(root, watcher, &batch, identity),
                None => apply_scoped_value_batch(root, watcher, &batch),
            }
            .map_err(batch_error)?
        }
    };
    Ok(Published::one(
        json!({
            "databaseId": result.database_id, "revisions": result.revisions,
            "operationId": client_id, "hasWarnings": !result.warnings.is_empty()
        }),
        path,
    ))
}

/// What [`set_value`] would do, without writing. `guarded` asks for the same guard as the real
/// run, and refuses the same way; without it the cell is only read, for a caller that builds
/// its guard from what it finds.
fn plan_value(
    root: &Path,
    scope: &Path,
    request: &super::SetDatabaseValue,
    guarded: bool,
) -> Result<Value, &'static str> {
    plan_value_as(root, scope, request, guarded, false)
}

/// [`plan_value`]; `reading_is_guard` is for a caller that will use what it reads as its guard,
/// so a cell that is not a value of its property is refused.
fn plan_value_as(
    root: &Path,
    scope: &Path,
    request: &super::SetDatabaseValue,
    guarded: bool,
    reading_is_guard: bool,
) -> Result<Value, &'static str> {
    if guarded && request.expected_revision.is_none() && request.expected_value.is_none() {
        return Err("invalidArguments");
    }
    let database = database(root, &request.database_id)?;
    writable_database(root, scope, &database.database_id)?;
    let (note_id, path) = row(root, &database, &request.note_id)?;
    allowed(scope, &path)?;
    let all = properties(&database)?;
    let property = find_property(&all, &request.property_id)?;
    if !is_scalar(property) {
        return Err("unsupportedProperty");
    }
    let value = convert_for_write(property, &request.value)?;
    writable_key(property)?;
    let bytes = fs::read(&path).map_err(|_| "unavailable")?;
    let revision = raw_revision(&bytes);
    let text = String::from_utf8(bytes).map_err(|_| "invalidEncoding")?;
    let current = stored(&text, property);
    if guarded {
        if request
            .expected_revision
            .as_ref()
            .is_some_and(|expected| *expected != revision)
        {
            return Err("revisionConflict");
        }
        if let Some(expected) = &request.expected_value {
            check_expected(property, &current, expected)?;
        }
    } else if reading_is_guard && matches!(current, Stored::Unreadable(_)) {
        return Err("unreadableValue");
    }
    let row = describe(root, &database, &note_id)?;
    Ok(json!({
        "dryRun": true, "databaseId": database.database_id, "noteId": note_id,
        "handle": handle(&note_id), "title": row.title, "path": row.path,
        "propertyId": property.id(), "property": property.name(),
        "from": current.shown(property), "to": shown(property, value.as_ref()),
        "unreadable": matches!(current, Stored::Unreadable(_))
    }))
}

/// Reads the cell a value change would replace, and refuses what the change would refuse for any
/// reason but its guard: the row, the property and the value are checked, nothing is written.
pub fn peek_value(
    root: &Path,
    grant: &str,
    request: &super::SetDatabaseValue,
    reading_is_guard: bool,
) -> Result<Value, &'static str> {
    super::modules::Modules::require(root, super::modules::Module::Databases)?;
    let scope = crate::index::read_only::visible_folder(root, grant).map_err(|_| "accessDenied")?;
    plan_value_as(root, &scope, request, false, reading_is_guard)
}

/// [`super::preview`] of a value change: the same refusals as the real run, with its guard.
pub(super) fn preview_value(
    root: &Path,
    scope: &Path,
    request: &super::SetDatabaseValue,
) -> Result<Value, &'static str> {
    plan_value(root, scope, request, true)
}

/// A refused guard: the code and what it leaves to choose from or to see.
pub struct GuardRefusal {
    pub code: &'static str,
    pub detail: Map<String, Value>,
}

impl From<&'static str> for GuardRefusal {
    fn from(code: &'static str) -> Self {
        Self {
            code,
            detail: Map::new(),
        }
    }
}

/// Every `(property, value)` of `guards` must hold in the row text now, compared as `expectedValue`
/// is: `valueChanged` names the property and what it holds, an option that does not exist is
/// `unknownOption` with the options.
fn guard_cells(
    all: &[PropertyDefinition],
    text: &str,
    guards: &[(String, Value)],
) -> Result<(), GuardRefusal> {
    for (name, expected) in guards {
        let property = find_property(all, name).map_err(|code| GuardRefusal {
            code,
            detail: match code {
                "propertyNotFound" => json!({"properties": names(all.iter())})
                    .as_object()
                    .cloned()
                    .unwrap_or_default(),
                _ => Map::new(),
            },
        })?;
        if !is_scalar(property) {
            return Err("unsupportedProperty".into());
        }
        let current = stored(text, property);
        match check_expected(property, &current, expected) {
            Ok(()) => {}
            Err("valueChanged") => {
                return Err(GuardRefusal {
                    code: "valueChanged",
                    detail:
                        json!({"property": property.name(), "current": current.shown(property)})
                            .as_object()
                            .cloned()
                            .unwrap_or_default(),
                })
            }
            Err("unknownOption") => {
                return Err(GuardRefusal {
                    code: "unknownOption",
                    detail: options(property).as_object().cloned().unwrap_or_default(),
                })
            }
            Err(code) => return Err(code.into()),
        }
    }
    Ok(())
}

/// The guards of `amby db append --only-if`, checked against the text of a row of a database:
/// every cell must hold the value now. Read-only; the caller checks again on every retry, against
/// the exact text it then commits against.
pub fn guard_row(
    root: &Path,
    database_input: &str,
    text: &str,
    guards: &[(String, Value)],
) -> Result<(), GuardRefusal> {
    let database = database(root, database_input)?;
    let all = properties(&database)?;
    guard_cells(&all, text, guards)
}

/// What [`set_cells`] has worked out before it writes: every refusal is made here.
struct CellsPlan {
    database: DiscoveredDatabase,
    note_id: String,
    path: PathBuf,
    revision: String,
    from: Value,
    cells: Vec<(PropertyDefinition, Option<PropertyValue>)>,
}

fn plan_cells(
    root: &Path,
    scope: &Path,
    request: &super::SetCells,
) -> Result<CellsPlan, GuardRefusal> {
    let expected = request.expected_value.as_ref().ok_or("invalidArguments")?;
    let database = database(root, &request.database_id)?;
    writable_database(root, scope, &database.database_id)?;
    let (note_id, path) = row(root, &database, &request.note_id)?;
    allowed(scope, &path)?;
    let all = properties(&database)?;
    let mut targets = vec![(find_property(&all, &request.property_id)?, &request.value)];
    for cell in &request.also {
        targets.push((find_property(&all, &cell.property)?, &cell.value));
    }
    let mut cells = Vec::new();
    for (property, value) in targets {
        if property.kind() == "relation" {
            return Err(GuardRefusal {
                code: "relationValue",
                detail: json!({"property": property.name()})
                    .as_object()
                    .cloned()
                    .unwrap_or_default(),
            });
        }
        if !is_scalar(property) {
            return Err("unsupportedProperty".into());
        }
        if cells
            .iter()
            .any(|(known, _): &(PropertyDefinition, _)| known.id() == property.id())
        {
            return Err(GuardRefusal {
                code: "repeatedProperty",
                detail: json!({"property": property.name()})
                    .as_object()
                    .cloned()
                    .unwrap_or_default(),
            });
        }
        writable_key(property).map_err(|code| GuardRefusal {
            code,
            detail: json!({"property": property.name()})
                .as_object()
                .cloned()
                .unwrap_or_default(),
        })?;
        let converted = convert_for_write(property, value).map_err(|code| match code {
            "unknownOption" => GuardRefusal {
                code,
                detail: options(property).as_object().cloned().unwrap_or_default(),
            },
            code => code.into(),
        })?;
        cells.push((property.clone(), converted));
    }
    let bytes = fs::read(&path).map_err(|_| "unavailable")?;
    let revision = raw_revision(&bytes);
    let text = String::from_utf8(bytes).map_err(|_| "invalidEncoding")?;
    let mut guards = vec![(request.property_id.clone(), expected.clone())];
    guards.extend(
        request
            .only_if
            .iter()
            .map(|cell| (cell.property.clone(), cell.value.clone())),
    );
    guard_cells(&all, &text, &guards)?;
    let from = stored(&text, &cells[0].0).shown(&cells[0].0);
    Ok(CellsPlan {
        database,
        note_id,
        path,
        revision,
        from,
        cells,
    })
}

fn cells_output(plan: &CellsPlan) -> Vec<Value> {
    plan.cells
        .iter()
        .map(|(property, value)| json!({"property": property.name(), "to": shown(property, value.as_ref())}))
        .collect()
}

/// Changes one cell and writes more, guarded by more: the whole row in one publication under the
/// lease the caller holds, so the cells that were compared are the cells that are replaced.
pub fn set_cells(
    root: &Path,
    scope: &Path,
    watcher: &SelfWriteTracker,
    request: &super::SetCells,
) -> Result<Published, &'static str> {
    let plan = plan_cells(root, scope, request).map_err(|refusal| refusal.code)?;
    let client_id = ulid::Ulid::generate().to_string();
    let operation_id = super::operation_id(root, scope, "database-value", &client_id)?;
    let mut cells = Vec::new();
    for (property, value) in &plan.cells {
        cells.push(DatabaseValueMutation {
            note_id: plan.note_id.clone(),
            property_id: property.id().ok_or("unsupportedProperty")?.to_owned(),
            expected_revision: plan.revision.clone(),
            value_json: value
                .as_ref()
                .map(serde_json::to_string)
                .transpose()
                .map_err(|_| "invalidValue")?,
        });
    }
    let batch = DatabaseValueBatchRequest {
        expected_generation: 0,
        database_id: plan.database.database_id.clone(),
        operation_id,
        cells,
    };
    let result = apply_scoped_value_batch(root, watcher, &batch).map_err(batch_error)?;
    Ok(Published::one(
        json!({
            "databaseId": result.database_id, "revisions": result.revisions,
            "operationId": client_id, "hasWarnings": !result.warnings.is_empty(),
            "cells": cells_output(&plan)
        }),
        plan.path,
    ))
}

/// For a repeat after an unread answer, under the lease: the primary cell already holds the new
/// value, so the change may have been published, and the repeat is refused. Anything else the
/// request refuses is left to the run itself.
pub(super) fn refuse_if_applied(
    root: &Path,
    scope: &Path,
    request: &super::SetCells,
) -> Result<(), &'static str> {
    let Ok(plan) = plan_cells(root, scope, request) else {
        return Ok(());
    };
    let (property, value) = &plan.cells[0];
    if plan.from == shown(property, value.as_ref()) {
        return Err("valueChanged");
    }
    Ok(())
}

/// What [`set_cells`] would do, with the same refusals; nothing is written.
pub(super) fn preview_cells(
    root: &Path,
    scope: &Path,
    request: &super::SetCells,
) -> Result<Value, &'static str> {
    let plan = plan_cells(root, scope, request).map_err(|refusal| refusal.code)?;
    let row = describe(root, &plan.database, &plan.note_id)?;
    Ok(json!({
        "dryRun": true, "databaseId": plan.database.database_id, "noteId": plan.note_id,
        "handle": handle(&plan.note_id), "title": row.title, "path": row.path,
        "property": plan.cells[0].0.name(), "from": plan.from,
        "to": shown(&plan.cells[0].0, plan.cells[0].1.as_ref()),
        "cells": cells_output(&plan)
    }))
}

/// What a refused [`set_cells`] leaves to choose from or to see, found again after the refusal.
fn explain_cells(root: &Path, code: &str, request: &super::SetCells) -> Option<Value> {
    if code == "ambiguousDatabase" {
        let Found::Many(all) = find_database(root, &request.database_id).ok()? else {
            return None;
        };
        return Some(database_candidates(all));
    }
    let database = database(root, &request.database_id).ok()?;
    if code == "ambiguousNote" {
        let Found::Many(rows) = find_row(root, &database, &request.note_id).ok()? else {
            return None;
        };
        let paths: Vec<_> = rows.into_iter().map(|(_, path)| path).collect();
        return Some(json!({"candidates": paths}));
    }
    let all = properties(&database).ok()?;
    if code == "propertyNotFound" {
        return Some(json!({"properties": names(all.iter())}));
    }
    let (_, path) = row(root, &database, &request.note_id).ok()?;
    let text = fs::read_to_string(path).ok()?;
    let mut guards = vec![(request.property_id.clone(), request.expected_value.clone()?)];
    guards.extend(
        request
            .only_if
            .iter()
            .map(|cell| (cell.property.clone(), cell.value.clone())),
    );
    if let Err(refusal) = guard_cells(&all, &text, &guards) {
        if refusal.code == code {
            return Some(Value::Object(refusal.detail));
        }
    }
    if code == "unknownOption" {
        // The value itself, or one of the others, names an option the property does not have.
        let cells = std::iter::once((&request.property_id, &request.value)).chain(
            request
                .also
                .iter()
                .map(|cell| (&cell.property, &cell.value)),
        );
        for (name, value) in cells {
            let property = find_property(&all, name).ok()?;
            if convert(property, value) == Err("unknownOption") {
                return Some(options(property));
            }
        }
    }
    None
}

pub struct RowNote {
    pub database_id: String,
    pub note_id: String,
    pub path: String,
}

/// The note a row is, given by ID, title, path or handle. Mutating callers recheck the resolved
/// identities before writing, so a reused database name or path cannot select another row.
pub fn row_note(
    root: &Path,
    database_input: &str,
    row_input: &str,
) -> Result<RowNote, &'static str> {
    let found = database(root, database_input)?;
    let (id, path) = row(root, &found, row_input)?;
    Ok(RowNote {
        database_id: found.database_id,
        note_id: id,
        path: relative(root, &path)?,
    })
}

/// The raw revision of a row given by ID, title, path or handle.
pub fn row_revision(
    root: &Path,
    database_input: &str,
    row_input: &str,
) -> Result<String, &'static str> {
    let found = database(root, database_input)?;
    let (_, path) = row(root, &found, row_input)?;
    Ok(raw_revision(&fs::read(path).map_err(|_| "unavailable")?))
}

/// The database that owns a note, when there is one, with its properties.
fn owner(
    root: &Path,
    file: &Path,
) -> Result<Option<(DiscoveredDatabase, Vec<PropertyDefinition>)>, &'static str> {
    // Most notes are in no database: the folders say so without reading the vault.
    let in_container = file
        .ancestors()
        .skip(1)
        .take_while(|folder| folder.starts_with(root))
        .any(|folder| find_manifest_path(folder).is_some());
    if !in_container {
        return Ok(None);
    }
    let discovery = discover_vault(root).map_err(|_| "unavailable")?;
    let Some(id) = discovery
        .notes
        .iter()
        .find(|note| note.path == file)
        .and_then(|note| note.owner_database_id.clone())
    else {
        return Ok(None);
    };
    let Some(database) = discovery
        .databases
        .into_iter()
        .find(|database| database.database_id == id)
    else {
        return Ok(None);
    };
    let properties = properties(&database)?;
    Ok(Some((database, properties)))
}

/// The scalar property of the owning database that a note property of this name is.
pub(crate) fn row_property(
    root: &Path,
    file: &Path,
    name: &str,
) -> Result<Option<(DiscoveredDatabase, PropertyDefinition)>, &'static str> {
    let Some((database, all)) = owner(root, file)? else {
        return Ok(None);
    };
    match find_property(&all, name) {
        Ok(property) if is_scalar(property) => Ok(Some((database, property.clone()))),
        Err("ambiguousProperty") => Err("ambiguousProperty"),
        _ => Ok(None),
    }
}

/// What a note property edit on a database row turns into.
pub(super) enum RowEdit {
    /// The database wrote the value.
    Written,
    /// The property engine goes on, with the checked value.
    Continue(Value),
}

/// Checks a note property edit against the row's database, and writes it when the database owns
/// the header key as it is in the file. A changed type, a note without an ID and a key in another
/// spelling stay with the property engine, which edits that key in place.
pub(super) fn set_row_property(
    root: &Path,
    scope: &Path,
    watcher: &SelfWriteTracker,
    file: &Path,
    request: &super::properties::SetProperty,
    note_id: Option<&str>,
    text: &str,
) -> Result<RowEdit, &'static str> {
    let Some((database, property)) = row_property(root, file, &request.name)? else {
        return Ok(RowEdit::Continue(request.value.clone()));
    };
    let value = convert_for_write(&property, &request.value)?;
    let key = property.frontmatter_key().ok_or("unsupportedProperty")?;
    // A list or a mapping the property cannot read is not replaced behind the owner's back;
    // an unreadable plain value (`three` in a Number) is, as any value of a note property is.
    if matches!(stored(text, &property), Stored::Unreadable(raw) if raw.is_array() || raw.is_object())
    {
        return Err("unreadableValue");
    }
    let respelled = frontmatter::frontmatter_yaml_mapping(text)
        .map_err(|_| "invalidFrontmatter")?
        .is_some_and(|mapping| {
            mapping
                .keys()
                .filter_map(serde_yaml::Value::as_str)
                .any(|stored| stored != key && same(stored, key))
        });
    let Some(note_id) = note_id.filter(|_| request.property_type.is_none() && !respelled) else {
        let value = if is_choice(&property) {
            shown(&property, value.as_ref())
        } else {
            request.value.clone()
        };
        return Ok(RowEdit::Continue(value));
    };
    writable_database(root, scope, &database.database_id)?;
    let bytes = fs::read(file).map_err(|_| "unavailable")?;
    let operation_id = super::operation_id(
        root,
        scope,
        "database-value",
        &ulid::Ulid::generate().to_string(),
    )?;
    let batch = batch(
        &database,
        operation_id,
        note_id,
        &property,
        raw_revision(&bytes),
        value.as_ref(),
    )?;
    apply_scoped_value_batch(root, watcher, &batch).map_err(batch_error)?;
    Ok(RowEdit::Written)
}

pub(super) fn names<'a>(all: impl Iterator<Item = &'a PropertyDefinition>) -> Vec<&'a str> {
    all.filter_map(PropertyDefinition::name).collect()
}

/// What a refusal leaves to choose from: the options, the properties, the candidates or the
/// current value. Read after the refusal, so it needs nothing from the desktop's answer.
pub fn explain(root: &Path, code: &str, request: &Mutation) -> Map<String, Value> {
    explained(root, code, request).unwrap_or_default()
}

fn explained(root: &Path, code: &str, request: &Mutation) -> Option<Map<String, Value>> {
    let detail = match request {
        Mutation::SetDatabaseValue(request) => {
            if code == "ambiguousDatabase" {
                let Found::Many(all) = find_database(root, &request.database_id).ok()? else {
                    return None;
                };
                database_candidates(all)
            } else {
                let database = database(root, &request.database_id).ok()?;
                let all = properties(&database).ok()?;
                match code {
                    "ambiguousNote" => {
                        let Found::Many(rows) = find_row(root, &database, &request.note_id).ok()?
                        else {
                            return None;
                        };
                        let paths: Vec<_> = rows.into_iter().map(|(_, path)| path).collect();
                        json!({"candidates": paths})
                    }
                    "propertyNotFound" => json!({"properties": names(all.iter())}),
                    "unknownOption" => options(find_property(&all, &request.property_id).ok()?),
                    "statusRequired" => {
                        required_detail(find_property(&all, &request.property_id).ok()?)
                    }
                    "valueChanged" | "unreadableValue" | "unwritableProperty" => {
                        let property = find_property(&all, &request.property_id).ok()?;
                        let (_, path) = row(root, &database, &request.note_id).ok()?;
                        let text = fs::read_to_string(path).ok()?;
                        if code == "unwritableProperty" {
                            json!({"property": property.name()})
                        } else {
                            json!({"property": property.name(),
                                "current": stored(&text, property).shown(property)})
                        }
                    }
                    _ => return None,
                }
            }
        }
        Mutation::CreateDatabaseRowWith(request) => {
            Value::Object(super::database_new::explain(root, request)?)
        }
        Mutation::SetDatabaseCells(request) => explain_cells(root, code, request)?,
        Mutation::SetDatabaseRelation(request) => relation_detail(root, code, request)?,
        Mutation::CreateDatabaseView(request) => match code {
            "propertyNotFound" => {
                let database = database(root, &request.database_id).ok()?;
                json!({"properties": names(properties(&database).ok()?.iter())})
            }
            "invalidGroup" => {
                json!({"properties": super::database::groupable(root, &request.database_id)?})
            }
            "ambiguousDatabase" => {
                let Found::Many(all) = find_database(root, &request.database_id).ok()? else {
                    return None;
                };
                database_candidates(all)
            }
            _ => return None,
        },
        Mutation::SetProperty(request)
            if matches!(
                code,
                "unknownOption" | "unreadableValue" | "unwritableProperty" | "statusRequired"
            ) =>
        {
            let file =
                crate::index::read_only::visible_note(root, &request.path.replace('\\', "/"))
                    .ok()?;
            let (_, property) = row_property(root, &file, &request.name).ok()??;
            match code {
                "unknownOption" => options(&property),
                "statusRequired" => required_detail(&property),
                "unwritableProperty" => json!({"property": property.name()}),
                _ => {
                    let text = fs::read_to_string(&file).ok()?;
                    json!({"property": property.name(),
                        "current": stored(&text, &property).shown(&property)})
                }
            }
        }
        _ => return None,
    };
    match detail {
        Value::Object(detail) => Some(detail),
        _ => None,
    }
}

/// What a refused relation change leaves to choose from.
fn relation_detail(root: &Path, code: &str, request: &super::RelationValue) -> Option<Value> {
    if code == "ambiguousDatabase" {
        let Found::Many(all) = find_database(root, &request.database_id).ok()? else {
            return None;
        };
        return Some(database_candidates(all));
    }
    let database = database(root, &request.database_id).ok()?;
    let all = properties(&database).ok()?;
    match code {
        "propertyNotFound" => Some(json!({"properties": names(all.iter())})),
        "ambiguousNote" => {
            let paths = |rows: Vec<(String, String)>| -> Value {
                json!({"candidates": rows.into_iter().map(|(_, path)| path).collect::<Vec<_>>()})
            };
            if let Found::Many(rows) = find_row(root, &database, &request.note_id).ok()? {
                return Some(paths(rows));
            }
            let PropertyDefinition::Relation(fields) =
                find_property(&all, &request.property_id).ok()?
            else {
                return None;
            };
            let target = self::database(root, &fields.config.target_database_id).ok()?;
            request.target_note_ids.iter().find_map(|input| {
                match find_row(root, &target, input).ok()? {
                    Found::Many(rows) => Some(paths(rows)),
                    _ => None,
                }
            })
        }
        _ => None,
    }
}

pub(super) fn database_candidates(found: Vec<DiscoveredDatabase>) -> Value {
    let mut paths: Vec<_> = found
        .into_iter()
        .map(|database| database.relative_container_path)
        .collect();
    paths.sort();
    json!({"candidates": paths})
}

pub(super) fn options(property: &PropertyDefinition) -> Value {
    json!({"property": property.name(), "options": property.option_names()})
}

/// The parts of a cell change by their IDs, with the value as it will be stored and shown.
pub(crate) struct Cell {
    pub database_id: String,
    pub note_id: String,
    pub property_id: String,
    pub property_name: String,
    pub path: String,
    pub value: Value,
    pub shown: Value,
}

/// Resolves and checks a cell change without writing it. A row outside the caller's reach is
/// refused before anything is said about its value.
pub(crate) fn check(
    root: &Path,
    in_scope: &dyn Fn(&str) -> bool,
    database_id: &str,
    note_id: &str,
    property_id: &str,
    value: &Value,
) -> Result<Cell, &'static str> {
    let database = database(root, database_id)?;
    writable_database(root, root, &database.database_id)?;
    let (note_id, path) = row(root, &database, note_id)?;
    let path = relative(root, &path)?;
    if !in_scope(&path) {
        return Err("outsideWriteScope");
    }
    let all = properties(&database)?;
    let property = find_property(&all, property_id)?;
    if !is_scalar(property) {
        return Err("unsupportedProperty");
    }
    let value = convert_for_write(property, value)?;
    Ok(Cell {
        database_id: database.database_id.clone(),
        note_id,
        property_id: property.id().ok_or("unsupportedProperty")?.to_owned(),
        property_name: property.name().unwrap_or_default().to_owned(),
        path,
        shown: shown(property, value.as_ref()),
        value: serde_json::to_value(value).map_err(|_| "invalidValue")?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn property(kind: &str, config: Value) -> PropertyDefinition {
        serde_json::from_value(json!({"type": kind, "id": "01JC0000000000000000000011",
            "name": "P", "pageVisibility": "alwaysShow", "config": config}))
        .unwrap()
    }

    fn read(kind: &str, config: Value, header: &str) -> Stored {
        stored(&format!("---\nP: {header}\n---\n"), &property(kind, config))
    }

    #[test]
    fn a_value_the_type_cannot_read_is_not_an_empty_cell() {
        let status = json!({"options": [{"id": "01JC0000000000000000000021", "name": "Done",
            "color": "gray", "group": "complete"}]});
        // A Status with options is never empty: nothing stored reads as its default option.
        for header in ["~", "\"\"", "\"  \""] {
            assert!(
                matches!(
                    read("status", status.clone(), header),
                    Stored::Value(PropertyValue::Status { option_id, .. })
                        if option_id == "01JC0000000000000000000021"
                ),
                "{header}"
            );
        }
        // A Status without options keeps an empty cell empty.
        assert!(matches!(
            read("status", json!({"options": []}), "~"),
            Stored::Empty
        ));
        assert!(matches!(
            read("status", status.clone(), "[Done, Review]"),
            Stored::Unreadable(raw) if raw == json!(["Done", "Review"])
        ));
        assert!(matches!(
            read("status", status.clone(), "{a: 1}"),
            Stored::Unreadable(_)
        ));
        // A legacy option is still a value.
        assert!(matches!(read("status", status, "Legacy"), Stored::Value(_)));
        let number = json!({"format": "number", "currency": null});
        assert!(matches!(
            read("number", number.clone(), "three"),
            Stored::Unreadable(_)
        ));
        assert!(matches!(read("number", number, "3"), Stored::Value(_)));
        let flag = json!({});
        assert!(matches!(
            read("checkbox", flag.clone(), "maybe"),
            Stored::Unreadable(_)
        ));
        assert!(matches!(read("checkbox", flag, "true"), Stored::Value(_)));
        // An unreadable cell matches only a plain value that names it.
        let text = property("number", json!({"format": "number", "currency": null}));
        let raw = Stored::Unreadable(json!("three"));
        assert_eq!(
            check_expected(&text, &raw, &Value::Null),
            Err("valueChanged")
        );
        assert_eq!(check_expected(&text, &raw, &json!("three")), Ok(()));
    }

    /// What each scalar kind does with a stored value that reading would change or drop.
    #[test]
    fn a_read_that_loses_anything_is_unreadable() {
        let options = json!({"options": [
            {"id": "01JC0000000000000000000021", "name": "props", "color": "gray"},
            {"id": "01JC0000000000000000000022", "name": "characters", "color": "gray"}]});
        let unreadable = |kind: &str, config: &Value, header: &str| {
            matches!(read(kind, config.clone(), header), Stored::Unreadable(_))
        };
        let value = |kind: &str, config: &Value, header: &str| {
            matches!(read(kind, config.clone(), header), Stored::Value(_))
        };
        // Multi-select: items of another type, empty or repeated items, nested lists.
        for header in [
            "[1, 2]",
            "[props, 1]",
            "[props, {a: 1}]",
            "[props, [x]]",
            "[props, true]",
            "[\"\", props]",
            "[props, props]",
            "[props, PROPS]",
            "[props, ~]",
            "7",
            "{a: 1}",
        ] {
            assert!(unreadable("multiSelect", &options, header), "{header}");
        }
        for header in [
            "[props, characters]",
            "[props, legacy]",
            "props, x",
            "props",
            "[props]",
        ] {
            assert!(value("multiSelect", &options, header), "{header}");
        }
        assert!(unreadable("multiSelect", &options, "\"props,, x\""));
        assert!(unreadable("multiSelect", &options, "\"props, props\""));
        assert!(matches!(
            read("multiSelect", options.clone(), "[]"),
            Stored::Empty
        ));
        // Choices take text only.
        for kind in ["select", "status"] {
            for header in ["1", "true", "[a]", "{a: 1}", "!x a"] {
                assert!(unreadable(kind, &options, header), "{kind} {header}");
            }
            assert!(value(kind, &options, "props"), "{kind}");
        }
        // Text keeps text, a flag and a whole number; a decimal or a list changes.
        let text = json!({"multiline": false});
        for header in ["a", "5", "true"] {
            assert!(value("text", &text, header), "{header}");
        }
        for header in ["1.50", "[a]", "{a: 1}", "!x a"] {
            assert!(unreadable("text", &text, header), "{header}");
        }
        // A link is text.
        for header in ["5", "[a]", "true"] {
            assert!(unreadable("url", &json!({}), header), "{header}");
        }
        assert!(value("url", &json!({}), "https://a.b"));
        // A date is text or a mapping whose parts are text.
        let date = json!({"includeTime": false, "allowRange": true});
        for header in [
            "{start: 2026-01-01, end: [1]}",
            "{start: 2026-01-01, timeZone: 5}",
            "{start: 2026-01-01, from: 2026-01-02}",
            "{end: 2026-01-01}",
            "[2026]",
            "true",
            "{start: [1]}",
        ] {
            assert!(unreadable("date", &date, header), "{header}");
        }
        for header in [
            "2026-01-01",
            "{start: 2026-01-01, end: 2026-01-02, timeZone: UTC}",
            "{start: 2026-01-01, end: ~}",
            "{start: 2026-01-01, note: x}",
        ] {
            assert!(value("date", &date, header), "{header}");
        }
        // A number is a number, a flag is a flag.
        let number = json!({"format": "number", "currency": null});
        for header in ["three", "true", "[1]", "{a: 1}"] {
            assert!(unreadable("number", &number, header), "{header}");
        }
        for header in ["3", "-2.5", "\"7\""] {
            assert!(value("number", &number, header), "{header}");
        }
        for header in ["maybe", "2", "[true]", "{a: 1}", "!x true"] {
            assert!(unreadable("checkbox", &json!({}), header), "{header}");
        }
        for header in ["true", "false", "yes", "0", "1"] {
            assert!(value("checkbox", &json!({}), header), "{header}");
        }
    }
}
