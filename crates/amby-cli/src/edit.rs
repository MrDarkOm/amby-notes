use std::fs;
use std::io::{self, Read};
use std::path::Path;

use amby_core::note_edit::{Edit, EditKind};
use serde::Serialize;
use similar::TextDiff;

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

pub fn read_input(file: Option<&Path>) -> Result<String, &'static str> {
    let bytes = match file {
        Some(file) => fs::read(file),
        None => {
            let mut bytes = Vec::new();
            io::stdin().lock().read_to_end(&mut bytes).map(|_| bytes)
        }
    }
    .map_err(|_| "unavailable")?;
    String::from_utf8(bytes).map_err(|_| "invalidEncoding")
}

pub fn execute(
    root: &Path,
    scope: Option<&Path>,
    kind: EditKind,
    note: &str,
    content: &str,
    dry_run: bool,
    ai: bool,
) -> Result<EditResult, &'static str> {
    execute_for(root, scope, kind, note, content, dry_run, ai, None, None)
}

/// A check of the text an edit is about to be committed against; its refusal is the edit's.
pub type Guard<'a> = &'a dyn Fn(&str) -> Result<(), &'static str>;

/// [`execute`] for a note whose ID is known: every time the text is read, the note at the path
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
            let same = edit.before().is_some_and(|text| {
                amby_core::frontmatter::parse_markdown(text).note_id() == Some(id)
            });
            if !same {
                return Err("notFound");
            }
        }
        if let Some(guard) = guard {
            guard(edit.before().unwrap_or_default())?;
        }
        match finish(&edit, root, scope, dry_run, ai) {
            Err("revisionConflict")
                if kind == EditKind::Append
                    && patience
                        .get_or_insert_with(crate::busy::Patience::new)
                        .pause() => {}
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

#[cfg(test)]
#[allow(
    clippy::unwrap_used,
    reason = "a fixture that cannot be set up fails the test"
)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn the_guard_is_checked_again_on_every_retry_against_the_text_the_commit_verifies() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let note = root.join("Row.md");
        let id = "01JD0000000000000000000001";
        fs::write(
            &note,
            format!("---\namby-id: {id}\nSession: A\n---\nBody\n"),
        )
        .unwrap();
        let calls = Cell::new(0);
        // The first look at the text is followed by another writer taking the task over: the
        // commit finds the text changed, the edit is prepared again, and the guard must be asked
        // again about the new text.
        let guard = |text: &str| {
            calls.set(calls.get() + 1);
            if calls.get() == 1 {
                fs::write(
                    &note,
                    format!("---\namby-id: {id}\nSession: B\n---\nBody\n"),
                )
                .unwrap();
            }
            if text.contains("Session: A") {
                Ok(())
            } else {
                Err("valueChanged")
            }
        };
        let result = execute_for(
            &root,
            None,
            EditKind::Append,
            "Row.md",
            "mine\n",
            false,
            false,
            Some(id),
            Some(&guard),
        );
        assert_eq!(result.err(), Some("valueChanged"));
        assert_eq!(calls.get(), 2, "asked again after the text changed");
        let text = fs::read_to_string(&note).unwrap();
        assert!(
            text.contains("Session: B") && !text.contains("mine"),
            "{text}"
        );
    }
}
