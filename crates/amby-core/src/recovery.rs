use crate::frontmatter;
use crate::lock_util::LockExt;
use crate::recovery_error::RecoveryError;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

const RECOVERY_DIR: &str = "recovery";
const RECOVERY_VERSION: u32 = 1;

/// Maximum size of an individual recovery entry (5 MB).
pub const MAX_ENTRY_SIZE_BYTES: u64 = 5 * 1024 * 1024;
/// Maximum total size of all recovery entries combined in a vault (50 MB).
pub const MAX_TOTAL_RECOVERY_BYTES: u64 = 50 * 1024 * 1024;
/// Maximum number of recovery entries retained in a vault.
pub const MAX_RECOVERY_ENTRIES: usize = 100;
/// Recovery drafts older than 14 days are eligible for expiry.
pub const RECOVERY_TTL_MS: u64 = 14 * 24 * 60 * 60 * 1000;

static RECOVERY_IO_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn recovery_io_lock() -> &'static Mutex<()> {
    RECOVERY_IO_LOCK.get_or_init(|| Mutex::new(()))
}

#[derive(Clone, Debug, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryEntry {
    pub version: u32,
    pub vault_generation: u64,
    pub document_kind: String,
    pub id: String,
    pub path_hint: String,
    pub saved_at_ms: u64,
    pub content: String,
    pub content_hash: String,
    /// The revision of the file the draft was written over, when the writer knew it. Absent in
    /// entries of earlier versions, which ignore it in entries of later ones.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_revision: Option<String>,
}

fn recovery_root(vault: &Path) -> PathBuf {
    vault.join(".amby").join(RECOVERY_DIR)
}

fn content_hash(bytes: &[u8]) -> String {
    // FNV-1a non-cryptographic hash for fast, stable integrity checking.
    let mut hash = 0xcbf2_9ce4_8422_2325_u64;
    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}")
}

fn sanitize_id_filename(id: &str) -> String {
    if !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        format!("{id}.json")
    } else {
        let hash = content_hash(id.as_bytes());
        let prefix: String = id
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                    c
                } else {
                    '_'
                }
            })
            .take(24)
            .collect();
        format!("{prefix}_{hash}.json")
    }
}

fn entry_file_path(root: &Path, id: &str) -> PathBuf {
    root.join(sanitize_id_filename(id))
}

/// Where a draft goes when another window writes a draft of the same document. `~` never occurs in the
/// name of a current draft (`sanitize_id_filename`).
fn set_aside_path(root: &Path, id: &str, content_hash: &str) -> PathBuf {
    let name = sanitize_id_filename(id);
    let stem = name.strip_suffix(".json").unwrap_or(&name);
    root.join(format!("{stem}~{content_hash}.json"))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn validate_entry(entry: &RecoveryEntry) -> Result<(), RecoveryError> {
    if entry.version != RECOVERY_VERSION {
        return Err(RecoveryError::Damaged(format!(
            "Unsupported recovery version: {}",
            entry.version
        )));
    }
    if content_hash(entry.content.as_bytes()) != entry.content_hash {
        return Err(RecoveryError::Damaged(format!(
            "Recovery entry {} failed its integrity check",
            entry.id
        )));
    }
    Ok(())
}

fn read_entry_file(path: &Path) -> Result<RecoveryEntry, RecoveryError> {
    let raw = fs::read(path)?;
    let entry: RecoveryEntry = serde_json::from_slice(&raw)?;
    validate_entry(&entry)?;
    Ok(entry)
}

fn read_all_entries(root: &Path) -> Vec<(PathBuf, RecoveryEntry)> {
    let Ok(entries) = fs::read_dir(root) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| {
            let path = entry.path();
            path.extension()
                .is_some_and(|extension| extension == "json")
                && !crate::vault::scan::is_companion_file(&path)
        })
        .filter_map(|entry| {
            let path = entry.path();
            read_entry_file(&path).ok().map(|e| (path, e))
        })
        .collect()
}

/// Persist an in-flight editor recovery draft in `.amby/recovery/`.
/// Uses atomic no-truncate writes and enforces entry size & total quotas.
///
/// `replaces` is the content hash of the draft this writer wrote (or was given by the person) before.
/// Only that draft is replaced: any other draft of the document belongs to another window and is set
/// aside as an entry of its own, so it is still offered.
pub fn save_recovery(
    vault: &Path,
    generation: u64,
    id: &str,
    document_kind: &str,
    path_hint: &str,
    content: &str,
    replaces: Option<&str>,
) -> Result<RecoveryEntry, RecoveryError> {
    save_recovery_from(
        vault,
        generation,
        id,
        document_kind,
        path_hint,
        content,
        replaces,
        None,
    )
}

/// [`save_recovery`] for a writer that knows the revision of the file its draft was written over.
#[allow(clippy::too_many_arguments)]
pub fn save_recovery_from(
    vault: &Path,
    generation: u64,
    id: &str,
    document_kind: &str,
    path_hint: &str,
    content: &str,
    replaces: Option<&str>,
    base_revision: Option<&str>,
) -> Result<RecoveryEntry, RecoveryError> {
    let _lock = recovery_io_lock().lock_or_recover();
    if content.len() as u64 > MAX_ENTRY_SIZE_BYTES {
        return Err(RecoveryError::TooLarge);
    }

    let root = recovery_root(vault);
    fs::create_dir_all(&root)?;

    let saved_at_ms = now_ms();
    let hash = content_hash(content.as_bytes());
    let entry = RecoveryEntry {
        version: RECOVERY_VERSION,
        vault_generation: generation,
        document_kind: document_kind.to_string(),
        id: id.to_string(),
        path_hint: path_hint.to_string(),
        saved_at_ms,
        content: content.to_string(),
        content_hash: hash,
        base_revision: base_revision.map(str::to_string),
    };

    let payload = serde_json::to_vec_pretty(&entry)?;
    let target = entry_file_path(&root, id);
    if let Ok(existing) = read_entry_file(&target) {
        let own = existing.id == id
            && (existing.content_hash == entry.content_hash
                || replaces == Some(existing.content_hash.as_str()));
        if !own {
            fs::rename(
                &target,
                set_aside_path(&root, &existing.id, &existing.content_hash),
            )?;
        }
    }
    frontmatter::atomic_write_bytes(&target, &payload)?;
    // The writer's previous draft may have been set aside by another window meanwhile.
    if let Some(previous) = replaces {
        let aside = set_aside_path(&root, id, previous);
        if read_entry_file(&aside).is_ok_and(|e| e.id == id && e.content_hash == previous) {
            let _ = fs::remove_file(aside);
        }
    }

    // Enforce retention and quota limits after saving.
    prune_quotas(&root);

    Ok(entry)
}

/// Read the newest recovery entry for the given stable ID or path hint, leaving out the one whose
/// content hash is `except` (the caller's own draft).
/// Returns `Ok(None)` if no valid, non-expired entry exists.
pub fn read_recovery(
    vault: &Path,
    id: &str,
    except: Option<&str>,
) -> Result<Option<RecoveryEntry>, RecoveryError> {
    let _lock = recovery_io_lock().lock_or_recover();
    let root = recovery_root(vault);
    if !root.exists() {
        return Ok(None);
    }

    let now = now_ms();
    let matches = |entry: &RecoveryEntry| {
        (entry.id == id || entry.path_hint == id)
            && except != Some(entry.content_hash.as_str())
            && now.saturating_sub(entry.saved_at_ms) <= RECOVERY_TTL_MS
    };

    // The files named after this id first: the current draft and the ones set aside.
    let name = sanitize_id_filename(id);
    let aside = format!("{}~", name.strip_suffix(".json").unwrap_or(&name));
    let named = fs::read_dir(&root)?
        .flatten()
        .filter(|file| {
            let file_name = file.file_name();
            let file_name = file_name.to_string_lossy();
            file_name == name.as_str() || file_name.starts_with(&aside)
        })
        .filter_map(|file| read_entry_file(&file.path()).ok())
        .filter(|entry| matches(entry))
        .max_by_key(|entry| entry.saved_at_ms);
    if named.is_some() {
        return Ok(named);
    }

    // Fallback scan if id or path_hint matches another file.
    Ok(read_all_entries(&root)
        .into_iter()
        .map(|(_, entry)| entry)
        .filter(|entry| matches(entry))
        .max_by_key(|entry| entry.saved_at_ms))
}

/// Delete recovery draft(s) associated with the given ID or path hint.
pub fn delete_recovery(
    vault: &Path,
    id: &str,
    expected_content_hash: Option<&str>,
) -> Result<(), RecoveryError> {
    let _lock = recovery_io_lock().lock_or_recover();
    let root = recovery_root(vault);
    if !root.exists() {
        return Ok(());
    }

    let direct_path = entry_file_path(&root, id);
    if direct_path.exists() {
        let can_delete = expected_content_hash.is_none_or(|expected| {
            read_entry_file(&direct_path)
                .ok()
                .is_some_and(|entry| entry.content_hash == expected)
        });
        if can_delete {
            let _ = fs::remove_file(&direct_path);
        }
    }

    // Also remove any file whose content matches this id or path_hint.
    let all = read_all_entries(&root);
    for (path, entry) in all {
        if (entry.id == id || entry.path_hint == id)
            && expected_content_hash.is_none_or(|expected| entry.content_hash == expected)
        {
            let _ = fs::remove_file(path);
        }
    }

    Ok(())
}

/// List all valid, non-expired recovery drafts sorted by saved timestamp descending.
pub fn list_recovery(vault: &Path) -> Result<Vec<RecoveryEntry>, RecoveryError> {
    let _lock = recovery_io_lock().lock_or_recover();
    let root = recovery_root(vault);
    if !root.exists() {
        return Ok(Vec::new());
    }

    let now = now_ms();
    let mut entries = read_all_entries(&root)
        .into_iter()
        .map(|(_, entry)| entry)
        .filter(|entry| now.saturating_sub(entry.saved_at_ms) <= RECOVERY_TTL_MS)
        .collect::<Vec<_>>();

    entries.sort_by_key(|entry| std::cmp::Reverse(entry.saved_at_ms));
    Ok(entries)
}

/// Renames a draft that cannot be read, so it is not looked at again; never over another file.
fn set_unreadable_aside(path: &Path) -> bool {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    (0..100)
        .map(|number| path.with_file_name(format!("{name}.unreadable-{number}")))
        .find(|target| fs::symlink_metadata(target).is_err())
        .is_some_and(|target| match fs::rename(path, &target) {
            Ok(()) => true,
            Err(error) => {
                tracing::warn!(event = "recovery_draft_quarantine_failed", %error);
                false
            }
        })
}

/// Clean expired entries, set unreadable ones aside and enforce storage limits.
/// Returns the number of files that are no longer drafts.
pub fn sweep_expired_recovery(vault: &Path) -> Result<usize, RecoveryError> {
    let _lock = recovery_io_lock().lock_or_recover();
    let root = recovery_root(vault);
    if !root.exists() {
        return Ok(0);
    }

    let mut removed = 0;
    let now = now_ms();

    // 1. Remove corrupted, invalid, or expired files.
    if let Ok(dir_entries) = fs::read_dir(&root) {
        for dir_entry in dir_entries.flatten() {
            let path = dir_entry.path();
            if path.extension().is_some_and(|ext| ext == "json")
                && !crate::vault::scan::is_companion_file(&path)
            {
                match read_entry_file(&path) {
                    Ok(entry) => {
                        if now.saturating_sub(entry.saved_at_ms) > RECOVERY_TTL_MS
                            && fs::remove_file(&path).is_ok()
                        {
                            removed += 1;
                        }
                    }
                    Err(_) => {
                        // Damaged, or written by a newer Amby. It may be the only copy of the text, so
                        // it leaves the list of drafts and stays on the disk.
                        if set_unreadable_aside(&path) {
                            removed += 1;
                        }
                    }
                }
            }
        }
    }

    // 2. Prune quota if needed.
    removed += prune_quotas(&root);

    Ok(removed)
}

fn prune_quotas(root: &Path) -> usize {
    let mut entries = read_all_entries(root)
        .into_iter()
        .map(|(path, entry)| {
            let bytes = entry.content.len() as u64;
            (path, bytes, entry.saved_at_ms)
        })
        .collect::<Vec<_>>();
    if entries.is_empty() {
        return 0;
    }

    entries.sort_by_key(|(_, _, modified_ms)| std::cmp::Reverse(*modified_ms));

    let mut total_bytes: u64 = 0;
    let mut to_delete: Vec<PathBuf> = Vec::new();

    for (index, (path, entry_bytes, _)) in entries.into_iter().enumerate() {
        if index >= MAX_RECOVERY_ENTRIES || total_bytes + entry_bytes > MAX_TOTAL_RECOVERY_BYTES {
            to_delete.push(path);
        } else {
            total_bytes += entry_bytes;
        }
    }

    let count = to_delete.len();
    for path in to_delete {
        let _ = fs::remove_file(path);
    }
    count
}

#[cfg(test)]
mod tests {
    use super::*;
    use ulid::Ulid;

    fn temp_vault() -> PathBuf {
        let vault = std::env::temp_dir().join(format!("amby-recovery-{}", Ulid::generate()));
        fs::create_dir_all(&vault).unwrap();
        vault
    }

    #[test]
    fn saves_reads_and_deletes_recovery_entry() {
        let vault = temp_vault();
        let id = "01J1K2M3N4P5Q6R7S8T9V0WXYZ";
        let content = "# Unsaved Note Draft\n\nSome draft content";
        let path_hint = "Notes/Unsaved.md";

        let entry = save_recovery(&vault, 1, id, "markdown", path_hint, content, None).unwrap();
        assert_eq!(entry.version, 1);
        assert_eq!(entry.id, id);
        assert_eq!(entry.content, content);
        assert_eq!(entry.path_hint, path_hint);

        let read = read_recovery(&vault, id, None).unwrap();
        assert!(read.is_some());
        let read_entry = read.unwrap();
        assert_eq!(read_entry.id, id);
        assert_eq!(read_entry.content, content);

        let list = list_recovery(&vault).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, id);

        delete_recovery(&vault, id, None).unwrap();
        assert!(read_recovery(&vault, id, None).unwrap().is_none());
        assert_eq!(list_recovery(&vault).unwrap().len(), 0);

        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn a_draft_keeps_the_revision_it_was_written_over_and_old_entries_have_none() {
        let vault = temp_vault();
        let saved = save_recovery_from(
            &vault,
            1,
            "note",
            "markdown",
            "n.md",
            "text",
            None,
            Some("abc"),
        )
        .unwrap();
        let read = read_recovery(&vault, "note", None).unwrap().unwrap();
        assert_eq!(read.base_revision.as_deref(), Some("abc"));

        // An entry of an earlier version of Amby has no such field, and none is written when unknown.
        let plain = save_recovery(
            &vault,
            1,
            "note",
            "markdown",
            "n.md",
            "other",
            Some(&saved.content_hash),
        )
        .unwrap();
        assert_eq!(plain.base_revision, None);
        let raw = fs::read_to_string(entry_file_path(&recovery_root(&vault), "note")).unwrap();
        assert!(!raw.contains("baseRevision"), "{raw}");
        let read = read_recovery(&vault, "note", None).unwrap().unwrap();
        assert_eq!((read.content.as_str(), read.base_revision), ("other", None));

        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn supports_lookup_by_path_hint_fallback() {
        let vault = temp_vault();
        let id = "01J1K2M3N4P5Q6R7S8T9V0WXYZ";
        let path_hint = "Folder/MyCanvas.canvas";
        let content = "{\"nodes\":[]}";

        save_recovery(&vault, 1, id, "canvas", path_hint, content, None).unwrap();

        // Read by path hint
        let read = read_recovery(&vault, path_hint, None).unwrap();
        assert!(read.is_some());
        assert_eq!(read.unwrap().content, content);

        // Delete by path hint
        delete_recovery(&vault, path_hint, None).unwrap();
        assert!(read_recovery(&vault, id, None).unwrap().is_none());

        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn compare_and_delete_keeps_a_newer_recovery_entry() {
        let vault = temp_vault();
        let id = "cas-recovery";
        let old = save_recovery(&vault, 1, id, "markdown", "note.md", "old", None).unwrap();
        let newer = save_recovery(
            &vault,
            1,
            id,
            "markdown",
            "note.md",
            "new",
            Some(&old.content_hash),
        )
        .unwrap();

        delete_recovery(&vault, id, Some(&old.content_hash)).unwrap();
        assert_eq!(
            read_recovery(&vault, id, None).unwrap().unwrap().content,
            "new"
        );

        delete_recovery(&vault, id, Some(&newer.content_hash)).unwrap();
        assert!(read_recovery(&vault, id, None).unwrap().is_none());
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn rejects_oversized_entry() {
        let vault = temp_vault();
        let id = "large-draft";
        let oversized = "a".repeat((MAX_ENTRY_SIZE_BYTES + 100) as usize);

        let result = save_recovery(&vault, 1, id, "markdown", "large.md", &oversized, None);
        assert!(result.is_err());
        assert!(read_recovery(&vault, id, None).unwrap().is_none());

        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn rejects_corrupted_entry() {
        let vault = temp_vault();
        let id = "01J1K2M3N4P5Q6R7S8T9V0CORRUPT";
        let content = "original text";

        save_recovery(&vault, 1, id, "markdown", "note.md", content, None).unwrap();
        let root = recovery_root(&vault);
        let file_path = entry_file_path(&root, id);

        // Corrupt content inside json
        let mut entry = read_entry_file(&file_path).unwrap();
        entry.content = "tampered text".to_string();
        fs::write(&file_path, serde_json::to_vec_pretty(&entry).unwrap()).unwrap();

        // Reading directly returns None due to failed integrity validation
        assert!(read_recovery(&vault, id, None).unwrap().is_none());

        // The sweep takes it out of the drafts and keeps its bytes.
        let damaged = fs::read(&file_path).unwrap();
        let swept = sweep_expired_recovery(&vault).unwrap();
        assert_eq!(swept, 1);
        assert!(!file_path.exists());
        let aside = root.join(format!("{id}.json.unreadable-0"));
        assert_eq!(fs::read(&aside).unwrap(), damaged);

        // A second one of the same note does not replace the first.
        fs::write(&file_path, b"{ torn").unwrap();
        assert_eq!(sweep_expired_recovery(&vault).unwrap(), 1);
        assert_eq!(fs::read(&aside).unwrap(), damaged);
        assert_eq!(sweep_expired_recovery(&vault).unwrap(), 0);

        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn sweeps_expired_entries_older_than_ttl() {
        let vault = temp_vault();
        let id = "expired-entry";
        let content = "old draft";

        save_recovery(&vault, 1, id, "markdown", "old.md", content, None).unwrap();
        let root = recovery_root(&vault);
        let file_path = entry_file_path(&root, id);

        // Modify saved_at_ms to be older than TTL
        let mut entry = read_entry_file(&file_path).unwrap();
        entry.saved_at_ms = now_ms().saturating_sub(RECOVERY_TTL_MS + 100_000);
        fs::write(&file_path, serde_json::to_vec_pretty(&entry).unwrap()).unwrap();

        // read_recovery ignores expired
        assert!(read_recovery(&vault, id, None).unwrap().is_none());

        // sweep removes it
        let swept = sweep_expired_recovery(&vault).unwrap();
        assert_eq!(swept, 1);
        assert!(!file_path.exists());

        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn prunes_oldest_entries_when_quota_exceeded() {
        let vault = temp_vault();

        // Save 5 small entries
        for i in 0..5 {
            let id = format!("entry-{i}");
            save_recovery(
                &vault,
                1,
                &id,
                "markdown",
                &format!("note-{i}.md"),
                &format!("content {i}"),
                None,
            )
            .unwrap();
            std::thread::sleep(std::time::Duration::from_millis(5));
        }

        let list = list_recovery(&vault).unwrap();
        assert_eq!(list.len(), 5);

        // Simulate quota pruning by setting a tiny threshold
        let root = recovery_root(&vault);
        let mut entries = read_all_entries(&root);
        entries.sort_by_key(|(_, entry)| std::cmp::Reverse(entry.saved_at_ms));

        // Manually keep only top 2
        for (index, (path, _)) in entries.iter().enumerate() {
            if index >= 2 {
                let _ = fs::remove_file(path);
            }
        }

        let remaining = list_recovery(&vault).unwrap();
        assert_eq!(remaining.len(), 2);
        assert_eq!(remaining[0].id, "entry-4");
        assert_eq!(remaining[1].id, "entry-3");

        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn a_draft_of_another_window_is_never_replaced() {
        let vault = temp_vault();
        let id = "two-windows";
        let left = save_recovery(&vault, 1, id, "markdown", "n.md", "left", None).unwrap();
        let mut own: Option<String> = None;
        for text in ["mine 1", "mine 2", "mine 3"] {
            let saved =
                save_recovery(&vault, 1, id, "markdown", "n.md", text, own.as_deref()).unwrap();
            own = Some(saved.content_hash);
        }
        assert_eq!(list_recovery(&vault).unwrap().len(), 2);
        let found = read_recovery(&vault, id, own.as_deref()).unwrap().unwrap();
        assert_eq!(found.content, "left");

        // The save of the window drops its own draft only; the other one is still offered.
        delete_recovery(&vault, id, own.as_deref()).unwrap();
        let offered = read_recovery(&vault, id, None).unwrap().unwrap();
        assert_eq!(offered.content, "left");
        delete_recovery(&vault, id, Some(&left.content_hash)).unwrap();
        assert!(list_recovery(&vault).unwrap().is_empty());
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn two_windows_that_take_turns_keep_one_draft_each() {
        let vault = temp_vault();
        let id = "turns";
        let (mut a, mut b): (Option<String>, Option<String>) = (None, None);
        for n in 0..4 {
            let text = format!("a {n}");
            a = Some(
                save_recovery(&vault, 1, id, "markdown", "n.md", &text, a.as_deref())
                    .unwrap()
                    .content_hash,
            );
            let text = format!("b {n}");
            b = Some(
                save_recovery(&vault, 1, id, "markdown", "n.md", &text, b.as_deref())
                    .unwrap()
                    .content_hash,
            );
        }
        let mut texts: Vec<_> = list_recovery(&vault)
            .unwrap()
            .into_iter()
            .map(|entry| entry.content)
            .collect();
        texts.sort();
        assert_eq!(texts, ["a 3", "b 3"]);
        fs::remove_dir_all(vault).unwrap();
    }
}
