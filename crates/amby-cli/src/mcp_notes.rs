//! MCP tools for working inside a note and with its history (docs/mcp.md): fragment edits,
//! the outline and one section, the versions history keeps, and showing a note in desktop Amby.

use std::path::Path;

use amby_core::index::read_only::visible_note;
use amby_core::note_edit::Edit;
use amby_core::note_section_edit::SectionEdit;
use serde_json::{json, Value};

use crate::mcp_tools::{argument, validate_fields};

pub fn is_read(name: &str) -> bool {
    matches!(
        name,
        "get_outline" | "read_section" | "list_versions" | "read_version" | "open_in_amby"
    )
}

pub fn is_write(name: &str) -> bool {
    matches!(name, "edit_note" | "edit_section" | "restore_version")
}

fn flag(arguments: &Value, name: &str) -> Result<bool, &'static str> {
    arguments
        .get(name)
        .map_or(Ok(false), |value| value.as_bool().ok_or("invalidArguments"))
}

fn text<'a>(arguments: &'a Value, name: &str) -> Result<&'a str, &'static str> {
    arguments
        .get(name)
        .and_then(Value::as_str)
        .ok_or("invalidArguments")
}

pub fn read(root: &Path, name: &str, arguments: &Value) -> Result<Value, &'static str> {
    match name {
        "get_outline" | "read_section" | "list_versions" | "read_version" => {
            amby_core::tool_set::note_read(root, name, arguments)
        }
        "open_in_amby" => {
            validate_fields(arguments, &["path"], &[])?;
            let path = argument(arguments, "path")?.replace('\\', "/");
            visible_note(root, &path)?;
            crate::launch::open(root, &path)?;
            Ok(json!({ "path": path, "requested": true }))
        }
        _ => Err("unknownTool"),
    }
}

pub fn write(
    root: &Path,
    scope: &Path,
    name: &str,
    arguments: &Value,
) -> Result<Value, &'static str> {
    match name {
        "edit_note" => {
            validate_fields(
                arguments,
                &["path", "oldText", "newText"],
                &["replaceAll", "dryRun"],
            )?;
            let path = argument(arguments, "path")?;
            let (edit, count) = Edit::prepare_replace(
                root,
                path,
                Some(scope),
                text(arguments, "oldText")?,
                text(arguments, "newText")?,
                flag(arguments, "replaceAll")?,
            )?;
            let result =
                crate::edit::finish(&edit, root, Some(scope), flag(arguments, "dryRun")?, true)?;
            let mut value = json!(result);
            value["replacements"] = json!(count);
            Ok(value)
        }
        "edit_section" => edit_section(root, scope, arguments),
        "restore_version" => {
            validate_fields(arguments, &["id"], &["dryRun"])?;
            amby_core::note_versions::restore(
                root,
                scope,
                argument(arguments, "id")?,
                flag(arguments, "dryRun")?,
            )
        }
        _ => Err("unknownTool"),
    }
}

/// The positions of `check` / `uncheck`: a non-empty list of whole numbers from 1.
fn positions(arguments: &Value, name: &str) -> Result<Vec<usize>, &'static str> {
    let Some(value) = arguments.get(name) else {
        return Ok(Vec::new());
    };
    let list = value
        .as_array()
        .filter(|list| !list.is_empty() && list.len() <= 100)
        .ok_or("invalidArguments")?;
    list.iter()
        .map(|item| {
            item.as_u64()
                .filter(|&position| position >= 1)
                .and_then(|position| usize::try_from(position).ok())
                .ok_or("invalidArguments")
        })
        .collect()
}

/// `edit_section`: exactly one of `append` and `replace`, or `check` and/or `uncheck`, as in
/// `amby section`.
fn edit_section(root: &Path, scope: &Path, arguments: &Value) -> Result<Value, &'static str> {
    validate_fields(
        arguments,
        &["path", "heading"],
        &[
            "occurrence",
            "append",
            "replace",
            "check",
            "uncheck",
            "dryRun",
        ],
    )?;
    let occurrence = match arguments.get("occurrence") {
        None => None,
        Some(value) => Some(
            value
                .as_u64()
                .filter(|&number| (1..=1000).contains(&number))
                .and_then(|number| usize::try_from(number).ok())
                .ok_or("invalidArguments")?,
        ),
    };
    let (check, uncheck) = (
        positions(arguments, "check")?,
        positions(arguments, "uncheck")?,
    );
    let has_items = !check.is_empty() || !uncheck.is_empty();
    let append = arguments
        .get("append")
        .map(|_| text(arguments, "append"))
        .transpose()?;
    let replace = arguments
        .get("replace")
        .map(|_| text(arguments, "replace"))
        .transpose()?;
    let section = match (append, replace, has_items) {
        (Some(text), None, false) => SectionEdit::Append(text),
        (None, Some(text), false) => SectionEdit::Replace(text),
        (None, None, true) => SectionEdit::Items {
            check: &check,
            uncheck: &uncheck,
        },
        _ => return Err("invalidArguments"),
    };
    let edit = Edit::prepare_section(
        root,
        argument(arguments, "path")?,
        Some(scope),
        argument(arguments, "heading")?,
        occurrence,
        &section,
    )?;
    let result = crate::edit::finish(&edit, root, Some(scope), flag(arguments, "dryRun")?, true)?;
    Ok(json!(result))
}
