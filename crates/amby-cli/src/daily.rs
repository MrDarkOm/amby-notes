//! Templates and daily notes for the CLI and MCP (docs/cli.md): the implementation is shared with
//! the AI panel in [`amby_core::tool_set::daily`]; the CLI waits for a busy note.

use std::path::Path;

pub use amby_core::tool_set::daily::{list, Daily, Moment};
use serde_json::Value;

use crate::edit;

/// Create the note at `path` from a template.
pub fn new_from_template(
    root: &Path,
    scope: Option<&Path>,
    path: &str,
    template: &str,
    dry_run: bool,
    ai: bool,
) -> Result<edit::EditResult, &'static str> {
    amby_core::tool_set::daily::new_from_template(root, scope, path, template, dry_run, ai, true)
}

/// Open (create when missing) the note for one day, optionally appending text to it.
pub fn daily(
    root: &Path,
    scope: Option<&Path>,
    request: Daily<'_>,
    ai: bool,
) -> Result<Value, &'static str> {
    amby_core::tool_set::daily::daily(root, scope, request, ai, true)
}
