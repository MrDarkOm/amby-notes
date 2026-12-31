//! Notes and attachments for plugins (`api.notes`, `api.attachments`). Paths are vault-relative with
//! `/`; hidden folders and Amby's own are not reachable. Plugin reads and writes are bound
//! to the activation that started them, including the single-note ID migration.

use std::path::Path;

use amby_core::vault_tools::attachments::{link_markdown, visible_attachment, Imported};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use serde::Serialize;

use super::assets::import_asset_bytes_locked;
use super::mutations::mutation_paths;
use super::note_templates::create_in_folder_locked;
use crate::lock_util::LockExt;
use crate::storage_error::{StorageError, StorageErrorCode};
use crate::vault_context::VaultContext;
use crate::vault_index;
use crate::watcher::{self, WatcherState};

/// The same limit as for a pasted file and a web answer.
const MAX_BYTES: usize = crate::bundle::MAX_PASTED_BYTES;
/// How the refusal of a too large file begins; the plugin host turns it into `tooLarge`.
pub(crate) const TOO_LARGE: &str = "attachmentTooLarge";

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginNote {
    pub id: String,
    pub path: String,
    pub title: String,
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginAttachment {
    pub path: String,
    /// What to write into the note to show or link the file.
    pub markdown: String,
}

fn error(code: StorageErrorCode, detail: impl Into<String>) -> StorageError {
    StorageError::new(code, detail)
}

/// No hidden or service folder, no `..`, not absolute. An empty path is the vault itself.
fn visible_folder(folder: &str) -> Result<String, StorageError> {
    let folder = folder.replace('\\', "/");
    let folder = folder.trim_end_matches('/');
    let visible = folder.is_empty()
        || folder.split('/').all(|part| {
            !part.trim().is_empty()
                && !part.starts_with('.')
                && !part.contains(':')
                && !amby_core::vault::scan::is_service_directory(&part.to_ascii_lowercase())
        });
    if visible {
        Ok(folder.to_owned())
    } else {
        Err(error(StorageErrorCode::InvalidPath, "accessDenied"))
    }
}

/// Keep the activation fixed from the check through the last filesystem operation.
/// Vault activation takes this gate before locking the connection too.
fn lock_activation(
    db: &VaultContext,
    expected: u64,
) -> Result<std::sync::MutexGuard<'_, ()>, StorageError> {
    let gate = db.mutation_gate.lock_or_recover();
    if db.generation().ok() != Some(expected) {
        return Err(error(StorageErrorCode::Failed, "vaultChanged"));
    }
    Ok(gate)
}

/// Internal host result. The public plugin API receives only the body. The host needs
/// the indexed path to check older recovery entries without listing the entire vault.
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginNoteRead {
    pub content: String,
    pub source: String,
    pub revision: String,
    pub path: String,
}

#[tauri::command]
#[specta::specta]
pub async fn plugin_read_note(
    app: tauri::AppHandle,
    note_id: String,
    expected_generation: u64,
) -> Result<PluginNoteRead, StorageError> {
    super::mutation_queue::vault_mutation(
        app,
        StorageError::from,
        |_| error(StorageErrorCode::Failed, "vaultChanged"),
        move |app, generation, _gate| {
            use tauri::Manager;
            if generation != expected_generation {
                return Err(error(StorageErrorCode::Failed, "vaultChanged"));
            }
            let db = app.state::<VaultContext>();
            read_locked(&db, &note_id)
        },
    )
    .await
}

#[cfg(test)]
pub(crate) fn read_inner(
    db: &VaultContext,
    note_id: &str,
    expected_generation: u64,
) -> Result<PluginNoteRead, StorageError> {
    let _gate = lock_activation(db, expected_generation)?;
    read_locked(db, note_id)
}

fn read_locked(db: &VaultContext, note_id: &str) -> Result<PluginNoteRead, StorageError> {
    super::vault::migrate_note_id_locked(db, note_id)?;
    let guard = db.conn.lock_or_recover();
    let conn = guard.as_ref().ok_or("No vault open")?;
    let note = vault_index::read_note(conn, &conn.root, note_id)?;
    let path = vault_index::note_metadata(conn, &conn.root, note_id)?.path;
    Ok(PluginNoteRead {
        content: note.content,
        source: note.source,
        revision: note.revision,
        path,
    })
}

#[tauri::command]
#[specta::specta]
pub async fn plugin_list_notes(
    app: tauri::AppHandle,
    expected_generation: u64,
) -> Result<Vec<PluginNote>, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let _gate = lock_activation(&db, expected_generation)?;
        list_inner(&db)
    })
    .await
}

pub(crate) fn list_inner(db: &VaultContext) -> Result<Vec<PluginNote>, StorageError> {
    let guard = db.conn.lock_or_recover();
    let conn = guard
        .as_ref()
        .ok_or_else(|| error(StorageErrorCode::Failed, "No vault open"))?;
    let read = || -> rusqlite::Result<Vec<PluginNote>> {
        conn.prepare("SELECT id, path, title FROM notes ORDER BY path")?
            .query_map([], |row| {
                Ok(PluginNote {
                    id: row.get(0)?,
                    path: row.get(1)?,
                    title: row.get(2)?,
                })
            })?
            .filter(|note| {
                // The Markdown wrapper of a drawing: its text belongs to the drawing editor.
                !matches!(note, Ok(note) if note.path.ends_with(".excalidraw.md"))
            })
            .collect()
    };
    read().map_err(|failure| error(StorageErrorCode::Failed, failure.to_string()))
}

#[tauri::command]
#[specta::specta]
pub async fn plugin_create_note(
    app: tauri::AppHandle,
    folder: String,
    title: String,
    markdown: String,
    expected_generation: u64,
) -> Result<PluginNote, StorageError> {
    super::mutation_queue::vault_mutation(
        app,
        StorageError::from,
        |_| error(StorageErrorCode::Failed, "vaultChanged"),
        move |app, generation, gate| {
            use tauri::Manager;
            if generation != expected_generation {
                return Err(error(StorageErrorCode::Failed, "vaultChanged"));
            }
            let db = app.state::<VaultContext>();
            let watcher_state = app.state::<WatcherState>();
            let (note, paths) = create_inner(&db, &watcher_state, &folder, title, &markdown)?;
            let root = db.root()?;
            drop(gate);
            // Every window, the plugin's own included, brings its tree up to date from this event.
            watcher::notify_published_files(app, &root, generation, &paths, None);
            Ok(note)
        },
    )
    .await
}

/// Caller holds the mutation gate.
pub(crate) fn create_inner(
    db: &VaultContext,
    watcher_state: &WatcherState,
    folder: &str,
    title: String,
    markdown: &str,
) -> Result<(PluginNote, Vec<std::path::PathBuf>), StorageError> {
    let root = db.root()?;
    let folder = visible_folder(folder)?;
    let (outcome, new_folder) =
        create_in_folder_locked(db, watcher_state, &root, &folder, title.clone(), markdown)?;
    let mut paths = mutation_paths(&outcome.mutation);
    paths.extend(new_folder);
    paths.sort();
    paths.dedup();
    let created = || {
        let id = outcome.mutation.primary_id.clone()?;
        let path = Path::new(outcome.mutation.primary_path.as_ref()?);
        Some(PluginNote {
            id,
            path: vault_index::relative_path(&root, path).ok()?,
            title: title.trim().to_owned(),
        })
    };
    let note = created().ok_or_else(|| error(StorageErrorCode::Failed, "created note unknown"))?;
    Ok((note, paths))
}

/// Whether a file name belongs to a note, in any spelling a file system can resolve to one:
/// any case, trailing dots and spaces, an NTFS stream. Plugins handle notes through `api.notes`
/// only. The plugin host has the same rule (`namesNote` in `plugin-notes.ts`), and both are
/// tested with `tests/fixtures/plugin-attachment-names.json`.
fn names_note(name: &str) -> bool {
    let before_stream = name.split(':').next().unwrap_or_default();
    // The whole name too: outside Windows `10:30.md` is one name, and a note.
    has_note_extension(before_stream) || has_note_extension(name)
}

fn has_note_extension(name: &str) -> bool {
    // Unicode White_Space and the byte order mark.
    let space = |c: char| c.is_whitespace() || c == '\u{feff}';
    let name = name.trim_end_matches(|c: char| c == '.' || space(c));
    name.rsplit_once('.').is_some_and(|(_, extension)| {
        let extension = extension.trim_matches(space);
        extension.eq_ignore_ascii_case("md") || extension.eq_ignore_ascii_case("markdown")
    })
}

/// The bytes of a visible file that is not a note, as Base64.
#[tauri::command]
#[specta::specta]
pub async fn plugin_read_attachment(
    app: tauri::AppHandle,
    path: String,
    expected_generation: u64,
) -> Result<String, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let _gate = lock_activation(&db, expected_generation)?;
        read_attachment_inner(&db.root()?, &path)
    })
    .await
}

pub(crate) fn read_attachment_inner(root: &Path, path: &str) -> Result<String, StorageError> {
    let relative = path.replace('\\', "/");
    let file = visible_attachment(root, &relative).map_err(|code| {
        let kind = match code {
            "notFound" => StorageErrorCode::NotFound,
            _ => StorageErrorCode::InvalidPath,
        };
        error(kind, code)
    })?;
    if file
        .file_name()
        .is_some_and(|name| names_note(&name.to_string_lossy()))
    {
        return Err(error(StorageErrorCode::InvalidPath, "notAnAttachment"));
    }
    let size = std::fs::metadata(&file)
        .map_err(|failure| StorageError::from_io(&failure))?
        .len();
    if size > MAX_BYTES as u64 {
        return Err(error(StorageErrorCode::Failed, TOO_LARGE));
    }
    let bytes = std::fs::read(&file).map_err(|failure| StorageError::from_io(&failure))?;
    Ok(BASE64.encode(bytes))
}

/// Puts a new file where attachments of the note live, under a name that is free.
#[tauri::command]
#[specta::specta]
pub async fn plugin_add_attachment(
    app: tauri::AppHandle,
    note_id: String,
    name: String,
    data: String,
    expected_generation: u64,
) -> Result<PluginAttachment, StorageError> {
    super::mutation_queue::vault_mutation(
        app,
        StorageError::from,
        |_| error(StorageErrorCode::Failed, "vaultChanged"),
        move |app, generation, _gate| {
            use tauri::Manager;
            if generation != expected_generation {
                return Err(error(StorageErrorCode::Failed, "vaultChanged"));
            }
            let db = app.state::<VaultContext>();
            let watcher_state = app.state::<WatcherState>();
            add_attachment_inner(&db, &watcher_state, &note_id, &name, &data)
        },
    )
    .await
}

/// Caller holds the mutation gate.
pub(crate) fn add_attachment_inner(
    db: &VaultContext,
    watcher_state: &WatcherState,
    note_id: &str,
    name: &str,
    data: &str,
) -> Result<PluginAttachment, StorageError> {
    let name = name.trim();
    if name.is_empty() || name.len() > 255 || name.contains(['/', '\\', '\n', '\r', '\0']) {
        return Err(error(StorageErrorCode::InvalidPath, "invalidName"));
    }
    if names_note(name) {
        return Err(error(StorageErrorCode::InvalidPath, "notAnAttachment"));
    }
    if data.len() / 4 * 3 > MAX_BYTES + 2 {
        return Err(error(StorageErrorCode::Failed, TOO_LARGE));
    }
    let bytes = BASE64
        .decode(data)
        .map_err(|_| error(StorageErrorCode::Failed, "invalidData"))?;
    let root = db.root()?;
    let note = {
        let guard = db.conn.lock_or_recover();
        let conn = guard
            .as_ref()
            .ok_or_else(|| error(StorageErrorCode::Failed, "No vault open"))?;
        vault_index::note_metadata(conn, &conn.root, note_id)
            .map_err(|detail| error(StorageErrorCode::NotFound, detail))?
            .path
    };
    let extension = Path::new(name)
        .extension()
        .map(|extension| extension.to_string_lossy().into_owned())
        .unwrap_or_default();
    let asset = import_asset_bytes_locked(db, watcher_state, &note, &bytes, &extension)?;
    let path = vault_index::relative_path(&root, Path::new(&asset.abs_path))?;
    let markdown = link_markdown(&Imported {
        path: path.clone(),
        link_target: asset.rel_path,
        name: name.to_owned(),
        kind: asset.kind,
        size: bytes.len() as u64,
    });
    Ok(PluginAttachment {
        path,
        markdown: markdown.trim_end().to_owned(),
    })
}
