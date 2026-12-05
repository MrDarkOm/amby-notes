//! Read-side dispatch shared by the `amby mcp` server and the desktop AI panel. These
//! functions check arguments only; who may read what is decided by the caller.

use std::path::Path;

use serde_json::{json, Value};

use super::definitions::DOMAIN_READS;
use crate::vault_tools::{self, database_query::Query, modules::Modules};

pub fn argument<'a>(args: &'a Value, key: &str) -> Result<&'a str, &'static str> {
    args.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && s.len() <= 1024)
        .ok_or("invalidArguments")
}

pub fn validate_fields(
    arguments: &Value,
    required: &[&str],
    optional: &[&str],
) -> Result<(), &'static str> {
    let object = arguments.as_object().ok_or("invalidArguments")?;
    if !object
        .keys()
        .all(|key| required.contains(&key.as_str()) || optional.contains(&key.as_str()))
    {
        return Err("invalidArguments");
    }
    Ok(())
}

fn optional_string(args: &Value, key: &str) -> Result<Option<String>, &'static str> {
    args.get(key)
        .map(|_| argument(args, key).map(str::to_owned))
        .transpose()
}

pub fn domain_read(root: &Path, name: &str, arguments: &Value) -> Result<Value, &'static str> {
    domain_read_within(root, name, arguments, true)
}

/// A refused [`domain_read`]: its code and what it leaves to choose from.
pub fn explain_read(root: &Path, code: &str, name: &str, arguments: &Value, whole: bool) -> Value {
    let mut reply = json!({"error": code});
    if !matches!(
        name,
        "read_database" | "read_database_guide" | "query_database"
    ) {
        return reply;
    }
    let Ok(input) = argument(arguments, "databaseId") else {
        return reply;
    };
    let Ok(query) = Query::all(1).with_arguments(arguments) else {
        return reply;
    };
    let query = Query {
        whole_vault: whole,
        ..query
    };
    for (key, value) in vault_tools::database_query::explain(root, code, input, &query) {
        reply[key] = value;
    }
    reply
}

/// [`domain_read`] for a caller that may not be told titles outside the database it reads.
pub fn domain_read_within(
    root: &Path,
    name: &str,
    arguments: &Value,
    whole_vault: bool,
) -> Result<Value, &'static str> {
    let (_, _, fields, module) = DOMAIN_READS
        .iter()
        .find(|(tool, _, _, _)| *tool == name)
        .ok_or("unknownTool")?;
    if let Some(module) = module {
        Modules::require(root, *module)?;
    }
    let optional: &[&str] = if name == "query_database" {
        &["search", "cursor", "limit", "where", "sort"]
    } else {
        &[]
    };
    validate_fields(arguments, fields, optional)?;
    match name {
        "list_archive" => {
            let mut entries = crate::structural::archive_list(root)?;
            entries.retain(|entry| {
                entry.id.split('/').all(|part| {
                    !part.starts_with('.') && !crate::vault::scan::is_service_directory(part)
                })
            });
            let truncated = entries.len() > vault_tools::MAX_ITEMS;
            entries.truncate(vault_tools::MAX_ITEMS);
            Ok(json!({"entries":entries, "truncated": truncated}))
        }
        "list_modules" => Ok(Modules::read(root)?.list()),
        "list_databases" => vault_tools::database::list(root),
        "read_database" => vault_tools::database::read(root, argument(arguments, "databaseId")?),
        "read_database_guide" => {
            let guide =
                vault_tools::database_guide::read(root, argument(arguments, "databaseId")?)?;
            serde_json::to_value(guide).map_err(|_| "invalidArguments")
        }
        "query_database" => {
            let limit = arguments.get("limit").map_or(Ok(25), |limit| {
                limit
                    .as_u64()
                    .filter(|&n| n > 0 && n <= vault_tools::MAX_ITEMS as u64)
                    .ok_or("invalidArguments")
            })?;
            let query = Query {
                search: optional_string(arguments, "search")?,
                cursor: optional_string(arguments, "cursor")?,
                whole_vault,
                ..Query::all(limit as u32)
            }
            .with_arguments(arguments)?;
            vault_tools::database_query::run(root, argument(arguments, "databaseId")?, &query)
        }
        "list_workshops" => vault_tools::workshop::list(root),
        "read_workshop" => vault_tools::workshop::read(root, argument(arguments, "workshopId")?),
        "read_story" => vault_tools::workshop::read_story(root, argument(arguments, "storyId")?),
        _ => Err("unknownTool"),
    }
}

/// Outline, one section and the versions history keeps (`get_outline`, `read_section`,
/// `list_versions`, `read_version`). `path` must be a vault-relative note path.
pub fn note_read(root: &Path, name: &str, arguments: &Value) -> Result<Value, &'static str> {
    match name {
        "get_outline" => {
            validate_fields(arguments, &["path"], &[])?;
            crate::note_outline::outline(root, argument(arguments, "path")?)
        }
        "read_section" => {
            validate_fields(arguments, &["path", "heading"], &["occurrence"])?;
            let occurrence = match arguments.get("occurrence") {
                None => None,
                Some(value) => Some(
                    value
                        .as_u64()
                        .filter(|n| (1..=1000).contains(n))
                        .ok_or("invalidArguments")? as usize,
                ),
            };
            crate::note_outline::section(
                root,
                argument(arguments, "path")?,
                argument(arguments, "heading")?,
                occurrence,
            )
        }
        "list_versions" => {
            validate_fields(arguments, &["path"], &["limit"])?;
            let limit =
                arguments
                    .get("limit")
                    .map_or(Ok(crate::note_versions::MAX_VERSIONS), |limit| {
                        limit
                            .as_u64()
                            .filter(|n| (1..=1000).contains(n))
                            .map(|n| n as usize)
                            .ok_or("invalidArguments")
                    })?;
            crate::note_versions::list_limited(root, argument(arguments, "path")?, limit)
        }
        "read_version" => {
            validate_fields(arguments, &["id"], &[])?;
            crate::note_versions::read(root, argument(arguments, "id")?)
        }
        _ => Err("unknownTool"),
    }
}
