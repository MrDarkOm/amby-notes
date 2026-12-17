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
) -> Result<PathBuf, String> {
    let directory = durable::guarded_path(root, DESTINATION, "staging recovery")?;
    atomic_fs::create_dir_all_with_retry(&directory).map_err(|error| error.to_string())?;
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
                Err(error.to_string())
            }
        };
    }
    Err("could not reserve a recovery name".into())
}

#[cfg(test)]
#[path = "staging_recovery_tests.rs"]
mod tests;
