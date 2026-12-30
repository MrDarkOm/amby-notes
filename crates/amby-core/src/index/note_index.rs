use super::error::IndexError;
use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::borrow::Cow;
#[cfg(any(test, feature = "test-support"))]
use std::cell::Cell;
use std::fs;
use std::path::{Path, PathBuf};
use ulid::Ulid;

use super::identity::{
    conflict_copy_is_duplicate, conflict_id, ensure_unique_identity, is_path_identity,
    is_sync_conflict_copy, opaque_id, OPAQUE_PREFIX, OPAQUE_SOURCE_PREFIX,
};
use super::links::{extract_links, resolve_links_for_note};
use super::tags::extract_tags;
use crate::frontmatter;
use crate::history;
use crate::model::{NoteReadOutcome, WriteNoteError};
use crate::vault::scan::*;

#[derive(Serialize, Clone, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct IndexedNote {
    pub id: String,
    pub path: String,
    pub title: String,
    pub modified: Option<u64>,
    pub word_count: usize,
}

pub struct PreparedNoteIndex {
    pub note_id: String,
    pub rel_path: String,
    pub title: String,
    pub mtime: i64,
    pub mtime_ns: Option<i64>,
    pub size: i64,
    pub body: String,
    pub frontmatter_tags: Vec<String>,
    pub links: Vec<(String, String, String)>,
}

#[derive(Clone, Debug, Default)]
pub struct NoteIndexIdentitySnapshot {
    pub by_path: std::collections::HashMap<String, String>,
    pub by_id: std::collections::HashMap<String, String>,
}

pub struct PreparedIndexMutation {
    pub notes: Vec<PreparedNoteIndex>,
    pub deleted_ids: Vec<String>,
}

pub struct PreparedNoteWrite {
    pub path: PathBuf,
    pub next: String,
    pub body: String,
    pub display_title: Option<String>,
    pub frontmatter_tags: Vec<String>,
    pub links: Vec<(String, String, String)>,
    pub persisted_bytes: Vec<u8>,
    /// The bytes the save was made from: it replaces nothing else.
    pub previous_bytes: Vec<u8>,
    pub preserve_opaque_bytes: bool,
}

#[cfg(any(test, feature = "test-support"))]
thread_local! {
    static INDEX_FAILURE_STAGE: Cell<Option<u8>> = const { Cell::new(None) };
}

#[cfg(any(test, feature = "test-support"))]
pub fn fail_next_index_stage(stage: u8) {
    INDEX_FAILURE_STAGE.with(|configured| configured.set(Some(stage)));
}

#[cfg(any(test, feature = "test-support"))]
pub fn check_index_failure(stage: u8) -> Result<(), IndexError> {
    INDEX_FAILURE_STAGE.with(|configured| {
        if configured.get() == Some(stage) {
            configured.set(None);
            Err(format!("injected index failure at SQL stage {stage}").into())
        } else {
            Ok(())
        }
    })
}

#[cfg(not(any(test, feature = "test-support")))]
pub fn check_index_failure(_stage: u8) -> Result<(), IndexError> {
    Ok(())
}

pub fn list_notes(conn: &Connection, vault: &Path) -> Result<Vec<IndexedNote>, IndexError> {
    let mut stmt =
        conn.prepare("SELECT id, path, title, mtime, word_count FROM notes ORDER BY path")?;
    let rows = stmt.query_map([], |row| {
        let rel_path: String = row.get(1)?;
        Ok(IndexedNote {
            id: row.get(0)?,
            path: path_string(&abs_from_rel(vault, &rel_path)),
            title: row.get(2)?,
            modified: row.get::<_, Option<i64>>(3)?.map(|v| v as u64),
            word_count: row.get::<_, i64>(4)? as usize,
        })
    })?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(IndexError::from)
}

pub fn note_by_id(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
) -> Result<IndexedNote, IndexError> {
    conn.query_row(
        "SELECT id, path, title, mtime, word_count FROM notes WHERE id = ?1",
        [note_id],
        |row| {
            let rel_path: String = row.get(1)?;
            Ok(IndexedNote {
                id: row.get(0)?,
                path: path_string(&abs_from_rel(vault, &rel_path)),
                title: row.get(2)?,
                modified: row.get::<_, Option<i64>>(3)?.map(|v| v as u64),
                word_count: row.get::<_, i64>(4)? as usize,
            })
        },
    )
    .optional()?
    .ok_or_else(|| IndexError::NoteNotFound(note_id.to_owned()))
}

pub fn body_revision(body: &str) -> String {
    format!("{:x}", Sha256::digest(body.as_bytes()))
}

/// Why reading a note failed, as a code the journal may keep: no text, no path
/// (`docs/notices.md`). `NoteNotIndexed` — the id is not in the index; the others follow the
/// kind of the system error: `FileNotFound`, `InvalidData` (not UTF-8), `PermissionDenied`,
/// `IoError`.
pub fn read_note_with_reason(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
) -> Result<NoteReadOutcome, (IndexError, &'static str)> {
    let note = note_by_id(conn, vault, note_id).map_err(|error| (error, "NoteNotIndexed"))?;
    let source = fs::read_to_string(Path::new(&note.path)).map_err(|error| {
        let code = match error.kind() {
            std::io::ErrorKind::NotFound => "FileNotFound",
            std::io::ErrorKind::InvalidData => "InvalidData",
            std::io::ErrorKind::PermissionDenied => "PermissionDenied",
            _ => "IoError",
        };
        (error.into(), code)
    })?;
    Ok(note_read_outcome(note_id, source))
}

pub fn read_note(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
) -> Result<NoteReadOutcome, IndexError> {
    read_note_with_reason(conn, vault, note_id).map_err(|(error, _)| error)
}

/// What the editor gets for the text of a note read from disk.
fn note_read_outcome(note_id: &str, source: String) -> NoteReadOutcome {
    let parsed = frontmatter::parse_markdown(&source);
    note_read_outcome_with_parsed(note_id, source, parsed)
}

fn note_read_outcome_with_parsed(
    note_id: &str,
    source: String,
    parsed: frontmatter::ParsedMarkdown,
) -> NoteReadOutcome {
    // Normalize CRLF → LF for the frontend.  The editor works exclusively
    // with LF; `preserve_text_format` converts back on write.  Without
    // this, the watcher reads CRLF from disk while the editor holds LF,
    // triggering false external-conflict detection that pauses autosave.
    let revision = body_revision(if note_id.starts_with(OPAQUE_PREFIX) {
        &source
    } else {
        &parsed.body
    });
    let editor_content = if note_id.starts_with(OPAQUE_SOURCE_PREFIX) {
        source.clone()
    } else {
        parsed.body
    };
    let content = if editor_content.contains("\r\n") {
        editor_content.replace("\r\n", "\n")
    } else {
        editor_content
    };
    NoteReadOutcome {
        content,
        revision,
        source,
    }
}

fn note_properties_with_parsed(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    note_path: &str,
    content: &str,
    parsed: &frontmatter::ParsedMarkdown,
) -> Result<crate::model::NoteProperties, IndexError> {
    let mut properties = frontmatter::note_properties_with_parsed(content, parsed);
    if parsed.frontmatter_status.is_malformed() {
        properties.body_read_only = note_id
            != opaque_id(
                &relative_path(vault, Path::new(note_path))?,
                parsed.frontmatter_status,
            );
        return Ok(properties);
    }
    if let Err(error) = ensure_unique_identity(conn, note_id) {
        properties.parse_error = Some(error.to_string());
        properties.body_read_only = true;
        return Ok(properties);
    }
    properties.custom_properties = match crate::property_groups::storage_mode(vault) {
        Ok(crate::property_groups::StorageMode::Groups) => {
            crate::property_groups::custom_properties(conn, vault, note_id)?
        }
        Ok(crate::property_groups::StorageMode::Newer) => Vec::new(),
        Ok(crate::property_groups::StorageMode::Legacy) | Err(_) => {
            crate::property_store::list(conn, note_id)?
        }
    };
    Ok(properties)
}

/// Opens a note's text, metadata, and properties in one SQLite lookup, one
/// disk read, and one frontmatter parse.
pub fn open_note_with_reason(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
) -> Result<crate::model::NoteOpenOutcome, (IndexError, &'static str)> {
    let note = note_by_id(conn, vault, note_id).map_err(|error| (error, "NoteNotIndexed"))?;
    let source = fs::read_to_string(Path::new(&note.path)).map_err(|error| {
        let code = match error.kind() {
            std::io::ErrorKind::NotFound => "FileNotFound",
            std::io::ErrorKind::InvalidData => "InvalidData",
            std::io::ErrorKind::PermissionDenied => "PermissionDenied",
            _ => "IoError",
        };
        (error.into(), code)
    })?;
    let created = note_created_at(conn, note_id).map_err(|error| (error, "IoError"))?;
    let parsed = frontmatter::parse_markdown(&source);
    let properties =
        note_properties_with_parsed(conn, vault, note_id, &note.path, &source, &parsed)
            .map_err(|error| (error, "IoError"))?;
    let outcome = note_read_outcome_with_parsed(note_id, source, parsed);
    Ok(crate::model::NoteOpenOutcome {
        note: outcome,
        metadata: crate::model::NoteMetadata {
            created,
            modified: note.modified,
            word_count: note.word_count,
        },
        properties,
    })
}

pub fn note_properties(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
) -> Result<crate::model::NoteProperties, IndexError> {
    let note = note_by_id(conn, vault, note_id)?;
    let content = fs::read_to_string(&note.path)?;
    let parsed = frontmatter::parse_markdown(&content);
    note_properties_with_parsed(conn, vault, note_id, &note.path, &content, &parsed)
}

pub fn upsert_note_index(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    body: &str,
    note_path: &Path,
) -> Result<(), IndexError> {
    let prepared = prepare_note_index(vault, note_id, body, note_path)?;
    upsert_prepared_note_index(conn, &prepared)
}

pub fn upsert_prepared_note_index(
    conn: &Connection,
    prepared: &PreparedNoteIndex,
) -> Result<(), IndexError> {
    let tx = conn.unchecked_transaction()?;
    apply_prepared_note_index(&tx, prepared)?;
    tx.commit().map_err(IndexError::from)
}

pub fn prepare_note_index(
    vault: &Path,
    note_id: &str,
    body: &str,
    note_path: &Path,
) -> Result<PreparedNoteIndex, IndexError> {
    let parsed = frontmatter::read_markdown(note_path).ok();
    let frontmatter_tags = parsed
        .as_ref()
        .map(|value| value.frontmatter_tags.clone())
        .unwrap_or_default();
    let mut prepared = prepare_note_index_from_parts(
        vault,
        note_id,
        body,
        note_path,
        frontmatter_tags,
        extract_links(body),
    )?;
    if let Some(display_title) = parsed.and_then(|value| value.display_title) {
        prepared.title = display_title;
    }
    Ok(prepared)
}

pub fn prepare_note_index_from_parts(
    vault: &Path,
    note_id: &str,
    body: &str,
    note_path: &Path,
    frontmatter_tags: Vec<String>,
    links: Vec<(String, String, String)>,
) -> Result<PreparedNoteIndex, IndexError> {
    let FileStamp {
        mtime,
        mtime_ns,
        size,
    } = metadata_stamp(note_path)?;
    let rel_path = note_path.strip_prefix(vault).map(normalize_rel_path)?;
    let title = title_for(note_path, body);
    Ok(PreparedNoteIndex {
        note_id: note_id.to_string(),
        rel_path,
        title,
        mtime,
        mtime_ns,
        size,
        body: body.to_string(),
        frontmatter_tags,
        links,
    })
}

/// The text of a note as search reads it. The editor writes a letter beside emphasis that begins or
/// ends with punctuation as a decimal reference (`wor&#100;**"x"**`); search must find the word.
pub(super) fn searchable_text(body: &str) -> Cow<'_, str> {
    if !body.contains("&#") {
        return Cow::Borrowed(body);
    }
    let mut out = String::with_capacity(body.len());
    let mut rest = body;
    while let Some(start) = rest.find("&#") {
        let digits = &rest[start + 2..];
        let length = digits.bytes().take_while(u8::is_ascii_digit).count();
        let letter = (digits.as_bytes().get(length) == Some(&b';'))
            .then(|| digits[..length].parse().ok().and_then(char::from_u32))
            .flatten()
            .filter(|char| char.is_alphanumeric());
        let (keep, skip) = match letter {
            Some(_) => (start, start + 2 + length + 1),
            None => (start + 2, start + 2),
        };
        out.push_str(&rest[..keep]);
        out.extend(letter);
        rest = &rest[skip..];
    }
    out.push_str(rest);
    Cow::Owned(out)
}

pub fn apply_prepared_note_index(
    tx: &rusqlite::Transaction<'_>,
    prepared: &PreparedNoteIndex,
) -> Result<(), IndexError> {
    apply_prepared_note_index_inner(tx, prepared, true)
}

fn apply_prepared_note_index_inner(
    tx: &rusqlite::Transaction<'_>,
    prepared: &PreparedNoteIndex,
    resolve_links: bool,
) -> Result<(), IndexError> {
    let note_id = &prepared.note_id;

    tx.execute(
        "DELETE FROM notes WHERE path = ?1 AND id <> ?2",
        rusqlite::params![prepared.rel_path, note_id],
    )?;

    tx.execute(
        r#"
        INSERT INTO notes (id, path, title, mtime, size, content, word_count, mtime_ns, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, strftime('%s','now'), strftime('%s','now'))
        ON CONFLICT(id) DO UPDATE SET
            path       = excluded.path,
            title      = excluded.title,
            mtime      = excluded.mtime,
            mtime_ns   = excluded.mtime_ns,
            size       = excluded.size,
            content    = excluded.content,
            word_count = excluded.word_count,
            updated_at = strftime('%s','now')
        "#,
        rusqlite::params![
            note_id,
            prepared.rel_path,
            prepared.title,
            prepared.mtime,
            prepared.size,
            searchable_text(&prepared.body),
            word_count(&prepared.body) as i64,
            prepared.mtime_ns
        ],
    )?;
    check_index_failure(1)?;

    tx.execute("DELETE FROM tags WHERE note_id = ?1", [note_id])?;
    for tag in extract_tags(&prepared.body, &prepared.frontmatter_tags) {
        tx.execute(
            "INSERT OR IGNORE INTO tags (note_id, tag) VALUES (?1, ?2)",
            rusqlite::params![note_id, tag],
        )?;
    }
    check_index_failure(2)?;

    tx.execute("DELETE FROM links WHERE note_id = ?1", [note_id])?;
    for (raw, target, label) in &prepared.links {
        tx.execute(
            "INSERT INTO links (note_id, raw, target, label, target_note_id) VALUES (?1, ?2, ?3, ?4, NULL)",
            rusqlite::params![note_id, raw, target, label],
        )?;
    }
    check_index_failure(3)?;

    check_index_failure(4)?;
    if resolve_links {
        resolve_links_for_note(tx, note_id)?;
    }

    Ok(())
}

pub fn prepare_note_write_from_path(
    vault: &Path,
    path: &Path,
    note_id: &str,
    content: &str,
    expected_revision: &str,
) -> Result<PreparedNoteWrite, WriteNoteError> {
    let opaque = note_id.starts_with(OPAQUE_PREFIX);
    let path = path.to_path_buf();
    let current =
        fs::read_to_string(&path).map_err(|error| WriteNoteError::failed(error.to_string()))?;
    let current_body = frontmatter::parse_markdown(&current).body;
    let actual_revision = body_revision(if opaque { &current } else { &current_body });
    if expected_revision != actual_revision {
        return Err(WriteNoteError::RevisionConflict { actual_revision });
    }
    let next = if opaque {
        prepare_opaque_note_text(vault, &path, note_id, &current, content).map_err(String::from)
    } else {
        frontmatter::replace_body_preserving_id(&current, content, note_id).map_err(String::from)
    }
    .map_err(WriteNoteError::failed)?;
    let persisted_bytes = if opaque {
        next.as_bytes().to_vec()
    } else if let Some((envelope, old_body)) = frontmatter::split_frontmatter_envelope(&next)
        .and_then(|_| frontmatter::split_frontmatter_envelope(&current))
    {
        // A note that already has valid frontmatter keeps that envelope byte for
        // byte and the body takes the line-ending convention of the old body
        // alone, as in the opaque path. Normalising the whole file would
        // rewrite the frontmatter lines of a note with mixed line endings (CORE-11).
        let mut bytes = envelope.as_bytes().to_vec();
        bytes.extend(
            frontmatter::text_bytes_from_template(old_body, content)
                .map_err(WriteNoteError::failed)?,
        );
        bytes
    } else {
        frontmatter::text_bytes_for_write(&path, &next).map_err(WriteNoteError::failed)?
    };
    let body = frontmatter::parse_markdown(&next).body;
    let parsed_next = frontmatter::parse_markdown(&next);
    Ok(PreparedNoteWrite {
        path,
        next,
        body,
        display_title: parsed_next.display_title,
        frontmatter_tags: parsed_next.frontmatter_tags,
        links: extract_links(&parsed_next.body),
        persisted_bytes,
        previous_bytes: current.into_bytes(),
        preserve_opaque_bytes: opaque,
    })
}

pub fn prepare_note_write(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    content: &str,
    expected_revision: &str,
) -> Result<PreparedNoteWrite, WriteNoteError> {
    let opaque = note_id.starts_with(OPAQUE_PREFIX);
    if !opaque {
        ensure_unique_identity(conn, note_id).map_err(WriteNoteError::failed)?;
    }
    let note = note_by_id(conn, vault, note_id).map_err(WriteNoteError::failed)?;
    let path = PathBuf::from(&note.path);
    prepare_note_write_from_path(vault, &path, note_id, content, expected_revision)
}

/// Validate the cache key against the current path and malformed envelope before
/// permitting a body edit. Never trust a stale alias after external YAML repair.
pub fn prepare_opaque_note_text(
    vault: &Path,
    path: &Path,
    note_id: &str,
    current: &str,
    content: &str,
) -> Result<String, IndexError> {
    let parsed = frontmatter::parse_markdown(current);
    if !parsed.frontmatter_status.is_malformed()
        || note_id != opaque_id(&relative_path(vault, path)?, parsed.frontmatter_status)
    {
        return Err(IndexError::Identity(
            "The frontmatter boundary or identity changed; refresh and reopen the note",
        ));
    }
    if note_id.starts_with(OPAQUE_SOURCE_PREFIX) {
        // With no closing delimiter there is no safe body boundary. This is an
        // explicit full-source edit, never an automatic YAML repair or ID write.
        String::from_utf8(frontmatter::text_bytes_from_template(current, content)?)
            .map_err(IndexError::from)
    } else {
        Ok(frontmatter::replace_body_preserving_opaque_frontmatter(
            current, content,
        )?)
    }
}

/// Another program wrote the note between the check and the replacement: the same conflict as if it
/// had been a moment earlier.
fn changed_meanwhile(prepared: &PreparedNoteWrite) -> WriteNoteError {
    match fs::read_to_string(&prepared.path) {
        Ok(current) if prepared.preserve_opaque_bytes => WriteNoteError::RevisionConflict {
            actual_revision: body_revision(&current),
        },
        Ok(current) => WriteNoteError::RevisionConflict {
            actual_revision: body_revision(&frontmatter::parse_markdown(&current).body),
        },
        Err(error) => WriteNoteError::failed(error.to_string()),
    }
}

pub fn commit_prepared_note_write(
    vault: &Path,
    prepared: PreparedNoteWrite,
    history_reason: &str,
) -> Result<(PathBuf, String, String), WriteNoteError> {
    history::snapshot_before_write(
        vault,
        &prepared.path,
        &prepared.persisted_bytes,
        history_reason,
    )
    .map_err(WriteNoteError::failed)?;
    crate::atomic_fs::replace_bytes(
        vault,
        &prepared.path,
        &prepared.previous_bytes,
        &prepared.persisted_bytes,
    )
    .map_err(|error| match error {
        crate::atomic_fs::ReplaceError::Changed => changed_meanwhile(&prepared),
        crate::atomic_fs::ReplaceError::Failed(error) => WriteNoteError::failed(error),
    })?;
    // Hash the exact bytes already prepared for publication. This avoids a
    // second disk read and keeps the CAS token tied to what atomic_write_bytes
    // actually published.
    let persisted = String::from_utf8(prepared.persisted_bytes.clone())
        .map_err(|error| WriteNoteError::failed(error.to_string()))?;
    let persisted_body = frontmatter::parse_markdown(&persisted).body;
    let revision = body_revision(if prepared.preserve_opaque_bytes {
        &persisted
    } else {
        &persisted_body
    });
    Ok((prepared.path, prepared.body, revision))
}

pub fn write_note_filesystem(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
    content: &str,
    expected_revision: &str,
) -> Result<(PathBuf, String, String), WriteNoteError> {
    let prepared = prepare_note_write(conn, vault, note_id, content, expected_revision)?;
    commit_prepared_note_write(vault, prepared, "note-save")
}

pub fn note_metadata(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
) -> Result<IndexedNote, IndexError> {
    note_by_id(conn, vault, note_id)
}

pub fn note_created_at(conn: &Connection, note_id: &str) -> Result<Option<u64>, IndexError> {
    conn.query_row(
        "SELECT created_at FROM notes WHERE id = ?1",
        [note_id],
        |row| row.get::<_, Option<i64>>(0),
    )
    .map(|value| value.map(|timestamp| timestamp as u64))
    .map_err(IndexError::from)
}

pub fn note_path_for_id(
    conn: &Connection,
    vault: &Path,
    note_id: &str,
) -> Result<PathBuf, IndexError> {
    let note = note_by_id(conn, vault, note_id)?;
    Ok(PathBuf::from(note.path))
}

pub fn relative_path(vault: &Path, path: &Path) -> Result<String, IndexError> {
    path.strip_prefix(vault)
        .map(normalize_rel_path)
        .map_err(IndexError::from)
}

pub fn prepare_note_at_path(
    conn: &Connection,
    vault: &Path,
    path: &Path,
) -> Result<PreparedNoteIndex, IndexError> {
    let identities = collect_note_index_identities(conn)?;
    prepare_note_at_path_with_identities(vault, path, &identities)
}

pub fn collect_note_index_identities(
    conn: &Connection,
) -> Result<NoteIndexIdentitySnapshot, IndexError> {
    let mut statement = conn.prepare("SELECT id, path FROM notes")?;
    let rows = statement.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut snapshot = NoteIndexIdentitySnapshot::default();
    for row in rows {
        let (id, path) = row?;
        snapshot.by_path.insert(path.clone(), id.clone());
        snapshot.by_id.insert(id, path);
    }
    Ok(snapshot)
}

pub fn prepare_note_at_path_with_identities(
    vault: &Path,
    path: &Path,
    identities: &NoteIndexIdentitySnapshot,
) -> Result<PreparedNoteIndex, IndexError> {
    let rel_path = relative_path(vault, path)?;
    let content = fs::read_to_string(path)?;
    let parsed = frontmatter::parse_markdown(&content);

    if parsed.frontmatter_status.is_malformed() {
        return prepare_note_index(
            vault,
            &opaque_id(&rel_path, parsed.frontmatter_status),
            &parsed.body,
            path,
        );
    }
    if parsed.indexing_identity_error().is_some() {
        return prepare_note_index(vault, &conflict_id(None, &rel_path), &parsed.body, path);
    }
    let id = parsed.note_id().map(str::to_string);
    if let Some(existing_id) = &id {
        // A copy of a conflict of synchronisation keeps its key while it repeats its file's identity (Р7).
        if conflict_copy_is_duplicate(vault, &rel_path, existing_id)
            || identities.by_id.get(existing_id).is_some_and(|indexed| {
                indexed != &rel_path
                    && abs_from_rel(vault, indexed).is_file()
                    // A conflict copy of synchronisation holding the id gives it back to the
                    // file under its real name (docs/sync-plan.md, Р7); the next refresh
                    // re-reads the copy as a duplicate.
                    && (!is_sync_conflict_copy(indexed) || is_sync_conflict_copy(&rel_path))
            })
        {
            return prepare_note_index(
                vault,
                &conflict_id(Some(existing_id), &rel_path),
                &parsed.body,
                path,
            );
        }
    }

    let (id, body) = if let Some(id) = id {
        (id, parsed.body)
    } else {
        let id = Ulid::generate().to_string();
        let next = match frontmatter::body_with_id(&content, &id) {
            Ok(next) => next,
            Err(_) => {
                return prepare_note_index(
                    vault,
                    &conflict_id(None, &rel_path),
                    &parsed.body,
                    path,
                );
            }
        };
        history::snapshot_before_write(vault, path, next.as_bytes(), "id-assignment")?;
        crate::atomic_fs::replace_bytes(vault, path, content.as_bytes(), next.as_bytes())?;
        let reparsed = frontmatter::parse_markdown(&next);
        (id, reparsed.body)
    };

    prepare_note_index(vault, &id, &body, path)
}

pub fn prepare_path_changes(
    conn: &Connection,
    vault: &Path,
    changes: &[crate::model::PathChange],
) -> Result<Vec<PreparedNoteIndex>, IndexError> {
    let identities = collect_note_index_identities(conn)?;
    prepare_path_changes_with_identities(vault, changes, &identities)
}

pub fn prepare_path_changes_with_identities(
    vault: &Path,
    changes: &[crate::model::PathChange],
    identities: &NoteIndexIdentitySnapshot,
) -> Result<Vec<PreparedNoteIndex>, IndexError> {
    let mut prepared = Vec::new();
    for change in changes {
        if change.new_path.is_empty() {
            continue;
        }
        let new_path = Path::new(&change.new_path);
        if !is_markdown(new_path) {
            continue;
        }

        if change.old_path.is_empty() || !is_markdown(Path::new(&change.old_path)) {
            prepared.push(prepare_note_at_path_with_identities(
                vault, new_path, identities,
            )?);
            continue;
        }

        let old_rel = relative_path(vault, Path::new(&change.old_path))?;
        let id = identities.by_path.get(&old_rel).cloned();

        if let Some(id) = id.filter(|id| !is_path_identity(id)) {
            let content = fs::read_to_string(new_path)?;
            let parsed = frontmatter::parse_markdown(&content);
            if parsed.frontmatter_status.is_malformed() {
                prepared.push(prepare_note_at_path_with_identities(
                    vault, new_path, identities,
                )?);
            } else {
                prepared.push(prepare_note_index(vault, &id, &parsed.body, new_path)?);
            }
        } else {
            prepared.push(prepare_note_at_path_with_identities(
                vault, new_path, identities,
            )?);
        }
    }
    // One note reported twice (a bundle promotion lists the note as moved and as created) is one
    // note: the last read is the current one.
    let last_read: std::collections::HashMap<String, usize> = prepared
        .iter()
        .enumerate()
        .map(|(position, note)| (note.rel_path.clone(), position))
        .collect();
    let mut position = 0;
    prepared.retain(|note| {
        let keep = last_read.get(&note.rel_path) == Some(&position);
        position += 1;
        keep
    });
    let mut identities = std::collections::HashSet::new();
    for note in &mut prepared {
        if !identities.insert(note.note_id.clone()) {
            note.note_id = conflict_id(Some(&note.note_id), &note.rel_path);
        }
    }
    Ok(prepared)
}

pub fn collect_index_mutation_inputs(
    conn: &Connection,
    vault: &Path,
    _changes: &[crate::model::PathChange],
    deleted_paths: &[String],
) -> Result<(NoteIndexIdentitySnapshot, Vec<String>), IndexError> {
    Ok((
        collect_note_index_identities(conn)?,
        prepare_deleted_ids(conn, vault, deleted_paths)?,
    ))
}

pub fn prepare_index_mutation(
    vault: &Path,
    changes: &[crate::model::PathChange],
    identities: &NoteIndexIdentitySnapshot,
    deleted_ids: Vec<String>,
) -> Result<PreparedIndexMutation, IndexError> {
    Ok(PreparedIndexMutation {
        notes: prepare_path_changes_with_identities(vault, changes, identities)?,
        deleted_ids,
    })
}

/// The keys of renamed notes that were made from the old path (`amby-opaque:`, `amby-conflict:`) and
/// are not carried over by the new rows: their old rows are stale once the rename is done.
pub fn stale_path_identities(
    vault: &Path,
    identities: &NoteIndexIdentitySnapshot,
    changes: &[crate::model::PathChange],
    prepared: &[PreparedNoteIndex],
) -> Vec<String> {
    let mut stale = Vec::new();
    for change in changes {
        if change.old_path.is_empty()
            || change.new_path.is_empty()
            || change.old_path == change.new_path
            || !is_markdown(Path::new(&change.old_path))
        {
            continue;
        }
        let Ok(old_rel) = relative_path(vault, Path::new(&change.old_path)) else {
            continue;
        };
        if let Some(id) = identities
            .by_path
            .get(&old_rel)
            .filter(|id| is_path_identity(id))
        {
            if !prepared.iter().any(|note| &note.note_id == id) {
                stale.push(id.clone());
            }
        }
    }
    stale
}

pub fn prepare_deleted_ids(
    conn: &Connection,
    vault: &Path,
    deleted_paths: &[String],
) -> Result<Vec<String>, IndexError> {
    let mut deleted_ids = Vec::new();
    for path in deleted_paths {
        let path = Path::new(path);
        if !is_markdown(path) {
            continue;
        }
        let rel_path = relative_path(vault, path)?;
        let id: Option<String> = conn
            .query_row("SELECT id FROM notes WHERE path = ?1", [&rel_path], |row| {
                row.get(0)
            })
            .optional()?;
        if let Some(id) = id {
            deleted_ids.push(id);
        }
    }
    Ok(deleted_ids)
}

pub fn apply_deleted_ids(
    tx: &rusqlite::Transaction<'_>,
    deleted_ids: &[String],
) -> Result<(), IndexError> {
    for id in deleted_ids {
        tx.execute(
            "UPDATE links SET target_note_id = NULL WHERE target_note_id = ?1",
            [id],
        )?;
        tx.execute("DELETE FROM tags WHERE note_id = ?1", [id])?;
        tx.execute("DELETE FROM links WHERE note_id = ?1", [id])?;
        tx.execute("DELETE FROM notes WHERE id = ?1", [id])?;
    }
    Ok(())
}

pub fn apply_prepared_index_updates(
    conn: &Connection,
    prepared_notes: &[PreparedNoteIndex],
    deleted_ids: &[String],
) -> Result<(), IndexError> {
    let tx = conn.unchecked_transaction()?;
    for prepared in prepared_notes {
        apply_prepared_note_index_inner(&tx, prepared, false)?;
    }
    apply_deleted_ids(&tx, deleted_ids)?;
    if !prepared_notes.is_empty() {
        let lookup = super::links::build_note_lookup(&tx)?;
        for prepared in prepared_notes {
            super::links::resolve_links_for_note_with(&tx, &prepared.note_id, &lookup)?;
        }
    }
    tx.commit().map_err(IndexError::from)
}

pub fn index_apply_path_changes(
    conn: &Connection,
    vault: &Path,
    changes: &[crate::model::PathChange],
) -> Result<(), IndexError> {
    let prepared = prepare_path_changes(conn, vault, changes)?;
    apply_prepared_index_updates(conn, &prepared, &[])
}

pub fn index_apply_mutation(
    conn: &Connection,
    vault: &Path,
    changes: &[crate::model::PathChange],
    deleted_paths: &[String],
) -> Result<Vec<String>, IndexError> {
    let prepared = prepare_path_changes(conn, vault, changes)?;
    let deleted_ids = prepare_deleted_ids(conn, vault, deleted_paths)?;
    apply_prepared_index_updates(conn, &prepared, &deleted_ids)?;
    Ok(deleted_ids)
}

pub fn note_id_for_path(
    conn: &Connection,
    vault: &Path,
    path: &Path,
) -> Result<Option<String>, IndexError> {
    let rel_path = relative_path(vault, path)?;
    conn.query_row("SELECT id FROM notes WHERE path = ?1", [&rel_path], |row| {
        row.get(0)
    })
    .optional()
    .map_err(IndexError::from)
}

pub fn index_update_note(
    conn: &Connection,
    vault: &Path,
    path: &Path,
    content: &str,
) -> Result<(), IndexError> {
    let parsed = frontmatter::parse_markdown(content);
    let note_id = parsed
        .note_id()
        .ok_or(IndexError::Identity("Note does not have a frontmatter ID"))?;
    ensure_unique_identity(conn, note_id)?;
    upsert_note_index(conn, vault, note_id, &parsed.body, path)
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::{
        body_revision, commit_prepared_note_write, prepare_note_write, read_note,
        upsert_note_index, write_note_filesystem,
    };
    use crate::history;
    use crate::index::open_connection;
    use crate::model::WriteNoteError;

    #[test]
    fn a_save_that_rewrites_source_keeps_the_whole_previous_file_in_history() {
        let vault =
            std::env::temp_dir().join(format!("amby_note_rewrite_{}", ulid::Ulid::generate()));
        fs::create_dir_all(&vault).expect("create vault");
        let id = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
        let path = vault.join("Note.md");
        let original = format!("---\namby-id: {id}\n---\n* * *\n\n1) one\n2) two\n");
        fs::write(&path, &original).expect("write note");
        let conn = open_connection(&vault).expect("open index");
        upsert_note_index(&conn, &vault, id, "* * *\n\n1) one\n2) two\n", &path)
            .expect("index note");

        // An ordinary autosave first: it takes the snapshot of its ten-minute window.
        let revision = read_note(&conn, &vault, id).expect("read").revision;
        let (_, _, revision) = write_note_filesystem(
            &conn,
            &vault,
            id,
            "* * *\n\n1) one\n2) two\n\ntail\n",
            &revision,
        )
        .expect("autosave");
        let before_rewrite = fs::read(&path).expect("file before the rewrite");

        // The editor now writes the list in its own form. Without the forced reason
        // this save would fall inside the window and leave no copy of the file above.
        let prepared = prepare_note_write(
            &conn,
            &vault,
            id,
            "* * *\n\n1. one!\n2. two\n\ntail\n",
            &revision,
        )
        .expect("prepare");
        commit_prepared_note_write(&vault, prepared, history::SOURCE_REWRITE_REASON)
            .expect("rewriting save");

        let snapshots = history::list_snapshots(&vault, &path).expect("snapshots");
        let rewrite = snapshots
            .iter()
            .find(|snapshot| snapshot.reason == history::SOURCE_REWRITE_REASON)
            .expect("snapshot taken before the rewrite");
        assert_eq!(
            history::read_snapshot_text(&vault, &rewrite.id)
                .expect("snapshot text")
                .content
                .as_bytes(),
            before_rewrite.as_slice()
        );
        assert_eq!(snapshots.len(), 2);
        // Windows does not remove a folder while the index in it is open.
        drop(conn);
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn stale_renderer_revision_cannot_overwrite_a_newer_note_save() {
        let vault = std::env::temp_dir().join(format!("amby_note_cas_{}", ulid::Ulid::generate()));
        fs::create_dir_all(&vault).expect("create vault");
        let path = vault.join("Note.md");
        fs::write(
            &path,
            "---\namby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\n---\ninitial\n",
        )
        .expect("write note");
        let conn = open_connection(&vault).expect("open index");
        upsert_note_index(
            &conn,
            &vault,
            "01ARZ3NDEKTSV4RRFFQ69G5FAV",
            "initial\n",
            &path,
        )
        .expect("index note");

        // Two independent renderer reads observe the same initial revision.
        let first_reader =
            read_note(&conn, &vault, "01ARZ3NDEKTSV4RRFFQ69G5FAV").expect("first read");
        let second_reader =
            read_note(&conn, &vault, "01ARZ3NDEKTSV4RRFFQ69G5FAV").expect("second read");
        assert_eq!(first_reader.revision, second_reader.revision);

        let (_, _, written_revision) = write_note_filesystem(
            &conn,
            &vault,
            "01ARZ3NDEKTSV4RRFFQ69G5FAV",
            "saved by first renderer\n",
            &first_reader.revision,
        )
        .expect("first writer succeeds");

        let error = write_note_filesystem(
            &conn,
            &vault,
            "01ARZ3NDEKTSV4RRFFQ69G5FAV",
            "stale second renderer buffer\n",
            &second_reader.revision,
        )
        .expect_err("stale writer must fail CAS");
        match error {
            WriteNoteError::RevisionConflict { actual_revision } => {
                assert_eq!(actual_revision, written_revision);
            }
            WriteNoteError::Failed { message } => panic!("unexpected write failure: {message}"),
        }
        assert_eq!(
            read_note(&conn, &vault, "01ARZ3NDEKTSV4RRFFQ69G5FAV")
                .expect("read saved note")
                .content,
            "saved by first renderer\n"
        );

        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn revision_hashes_the_actual_body_bytes_before_frontend_line_ending_normalization() {
        let body = "one\r\ntwo\r\n";
        assert_ne!(
            body_revision(body),
            body_revision(&body.replace("\r\n", "\n"))
        );
    }

    #[test]
    fn returned_revision_allows_the_next_save_when_crlf_is_preserved() {
        let vault =
            std::env::temp_dir().join(format!("amby_note_crlf_cas_{}", ulid::Ulid::generate()));
        fs::create_dir_all(&vault).expect("create vault");
        let path = vault.join("Note.md");
        fs::write(
            &path,
            "---\r\namby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\r\n---\r\none\r\n",
        )
        .expect("write note");
        let conn = open_connection(&vault).expect("open index");
        upsert_note_index(
            &conn,
            &vault,
            "01ARZ3NDEKTSV4RRFFQ69G5FAV",
            "one\r\n",
            &path,
        )
        .expect("index note");

        let initial = read_note(&conn, &vault, "01ARZ3NDEKTSV4RRFFQ69G5FAV").expect("read initial");
        assert_eq!(initial.content, "one\n");
        assert_eq!(
            initial.source,
            "---\r\namby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\r\n---\r\none\r\n"
        );
        let (_, _, first_revision) = write_note_filesystem(
            &conn,
            &vault,
            "01ARZ3NDEKTSV4RRFFQ69G5FAV",
            "two\n",
            &initial.revision,
        )
        .expect("first save");
        assert_eq!(
            read_note(&conn, &vault, "01ARZ3NDEKTSV4RRFFQ69G5FAV")
                .expect("read after first save")
                .revision,
            first_revision
        );
        write_note_filesystem(
            &conn,
            &vault,
            "01ARZ3NDEKTSV4RRFFQ69G5FAV",
            "three\n",
            &first_revision,
        )
        .expect("second save with returned revision");

        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn open_note_matches_separate_reads_for_lf_crlf_bom_and_malformed() {
        let vault =
            std::env::temp_dir().join(format!("amby_open_note_parity_{}", ulid::Ulid::generate()));
        fs::create_dir_all(&vault).expect("create vault");
        let lf_id = "01ARZ3NDEKTSV4RRFFQ69G5FA1";
        let crlf_id = "01ARZ3NDEKTSV4RRFFQ69G5FA2";
        fs::write(
            vault.join("LF.md"),
            format!("---\namby-id: {lf_id}\ntags:\n  - a\n  - b\n---\n# LF\n\nhello\n"),
        )
        .expect("write LF note");
        fs::write(
            vault.join("CRLF.md"),
            format!("\u{feff}---\r\namby-id: {crlf_id}\r\nstatus: Open\r\n---\r\n# CRLF\r\n\r\nline1\r\nline2\r\n"),
        )
        .expect("write CRLF note");
        fs::write(vault.join("Bad.md"), "---\n: invalid: [\n---\nbody\n").expect("write bad note");

        let conn = open_connection(&vault).expect("open index");
        crate::index::sync_vault(&conn, &vault).expect("sync vault");

        let mut ids = vec![lf_id.to_owned(), crlf_id.to_owned()];
        let mut stmt = conn
            .prepare("SELECT id FROM notes WHERE path LIKE '%Bad.md'")
            .expect("prepare");
        let bad_id: String = stmt.query_row([], |r| r.get(0)).expect("bad id");
        drop(stmt);
        ids.push(bad_id);

        for id in ids {
            let opened = super::open_note_with_reason(&conn, &vault, &id).expect("open_note");
            let note = super::read_note_with_reason(&conn, &vault, &id).expect("read_note");
            let meta = super::note_metadata(&conn, &vault, &id).expect("note_metadata");
            let created = super::note_created_at(&conn, &id).expect("note_created_at");
            let props = super::note_properties(&conn, &vault, &id).expect("note_properties");

            assert_eq!(
                opened.note.content, note.content,
                "content mismatch for {id}"
            );
            assert_eq!(
                opened.note.revision, note.revision,
                "revision mismatch for {id}"
            );
            assert_eq!(opened.note.source, note.source, "source mismatch for {id}");
            assert_eq!(
                opened.metadata.created, created,
                "created mismatch for {id}"
            );
            assert_eq!(
                opened.metadata.modified, meta.modified,
                "modified mismatch for {id}"
            );
            assert_eq!(
                opened.metadata.word_count, meta.word_count,
                "word_count mismatch for {id}"
            );
            assert_eq!(
                serde_json::to_value(&opened.properties).expect("serialize opened props"),
                serde_json::to_value(&props).expect("serialize separate props"),
                "properties mismatch for {id}"
            );
        }
        let _ = fs::remove_dir_all(vault);
    }
}
