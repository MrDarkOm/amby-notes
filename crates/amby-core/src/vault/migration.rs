use crate::lock_util::LockExt;
use serde::{Deserialize, Serialize};
#[cfg(test)]
use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use ulid::Ulid;
use walkdir::WalkDir;

use super::migration_error::MigrationError;
use super::scan::*;
use crate::frontmatter;

#[derive(Serialize, Clone, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct VaultPreflight {
    pub notes: usize,
    pub attachments: usize,
    pub malformed_frontmatter: Vec<String>,
    pub user_managed_ids: Vec<String>,
    pub duplicate_ids: Vec<String>,
    pub planned_id_writes: Vec<String>,
    pub unfinished_migrations: Vec<IdMigrationRecovery>,
    /// Notes that could not be read (not UTF-8, no access). They are left out of the migration
    /// and never written; one such file must not stop the vault from opening (CORE-02).
    pub unreadable_notes: Vec<String>,
}

#[derive(Serialize, Clone, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct IdMigrationResult {
    pub backup_path: String,
    pub journal_path: String,
    pub modified_paths: Vec<String>,
    pub status: IdMigrationStatus,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum IdMigrationStatus {
    Planned,
    InProgress,
    Completed,
    RolledBack,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum IdMigrationFileStatus {
    Pending,
    BackupCreated,
    Applied,
    RolledBack,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum IdMigrationRecoveryAction {
    Resume,
    Rollback,
    InspectOnly,
}

#[derive(Serialize, Deserialize, Clone, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct IdMigrationFile {
    pub path: String,
    pub backup_path: String,
    pub id: String,
    pub status: IdMigrationFileStatus,
}

#[derive(Serialize, Deserialize, Clone, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct IdMigrationJournal {
    pub version: u8,
    pub kind: String,
    pub created_at_ms: u128,
    pub backup_path: String,
    pub status: IdMigrationStatus,
    pub files: Vec<IdMigrationFile>,
}

#[derive(Serialize, Clone, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct IdMigrationRecovery {
    pub journal_path: String,
    pub backup_path: String,
    pub status: IdMigrationStatus,
    pub files: Vec<IdMigrationFile>,
}

pub const ID_MIGRATION_VERSION: u8 = 2;
pub const ID_MIGRATION_KIND: &str = "add-amby-ids";

#[cfg(test)]
thread_local! {
    static MIGRATION_FAILURE_STAGE: Cell<Option<u8>> = const { Cell::new(None) };
}

#[cfg(test)]
pub fn fail_next_migration_stage(stage: u8) {
    MIGRATION_FAILURE_STAGE.with(|configured| configured.set(Some(stage)));
}

#[cfg(test)]
pub fn check_migration_failure(stage: u8) -> Result<(), MigrationError> {
    MIGRATION_FAILURE_STAGE.with(|configured| {
        if configured.get() == Some(stage) {
            configured.set(None);
            Err(format!("injected migration failure at stage {stage}").into())
        } else {
            Ok(())
        }
    })
}

#[cfg(not(test))]
pub fn check_migration_failure(_stage: u8) -> Result<(), MigrationError> {
    Ok(())
}

pub fn migration_directory(vault: &Path) -> PathBuf {
    vault.join(".amby").join("migrations")
}

pub fn write_migration_journal(
    path: &Path,
    journal: &IdMigrationJournal,
) -> Result<(), MigrationError> {
    let parent = path.parent().ok_or_else(|| {
        MigrationError::UnsafePath(format!(
            "Migration journal has no parent: {}",
            path.display()
        ))
    })?;
    fs::create_dir_all(parent)?;
    let encoded = serde_json::to_vec_pretty(journal).map_err(|error| error.to_string())?;
    Ok(frontmatter::atomic_write_bytes(path, &encoded)?)
}

/// `None` for the oldest journals (version 1, a list of modified paths): they were only written
/// once the migration had finished, so there is nothing to recover and they are skipped.
pub fn read_migration_journal(path: &Path) -> Result<Option<IdMigrationJournal>, MigrationError> {
    let encoded = fs::read(path)?;
    let value: serde_json::Value = serde_json::from_slice(&encoded)
        .map_err(|error| MigrationError::Journal(format!("Invalid migration journal: {error}")))?;
    let supported = value
        .get("version")
        .and_then(serde_json::Value::as_u64)
        .is_some_and(|version| matches!(version, 1 | 2))
        && value.get("kind").and_then(serde_json::Value::as_str) == Some(ID_MIGRATION_KIND);
    if !supported {
        return Err(MigrationError::Journal(format!(
            "Unsupported migration journal: {}",
            path.display()
        )));
    }
    if value.get("status").is_none() && value.get("files").is_none() {
        return Ok(None);
    }
    serde_json::from_value(value)
        .map(Some)
        .map_err(|error| MigrationError::Journal(format!("Invalid migration journal: {error}")))
}

pub fn recovery_from_journal(path: &Path, journal: &IdMigrationJournal) -> IdMigrationRecovery {
    IdMigrationRecovery {
        journal_path: path_string(path),
        backup_path: journal.backup_path.clone(),
        status: journal.status.clone(),
        files: journal.files.clone(),
    }
}

/// Journals already seen finished, by file size and modification time. In memory only:
/// a restart reads every journal once again.
static FINISHED_JOURNALS: std::sync::LazyLock<
    std::sync::Mutex<HashMap<PathBuf, (u64, std::time::SystemTime)>>,
> = std::sync::LazyLock::new(Default::default);

pub fn unfinished_id_migrations(vault: &Path) -> Result<Vec<IdMigrationRecovery>, MigrationError> {
    let directory = crate::paths::confine_rel_no_symlinks(vault, ".amby/migrations")?;
    if !directory.exists() {
        return Ok(Vec::new());
    }
    let mut recoveries = Vec::new();
    for entry in fs::read_dir(&directory)? {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        if path.extension().and_then(|extension| extension.to_str()) != Some("json")
            || is_companion_file(&path)
        {
            continue;
        }
        // A finished journal is not read again while its file is unchanged: this runs
        // before every note is opened, and a vault keeps thousands of old journals.
        let stamp = entry
            .metadata()
            .ok()
            .and_then(|meta| Some((meta.len(), meta.modified().ok()?)));
        if let Some(stamp) = stamp {
            let finished = FINISHED_JOURNALS.lock_or_recover();
            if finished.get(&path) == Some(&stamp) {
                continue;
            }
        }
        let path = checked_journal_path(vault, &path_string(&path))?;
        let unfinished = match read_migration_journal(&path)? {
            Some(journal)
                if matches!(
                    journal.status,
                    IdMigrationStatus::Planned | IdMigrationStatus::InProgress
                ) =>
            {
                // Saved, but its paths were refused before anything was backed up or written:
                // there is nothing to recover, and it could be neither resumed nor rolled back.
                let untouched = journal.status == IdMigrationStatus::Planned
                    && journal
                        .files
                        .iter()
                        .all(|file| file.status == IdMigrationFileStatus::Pending);
                if untouched && validate_migration_paths(vault, &path, &journal).is_err() {
                    None
                } else {
                    Some(recovery_from_journal(&path, &journal))
                }
            }
            _ => None,
        };
        match (unfinished, stamp) {
            (Some(recovery), _) => recoveries.push(recovery),
            (None, Some(stamp)) => {
                FINISHED_JOURNALS
                    .lock_or_recover()
                    .insert(entry.path(), stamp);
            }
            (None, None) => {}
        }
    }
    recoveries.sort_by(|left, right| left.journal_path.cmp(&right.journal_path));
    Ok(recoveries)
}

pub fn checked_journal_path(vault: &Path, journal_path: &str) -> Result<PathBuf, MigrationError> {
    let root = vault.canonicalize()?;
    let candidate = Path::new(journal_path);
    let relative = candidate
        .strip_prefix(vault)
        .or_else(|_| candidate.strip_prefix(&root))
        .map_err(|_| {
            MigrationError::UnsafePath("Migration journal is outside this vault".into())
        })?;
    if relative.parent() != Some(Path::new(".amby/migrations"))
        || relative
            .extension()
            .and_then(|extension| extension.to_str())
            != Some("json")
    {
        return Err(MigrationError::UnsafePath(
            "Migration journal is outside this vault's migration directory".into(),
        ));
    }
    confined_migration_relative_path(&root, &normalize_rel_path(relative), "Migration journal")
}

/// Validate every path carried by a migration journal before the journal is
/// persisted or any source/backup file is touched.  The journal format is
/// intentionally unchanged; this is a read-only safety gate for both current
/// and older recoverable journals.
fn validate_migration_paths(
    vault: &Path,
    journal_path: &Path,
    journal: &IdMigrationJournal,
) -> Result<(PathBuf, Vec<(PathBuf, PathBuf)>), MigrationError> {
    let vault_root = vault
        .canonicalize()
        .map_err(|error| MigrationError::NotAVault(format!("Vault is not accessible: {error}")))?;
    if !vault_root.is_dir() {
        return Err(MigrationError::NotAVault(format!(
            "Vault is not a directory: {}",
            vault.display()
        )));
    }

    let checked_journal = checked_journal_path(vault, &path_string(journal_path))?;
    if checked_journal
        != journal_path
            .canonicalize()
            .map_err(|error| error.to_string())?
    {
        return Err(MigrationError::UnsafePath(
            "Migration journal path changed during validation".into(),
        ));
    }

    let backup_root = confined_migration_relative_path(
        &vault_root,
        &journal.backup_path,
        "Migration backup root",
    )?;
    let backup_relative = Path::new(&journal.backup_path);
    let mut components = backup_relative.components();
    let is_amby_backups = matches!(
        (components.next(), components.next()),
        (Some(std::path::Component::Normal(first)), Some(std::path::Component::Normal(second)))
            if first == ".amby" && second == "backups"
    );
    if !is_amby_backups || backup_relative.components().count() != 3 {
        return Err(MigrationError::UnsafePath(
            "Migration backup root must be inside .amby/backups".into(),
        ));
    }

    let mut paths = Vec::with_capacity(journal.files.len());
    let mut sources = HashSet::new();
    let mut backups = HashSet::new();
    for file in &journal.files {
        let source = confined_migration_relative_path(&vault_root, &file.path, "Migration source")?;
        if source.extension().and_then(|extension| extension.to_str()) != Some("md") {
            return Err(MigrationError::UnsafePath(format!(
                "Migration source must be a Markdown file: {}",
                file.path
            )));
        }
        if is_reserved_migration_source(&file.path) {
            return Err(MigrationError::UnsafePath(format!(
                "Migration source is inside an excluded vault directory: {}",
                file.path
            )));
        }

        let backup_relative_file = Path::new(&file.backup_path);
        validate_relative_migration_path(backup_relative_file, "Migration backup file")?;
        let backup = confined_migration_path(
            &vault_root,
            &backup_root,
            backup_relative_file,
            "Migration backup file",
        )?;
        if !backup.starts_with(&backup_root) || backup == backup_root {
            return Err(MigrationError::UnsafePath(format!(
                "Migration backup escapes its operation root: {}",
                file.backup_path
            )));
        }
        if !sources.insert(source.clone()) || !backups.insert(backup.clone()) {
            return Err(MigrationError::UnsafePath(
                "Migration journal contains duplicate source or backup paths".into(),
            ));
        }
        // A note deleted since the journal was written has nothing left to migrate.
        if !(source.is_file() || is_missing(&source)) || (backup.exists() && !backup.is_file()) {
            return Err(MigrationError::UnsafePath(
                "Migration source/backup must be a regular file".into(),
            ));
        }
        if !is_amby_id(&file.id) {
            return Err(MigrationError::Identity(
                "Invalid planned migration ID".into(),
            ));
        }
        paths.push((source, backup));
    }
    Ok((backup_root, paths))
}

fn is_missing(path: &Path) -> bool {
    fs::symlink_metadata(path).is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
}

/// Whether a journal can carry this note: not a link, and no name another system refuses. Such a
/// note stays without an `amby-id`; planning it would stop the migration of the whole vault.
fn is_migratable_path(vault: &Path, rel_path: &str) -> bool {
    vault.canonicalize().is_ok_and(|root| {
        confined_migration_relative_path(&root, rel_path, "Migration source").is_ok()
    })
}

fn is_reserved_migration_source(path: &str) -> bool {
    Path::new(path).components().any(|component| {
        let std::path::Component::Normal(name) = component else {
            return true;
        };
        crate::vault::scan::is_reserved_directory(name.to_string_lossy().as_ref())
    })
}

fn validate_relative_migration_path(path: &Path, label: &str) -> Result<(), MigrationError> {
    let text = path
        .to_str()
        .ok_or_else(|| MigrationError::UnsafePath(format!("{label} must be UTF-8")))?;
    if text.is_empty()
        || text.contains(['\\', '\0', ':'])
        || text
            .split('/')
            .any(|part| part.is_empty() || part == "." || part == "..")
        || path
            .components()
            .any(|component| !matches!(component, std::path::Component::Normal(_)))
    {
        return Err(MigrationError::UnsafePath(format!(
            "{label} contains an unsafe relative path"
        )));
    }
    Ok(())
}

fn confined_migration_relative_path(
    vault_root: &Path,
    relative: &str,
    label: &str,
) -> Result<PathBuf, MigrationError> {
    let relative_path = Path::new(relative);
    validate_relative_migration_path(relative_path, label)?;
    confined_migration_path(vault_root, vault_root, relative_path, label)
}

fn confined_migration_path(
    vault_root: &Path,
    base: &Path,
    relative: &Path,
    label: &str,
) -> Result<PathBuf, MigrationError> {
    validate_relative_migration_path(relative, label)?;
    let candidate = base.join(relative);
    let within_root = candidate
        .strip_prefix(vault_root)
        .map_err(|_| MigrationError::UnsafePath(format!("{label} is outside vault")))?;
    crate::paths::confine_rel_no_symlinks(vault_root, &normalize_rel_path(within_root))
        .map_err(|error| format!("{label}: {error}").into())
}

/// How many notes share one journal write. The journal lists the whole vault and every write of
/// it is forced to disk, so one per note made the first opening of a large vault take minutes.
const MIGRATION_GROUP: usize = 64;
/// Durable writes wait for the disk, not for the processor; a few at once finish sooner.
const MIGRATION_WRITERS: usize = 8;

/// Reports `(done, total)` notes: once at the start and after every group.
pub type MigrationProgress<'a> = &'a mut dyn FnMut(usize, usize);

/// Runs `work` for every index on a few threads. The results come back in the order of `indexes`.
fn in_parallel(
    indexes: &[usize],
    work: impl Fn(usize) -> Result<(), MigrationError> + Sync,
) -> Vec<(usize, Result<(), MigrationError>)> {
    if indexes.len() < 2 {
        return indexes.iter().map(|&index| (index, work(index))).collect();
    }
    let size = indexes.len().div_ceil(MIGRATION_WRITERS);
    let work = &work;
    std::thread::scope(|scope| {
        let writers: Vec<_> = indexes
            .chunks(size)
            .map(|part| {
                scope.spawn(move || {
                    part.iter()
                        .map(|&index| (index, work(index)))
                        .collect::<Vec<_>>()
                })
            })
            .collect();
        writers
            .into_iter()
            .flat_map(|writer| match writer.join() {
                Ok(results) => results,
                Err(panic) => std::panic::resume_unwind(panic),
            })
            .collect()
    })
}

/// Records the notes that were written, then returns the first failure. The journal is written
/// even after a failure so that a resume knows how far the group came.
fn record_group(
    journal_path: &Path,
    journal: &mut IdMigrationJournal,
    results: Vec<(usize, Result<(), MigrationError>)>,
    reached: IdMigrationFileStatus,
) -> Result<(), MigrationError> {
    let mut failure = None;
    for (index, result) in results {
        match result {
            Ok(()) => journal.files[index].status = reached.clone(),
            Err(error) => {
                failure.get_or_insert(error);
            }
        }
    }
    let recorded = write_migration_journal(journal_path, journal);
    failure.map_or(recorded, Err)
}

/// Publishes the raw bytes of a note as its backup; an existing backup is never replaced.
fn back_up_note(source: &Path, backup: &Path) -> Result<(), MigrationError> {
    if is_missing(source) {
        return Ok(());
    }
    let original = fs::read(source)?;
    if let Some(parent) = backup.parent() {
        fs::create_dir_all(parent)?;
    }
    match frontmatter::atomic_write_bytes_new(backup, &original) {
        Ok(()) | Err(frontmatter::AtomicCreateError::AlreadyExists) => Ok(()),
        Err(frontmatter::AtomicCreateError::Other(error)) => Err(error.into()),
    }
}

/// Writes the planned ID into a note whose bytes still equal its backup. A note that was deleted,
/// or that already carries the ID and was edited since, is done.
fn write_planned_id(
    source: &Path,
    backup: &Path,
    file: &IdMigrationFile,
    version: u8,
) -> Result<(), MigrationError> {
    if is_missing(source) {
        return Ok(());
    }
    let original = fs::read(backup)?;
    let current = fs::read(source)?;
    let outputs = migration_outputs(&original, &file.id, version).map_err(|error| match error {
        MigrationError::Identity(sentence) => {
            MigrationError::Identity(format!("{}: {sentence}", file.path))
        }
        other => format!("{}: {other}", file.path).into(),
    })?;
    if outputs.contains(&current) {
        return Ok(());
    }
    if current != original {
        let has_planned_id = std::str::from_utf8(&current)
            .is_ok_and(|text| frontmatter::parse_markdown(text).note_id() == Some(&file.id));
        if has_planned_id {
            return Ok(());
        }
        return Err(changed_after_backup(file));
    }
    let original_text = std::str::from_utf8(&original).map_err(|error| error.to_string())?;
    let next = frontmatter::body_with_id(original_text, &file.id)?;
    // The caller has the text lock; this may be another thread, which must not wait for it.
    match crate::atomic_fs::replace_unchanged(source, &original, next.as_bytes()) {
        Err(crate::atomic_fs::ReplaceError::Changed) if is_missing(source) => Ok(()),
        Err(crate::atomic_fs::ReplaceError::Changed) => Err(changed_after_backup(file)),
        written => written.map_err(|error| String::from(error).into()),
    }
}

fn changed_after_backup(file: &IdMigrationFile) -> MigrationError {
    MigrationError::NoteChanged(format!(
        "Refusing to overwrite a note changed after its migration backup: {}",
        file.path
    ))
}

/// Applies the plan group by group. In a group every backup is durable and recorded before the
/// first note is written, so after a stop the files can only be ahead of the journal: resume and
/// rollback compare the bytes and recognise both states.
pub fn apply_migration_journal(
    vault: &Path,
    journal_path: &Path,
    journal: &mut IdMigrationJournal,
    progress: MigrationProgress,
) -> Result<(), MigrationError> {
    let (_backup_root, file_paths) = validate_migration_paths(vault, journal_path, journal)?;
    if matches!(journal.status, IdMigrationStatus::Completed) {
        return Ok(());
    }
    if matches!(journal.status, IdMigrationStatus::RolledBack) {
        return Err(MigrationError::NotRecoverable(
            "Cannot resume a rolled-back migration".into(),
        ));
    }
    let rolled_back = |file: &&IdMigrationFile| file.status == IdMigrationFileStatus::RolledBack;
    if let Some(file) = journal.files.iter().find(rolled_back) {
        return Err(MigrationError::NotRecoverable(format!(
            "Cannot resume rolled-back note: {}",
            file.path
        )));
    }
    journal.status = IdMigrationStatus::InProgress;
    write_migration_journal(journal_path, journal)?;

    let total = journal.files.len();
    progress(0, total);
    for start in (0..total).step_by(MIGRATION_GROUP) {
        let end = (start + MIGRATION_GROUP).min(total);
        // From the backup to the replacement of a group: sync, the CLI and MCP wait for one group,
        // not for the whole vault.
        let text_write = crate::paths::hold_text_write(vault)?;
        let with_status = |journal: &IdMigrationJournal, status: IdMigrationFileStatus| {
            (start..end)
                .filter(|&index| journal.files[index].status == status)
                .collect::<Vec<_>>()
        };
        let pending = with_status(journal, IdMigrationFileStatus::Pending);
        if !pending.is_empty() {
            let results = in_parallel(&pending, |index| {
                let (source, backup) = &file_paths[index];
                back_up_note(source, backup)
            });
            check_migration_failure(1)?;
            let reached = IdMigrationFileStatus::BackupCreated;
            record_group(journal_path, journal, results, reached)?;
        }
        let backed_up = with_status(journal, IdMigrationFileStatus::BackupCreated);
        if !backed_up.is_empty() {
            let (files, version) = (&journal.files, journal.version);
            let results = in_parallel(&backed_up, |index| {
                let (source, backup) = &file_paths[index];
                write_planned_id(source, backup, &files[index], version)
            });
            check_migration_failure(2)?;
            let reached = IdMigrationFileStatus::Applied;
            record_group(journal_path, journal, results, reached)?;
        }
        drop(text_write);
        progress(end, total);
    }

    journal.status = IdMigrationStatus::Completed;
    write_migration_journal(journal_path, journal)
}

fn migration_outputs(
    original: &[u8],
    id: &str,
    version: u8,
) -> Result<Vec<Vec<u8>>, MigrationError> {
    if !is_amby_id(id) {
        return Err(MigrationError::Identity(
            "Invalid planned migration ID".into(),
        ));
    }
    let content = std::str::from_utf8(original).map_err(|e| e.to_string())?;
    let parsed = frontmatter::parse_markdown(content);
    if parsed.note_id().is_some_and(|existing| existing != id) {
        return Err(MigrationError::Identity(
            "Migration would change an existing identity".into(),
        ));
    }
    let mut outputs = Vec::new();
    match frontmatter::body_with_id(content, id) {
        Ok(next) => outputs.push(next.into_bytes()),
        Err(error) if version != 1 => return Err(error.into()),
        Err(_) => {}
    }
    if version == 1 {
        outputs.extend(frontmatter::legacy_migration_outputs(content, id)?);
    }
    Ok(outputs)
}

/// Restores the backups. Nothing changed since the migration is overwritten: after a stop an edited
/// note keeps its text, so that the vault can be opened again; a finished migration is refused as a
/// whole before the first write. A note deleted meanwhile stays deleted.
pub fn rollback_migration_journal(
    vault: &Path,
    journal_path: &Path,
    journal: &mut IdMigrationJournal,
) -> Result<(), MigrationError> {
    let (_backup_root, file_paths) = validate_migration_paths(vault, journal_path, journal)?;
    if matches!(journal.status, IdMigrationStatus::RolledBack) {
        return Ok(());
    }
    // Every note is checked before the first one is written: a refusal half way would leave a
    // journal that can be neither rolled back nor resumed.
    let mut to_restore = HashSet::new();
    for (index, (source, backup)) in file_paths.iter().enumerate() {
        let file = &journal.files[index];
        if file.status == IdMigrationFileStatus::RolledBack || is_missing(source) {
            continue;
        }
        if !backup.is_file() {
            if file.status == IdMigrationFileStatus::Pending {
                // No backup means this file has not reached a write boundary.
                continue;
            }
            return Err(MigrationError::BackupMissing(format!(
                "Migration backup is missing: {}",
                backup.display()
            )));
        }
        let original = fs::read(backup)?;
        let current = fs::read(source)?;
        if current == original {
            continue;
        }
        if migration_outputs(&original, &file.id, journal.version)?.contains(&current) {
            to_restore.insert(index);
        } else if journal.status == IdMigrationStatus::Completed {
            return Err(MigrationError::NoteChanged(format!(
                "Refusing to roll back a note changed after migration: {}",
                file.path
            )));
        }
    }
    for (index, (source, backup)) in file_paths.iter().enumerate() {
        if journal.files[index].status == IdMigrationFileStatus::RolledBack {
            continue;
        }
        if to_restore.contains(&index) {
            let _text_write = crate::paths::hold_text_write(vault)?;
            // Read again: the checks of a large vault take a while.
            let original = fs::read(backup)?;
            let current = fs::read(source)?;
            let file = &journal.files[index];
            if migration_outputs(&original, &file.id, journal.version)?.contains(&current) {
                match crate::atomic_fs::replace_bytes(vault, source, &current, &original) {
                    // Edited in this instant: it keeps its text, as any other edited note.
                    Ok(()) | Err(crate::atomic_fs::ReplaceError::Changed) => {}
                    Err(error) => return Err(String::from(error).into()),
                }
            }
        }
        journal.files[index].status = IdMigrationFileStatus::RolledBack;
        write_migration_journal(journal_path, journal)?;
    }
    journal.status = IdMigrationStatus::RolledBack;
    write_migration_journal(journal_path, journal)
}

pub fn preflight_vault(vault: &Path) -> Result<VaultPreflight, MigrationError> {
    if !vault.is_dir() {
        return Err(MigrationError::NotAVault(format!(
            "Not a directory: {}",
            path_string(vault)
        )));
    }
    let mut report = VaultPreflight {
        notes: 0,
        attachments: 0,
        malformed_frontmatter: Vec::new(),
        user_managed_ids: Vec::new(),
        duplicate_ids: Vec::new(),
        planned_id_writes: Vec::new(),
        unfinished_migrations: unfinished_id_migrations(vault)?,
        unreadable_notes: Vec::new(),
    };
    let mut ids = HashMap::<String, String>::new();
    let mut planned = Vec::new();

    for entry in WalkDir::new(vault)
        .into_iter()
        .filter_entry(should_descend)
        .filter_map(Result::ok)
    {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        if !is_markdown(path) || file_name(path) == "Metadata.md" {
            report.attachments += 1;
            continue;
        }
        let rel_path = path
            .strip_prefix(vault)
            .map(normalize_rel_path)
            .map_err(|e| e.to_string())?;
        report.notes += 1;
        let Ok(content) = fs::read_to_string(path) else {
            report.unreadable_notes.push(rel_path);
            continue;
        };
        let parsed = frontmatter::parse_markdown(&content);
        if parsed.has_frontmatter && !parsed.yaml_is_map {
            report.malformed_frontmatter.push(rel_path);
            continue;
        }
        if parsed.identity_error.is_some() {
            report.user_managed_ids.push(rel_path);
            continue;
        }
        if let Some(id) = parsed.note_id() {
            if let Some(first_path) = ids.insert(id.to_string(), rel_path.clone()) {
                report
                    .duplicate_ids
                    .push(format!("{id}: {first_path}, {rel_path}"));
            }
        }
        if parsed.id.is_none() && is_migratable_path(vault, &rel_path) {
            if frontmatter::body_with_id(&content, &Ulid::generate().to_string()).is_ok() {
                planned.push(rel_path);
            } else {
                report.malformed_frontmatter.push(rel_path);
            }
        }
    }
    report.planned_id_writes = planned;
    report.planned_id_writes.sort();
    Ok(report)
}

pub fn recover_id_migration(
    vault: &Path,
    journal_path: &str,
    action: IdMigrationRecoveryAction,
) -> Result<IdMigrationRecovery, MigrationError> {
    recover_id_migration_with_progress(vault, journal_path, action, &mut |_, _| {})
}

pub fn recover_id_migration_with_progress(
    vault: &Path,
    journal_path: &str,
    action: IdMigrationRecoveryAction,
    progress: MigrationProgress,
) -> Result<IdMigrationRecovery, MigrationError> {
    let journal_path = checked_journal_path(vault, journal_path)?;
    let Some(mut journal) = read_migration_journal(&journal_path)? else {
        return Err(MigrationError::NotRecoverable(
            "This migration was already completed and needs no recovery".into(),
        ));
    };
    validate_migration_paths(vault, &journal_path, &journal)?;
    match action {
        IdMigrationRecoveryAction::InspectOnly => {}
        IdMigrationRecoveryAction::Resume => {
            apply_migration_journal(vault, &journal_path, &mut journal, progress)?
        }
        IdMigrationRecoveryAction::Rollback => {
            rollback_migration_journal(vault, &journal_path, &mut journal)?
        }
    }
    Ok(recovery_from_journal(&journal_path, &journal))
}

/// Opening one note: the same identity migration, limited to that note (CORE-04).
///
/// Files that appear after the vault was activated get their `amby-id` from the watcher and the
/// index, so the full pass that used to run here on every open is not needed to find them. A note
/// with nothing to migrate (it has an `amby-id`, or its header cannot take one) costs one read. A
/// note without an `amby-id` gets a generated one, with the same journal and backup as the full
/// pass. A generic `id`, a ULID included, belongs to the user or another app: it is neither read
/// nor copied (CORE-05), so such a note needs no walk of the vault.
pub fn apply_note_id_migration(vault: &Path, rel_path: &str) -> Result<(), MigrationError> {
    if let Some(recovery) = unfinished_id_migrations(vault)?.first() {
        return Err(MigrationError::Unfinished(recovery.journal_path.clone()));
    }
    let Ok(content) = fs::read_to_string(abs_from_rel(vault, rel_path)) else {
        return Ok(());
    };
    let parsed = frontmatter::parse_markdown(&content);
    if (parsed.has_frontmatter && !parsed.yaml_is_map)
        || parsed.identity_error.is_some()
        || parsed.id.is_some()
    {
        return Ok(());
    }
    if frontmatter::body_with_id(&content, &Ulid::generate().to_string()).is_err()
        || !is_migratable_path(vault, rel_path)
    {
        return Ok(());
    }
    apply_planned_id_writes(vault, &[rel_path.to_string()], &mut |_, _| {})?;
    Ok(())
}

pub fn apply_id_migration(vault: &Path) -> Result<IdMigrationResult, MigrationError> {
    apply_id_migration_with_progress(vault, &mut |_, _| {})
}

pub fn apply_id_migration_with_progress(
    vault: &Path,
    progress: MigrationProgress,
) -> Result<IdMigrationResult, MigrationError> {
    // The preflight lists unfinished migrations as well; the journals are scanned once.
    let preflight = preflight_vault(vault)?;
    if let Some(recovery) = preflight.unfinished_migrations.first() {
        return Err(MigrationError::Unfinished(recovery.journal_path.clone()));
    }
    if preflight.planned_id_writes.is_empty() {
        // Nothing to write: no journal and no backup. This runs before every note is
        // opened, and a journal per call made each later call read all of them.
        return Ok(IdMigrationResult {
            backup_path: String::new(),
            journal_path: String::new(),
            modified_paths: Vec::new(),
            status: IdMigrationStatus::Completed,
        });
    }
    apply_planned_id_writes(vault, &preflight.planned_id_writes, progress)
}

/// Journal, back up and write the planned `amby-id` assignments (vault-relative paths).
fn apply_planned_id_writes(
    vault: &Path,
    planned: &[String],
    progress: MigrationProgress,
) -> Result<IdMigrationResult, MigrationError> {
    let stamp = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_millis();
    let backup_relative = format!(".amby/backups/id-migration-{stamp}-{}", Ulid::generate());
    let journal_path = crate::paths::confine_rel_no_symlinks(
        vault,
        &format!(
            ".amby/migrations/id-migration-{stamp}-{}.json",
            Ulid::generate()
        ),
    )?;
    let mut journal = IdMigrationJournal {
        version: ID_MIGRATION_VERSION,
        kind: ID_MIGRATION_KIND.to_string(),
        created_at_ms: stamp,
        backup_path: backup_relative.clone(),
        status: IdMigrationStatus::Planned,
        files: planned
            .iter()
            .map(|path| IdMigrationFile {
                path: path.clone(),
                backup_path: path.clone(),
                id: Ulid::generate().to_string(),
                status: IdMigrationFileStatus::Pending,
            })
            .collect(),
    };
    write_migration_journal(&journal_path, &journal)?;
    apply_migration_journal(vault, &journal_path, &mut journal, progress)?;
    Ok(IdMigrationResult {
        backup_path: path_string(&abs_from_rel(vault, &backup_relative)),
        journal_path: path_string(&journal_path),
        modified_paths: journal.files.iter().map(|file| file.path.clone()).collect(),
        status: journal.status,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_vault(name: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock")
            .as_nanos();
        let vault = std::env::temp_dir().join(format!("amby-migration-{name}-{stamp}"));
        fs::create_dir_all(&vault).expect("create test vault");
        vault
    }

    fn pending_journal(
        backup_path: &str,
        source_path: &str,
        backup_file: &str,
    ) -> IdMigrationJournal {
        IdMigrationJournal {
            version: ID_MIGRATION_VERSION,
            kind: ID_MIGRATION_KIND.to_string(),
            created_at_ms: 1,
            backup_path: backup_path.to_string(),
            status: IdMigrationStatus::Planned,
            files: vec![IdMigrationFile {
                path: source_path.to_string(),
                backup_path: backup_file.to_string(),
                id: Ulid::generate().to_string(),
                status: IdMigrationFileStatus::Pending,
            }],
        }
    }

    #[test]
    fn traversal_is_rejected_before_resume_updates_journal_or_source() {
        let vault = temp_vault("traversal");
        let outside = vault
            .parent()
            .expect("temporary parent")
            .join(format!("amby-migration-outside-{}", Ulid::generate()));
        fs::create_dir_all(&outside).expect("create outside fixture");
        let note = vault.join("Note.md");
        let original = b"# original\n";
        fs::write(&note, original).expect("write source fixture");
        let outside_file = outside.join("Note.md");
        fs::write(&outside_file, b"outside\n").expect("write outside fixture");

        let journal_path = migration_directory(&vault).join("unsafe.json");
        let journal = pending_journal("../outside", "Note.md", "Note.md");
        write_migration_journal(&journal_path, &journal).expect("write journal");
        let before = fs::read(&journal_path).expect("read journal");

        let result = recover_id_migration(
            &vault,
            &path_string(&journal_path),
            IdMigrationRecoveryAction::Resume,
        );

        assert!(result.is_err());
        assert_eq!(fs::read(&journal_path).unwrap(), before);
        assert_eq!(fs::read(&note).unwrap(), original);
        assert_eq!(fs::read(&outside_file).unwrap(), b"outside\n");
        fs::remove_dir_all(&vault).expect("remove test vault");
        fs::remove_dir_all(outside).expect("remove outside fixture");
    }

    #[cfg(unix)]
    #[test]
    fn symlinked_source_is_rejected_before_rollback_writes() {
        use std::os::unix::fs::symlink;

        let vault = temp_vault("symlink");
        let outside = vault.parent().expect("temporary parent").join(format!(
            "amby-migration-symlink-outside-{}",
            Ulid::generate()
        ));
        fs::create_dir_all(&outside).expect("create outside fixture");
        fs::write(outside.join("Note.md"), b"outside\n").expect("write outside note");
        symlink(&outside, vault.join("linked")).expect("create source symlink");

        let journal_path = migration_directory(&vault).join("unsafe.json");
        let journal = pending_journal(".amby/backups/rollback", "linked/Note.md", "Note.md");
        write_migration_journal(&journal_path, &journal).expect("write journal");
        let before = fs::read(&journal_path).expect("read journal");

        let result = recover_id_migration(
            &vault,
            &path_string(&journal_path),
            IdMigrationRecoveryAction::Rollback,
        );

        assert!(result.is_err());
        assert_eq!(fs::read(&journal_path).unwrap(), before);
        assert_eq!(fs::read(outside.join("Note.md")).unwrap(), b"outside\n");
        fs::remove_dir_all(&vault).expect("remove test vault");
        fs::remove_dir_all(outside).expect("remove outside fixture");
    }

    #[test]
    fn all_paths_are_checked_before_the_first_note_or_journal_is_modified() {
        for bad in [
            "../Outside.md",
            "/Outside.md",
            "C:\\Outside.md",
            ".amby/hidden.md",
            "dir/../../Outside.md",
        ] {
            let vault = temp_vault("all-paths");
            fs::write(vault.join("Note.md"), b"original\n").unwrap();
            let mut journal = pending_journal(".amby/backups/check", "Note.md", "Note.md");
            let mut invalid = journal.files[0].clone();
            invalid.path = bad.into();
            invalid.backup_path = "Other.md".into();
            journal.files.push(invalid);
            let path = migration_directory(&vault).join("check.json");
            write_migration_journal(&path, &journal).unwrap();
            let before = fs::read(&path).unwrap();
            assert!(
                apply_migration_journal(&vault, &path, &mut journal, &mut |_, _| {}).is_err(),
                "{bad}"
            );
            assert!(
                rollback_migration_journal(&vault, &path, &mut journal).is_err(),
                "{bad}"
            );
            assert_eq!(fs::read(&path).unwrap(), before);
            assert_eq!(fs::read(vault.join("Note.md")).unwrap(), b"original\n");
            assert!(!vault.join(".amby/backups/check").exists());
            fs::remove_dir_all(vault).unwrap();
        }
    }

    #[test]
    fn backup_paths_and_duplicate_targets_are_rejected_before_writing() {
        for bad in [
            "../Outside.md",
            "/Outside.md",
            "C:\\Outside.md",
            "a/./Note.md",
            "a//Note.md",
        ] {
            let vault = temp_vault("backup-path");
            fs::write(vault.join("Note.md"), b"original\n").unwrap();
            let mut journal = pending_journal(".amby/backups/check", "Note.md", bad);
            let path = migration_directory(&vault).join("check.json");
            write_migration_journal(&path, &journal).unwrap();
            let before = fs::read(&path).unwrap();
            assert!(
                apply_migration_journal(&vault, &path, &mut journal, &mut |_, _| {}).is_err(),
                "{bad}"
            );
            assert_eq!(fs::read(&path).unwrap(), before);
            journal.files[0].backup_path = "Note.md".into();
            journal.files.push(journal.files[0].clone());
            assert!(apply_migration_journal(&vault, &path, &mut journal, &mut |_, _| {}).is_err());
            assert_eq!(fs::read(vault.join("Note.md")).unwrap(), b"original\n");
            fs::remove_dir_all(vault).unwrap();
        }
    }

    #[cfg(unix)]
    #[test]
    fn journal_and_backup_symlinks_are_rejected_even_inside_the_vault() {
        use std::os::unix::fs::symlink;
        let vault = temp_vault("journal-link");
        fs::write(vault.join("Note.md"), b"original\n").unwrap();
        let journal = pending_journal(".amby/backups/check", "Note.md", "Note.md");
        let path = migration_directory(&vault).join("check.json");
        write_migration_journal(&path, &journal).unwrap();
        let alias = migration_directory(&vault).join("alias.json");
        symlink(&path, &alias).unwrap();
        assert!(recover_id_migration(
            &vault,
            &path_string(&alias),
            IdMigrationRecoveryAction::Resume
        )
        .is_err());
        fs::create_dir_all(vault.join(".amby/backups")).unwrap();
        symlink(&vault, vault.join(".amby/backups/check")).unwrap();
        assert!(recover_id_migration(
            &vault,
            &path_string(&path),
            IdMigrationRecoveryAction::Rollback
        )
        .is_err());
        assert_eq!(fs::read(vault.join("Note.md")).unwrap(), b"original\n");
        fs::remove_dir_all(vault).unwrap();
    }

    /// `count` notes with a planned journal; every third one is a CRLF file with a BOM.
    fn planned_vault(name: &str, count: usize) -> (PathBuf, PathBuf, IdMigrationJournal) {
        let vault = temp_vault(name);
        let mut journal = pending_journal(".amby/backups/group", "unused.md", "unused.md");
        journal.files.clear();
        for index in 0..count {
            let path = format!("Folder {}/Note {index:04}.md", index % 7);
            fs::create_dir_all(vault.join(&path).parent().unwrap()).unwrap();
            let text = if index % 3 == 0 {
                format!("\u{feff}# Note {index}\r\n\r\nText\r\n")
            } else {
                format!("# Note {index}\n\nText\n")
            };
            fs::write(vault.join(&path), text).unwrap();
            journal.files.push(IdMigrationFile {
                path: path.clone(),
                backup_path: path,
                id: Ulid::generate().to_string(),
                status: IdMigrationFileStatus::Pending,
            });
        }
        let journal_path = migration_directory(&vault).join("group.json");
        write_migration_journal(&journal_path, &journal).unwrap();
        (vault, journal_path, journal)
    }

    fn sources(vault: &Path, journal: &IdMigrationJournal) -> Vec<Vec<u8>> {
        let read = |file: &IdMigrationFile| fs::read(vault.join(&file.path)).unwrap();
        journal.files.iter().map(read).collect()
    }

    fn migrated(journal: &IdMigrationJournal, originals: &[Vec<u8>]) -> Vec<Vec<u8>> {
        let pairs = journal.files.iter().zip(originals);
        pairs
            .map(|(file, original)| migration_outputs(original, &file.id, 2).unwrap().remove(0))
            .collect()
    }

    #[test]
    fn a_large_migration_writes_the_journal_per_group_and_reports_progress() {
        let count = MIGRATION_GROUP * 3 + 5;
        let (vault, journal_path, mut journal) = planned_vault("groups", count);
        let originals = sources(&vault, &journal);
        let expected = migrated(&journal, &originals);
        crate::atomic_fs::inject_nth_atomic_write_failure(0, false);
        let mut seen = Vec::new();
        apply_migration_journal(&vault, &journal_path, &mut journal, &mut |done, total| {
            seen.push((done, total));
        })
        .unwrap();
        // Two journal writes for each of the four groups, one at the start and one at the end.
        assert_eq!(crate::atomic_fs::clear_atomic_write_failure(), 10);
        assert_eq!(
            seen,
            [0, 1, 2, 3, 4].map(|group| ((group * MIGRATION_GROUP).min(count), count))
        );
        assert_eq!(sources(&vault, &journal), expected);
        let backups = vault.join(&journal.backup_path);
        for (file, original) in journal.files.iter().zip(&originals) {
            assert_eq!(
                &fs::read(backups.join(&file.backup_path)).unwrap(),
                original
            );
        }
        let stored = read_migration_journal(&journal_path).unwrap().unwrap();
        assert_eq!(stored.status, IdMigrationStatus::Completed);
        assert!(stored
            .files
            .iter()
            .all(|file| file.status == IdMigrationFileStatus::Applied));

        rollback_migration_journal(&vault, &journal_path, &mut journal).unwrap();
        assert_eq!(sources(&vault, &journal), originals);
        fs::remove_dir_all(vault).unwrap();
    }

    /// Every state a stop inside a group can leave: the files are ahead of the journal.
    fn stop_inside_a_group(name: &str) -> (PathBuf, PathBuf, IdMigrationJournal, Vec<Vec<u8>>) {
        let (vault, journal_path, mut journal) = planned_vault(name, MIGRATION_GROUP + 6);
        let originals = sources(&vault, &journal);
        let expected = migrated(&journal, &originals);
        journal.status = IdMigrationStatus::InProgress;
        for (index, file) in journal.files.iter_mut().enumerate() {
            let backup = vault.join(".amby/backups/group").join(&file.backup_path);
            let back_up = || {
                fs::create_dir_all(backup.parent().unwrap()).unwrap();
                fs::write(&backup, &originals[index]).unwrap();
            };
            match index % 4 {
                _ if index >= MIGRATION_GROUP => {}
                0 => back_up(),
                1 => {
                    back_up();
                    file.status = IdMigrationFileStatus::BackupCreated;
                }
                2 => {
                    back_up();
                    file.status = IdMigrationFileStatus::BackupCreated;
                    fs::write(vault.join(&file.path), &expected[index]).unwrap();
                }
                _ => {}
            }
        }
        write_migration_journal(&journal_path, &journal).unwrap();
        (vault, journal_path, journal, originals)
    }

    #[test]
    fn a_stop_inside_a_group_resumes_to_the_planned_result() {
        let (vault, journal_path, mut journal, originals) = stop_inside_a_group("group-resume");
        apply_migration_journal(&vault, &journal_path, &mut journal, &mut |_, _| {}).unwrap();
        assert_eq!(sources(&vault, &journal), migrated(&journal, &originals));
        assert_eq!(journal.status, IdMigrationStatus::Completed);
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn a_stop_inside_a_group_rolls_back_to_the_original_bytes() {
        let (vault, journal_path, mut journal, originals) = stop_inside_a_group("group-rollback");
        rollback_migration_journal(&vault, &journal_path, &mut journal).unwrap();
        assert_eq!(sources(&vault, &journal), originals);
        assert_eq!(journal.status, IdMigrationStatus::RolledBack);
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn a_note_edited_after_its_backup_stops_the_migration_and_keeps_the_edit() {
        let (vault, journal_path, mut journal, originals) = stop_inside_a_group("group-edited");
        let edited = vault.join(&journal.files[1].path);
        fs::write(&edited, "# Edited meanwhile\n").unwrap();
        let error = apply_migration_journal(&vault, &journal_path, &mut journal, &mut |_, _| {})
            .unwrap_err();
        assert!(matches!(error, MigrationError::NoteChanged(_)), "{error}");
        assert_eq!(fs::read(&edited).unwrap(), b"# Edited meanwhile\n");

        let mut stored = read_migration_journal(&journal_path).unwrap().unwrap();
        assert_eq!(stored.status, IdMigrationStatus::InProgress);
        assert_eq!(stored.files[1].status, IdMigrationFileStatus::BackupCreated);
        assert_eq!(stored.files[0].status, IdMigrationFileStatus::Applied);
        // The next group is not started.
        let last = stored.files.last().unwrap();
        assert_eq!(last.status, IdMigrationFileStatus::Pending);
        assert_eq!(
            &fs::read(vault.join(&last.path)).unwrap(),
            originals.last().unwrap()
        );

        fs::write(&edited, &originals[1]).unwrap();
        apply_migration_journal(&vault, &journal_path, &mut stored, &mut |_, _| {}).unwrap();
        assert_eq!(sources(&vault, &stored), migrated(&stored, &originals));
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn a_note_edited_after_it_got_its_id_is_done_and_keeps_the_edit() {
        let (vault, journal_path, mut journal, _) = stop_inside_a_group("group-edited-id");
        // Written before the stop, not recorded yet, then edited in another application.
        let edited = vault.join(&journal.files[2].path);
        let mut text = fs::read_to_string(&edited).unwrap();
        text.push_str("Added elsewhere\n");
        fs::write(&edited, &text).unwrap();
        apply_migration_journal(&vault, &journal_path, &mut journal, &mut |_, _| {}).unwrap();
        assert_eq!(journal.status, IdMigrationStatus::Completed);
        assert_eq!(fs::read_to_string(&edited).unwrap(), text);
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn a_rollback_after_a_stop_leaves_edited_notes_as_they_are() {
        let (vault, journal_path, mut journal, originals) = stop_inside_a_group("rollback-edited");
        // One had only its backup, the other already had its ID.
        let (plain, with_id) = (1, 2);
        let mut texts = Vec::new();
        for index in [plain, with_id] {
            let path = vault.join(&journal.files[index].path);
            let text = fs::read_to_string(&path).unwrap() + "Added elsewhere\n";
            fs::write(&path, &text).unwrap();
            texts.push(text.into_bytes());
        }
        rollback_migration_journal(&vault, &journal_path, &mut journal).unwrap();
        assert_eq!(journal.status, IdMigrationStatus::RolledBack);
        let mut expected = originals;
        expected[with_id] = texts.pop().unwrap();
        expected[plain] = texts.pop().unwrap();
        assert_eq!(sources(&vault, &journal), expected);
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn a_note_saved_in_the_last_instant_is_kept_by_the_migration_and_by_its_rollback() {
        for rollback in [false, true] {
            // One note is written on this thread, where the hook is.
            let (vault, journal_path, mut journal) = planned_vault("last-instant", 1);
            if rollback {
                apply_migration_journal(&vault, &journal_path, &mut journal, &mut |_, _| {})
                    .unwrap();
            }
            let note = vault.canonicalize().unwrap().join(&journal.files[0].path);
            let mut saved = fs::read(&note).unwrap();
            saved.extend_from_slice(b"Saved in the last instant\r\n");
            let (target, bytes) = (note.clone(), saved.clone());
            crate::atomic_fs::before_replacing(&note, move || fs::write(target, bytes).unwrap());
            if rollback {
                rollback_migration_journal(&vault, &journal_path, &mut journal).unwrap();
                assert_eq!(journal.status, IdMigrationStatus::RolledBack);
            } else {
                let error =
                    apply_migration_journal(&vault, &journal_path, &mut journal, &mut |_, _| {})
                        .unwrap_err();
                assert!(matches!(error, MigrationError::NoteChanged(_)), "{error}");
                assert_eq!(
                    journal.files[0].status,
                    IdMigrationFileStatus::BackupCreated
                );
            }
            assert_eq!(fs::read(&note).unwrap(), saved, "rollback: {rollback}");
            fs::remove_dir_all(vault).unwrap();
        }
    }

    #[test]
    fn a_migration_and_its_rollback_wait_for_a_writer_with_the_text_lock() {
        for rollback in [false, true] {
            // Several notes, so the writes run on other threads than the one with the lock.
            let (vault, journal_path, mut journal) = planned_vault("text-lock", 20);
            if rollback {
                apply_migration_journal(&vault, &journal_path, &mut journal, &mut |_, _| {})
                    .unwrap();
            }
            let note = vault.join(&journal.files[7].path);
            let mut saved = fs::read(&note).unwrap();
            saved.extend_from_slice(b"Appended under the lock\n");
            let (locked, wait) = std::sync::mpsc::channel();
            let before = sources(&vault, &journal);
            let paths: Vec<_> = journal.files.iter().map(|f| vault.join(&f.path)).collect();
            std::thread::scope(|scope| {
                scope.spawn(|| {
                    let _lock = crate::paths::lock_text_write(&vault).unwrap();
                    locked.send(()).unwrap();
                    std::thread::sleep(std::time::Duration::from_millis(400));
                    let now: Vec<_> = paths.iter().map(|path| fs::read(path).unwrap()).collect();
                    assert_eq!(now, before, "written behind the lock");
                    fs::write(&note, &saved).unwrap();
                });
                wait.recv().unwrap();
                if rollback {
                    rollback_migration_journal(&vault, &journal_path, &mut journal).unwrap();
                } else {
                    apply_migration_journal(&vault, &journal_path, &mut journal, &mut |_, _| {})
                        .unwrap();
                }
            });
            let text = fs::read_to_string(&note).unwrap();
            assert!(text.ends_with("Appended under the lock\n"), "{text}");
            assert!(text.contains(&journal.files[7].id));
            fs::remove_dir_all(vault).unwrap();
        }
    }

    #[test]
    fn a_finished_migration_is_rolled_back_whole_or_not_at_all() {
        let (vault, journal_path, mut journal) = planned_vault("rollback-whole", 5);
        apply_migration_journal(&vault, &journal_path, &mut journal, &mut |_, _| {}).unwrap();
        fs::write(vault.join(&journal.files[4].path), "# Edited\n").unwrap();
        let before = sources(&vault, &journal);
        let stored = fs::read(&journal_path).unwrap();
        let error = rollback_migration_journal(&vault, &journal_path, &mut journal).unwrap_err();
        assert!(matches!(error, MigrationError::NoteChanged(_)), "{error}");
        assert_eq!(sources(&vault, &journal), before);
        assert_eq!(fs::read(&journal_path).unwrap(), stored);
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn a_note_deleted_after_a_stop_blocks_neither_resume_nor_rollback() {
        for rollback in [false, true] {
            let (vault, journal_path, mut journal, _) = stop_inside_a_group("group-deleted");
            let deleted: Vec<_> = journal.files[..4]
                .iter()
                .map(|file| vault.join(&file.path))
                .collect();
            for path in &deleted {
                fs::remove_file(path).unwrap();
            }
            if rollback {
                rollback_migration_journal(&vault, &journal_path, &mut journal).unwrap();
            } else {
                apply_migration_journal(&vault, &journal_path, &mut journal, &mut |_, _| {})
                    .unwrap();
            }
            assert!(deleted.iter().all(|path| !path.exists()));
            assert!(unfinished_id_migrations(&vault).unwrap().is_empty());
            fs::remove_dir_all(vault).unwrap();
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_note_the_journal_cannot_name_is_left_out_and_does_not_block_the_vault() {
        let vault = temp_vault("unusable-names");
        let outside = temp_vault("unusable-names-outside");
        fs::write(outside.join("Linked.md"), "# linked\n").unwrap();
        std::os::unix::fs::symlink(outside.join("Linked.md"), vault.join("Linked.md")).unwrap();
        fs::write(vault.join("At 10:30.md"), "# time\n").unwrap();
        fs::write(vault.join("Plain.md"), "# plain\n").unwrap();

        let result = apply_id_migration(&vault).unwrap();
        assert_eq!(result.modified_paths, ["Plain.md"]);
        apply_note_id_migration(&vault, "At 10:30.md").unwrap();
        apply_note_id_migration(&vault, "Linked.md").unwrap();
        assert!(unfinished_id_migrations(&vault).unwrap().is_empty());
        assert_eq!(fs::read(vault.join("At 10:30.md")).unwrap(), b"# time\n");
        assert_eq!(fs::read(outside.join("Linked.md")).unwrap(), b"# linked\n");
        fs::remove_dir_all(vault).unwrap();
        fs::remove_dir_all(outside).unwrap();
    }

    #[test]
    fn a_journal_that_could_never_start_does_not_block_the_vault() {
        let vault = temp_vault("never-started");
        fs::write(vault.join("At 10:30.md"), "# time\n").unwrap();
        let mut journal = pending_journal(".amby/backups/x", "At 10:30.md", "At 10:30.md");
        let path = migration_directory(&vault).join("never.json");
        write_migration_journal(&path, &journal).unwrap();
        assert!(unfinished_id_migrations(&vault).unwrap().is_empty());
        // Once something may have been written, it has to be recovered.
        journal.status = IdMigrationStatus::InProgress;
        write_migration_journal(&path, &journal).unwrap();
        assert_eq!(unfinished_id_migrations(&vault).unwrap().len(), 1);
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn valid_journal_still_applies_and_rolls_back() {
        let vault = temp_vault("valid");
        let note = vault.join("Note.md");
        let original = b"# original\n";
        fs::write(&note, original).expect("write source fixture");
        let journal_path = migration_directory(&vault).join("valid.json");
        let mut journal = pending_journal(".amby/backups/valid", "Note.md", "Note.md");
        write_migration_journal(&journal_path, &journal).expect("write journal");

        apply_migration_journal(&vault, &journal_path, &mut journal, &mut |_, _| {})
            .expect("apply migration");
        assert_ne!(fs::read(&note).unwrap(), original);
        rollback_migration_journal(&vault, &journal_path, &mut journal)
            .expect("rollback migration");
        assert_eq!(fs::read(&note).unwrap(), original);
        fs::remove_dir_all(vault).expect("remove test vault");
    }

    #[test]
    fn opening_a_note_gives_only_that_note_an_id_and_leaves_the_rest_unread() {
        let vault = temp_vault("single-note");
        for index in 0..5 {
            fs::write(vault.join(format!("Other{index}.md")), "# other\n").unwrap();
        }
        fs::write(vault.join("Opened.md"), "# opened\n").unwrap();

        apply_note_id_migration(&vault, "Opened.md").unwrap();

        let opened = fs::read_to_string(vault.join("Opened.md")).unwrap();
        assert!(opened.starts_with("---\namby-id: "), "{opened}");
        for index in 0..5 {
            assert_eq!(
                fs::read_to_string(vault.join(format!("Other{index}.md"))).unwrap(),
                "# other\n"
            );
        }
        // One journal and one backup, for one file.
        let journal = fs::read_dir(migration_directory(&vault))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        let journal: IdMigrationJournal =
            serde_json::from_slice(&fs::read(journal).unwrap()).unwrap();
        assert_eq!(journal.files.len(), 1);
        assert_eq!(journal.files[0].path, "Opened.md");
        assert!(matches!(journal.status, IdMigrationStatus::Completed));
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn opening_a_note_with_an_id_or_an_unusable_header_writes_nothing() {
        let vault = temp_vault("single-note-noop");
        let id = Ulid::generate().to_string();
        let with_id = format!("---\namby-id: {id}\n---\nBody\n");
        fs::write(vault.join("WithId.md"), &with_id).unwrap();
        fs::write(vault.join("Managed.md"), "---\namby-id: nope\n---\nBody\n").unwrap();
        fs::write(vault.join("Plain.md"), "# plain\n").unwrap();

        apply_note_id_migration(&vault, "WithId.md").unwrap();
        apply_note_id_migration(&vault, "Managed.md").unwrap();
        apply_note_id_migration(&vault, "Missing.md").unwrap();

        assert_eq!(
            fs::read_to_string(vault.join("WithId.md")).unwrap(),
            with_id
        );
        assert_eq!(
            fs::read_to_string(vault.join("Managed.md")).unwrap(),
            "---\namby-id: nope\n---\nBody\n"
        );
        assert_eq!(
            fs::read_to_string(vault.join("Plain.md")).unwrap(),
            "# plain\n"
        );
        assert!(!vault.join(".amby/backups").exists());
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn opening_a_note_with_a_foreign_id_gives_it_a_new_amby_id_and_keeps_the_id_line() {
        let vault = temp_vault("single-note-foreign-id");
        let foreign = Ulid::generate().to_string();
        let note = format!("---\nid: {foreign}\n---\nBody\n");
        fs::write(vault.join("A.md"), &note).unwrap();
        // The same value in a second note is no duplicate: neither note owns it.
        fs::write(vault.join("B.md"), &note).unwrap();
        apply_note_id_migration(&vault, "A.md").unwrap();
        let migrated = fs::read_to_string(vault.join("A.md")).unwrap();
        let assigned = frontmatter::parse_markdown(&migrated).id.unwrap();
        assert_ne!(assigned, foreign);
        assert_eq!(
            migrated,
            format!("---\namby-id: {assigned}\nid: {foreign}\n---\nBody\n")
        );
        assert_eq!(fs::read_to_string(vault.join("B.md")).unwrap(), note);
        fs::remove_dir_all(vault).unwrap();
    }
}
