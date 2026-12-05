//! MCP read tools for working inside a note and with its history (docs/mcp.md): the outline and
//! one section, the versions history keeps, and showing a note in desktop Amby. The edits are
//! shared write tools (`amby_core::tool_set::call_write`).

use std::path::Path;

use amby_core::index::read_only::visible_note;
use serde_json::{json, Value};

use crate::mcp_tools::{argument, validate_fields};

pub fn is_read(name: &str) -> bool {
    matches!(
        name,
        "get_outline" | "read_section" | "list_versions" | "read_version" | "open_in_amby"
    )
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
