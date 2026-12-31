use std::fs;
use std::path::Path;

use serde_json::json;

use crate::database::format::{
    frontmatter_value_to_property_value, parse_manifest, prepare_json, raw_revision,
    resolve_property_yaml_value, PropertyDefinition, PropertyValue, SelectOption,
};
use crate::database::validation::validate_manifest;
use crate::frontmatter::{self};
use crate::self_write::{self, SelfWriteTracker};

use super::*;
use crate::database::failure::{FailureReason, OptionRefusal, Refusal};

/// Records store the option *name* in their frontmatter and find the option by
/// name or alias, so a renamed option keeps its old name as an alias: records
/// written before the rename still resolve to the same option.
pub(super) fn keep_old_name_as_alias(aliases: &mut Vec<String>, old_name: &str, new_name: &str) {
    if old_name.is_empty() || old_name == new_name {
        return;
    }
    if !aliases
        .iter()
        .any(|alias| alias.eq_ignore_ascii_case(old_name))
    {
        aliases.push(old_name.to_owned());
    }
}

/// A name always wins over an alias: an alias that equals any option's current
/// name is dropped so a name resolves to exactly one option.
pub(super) fn drop_aliases_taken_by_names<T>(
    options: &mut [T],
    parts: impl Fn(&mut T) -> (&String, &mut Vec<String>),
) {
    let names: Vec<String> = options
        .iter_mut()
        .map(|option| parts(option).0.to_lowercase())
        .collect();
    for option in options.iter_mut() {
        let (_, aliases) = parts(option);
        aliases.retain(|alias| !names.contains(&alias.to_lowercase()));
    }
}

pub(super) fn is_hex_color(color: &str) -> bool {
    color.len() == 7
        && color.starts_with('#')
        && color[1..].bytes().all(|byte| byte.is_ascii_hexdigit())
}

/// The color an option is written with. A stored value that is not `#rrggbb` (the level editor of
/// older builds wrote `blue`) stays as long as its option is not otherwise changed, and is
/// replaced once it is; no file is rewritten only to repair it.
fn written_color(requested: &str, changed: bool, others: &[&str]) -> String {
    if is_hex_color(requested) || !changed {
        requested.to_owned()
    } else if requested == "blue" {
        "#3b82f6".to_owned()
    } else {
        next_option_color(others).to_owned()
    }
}

/// An existing option may be sent back with the color it already has, whatever it is.
fn check_color(requested: &str, stored: &str) -> Result<(), Refusal> {
    if is_hex_color(requested) || requested == stored {
        Ok(())
    } else {
        Err(bad_color())
    }
}

fn bad_color() -> Refusal {
    Refusal::option(
        OptionRefusal::BadColor,
        "Option color must be a #rrggbb value",
    )
}

/// The Select or Multi-select option list after an edit, one entry per requested option:
/// what the option was (`None` for a new one), its name and its color. Unknown fields stay, a
/// renamed option keeps its former name, and a name wins over an alias.
pub(crate) fn plan_select_options(
    entries: &[(Option<&SelectOption>, &str, &str)],
) -> Vec<SelectOption> {
    let colors: Vec<&str> = entries.iter().map(|(_, _, color)| *color).collect();
    let mut next: Vec<SelectOption> = Vec::with_capacity(entries.len());
    for &(existing, name, color) in entries {
        let mut option = existing.cloned().unwrap_or_else(|| SelectOption {
            id: ulid::Ulid::generate().to_string(),
            name: String::new(),
            color: String::new(),
            aliases: Vec::new(),
            extra: Default::default(),
        });
        let changed = option.name != name;
        keep_old_name_as_alias(&mut option.aliases, &option.name, name);
        option.name = name.to_owned();
        option.color = written_color(color, changed, &colors);
        next.push(option);
    }
    drop_aliases_taken_by_names(&mut next, |option| (&option.name, &mut option.aliases));
    next
}

/// Validated names/colors of a requested option list, in the requested order.
/// The options new rows start with, kept next to the option list (`defaultOptionIds`); an older
/// build keeps the field as it is, and a removed option simply drops out of it.
pub(super) fn store_default_options(
    extra: &mut crate::database::format::ExtraFields,
    ids: Vec<String>,
) {
    if ids.is_empty() {
        extra.remove("defaultOptionIds");
    } else {
        extra.insert("defaultOptionIds".to_owned(), json!(ids));
    }
}

pub(crate) fn normalize_option_inputs(
    inputs: &[DatabaseOptionInput],
) -> Result<Vec<DatabaseOptionInput>, Refusal> {
    if inputs.len() > crate::database::validation::MAX_OPTIONS_PER_PROPERTY {
        return Err(Refusal::option(
            OptionRefusal::TooManyOptions,
            "Too many options",
        ));
    }
    let mut names = std::collections::HashSet::new();
    let mut ids = std::collections::HashSet::new();
    let mut normalized = Vec::with_capacity(inputs.len());
    for input in inputs {
        let name = input.name.trim();
        if name.is_empty() {
            return Err(Refusal::option(
                OptionRefusal::NameRequired,
                "Option name is required",
            ));
        }
        if !names.insert(name.to_lowercase()) {
            return Err(Refusal::option(
                OptionRefusal::NameTaken,
                "An option with this name already exists",
            ));
        }
        // An existing option is checked against its stored color once that is read.
        if input.id.is_none() && !is_hex_color(&input.color) {
            return Err(bad_color());
        }
        if let Some(id) = input.id.as_deref() {
            if !ids.insert(id.to_owned()) {
                return Err(Refusal::new(
                    FailureReason::InvalidConfig,
                    "Option ID is repeated",
                ));
            }
        }
        normalized.push(DatabaseOptionInput {
            id: input.id.clone(),
            name: name.to_owned(),
            color: if is_hex_color(&input.color) {
                input.color.to_ascii_lowercase()
            } else {
                input.color.clone()
            },
            group: input.group.clone(),
            is_default: input.is_default,
        });
    }
    Ok(normalized)
}

fn only_one_default() -> Refusal {
    Refusal::new(
        FailureReason::InvalidConfig,
        "Only one option can be the default",
    )
}

fn no_options() -> Refusal {
    Refusal::option(OptionRefusal::NoOptions, "This property has no options")
}

fn option_ids(value: Option<PropertyValue>) -> Vec<String> {
    match value {
        Some(PropertyValue::Select { option_id, .. } | PropertyValue::Status { option_id, .. }) => {
            vec![option_id]
        }
        Some(PropertyValue::MultiSelect { option_ids, .. }) => option_ids,
        _ => Vec::new(),
    }
}

/// Rows hold the option *name*, so an option that takes the (former) name of another one would
/// silently take over the rows that still say it. Refused while such a row exists. Rows are read
/// only when a name really changes hands; a row whose YAML cannot be parsed holds no value.
pub(crate) fn ensure_rows_keep_their_options(
    vault: &Path,
    database_id: &str,
    before: &PropertyDefinition,
    after: &PropertyDefinition,
) -> Result<(), Refusal> {
    let survives = |id: &str| after.options().iter().any(|(other, _, _)| *other == id);
    let changes_hands = before.options().iter().any(|(id, name, aliases)| {
        survives(id)
            && std::iter::once(*name)
                .chain(aliases.iter().map(String::as_str))
                .any(|label| {
                    before.find_option_id(label) == Some(*id)
                        && after.find_option_id(label).is_some_and(|new| new != *id)
                })
    });
    if !changes_hands {
        return Ok(());
    }
    let discovery = crate::database::discovery::discover_vault(vault)?;
    for note in discovery
        .notes
        .iter()
        .filter(|note| note.owner_database_id.as_deref() == Some(database_id))
    {
        let bytes = fs::read(&note.path).map_err(Refusal::io)?;
        let Ok(Some(mapping)) =
            frontmatter::frontmatter_yaml_mapping(&String::from_utf8_lossy(&bytes))
        else {
            continue;
        };
        let read = |property: &PropertyDefinition| {
            option_ids(
                resolve_property_yaml_value(&mapping, property)
                    .and_then(|yaml| frontmatter_value_to_property_value(yaml, property)),
            )
        };
        let moved = read(before)
            .iter()
            .zip(read(after))
            .any(|(old, new)| *old != new && survives(old));
        if moved {
            return Err(Refusal::option(
                OptionRefusal::FormerNameInUse,
                "A row still uses the former name of another option",
            ));
        }
    }
    Ok(())
}

/// Replaces the option list of a Select, Multi-select or Status property.
///
/// Values already stored in records are never rewritten: a removed option stays
/// referenced by its ID and is shown as a missing option (a diagnostic value),
/// so deleting an option can never lose data. An edit that would silently give a row another
/// option (a name that changes hands) is refused.
pub fn update_database_property_options(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &UpdateDatabasePropertyOptionsRequest,
) -> Result<UpdatedDatabasePropertyOptions, Refusal> {
    let inputs = normalize_option_inputs(&request.options)?;
    crate::database::recovery_scope::ensure_databases_writable(
        vault,
        &[request.database_id.as_str()],
    )?;
    let container = find_database_container(vault, &request.database_id)?;
    let manifest_path = crate::database::discovery::manifest_path_for_container(&container);
    let original = fs::read(&manifest_path).map_err(Refusal::io)?;
    let parsed = parse_manifest(&original)?;
    if parsed.revision != request.expected_manifest_revision {
        return Err(Refusal::new(
            FailureReason::RevisionConflict,
            "Manifest revision conflict",
        ));
    }
    if parsed.value.locked {
        return Err(Refusal::new(FailureReason::Locked, "Database is locked"));
    }

    let mut manifest = parsed.value.clone();
    let property = manifest
        .properties
        .iter_mut()
        .find(|property| property.id() == Some(request.property_id.as_str()))
        .ok_or_else(|| Refusal::option(OptionRefusal::PropertyNotFound, "Property not found"))?;
    let mut results = Vec::with_capacity(inputs.len());
    let mut default_ids: Vec<String> = Vec::new();
    let multiple = matches!(property, PropertyDefinition::MultiSelect(_));
    match property {
        PropertyDefinition::Select(fields) | PropertyDefinition::MultiSelect(fields) => {
            let previous = std::mem::take(&mut fields.config.options);
            let mut entries = Vec::with_capacity(inputs.len());
            for input in &inputs {
                let existing = match input.id.as_deref() {
                    Some(id) => Some(previous.iter().find(|option| option.id == id).ok_or_else(
                        || Refusal::new(FailureReason::InvalidConfig, "Unknown option"),
                    )?),
                    None => None,
                };
                if let Some(option) = existing {
                    check_color(&input.color, &option.color)?;
                }
                entries.push((existing, input.name.as_str(), input.color.as_str()));
            }
            let next = plan_select_options(&entries);
            for (option, input) in next.iter().zip(&inputs) {
                if input.is_default {
                    default_ids.push(option.id.clone());
                }
                results.push(DatabaseOptionResult {
                    id: option.id.clone(),
                    name: option.name.clone(),
                    color: option.color.clone(),
                    group: None,
                });
            }
            fields.config.options = next;
            if default_ids.len() > 1 && !multiple {
                return Err(only_one_default());
            }
            store_default_options(&mut fields.config.extra, default_ids);
        }
        PropertyDefinition::Status(fields) => {
            let previous = std::mem::take(&mut fields.config.options);
            let mut next = Vec::with_capacity(inputs.len());
            for input in &inputs {
                let existing = match input.id.as_deref() {
                    Some(id) => Some(previous.iter().find(|option| option.id == id).ok_or_else(
                        || Refusal::new(FailureReason::InvalidConfig, "Unknown option"),
                    )?),
                    None => None,
                };
                let group = input
                    .group
                    .clone()
                    .or_else(|| existing.map(|option| option.group.clone()))
                    .unwrap_or_else(|| "notStarted".to_owned());
                if !matches!(group.as_str(), "notStarted" | "inProgress" | "done") {
                    return Err(Refusal::option(
                        OptionRefusal::UnknownStatusGroup,
                        "Unknown status group",
                    ));
                }
                let mut option =
                    existing
                        .cloned()
                        .unwrap_or_else(|| crate::database::format::StatusOption {
                            id: ulid::Ulid::generate().to_string(),
                            name: String::new(),
                            color: String::new(),
                            group: group.clone(),
                            aliases: Vec::new(),
                            extra: Default::default(),
                        });
                if let Some(existing) = existing {
                    check_color(&input.color, &existing.color)?;
                }
                let changed = option.name != input.name || option.group != group;
                keep_old_name_as_alias(&mut option.aliases, &option.name, &input.name);
                option.name = input.name.clone();
                let colors: Vec<&str> = inputs.iter().map(|other| other.color.as_str()).collect();
                option.color = written_color(&input.color, changed, &colors);
                option.group = group;
                if input.is_default {
                    default_ids.push(option.id.clone());
                }
                results.push(DatabaseOptionResult {
                    id: option.id.clone(),
                    name: option.name.clone(),
                    color: option.color.clone(),
                    group: Some(option.group.clone()),
                });
                next.push(option);
            }
            drop_aliases_taken_by_names(&mut next, |option| (&option.name, &mut option.aliases));
            fields.config.options = next;
            if default_ids.len() > 1 {
                return Err(only_one_default());
            }
            store_default_options(&mut fields.config.extra, default_ids);
        }
        _ => return Err(no_options()),
    }

    let property_of = |manifest: &crate::database::format::DatabaseManifest| {
        manifest
            .properties
            .iter()
            .find(|property| property.id() == Some(request.property_id.as_str()))
            .cloned()
    };
    if let (Some(before), Some(after)) = (property_of(&parsed.value), property_of(&manifest)) {
        ensure_rows_keep_their_options(vault, &request.database_id, &before, &after)?;
    }

    let report = validate_manifest(&manifest);
    if !report.errors.is_empty() {
        return Err(Refusal::new(
            FailureReason::InvalidConfig,
            "Option update would make the database manifest invalid",
        ));
    }
    let prepared = prepare_json(&parsed, &manifest)?;
    let current = fs::read(&manifest_path).map_err(Refusal::io)?;
    if raw_revision(&current) != request.expected_manifest_revision {
        return Err(Refusal::new(
            FailureReason::RevisionConflict,
            "Manifest revision conflict",
        ));
    }
    crate::history::snapshot_before_write(
        vault,
        &manifest_path,
        &prepared.bytes,
        "database-schema",
    )
    .map_err(Refusal::storage)?;
    let write = watcher.prepare_write([(
        &manifest_path,
        self_write::fingerprint_for_bytes(&prepared.bytes),
    )]);
    if let Err(error) =
        crate::atomic_fs::replace_bytes(vault, &manifest_path, &current, &prepared.bytes)
    {
        watcher.cancel_prepared_write(&write);
        return Err(error.into());
    }
    watcher.confirm_prepared_write(&write);

    Ok(UpdatedDatabasePropertyOptions {
        database_id: request.database_id.clone(),
        property_id: request.property_id.clone(),
        manifest_revision: prepared.revision,
        options: results,
        warnings: Vec::new(),
    })
}

/// The complete option list of a Select, Multi-select or Status property with one option added
/// at the end, and that new option. Existing options keep their IDs, colors, groups and the
/// default flag. The color is the least used one of the palette unless given; a Status option
/// takes `group` (`notStarted` unless given); no other property has groups.
pub fn plan_added_option(
    property: &PropertyDefinition,
    name: &str,
    color: Option<&str>,
    group: Option<&str>,
) -> Result<(Vec<DatabaseOptionInput>, DatabaseOptionInput), Refusal> {
    let defaults = |extra: &crate::database::format::ExtraFields| -> Vec<String> {
        extra
            .get("defaultOptionIds")
            .and_then(serde_json::Value::as_array)
            .map(|ids| {
                ids.iter()
                    .filter_map(serde_json::Value::as_str)
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default()
    };
    let mut list: Vec<DatabaseOptionInput> = match property {
        PropertyDefinition::Select(fields) | PropertyDefinition::MultiSelect(fields) => {
            if group.is_some() {
                return Err(Refusal::option(
                    OptionRefusal::GroupOnlyForStatus,
                    "Only a Status option has a group",
                ));
            }
            let default_ids = defaults(&fields.config.extra);
            fields
                .config
                .options
                .iter()
                .map(|option| DatabaseOptionInput {
                    id: Some(option.id.clone()),
                    name: option.name.clone(),
                    color: option.color.clone(),
                    group: None,
                    is_default: default_ids.contains(&option.id),
                })
                .collect()
        }
        PropertyDefinition::Status(fields) => {
            let default_ids = defaults(&fields.config.extra);
            fields
                .config
                .options
                .iter()
                .map(|option| DatabaseOptionInput {
                    id: Some(option.id.clone()),
                    name: option.name.clone(),
                    color: option.color.clone(),
                    group: Some(option.group.clone()),
                    is_default: default_ids.contains(&option.id),
                })
                .collect()
        }
        _ => return Err(no_options()),
    };
    let name = name.trim();
    if name.is_empty() {
        return Err(Refusal::option(
            OptionRefusal::NameRequired,
            "Option name is required",
        ));
    }
    if list
        .iter()
        .any(|option| option.name.trim().to_lowercase() == name.to_lowercase())
    {
        return Err(Refusal::option(
            OptionRefusal::NameTaken,
            "An option with this name already exists",
        ));
    }
    let color = match color {
        Some(color) => color.to_ascii_lowercase(),
        None => {
            let used: Vec<&str> = list.iter().map(|option| option.color.as_str()).collect();
            next_option_color(&used).to_owned()
        }
    };
    let added = DatabaseOptionInput {
        id: None,
        name: name.to_owned(),
        color,
        group: matches!(property, PropertyDefinition::Status(_))
            .then(|| group.unwrap_or("notStarted").to_owned()),
        is_default: false,
    };
    list.push(added.clone());
    // The same checks as the option editor: names, colors and the group.
    normalize_option_inputs(&list)?;
    if let Some(group) = &added.group {
        if !matches!(group.as_str(), "notStarted" | "inProgress" | "done") {
            return Err(Refusal::option(
                OptionRefusal::UnknownStatusGroup,
                "Unknown status group",
            ));
        }
    }
    Ok((list, added))
}

/// Adds one option to the end of a property's list, against the manifest revision the caller
/// read. Everything else in the manifest, and every stored row value, stays as it was.
#[allow(clippy::too_many_arguments)]
pub fn add_database_property_option(
    vault: &Path,
    watcher: &SelfWriteTracker,
    database_id: &str,
    property_id: &str,
    expected_manifest_revision: &str,
    name: &str,
    color: Option<&str>,
    group: Option<&str>,
) -> Result<DatabaseOptionResult, Refusal> {
    crate::database::recovery_scope::ensure_databases_writable(vault, &[database_id])?;
    let container = find_database_container(vault, database_id)?;
    let manifest_path = crate::database::discovery::manifest_path_for_container(&container);
    let original = fs::read(&manifest_path).map_err(Refusal::io)?;
    let parsed = parse_manifest(&original)?;
    if parsed.revision != expected_manifest_revision {
        return Err(Refusal::new(
            FailureReason::RevisionConflict,
            "Manifest revision conflict",
        ));
    }
    let property = parsed
        .value
        .properties
        .iter()
        .find(|property| property.id() == Some(property_id))
        .ok_or_else(|| Refusal::option(OptionRefusal::PropertyNotFound, "Property not found"))?;
    let (options, _) = plan_added_option(property, name, color, group)?;
    let updated = update_database_property_options(
        vault,
        watcher,
        &UpdateDatabasePropertyOptionsRequest {
            expected_generation: 0,
            database_id: database_id.to_owned(),
            property_id: property_id.to_owned(),
            expected_manifest_revision: expected_manifest_revision.to_owned(),
            options,
        },
    )?;
    updated
        .options
        .into_iter()
        .last()
        .ok_or_else(|| Refusal::new(FailureReason::Failed, "The option list is empty"))
}
