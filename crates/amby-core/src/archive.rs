//! The archive: what the person put away but wants to keep (docs/sync-plan.md, appendix К).
//!
//! The archive is the hidden synchronised folder `.amby/archive/` that repeats the paths of the
//! vault (К1); each file has a record `.amby/archive/.meta/<id>.json` `{path, archivedAtMs}` (К8).
//! An entry of the list is identified by its path inside the archive (К6). When that path got a free
//! name (`Work 2`), the record also keeps `originalPath`, the path the item had in the vault.

use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::model::FsMutationResult;
use crate::recycle_bin::{DeleteMode, TrashPreview};
use crate::system_recycle_bin::SystemTrash;

/// Where the archive lies: `<vault>/.amby/archive` (К1).
pub fn archive_root(vault: &Path) -> PathBuf {
    vault.join(".amby").join("archive")
}

/// Where the records of the times lie: `<vault>/.amby/archive/.meta` (К8).
pub fn meta_root(vault: &Path) -> PathBuf {
    archive_root(vault).join(".meta")
}

/// A file of the archive as the panel shows it (К6): one row per file, with its folders.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveEntry {
    /// An identifier for `restore` / `purge` / `read_preview`; its form is not part of the contract.
    pub id: String,
    /// The path in the vault the file had and is restored to; not always its path inside
    /// `.amby/archive/`, which gets a free name when taken.
    pub original_path: String,
    /// The time of the move to the archive: `archivedAtMs` of the record, and the time of the file
    /// itself when there is no record (К8).
    pub archived_at_ms: u64,
    /// The name of the file.
    pub name: String,
}

/// The record `.amby/archive/.meta/<id>.json` (К8). Fields the code does not know are kept.
#[derive(Clone, Debug, PartialEq)]
pub struct ArchiveMeta {
    pub path: String,
    pub archived_at_ms: u64,
    pub extra: serde_json::Map<String, serde_json::Value>,
}

impl ArchiveMeta {
    /// Reads a record; the key names on disk are `path` and `archivedAtMs` (К8).
    pub fn parse(bytes: &[u8]) -> Result<Self, String> {
        let value: serde_json::Value =
            serde_json::from_slice(bytes).map_err(|error| error.to_string())?;
        let serde_json::Value::Object(mut map) = value else {
            return Err("An archive record is not an object".to_string());
        };
        let path = match map.remove("path") {
            Some(serde_json::Value::String(path)) => path,
            _ => return Err("An archive record has no `path`".to_string()),
        };
        let archived_at_ms = map
            .remove("archivedAtMs")
            .and_then(|value| value.as_u64())
            .ok_or_else(|| "An archive record has no `archivedAtMs`".to_string())?;
        Ok(Self {
            path,
            archived_at_ms,
            extra: map,
        })
    }

    /// The path the file had in the vault: `originalPath` when the record has a usable one, and
    /// `path` otherwise (older records). The record is synced, so the value is not trusted: it
    /// must stay in the vault, outside service folders, at the same depth as `path` (a free name
    /// only ever changes a name).
    fn original(&self) -> &str {
        self.extra
            .get(ORIGINAL_PATH)
            .and_then(serde_json::Value::as_str)
            .filter(|original| {
                is_plain_relative(original)
                    && !amby_sync_core::engine::history::is_service_path(original)
                    && original.split('/').count() == self.path.split('/').count()
            })
            .unwrap_or(&self.path)
    }

    /// The record of the file at `path` in the archive that had `original` in the vault.
    pub(crate) fn new(path: &str, original: &str, archived_at_ms: u64) -> Self {
        let mut extra = serde_json::Map::new();
        if original != path {
            extra.insert(ORIGINAL_PATH.to_string(), original.into());
        }
        Self {
            path: path.to_string(),
            archived_at_ms,
            extra,
        }
    }

    /// The bytes of the record: `path`, `archivedAtMs` and every unknown field as it was (К8).
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut map = self.extra.clone();
        map.insert(
            "path".to_string(),
            serde_json::Value::String(self.path.clone()),
        );
        map.insert(
            "archivedAtMs".to_string(),
            serde_json::Value::from(self.archived_at_ms),
        );
        serde_json::to_vec_pretty(&serde_json::Value::Object(map)).unwrap_or_default()
    }
}

const ORIGINAL_PATH: &str = "originalPath";
const MAX_LISTED_FILES: usize = 20_000;
const MAX_RECORDS: usize = 100_000;
const RECORD_MAX_BYTES: u64 = 64 * 1024;

pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or_default()
}

/// A plain relative path of `/`-separated normal components: nothing that leads out of the
/// archive or the vault (К1, К6).
pub fn is_plain_relative(path: &str) -> bool {
    !path.is_empty()
        && !path.contains('\\')
        && Path::new(path)
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
}

fn archive_file_path(vault: &Path, id: &str) -> Result<PathBuf, String> {
    if !is_plain_relative(id) || id == ".meta" || id.starts_with(".meta/") {
        return Err("Invalid archive identifier".to_string());
    }
    let path = crate::paths::confine_rel_no_symlinks(vault, &format!(".amby/archive/{id}"))?;
    match fs::symlink_metadata(&path) {
        Ok(metadata) if metadata.is_file() => Ok(path),
        _ => Err("Archive entry not found".to_string()),
    }
}

pub(crate) fn meta_files(vault: &Path) -> Vec<PathBuf> {
    fs::read_dir(meta_root(vault))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "json"))
        .take(MAX_RECORDS)
        .collect()
}

pub(crate) fn read_meta(path: &Path) -> Option<ArchiveMeta> {
    use std::io::Read;
    let mut bytes = Vec::new();
    fs::File::open(path)
        .ok()?
        .take(RECORD_MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() as u64 > RECORD_MAX_BYTES {
        return None;
    }
    ArchiveMeta::parse(&bytes).ok()
}

/// Writes the record of the file at `archive_path` (К8, К11 (а)): `id` names the record.
pub(crate) fn write_meta(
    vault: &Path,
    id: &str,
    archive_path: &str,
    original_path: &str,
    archived_at_ms: u64,
) -> Result<(), String> {
    let meta = ArchiveMeta::new(archive_path, original_path, archived_at_ms);
    crate::frontmatter::atomic_write_bytes(
        &meta_root(vault).join(format!("{id}.json")),
        &meta.to_bytes(),
    )
}

/// Removes the records of the file at `archive_path` (К11 (г)). Records are ours, not the
/// person's: a record that cannot be removed is left (a stale time does no harm).
fn remove_metas_for(vault: &Path, archive_path: &str) {
    for path in meta_files(vault) {
        if read_meta(&path).is_some_and(|meta| meta.path == archive_path) {
            let _ = fs::remove_file(path);
        }
    }
}

/// Every file under `dir` (not following links), as `/`-paths relative to `base`.
pub(crate) fn files_below(base: &Path, dir: &Path, out: &mut Vec<String>) {
    let Ok(read) = fs::read_dir(dir) else {
        return;
    };
    for entry in read.flatten() {
        if out.len() >= MAX_RECORDS {
            return;
        }
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() {
            files_below(base, &entry.path(), out);
        } else if kind.is_file() {
            if let Ok(rel) = entry.path().strip_prefix(base) {
                out.push(rel.to_string_lossy().replace('\\', "/"));
            }
        }
    }
}

/// «В архив» (К1): moves the file or folder (a note of a bundle takes its folder, as the old trash
/// did) to `.amby/archive/<its path in the vault>` by renaming, and writes the record of every
/// file moved (К8). A path outside the vault or inside `.amby/` is refused. When the place in the
/// archive is taken, the item goes next to it under a free name and nothing in the archive is
/// replaced.
pub fn move_to_archive(vault: &Path, path: &Path) -> Result<FsMutationResult, String> {
    move_to_archive_scoped(vault, path, crate::recycle_bin::TrashScope::Item)
}

pub fn move_to_archive_scoped(
    vault: &Path,
    path: &Path,
    scope: crate::recycle_bin::TrashScope,
) -> Result<FsMutationResult, String> {
    let preview = crate::recycle_bin::preview_move_to_trash_scoped(vault, path, scope)?;
    let vault_path = vault.canonicalize().map_err(|error| error.to_string())?;
    let relative = preview
        .original_path
        .strip_prefix(&vault_path)
        .map_err(|_| "Cannot determine the vault-relative archive path".to_string())?
        .to_string_lossy()
        .replace('\\', "/");
    if relative.is_empty() {
        return Err("The vault itself cannot be archived".to_string());
    }
    if amby_sync_core::engine::history::is_service_path(&relative) {
        return Err("Service files cannot be archived".to_string());
    }
    let deleted_paths = preview
        .deleted_paths
        .iter()
        .map(|path| crate::bundle::path_string(path))
        .collect();
    let wanted = archive_root(&vault_path).join(&relative);
    let parent = wanted
        .parent()
        .ok_or("Archive target has no parent")?
        .to_path_buf();
    fs::create_dir_all(&parent).map_err(|error| error.to_string())?;
    let name = wanted
        .file_name()
        .ok_or("Archive target has no name")?
        .to_string_lossy()
        .into_owned();
    // `free_path` takes the place itself when it is free and never a taken one: nothing in the
    // archive is replaced.
    let target = crate::paths::free_path(&parent, &name);
    crate::atomic_fs::rename_no_replace(&preview.original_path, &target)
        .map_err(|error| error.to_string())?;
    let archived_at = now_ms();
    let mut files = Vec::new();
    if fs::symlink_metadata(&target).is_ok_and(|meta| meta.is_dir()) {
        files_below(&archive_root(&vault_path), &target, &mut files);
    } else if let Ok(rel) = target.strip_prefix(archive_root(&vault_path)) {
        files.push(rel.to_string_lossy().replace('\\', "/"));
    }
    let archive_id = target
        .strip_prefix(archive_root(&vault_path))
        .map_err(|_| "Archive target left the archive".to_string())?
        .to_string_lossy()
        .replace('\\', "/");
    for file in files {
        let id = ulid::Ulid::generate().to_string();
        // `file` is `archive_id` or lies below it.
        let original = format!("{relative}{}", &file[archive_id.len()..]);
        if let Err(error) = write_meta(&vault_path, &id, &file, &original, archived_at) {
            // The file is safely in the archive; without a record the list shows its own time.
            tracing::warn!(event = "archive_record_failed", path = %file, error = %error);
        }
    }
    Ok(FsMutationResult {
        tree_patch: None,
        also_touched: Vec::new(),
        undo: None,
        primary_id: None,
        primary_path: None,
        path_changes: Vec::new(),
        deleted_paths,
        deleted_ids: Vec::new(),
    })
}

/// Whether the list shows the archived file at `path`: not a record, and not the litter the
/// synchronisation never carries (Р4).
fn is_listed(path: &str) -> bool {
    !path.starts_with(".meta/")
        && !amby_sync_core::engine::rules::is_excluded_path(&format!(".amby/archive/{path}"))
}

/// The newest record of every archived file that has one, by its path in the archive.
fn newest_records(vault: &Path) -> std::collections::HashMap<String, ArchiveMeta> {
    let mut records = std::collections::HashMap::<String, ArchiveMeta>::new();
    for meta in meta_files(vault).iter().filter_map(|path| read_meta(path)) {
        match records.get(&meta.path) {
            Some(known) if known.archived_at_ms >= meta.archived_at_ms => {}
            _ => {
                records.insert(meta.path.clone(), meta);
            }
        }
    }
    records
}

/// The path in the vault of the archived file or folder `id`. A folder has no record of its own:
/// the records of the files in it must all name the same folder, or it keeps its archive path.
pub(crate) fn original_path(vault: &Path, id: &str) -> String {
    let root = archive_root(vault);
    let depth = id.split('/').count();
    let below = format!("{id}/");
    let mut found = None;
    for (path, meta) in newest_records(vault) {
        if path != id && !(path.starts_with(&below) && root.join(&path).is_file()) {
            continue;
        }
        let original = meta
            .original()
            .split('/')
            .take(depth)
            .collect::<Vec<_>>()
            .join("/");
        if found.as_ref().is_some_and(|known| *known != original) {
            return id.to_string();
        }
        found = Some(original);
    }
    found.unwrap_or_else(|| id.to_string())
}

/// The files of the archive (К6): everything under `.amby/archive/` except `.meta/`, newest first.
pub fn list(vault: &Path) -> Vec<ArchiveEntry> {
    let root = archive_root(vault);
    let mut paths = Vec::new();
    files_below(&root, &root, &mut paths);
    paths.retain(|path| is_listed(path));
    paths.truncate(MAX_LISTED_FILES);
    let records = newest_records(vault);
    let mut entries: Vec<ArchiveEntry> = paths
        .into_iter()
        .map(|path| {
            let record = records.get(&path);
            let original_path = record.map_or(path.as_str(), ArchiveMeta::original);
            let archived_at_ms = record.map(|meta| meta.archived_at_ms).unwrap_or_else(|| {
                fs::metadata(root.join(&path))
                    .and_then(|meta| meta.modified())
                    .ok()
                    .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                    .map(|elapsed| elapsed.as_millis() as u64)
                    .unwrap_or_default()
            });
            ArchiveEntry {
                name: original_path
                    .rsplit('/')
                    .next()
                    .unwrap_or(original_path)
                    .to_string(),
                original_path: original_path.to_string(),
                id: path,
                archived_at_ms,
            }
        })
        .collect();
    entries.sort_by(|a, b| {
        b.archived_at_ms
            .cmp(&a.archived_at_ms)
            .then_with(|| a.original_path.cmp(&b.original_path))
    });
    entries
}

/// Cleans up after the file or folder `id` left the archive: the folders above it that hold no
/// listed file any more are removed. The list shows only files, so empty folders of an archived
/// folder would otherwise stay there unseen. After a restore, `restored_to` is the vault-relative
/// place `id` went to, and the folders first get their own place in the vault back (next to it,
/// not under their archive names); the made folders are returned. A folder that holds anything (a
/// file the list does not show, a link) stays, and so does one whose place in the vault is taken
/// by a file.
pub(crate) fn release_empty_dirs(
    vault: &Path,
    id: &str,
    restored_to: Option<&str>,
) -> Vec<PathBuf> {
    let root = archive_root(vault);
    let gone = root.join(id);
    // The highest folder above the item without a listed file.
    let top = gone
        .ancestors()
        .skip(1)
        .take_while(|dir| *dir != root && dir.starts_with(&root))
        .take_while(|dir| {
            let mut files = Vec::new();
            files_below(&root, dir, &mut files);
            !files.iter().any(|file| is_listed(file))
        })
        .last();
    let mut made = Vec::new();
    if let Some(top) = top {
        // A destination at another depth says nothing about the folders: keep their names.
        let restored_to = restored_to.map(|to| {
            let same_depth = to.split('/').count() == id.split('/').count();
            if same_depth {
                to
            } else {
                id
            }
        });
        let place = restored_to.and_then(|restored_to| {
            let relative = top.strip_prefix(&root).ok()?;
            let depth = relative.components().count();
            Some(restored_to.split('/').take(depth).collect::<PathBuf>())
        });
        let chain = place.zip(restored_to.map(Path::new));
        release_dir(vault, top, chain.as_ref(), &gone, &root, &mut made);
    }
    made
}

/// `place` is the vault-relative folder `dir` returns to and the place the restored item went to;
/// `None` releases without restoring.
fn release_dir(
    vault: &Path,
    dir: &Path,
    place: Option<&(PathBuf, &Path)>,
    gone: &Path,
    root: &Path,
    made: &mut Vec<PathBuf>,
) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut empty = true;
    for entry in entries.flatten() {
        empty = false;
        if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            let child = entry.path();
            let child_place = place.map(|(place, restored_to)| {
                // On the way down to the restored item, take the names it went back to.
                let own = gone
                    .starts_with(&child)
                    .then(|| child.strip_prefix(root).ok())
                    .flatten()
                    .and_then(|relative| {
                        restored_to
                            .components()
                            .nth(relative.components().count() - 1)
                    });
                let name = own.map_or_else(|| entry.file_name(), |part| part.as_os_str().into());
                (place.join(name), *restored_to)
            });
            release_dir(vault, &child, child_place.as_ref(), gone, root, made);
        }
    }
    if let Some((place, _)) = place.filter(|_| empty) {
        let relative = place.to_string_lossy().replace('\\', "/");
        let Ok(place) = crate::paths::confine_rel_no_symlinks(vault, &relative) else {
            return;
        };
        let missing: Vec<PathBuf> = place
            .ancestors()
            .take_while(|path| *path != vault && !path.exists())
            .map(Path::to_path_buf)
            .collect();
        if fs::create_dir_all(&place).is_err() {
            return;
        }
        made.extend(missing.into_iter().rev());
    }
    // `remove_dir` refuses a folder that holds anything.
    let _ = fs::remove_dir(dir);
}

/// The archive identifier `move_to_archive_scoped` would give `original` now (its path in the
/// archive, a free name when its own is taken). Called under the mutation gate, right before the
/// move, so an undo of a merge knows where the merged note waits.
pub fn planned_id(vault: &Path, original: &Path) -> Result<String, String> {
    let vault_path = vault.canonicalize().map_err(|error| error.to_string())?;
    let relative = original
        .strip_prefix(&vault_path)
        .map_err(|_| "Cannot determine the vault-relative archive path".to_string())?
        .to_string_lossy()
        .replace('\\', "/");
    let wanted = archive_root(&vault_path).join(&relative);
    let parent = wanted.parent().ok_or("Archive target has no parent")?;
    let name = wanted
        .file_name()
        .ok_or("Archive target has no name")?
        .to_string_lossy()
        .into_owned();
    let target = crate::paths::free_path(parent, &name);
    Ok(target
        .strip_prefix(archive_root(&vault_path))
        .map_err(|_| "Archive target left the archive".to_string())?
        .to_string_lossy()
        .replace('\\', "/"))
}

/// Puts an archived file or folder back at exactly `destination`, never replacing anything (the
/// undo of a merge). Refuses when the entry is gone or `destination` is taken.
pub fn restore_exact(vault: &Path, id: &str, destination: &Path) -> Result<(), String> {
    if !is_plain_relative(id) || id == ".meta" || id.starts_with(".meta/") {
        return Err("Invalid archive identifier".to_string());
    }
    let vault_path = vault.canonicalize().map_err(|error| error.to_string())?;
    let source =
        crate::paths::confine_rel_no_symlinks(&vault_path, &format!(".amby/archive/{id}"))?;
    if fs::symlink_metadata(&source).is_err() {
        return Err("Archive entry not found".to_string());
    }
    fs::create_dir_all(destination.parent().ok_or("Restore target has no parent")?)
        .map_err(|error| error.to_string())?;
    crate::atomic_fs::rename_no_replace(&source, destination).map_err(|error| error.to_string())?;
    let restored_to = vault_relative(&vault_path, destination).unwrap_or_else(|| id.to_string());
    let below = format!("{id}/");
    for record in meta_files(&vault_path) {
        if read_meta(&record).is_some_and(|meta| meta.path == id || meta.path.starts_with(&below)) {
            let _ = fs::remove_file(record);
        }
    }
    release_empty_dirs(&vault_path, id, Some(&restored_to));
    Ok(())
}

fn vault_relative(vault: &Path, path: &Path) -> Option<String> {
    let relative = path.strip_prefix(vault).ok()?;
    Some(relative.to_string_lossy().replace('\\', "/"))
}

/// The archived file or folder of `id`, if it is there (for an undo's checks).
pub fn entry_path(vault: &Path, id: &str) -> Option<PathBuf> {
    if !is_plain_relative(id) || id == ".meta" || id.starts_with(".meta/") {
        return None;
    }
    let path = crate::paths::confine_rel_no_symlinks(vault, &format!(".amby/archive/{id}")).ok()?;
    fs::symlink_metadata(&path).ok().map(|_| path)
}

/// The places an archived item may return to, the best one first: its path in the vault, then its
/// path in the archive. A path is left out when a link or a file stands where a folder is needed.
/// A taken name gives a free one next to it. Creates nothing.
pub(crate) fn free_places(vault: &Path, id: &str) -> Vec<PathBuf> {
    let mut places = Vec::new();
    for wanted in [original_path(vault, id), id.to_string()] {
        let Ok(wanted) = crate::paths::confine_rel_no_symlinks(vault, &wanted) else {
            continue;
        };
        let (Some(parent), Some(name)) = (wanted.parent(), wanted.file_name()) else {
            continue;
        };
        let nearest = parent.ancestors().find(|path| path.exists());
        if !nearest.is_some_and(Path::is_dir) {
            continue;
        }
        let place = crate::paths::free_path(parent, &name.to_string_lossy());
        if !places.contains(&place) {
            places.push(place);
        }
    }
    places
}

/// Where «Вернуть» (К6) would put the file: the archived file and its final place, which is its
/// path in the vault, or a free name next to it when that is taken. Creates nothing.
pub fn restore_places(vault: &Path, id: &str) -> Result<(PathBuf, PathBuf), String> {
    let source = archive_file_path(vault, id)?;
    let vault_path = vault.canonicalize().map_err(|error| error.to_string())?;
    let place = free_places(&vault_path, id).into_iter().next();
    Ok((
        source,
        place.ok_or("The archived item has no place to return to")?,
    ))
}

/// «Вернуть» (К6): renames the file to its path in the vault **without replacing** anything; a
/// taken path gives a free name next to it (`Name 2.md`, the rule of `free_path`); missing folders
/// are created. With the last file of an archived folder its empty folders come back too.
/// `primary_path` of the result is the final absolute path.
pub fn restore(vault: &Path, id: &str) -> Result<FsMutationResult, String> {
    let (source, target) = restore_places(vault, id)?;
    let vault_path = vault.canonicalize().map_err(|error| error.to_string())?;
    fs::create_dir_all(target.parent().ok_or("Restore target has no parent")?)
        .map_err(|error| error.to_string())?;
    crate::atomic_fs::rename_no_replace(&source, &target).map_err(|error| error.to_string())?;
    remove_metas_for(&vault_path, id);
    let restored_to = vault_relative(&vault_path, &target).unwrap_or_else(|| id.to_string());
    let also_touched = release_empty_dirs(&vault_path, id, Some(&restored_to));
    let path_changes = crate::recycle_bin::markdown_like(&target)
        .then(|| crate::model::PathChange {
            old_path: String::new(),
            new_path: crate::bundle::path_string(&target),
        })
        .into_iter()
        .collect();
    Ok(FsMutationResult {
        tree_patch: None,
        also_touched,
        undo: None,
        primary_id: None,
        primary_path: Some(crate::bundle::path_string(&target)),
        path_changes,
        deleted_paths: Vec::new(),
        deleted_ids: Vec::new(),
    })
}

/// «Удалить из архива» (К6) by the setting of К4: `System` and `Archive` (the setting «Переносить в
/// архив» means here the system trash) hand the file to `system_trash`, `Permanent` removes it. A
/// refusal of the trash is an error and the file stays in the archive (К11 (в)). The record is
/// removed with the file.
pub fn purge(
    vault: &Path,
    id: &str,
    mode: DeleteMode,
    system_trash: &dyn SystemTrash,
) -> Result<(), String> {
    let path = archive_file_path(vault, id)?;
    match mode {
        DeleteMode::System | DeleteMode::Archive => system_trash.trash(&path)?,
        DeleteMode::Permanent => fs::remove_file(&path).map_err(|error| error.to_string())?,
    }
    let vault_path = vault.canonicalize().map_err(|error| error.to_string())?;
    remove_metas_for(&vault_path, id);
    release_empty_dirs(&vault_path, id, None);
    Ok(())
}

/// A read-only look at an archived file (the panel's preview).
pub fn read_preview(vault: &Path, id: &str, relative_path: &str) -> Result<TrashPreview, String> {
    let path = archive_file_path(vault, id)?;
    if !relative_path.is_empty() {
        return Err("An archived file has nothing below it".to_string());
    }
    Ok(crate::recycle_bin::preview_payload(&path, relative_path)?)
}

#[cfg(test)]
#[path = "archive_tests.rs"]
mod tests;

#[cfg(any(test, feature = "test-support"))]
#[path = "archive_test_support.rs"]
#[allow(clippy::unwrap_used)]
pub mod test_support;
