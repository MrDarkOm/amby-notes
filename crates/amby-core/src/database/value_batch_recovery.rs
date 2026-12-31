//! Recovery journal for database value batches.
//!
//! `apply_value_batch` publishes an `inProgress` journal and raw backups before
//! it touches a note, so an interrupted batch can be rolled back at vault
//! activation. Every step that creates that recovery point must succeed before
//! the first source byte changes; only the final bookkeeping may degrade to a
//! warning, and it never deletes the backups.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::failure::{FailureReason, Refusal, ValueRefusal};
use super::format::raw_revision;
use super::mutations::{json_bytes, DatabaseValueBatchResult};
use super::recovery_scope::{BlockedDatabaseScope, PendingJournalSummary};
use crate::durable::valid_operation_id;
use crate::frontmatter;

/// One note the batch is about to write: path, new bytes, old bytes, note ID.
pub(super) type PlannedValueWrite = (PathBuf, Vec<u8>, Vec<u8>, String);

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct BatchRecoveryStep {
    pub(super) record_path: String,
    pub(super) backup_path: String,
    pub(super) original_revision: String,
    pub(super) target_revision: String,
    pub(super) status: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct BatchRecoveryJournal {
    pub(super) format: String,
    pub(super) format_version: u64,
    pub(super) operation_id: String,
    pub(super) database_id: String,
    pub(super) request_revision: String,
    pub(super) status: String,
    pub(super) steps: Vec<BatchRecoveryStep>,
    pub(super) result: Option<DatabaseValueBatchResult>,
}

pub(super) fn journal_bytes(journal: &BatchRecoveryJournal) -> Result<Vec<u8>, Refusal> {
    json_bytes(&serde_json::to_value(journal)?)
}

pub(super) fn read_batch_journal(path: &Path) -> Result<BatchRecoveryJournal, Refusal> {
    let journal: BatchRecoveryJournal =
        serde_json::from_slice(&fs::read(path)?).map_err(|error| {
            Refusal::new(
                FailureReason::RecoveryRequired,
                format!("Invalid database recovery journal: {error}"),
            )
        })?;
    if journal.format != "amby-database-recovery"
        || journal.format_version != 1
        || !valid_operation_id(&journal.operation_id)
        || ulid::Ulid::from_string(&journal.database_id).is_err()
        || journal.result.as_ref().is_some_and(|result| {
            result.operation_id != journal.operation_id || result.database_id != journal.database_id
        })
    {
        return Err(Refusal::new(
            FailureReason::RecoveryRequired,
            "Invalid database recovery journal header",
        ));
    }
    Ok(journal)
}

pub(super) fn write_batch_journal(
    path: &Path,
    journal: &BatchRecoveryJournal,
) -> Result<(), Refusal> {
    frontmatter::atomic_write_bytes(path, &journal_bytes(journal)?).map_err(Refusal::storage)
}

/// Rolls back every other unfinished journal for `target_database_id` that it can, each on its
/// own: one that cannot be read or rolled back stays as it is (it holds its database until
/// activation deals with it) and never keeps a healable journal pending. Unrelated databases'
/// journals are never touched here, and symlinks or directories are skipped without following.
fn recover_other_value_batches(
    vault: &Path,
    recovery_root: &Path,
    current_operation_id: &str,
    target_database_id: &str,
) {
    let Ok(entries) = fs::read_dir(recovery_root) else {
        return;
    };
    let mut paths: Vec<PathBuf> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.extension().and_then(|extension| extension.to_str()) == Some("json")
                && !crate::vault::scan::is_companion_file(path)
                && path.file_stem().and_then(|stem| stem.to_str()) != Some(current_operation_id)
        })
        .collect();
    paths.sort();
    for path in paths {
        if !fs::symlink_metadata(&path).is_ok_and(|metadata| metadata.is_file()) {
            continue;
        }
        let Ok(journal) = read_batch_journal(&path) else {
            continue;
        };
        if journal.database_id == target_database_id
            && (journal.status == "planned" || journal.status == "inProgress")
        {
            let _ = rollback_batch_journal(vault, &path, journal);
        }
    }
}

/// Outcome of startup recovery for interrupted batch operations.
#[derive(Debug, Default)]
pub struct BatchRecoveryReport {
    pub recovered: usize,
    /// Journals that could not be read or rolled back. They are moved, not
    /// deleted, to `quarantine/` beside the journals together with their
    /// backups, so the evidence survives and the vault still opens.
    pub quarantined: Vec<String>,
}

/// A completed journal only answers a repeat of its own operation ID. After this long nobody
/// repeats it, so activation removes it, like a completed workshop journal.
const COMPLETED_JOURNAL_RETENTION: std::time::Duration =
    std::time::Duration::from_secs(30 * 86_400);

/// Removes an old completed journal. One with a backup directory left beside it stays: without
/// the journal that directory would read as an interrupted batch.
fn prune_completed(path: &Path) {
    let old = fs::metadata(path)
        .and_then(|metadata| metadata.modified())
        .ok()
        .and_then(|modified| std::time::SystemTime::now().duration_since(modified).ok())
        .is_some_and(|age| age > COMPLETED_JOURNAL_RETENTION);
    if old && fs::symlink_metadata(path.with_extension("")).is_err() {
        if let Err(error) = fs::remove_file(path) {
            tracing::warn!(event = "batch_journal_prune_failed", %error);
        }
    }
}

/// Rolls back every interrupted batch. Every journal is attempted. A journal
/// that is unreadable (corrupt, newer format) or cannot be rolled back (a note
/// changed after the crash, missing backup) must neither disappear nor lock the
/// user out of the vault, so it is quarantined and reported to the caller.
pub fn recover_pending_batches(vault: &Path) -> Result<BatchRecoveryReport, Refusal> {
    let recovery_root = vault
        .join(".amby")
        .join("recovery")
        .join("database_batches");
    let entries = match fs::read_dir(&recovery_root) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(BatchRecoveryReport::default())
        }
        Err(error) => {
            return Err(Refusal::new(
                FailureReason::RecoveryRequired,
                format!("Cannot read database batch recovery: {error}"),
            ))
        }
    };
    let mut paths = Vec::new();
    for entry in entries {
        let path = entry
            .map_err(|error| {
                Refusal::storage(format!("Cannot read database batch recovery: {error}"))
            })?
            .path();
        // Match `pending_summary`: inspect every `*.json` entry, including symlinks
        // (valid or broken) and `*.json/` directories, so activation never leaves a
        // permanent all-databases lockout behind.
        if path.extension().and_then(|extension| extension.to_str()) == Some("json")
            && !crate::vault::scan::is_companion_file(&path)
        {
            paths.push(path);
        }
    }
    paths.sort();
    let mut report = BatchRecoveryReport::default();
    for path in paths {
        let name = path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
        let failure = match fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.is_file() => match read_batch_journal(&path) {
                Err(error) => Some(error.message),
                Ok(journal) if journal.status == "planned" || journal.status == "inProgress" => {
                    match rollback_batch_journal(vault, &path, journal) {
                        Ok(()) => {
                            report.recovered += 1;
                            None
                        }
                        Err(error) => Some(error.message),
                    }
                }
                Ok(journal) => {
                    if journal.status == "completed" {
                        prune_completed(&path);
                    }
                    None
                }
            },
            Ok(_) => Some("Invalid database recovery journal: not a regular file".to_owned()),
            Err(error) => Some(format!("Cannot inspect database recovery journal: {error}")),
        };
        if let Some(error) = failure {
            quarantine_batch_journal(&recovery_root, &path).map_err(|move_error| {
                move_error.context(&format!("{name}: {error}; quarantine failed"))
            })?;
            report.quarantined.push(format!("{name}: {error}"));
        }
    }
    Ok(report)
}

/// Moves a stuck journal (and its backup directory, when present) under
/// `quarantine/`. Nothing is deleted. A name collision gets a numeric suffix.
pub(super) fn quarantine_batch_journal(root: &Path, journal: &Path) -> Result<(), Refusal> {
    use crate::recovery_quarantine::{
        move_into_quarantine_with_style, QuarantineError, SuffixStyle,
    };

    let quarantine = root.join("quarantine");
    let stem = journal
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .ok_or_else(|| Refusal::storage("Journal has no name"))?;
    let backups = root.join(&stem);
    // A journal literally named `quarantine` would own the quarantine folder
    // itself; never move that directory into itself.
    let mut items = Vec::with_capacity(2);
    if backups.is_dir() && stem != "quarantine" {
        items.push(backups.as_path());
    }
    items.push(journal);
    move_into_quarantine_with_style(&quarantine, &items, SuffixStyle::DotFromOne)
        .map(|_| ())
        .map_err(|error| match error {
            QuarantineError::MissingName => Refusal::storage("Journal has no name"),
            QuarantineError::CreateDir(error) | QuarantineError::Rename(error) => error.into(),
            QuarantineError::ExhaustedNames => Refusal::storage("No free name in the quarantine"),
        })
}

/// All-or-nothing: every step is checked (record revision, backup hash) before
/// the first byte is restored, so a failure can never leave a batch half
/// reverted. Only then are the backups written back.
pub(super) fn rollback_batch_journal(
    container: &Path,
    journal_path: &Path,
    journal: BatchRecoveryJournal,
) -> Result<(), Refusal> {
    let attempted = journal.steps.len();
    rollback_attempted_steps(container, journal_path, journal, attempted)
}

/// [`rollback_batch_journal`] when the caller knows that only the first `attempted` notes can
/// have been written: the others are neither checked nor touched, whoever changed them.
fn rollback_attempted_steps(
    container: &Path,
    journal_path: &Path,
    mut journal: BatchRecoveryJournal,
    attempted: usize,
) -> Result<(), Refusal> {
    // Phase 1: read-only preflight.
    let mut restores: Vec<(usize, PathBuf, Vec<u8>)> = Vec::new();
    let mut already_original: Vec<usize> = Vec::new();
    for (index, step) in journal.steps.iter().enumerate() {
        if index >= attempted {
            already_original.push(index);
            continue;
        }
        let (record_path, backup_path) =
            recovery_step_paths(container, &journal.operation_id, step)?;
        // Deleted, or moved with the new bytes: restoring only the others would split the batch.
        if !record_path.is_file() {
            return Err(Refusal::new(
                FailureReason::RecoveryRequired,
                format!(
                    "record is missing after the batch: {}",
                    record_path.display()
                ),
            ));
        }
        let current = fs::read(&record_path)?;
        let current_revision = raw_revision(&current);
        if current_revision == step.original_revision {
            already_original.push(index);
            continue;
        }
        if current_revision != step.target_revision {
            return Err(Refusal::new(
                FailureReason::RecoveryRequired,
                format!("record changed after the batch: {}", record_path.display()),
            ));
        }
        let backup = fs::read(&backup_path)?;
        if raw_revision(&backup) != step.original_revision {
            return Err(Refusal::new(
                FailureReason::RecoveryRequired,
                format!("recovery backup is corrupt: {}", backup_path.display()),
            ));
        }
        restores.push((index, record_path, backup));
    }
    // Phase 2: write.
    for index in already_original {
        journal.steps[index].status = "rolledBack".to_owned();
    }
    for (index, record_path, backup) in restores {
        let written = fs::read(&record_path)?;
        if raw_revision(&written) != journal.steps[index].target_revision {
            return Err(Refusal::new(
                FailureReason::RecoveryRequired,
                format!("record changed after the batch: {}", record_path.display()),
            ));
        }
        crate::atomic_fs::replace_bytes(container, &record_path, &written, &backup)?;
        journal.steps[index].status = "rolledBack".to_owned();
    }
    journal.status = "rolledBack".to_owned();
    journal.result = None;
    write_batch_journal(journal_path, &journal)
}

/// Validates a step path stored in a value-batch journal and returns its canonical
/// `/`-separated relative form.
///
/// New journals always write `/`-separated relative paths via `durable::relative_string`.
/// Earlier Windows builds wrote native `\` separators; normalize those only when
/// `windows_separators` is `true` (`cfg!(windows)`), so Unix filenames containing `\`
/// are never confused with directory separators. Traversal, empty segments, `.`,
/// absolute paths, and Windows drive prefixes are always rejected.
fn validate_step_relative_path(raw: &str, windows_separators: bool) -> Result<String, Refusal> {
    let normalized = if windows_separators {
        raw.replace('\\', "/")
    } else {
        raw.to_owned()
    };
    if windows_separators
        && normalized.len() >= 2
        && normalized.as_bytes()[0].is_ascii_alphabetic()
        && normalized.as_bytes()[1] == b':'
    {
        return Err(Refusal::new(
            FailureReason::RecoveryRequired,
            "Unsafe path in value batch recovery journal",
        ));
    }
    crate::durable::relative_components(&normalized, "value batch recovery")
        .map_err(|sentence| Refusal::new(FailureReason::RecoveryRequired, sentence))?;
    Ok(normalized)
}

pub(super) fn recovery_step_paths(
    container: &Path,
    _operation_id: &str,
    step: &BatchRecoveryStep,
) -> Result<(PathBuf, PathBuf), Refusal> {
    let record_rel = validate_step_relative_path(&step.record_path, cfg!(windows))?;
    let backup_rel = validate_step_relative_path(&step.backup_path, cfg!(windows))?;
    let record_path =
        crate::paths::confine(container, &container.join(&record_rel)).map_err(Refusal::storage)?;
    let backup_path =
        crate::paths::confine(container, &container.join(&backup_rel)).map_err(Refusal::storage)?;
    Ok((record_path, backup_path))
}

/// Where value-batch journals and their per-operation backups live, relative to the vault.
const BATCH_RECOVERY_ROOT: &str = ".amby/recovery/database_batches";

/// Directory that holds value-batch journals and their per-operation backups.
fn recovery_root(vault: &Path) -> PathBuf {
    vault
        .join(".amby")
        .join("recovery")
        .join("database_batches")
}

/// Refuses an operation ID whose own journal is unfinished or unreadable. A completed or
/// rolled-back journal holds nothing that is still needed (a completed one is replayed before a
/// batch gets this far), so a retry may replace it.
pub(super) fn ensure_own_journal_settled(vault: &Path, operation_id: &str) -> Result<(), Refusal> {
    let journal_path = recovery_root(vault).join(format!("{operation_id}.json"));
    match fs::symlink_metadata(&journal_path) {
        Ok(metadata) if !metadata.is_file() => Err(Refusal::new(
            FailureReason::RecoveryRequired,
            format!(
                "Database operation {operation_id} has an unreadable recovery \
                 journal; reopen the vault to recover it before retrying"
            ),
        )),
        Ok(_) => match read_batch_journal(&journal_path) {
            Ok(existing) if existing.status == "planned" || existing.status == "inProgress" => {
                // Its backups are the only way back for that operation.
                Err(Refusal::new(
                    FailureReason::RecoveryRequired,
                    format!(
                        "Database operation {operation_id} has an unfinished recovery \
                         journal; reopen the vault to recover it before retrying"
                    ),
                ))
            }
            Ok(_) => Ok(()),
            // A journal nobody can read is evidence: publishing over it would destroy it.
            // Activation moves it into `quarantine/`; a retry waits for that.
            Err(_) => Err(Refusal::new(
                FailureReason::RecoveryRequired,
                format!(
                    "Database operation {operation_id} has an unreadable recovery \
                     journal; reopen the vault to recover it before retrying"
                ),
            )),
        },
        // No journal; an unusable recovery directory is reported where it is created.
        Err(error)
            if matches!(
                error.kind(),
                std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory
            ) =>
        {
            Ok(())
        }
        Err(error) => Err(Refusal::new(
            FailureReason::Io,
            format!("Cannot inspect the database batch recovery journal: {error}"),
        )),
    }
}

/// What the journal file at `path` holds back; a link or a folder in its place is unreadable.
pub(crate) fn journal_state(path: &Path) -> super::recovery_scope::JournalState {
    use super::recovery_scope::JournalState;
    if !fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_file()) {
        return JournalState::Unreadable;
    }
    match read_batch_journal(path) {
        Ok(journal) if matches!(journal.status.as_str(), "planned" | "inProgress") => {
            JournalState::Pending(std::collections::BTreeSet::from([journal.database_id]))
        }
        Ok(_) => JournalState::Finished,
        Err(_) => JournalState::Unreadable,
    }
}

/// The databases held read-only by value-batch journals that are unfinished (`planned` or
/// `inProgress`) or cannot be read, and the paths those journals name.
///
/// Same fail-closed rule as the Relation namespaces: a journal that cannot be read names no
/// database, so every database is blocked until activation recovers or quarantines it. A
/// quarantined, completed or rolled-back journal blocks nothing. Quarantine, not blocking, is
/// still how activation ends a journal it cannot roll back (the owner's earlier decision, so a
/// bad batch never keeps the vault closed); this summary only covers the window until then.
pub(super) fn pending_summary(vault: &Path) -> PendingJournalSummary {
    let mut summary = PendingJournalSummary::default();
    let fail_closed = |mut summary: PendingJournalSummary| {
        summary.scope = BlockedDatabaseScope::All;
        summary
    };
    let Ok(vault) = vault.canonicalize() else {
        return fail_closed(summary);
    };
    match super::recovery_scope::recovery_parent_absent_or_file(&vault) {
        Ok(true) => return summary,
        Ok(false) => {}
        Err(()) => return fail_closed(summary),
    }
    let Ok(root) =
        crate::durable::guarded_path(&vault, BATCH_RECOVERY_ROOT, "value batch recovery")
    else {
        return fail_closed(summary);
    };
    let entries = match super::recovery_scope::list_recovery_entries(&vault, &root) {
        Ok(Some(entries)) => entries,
        Ok(None) => return summary,
        Err(()) => return fail_closed(summary),
    };
    for path in entries {
        if path.extension().and_then(|extension| extension.to_str()) != Some("json") {
            continue;
        }
        // A link or a folder named like a journal cannot be interpreted: fail closed.
        if !fs::symlink_metadata(&path).is_ok_and(|metadata| metadata.is_file()) {
            return fail_closed(summary);
        }
        let Ok(journal) = read_batch_journal(&path) else {
            return fail_closed(summary);
        };
        if !matches!(journal.status.as_str(), "planned" | "inProgress") {
            continue;
        }
        // Unsafe step paths (traversal, absolute, drive prefix, or backslash on Unix)
        // cannot be scoped reliably: fail closed. Existing Windows native relative paths
        // are normalized safely only under `cfg!(windows)`.
        let mut holds_records = false;
        let container = super::mutations::find_database_container(&vault, &journal.database_id);
        for step in &journal.steps {
            let Ok(record_rel) = validate_step_relative_path(&step.record_path, cfg!(windows))
            else {
                return fail_closed(summary);
            };
            let Ok(backup_rel) = validate_step_relative_path(&step.backup_path, cfg!(windows))
            else {
                return fail_closed(summary);
            };
            let inside = container
                .as_ref()
                .is_ok_and(|container| vault.join(&record_rel).starts_with(container));
            if inside {
                holds_records = true;
            } else {
                // Undo of a two-way Relation writes a note of another database as well.
                match owning_database(&vault, &record_rel) {
                    Ok(owner) => summary.scope.extend_databases(owner),
                    Err(()) => return fail_closed(summary),
                }
            }
            summary.paths.insert(record_rel);
            summary.paths.insert(backup_rel);
        }
        // The database is held when the journal names records of it, has no steps to
        // prove otherwise, or cannot be located. A journal whose records lie elsewhere
        // endangers nothing in that database (its own files stay held above).
        if container.is_err() || holds_records || journal.steps.is_empty() {
            summary
                .scope
                .extend_databases([journal.database_id.clone()]);
        }
    }
    summary
}

/// The database whose folder holds `record`, or `None` for a note outside every database.
/// `Err` when the nearest description cannot be read, so the owner is unknown.
fn owning_database(vault: &Path, record: &str) -> Result<Option<String>, ()> {
    let mut directory = vault.join(record);
    while directory.pop() && directory.starts_with(vault) && directory != vault {
        if let Some(manifest) = super::discovery::find_manifest_path(&directory) {
            let bytes = fs::read(manifest).map_err(|_| ())?;
            let parsed = super::format::parse_manifest(&bytes).map_err(|_| ())?;
            return Ok(Some(parsed.value.database_id));
        }
    }
    Ok(None)
}

/// Best-effort roll-back of unfinished journals belonging to `target_database_id` before a
/// database write. Unrelated databases' journals are never touched here; one that cannot be
/// read or rolled back is left for activation. Only a desktop or CLI batch heals, and only
/// after read-only preflight succeeds; a scoped tool call never does.
pub(super) fn recover_stale_batches(
    vault: &Path,
    current_operation_id: &str,
    target_database_id: &str,
) {
    let root = recovery_root(vault);
    if root.is_dir() {
        recover_other_value_batches(vault, &root, current_operation_id, target_database_id);
    }
}

/// Result stored by an already completed operation, for idempotent replay.
pub(super) fn completed_result(
    vault: &Path,
    operation_id: &str,
) -> Option<DatabaseValueBatchResult> {
    let journal_path = recovery_root(vault).join(format!("{operation_id}.json"));
    let journal = read_batch_journal(&journal_path).ok()?;
    if journal.status == "completed" {
        journal.result
    } else {
        None
    }
}

/// The tool checks its own request before replay; other journals are left for activation.
pub(super) fn scoped_completed_result(
    vault: &Path,
    operation_id: &str,
    request_revision: &str,
) -> Result<Option<DatabaseValueBatchResult>, Refusal> {
    let relative = format!(".amby/recovery/database_batches/{operation_id}.json");
    let path = crate::durable::guarded_path(vault, &relative, "MCP value batch")
        .map_err(Refusal::storage)?;
    if !path.exists() {
        let backup_rel = format!(".amby/recovery/database_batches/{operation_id}");
        let backup = crate::durable::guarded_path(vault, &backup_rel, "MCP batch backup")
            .map_err(Refusal::storage)?;
        if backup.exists() {
            return Err(requires_recovery());
        }
        return Ok(None);
    }
    let journal = read_batch_journal(&path).map_err(|_| requires_recovery())?;
    if journal.request_revision != request_revision {
        return Err(Refusal::value(
            ValueRefusal::OperationIdReused,
            "MCP operation ID reused",
        ));
    }
    if journal.status != "completed" {
        return Err(requires_recovery());
    }
    Ok(Some(journal.result.ok_or_else(requires_recovery)?))
}

/// The refusal for an operation ID whose journal is unfinished or unreadable. Typed, because the
/// sentence alone would classify as a general failure and the tool code would be `unavailable`.
fn requires_recovery() -> Refusal {
    Refusal::new(
        FailureReason::RecoveryRequired,
        "A database value batch requires recovery",
    )
}

/// A published recovery point for one batch: journal plus raw backups.
pub(super) struct BatchRecovery {
    vault: PathBuf,
    journal_path: PathBuf,
    backup_dir: PathBuf,
    journal: BatchRecoveryJournal,
}

impl BatchRecovery {
    /// Creates the recovery directory, writes a backup of every note and
    /// publishes the `inProgress` journal. Any failure leaves the notes
    /// untouched and removes the partial recovery state, so the caller can
    /// abort the operation before changing a source file.
    pub(super) fn publish(
        vault: &Path,
        operation_id: &str,
        database_id: &str,
        request_revision: String,
        planned: &[PlannedValueWrite],
    ) -> Result<Self, Refusal> {
        let io = |message: String| Refusal::new(FailureReason::Io, message);
        let root = recovery_root(vault);
        fs::create_dir_all(&root).map_err(|error| {
            io(format!(
                "Cannot create database batch recovery directory: {error}"
            ))
        })?;
        let journal_path = root.join(format!("{operation_id}.json"));
        ensure_own_journal_settled(vault, operation_id)?;
        // Other interrupted batches were healed by the caller before its scope check; one that
        // is still unfinished holds its own database, not this one.

        let backup_dir = root.join(operation_id);
        let discard_partial = |backup_dir: &Path| {
            let _ = fs::remove_dir_all(backup_dir);
        };
        fs::create_dir_all(&backup_dir).map_err(|error| {
            io(format!(
                "Cannot create database batch backup directory: {error}"
            ))
        })?;

        let canonical_vault = vault
            .canonicalize()
            .map_err(|error| io(format!("Vault is not accessible: {error}")))?;
        let mut steps = Vec::new();
        for (path, post_bytes, pre_bytes, note_id) in planned {
            let backup_file = backup_dir.join(format!("{note_id}.md"));
            if let Err(error) = frontmatter::atomic_write_bytes(&backup_file, pre_bytes) {
                discard_partial(&backup_dir);
                return Err(io(format!(
                    "Cannot back up {} before the batch; nothing was changed: {error}",
                    path.display()
                )));
            }
            let record_path = confined_relative(&canonical_vault, path).inspect_err(|_| {
                discard_partial(&backup_dir);
            })?;
            let backup_path =
                confined_relative(&canonical_vault, &backup_file).inspect_err(|_| {
                    discard_partial(&backup_dir);
                })?;
            steps.push(BatchRecoveryStep {
                record_path,
                backup_path,
                original_revision: raw_revision(pre_bytes),
                target_revision: raw_revision(post_bytes),
                status: "planned".to_owned(),
            });
        }

        // A failed history snapshot must not leave a live journal for a batch
        // that never started writing notes. Preserve the existing backup-first order.
        for (path, bytes, _, _) in planned {
            if let Err(error) =
                crate::history::snapshot_before_write(vault, path, bytes, "database-value")
            {
                discard_partial(&backup_dir);
                return Err(Refusal::storage(error));
            }
        }

        let journal = BatchRecoveryJournal {
            format: "amby-database-recovery".to_owned(),
            format_version: 1,
            operation_id: operation_id.to_owned(),
            database_id: database_id.to_owned(),
            request_revision,
            status: "inProgress".to_owned(),
            steps,
            result: None,
        };
        if let Err(error) = write_batch_journal(&journal_path, &journal) {
            // A directory sync can fail after the rename has published the
            // journal. Only remove backups when we know there is no journal.
            if matches!(journal_path.try_exists(), Ok(false)) {
                discard_partial(&backup_dir);
                return Err(io(format!(
                    "Cannot publish the batch recovery journal; nothing was changed: {error}"
                )));
            }
            // The journal is there and the notes are untouched. It stays as evidence and
            // blocks its database until a later batch or activation rolls it back (a no-op).
            return Err(Refusal::new(
                FailureReason::RecoveryRequired,
                format!("Cannot publish the batch recovery journal; nothing was changed: {error}"),
            ));
        }
        Ok(Self {
            vault: vault.to_path_buf(),
            journal_path,
            backup_dir,
            journal,
        })
    }

    /// Writes the planned notes in order, each only while it still holds the bytes that were
    /// backed up. On a failure the notes already written are restored and the refusal is
    /// returned; a note that someone else changed meanwhile is left as it is.
    pub(super) fn write_notes(
        self,
        planned: &[PlannedValueWrite],
        before_write: &mut dyn FnMut(usize),
    ) -> Result<Self, Refusal> {
        for (index, (path, bytes, pre_bytes, _)) in planned.iter().enumerate() {
            before_write(index);
            let Err(error) = crate::atomic_fs::replace_bytes(&self.vault, path, pre_bytes, bytes)
            else {
                continue;
            };
            let changed = error == crate::atomic_fs::ReplaceError::Changed;
            let error = match error {
                crate::atomic_fs::ReplaceError::Changed => {
                    format!("record changed meanwhile: {}", path.display())
                }
                crate::atomic_fs::ReplaceError::Failed(error) => error.message,
            };
            // A write that reports an error may still have published its bytes.
            let attempted = if changed { index } else { index + 1 };
            let reason = if changed {
                FailureReason::RevisionConflict
            } else {
                FailureReason::RolledBack
            };
            return Err(self.abandon(attempted, reason, &error));
        }
        Ok(self)
    }

    /// Restores the first `attempted` notes and says how it ended.
    fn abandon(self, attempted: usize, reason: FailureReason, error: &str) -> Refusal {
        match rollback_attempted_steps(&self.vault, &self.journal_path, self.journal, attempted) {
            Ok(()) => Refusal::new(reason, format!("Write failed; rolled back: {error}")),
            Err(rollback_error) => Refusal::new(
                FailureReason::RecoveryRequired,
                format!(
                    "Write failed ({error}) and the rollback is incomplete; the recovery journal \
                     and backups were kept: {rollback_error}"
                ),
            ),
        }
    }

    /// Ends a step nobody can replay by its ID (undo, redo): the outcome is recorded, then the
    /// journal and the backups are removed. When the outcome cannot be recorded, the journal is
    /// moved to `quarantine/`, so the next opening does not revert a finished step; when even
    /// that fails the notes are restored, so what the person sees and what the next opening
    /// does stay the same.
    pub(super) fn settle(mut self) -> Result<(), Refusal> {
        let unfinished = self.journal.clone();
        for step in &mut self.journal.steps {
            step.status = "applied".to_owned();
        }
        self.journal.status = "completed".to_owned();
        let Err(error) = write_batch_journal(&self.journal_path, &self.journal) else {
            // Leftovers of a finished step block nothing.
            let _ = fs::remove_dir_all(&self.backup_dir);
            let _ = fs::remove_file(&self.journal_path);
            return Ok(());
        };
        match quarantine_batch_journal(&recovery_root(&self.vault), &self.journal_path) {
            Ok(()) => {
                tracing::warn!(event = "history_step_journal_quarantined", %error);
                Ok(())
            }
            Err(quarantine_error) => {
                self.journal = unfinished;
                let attempted = self.journal.steps.len();
                Err(self.abandon(
                    attempted,
                    FailureReason::RolledBack,
                    &format!("{error}; {quarantine_error}"),
                ))
            }
        }
    }

    /// Records the outcome and drops the backups. The notes are already written
    /// and confirmed, so a failure to record that is a warning, never an error.
    /// An `inProgress` journal left behind would make the next vault activation
    /// roll the confirmed write back, so it is moved with its backups to
    /// `quarantine/`: kept for manual recovery, never applied automatically.
    pub(super) fn complete(
        mut self,
        mut result: DatabaseValueBatchResult,
    ) -> DatabaseValueBatchResult {
        for step in &mut self.journal.steps {
            step.status = "applied".to_owned();
        }
        self.journal.status = "completed".to_owned();
        self.journal.result = Some(result.clone());
        let Err(error) = write_batch_journal(&self.journal_path, &self.journal) else {
            // A leftover backup directory is harmless: the completed journal
            // no longer references it.
            let _ = fs::remove_dir_all(&self.backup_dir);
            return result;
        };
        let root = recovery_root(&self.vault);
        result
            .warnings
            .push(match quarantine_batch_journal(&root, &self.journal_path) {
                Ok(()) => format!(
                    "The batch was applied but its recovery journal could not be finalized \
                 ({error}); the journal and backups were moved to {}",
                    root.join("quarantine").display()
                ),
                Err(quarantine_error) => format!(
                    "The batch was applied but its recovery journal could not be finalized \
                 ({error}) or quarantined ({quarantine_error}); reopening the vault may roll \
                 this batch back from {}",
                    self.journal_path.display()
                ),
            });
        result
    }
}

/// Confines `path` under `canonical_vault` and formats it with canonical `/` separators.
/// Rejects paths outside the vault or non-UTF-8 paths instead of falling back to an absolute path.
fn confined_relative(canonical_vault: &Path, path: &Path) -> Result<String, Refusal> {
    let confined = crate::paths::confine(canonical_vault, path).map_err(Refusal::storage)?;
    crate::durable::relative_string(canonical_vault, &confined, "value batch recovery")
        .map_err(Refusal::storage)
}

#[cfg(test)]
#[path = "value_batch_recovery_test.rs"]
mod tests;
