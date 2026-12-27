//! Recovery of stale atomic-write staging files left behind by a crash.
//!
//! Atomic writes stage content in a sibling file and publish it with a rename. A
//! crash between the two (most likely on Android, where publishing is a staged copy
//! plus an exclusive rename) can leave the staging file holding the only copy of
//! content that never landed. Such a file is never deleted: when the vault opens it
//! is MOVED, without replacing anything, into `.amby/recovery/staging/`, with a
//! `<id>.origin.txt` file naming its original vault-relative path.
//!
//! Only exact Amby staging names qualify (see [`is_staging_name`]), only regular
//! files (never symlinks), only outside `.amby/` and `.git/`, and only when the
//! modification time is older than [`STALE_AFTER`], so a concurrent writer (another
//! window or the CLI) is never disturbed. Files named by a pending structural
//! journal are left to that journal.

use crate::recovery_error::RecoveryError;
use crate::{atomic_fs, durable};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use walkdir::WalkDir;

/// A staging file younger than this may still belong to a live writer.
pub const STALE_AFTER: Duration = Duration::from_secs(24 * 60 * 60);

const DESTINATION: &str = ".amby/recovery/staging";
const CLI_PREFIX: &str = ".amby-tmp-cli-";
const MARKER: &str = ".amby-tmp-";

/// One staging file that was moved into the recovery area.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecoveredStaging {
    pub original: String,
    pub recovered: PathBuf,
}

/// Exact names Amby creates: `.<target>.amby-tmp-<pid>-<counter>` (atomic writes
/// and sync) and `.amby-tmp-cli-<ULID>` (CLI structural journal).
fn is_staging_name(name: &str) -> bool {
    if let Some(suffix) = name.strip_prefix(CLI_PREFIX) {
        return suffix.parse::<ulid::Ulid>().is_ok();
    }
    let Some(rest) = name.strip_prefix('.') else {
        return false;
    };
    let Some(at) = rest.rfind(MARKER) else {
        return false;
    };
    let (target, suffix) = (&rest[..at], &rest[at + MARKER.len()..]);
    let digits = |part: &str| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit());
    !target.is_empty()
        && suffix
            .split_once('-')
            .is_some_and(|(pid, counter)| digits(pid) && digits(counter))
}

/// Move stale staging files into the recovery area. Best effort: a problem with one
/// file is logged and skipped. Returns what was moved.
pub fn recover_stale_staging(root: &Path) -> Vec<RecoveredStaging> {
    recover_stale_staging_at(root, SystemTime::now(), STALE_AFTER)
}

pub(crate) fn recover_stale_staging_at(
    root: &Path,
    now: SystemTime,
    stale_after: Duration,
) -> Vec<RecoveredStaging> {
    let mut recovered = Vec::new();
    let walk = WalkDir::new(root)
        .follow_links(false)
        .follow_root_links(false)
        .into_iter()
        .filter_entry(|entry| {
            entry.depth() == 0
                || !(entry.file_type().is_dir()
                    && matches!(entry.file_name().to_str(), Some(".amby" | ".git")))
        });
    for entry in walk.flatten() {
        if !entry.file_type().is_file() || entry.path_is_symlink() {
            continue;
        }
        let Some(name) = entry.file_name().to_str() else {
            continue;
        };
        if !is_staging_name(name) {
            continue;
        }
        let Ok(metadata) = fs::symlink_metadata(entry.path()) else {
            continue;
        };
        let stale = metadata
            .modified()
            .ok()
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age >= stale_after);
        if !metadata.is_file() || !stale {
            continue;
        }
        // An exchange can put an old file at a brand-new staging path.
        // Never race a checked writer or wait for it from a sync cycle.
        #[cfg(target_os = "macos")]
        let Ok(Some(_write)) = crate::paths::try_lock_text_write(root) else {
            continue;
        };
        let Ok(relative) = entry.path().strip_prefix(root) else {
            continue;
        };
        let relative = relative.to_string_lossy().replace('\\', "/");
        if crate::structural::journal_mentions(root, &relative) {
            continue;
        }
        match move_into_recovery(root, entry.path(), &relative, name) {
            Ok(destination) => {
                tracing::warn!(
                    "Recovered stale staging file {relative} into {}",
                    destination.display()
                );
                recovered.push(RecoveredStaging {
                    original: relative,
                    recovered: destination,
                });
            }
            Err(error) => {
                tracing::warn!("Left stale staging file {relative} in place: {error}");
            }
        }
    }
    recovered
}

fn move_into_recovery(
    root: &Path,
    source: &Path,
    relative: &str,
    name: &str,
) -> Result<PathBuf, RecoveryError> {
    let directory = durable::guarded_path(root, DESTINATION, "staging recovery")?;
    atomic_fs::create_dir_all_with_retry(&directory)?;
    // The leaf keeps the file recognisable; the id keeps every move unique.
    let leaf: String = name.chars().take(80).collect();
    for _ in 0..8 {
        let id = ulid::Ulid::generate().to_string();
        let destination = directory.join(format!("{id}{leaf}"));
        let origin = directory.join(format!("{id}.origin.txt"));
        match atomic_fs::atomic_write_new(&origin, &format!("{relative}\n")) {
            Ok(()) => {}
            Err(_) => continue,
        }
        return match atomic_fs::rename_no_replace(source, &destination) {
            Ok(()) => Ok(destination),
            Err(error) => {
                // Nothing moved; drop only the label we just created.
                let _ = fs::remove_file(&origin);
                Err(error.into())
            }
        };
    }
    Err(RecoveryError::Refused("could not reserve a recovery name"))
}

/// One recovered staging file as the Recovery list shows it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StagingRecoveryEntry {
    /// The ULID that prefixes both files of the pair; the only handle commands accept.
    pub id: String,
    /// The vault-relative path the staging file had, when its label survived.
    pub original_path: Option<String>,
    pub file_name: String,
    /// When the file was moved into recovery (the time of the ULID).
    pub recovered_at_ms: u64,
    pub size_bytes: u64,
    /// The start of the content when it is UTF-8 text.
    pub preview: Option<String>,
}

const ORIGIN_SUFFIX: &str = ".origin.txt";
const ID_LEN: usize = 26;
const PREVIEW_BYTES: usize = 600;

fn parse_id(id: &str) -> Result<ulid::Ulid, RecoveryError> {
    let parsed = ulid::Ulid::from_string(id).map_err(|_| RecoveryError::InvalidId)?;
    if parsed.to_string() == id {
        Ok(parsed)
    } else {
        Err(RecoveryError::InvalidId)
    }
}

fn existing_directory(root: &Path) -> Result<Option<PathBuf>, RecoveryError> {
    let directory = durable::guarded_path(root, DESTINATION, "staging recovery")?;
    match fs::symlink_metadata(&directory) {
        Ok(metadata) if metadata.is_dir() => Ok(Some(directory)),
        Ok(_) => Err(RecoveryError::Refused("Staging recovery is not a folder")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

/// `(id, leaf)` of a recovered file name (`<ULID><leaf>`), never of an origin label.
fn split_recovered_name(name: &str) -> Option<(String, String)> {
    if name.len() <= ID_LEN || !name.is_char_boundary(ID_LEN) {
        return None;
    }
    let (id, leaf) = name.split_at(ID_LEN);
    if leaf == ORIGIN_SUFFIX || parse_id(id).is_err() {
        return None;
    }
    Some((id.to_string(), leaf.to_string()))
}

fn is_regular(path: &Path) -> Option<fs::Metadata> {
    fs::symlink_metadata(path)
        .ok()
        .filter(|metadata| metadata.is_file())
}

fn read_origin(directory: &Path, id: &str) -> Option<String> {
    let origin = directory.join(format!("{id}{ORIGIN_SUFFIX}"));
    if is_regular(&origin)?.len() > 32768 {
        return None;
    }
    let text = fs::read_to_string(origin).ok()?;
    let line = text.lines().next()?.trim();
    (!line.is_empty()).then(|| line.to_string())
}

fn preview_of(path: &Path) -> Option<String> {
    use std::io::Read;
    let mut buffer = Vec::new();
    fs::File::open(path)
        .ok()?
        .take(PREVIEW_BYTES as u64)
        .read_to_end(&mut buffer)
        .ok()?;
    let text = match std::str::from_utf8(&buffer) {
        Ok(text) => text,
        // A character cut by the preview limit is not a sign of binary content.
        Err(error) if error.error_len().is_none() => {
            std::str::from_utf8(&buffer[..error.valid_up_to()]).ok()?
        }
        Err(_) => return None,
    };
    if text.contains('\0') {
        return None;
    }
    Some(text.to_string())
}

/// The recovered staging files, newest first.
pub fn list_recovered_staging(root: &Path) -> Result<Vec<StagingRecoveryEntry>, RecoveryError> {
    let Some(directory) = existing_directory(root)? else {
        return Ok(Vec::new());
    };
    let mut entries = Vec::new();
    for item in fs::read_dir(&directory)?.flatten() {
        let Some(name) = item.file_name().to_str().map(str::to_string) else {
            continue;
        };
        let Some((id, leaf)) = split_recovered_name(&name) else {
            continue;
        };
        let Some(metadata) = is_regular(&item.path()) else {
            continue;
        };
        let recovered_at_ms = parse_id(&id).map(|ulid| ulid.timestamp_ms()).unwrap_or(0);
        entries.push(StagingRecoveryEntry {
            original_path: read_origin(&directory, &id),
            preview: preview_of(&item.path()),
            file_name: leaf,
            recovered_at_ms,
            size_bytes: metadata.len(),
            id,
        });
    }
    entries.sort_by(|a, b| {
        b.recovered_at_ms
            .cmp(&a.recovered_at_ms)
            .then_with(|| b.id.cmp(&a.id))
    });
    Ok(entries)
}

/// The data file of a pair, found through the listing of the folder, never by joining
/// caller text onto a path.
fn find_recovered(directory: &Path, id: &str) -> Result<PathBuf, RecoveryError> {
    parse_id(id)?;
    let mut found_path = None;
    for item in fs::read_dir(directory)?.flatten() {
        let Some(name) = item.file_name().to_str().map(str::to_string) else {
            continue;
        };
        if split_recovered_name(&name).is_none_or(|(found, _)| found != id)
            || is_regular(&item.path()).is_none()
        {
            continue;
        }
        if found_path.replace(item.path()).is_some() {
            return Err(RecoveryError::Refused("Ambiguous recovery id"));
        }
    }
    found_path.ok_or(RecoveryError::NotFound)
}

/// `.a.md.amby-tmp-12-3` -> `a.md`; the CLI journal staging name has no target.
fn target_name(original_leaf: &str) -> Option<String> {
    if !is_staging_name(original_leaf)
        || original_leaf.contains(['\\', ':'])
        || original_leaf.chars().any(char::is_control)
    {
        return None;
    }
    let rest = original_leaf.strip_prefix('.')?;
    let at = rest.rfind(MARKER)?;
    let target = &rest[..at];
    (!target.is_empty()).then(|| target.to_string())
}

pub(crate) fn copy_name(target: &str, attempt: u32) -> String {
    let (stem, extension) = match target.rfind('.') {
        Some(dot) if dot > 0 => (&target[..dot], &target[dot..]),
        _ => (target, ""),
    };
    if attempt <= 1 {
        format!("{stem} (recovered){extension}")
    } else {
        format!("{stem} (recovered {attempt}){extension}")
    }
}

/// Where the copy goes: the folder the staging file was in when that is still a plain
/// vault folder (not `.amby`/`.git`, no symlink), otherwise the vault root.
fn restore_folder(root: &Path, original: Option<&str>) -> (PathBuf, String) {
    let parent = original
        .and_then(|path| path.rsplit_once('/'))
        .map(|(parent, _)| parent)
        .filter(|parent| {
            !parent.is_empty()
                && !parent.split('/').any(|part| {
                    part.eq_ignore_ascii_case(".amby") || part.eq_ignore_ascii_case(".git")
                })
        });
    if let Some(parent) = parent {
        if let Ok(path) = durable::guarded_path(root, parent, "recovery restore") {
            if fs::symlink_metadata(&path).is_ok_and(|metadata| metadata.is_dir()) {
                return (path, parent.to_string());
            }
        }
    }
    (root.to_path_buf(), String::new())
}

/// Write the recovered bytes next to the original path under a free name. Nothing is
/// ever replaced and the recovered entry stays until the person deletes it. Returns the
/// vault-relative path of the copy.
pub fn restore_recovered_staging_copy(root: &Path, id: &str) -> Result<String, RecoveryError> {
    let directory = existing_directory(root)?.ok_or(RecoveryError::NotFound)?;
    let source = find_recovered(&directory, id)?;

    let original = read_origin(&directory, id);
    let leaf = original
        .as_deref()
        .and_then(|path| path.rsplit('/').next())
        .map(str::to_string);
    let target = leaf
        .as_deref()
        .and_then(target_name)
        .unwrap_or_else(|| "Recovered file".to_string());
    let (folder, relative_folder) = restore_folder(root, original.as_deref());
    for attempt in 1..=999 {
        let name = copy_name(&target, attempt);
        let path = durable::guarded_path(&folder, &name, "recovery copy")?;
        if path.try_exists()? {
            continue;
        }
        match atomic_fs::atomic_copy_file_new(&source, &path, u64::MAX) {
            Ok(_) => {
                return Ok(if relative_folder.is_empty() {
                    name
                } else {
                    format!("{relative_folder}/{name}")
                });
            }
            Err(atomic_fs::AtomicCreateError::AlreadyExists) => continue,
            Err(atomic_fs::AtomicCreateError::Other(error)) => return Err(error.into()),
        }
    }
    Err(RecoveryError::Refused(
        "No free name for the recovered copy",
    ))
}

/// Remove one recovered file and its origin label. The only deletion in this module;
/// callers confirm it with the person first.
pub fn delete_recovered_staging(root: &Path, id: &str) -> Result<(), RecoveryError> {
    let directory = existing_directory(root)?.ok_or(RecoveryError::NotFound)?;
    let source = find_recovered(&directory, id)?;
    fs::remove_file(&source)?;
    let origin = directory.join(format!("{id}{ORIGIN_SUFFIX}"));
    if is_regular(&origin).is_some() {
        fs::remove_file(origin)?;
    }
    Ok(())
}

#[cfg(test)]
#[path = "staging_recovery_tests.rs"]
mod tests;
