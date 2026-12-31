//! Bring the index up to date for a handful of changed paths, without walking the vault.
//!
//! This is the same synchronisation as `sync_vault_with_changes` (the same reading of notes, the
//! same identity rules, the same writes), limited to the notes under the changed paths and to
//! the other notes whose identity they can affect. Whatever it cannot decide on its own it hands
//! back as `None`, and the caller runs the full synchronisation.

use super::error::IndexError;
use rusqlite::{Connection, OptionalExtension};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

use super::identity::{is_path_identity, is_sync_conflict_copy, CONFLICT_PREFIX};
use super::links::{build_note_lookup, resolve_links_for_note_with};
use super::sync::{
    assign_missing_identities, detect_moves, read_scanned_note, relink_history, resolve_scanned_id,
    upsert_scanned_note, IdentityProbe, SyncReport,
};
use crate::vault::scan::*;

/// A change that touches more notes than this is a bulk import; the full scan is the right tool.
const MAX_SCOPED_NOTES: usize = 2_000;

// Bound work even for deleted paths or attachments that match no note at all.
const MAX_SCOPED_PREFIXES: usize = 16_384;

// Drive both index probes from the JSON array. The slash is immediately before
// '0' in SQLite's binary collation, so A-old and A0 are outside A's subtree.
pub(super) const SCOPED_ROWS: &str = "
    SELECT n.path, n.id FROM json_each(?1) AS p CROSS JOIN notes AS n
    WHERE n.path = p.value
    UNION ALL
    SELECT n.path, n.id FROM json_each(?1) AS p CROSS JOIN notes AS n
    WHERE n.path >= (p.value || '/') AND n.path < (p.value || '0')";

fn scoped_rows(
    conn: &Connection,
    prefixes: &[String],
) -> Result<Option<BTreeMap<String, String>>, IndexError> {
    let mut rows = BTreeMap::new();
    let mut statement = conn.prepare_cached(SCOPED_ROWS)?;
    for chunk in prefixes.chunks(512) {
        let paths = serde_json::to_string(chunk)?;
        let found = statement.query_map([paths], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for entry in found {
            let (path, id) = entry?;
            rows.insert(path, id);
            if rows.len() > MAX_SCOPED_NOTES {
                return Ok(None);
            }
        }
    }
    Ok(Some(rows))
}

fn is_indexed_name(vault: &Path, relative: &str) -> bool {
    let path = abs_from_rel(vault, relative);
    is_markdown(&path) && file_name(&path) != "Metadata.md"
}

/// Does the walk of the vault skip this relative path (a hidden or reserved folder or file)?
fn is_skipped(relative: &Path) -> bool {
    relative.components().any(|part| {
        let name = part.as_os_str().to_string_lossy();
        name.starts_with('.') || is_reserved_directory(name.as_ref())
    })
}

pub fn sync_paths(
    conn: &Connection,
    vault: &Path,
    changed: &HashSet<PathBuf>,
) -> Result<Option<SyncReport>, IndexError> {
    if !vault.is_dir() {
        return Err(IndexError::Unscannable(format!(
            "Not a directory: {}",
            path_string(vault)
        )));
    }

    // 1. The notes to read: every note under a changed path that exists, and the paths whose
    //    rows have to be checked against the disk.
    let mut files = BTreeSet::<String>::new();
    let mut candidates = BTreeMap::new();
    for path in changed {
        // A path that is not under the vault (another spelling of it, say) cannot be trusted to
        // mean nothing: the full scan decides.
        let Ok(relative) = path.strip_prefix(vault) else {
            return Ok(None);
        };
        if relative.as_os_str().is_empty()
            || relative
                .components()
                .any(|c| matches!(c, std::path::Component::ParentDir))
        {
            return Ok(None);
        }
        if is_skipped(relative) {
            continue;
        }
        // The full scan never follows a symbolic link into a folder: only it decides about those.
        if path
            .ancestors()
            .take_while(|ancestor| *ancestor != vault)
            .any(|ancestor| {
                std::fs::symlink_metadata(ancestor)
                    .is_ok_and(|meta| meta.file_type().is_symlink() && ancestor.is_dir())
            })
        {
            return Ok(None);
        }
        let relative_path = normalize_rel_path(&relative.components().collect::<PathBuf>());
        if abs_from_rel(vault, &relative_path) != *path {
            return Ok(None);
        }
        // On an insensitive volume the OLD event can still resolve after a
        // case-only rename. A point patch cannot remove an entry that still
        // looks present. Let the full walk enumerate the stored spelling for
        // both the index and tree. Compare only below the (possibly aliased)
        // vault root, and never follow a resolved path as an input to a write.
        #[cfg(any(windows, target_os = "macos"))]
        if path
            .canonicalize()
            .is_ok_and(|actual| !actual.ends_with(relative))
        {
            return Ok(None);
        }
        candidates.insert(relative_path, path);
    }

    // Validate every event above, including symlinks hidden by a parent event.
    // Parents sort before their children, but siblings can intervene.
    let mut prefixes = Vec::new();
    for (relative_path, path) in &candidates {
        if relative_path
            .match_indices('/')
            .any(|(i, _)| candidates.contains_key(&relative_path[..i]))
        {
            continue;
        }
        if prefixes.len() == MAX_SCOPED_PREFIXES {
            return Ok(None);
        }
        prefixes.push(relative_path.clone());
        if path.is_dir() {
            for entry in WalkDir::new(path).into_iter().filter_entry(should_descend) {
                let entry = match entry {
                    Ok(entry) => entry,
                    // Only the full scan keeps the rows of a folder that cannot be entered.
                    Err(error) if error.io_error().is_some_and(|reason| !says_gone(reason)) => {
                        return Ok(None)
                    }
                    Err(error) => {
                        return Err(IndexError::Unscannable(format!(
                            "Cannot scan vault: {error}"
                        )))
                    }
                };
                if is_out_of_reach(entry.path()) {
                    return Ok(None);
                }
                if !entry.path().is_file() {
                    continue;
                }
                let inner = entry.path().strip_prefix(vault).map(normalize_rel_path)?;
                if is_indexed_name(vault, &inner) {
                    files.insert(inner);
                }
                if files.len() > MAX_SCOPED_NOTES {
                    return Ok(None);
                }
            }
        } else if path.is_file() && is_indexed_name(vault, relative_path) {
            files.insert(relative_path.clone());
        } else if is_out_of_reach(path) {
            return Ok(None);
        }
        if files.len() > MAX_SCOPED_NOTES {
            return Ok(None);
        }
    }

    // 2. Bound the number of statements separately from the number of matching notes.
    let Some(rows) = scoped_rows(conn, &prefixes)? else {
        return Ok(None);
    };

    // 3. Read the notes. A note that claims the id of a note outside the changed paths brings
    //    that note in, so the two are judged together exactly as a full scan judges them.
    let mut warnings = Vec::new();
    let mut notes = Vec::new();
    let mut kept_ids = HashSet::<String>::new();
    let mut scanned = BTreeSet::<String>::new();
    let mut queue = files.iter().cloned().collect::<Vec<_>>();
    while let Some(relative) = queue.pop() {
        if !scanned.insert(relative.clone()) {
            continue;
        }
        let path = abs_from_rel(vault, &relative);
        let FileStamp {
            mtime,
            mtime_ns,
            size,
        } = metadata_stamp(&path)?;
        let note = match read_scanned_note(
            &path,
            relative.clone(),
            mtime,
            mtime_ns,
            size,
            &mut warnings,
        ) {
            Ok(note) => note,
            // An unreadable note is reported and left out; its indexed version stays (CORE-02).
            Err(error) => {
                warnings.push(format!(
                    "{error}; the note is left out until it can be read"
                ));
                if let Some(id) = rows.get(&relative) {
                    kept_ids.insert(id.clone());
                }
                continue;
            }
        };
        if let Some(claimed) = note
            .parsed_id
            .as_deref()
            .filter(|_| !note.frontmatter_status.is_malformed())
        {
            let holder: Option<String> = conn
                .query_row("SELECT path FROM notes WHERE id = ?1", [claimed], |row| {
                    row.get(0)
                })
                .optional()?;
            if holder
                .as_ref()
                .is_some_and(|holder| is_out_of_reach(&abs_from_rel(vault, holder)))
            {
                return Ok(None);
            }
            if let Some(holder) = holder.filter(|holder| {
                holder != &note.rel_path
                    && !scanned.contains(holder)
                    && !is_skipped(Path::new(holder))
                    && is_indexed_name(vault, holder)
                    && abs_from_rel(vault, holder).is_file()
            }) {
                // A watcher may report only the NEW spelling. The old ID owner
                // then appears to be a second file. Reconcile aliases before
                // assigning conflict IDs, without folding distinct filenames.
                let owner_path = abs_from_rel(vault, &holder);
                if crate::bundle::same_filesystem_entry(&path, &owner_path)? {
                    return Ok(None);
                }
                queue.push(holder);
            }
        }
        notes.push(note);
        if notes.len() > MAX_SCOPED_NOTES {
            return Ok(None);
        }
    }

    // 4. The order a full scan uses: a note keeps its identity before a note that merely claims it.
    let mut db_by_id = HashMap::<String, String>::new();
    for note in &notes {
        if let Some(id) = &note.parsed_id {
            if let Some(path) = conn
                .query_row("SELECT path FROM notes WHERE id = ?1", [id], |row| {
                    row.get::<_, String>(0)
                })
                .optional()?
            {
                db_by_id.insert(id.clone(), path);
            }
        }
    }
    notes.sort_by_key(|note| {
        let priority = note
            .parsed_id
            .as_ref()
            .and_then(|id| db_by_id.get(id).map(|path| (path != &note.rel_path) as u8))
            .unwrap_or(1);
        (
            is_sync_conflict_copy(&note.rel_path) as u8,
            priority,
            note.rel_path.clone(),
        )
    });
    assign_missing_identities(vault, &mut notes)?;

    // 5. Write.
    let tx = conn.unchecked_transaction()?;
    let mut seen_ids = HashSet::new();
    let mut inserted = 0;
    let mut updated = 0;
    let mut path_to_id = HashMap::new();
    let mut upserted = Vec::new();
    let mut probes = Vec::new();
    for note in notes {
        let (id, duplicate) = resolve_scanned_id(vault, &note, &seen_ids, &mut warnings);
        // An id that other files already claim (rows under a path key) is not one note's alone:
        // its history is not moved. Files that claim it and are outside the changed paths are
        // not visible here; the full scan, which sees them, takes the same decision later.
        let contested = !is_path_identity(&id) && has_conflict_rows(&tx, &id)?;
        probes.push(IdentityProbe::new(&note, &id, duplicate || contested));
        if upsert_scanned_note(&tx, &id, &note)? {
            updated += 1;
        } else {
            inserted += 1;
        }
        seen_ids.insert(id.clone());
        path_to_id.insert(path_string(&note.path), id.clone());
        upserted.push(id);
    }

    seen_ids.extend(kept_ids);
    // Rows under the changed paths that no note on disk accounts for any more.
    let mut deleted = 0;
    for (path, id) in &rows {
        if seen_ids.contains(id) {
            continue;
        }
        // Another note claiming the id of one that goes would have to be promoted: that needs the
        // whole picture.
        if !is_path_identity(id) && has_conflict_rows(&tx, id)? {
            return Ok(None);
        }
        let _ = path;
        deleted += tx.execute("DELETE FROM notes WHERE id = ?1", [id])?;
    }

    if !upserted.is_empty() {
        let lookup = build_note_lookup(&tx)?;
        for id in &upserted {
            resolve_links_for_note_with(&tx, id, &lookup)?;
        }
    }
    // A rename from sync or outside Amby: the history follows (CORE-03), before the commit.
    relink_history(vault, &detect_moves(vault, &db_by_id, &probes));
    tx.commit()?;

    Ok(Some(SyncReport {
        inserted,
        updated,
        deleted,
        warnings,
        path_to_id,
    }))
}

/// Are there notes stored under a path key because they claim `id` too?
fn has_conflict_rows(conn: &Connection, id: &str) -> Result<bool, IndexError> {
    let prefix = format!("{CONFLICT_PREFIX}{id}:");
    let upper = format!("{CONFLICT_PREFIX}{id};");
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM notes WHERE id >= ?1 AND id < ?2)",
        [prefix, upper],
        |row| row.get::<_, bool>(0),
    )
    .map_err(IndexError::from)
}
