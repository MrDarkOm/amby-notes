//! What the journals of Relation values ([`super::relation_recovery`]) and of Relation schemas
//! ([`super::relation_schema_recovery`]) have in common: guarded paths, listing and reading at
//! activation, the read-only scope of the pending ones, and moving orphan backups aside.
//!
//! Only the texts and the namespace differ between the two here. Validation, publication,
//! rollback and restore have rules and refusal reasons of their own and stay in each module, and
//! so does the order in which a backup directory reaches the disk.

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

use super::failure::{FailureReason, Refusal};
use super::recovery_scope::{
    BlockedDatabaseScope, BlockedRecoveryJournal, JournalState, PendingJournalSummary,
    RecoveryNamespace,
};
use crate::durable;

/// Where one kind of journal lives and how its refusals name it.
pub(super) struct JournalFamily {
    /// The vault-relative folder of the journals and their backups.
    pub(super) root: &'static str,
    /// "Relation recovery"
    pub(super) label: &'static str,
    /// "Relation"
    pub(super) subject: &'static str,
    pub(super) namespace: RecoveryNamespace,
    pub(super) quarantined_event: &'static str,
}

/// The fields every step has under names of its own.
pub(super) struct JournalStep<'a> {
    pub(super) database_id: &'a str,
    /// The vault-relative file the step replaces: a note or a manifest.
    pub(super) file_path: &'a str,
    pub(super) backup_path: &'a str,
}

pub(super) trait RecoveryJournal: Sized {
    const FAMILY: JournalFamily;

    /// Reads and validates the journal; also gives the revision of its bytes.
    fn read(path: &Path) -> Result<(Self, String), Refusal>;

    fn status(&self) -> &str;

    fn steps(&self) -> impl Iterator<Item = JournalStep<'_>>;

    fn is_pending(&self) -> bool {
        matches!(self.status(), "planned" | "inProgress")
    }

    fn database_ids(&self) -> BTreeSet<String> {
        self.steps()
            .map(|step| step.database_id.to_owned())
            .collect()
    }
}

/// A journal on the disk, with the revision this process last read or wrote.
pub(super) struct LoadedJournal<J> {
    pub(super) vault: PathBuf,
    pub(super) path: PathBuf,
    pub(super) persisted_revision: String,
    pub(super) journal: J,
}

/// One file to put back, as it was when the recovery was checked.
pub(super) struct RestoreStep {
    pub(super) path: PathBuf,
    pub(super) original: Vec<u8>,
    pub(super) current_revision: String,
}

pub(super) fn sync_directory(path: &Path) -> Result<(), Refusal> {
    durable::sync_directory(path).map_err(Refusal::storage)
}

impl JournalFamily {
    pub(super) fn relative_components<'a>(
        &self,
        relative: &'a str,
    ) -> Result<Vec<&'a str>, Refusal> {
        durable::relative_components(relative, self.label).map_err(Refusal::storage)
    }

    pub(super) fn guarded_path(&self, vault: &Path, relative: &str) -> Result<PathBuf, Refusal> {
        durable::guarded_path(vault, relative, self.label).map_err(Refusal::storage)
    }

    pub(super) fn relative_string(&self, vault: &Path, path: &Path) -> Result<String, Refusal> {
        durable::relative_string(vault, path, self.label).map_err(Refusal::storage)
    }

    pub(super) fn create_new(&self, path: &Path, bytes: &[u8]) -> Result<(), Refusal> {
        durable::create_new(path, bytes, self.label).map_err(Refusal::storage)
    }

    /// Moves a backup directory that no journal names into `quarantine/`; deletes nothing.
    pub(super) fn quarantine_orphan_dir(
        &self,
        recovery_root: &Path,
        dir: &Path,
    ) -> Result<PathBuf, Refusal> {
        use crate::recovery_quarantine::{move_into_quarantine, QuarantineError};

        let subject = self.subject;
        let refuse = |message: String| Refusal::new(FailureReason::RecoveryRequired, message);
        let missing_name = || {
            refuse(format!(
                "Cannot quarantine orphan {subject} backup directory without a name"
            ))
        };
        let name = dir
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .ok_or_else(missing_name)?;
        if name == "quarantine" {
            return Err(refuse(format!(
                "Refusing to quarantine the {subject} quarantine directory itself"
            )));
        }
        let cannot_move = || {
            refuse(format!(
                "Cannot quarantine orphan {subject} backup directory '{name}'"
            ))
        };
        let quarantine = recovery_root.join("quarantine");
        let mut targets =
            move_into_quarantine(&quarantine, &[dir]).map_err(|error| match error {
                QuarantineError::MissingName => missing_name(),
                QuarantineError::CreateDir(_) => refuse(format!(
                    "Cannot create {subject} quarantine directory for '{name}'"
                )),
                QuarantineError::ExhaustedNames => refuse(format!(
                    "No free quarantine name for orphan {subject} backup directory '{name}'"
                )),
                QuarantineError::Rename(_) => cannot_move(),
            })?;
        let target = targets.pop().ok_or_else(cannot_move)?;
        tracing::warn!(
            event = self.quarantined_event,
            operation_id = %name,
            target = %target.display()
        );
        Ok(target)
    }

    pub(super) fn quarantine_orphan_backup_dirs(&self, vault: &Path) -> Result<(), Refusal> {
        let vault = vault.canonicalize().map_err(Refusal::io)?;
        let root = self.guarded_path(&vault, self.root)?;
        if !root.try_exists().map_err(Refusal::io)? {
            return Ok(());
        }
        let mut paths = fs::read_dir(&root)?
            .map(|entry| entry.map(|entry| entry.path()).map_err(Refusal::io))
            .collect::<Result<Vec<_>, _>>()?;
        paths.sort();
        for path in paths {
            if !path.is_dir() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
                continue;
            };
            if name == "quarantine" {
                continue;
            }
            let relative = self.relative_string(&vault, &path)?;
            self.guarded_path(&vault, &relative)?;
            let journal = root.join(format!("{name}.json"));
            if journal.try_exists().map_err(Refusal::io)? {
                continue;
            }
            self.quarantine_orphan_dir(&root, &path)?;
        }
        Ok(())
    }
}

/// What the journal file at `path` holds back; a link or a folder in its place is unreadable.
pub(super) fn journal_state<J: RecoveryJournal>(path: &Path) -> JournalState {
    if !fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_file()) {
        return JournalState::Unreadable;
    }
    match J::read(path) {
        Ok((journal, _)) if journal.is_pending() => JournalState::Pending(journal.database_ids()),
        Ok(_) => JournalState::Finished,
        Err(_) => JournalState::Unreadable,
    }
}

fn is_json(path: &Path) -> bool {
    path.extension().and_then(|extension| extension.to_str()) == Some("json")
        && !crate::vault::scan::is_companion_file(path)
}

/// The databases and files the pending journals hold; anything unreadable holds every database.
pub(super) fn pending_summary<J: RecoveryJournal>(vault: &Path) -> PendingJournalSummary {
    let mut summary = PendingJournalSummary::default();
    if collect_pending::<J>(vault, &mut summary).is_err() {
        summary.scope = BlockedDatabaseScope::All;
    }
    summary
}

/// `Err` as soon as a journal cannot be read or its place cannot be trusted.
fn collect_pending<J: RecoveryJournal>(
    vault: &Path,
    summary: &mut PendingJournalSummary,
) -> Result<(), ()> {
    let family = J::FAMILY;
    let vault = vault.canonicalize().map_err(|_| ())?;
    if super::recovery_scope::recovery_parent_absent_or_file(&vault)? {
        return Ok(());
    }
    let root = family.guarded_path(&vault, family.root).map_err(|_| ())?;
    let Some(paths) = super::recovery_scope::list_recovery_entries(&vault, &root)? else {
        return Ok(());
    };
    for path in paths.iter().filter(|path| is_json(path)) {
        let relative = family.relative_string(&vault, path).map_err(|_| ())?;
        family.guarded_path(&vault, &relative).map_err(|_| ())?;
        let (journal, _) = J::read(path).map_err(|_| ())?;
        if !journal.is_pending() {
            continue;
        }
        for step in journal.steps() {
            summary
                .scope
                .extend_databases([step.database_id.to_owned()]);
            summary.paths.insert(step.file_path.to_owned());
            summary.paths.insert(step.backup_path.to_owned());
        }
    }
    Ok(())
}

/// Every journal of the family that can be read, and a blocked entry for each that cannot.
pub(super) fn read_journal_entries<J: RecoveryJournal>(
    vault: &Path,
) -> (Vec<LoadedJournal<J>>, Vec<BlockedRecoveryJournal>) {
    let family = J::FAMILY;
    let block = |operation_id: &str, detail: String| BlockedRecoveryJournal {
        namespace: family.namespace,
        operation_id: operation_id.to_owned(),
        scope: BlockedDatabaseScope::All,
        detail,
    };
    let mut loaded = Vec::new();
    let mut blocked = Vec::new();
    let listing = (|| -> Result<_, Refusal> {
        let vault = vault.canonicalize()?;
        let root = family.guarded_path(&vault, family.root)?;
        let entries = if root.try_exists()? {
            Some(fs::read_dir(&root)?)
        } else {
            None
        };
        Ok((vault, entries))
    })();
    let (vault, entries) = match listing {
        Ok((vault, Some(entries))) => (vault, entries),
        Ok((_, None)) => return (loaded, blocked),
        Err(error) => {
            blocked.push(block("unknown", error.message));
            return (loaded, blocked);
        }
    };
    let mut paths = Vec::new();
    for entry in entries {
        match entry {
            Ok(entry) => paths.push(entry.path()),
            Err(error) => blocked.push(block("unknown", error.to_string())),
        }
    }
    paths.sort();
    for path in paths.into_iter().filter(|path| is_json(path)) {
        let read = family
            .relative_string(&vault, &path)
            .and_then(|relative| family.guarded_path(&vault, &relative))
            .and_then(|_| J::read(&path));
        match read {
            Ok((journal, persisted_revision)) => loaded.push(LoadedJournal {
                vault: vault.clone(),
                path,
                persisted_revision,
                journal,
            }),
            Err(error) => {
                let operation_id = path
                    .file_stem()
                    .and_then(|name| name.to_str())
                    .unwrap_or("unknown");
                blocked.push(block(operation_id, error.message));
            }
        }
    }
    (loaded, blocked)
}
