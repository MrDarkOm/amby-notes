use super::error::IndexError;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use ulid::Ulid;
use walkdir::WalkDir;

use super::identity::{
    conflict_copy_is_duplicate, conflict_id, is_path_identity, is_sync_conflict_copy, opaque_id,
    CONFLICT_PREFIX,
};
use super::links::{extract_links, resolve_links};
use super::note_index::{list_notes, searchable_text, IndexedNote};
use super::ordered_read::{read_in_order, Limits};
use super::tags::extract_tags;
use crate::frontmatter;
use crate::history;
use crate::vault::scan::*;
use crate::vault::tree::{build_tree, TreeItem};
use crate::vault_context::OpeningStage;

#[derive(Serialize, Clone, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub inserted: usize,
    pub updated: usize,
    pub deleted: usize,
    pub warnings: Vec<String>,
    /// Not sent to the window: the tree names the same ids, and in a large vault this is most of
    /// what is left of the answer. The core still reads the paths.
    #[serde(skip)]
    pub path_to_id: HashMap<String, String>,
}

#[derive(Serialize, Clone, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LoadVaultResult {
    pub generation: u64,
    pub vault_path: String,
    pub tree: Vec<TreeItem>,
    /// Not sent to the window: the tree has what it needs, and in a large vault this is a third of
    /// the answer.
    #[serde(skip)]
    pub notes: Vec<IndexedNote>,
    pub sync: SyncReport,
}

pub type DbSnapshot = (HashMap<String, String>, HashMap<String, String>);

pub fn db_snapshot(conn: &Connection) -> Result<DbSnapshot, IndexError> {
    let mut by_id = HashMap::new();
    let mut by_path = HashMap::new();
    let mut stmt = conn.prepare("SELECT id, path FROM notes")?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    for row in rows {
        let (id, path) = row?;
        by_path.insert(path.clone(), id.clone());
        by_id.insert(id, path);
    }
    Ok((by_id, by_path))
}

/// The ID and title of every note that the index may be trusted about while its file has the same
/// time and size, by path. Notes without an ID of their own are left out: their text says why.
pub(crate) fn indexed_notes(conn: &Connection) -> Result<HashMap<String, KnownNote>, IndexError> {
    let identity_version: Option<String> = conn
        .query_row(
            "SELECT value FROM index_metadata WHERE key = 'identity_version'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    if identity_version.as_deref() != Some("4") {
        return Ok(HashMap::new());
    }
    let mut stamps = db_path_stamps(conn)?;
    let mut statement = conn.prepare("SELECT path, title FROM notes")?;
    let rows = statement.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get(1)?)))?;
    let mut notes = HashMap::with_capacity(stamps.len());
    for row in rows {
        let (path, title) = row?;
        if let Some((note_id, mtime_ns, size)) = stamps.remove(&path) {
            let note = KnownNote {
                note_id,
                title,
                mtime_ns,
                size,
            };
            notes.insert(path, note);
        }
    }
    Ok(notes)
}

pub(crate) struct KnownNote {
    pub(crate) note_id: String,
    pub(crate) title: String,
    pub(crate) mtime_ns: i64,
    pub(crate) size: i64,
}

pub fn db_path_stamps(
    conn: &Connection,
) -> Result<HashMap<String, (String, i64, i64)>, IndexError> {
    let mut map = HashMap::new();
    let mut conflicted_ids = HashSet::new();
    let mut stmt = conn.prepare("SELECT path, id, mtime_ns, size FROM notes")?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, Option<i64>>(2)?,
            row.get::<_, i64>(3)?,
        ))
    })?;
    for row in rows {
        let (path, id, mtime, size) = row?;
        // Conflicts must be re-read so resolution and warnings survive reloads.
        if !is_path_identity(&id) {
            if let Some(mtime_ns) = mtime {
                map.insert(path, (id, mtime_ns, size));
            }
        } else if let Some((claimed, _)) = id
            .strip_prefix(CONFLICT_PREFIX)
            .and_then(|suffix| suffix.split_once(':'))
        {
            conflicted_ids.insert(claimed.to_string());
        }
    }
    map.retain(|_, (id, _, _)| !conflicted_ids.contains(id));
    Ok(map)
}

/// Read one changed or new note from disk for the index. Malformed YAML is recoverable text;
/// callers distinguish an unreadable note from an absent one to preserve cached rows.
pub(super) fn read_scanned_note(
    path: &Path,
    rel_path: String,
    mtime: i64,
    mtime_ns: Option<i64>,
    size: i64,
    warnings: &mut Vec<String>,
) -> Result<ScannedNote, IndexError> {
    let parsed = frontmatter::read_markdown(path)
        .map_err(|error| format!("Failed to read {}: {error}", path_string(path)))?;
    if let Some(error) = &parsed.parse_error {
        warnings.push(format!(
            "Invalid frontmatter in {}: {error}; text remains indexed",
            path_string(path)
        ));
    }
    let parsed_id = parsed.note_id().map(str::to_string);
    Ok(ScannedNote {
        frontmatter_status: parsed.frontmatter_status,
        path: path.to_path_buf(),
        rel_path,
        parsed_id,
        display_title: parsed.display_title.clone(),
        identity_error: parsed.indexing_identity_error(),
        body: parsed.body,
        frontmatter_tags: parsed.frontmatter_tags,
        mtime,
        mtime_ns,
        size,
        unchanged: false,
    })
}

pub fn scan_disk(
    vault: &Path,
    prev: &HashMap<String, (String, i64, i64)>,
    unreadable: &mut Vec<String>,
    warnings: &mut Vec<String>,
) -> Result<Vec<ScannedNote>, IndexError> {
    scan_disk_entries(
        vault,
        prev,
        unreadable,
        warnings,
        WalkDir::new(vault).into_iter().filter_entry(should_descend),
    )
}

/// Begins the warning that names a folder the scan could not enter; its path in the vault follows.
/// The window reads it (`unreadable-folders.ts`).
pub const CLOSED_FOLDER_WARNING: &str = "closed-folder:";

enum Found {
    Note(PathBuf, String),
    /// A folder that is there and cannot be entered. What is in it is unknown, not gone.
    ClosedFolder(String),
}

fn found_in<'a>(
    vault: &'a Path,
    entries: impl Iterator<Item = walkdir::Result<walkdir::DirEntry>> + 'a,
) -> impl Iterator<Item = Result<Found, IndexError>> + 'a {
    entries.filter_map(move |entry| {
        let entry = match entry {
            Ok(entry) => entry,
            Err(error) => {
                if let Some(folder) = closed_folder(&error) {
                    let relative = folder.strip_prefix(vault).map(normalize_rel_path);
                    return Some(relative.map(Found::ClosedFolder).map_err(IndexError::from));
                }
                return Some(Err(IndexError::Unscannable(format!(
                    "Cannot scan vault: {error}"
                ))));
            }
        };
        let regular = entry.file_type().is_file();
        let path = entry.into_path();
        if !is_markdown(&path) || file_name(&path) == "Metadata.md" || !(regular || path.is_file())
        {
            return None;
        }
        let rel = path
            .strip_prefix(vault)
            .map(normalize_rel_path)
            .map_err(IndexError::from);
        Some(rel.map(|rel| Found::Note(path, rel)))
    })
}

/// The stamp of a note the scan has just listed. `Err` inside: the note is there and cannot be
/// reached (its folder can be listed but not entered).
fn stamp_of_listed(path: &Path) -> Result<Result<FileStamp, IndexError>, IndexError> {
    match metadata_stamp(path) {
        Ok(stamp) => Ok(Ok(stamp)),
        Err(error) if says_gone(&error) => Err(error.into()),
        Err(error) => Ok(Err(IndexError::Unscannable(format!(
            "Failed to read {}: {error}",
            path_string(path)
        )))),
    }
}

/// The ids of the notes that could not be read, or are in a folder that could not be entered.
fn ids_out_of_reach(by_id: &HashMap<String, String>, unreadable: &[String]) -> HashSet<String> {
    if unreadable.is_empty() {
        return HashSet::new();
    }
    let unreadable: HashSet<&Path> = unreadable.iter().map(Path::new).collect();
    by_id
        .iter()
        .filter(|(_, path)| {
            Path::new(path)
                .ancestors()
                .any(|at| unreadable.contains(at))
        })
        .map(|(id, _)| id.clone())
        .collect()
}

pub(super) fn scan_disk_entries(
    vault: &Path,
    prev: &HashMap<String, (String, i64, i64)>,
    unreadable: &mut Vec<String>,
    warnings: &mut Vec<String>,
    entries: impl Iterator<Item = walkdir::Result<walkdir::DirEntry>>,
) -> Result<Vec<ScannedNote>, IndexError> {
    let mut notes = Vec::new();
    for entry in found_in(vault, entries) {
        let (path, rel_path) = match entry? {
            Found::Note(path, rel_path) => (path, rel_path),
            Found::ClosedFolder(folder) => {
                warnings.push(format!("{CLOSED_FOLDER_WARNING}{folder}"));
                unreadable.push(folder);
                continue;
            }
        };
        let path = path.as_path();
        let FileStamp {
            mtime,
            mtime_ns,
            size,
        } = match stamp_of_listed(path)? {
            Ok(stamp) => stamp,
            Err(error) => {
                let folder = rel_path.rsplit_once('/').map_or("", |(folder, _)| folder);
                let closed = format!("{CLOSED_FOLDER_WARNING}{folder}");
                if !warnings.contains(&closed) {
                    warnings.push(closed);
                }
                warnings.push(format!(
                    "{error}; the note is left out until it can be read"
                ));
                unreadable.push(rel_path);
                continue;
            }
        };

        if let Some((id, prev_mtime, prev_size)) = prev.get(&rel_path) {
            if Some(*prev_mtime) == mtime_ns && *prev_size == size {
                notes.push(ScannedNote {
                    frontmatter_status: crate::model::FrontmatterStatus::Valid,
                    path: path.to_path_buf(),
                    rel_path,
                    parsed_id: Some(id.clone()),
                    display_title: None,
                    identity_error: None,
                    body: String::new(),
                    frontmatter_tags: Vec::new(),
                    mtime,
                    mtime_ns,
                    size,
                    unchanged: true,
                });
                continue;
            }
        }

        match read_scanned_note(path, rel_path.clone(), mtime, mtime_ns, size, warnings) {
            Ok(note) => notes.push(note),
            // One unreadable note (not UTF-8, no access) is reported and left out; it must not stop
            // the whole vault from loading. Its row, if indexed before, is kept as it is (CORE-02).
            Err(error) => {
                warnings.push(format!(
                    "{error}; the note is left out until it can be read"
                ));
                unreadable.push(rel_path);
            }
        }
    }
    notes.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
    Ok(notes)
}

/// Give a note without an `amby-id` one, in its file (the only write the index makes to a note).
/// A note that cannot take one (broken header, unusable id) is indexed under a path key instead.
pub(super) fn assign_missing_identities(
    vault: &Path,
    notes: &mut [ScannedNote],
) -> Result<(), IndexError> {
    if !notes.iter().any(needs_identity) {
        return Ok(());
    }
    // An incomplete structural change may name these exact bytes for recovery.
    assign_identities_locked(vault, notes, crate::paths::lock_text_write(vault)?)
}

fn assign_identities_locked(
    vault: &Path,
    notes: &mut [ScannedNote],
    _text_write: crate::paths::TextWriteLock,
) -> Result<(), IndexError> {
    crate::structural::ensure_clean_for_text_edit(vault).map_err(str::to_owned)?;
    // Bound the extra text retained while sharing a history manifest write. A
    // single large note gets its own batch. Keep scan order across batches.
    let mut batch = Vec::new();
    let mut bytes = 0;
    for note in notes.iter_mut().filter(|note| needs_identity(note)) {
        let id = Ulid::generate().to_string();
        let content = fs::read_to_string(&note.path)?;
        let next = match frontmatter::body_with_id(&content, &id) {
            Ok(next) => next,
            Err(error) => {
                note.identity_error = Some(error.message);
                continue;
            }
        };
        if !batch.is_empty() && (batch.len() >= 64 || bytes + next.len() > 4 * 1024 * 1024) {
            publish_identities(vault, &mut batch)?;
            bytes = 0;
        }
        bytes += next.len();
        batch.push(IdentityWrite {
            note,
            id,
            content,
            next,
        });
    }
    publish_identities(vault, &mut batch)
}

struct IdentityWrite<'a> {
    note: &'a mut ScannedNote,
    id: String,
    content: String,
    next: String,
}

fn publish_identities(vault: &Path, batch: &mut Vec<IdentityWrite<'_>>) -> Result<(), IndexError> {
    if batch.is_empty() {
        return Ok(());
    }
    let items = batch
        .iter()
        .map(|write| (write.note.path.as_path(), write.next.as_bytes()))
        .collect::<Vec<_>>();
    let snapshots = history::snapshot_batch_before_write(vault, &items, "id-assignment")?;
    for (write, snapshot) in batch.drain(..).zip(snapshots) {
        let IdentityWrite {
            note,
            id,
            content,
            next,
        } = write;
        // Other editors do not hold our text lock. Never publish over a change
        // since planning, including when history is disabled or a file vanished.
        if snapshot.is_some_and(|s| s.bytes != content.as_bytes()) {
            return Err(IndexError::NoteChanged(format!(
                "Note changed during ID assignment: {}",
                note.rel_path
            )));
        }
        crate::atomic_fs::replace_bytes(vault, &note.path, content.as_bytes(), next.as_bytes())
            .map_err(|error| match error {
                crate::atomic_fs::ReplaceError::Changed => IndexError::NoteChanged(format!(
                    "Note changed during ID assignment: {}",
                    note.rel_path
                )),
                crate::atomic_fs::ReplaceError::Failed(error) => error.into(),
            })?;
        let parsed = frontmatter::parse_markdown(&next);
        let FileStamp {
            mtime,
            mtime_ns,
            size,
        } = metadata_stamp(&note.path)?;
        note.parsed_id = Some(id);
        note.body = parsed.body;
        note.frontmatter_tags = parsed.frontmatter_tags;
        note.mtime = mtime;
        note.mtime_ns = mtime_ns;
        note.size = size;
    }
    Ok(())
}

/// The key a scanned note is stored under, and whether it lost its `amby-id` to another note.
pub(super) fn resolve_scanned_id(
    vault: &Path,
    note: &ScannedNote,
    seen_ids: &HashSet<String>,
    warnings: &mut Vec<String>,
) -> (String, bool) {
    let claimed_id = note.parsed_id.as_deref();
    let duplicate = claimed_id.is_some_and(|id| seen_ids.contains(id));
    let id = if note.frontmatter_status.is_malformed() {
        opaque_id(&note.rel_path, note.frontmatter_status)
    } else if let Some(error) = &note.identity_error {
        warnings.push(format!(
            "{}: {error}; indexed with a path-scoped conflict key",
            note.rel_path
        ));
        conflict_id(None, &note.rel_path)
    } else if claimed_id.is_some_and(|id| conflict_copy_is_duplicate(vault, &note.rel_path, id)) {
        // A copy of a conflict never holds the identity, alone or not (Р7): it keeps its key.
        conflict_id(claimed_id, &note.rel_path)
    } else if duplicate {
        warnings.push(format!(
            "{}: duplicate Amby id {}; source left unchanged",
            note.rel_path,
            claimed_id.expect("`duplicate` is only true when the note claims an id")
        ));
        conflict_id(claimed_id, &note.rel_path)
    } else {
        note.parsed_id
            .clone()
            .expect("identity assigned before transaction")
    };
    (id, duplicate)
}

/// What the text of a note gives the index. It needs no connection, so a build from nothing works
/// it out on the threads that read the files.
pub(super) struct NoteContent {
    title: String,
    searchable: String,
    words: i64,
    tags: Vec<String>,
    links: Vec<(String, String, String)>,
}

impl NoteContent {
    fn of(note: &ScannedNote) -> Self {
        Self {
            title: note
                .display_title
                .clone()
                .unwrap_or_else(|| title_for(&note.path, &note.body)),
            searchable: searchable_text(&note.body).into_owned(),
            words: word_count(&note.body) as i64,
            tags: extract_tags(&note.body, &note.frontmatter_tags)
                .into_iter()
                .collect(),
            links: extract_links(&note.body),
        }
    }
}

/// Write one scanned note, its tags and its links into the index. Returns whether the row existed.
pub(super) fn upsert_scanned_note(
    tx: &rusqlite::Transaction<'_>,
    id: &str,
    note: &ScannedNote,
) -> Result<bool, IndexError> {
    upsert_scanned_note_with_content(tx, id, note, &NoteContent::of(note))
}

fn upsert_scanned_note_with_content(
    tx: &rusqlite::Transaction<'_>,
    id: &str,
    note: &ScannedNote,
    content: &NoteContent,
) -> Result<bool, IndexError> {
    // Cached statements: compiling these per note (the foreign keys and FTS triggers are part
    // of the plan) costs more than running them.
    let existed: Option<String> = tx
        .prepare_cached("SELECT id FROM notes WHERE id = ?1")
        .and_then(|mut statement| statement.query_row([id], |row| row.get(0)).optional())?;
    // Identity may have been repaired externally at this same path. The
    // old row is disposable; durable custom properties remain in sidecars.
    tx.prepare_cached("DELETE FROM notes WHERE path = ?1 AND id <> ?2")
        .and_then(|mut statement| statement.execute(params![note.rel_path, id]))?;
    for sql in [
        "DELETE FROM tags WHERE note_id = ?1",
        "DELETE FROM links WHERE note_id = ?1",
    ] {
        tx.prepare_cached(sql)
            .and_then(|mut statement| statement.execute([id]))?;
    }
    write_note_rows(tx, id, note, content)?;
    Ok(existed.is_some())
}

/// The rows of one note. The caller has removed the tags and links it had.
fn write_note_rows(
    tx: &rusqlite::Transaction<'_>,
    id: &str,
    note: &ScannedNote,
    content: &NoteContent,
) -> Result<(), IndexError> {
    tx.prepare_cached(
            r#"
            INSERT INTO notes (id, path, title, mtime, size, content, word_count, mtime_ns, created_at, updated_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, strftime('%s','now'), strftime('%s','now'))
            ON CONFLICT(id) DO UPDATE SET
                path = excluded.path,
                title = excluded.title,
                mtime = excluded.mtime,
                mtime_ns = excluded.mtime_ns,
                size = excluded.size,
                content = excluded.content,
                word_count = excluded.word_count,
                updated_at = strftime('%s','now')
            "#,
        )
        .and_then(|mut statement| {
            statement.execute(params![
                id,
                note.rel_path,
                content.title,
                note.mtime,
                note.size,
                content.searchable,
                content.words,
                note.mtime_ns
            ])
        })?;

    let mut insert_tag =
        tx.prepare_cached("INSERT OR IGNORE INTO tags (note_id, tag) VALUES (?1, ?2)")?;
    for tag in &content.tags {
        insert_tag.execute(params![id, tag])?;
    }
    let mut insert_link = tx
        .prepare_cached(
            "INSERT INTO links (note_id, raw, target, label, target_note_id) VALUES (?1, ?2, ?3, ?4, NULL)",
        )?;
    for (raw, target, label) in &content.links {
        insert_link.execute(params![id, raw, target, label])?;
    }
    Ok(())
}

/// What the index decided for one scanned note: the id it claims, the key it was stored under.
pub(super) struct IdentityProbe {
    rel_path: String,
    claimed: Option<String>,
    id: String,
    duplicate: bool,
}

impl IdentityProbe {
    pub(super) fn new(note: &ScannedNote, id: &str, duplicate: bool) -> Self {
        Self {
            rel_path: note.rel_path.clone(),
            claimed: note.parsed_id.clone(),
            id: id.to_string(),
            duplicate,
        }
    }
}

/// Notes the index held under one path that are now found under another, with the old path gone:
/// renames that did not go through Amby (sync, Finder). Identity is the `amby-id`; anything
/// ambiguous is left out so a history is never moved to the wrong note: an id claimed by more than
/// one file, a path-scoped key, an old path still on disk (a copy, a swap), a missing row.
pub(super) fn detect_moves(
    vault: &Path,
    db_by_id: &HashMap<String, String>,
    probes: &[IdentityProbe],
) -> Vec<(String, String)> {
    let mut claims: HashMap<&str, usize> = HashMap::new();
    for probe in probes {
        if let Some(id) = probe.claimed.as_deref() {
            *claims.entry(id).or_default() += 1;
        }
    }
    let scanned: HashSet<&str> = probes.iter().map(|probe| probe.rel_path.as_str()).collect();
    let mut moves = Vec::new();
    for probe in probes {
        if probe.duplicate
            || is_path_identity(&probe.id)
            || probe.claimed.as_deref() != Some(probe.id.as_str())
            || claims.get(probe.id.as_str()) != Some(&1)
        {
            continue;
        }
        let Some(old) = db_by_id
            .get(&probe.id)
            .filter(|old| **old != probe.rel_path)
        else {
            continue;
        };
        // A file that cannot be reached is not gone: its history stays with it.
        if scanned.contains(old.as_str())
            || !abs_from_rel(vault, old)
                .symlink_metadata()
                .is_err_and(|error| says_gone(&error))
        {
            continue;
        }
        moves.push((old.clone(), probe.rel_path.clone()));
    }
    moves
}

/// A failure only leaves the versions at the old path, as for a rename in Amby.
pub(super) fn relink_history(vault: &Path, moves: &[(String, String)]) {
    if let Err(error) = history::relink_moved_sources(vault, moves) {
        tracing::warn!(event = "history_move_failed", error = %error);
    }
}

pub fn sync_vault(conn: &Connection, vault: &Path) -> Result<SyncReport, IndexError> {
    sync_vault_with_changes(conn, vault, &HashSet::new())
}

pub fn sync_vault_with_changes(
    conn: &Connection,
    vault: &Path,
    changed_paths: &HashSet<PathBuf>,
) -> Result<SyncReport, IndexError> {
    sync_vault_inner(
        conn,
        vault,
        changed_paths,
        VaultWrites::HistoryAndIds,
        &mut |_| {},
    )
}

fn needs_identity(note: &ScannedNote) -> bool {
    !(note.unchanged
        || note.parsed_id.is_some()
        || note.identity_error.is_some()
        || note.frontmatter_status.is_malformed())
}

/// Delete the rows of the notes that were not seen and return how many went.
///
/// The ids are bound as one JSON array: one parameter per note fails above SQLite's limit of
/// 32,766 bound parameters.
pub(super) fn delete_unseen_notes(
    tx: &rusqlite::Transaction<'_>,
    seen_ids: &HashSet<String>,
) -> Result<usize, IndexError> {
    let before_delete: i64 = tx.query_row("SELECT COUNT(*) FROM notes", [], |row| row.get(0))?;
    if seen_ids.is_empty() {
        tx.execute("DELETE FROM notes", [])?;
    } else {
        let encoded = serde_json::to_string(seen_ids)?;
        tx.execute(
            "DELETE FROM notes WHERE id NOT IN (SELECT value FROM json_each(?1))",
            [encoded],
        )?;
    }
    let after_delete: i64 = tx.query_row("SELECT COUNT(*) FROM notes", [], |row| row.get(0))?;
    Ok(before_delete.saturating_sub(after_delete) as usize)
}

fn index_has_notes(conn: &Connection) -> Result<bool, IndexError> {
    conn.query_row("SELECT EXISTS(SELECT 1 FROM notes)", [], |row| row.get(0))
        .map_err(IndexError::from)
}

/// Told what a build from nothing is busy with: each note that is in the index, then the search.
pub(crate) type IndexProgress<'a> = &'a mut dyn FnMut(OpeningStage);

/// What a build from nothing puts aside and makes again at its end. Adding to these one note at a
/// time costs more than filling them once: their keys come in random order, and the text index
/// merges itself over and over.
const MADE_AFTER_A_BUILD: [&str; 6] = [
    "idx_notes_title",
    "idx_tags_tag",
    "idx_links_target",
    "idx_links_note",
    "idx_links_target_note",
    "notes_fts_after_insert",
];
/// In KiB. SQLite's own 2 MB does not hold the keys of a large vault.
const BUILD_CACHE_KIB: i64 = 64 * 1024;

/// Take [`MADE_AFTER_A_BUILD`] out of the schema and return how to make each again. It is part of
/// the build's transaction: a rollback, also by a crash, brings everything back.
fn put_aside_for_build(tx: &rusqlite::Transaction<'_>) -> Result<Vec<String>, IndexError> {
    let mut definitions = Vec::new();
    for name in MADE_AFTER_A_BUILD {
        let found: Option<(String, String)> = tx
            .query_row(
                "SELECT type, sql FROM sqlite_master WHERE name = ?1",
                [name],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        let Some((kind, sql)) = found else { continue };
        tx.execute_batch(&format!("DROP {kind} {name}"))?;
        definitions.push(sql);
    }
    Ok(definitions)
}

/// With no previous owner or history move to detect, path order alone determines
/// identity precedence. Files are read on several threads and written here in that order; what is
/// read ahead is bounded. After a missing ID, buffer a bounded suffix in order until preflight
/// finishes. Large imports and lock contention fall back to assignment outside SQLite.
pub(super) fn rebuild_empty_index(
    conn: &Connection,
    vault: &Path,
    allow_writes: bool,
    progress: IndexProgress<'_>,
) -> Result<Option<SyncReport>, IndexError> {
    let cache: i64 = conn.query_row("PRAGMA cache_size", [], |row| row.get(0))?;
    conn.pragma_update(None, "cache_size", -BUILD_CACHE_KIB)?;
    let built = build_index(conn, vault, allow_writes, progress);
    // Only speed depends on it, so it does not decide about the index.
    let _ = conn.pragma_update(None, "cache_size", cache);
    built
}

struct ReadNote {
    note: Result<(ScannedNote, NoteContent), IndexError>,
    warnings: Vec<String>,
}

fn build_index(
    conn: &Connection,
    vault: &Path,
    allow_writes: bool,
    progress: IndexProgress<'_>,
) -> Result<Option<SyncReport>, IndexError> {
    let entries = WalkDir::new(vault).into_iter().filter_entry(should_descend);
    let mut warnings = Vec::new();
    let mut paths = Vec::new();
    for found in found_in(vault, entries) {
        match found? {
            Found::Note(path, rel_path) => paths.push((path, rel_path)),
            Found::ClosedFolder(folder) => {
                warnings.push(format!("{CLOSED_FOLDER_WARNING}{folder}"));
            }
        }
    }
    paths.sort_by(|(_, a), (_, b)| {
        (is_sync_conflict_copy(a), a).cmp(&(is_sync_conflict_copy(b), b))
    });

    // Reserve the writer before reading the initial snapshot. When the first
    // file lacks an ID, the first INSERT can follow a durable Markdown edit.
    let tx = rusqlite::Transaction::new_unchecked(conn, rusqlite::TransactionBehavior::Immediate)?;
    // Another connection may have populated the index during the walk.
    if index_has_notes(&tx)? {
        return Ok(None);
    }
    let made_after = put_aside_for_build(&tx)?;
    let mut seen = HashSet::with_capacity(paths.len());
    let mut path_to_id = HashMap::with_capacity(paths.len());
    let mut identity_warnings = Vec::new();
    let total = paths.len();
    let mut inserted = 0;
    let mut insert = |note: ScannedNote, content: NoteContent| -> Result<(), IndexError> {
        let (id, _) = resolve_scanned_id(vault, &note, &seen, &mut identity_warnings);
        if seen.insert(id.clone()) {
            write_note_rows(&tx, &id, &note, &content)?;
        } else {
            upsert_scanned_note(&tx, &id, &note)?;
        }
        path_to_id.insert(path_string(&note.path), id);
        inserted += 1;
        progress(OpeningStage::Notes {
            done: inserted,
            total,
        });
        Ok(())
    };
    let mut pending = Vec::new();
    let mut remaining_bytes: usize = 8 * 1024 * 1024;
    let mut too_many_without_id = false;
    let limits = Limits {
        workers: std::thread::available_parallelism().map_or(1, |count| count.get().min(4)),
        ahead: 512,
        cost: 32 * 1024 * 1024,
    };
    read_in_order(
        total,
        limits,
        |index| {
            let stamp = stamp_of_listed(&paths[index].0);
            let size = match &stamp {
                Ok(Ok(stamp)) => stamp.size,
                _ => 0,
            };
            (usize::try_from(size).unwrap_or(0), stamp)
        },
        |index, stamp| {
            let (path, rel_path) = &paths[index];
            let FileStamp {
                mtime,
                mtime_ns,
                size,
            } = match stamp? {
                Ok(stamp) => stamp,
                Err(error) => {
                    return Ok(ReadNote {
                        note: Err(error),
                        warnings: Vec::new(),
                    })
                }
            };
            let mut warnings = Vec::new();
            let note =
                read_scanned_note(path, rel_path.clone(), mtime, mtime_ns, size, &mut warnings)
                    .map(|note| {
                        let content = NoteContent::of(&note);
                        (note, content)
                    });
            Ok(ReadNote { note, warnings })
        },
        |read: Result<ReadNote, IndexError>| {
            let read = read?;
            warnings.extend(read.warnings);
            let (note, content) = match read.note {
                Ok(read) => read,
                Err(error) => {
                    warnings.push(format!(
                        "{error}; the note is left out until it can be read"
                    ));
                    return Ok(true);
                }
            };
            if pending.is_empty() && !needs_identity(&note) {
                insert(note, content)?;
                return Ok(true);
            }
            if !allow_writes {
                return Err(IndexError::NeedsIdentity);
            }
            // Keep both the buffered text and the number of possible writes bounded.
            let bytes = note
                .body
                .len()
                .max(usize::try_from(note.size).unwrap_or(usize::MAX));
            if pending.len() >= 256 || bytes > remaining_bytes {
                too_many_without_id = true;
                return Ok(false);
            }
            remaining_bytes -= bytes;
            pending.push(note);
            Ok(true)
        },
    )?;
    if too_many_without_id {
        tx.rollback()?;
        return Ok(None);
    }
    if !pending.is_empty() {
        let Some(lock) = crate::paths::try_lock_text_write(vault)? else {
            tx.rollback()?;
            return Ok(None);
        };
        assign_identities_locked(vault, &mut pending, lock)?;
        for note in pending {
            let content = NoteContent::of(&note);
            insert(note, content)?;
        }
    }
    drop(seen);
    warnings.extend(identity_warnings);
    progress(OpeningStage::Search);
    if inserted > 0 {
        resolve_links(&tx)?;
    }
    for sql in made_after {
        tx.execute_batch(&sql)?;
    }
    tx.execute("INSERT INTO notes_fts(notes_fts) VALUES('rebuild')", [])?;
    mark_identity_version(&tx)?;
    tx.commit()?;
    Ok(Some(SyncReport {
        inserted,
        updated: 0,
        deleted: 0,
        warnings,
        path_to_id,
    }))
}

fn mark_identity_version(tx: &rusqlite::Transaction<'_>) -> Result<(), IndexError> {
    tx.execute("INSERT INTO index_metadata (key, value) VALUES ('identity_version', '4') ON CONFLICT(key) DO UPDATE SET value = excluded.value", [])
        .map(|_| ()).map_err(IndexError::from)
}

/// What an update of the index may write into the vault.
#[derive(Clone, Copy, PartialEq)]
enum VaultWrites {
    Nothing,
    /// Versions follow a note that got another path; no note is touched.
    History,
    /// The same, and a note without an `amby-id` gets one.
    HistoryAndIds,
}

impl VaultWrites {
    fn when_opening(assign_ids: bool) -> Self {
        if assign_ids {
            Self::HistoryAndIds
        } else {
            Self::History
        }
    }
}

fn sync_vault_inner(
    conn: &Connection,
    vault: &Path,
    changed_paths: &HashSet<PathBuf>,
    writes: VaultWrites,
    progress: IndexProgress<'_>,
) -> Result<SyncReport, IndexError> {
    let assign_ids = writes == VaultWrites::HistoryAndIds;
    if !vault.is_dir() {
        return Err(IndexError::Unscannable(format!(
            "Not a directory: {}",
            path_string(vault)
        )));
    }
    if !index_has_notes(conn)? {
        if let Some(report) = rebuild_empty_index(conn, vault, assign_ids, progress)? {
            return Ok(report);
        }
    }
    let identity_version: Option<String> = conn
        .query_row(
            "SELECT value FROM index_metadata WHERE key = 'identity_version'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    // Invalidate only the cache fast path once; do not rewrite legacy sources.
    let mut prev = if identity_version.as_deref() == Some("4") {
        db_path_stamps(conn)?
    } else {
        HashMap::new()
    };
    // A watcher event is stronger evidence than unchanged metadata. A folder
    // event covers descendants; the vault root represents an OS rescan request.
    // Ancestor lookups avoid O(notes * events) work during large import bursts.
    if !changed_paths.is_empty() {
        prev.retain(|path, _| {
            !abs_from_rel(vault, path)
                .ancestors()
                .any(|ancestor| changed_paths.contains(ancestor))
        });
    }
    let mut warnings = Vec::new();
    let mut unreadable = Vec::new();
    let mut notes = scan_disk(vault, &prev, &mut unreadable, &mut warnings)?;
    // Stamp hits have unique stable IDs in SQLite. Require a one-to-one match:
    // excluded conflict rows, deletions and normalized path collisions must still
    // reach reconciliation. A sync copy can lose its identity when its original changes.
    if identity_version.as_deref() == Some("4")
        && unreadable.is_empty()
        && notes.len() == prev.len()
        && notes
            .iter()
            .all(|note| note.unchanged && !is_sync_conflict_copy(&note.rel_path))
        && notes
            .windows(2)
            .all(|pair| pair[0].rel_path != pair[1].rel_path)
        && conn.query_row("SELECT COUNT(*) FROM notes", [], |row| {
            row.get::<_, usize>(0)
        })? == notes.len()
    {
        let path_to_id = notes
            .into_iter()
            .map(|note| {
                (
                    path_string(&note.path),
                    note.parsed_id.expect("unchanged notes have cached IDs"),
                )
            })
            .collect();
        return Ok(SyncReport {
            inserted: 0,
            updated: 0,
            deleted: 0,
            warnings,
            path_to_id,
        });
    }
    drop(prev);
    let (db_by_id, _) = db_snapshot(conn)?;
    // scan_disk already sorted by relative path. A stable sort preserves that
    // tie-breaker within each group without copying the path into the key.
    notes.sort_by_cached_key(|note| {
        let previous_owner =
            note.parsed_id.as_ref().and_then(|id| db_by_id.get(id)) == Some(&note.rel_path);
        (is_sync_conflict_copy(&note.rel_path), !previous_owner)
    });

    if !assign_ids && notes.iter().any(needs_identity) {
        return Err(IndexError::NeedsIdentity);
    }
    assign_missing_identities(vault, &mut notes)?;

    let tx = conn.unchecked_transaction()?;
    // A note that could not be read, or is in a folder that could not be entered, keeps the row it
    // had (CORE-02). Its ID is taken from the start, so a copy elsewhere does not get it.
    let mut seen_ids = ids_out_of_reach(&db_by_id, &unreadable);
    let mut probes = Vec::new();
    let mut inserted = 0;
    let mut updated = 0;
    let mut path_to_id = HashMap::new();

    for note in notes {
        let (id, duplicate) = resolve_scanned_id(vault, &note, &seen_ids, &mut warnings);
        probes.push(IdentityProbe::new(&note, &id, duplicate));
        if note.unchanged && !duplicate {
            seen_ids.insert(id.clone());
            path_to_id.insert(path_string(&note.path), id);
            continue;
        }

        if upsert_scanned_note(&tx, &id, &note)? {
            updated += 1;
        } else {
            inserted += 1;
        }

        seen_ids.insert(id.clone());
        path_to_id.insert(path_string(&note.path), id);
    }

    let deleted = delete_unseen_notes(&tx, &seen_ids)?;

    if inserted > 0 || updated > 0 || deleted > 0 {
        resolve_links(&tx)?;
    }
    mark_identity_version(&tx)?;
    // Before the commit: if it fails, the next pass sees the same move and finds nothing left.
    if writes != VaultWrites::Nothing {
        relink_history(vault, &detect_moves(vault, &db_by_id, &probes));
    }
    tx.commit()?;

    Ok(SyncReport {
        inserted,
        updated,
        deleted,
        warnings,
        path_to_id,
    })
}

/// Read-only full-vault scan prepared away from the SQLite connection and `mutation_gate`:
/// filesystem walking, Markdown parsing, and tag/link/search extraction have already run, while
/// any missing `amby-id` writes wait until the caller holds `mutation_gate`.
pub(crate) struct ScannedFullSync {
    notes: Vec<ScannedNote>,
    contents: Vec<NoteContent>,
    unreadable: Vec<String>,
    warnings: Vec<String>,
}

impl ScannedFullSync {
    pub(crate) fn has_missing_identities(&self) -> bool {
        self.notes.iter().any(needs_identity)
    }

    pub(crate) fn unreadable(&self) -> &[String] {
        &self.unreadable
    }

    /// Assign missing `amby-id` headers on disk and refresh `NoteContent` for only those notes.
    /// Caller must hold `mutation_gate` so file writes stay serialized with desktop/CLI mutations.
    pub(crate) fn assign_missing_identities(&mut self, vault: &Path) -> Result<(), IndexError> {
        let needs_id_flags: Vec<bool> = self.notes.iter().map(needs_identity).collect();
        if needs_id_flags.iter().any(|&needed| needed) {
            assign_missing_identities(vault, &mut self.notes)?;
            for ((note, content), needed) in self
                .notes
                .iter()
                .zip(self.contents.iter_mut())
                .zip(needs_id_flags)
            {
                if needed {
                    *content = NoteContent::of(note);
                }
            }
        }
        Ok(())
    }

    /// Resolve identities, detect external moves, and package SQLite rows in memory.
    /// Requires no filesystem writes and no SQLite connection.
    pub(crate) fn finalize(
        self,
        vault: &Path,
        db_by_id: &HashMap<String, String>,
    ) -> PreparedFullSync {
        let ScannedFullSync {
            notes,
            contents,
            unreadable,
            mut warnings,
        } = self;
        let mut scanned: Vec<_> = notes.into_iter().zip(contents).collect();
        // `paths` was already sorted by relative path; a stable sort preserves that tie-breaker.
        scanned.sort_by_cached_key(|(note, _)| {
            let previous_owner =
                note.parsed_id.as_ref().and_then(|id| db_by_id.get(id)) == Some(&note.rel_path);
            (is_sync_conflict_copy(&note.rel_path), !previous_owner)
        });

        let mut seen_ids = ids_out_of_reach(db_by_id, &unreadable);
        let mut probes = Vec::with_capacity(scanned.len());
        let mut entries = Vec::with_capacity(scanned.len());
        let mut path_to_id = HashMap::with_capacity(scanned.len());

        for (note, content) in scanned {
            let (id, duplicate) = resolve_scanned_id(vault, &note, &seen_ids, &mut warnings);
            probes.push(IdentityProbe::new(&note, &id, duplicate));
            seen_ids.insert(id.clone());
            path_to_id.insert(path_string(&note.path), id.clone());
            entries.push(PreparedSyncEntry { id, note, content });
        }

        let moves = detect_moves(vault, db_by_id, &probes);

        PreparedFullSync {
            entries,
            seen_ids,
            moves,
            warnings,
            path_to_id,
        }
    }
}

/// Full-vault reindex prepared away from the SQLite connection lock: all filesystem walking,
/// Markdown parsing, tag/link extraction, ID assignment and move detection have already run.
pub(crate) struct PreparedFullSync {
    entries: Vec<PreparedSyncEntry>,
    seen_ids: HashSet<String>,
    moves: Vec<(String, String)>,
    warnings: Vec<String>,
    path_to_id: HashMap<String, String>,
}

impl PreparedFullSync {
    /// Compute the exact `(list_notes, indexed_notes)` views that SQLite will hold once
    /// [`apply_prepared_sync`] commits, so tree building, property caching, and database
    /// projection discovery can all run outside `mutation_gate` and `conn`.
    pub(crate) fn projected_notes_and_known(
        &self,
        vault: &Path,
        preserved_notes: &[IndexedNote],
        preserved_known: &HashMap<String, KnownNote>,
    ) -> (Vec<IndexedNote>, HashMap<String, KnownNote>) {
        let entry_ids: HashSet<&str> = self.entries.iter().map(|e| e.id.as_str()).collect();
        let entry_paths: HashSet<&str> = self
            .entries
            .iter()
            .map(|e| e.note.rel_path.as_str())
            .collect();

        let mut rows: Vec<(String, IndexedNote)> =
            Vec::with_capacity(self.entries.len() + preserved_notes.len());
        let mut conflicted_ids: HashSet<String> = HashSet::new();

        let mut record_conflict = |id: &str| {
            if is_path_identity(id) {
                if let Some((claimed, _)) = id
                    .strip_prefix(CONFLICT_PREFIX)
                    .and_then(|suffix| suffix.split_once(':'))
                {
                    conflicted_ids.insert(claimed.to_string());
                }
            }
        };

        for entry in &self.entries {
            record_conflict(&entry.id);
            rows.push((
                entry.note.rel_path.clone(),
                IndexedNote {
                    id: entry.id.clone(),
                    path: path_string(&abs_from_rel(vault, &entry.note.rel_path)),
                    title: entry.content.title.clone(),
                    modified: Some(entry.note.mtime as u64),
                    word_count: entry.content.words as usize,
                },
            ));
        }

        let mut surviving_preserved_ids: HashSet<&str> = HashSet::new();
        for note in preserved_notes {
            if !self.seen_ids.contains(&note.id) || entry_ids.contains(note.id.as_str()) {
                continue;
            }
            let Ok(rel) = Path::new(&note.path).strip_prefix(vault) else {
                continue;
            };
            let rel_path = normalize_rel_path(rel);
            if entry_paths.contains(rel_path.as_str()) {
                continue;
            }
            record_conflict(&note.id);
            surviving_preserved_ids.insert(note.id.as_str());
            rows.push((rel_path, note.clone()));
        }

        rows.sort_by(|(a, _), (b, _)| a.cmp(b));
        let notes: Vec<IndexedNote> = rows.into_iter().map(|(_, note)| note).collect();

        let mut known: HashMap<String, KnownNote> =
            HashMap::with_capacity(self.entries.len() + preserved_known.len());
        for entry in &self.entries {
            if !is_path_identity(&entry.id) && !conflicted_ids.contains(&entry.id) {
                if let Some(mtime_ns) = entry.note.mtime_ns {
                    known.insert(
                        entry.note.rel_path.clone(),
                        KnownNote {
                            note_id: entry.id.clone(),
                            title: entry.content.title.clone(),
                            mtime_ns,
                            size: entry.note.size,
                        },
                    );
                }
            }
        }
        for (rel_path, item) in preserved_known {
            if surviving_preserved_ids.contains(item.note_id.as_str())
                && !conflicted_ids.contains(&item.note_id)
            {
                known.insert(
                    rel_path.clone(),
                    KnownNote {
                        note_id: item.note_id.clone(),
                        title: item.title.clone(),
                        mtime_ns: item.mtime_ns,
                        size: item.size,
                    },
                );
            }
        }

        (notes, known)
    }
}

struct PreparedSyncEntry {
    id: String,
    note: ScannedNote,
    content: NoteContent,
}

enum PreparedReadOutcome {
    Parsed(Box<(ScannedNote, NoteContent)>),
    UnreachableStamp { rel_path: String, error: IndexError },
    UnreadableNote { rel_path: String, error: IndexError },
}

struct PreparedReadItem {
    outcome: PreparedReadOutcome,
    warnings: Vec<String>,
}

/// Read-only full-vault walk and parallel Markdown parse without holding `conn` or `mutation_gate`.
/// Writes nothing to the vault; missing `amby-id`s are deferred to [`ScannedFullSync::assign_missing_identities`].
pub(crate) fn scan_for_full_sync(vault: &Path) -> Result<ScannedFullSync, IndexError> {
    if !vault.is_dir() {
        return Err(IndexError::Unscannable(format!(
            "Not a directory: {}",
            path_string(vault)
        )));
    }
    let entries = WalkDir::new(vault).into_iter().filter_entry(should_descend);
    let mut warnings = Vec::new();
    let mut unreadable = Vec::new();
    let mut paths = Vec::new();
    for found in found_in(vault, entries) {
        match found? {
            Found::Note(path, rel_path) => paths.push((path, rel_path)),
            Found::ClosedFolder(folder) => {
                warnings.push(format!("{CLOSED_FOLDER_WARNING}{folder}"));
                unreadable.push(folder);
            }
        }
    }
    paths.sort_by(|(_, a), (_, b)| a.cmp(b));

    let limits = Limits {
        workers: std::thread::available_parallelism().map_or(1, |count| count.get().min(4)),
        ahead: 512,
        cost: 32 * 1024 * 1024,
    };
    let mut scanned = Vec::with_capacity(paths.len());
    read_in_order(
        paths.len(),
        limits,
        |index| {
            let stamp = stamp_of_listed(&paths[index].0);
            let size = match &stamp {
                Ok(Ok(stamp)) => stamp.size,
                _ => 0,
            };
            (usize::try_from(size).unwrap_or(0), stamp)
        },
        |index, stamp| {
            let (path, rel_path) = &paths[index];
            let FileStamp {
                mtime,
                mtime_ns,
                size,
            } = match stamp? {
                Ok(stamp) => stamp,
                Err(error) => {
                    return Ok(PreparedReadItem {
                        outcome: PreparedReadOutcome::UnreachableStamp {
                            rel_path: rel_path.clone(),
                            error,
                        },
                        warnings: Vec::new(),
                    });
                }
            };
            let mut note_warnings = Vec::new();
            let outcome = match read_scanned_note(
                path,
                rel_path.clone(),
                mtime,
                mtime_ns,
                size,
                &mut note_warnings,
            ) {
                Ok(note) => {
                    let content = NoteContent::of(&note);
                    PreparedReadOutcome::Parsed(Box::new((note, content)))
                }
                Err(error) => PreparedReadOutcome::UnreadableNote {
                    rel_path: rel_path.clone(),
                    error,
                },
            };
            Ok(PreparedReadItem {
                outcome,
                warnings: note_warnings,
            })
        },
        |item: Result<PreparedReadItem, IndexError>| {
            let item = item?;
            warnings.extend(item.warnings);
            match item.outcome {
                PreparedReadOutcome::Parsed(parsed) => scanned.push(*parsed),
                PreparedReadOutcome::UnreachableStamp { rel_path, error } => {
                    let folder = rel_path.rsplit_once('/').map_or("", |(folder, _)| folder);
                    let closed = format!("{CLOSED_FOLDER_WARNING}{folder}");
                    if !warnings.contains(&closed) {
                        warnings.push(closed);
                    }
                    warnings.push(format!(
                        "{error}; the note is left out until it can be read"
                    ));
                    unreadable.push(rel_path);
                }
                PreparedReadOutcome::UnreadableNote { rel_path, error } => {
                    warnings.push(format!(
                        "{error}; the note is left out until it can be read"
                    ));
                    unreadable.push(rel_path);
                }
            }
            Ok(true)
        },
    )?;

    let (notes, contents) = scanned.into_iter().unzip();
    Ok(ScannedFullSync {
        notes,
        contents,
        unreadable,
        warnings,
    })
}

/// Walk the vault, read and parse every note in parallel, assign missing `amby-id`s and compute
/// index rows without holding the SQLite connection mutex. The caller must hold `mutation_gate`
/// so no desktop mutation or vault switch can race between preparation and [`apply_prepared_sync`].
pub(crate) fn prepare_full_sync(
    vault: &Path,
    db_by_id: &HashMap<String, String>,
) -> Result<PreparedFullSync, IndexError> {
    let mut scanned = scan_for_full_sync(vault)?;
    if scanned.has_missing_identities() {
        scanned.assign_missing_identities(vault)?;
    }
    Ok(scanned.finalize(vault, db_by_id))
}

/// Apply a [`PreparedFullSync`] in a single SQLite transaction. Performs no vault file reading or
/// Markdown parsing so `VaultContext::conn` stays locked only for SQLite writes.
pub(crate) fn apply_prepared_sync(
    conn: &Connection,
    vault: &Path,
    prepared: PreparedFullSync,
) -> Result<SyncReport, IndexError> {
    let tx = conn.unchecked_transaction()?;
    let mut inserted = 0;
    let mut updated = 0;

    for entry in &prepared.entries {
        if upsert_scanned_note_with_content(&tx, &entry.id, &entry.note, &entry.content)? {
            updated += 1;
        } else {
            inserted += 1;
        }
    }

    let deleted = delete_unseen_notes(&tx, &prepared.seen_ids)?;

    if inserted > 0 || updated > 0 || deleted > 0 {
        resolve_links(&tx)?;
    }
    mark_identity_version(&tx)?;
    if !prepared.moves.is_empty() {
        relink_history(vault, &prepared.moves);
    }
    tx.commit()?;

    Ok(SyncReport {
        inserted,
        updated,
        deleted,
        warnings: prepared.warnings,
        path_to_id: prepared.path_to_id,
    })
}

pub fn load_vault(conn: &Connection, vault: &Path) -> Result<LoadVaultResult, IndexError> {
    load_vault_with_changes(conn, vault, &HashSet::new())
}

pub fn load_vault_with_changes(
    conn: &Connection,
    vault: &Path,
    changed_paths: &HashSet<PathBuf>,
) -> Result<LoadVaultResult, IndexError> {
    load_vault_with_policy(conn, vault, changed_paths, true)
}

pub(crate) fn load_vault_with_policy(
    conn: &Connection,
    vault: &Path,
    changed_paths: &HashSet<PathBuf>,
    assign_ids: bool,
) -> Result<LoadVaultResult, IndexError> {
    let sync = sync_vault_inner(
        conn,
        vault,
        changed_paths,
        VaultWrites::when_opening(assign_ids),
        &mut |_| {},
    )?;
    loaded_vault(conn, vault, sync)
}

/// The load of a vault that is being opened. Without `assign_ids` it fails with [`IndexError::NeedsIdentity`]
/// instead of writing an `amby-id` into a note. `with_index` runs once the index is up to date,
/// while the tree is built from the notes on a thread of its own; it may not write into the vault.
pub(crate) fn load_vault_to_open(
    conn: &Connection,
    vault: &Path,
    assign_ids: bool,
    progress: IndexProgress<'_>,
    with_index: impl FnOnce(IndexProgress<'_>),
) -> Result<LoadVaultResult, IndexError> {
    let sync = sync_vault_inner(
        conn,
        vault,
        &HashSet::new(),
        VaultWrites::when_opening(assign_ids),
        progress,
    )?;
    let notes = list_notes(conn, vault)?;
    let tree = std::thread::scope(|scope| {
        let tree = scope.spawn(|| build_tree(vault, &notes));
        with_index(progress);
        tree.join()
            .unwrap_or_else(|panic| std::panic::resume_unwind(panic))
    })?;
    Ok(loaded(vault, sync, notes, tree))
}

fn loaded_vault(
    conn: &Connection,
    vault: &Path,
    sync: SyncReport,
) -> Result<LoadVaultResult, IndexError> {
    let notes = list_notes(conn, vault)?;
    let tree = build_tree(vault, &notes)?;
    Ok(loaded(vault, sync, notes, tree))
}

fn loaded(
    vault: &Path,
    sync: SyncReport,
    notes: Vec<IndexedNote>,
    tree: Vec<TreeItem>,
) -> LoadVaultResult {
    LoadVaultResult {
        generation: 0,
        vault_path: path_string(vault),
        tree,
        notes,
        sync,
    }
}

/// A full load of `vault` into `conn` that writes nothing to the vault: where [`load_vault`]
/// would give a note an `amby-id` it fails with [`IndexError::NeedsIdentity`] instead. For comparing the
/// index against a fresh read of the disk.
pub fn load_vault_read_only(
    conn: &Connection,
    vault: &Path,
) -> Result<LoadVaultResult, IndexError> {
    let sync = sync_vault_inner(
        conn,
        vault,
        &HashSet::new(),
        VaultWrites::Nothing,
        &mut |_| {},
    )?;
    loaded_vault(conn, vault, sync)
}

#[cfg(test)]
mod identity_write_tests {
    use super::*;

    #[test]
    fn external_change_or_deletion_during_id_planning_survives_publication() {
        let vault = std::env::temp_dir().join(format!("amby-id-race-{}", Ulid::generate()));
        fs::create_dir_all(vault.join(".amby")).unwrap();
        let path = vault.join("Plan.md");
        for enabled in [true, false] {
            fs::write(
                vault.join(".amby/workspace.json"),
                format!(r#"{{"history":{{"enabled":{enabled}}}}}"#),
            )
            .unwrap();
            for deleted in [false, true] {
                let content = "original".to_owned();
                fs::write(&path, &content).unwrap();
                let mut note =
                    read_scanned_note(&path, "Plan.md".into(), 0, None, 8, &mut Vec::new())
                        .unwrap();
                let id = Ulid::generate().to_string();
                let next = frontmatter::body_with_id(&content, &id).unwrap();
                let mut batch = vec![IdentityWrite {
                    note: &mut note,
                    id,
                    content,
                    next,
                }];
                if deleted {
                    fs::remove_file(&path).unwrap();
                } else {
                    fs::write(&path, "external").unwrap();
                }
                assert!(publish_identities(&vault, &mut batch).is_err());
                if deleted {
                    assert!(!path.exists());
                } else {
                    assert_eq!(fs::read_to_string(&path).unwrap(), "external");
                }
            }
        }
        fs::remove_dir_all(vault).unwrap();
    }
}
