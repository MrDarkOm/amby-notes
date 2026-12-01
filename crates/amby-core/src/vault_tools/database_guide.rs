//! `amby db guide`, and the desktop's "Copy instructions for an agent": one text, from the one
//! function in `database::agent_guide`. A read: nothing is written, not even a service file.

use std::fs;
use std::path::Path;

use crate::database::agent_guide::{is_safe_id, render, AgentGuide};
use crate::database::format::parse_manifest;

/// The instructions for the database `input` names (ID, title or folder, as for `db rows`). The
/// vault is named by its folder name only; no path of the machine is in the text.
pub fn read(root: &Path, input: &str) -> Result<AgentGuide, &'static str> {
    let database = super::database_values::database(root, input)?;
    if !is_safe_id(&database.database_id) {
        return Err("invalidDatabase");
    }
    let bytes = fs::read(&database.manifest_path).map_err(|_| "unavailable")?;
    let manifest = parse_manifest(&bytes).map_err(|_| "invalidDatabase")?.value;
    let vault = root
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(AgentGuide {
        database_id: database.database_id,
        name: manifest.name.clone(),
        path: database.relative_container_path,
        text: render(&vault, &manifest),
    })
}
