//! Read tools for vault hygiene and attachments, shared by the `amby mcp` server and the AI
//! panel. They read the whole vault: who may call them is decided by the caller.

use std::path::Path;

use base64::Engine as _;
use serde_json::{json, Value};

use super::{argument, validate_fields};
use crate::index::read_only::ReadVault;
use crate::vault_tools::attachments;

fn optional_limit(arguments: &Value) -> Result<usize, &'static str> {
    arguments.get("limit").map_or(Ok(100), |limit| {
        limit
            .as_u64()
            .filter(|n| (1..=1000).contains(n))
            .map(|n| n as usize)
            .ok_or("invalidArguments")
    })
}

fn optional_folder(arguments: &Value) -> Result<String, &'static str> {
    Ok(match arguments.get("folder") {
        None => String::new(),
        Some(_) => argument(arguments, "folder")?
            .replace('\\', "/")
            .trim_matches('/')
            .to_owned(),
    })
}

pub fn extra_read(root: &Path, name: &str, arguments: &Value) -> Result<Value, &'static str> {
    if name == "list_templates" {
        validate_fields(arguments, &[], &[])?;
        return super::daily::list(root);
    }
    let vault = ReadVault::open(root)?;
    match name {
        "find_orphans" | "list_unresolved_links" => {
            validate_fields(arguments, &[], &["folder", "limit"])?;
            let (folder, limit) = (optional_folder(arguments)?, optional_limit(arguments)?);
            if name == "find_orphans" {
                vault.orphans(&folder, limit)
            } else {
                vault.unresolved(&folder, limit)
            }
        }
        "get_note_info" | "list_attachments" => {
            validate_fields(arguments, &["id"], &[])?;
            let note = vault.note(argument(arguments, "id")?)?;
            if name == "get_note_info" {
                return vault.info(&note);
            }
            let file = Path::new(&note.path);
            let relative = file.strip_prefix(root).map_err(|_| "accessDenied")?;
            let relative = crate::vault::scan::normalize_rel_path(relative);
            let file = crate::index::read_only::visible_note(root, &relative)?;
            let content = std::fs::read_to_string(&file).map_err(|_| "invalidEncoding")?;
            Ok(json!({"note": relative, "attachments": attachments::list(root, &file, &content)}))
        }
        "read_attachment" => {
            validate_fields(arguments, &["path"], &[])?;
            let read = attachments::read(root, argument(arguments, "path")?)?;
            let data = base64::engine::general_purpose::STANDARD.encode(&read.bytes);
            let mut result = json!({"path": read.path, "mimeType": read.mime_type, "size": read.size, "kind": read.kind});
            if read.image {
                result[crate::mcp::EXTRA_CONTENT] =
                    json!([{"type":"image","data":data,"mimeType":read.mime_type}]);
            } else {
                result["data"] = json!(data);
            }
            Ok(result)
        }
        _ => Err("unknownTool"),
    }
}
