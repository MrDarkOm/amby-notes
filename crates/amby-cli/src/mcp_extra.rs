//! MCP read tools for vault hygiene and attachments, and the server's prompts (docs/mcp.md).

use std::path::Path;

use serde_json::{json, Value};

pub fn is_read(name: &str) -> bool {
    matches!(
        name,
        "find_orphans"
            | "list_unresolved_links"
            | "get_note_info"
            | "list_attachments"
            | "read_attachment"
            | "list_templates"
    )
}

pub fn read(root: &Path, name: &str, arguments: &Value) -> Result<Value, &'static str> {
    amby_core::tool_set::extra_read(root, name, arguments)
}

// ----- prompts -----

struct Prompt {
    name: &'static str,
    description: &'static str,
    argument: (&'static str, &'static str, bool),
    text: fn(&str) -> String,
}

const PROMPTS: [Prompt; 4] = [
    Prompt {
        name: "summarize_tag",
        description: "Summarize every note with a tag.",
        argument: ("tag", "The tag, without #.", true),
        text: |tag| {
            format!(
            "Use search_notes with tags [\"{tag}\"] (raise limit to 50) to find the notes tagged #{tag}. \
             Read each with read_note, then write a short summary grouped by theme, citing note paths. \
             Do not change any note."
        )
        },
    },
    Prompt {
        name: "tidy_folder",
        description: "Suggest tags, properties and moves for the notes of a folder.",
        argument: ("folder", "A vault-relative folder.", true),
        text: |folder| {
            format!(
            "List the notes of the folder \"{folder}\" with list_folder and read them with read_note and get_properties. \
             Propose consistent tags, properties and moves. Show the plan first; apply it only after I agree, \
             using bulk_set_property or bulk_move with dryRun before each real run."
        )
        },
    },
    Prompt {
        name: "fix_broken_links",
        description: "Find links to missing notes and propose fixes.",
        argument: (
            "folder",
            "Optional: only this vault-relative folder.",
            false,
        ),
        text: |folder| {
            format!(
            "Call list_unresolved_links{}. For each link, search_notes for a note that was probably meant \
             and propose either the correct target or a new note. Change nothing until I confirm; then edit \
             with write_note after reading the latest text.",
            if folder.is_empty() { String::new() } else { format!(" with folder \"{folder}\"") }
        )
        },
    },
    Prompt {
        name: "review_orphans",
        description: "Review notes nothing links to.",
        argument: (
            "folder",
            "Optional: only this vault-relative folder.",
            false,
        ),
        text: |folder| {
            format!(
            "Call find_orphans{}. Read each orphan and suggest which notes should link to it, which belong \
             in another folder, and which could be archived. Do not change anything without my confirmation.",
            if folder.is_empty() { String::new() } else { format!(" with folder \"{folder}\"") }
        )
        },
    },
];

pub fn prompts() -> Value {
    PROMPTS
        .iter()
        .map(|prompt| {
            let (name, description, required) = prompt.argument;
            json!({"name": prompt.name, "description": prompt.description,
                "arguments": [{"name": name, "description": description, "required": required}]})
        })
        .collect()
}

pub fn prompt(name: &str, arguments: &Value) -> Result<Value, &'static str> {
    let prompt = PROMPTS
        .iter()
        .find(|prompt| prompt.name == name)
        .ok_or("unknownPrompt")?;
    let (key, _, required) = prompt.argument;
    let value = arguments
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default();
    if required && value.is_empty() || value.len() > 256 || value.contains(['"', '\n']) {
        return Err("invalidArguments");
    }
    Ok(json!({
        "description": prompt.description,
        "messages": [{"role": "user", "content": {"type": "text", "text": (prompt.text)(value)}}]
    }))
}
