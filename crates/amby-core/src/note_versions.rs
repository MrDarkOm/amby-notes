//! The versions history keeps of a note, for the CLI and MCP: list them, read one, put one back.
//!
//! Reads cover every visible note. A restore stays inside the write scope, snapshots the current
//! text first (so the restore itself can be undone) and refuses while a structural operation is
//! unfinished. The desktop sees the restore as an ordinary external edit.

use std::path::Path;

use serde_json::{json, Value};

use crate::history;
use crate::history_error::HistoryError;
use crate::index::read_only::visible_note;
use crate::vault::scan::normalize_rel_path;

/// The most versions one listing returns; the newest come first.
pub const MAX_VERSIONS: usize = 50;
/// The largest version text returned whole.
pub const MAX_VERSION_BYTES: usize = 256 * 1024;

pub fn validate_id(id: &str) -> Result<(), &'static str> {
    id.parse::<ulid::Ulid>()
        .map(|_| ())
        .map_err(|_| "invalidArguments")
}

pub fn list(root: &Path, relative: &str) -> Result<Value, &'static str> {
    list_limited(root, relative, MAX_VERSIONS)
}

/// [`list`] with at most `limit` versions, newest first; `total` is the count history keeps.
pub fn list_limited(root: &Path, relative: &str, limit: usize) -> Result<Value, &'static str> {
    let relative = relative.replace('\\', "/");
    let path = visible_note(root, &relative)?;
    let versions = history::list_snapshots(root, &path).map_err(|_| "historyFailed")?;
    Ok(listing(&relative, versions, limit))
}

pub fn list_read_only(root: &Path, relative: &str, limit: usize) -> Result<Value, &'static str> {
    let path = visible_note(root, relative)?;
    let versions =
        history::list_snapshots_read_only(root, &path).map_err(|_| "historyUnavailable")?;
    Ok(listing(relative, versions, limit))
}

fn listing(relative: &str, versions: Vec<history::SnapshotEntry>, limit: usize) -> Value {
    let total = versions.len();
    let versions: Vec<_> = versions.into_iter().take(limit).collect();
    json!({ "path": relative, "versions": versions, "total": total })
}

pub fn read(root: &Path, id: &str) -> Result<Value, &'static str> {
    validate_id(id)?;
    let snapshot = history::read_snapshot_text(root, id).map_err(|_| "notFound")?;
    visible_note(root, &snapshot.source_path)?;
    if snapshot.content.len() > MAX_VERSION_BYTES {
        return Err("resultTooLarge");
    }
    Ok(json!({ "id": id, "path": snapshot.source_path, "content": snapshot.content }))
}

pub fn read_for_note(root: &Path, relative: &str, id: &str) -> Result<Value, &'static str> {
    let prepared = prepare_for_note(root, relative, id)?;
    if prepared.bytes.len() > MAX_VERSION_BYTES {
        return Err("resultTooLarge");
    }
    let content = String::from_utf8(prepared.bytes).map_err(|_| "invalidEncoding")?;
    Ok(json!({ "id": id, "path": relative, "content": content }))
}

fn prepare_for_note(
    root: &Path,
    relative: &str,
    id: &str,
) -> Result<history::PreparedSnapshotRestore, &'static str> {
    validate_id(id)?;
    let path = visible_note(root, relative)?;
    let bytes = history::read_note_snapshot(root, &path, id).map_err(|_| "notFound")?;
    Ok(history::PreparedSnapshotRestore { path, bytes })
}

/// The caller holds the vault lease or the active desktop's mutation gate for a real restore.
pub fn restore_for_note(
    root: &Path,
    relative: &str,
    id: &str,
    dry_run: bool,
) -> Result<Value, &'static str> {
    let prepared = prepare_for_note(root, relative, id)?;
    restore_prepared(root, root, id, dry_run, prepared)
}

/// Put a version back as the note's text. `scope` is the canonical write folder.
pub fn restore(root: &Path, scope: &Path, id: &str, dry_run: bool) -> Result<Value, &'static str> {
    validate_id(id)?;
    let prepared = if dry_run {
        history::prepare_snapshot_restore_read_only(root, id)
    } else {
        history::prepare_snapshot_restore(root, id)
    }
    .map_err(|_| "notFound")?;
    restore_prepared(root, scope, id, dry_run, prepared)
}

fn restore_prepared(
    root: &Path,
    scope: &Path,
    id: &str,
    dry_run: bool,
    prepared: history::PreparedSnapshotRestore,
) -> Result<Value, &'static str> {
    let relative = prepared
        .path
        .strip_prefix(root)
        .map(normalize_rel_path)
        .map_err(|_| "accessDenied")?;
    let current_path = visible_note(root, &relative)?;
    if current_path != prepared.path || !prepared.path.starts_with(scope) {
        return Err("accessDenied");
    }
    let current = std::fs::read(&prepared.path).map_err(|_| "notFound")?;
    let changed = current != prepared.bytes;
    let mut result = json!({
        "path": relative,
        "id": id,
        "changed": changed,
        "dryRun": dry_run,
        "sizeBytes": prepared.bytes.len(),
    });
    if changed && history::restore_needs_copy(&prepared.path).map_err(|_| "unavailable")? {
        if prepared
            .path
            .parent()
            .is_none_or(|parent| !parent.starts_with(scope))
        {
            return Err("accessDenied");
        }
        result["asCopy"] = json!(true);
    }
    if dry_run || !changed {
        return Ok(result);
    }
    crate::structural::ensure_clean_for_text_edit(root)?;
    let destination =
        history::commit_snapshot_restore(root, prepared).map_err(|error| match error {
            HistoryError::Changed => "revisionConflict",
            _ => "unavailable",
        })?;
    result["path"] = json!(normalize_rel_path(
        destination.strip_prefix(root).map_err(|_| "accessDenied")?
    ));
    result["restored"] = json!(true);
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::note_edit::{Edit, EditKind};
    use std::fs;

    fn vault() -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!("amby-versions-{}", ulid::Ulid::generate()));
        fs::create_dir_all(root.join("Inside")).unwrap();
        fs::create_dir_all(root.join("Outside")).unwrap();
        root.canonicalize().unwrap()
    }

    fn edit(root: &Path, note: &str, text: &str) -> String {
        Edit::prepare(root, note, None, EditKind::Write, text)
            .unwrap()
            .commit(root, None, true)
            .unwrap()
            .unwrap()
    }

    #[test]
    fn an_ai_edit_is_listed_read_and_undone_and_the_undo_is_itself_a_version() {
        let root = vault();
        fs::write(root.join("Inside/Note.md"), "first").unwrap();
        let id = edit(&root, "Inside/Note.md", "second");
        let listed = list(&root, "Inside/Note.md").unwrap();
        assert_eq!(listed["versions"][0]["id"], id);
        assert_eq!(listed["versions"][0]["reason"], history::AI_EDIT_REASON);
        assert_eq!(read(&root, &id).unwrap()["content"], "first");

        let scope = root.join("Inside");
        let preview = restore(&root, &scope, &id, true).unwrap();
        assert_eq!(preview["changed"], true);
        assert_eq!(
            fs::read_to_string(root.join("Inside/Note.md")).unwrap(),
            "second"
        );
        restore(&root, &scope, &id, false).unwrap();
        assert_eq!(
            fs::read_to_string(root.join("Inside/Note.md")).unwrap(),
            "first"
        );
        let after = list(&root, "Inside/Note.md").unwrap();
        assert_eq!(after["total"], 2);
        assert_eq!(after["versions"][0]["reason"], history::RESTORE_REASON);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_restore_outside_the_write_scope_is_refused() {
        let root = vault();
        fs::write(root.join("Outside/Note.md"), "first").unwrap();
        let id = edit(&root, "Outside/Note.md", "second");
        assert_eq!(
            restore(&root, &root.join("Inside"), &id, false),
            Err("accessDenied")
        );
        assert_eq!(
            fs::read_to_string(root.join("Outside/Note.md")).unwrap(),
            "second"
        );
        assert_eq!(read(&root, "not-an-id"), Err("invalidArguments"));
        fs::remove_dir_all(root).unwrap();
    }
}
