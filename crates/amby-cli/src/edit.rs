use std::env;
use std::fs;
use std::io::{self, Read};
use std::path::Path;
use std::process::Command;

use amby_core::note_edit::{Edit, EditKind, NoteSnapshot};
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

pub fn patch(
    root: &Path,
    note: &str,
    old: &str,
    new: &str,
    all: bool,
    dry_run: bool,
) -> Result<(EditResult, usize), &'static str> {
    let (edit, count) = Edit::prepare_replace(root, note, None, old, new, all)?;
    let result = finish(&edit, root, None, dry_run, false)?;
    Ok((result, count))
}

fn split_editor_command(raw: &str) -> Result<Vec<String>, &'static str> {
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut in_token = false;
    let mut quote: Option<char> = None;
    let mut chars = raw.chars().peekable();
    while let Some(ch) = chars.next() {
        match quote {
            Some('"') => match ch {
                '"' => quote = None,
                '\\' if chars.peek() == Some(&'"') => {
                    if let Some(escaped) = chars.next() {
                        current.push(escaped);
                    }
                }
                other => current.push(other),
            },
            Some('\'') => {
                if ch == '\'' {
                    quote = None;
                } else {
                    current.push(ch);
                }
            }
            Some(_) => unreachable!(),
            None => match ch {
                '"' | '\'' => {
                    quote = Some(ch);
                    in_token = true;
                }
                c if c.is_whitespace() => {
                    if in_token {
                        parts.push(std::mem::take(&mut current));
                        in_token = false;
                    }
                }
                other => {
                    current.push(other);
                    in_token = true;
                }
            },
        }
    }
    if quote.is_some() {
        return Err("editorUnavailable");
    }
    if in_token {
        parts.push(current);
    }
    if parts.is_empty() || parts[0].is_empty() {
        return Err("editorUnavailable");
    }
    Ok(parts)
}

fn resolve_editor() -> Result<(String, Vec<String>), &'static str> {
    let raw = env::var("VISUAL")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .or_else(|| {
            env::var("EDITOR")
                .ok()
                .filter(|value| !value.trim().is_empty())
        })
        .ok_or("editorUnavailable")?;
    let mut parts = split_editor_command(&raw)?;
    let program = parts.remove(0);
    Ok((program, parts))
}

/// Open a note's body in `$VISUAL` or `$EDITOR` via a temporary `.md` file,
/// then commit back through `amby-core::note_edit` so untouched frontmatter/BOM
/// stays intact and concurrent changes fail with `revisionConflict`.
pub fn interactive(root: &Path, note: &str, dry_run: bool) -> Result<EditResult, &'static str> {
    let (program, args) = resolve_editor()?;
    let snapshot = NoteSnapshot::open(root, note, None)?;
    let dir = tempfile::Builder::new()
        .prefix("amby-edit-")
        .tempdir()
        .map_err(|_| "unavailable")?;
    let file_name = Path::new(snapshot.path())
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty() && name.ends_with(".md"))
        .unwrap_or("note.md");
    let temp_path = dir.path().join(file_name);
    fs::write(&temp_path, snapshot.body()).map_err(|_| "unavailable")?;
    let status = Command::new(&program)
        .args(&args)
        .arg(&temp_path)
        .status()
        .map_err(|_| "editorUnavailable")?;
    if !status.success() {
        return Err("editorFailed");
    }
    let bytes = fs::read(&temp_path).map_err(|_| "unavailable")?;
    let edited = String::from_utf8(bytes).map_err(|_| "invalidEncoding")?;
    let edit = snapshot.prepare_write(&edited)?;
    finish(&edit, root, None, dry_run, false)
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

    #[test]
    fn split_editor_command_handles_quotes_and_windows_paths() {
        assert_eq!(
            split_editor_command("code --wait"),
            Ok(vec!["code".to_owned(), "--wait".to_owned()])
        );
        assert_eq!(
            split_editor_command(r#""C:\Program Files\VS Code\Code.exe" --wait --new-window"#),
            Ok(vec![
                r"C:\Program Files\VS Code\Code.exe".to_owned(),
                "--wait".to_owned(),
                "--new-window".to_owned(),
            ])
        );
        assert_eq!(
            split_editor_command("'my editor' -n"),
            Ok(vec!["my editor".to_owned(), "-n".to_owned()])
        );
        assert_eq!(split_editor_command("   "), Err("editorUnavailable"));
        assert_eq!(split_editor_command("\"unclosed"), Err("editorUnavailable"));
    }
}
