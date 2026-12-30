//! The local file system of the engine (docs/sync-plan.md, Р4, Р8, Р10; port
//! [`amby_sync_core::engine::LocalFs`]) over the vault on disk and the services of the
//! application. Rules this port keeps:
//!
//! - a write is atomic: a temporary file `.<name>.amby-tmp-*` next to the target, published by a
//!   rename; when a file is replaced, a history snapshot with the reason `sync-overwrite` is made
//!   first, **even when the history is switched off** (Р8), and a failed snapshot fails the write;
//! - a file removed on behalf of the server goes to `.amby/trash/` whatever the delete mode (Р8);
//! - a rename never overwrites (Р12, Д17);
//! - the writes of the engine are **not** registered as writes of the application: the watcher
//!   reports them like any change made by another program, so an open editor treats them as an
//!   external edit and a note with unsaved changes gets the usual conflict dialog (Р7).

use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;
use unicode_normalization::UnicodeNormalization;

use amby_sync_core::crypto::primitives::blake3_hash;
use amby_sync_core::engine::rules::AMBY_SYNCED_FOLDERS;
use amby_sync_core::engine::{
    ExpectedLocal, FsError, Listing, LocalEntry, LocalFs, LocalKind, NameRules, RenameHint,
    RootState, SnapshotReason, StagedWrite, TrashReason,
};

use amby_core::atomic_fs::ReplaceError;
use amby_core::file_error::FileErrorKind;

use crate::sync::hints::RenameHints;
use crate::system_recycle_bin::SystemTrash;
use crate::{frontmatter, history, recycle_bin};

/// What the application does around a batch of incoming changes (Р8): merge the events of the
/// watcher and update the index once.
pub trait FsHooks: Send + Sync {
    /// A batch of incoming changes begins.
    fn batch_begin(&self) {}
    /// It ended (also after an error).
    fn batch_end(&self) {}
    /// The files of `.amby/` (paths relative to the vault) that the batch wrote, told once before
    /// [`Self::batch_end`] and only when there are some. The watcher does not look into `.amby/`,
    /// so this is how the windows learn about an updated group of properties (З65).
    fn amby_written(&self, _paths: &[String]) {}
}

/// The vault as the engine sees it.
pub struct VaultFs {
    root: PathBuf,
    hooks: Option<Arc<dyn FsHooks>>,
    /// The files of `.amby/` written since the batch began (`None` outside a batch), shared with
    /// the writes in flight (З65).
    amby_written: Arc<Mutex<Option<Vec<String>>>>,
    /// The system trash that takes a deletion that came from another device (К3): the real one at
    /// run time, a refusing one in the tests of the application (К11 (и)), so no test touches the
    /// trash of the person.
    system_trash: Arc<dyn SystemTrash>,
    /// The renames the application recorded (Д70), handed to the engine after it read the vault.
    rename_hints: Option<Arc<RenameHints>>,
}

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// The system trash a `VaultFs` asks by default: the real one, and in the tests of the application
/// one that refuses (К11 (и)), so the older tests see the fall-back `.amby/trash/`.
fn default_system_trash() -> Arc<dyn SystemTrash> {
    #[cfg(test)]
    {
        Arc::new(crate::system_recycle_bin::RefusingTrash)
    }
    #[cfg(not(test))]
    {
        Arc::new(crate::system_recycle_bin::OsTrash)
    }
}

/// Whether `a` and `b` refer to the exact same filesystem entry (by device/inode on Unix,
/// canonical path elsewhere).
fn same_entry(a: &Path, b: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        match (fs::symlink_metadata(a), fs::symlink_metadata(b)) {
            (Ok(ma), Ok(mb)) => ma.dev() == mb.dev() && ma.ino() == mb.ino(),
            _ => false,
        }
    }
    #[cfg(not(unix))]
    {
        matches!((a.canonicalize(), b.canonicalize()), (Ok(ca), Ok(cb)) if ca == cb)
    }
}

pub(super) fn flip_ascii_case(name: &str) -> Option<String> {
    let mut changed = false;
    let flipped: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_lowercase() {
                changed = true;
                c.to_ascii_uppercase()
            } else if c.is_ascii_uppercase() {
                changed = true;
                c.to_ascii_lowercase()
            } else {
                c
            }
        })
        .collect();
    changed.then_some(flipped)
}

/// Detect whether the volume containing `root` is case-insensitive by comparing file identity
/// of a real entry inside `root` against a case-flipped path, never through `root.parent()`
/// (which may reside on a different mount point or directory case-sensitivity setting).
pub(super) fn detect_case_insensitive(root: &Path) -> bool {
    if let Ok(entries) = fs::read_dir(root) {
        for entry in entries.flatten() {
            if let Some(name) = entry.file_name().to_str() {
                if let Some(flipped) = flip_ascii_case(name) {
                    return same_entry(&entry.path(), &root.join(flipped));
                }
            }
        }
    }
    cfg!(any(target_os = "macos", windows))
}

/// For each segment of `rel` that already exists on disk under a different case/NFC spelling
/// referring to the same filesystem entry, rename it to the requested spelling.
/// Stops at the first missing segment. Never renames a distinct entry on a case-sensitive volume.
fn canonicalize_existing_case(root: &Path, rel: &str, err_path: &str) -> Result<(), FsError> {
    let mut cur_parent = root.to_path_buf();
    for segment in rel.split('/').filter(|s| !s.is_empty()) {
        let cur_target = cur_parent.join(segment);
        let wanted_nfc: String = segment.nfc().collect();
        let wanted_lower = wanted_nfc.to_lowercase();
        if let Ok(entries) = fs::read_dir(&cur_parent) {
            let actual = entries.flatten().find_map(|entry| {
                let name = entry.file_name();
                let entry_nfc: String = name.to_string_lossy().nfc().collect();
                (entry_nfc != wanted_nfc && entry_nfc.to_lowercase() == wanted_lower)
                    .then_some(name)
            });
            if let Some(actual_name) = actual {
                let actual_path = cur_parent.join(&actual_name);
                if actual_path.is_dir() && same_entry(&actual_path, &cur_target) {
                    fs::rename(&actual_path, &cur_target)
                        .map_err(|error| map_io(err_path, &error))?;
                }
            }
        }
        if fs::symlink_metadata(&cur_target).is_err() {
            break;
        }
        cur_parent = cur_target;
    }
    Ok(())
}

impl VaultFs {
    fn record_amby_change(&self, path: &str) {
        if !path.starts_with(".amby/") {
            return;
        }
        if let Ok(mut changed) = self.amby_written.lock() {
            if let Some(list) = changed.as_mut() {
                if !list.iter().any(|existing| existing == path) {
                    list.push(path.to_string());
                }
            }
        }
    }

    /// К3: a file of the person goes to the system trash, decided for each item; a service path
    /// (`.amby/…`, К11 (б)) and a refusal of the system trash go to `.amby/trash/`: a deletion
    /// that came from another device never destroys the local copy.
    fn trash_resolved(&self, path: &str, target: &Path) -> Result<(), FsError> {
        let taken = !amby_sync_core::engine::history::is_service_path(path)
            && match self.system_trash.trash(target) {
                Ok(()) => true,
                Err(error) => {
                    tracing::warn!(event = "remote_deletion_system_trash_refused", path = %path, error = %error);
                    false
                }
            };
        if !taken {
            recycle_bin::move_exact_to_trash(&self.root, target)
                .map_err(|error| map_io(path, &error))?;
        }
        self.record_amby_change(path);
        Ok(())
    }

    /// The vault at `root`, with no hooks.
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            hooks: None,
            amby_written: Arc::default(),
            system_trash: default_system_trash(),
            rename_hints: None,
        }
    }

    /// The vault at `root` whose remote deletions go to `system_trash` (К3). `new` and
    /// `with_hooks` use the real system trash outside tests and a refusing one in `cfg(test)`.
    pub fn with_system_trash(root: PathBuf, system_trash: Arc<dyn SystemTrash>) -> Self {
        Self {
            system_trash,
            ..Self::new(root)
        }
    }

    /// The vault at `root`; `hooks` are told about batches.
    pub fn with_hooks(root: PathBuf, hooks: Arc<dyn FsHooks>) -> Self {
        Self {
            root,
            hooks: Some(hooks),
            amby_written: Arc::default(),
            system_trash: default_system_trash(),
            rename_hints: None,
        }
    }

    /// The queue of renames of the application, which the engine drains after it read the vault
    /// (Д70).
    pub fn with_rename_hints(mut self, hints: Arc<RenameHints>) -> Self {
        self.rename_hints = Some(hints);
        self
    }

    /// The folder of the vault.
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// The path on disk of `rel` (relative, `/` separators). Nothing but plain names is accepted,
    /// and no folder on the way may be a link: a path the server named must never lead out of the
    /// vault (Р4, Р12).
    fn resolve(&self, rel: &str) -> Result<PathBuf, FsError> {
        if rel.is_empty() {
            return Err(FsError::Io("an empty path".into()));
        }
        let mut path = self.root.clone();
        let parts: Vec<&str> = rel.split('/').collect();
        for (index, part) in parts.iter().enumerate() {
            let plain = !part.is_empty()
                && matches!(
                    Path::new(part).components().collect::<Vec<_>>().as_slice(),
                    [Component::Normal(_)]
                )
                && !part.contains('\\');
            if !plain {
                return Err(FsError::Io(format!("an unsafe path: {rel}")));
            }
            path.push(part);
            if index + 1 < parts.len() {
                match fs::symlink_metadata(&path) {
                    Ok(metadata) if metadata.file_type().is_symlink() => {
                        return Err(FsError::Io(format!("a link on the way to {rel}")));
                    }
                    Ok(_) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                    Err(error) => return Err(map_io(rel, &error)),
                }
            }
        }
        Ok(path)
    }
}

/// How a failure of the system reads for the engine.
fn map_io(path: &str, error: &std::io::Error) -> FsError {
    use std::io::ErrorKind;
    match error.kind() {
        ErrorKind::NotFound => FsError::NotFound(path.to_string()),
        ErrorKind::AlreadyExists => FsError::AlreadyExists(path.to_string()),
        ErrorKind::PermissionDenied => FsError::AccessDenied(path.to_string()),
        ErrorKind::StorageFull | ErrorKind::QuotaExceeded => FsError::NoSpace,
        _ => FsError::Io(format!("{path}: {error}")),
    }
}

fn mtime_ns(metadata: &fs::Metadata) -> i64 {
    match metadata.modified() {
        Ok(time) => match time.duration_since(UNIX_EPOCH) {
            Ok(after) => i64::try_from(after.as_nanos()).unwrap_or(i64::MAX),
            Err(before) => -i64::try_from(before.duration().as_nanos()).unwrap_or(i64::MAX),
        },
        Err(_) => 0,
    }
}

/// Is a folder named `name` at `rel_parent` (relative, `""` for the root) not entered by the
/// listing? Its entry is listed, its content is not: nothing in it is ever synchronised (Р4).
pub(super) fn is_not_entered(rel_parent: &str, name: &str) -> bool {
    if name == ".git" {
        return true;
    }
    match (rel_parent, name) {
        ("", ".obsidian" | ".trash") => true,
        (".amby", folder) => !AMBY_SYNCED_FOLDERS.contains(&folder),
        _ => false,
    }
}

fn walk(dir: &Path, rel_parent: &str, listing: &mut Listing) -> Result<(), FsError> {
    let shown = if rel_parent.is_empty() {
        "."
    } else {
        rel_parent
    };
    let entries = fs::read_dir(dir).map_err(|error| map_io(shown, &error))?;
    for entry in entries {
        let entry = entry.map_err(|error| map_io(shown, &error))?;
        let file_name = entry.file_name();
        let Some(name) = file_name.to_str() else {
            let lossy = file_name.to_string_lossy();
            listing.not_utf8.push(if rel_parent.is_empty() {
                lossy.into_owned()
            } else {
                format!("{rel_parent}/{lossy}")
            });
            continue;
        };
        let rel = if rel_parent.is_empty() {
            name.to_string()
        } else {
            format!("{rel_parent}/{name}")
        };
        let metadata = match fs::symlink_metadata(entry.path()) {
            Ok(metadata) => metadata,
            // Gone between the listing and the look: not there.
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(map_io(&rel, &error)),
        };
        let file_type = metadata.file_type();
        if file_type.is_symlink() {
            listing.entries.push(LocalEntry {
                path: rel,
                kind: LocalKind::Symlink,
                size: 0,
                mtime_ns: 0,
            });
        } else if file_type.is_dir() {
            listing.entries.push(LocalEntry {
                path: rel.clone(),
                kind: LocalKind::Folder,
                size: 0,
                mtime_ns: 0,
            });
            if !is_not_entered(rel_parent, name) {
                walk(&entry.path(), &rel, listing)?;
            }
        } else if file_type.is_file() {
            listing.entries.push(LocalEntry {
                path: rel,
                kind: LocalKind::File,
                size: metadata.len(),
                mtime_ns: mtime_ns(&metadata),
            });
        }
        // Sockets, pipes and devices are not files of a vault.
    }
    Ok(())
}

/// The folders whose files are journals of multi-file operations, relative to `.amby/`.
const JOURNAL_FOLDERS: [&str; 6] = [
    "recovery/database_relations",
    "recovery/database_relation_schemas",
    "recovery/database_batches",
    "recovery/creative",
    "recovery/projects",
    "migrations",
];

/// Is there an unfinished journal of a multi-file operation in `.amby/` (Р8, Д59)? A journal is
/// unfinished when its `status` is `planned` or `inProgress`, or when it cannot be read: a
/// half-done operation must never leave the computer (the folders `recovery/database_relations`,
/// `database_relation_schemas`, `database_batches`, `creative`, `projects` and `migrations`; the
/// drafts of the editors in `recovery/` are not journals; `quarantine/` is ignored).
fn lock_publication(vault: &Path, relative: &str) -> Result<crate::paths::TextWriteLock, FsError> {
    let lock = crate::paths::lock_text_write(vault)
        .map_err(|error| FsError::Io(format!("the write lock for {relative} failed: {error}")))?;
    amby_core::structural::ensure_clean_for_text_edit(vault)
        .map_err(|_| FsError::Changed(relative.to_owned()))?;
    Ok(lock)
}

pub fn pending_journals(vault: &Path) -> bool {
    amby_core::structural::ensure_clean_for_text_edit(vault).is_err()
        || JOURNAL_FOLDERS.iter().any(|folder| {
            let dir = vault.join(".amby").join(folder);
            let Ok(entries) = fs::read_dir(&dir) else {
                return false;
            };
            entries.flatten().any(|entry| {
                let path = entry.path();
                let is_file = entry.file_type().is_ok_and(|kind| kind.is_file());
                if !is_file
                    || path.extension().is_none_or(|extension| extension != "json")
                    || amby_core::vault::scan::is_companion_file(&path)
                {
                    return false;
                }
                match fs::read(&path)
                    .ok()
                    .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
                {
                    Some(journal) => matches!(
                        journal.get("status").and_then(|status| status.as_str()),
                        Some("planned" | "inProgress")
                    ),
                    None => true,
                }
            })
        })
}

/// A file being written next to its target (С3, Ф24).
struct VaultStaged {
    vault: PathBuf,
    target: PathBuf,
    rel: String,
    temp: PathBuf,
    file: Option<fs::File>,
    amby_written: Arc<Mutex<Option<Vec<String>>>>,
}

impl VaultStaged {
    fn remove_temp(&mut self) {
        self.file = None;
        let _ = fs::remove_file(&self.temp);
    }
}

impl StagedWrite for VaultStaged {
    fn write(&mut self, bytes: &[u8]) -> Result<(), FsError> {
        let Some(file) = self.file.as_mut() else {
            return Err(FsError::Io("the write is over".into()));
        };
        file.write_all(bytes)
            .map_err(|error| map_io(&self.rel, &error))?;
        #[cfg(test)]
        super::ports_scenarios_tests::process_restart::Boundary::Staged.checkpoint();
        Ok(())
    }

    fn publish(
        mut self: Box<Self>,
        snapshot: Option<SnapshotReason>,
        expected: ExpectedLocal,
    ) -> Result<(), FsError> {
        let result = self.publish_inner(snapshot, expected);
        #[cfg(test)]
        if result.is_ok() {
            super::ports_scenarios_tests::process_restart::Boundary::Published.checkpoint();
        }
        if result.is_err() {
            self.remove_temp();
        } else if self.rel.starts_with(".amby/") {
            // The watcher does not look into `.amby/`, so the batch tells what it wrote there.
            if let Ok(mut written) = self.amby_written.lock() {
                if let Some(list) = written.as_mut() {
                    if !list.contains(&self.rel) {
                        list.push(self.rel.clone());
                    }
                }
            }
        }
        result
    }

    fn abort(mut self: Box<Self>) {
        self.remove_temp();
    }
}

impl VaultStaged {
    fn publish_inner(
        &mut self,
        snapshot: Option<SnapshotReason>,
        expected: ExpectedLocal,
    ) -> Result<(), FsError> {
        let rel = self.rel.clone();
        let io = |error: std::io::Error| map_io(&rel, &error);
        let mut file = self
            .file
            .take()
            .ok_or_else(|| FsError::Io("the write is over".into()))?;
        file.flush().map_err(io)?;
        file.sync_all().map_err(io)?;
        drop(file);
        let _write = lock_publication(&self.vault, &rel)?;
        let existing = match fs::symlink_metadata(&self.target) {
            Ok(metadata) if metadata.is_dir() => {
                return Err(FsError::Io(format!("{rel} is a folder")));
            }
            Ok(_) => true,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
            Err(error) => return Err(map_io(&rel, &error)),
        };
        // The decision looked at the file before the body was fetched; the person may have saved
        // or made it since (С9, SYNC-01). The check is repeated here, after the temporary file is
        // durable and before the snapshot and the rename, so the window is only these two steps.
        if !self.target_matches(&expected, existing) {
            return Err(FsError::Changed(rel));
        }
        if existing && snapshot.is_some() {
            // The old content is the only copy of what this write replaces (Р8): without its
            // snapshot nothing is replaced. The history is written even when it is switched off.
            let replacement = fs::read(&self.temp).map_err(io)?;
            history::snapshot_before_write(
                &self.vault,
                &self.target,
                &replacement,
                history::SYNC_OVERWRITE_REASON,
            )
            .map_err(|error| FsError::Io(format!("the snapshot of {rel} failed: {error}")))?;
        }
        if let Some((parent_rel, _)) = rel.rsplit_once('/') {
            canonicalize_existing_case(&self.vault, parent_rel, &rel)?;
        }
        if let Some(parent) = self.target.parent() {
            fs::create_dir_all(parent).map_err(io)?;
        }
        // Last look right before the replace: the snapshot above may have taken a while. The
        // replacement compares once more, so a program that saves at that instant keeps its text.
        let current = match &expected {
            ExpectedLocal::Any => {
                frontmatter::atomic_rename_with_retry(&self.temp, &self.target).map_err(io)?;
                return self.published();
            }
            ExpectedLocal::Absent if self.target_matches(&expected, existing) => None,
            ExpectedLocal::Hash(hash) => match fs::read(&self.target) {
                Ok(bytes) if blake3_hash(&bytes) == *hash => Some(bytes),
                _ => return Err(FsError::Changed(rel)),
            },
            ExpectedLocal::Absent => return Err(FsError::Changed(rel)),
        };
        // From here the temporary file is not ours to remove: it may hold the last copy of what
        // another program saved.
        let temp = std::mem::take(&mut self.temp);
        amby_core::atomic_fs::publish_prepared_over(
            &self.vault,
            &temp,
            &self.target,
            current.as_deref(),
        )
        .map_err(|error| match error {
            ReplaceError::Changed => FsError::Changed(rel.clone()),
            ReplaceError::Failed(error) => match error.kind {
                FileErrorKind::Io(kind) => map_io(&rel, &std::io::Error::new(kind, error.message)),
                _ => FsError::Io(format!("{rel}: {}", error.message)),
            },
        })?;
        self.published()
    }

    fn published(&self) -> Result<(), FsError> {
        if let Some(parent) = self.target.parent() {
            let _ = frontmatter::sync_parent_directory(parent);
        }
        Ok(())
    }

    /// Is the target what the decision looked at? A target that cannot be read does not match.
    fn target_matches(&self, expected: &ExpectedLocal, existing: bool) -> bool {
        match expected {
            ExpectedLocal::Any => true,
            ExpectedLocal::Absent => {
                matches!(
                    fs::symlink_metadata(&self.target),
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound
                ) && !existing
            }
            ExpectedLocal::Hash(hash) => {
                fs::read(&self.target).is_ok_and(|bytes| blake3_hash(&bytes) == *hash)
            }
        }
    }
}

impl Drop for VaultStaged {
    fn drop(&mut self) {
        // A write that was neither published nor aborted (a failed pass) leaves nothing behind.
        if self.file.is_some() {
            self.remove_temp();
        }
    }
}

impl LocalFs for VaultFs {
    fn root_state(&mut self) -> Result<RootState, FsError> {
        match fs::metadata(&self.root) {
            Ok(metadata) if metadata.is_dir() => Ok(RootState::Present),
            Ok(_) => Ok(RootState::Missing),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(RootState::Missing),
            Err(error) => Err(map_io("the vault folder", &error)),
        }
    }

    fn list(&mut self) -> Result<Listing, FsError> {
        let mut listing = Listing::default();
        walk(&self.root, "", &mut listing)?;
        Ok(listing)
    }

    fn read(&mut self, path: &str) -> Result<Vec<u8>, FsError> {
        let target = self.resolve(path)?;
        match fs::symlink_metadata(&target) {
            Ok(metadata) if metadata.is_file() => {}
            Ok(_) => return Err(FsError::Io(format!("{path} is not a file"))),
            Err(error) => return Err(map_io(path, &error)),
        }
        fs::read(&target).map_err(|error| map_io(path, &error))
    }

    fn begin_write(&mut self, path: &str) -> Result<Box<dyn StagedWrite>, FsError> {
        let _write = lock_publication(&self.root, path)?;
        let target = self.resolve(path)?;
        let name = target
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .ok_or_else(|| FsError::Io(format!("{path} has no name")))?;
        // The temporary file lies in the nearest folder that exists: the folders of the target
        // are made when the write is published, so an aborted write leaves no empty folders
        // (which would look like folders of the user, Р2).
        let mut home = target.parent().map(Path::to_path_buf).unwrap_or_default();
        while !home.exists() && home != self.root {
            home = home.parent().map(Path::to_path_buf).unwrap_or_default();
        }
        let temp = home.join(format!(
            ".{name}.amby-tmp-{}-{}",
            std::process::id(),
            TEMP_COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .map_err(|error| map_io(path, &error))?;
        Ok(Box::new(VaultStaged {
            vault: self.root.clone(),
            target,
            rel: path.to_string(),
            temp,
            file: Some(file),
            amby_written: Arc::clone(&self.amby_written),
        }))
    }

    fn create_dir(&mut self, path: &str) -> Result<(), FsError> {
        let _write = lock_publication(&self.root, path)?;
        let target = self.resolve(path)?;
        match fs::symlink_metadata(&target) {
            Ok(metadata) if !metadata.is_dir() => {
                return Err(FsError::AlreadyExists(path.to_string()));
            }
            Ok(_) => {
                // On case-insensitive filesystems, a case-only folder rename (e.g. A/B -> a/B or
                // NFD "E\u{0301}" -> NFC "\u{00e9}") finds the existing directory under the old
                // spelling. Update differing segments only when they are the same entry.
                canonicalize_existing_case(&self.root, path, path)?;
                return Ok(());
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(map_io(path, &error)),
        }
        // Also canonicalize existing ancestor casing when the leaf does not exist yet so
        // `create_dir_all` does not create the new subfolder inside an old-cased parent.
        canonicalize_existing_case(&self.root, path, path)?;
        fs::create_dir_all(&target).map_err(|error| map_io(path, &error))
    }

    fn rename(&mut self, from: &str, to: &str) -> Result<(), FsError> {
        let _write = lock_publication(&self.root, from)?;
        let source = self.resolve(from)?;
        let target = self.resolve(to)?;
        let source_kind = match fs::symlink_metadata(&source) {
            Ok(metadata) => metadata,
            Err(error) => return Err(map_io(from, &error)),
        };
        match fs::symlink_metadata(&target) {
            Ok(_) => {
                // The same entry under another spelling (a change of case on a case-insensitive
                // system) is a rename of that entry, not a collision.
                let same = same_entry(&source, &target) && source != target;
                if !same {
                    return Err(FsError::AlreadyExists(to.to_string()));
                }
                if let Some((parent_rel, _)) = to.rsplit_once('/') {
                    canonicalize_existing_case(&self.root, parent_rel, to)?;
                }
                fs::rename(&source, &target).map_err(|error| map_io(to, &error))?;
                self.record_amby_change(from);
                self.record_amby_change(to);
                return Ok(());
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(map_io(to, &error)),
        }
        if let Some((parent_rel, _)) = to.rsplit_once('/') {
            canonicalize_existing_case(&self.root, parent_rel, to)?;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|error| map_io(to, &error))?;
        }
        if source_kind.is_file() {
            // The file moves with one exclusive rename (`RENAME_NOREPLACE` or the platform
            // equivalent): never replaces a file that appeared at the target in the meantime
            // (Д17), keeps the inode and mtime, and copies nothing. Where the kernel has no
            // such rename (old Android) it degrades to "look, then rename" under the lock.
            match amby_core::atomic_fs::rename_no_replace(&source, &target) {
                Ok(()) => {
                    self.record_amby_change(from);
                    self.record_amby_change(to);
                    Ok(())
                }
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                    Err(FsError::AlreadyExists(to.to_string()))
                }
                Err(error) => Err(map_io(to, &error)),
            }
        } else {
            // A folder has no atomic move that refuses to replace; the target was just found
            // missing, and the system itself refuses to replace a folder that is not empty.
            fs::rename(&source, &target).map_err(|error| map_io(to, &error))?;
            self.record_amby_change(from);
            self.record_amby_change(to);
            Ok(())
        }
    }

    fn move_to_trash(&mut self, path: &str, _reason: TrashReason) -> Result<(), FsError> {
        let _write = lock_publication(&self.root, path)?;
        let target = self.resolve(path)?;
        fs::symlink_metadata(&target).map_err(|error| map_io(path, &error))?;
        self.trash_resolved(path, &target)
    }

    fn move_dir_to_trash(
        &mut self,
        dir: &str,
        files: &[String],
        _reason: TrashReason,
    ) -> Result<bool, FsError> {
        let _write = lock_publication(&self.root, dir)?;
        let target = self.resolve(dir)?;
        // К3а: a service folder (`.amby/…`) is never grouped; it is trashed per file as before.
        if amby_sync_core::engine::history::is_service_path(dir) {
            return Ok(false);
        }
        let metadata = fs::symlink_metadata(&target).map_err(|error| map_io(dir, &error))?;
        if !metadata.is_dir() {
            return Ok(false);
        }
        // The folder goes as one item only when everything it holds is a file of this deletion:
        // a file of the person, a link, or a file the system keeps there stays where it is, and the
        // caller trashes the files one by one.
        let expected: std::collections::HashSet<String> =
            files.iter().map(|file| file.nfc().collect()).collect();
        if !holds_only(&target, dir, &expected)? {
            return Ok(false);
        }
        self.trash_resolved(dir, &target)?;
        Ok(true)
    }

    fn remove_empty_dir(&mut self, path: &str) -> Result<bool, FsError> {
        let _write = lock_publication(&self.root, path)?;
        let target = self.resolve(path)?;
        match fs::symlink_metadata(&target) {
            Ok(metadata) if metadata.is_dir() => {}
            Ok(_) => return Ok(false),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            Err(error) => return Err(map_io(path, &error)),
        }
        let mut entries = fs::read_dir(&target).map_err(|error| map_io(path, &error))?;
        if entries.next().is_some() {
            return Ok(false);
        }
        match fs::remove_dir(&target) {
            Ok(()) => {
                self.record_amby_change(path);
                Ok(true)
            }
            Err(error)
                if error.kind() == std::io::ErrorKind::NotFound
                    || error.kind() == std::io::ErrorKind::DirectoryNotEmpty =>
            {
                Ok(false)
            }
            Err(error) => Err(map_io(path, &error)),
        }
    }

    fn recovery_pending(&mut self) -> Result<bool, FsError> {
        Ok(pending_journals(&self.root))
    }

    fn cleanup_staged(&mut self) -> Result<(), FsError> {
        // Sync and local atomic writes share a naming scheme. A sibling can still
        // be live or hold the only unpublished copy after a crash.
        amby_core::staging_recovery::recover_stale_staging(&self.root);
        Ok(())
    }

    fn name_rules(&self) -> NameRules {
        let mut rules = if cfg!(windows) {
            NameRules::windows()
        } else if cfg!(target_os = "macos") {
            NameRules::macos()
        } else {
            NameRules::linux()
        };
        rules.case_insensitive = detect_case_insensitive(&self.root);
        rules
    }

    fn batch_begin(&mut self) {
        if let Ok(mut written) = self.amby_written.lock() {
            *written = Some(Vec::new());
        }
        if let Some(hooks) = &self.hooks {
            hooks.batch_begin();
        }
    }

    fn take_rename_hints(&mut self) -> Vec<RenameHint> {
        self.rename_hints
            .as_ref()
            .map(|queue| queue.take_for_pass())
            .unwrap_or_default()
    }

    fn rename_hints_applied(&mut self, applied: &[RenameHint]) {
        if let Some(queue) = &self.rename_hints {
            queue.mark_applied(applied);
        }
    }

    fn batch_end(&mut self) {
        let written = self
            .amby_written
            .lock()
            .ok()
            .and_then(|mut list| list.take())
            .unwrap_or_default();
        if let Some(hooks) = &self.hooks {
            if !written.is_empty() {
                hooks.amby_written(&written);
            }
            hooks.batch_end();
        }
    }
}

/// Does the folder `dir` (at `path`) hold only files named in `expected` (NFC, relative to the
/// vault) and folders that lead to them? A link, an unreadable entry or any other file answers no.
fn holds_only(
    path: &Path,
    dir: &str,
    expected: &std::collections::HashSet<String>,
) -> Result<bool, FsError> {
    let entries = fs::read_dir(path).map_err(|error| map_io(dir, &error))?;
    for entry in entries {
        let entry = entry.map_err(|error| map_io(dir, &error))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let relative = format!("{dir}/{name}");
        let kind = entry
            .file_type()
            .map_err(|error| map_io(&relative, &error))?;
        if kind.is_symlink() {
            return Ok(false);
        }
        if kind.is_dir() {
            if !holds_only(&entry.path(), &relative, expected)? {
                return Ok(false);
            }
        } else if !kind.is_file() || !expected.contains(&relative.nfc().collect::<String>()) {
            return Ok(false);
        }
    }
    Ok(true)
}
