//! Text edits as the tools run them: a prepared edit is previewed as a diff or published. Shared
//! by the CLI, the `amby mcp` server and the desktop AI panel.

use std::path::Path;

use serde::Serialize;
use similar::TextDiff;

use super::Patience;
use crate::note_edit::{Edit, EditKind};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditResult {
    pub path: String,
    pub changed: bool,
    pub dry_run: bool,
    pub snapshot_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diff: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diff_truncated: Option<bool>,
}

/// A check of the text an edit is about to be committed against; its refusal is the edit's.
pub type Guard<'a> = &'a dyn Fn(&str) -> Result<(), &'static str>;

/// [`execute_for`] without a note ID or guard. `patient` waits for a busy note (the CLI does;
/// the panel refuses at once).
#[allow(clippy::too_many_arguments)]
pub fn execute(
    root: &Path,
    scope: Option<&Path>,
    kind: EditKind,
    note: &str,
    content: &str,
    dry_run: bool,
    ai: bool,
    patient: bool,
) -> Result<EditResult, &'static str> {
    execute_for(
        root, scope, kind, note, content, dry_run, ai, patient, None, None,
    )
}

/// An edit of a note whose ID is known: every time the text is read, the note at the path
/// must still be that note, else nothing is written (`notFound`). `guard` sees the same text
/// every time, the text the commit then verifies, so a retry after a concurrent change asks it
/// again about the new text.
#[allow(clippy::too_many_arguments)]
pub fn execute_for(
    root: &Path,
    scope: Option<&Path>,
    kind: EditKind,
    note: &str,
    content: &str,
    dry_run: bool,
    ai: bool,
    patient: bool,
    expect_id: Option<&str>,
    guard: Option<Guard<'_>>,
) -> Result<EditResult, &'static str> {
    // Added text still belongs at the end of a note that has just changed, and a conflict means
    // nothing was published, so the edit is prepared again. A replacement is not repeated: it
    // was written against the text it would now overwrite.
    let mut patience = None;
    loop {
        let edit = Edit::prepare(root, note, scope, kind, content)?;
        if let Some(id) = expect_id {
            let same = edit
                .before()
                .is_some_and(|text| crate::frontmatter::parse_markdown(text).note_id() == Some(id));
            if !same {
                return Err("notFound");
            }
        }
        if let Some(guard) = guard {
            guard(edit.before().unwrap_or_default())?;
        }
        match finish(&edit, root, scope, dry_run, ai) {
            Err("revisionConflict")
                if patient
                    && kind == EditKind::Append
                    && patience.get_or_insert_with(Patience::new).pause() => {}
            other => return other,
        }
    }
}

/// Preview (a unified diff, bounded for AI) or publish a prepared edit.
pub fn finish(
    edit: &Edit,
    root: &Path,
    scope: Option<&Path>,
    dry_run: bool,
    ai: bool,
) -> Result<EditResult, &'static str> {
    let mut result = EditResult {
        path: edit.path().to_owned(),
        changed: edit.changed(),
        dry_run,
        snapshot_id: None,
        diff: None,
        diff_truncated: None,
    };
    if dry_run {
        let old_path = edit.before().map_or("/dev/null", |_| edit.path());
        let mut diff = TextDiff::from_lines(edit.before().unwrap_or(""), edit.after())
            .unified_diff()
            .header(old_path, edit.path())
            .to_string();
        if ai {
            // Keep tool output on the same scale as existing read operations.
            let limit = diff.char_indices().nth(20_000).map(|(i, _)| i);
            result.diff_truncated = Some(limit.is_some());
            if let Some(limit) = limit {
                diff.truncate(limit);
            }
        }
        result.diff = Some(diff);
    } else {
        result.snapshot_id = edit.commit(root, scope, ai)?;
    }
    Ok(result)
}
