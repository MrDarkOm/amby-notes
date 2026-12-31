//! Durable outcomes and conditional crash rollback for Relation value writes.
//! This namespace is not subject to editor draft retention or SQLite rebuilds.

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::failure::{FailureReason, Refusal, ValueRefusal};
use super::format::{raw_revision, ExtraFields, MAX_JSON_BYTES};
use super::mutations::{
    RelationPlannedWrite, UpdateDatabaseRelationValueRequest, UpdateDatabaseRelationValueResult,
};
use super::recovery_scope::{
    BlockedDatabaseScope, BlockedRecoveryJournal, JournalState, PendingJournalSummary,
    RecoveryNamespace,
};
use super::relation_journal::{
    read_journal_entries, sync_directory, JournalFamily, JournalStep, LoadedJournal,
    RecoveryJournal, RestoreStep,
};
use crate::durable::{valid_operation_id, valid_revision};
use crate::frontmatter;

const RECOVERY_ROOT: &str = ".amby/recovery/database_relations";

const JOURNALS: JournalFamily = JournalFamily {
    root: RECOVERY_ROOT,
    label: "Relation recovery",
    subject: "Relation",
    namespace: RecoveryNamespace::Relation,
    quarantined_event: "relation_orphan_backup_quarantined",
};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct RelationRecoveryStep {
    database_id: String,
    note_id: String,
    record_path: String,
    backup_path: String,
    original_revision: String,
    target_revision: String,
    status: String,
    #[serde(flatten)]
    extra: ExtraFields,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct RelationRecoveryJournal {
    format: String,
    format_version: u64,
    operation_id: String,
    request: Value,
    request_revision: String,
    status: String,
    steps: Vec<RelationRecoveryStep>,
    result: Option<Value>,
    #[serde(flatten)]
    extra: ExtraFields,
}

impl RecoveryJournal for RelationRecoveryJournal {
    const FAMILY: JournalFamily = JOURNALS;

    fn read(path: &Path) -> Result<(Self, String), Refusal> {
        read_journal_with_revision(path)
    }

    fn status(&self) -> &str {
        &self.status
    }

    fn steps(&self) -> impl Iterator<Item = JournalStep<'_>> {
        self.steps.iter().map(|step| JournalStep {
            database_id: &step.database_id,
            file_path: &step.record_path,
            backup_path: &step.backup_path,
        })
    }
}

pub(super) type RelationJournal = LoadedJournal<RelationRecoveryJournal>;

fn request_value(request: &UpdateDatabaseRelationValueRequest) -> Result<Value, Refusal> {
    serde_json::to_value(request).map_err(Refusal::from)
}

fn request_revision(request: &Value) -> Result<String, Refusal> {
    let mut semantic = request.clone();
    semantic
        .as_object_mut()
        .ok_or_else(|| {
            Refusal::new(
                FailureReason::RelationInvalid,
                "Invalid Relation recovery request",
            )
        })?
        .remove("expectedGeneration");
    Ok(raw_revision(&serde_json::to_vec(&semantic)?))
}

fn journal_path(vault: &Path, operation_id: &str) -> Result<PathBuf, Refusal> {
    if !valid_operation_id(operation_id) {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation operationId",
        ));
    }
    JOURNALS.guarded_path(vault, &format!("{RECOVERY_ROOT}/{operation_id}.json"))
}

fn journal_bytes(journal: &RelationRecoveryJournal) -> Result<Vec<u8>, Refusal> {
    let mut bytes = serde_json::to_vec_pretty(journal)?;
    bytes.push(b'\n');
    if bytes.len() > MAX_JSON_BYTES {
        return Err(Refusal::new(
            FailureReason::RecoveryRequired,
            "Relation recovery journal is too large",
        ));
    }
    Ok(bytes)
}

fn validate_journal(journal: &RelationRecoveryJournal, path: &Path) -> Result<(), Refusal> {
    if journal.format != "amby-relation-recovery"
        || journal.format_version != 1
        || !valid_operation_id(&journal.operation_id)
        || path.file_stem().and_then(|name| name.to_str()) != Some(&journal.operation_id)
        || !matches!(
            journal.status.as_str(),
            "planned" | "inProgress" | "completed" | "rolledBack"
        )
        || journal.steps.is_empty()
        || request_revision(&journal.request)? != journal.request_revision
    {
        return Err(Refusal::new(
            FailureReason::RecoveryRequired,
            "Invalid or unsupported Relation recovery journal",
        ));
    }
    let request: UpdateDatabaseRelationValueRequest =
        serde_json::from_value(journal.request.clone())?;
    if request.operation_id != journal.operation_id
        || !frontmatter::is_amby_id(&request.database_id)
        || !frontmatter::is_amby_id(&request.note_id)
        || !frontmatter::is_amby_id(&request.property_id)
        || !valid_revision(&request.expected_revision)
        || request
            .target_note_ids
            .iter()
            .any(|id| !frontmatter::is_amby_id(id))
    {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation recovery request",
        ));
    }
    let mut records = BTreeSet::new();
    let mut note_ids = BTreeSet::new();
    let mut affected = BTreeSet::new();
    let mut revisions = BTreeSet::new();
    for (index, step) in journal.steps.iter().enumerate() {
        let components = JOURNALS.relative_components(&step.record_path)?;
        if !frontmatter::is_amby_id(&step.database_id)
            || !frontmatter::is_amby_id(&step.note_id)
            || !valid_revision(&step.original_revision)
            || !valid_revision(&step.target_revision)
            || !matches!(step.status.as_str(), "planned" | "applied" | "rolledBack")
            || (journal.status == "completed" && step.status != "applied")
            || (journal.status == "rolledBack" && step.status != "rolledBack")
            || Path::new(&step.record_path)
                .extension()
                .and_then(|ext| ext.to_str())
                != Some("md")
            || components
                .iter()
                .any(|part| crate::vault::scan::is_service_directory(part))
            || step.backup_path != format!("{RECOVERY_ROOT}/{}/{index}.bin", journal.operation_id)
            || !records.insert(step.record_path.as_str())
            || !note_ids.insert(step.note_id.as_str())
        {
            return Err(Refusal::new(
                FailureReason::RecoveryRequired,
                "Invalid Relation recovery step",
            ));
        }
        affected.insert((&step.database_id, &step.note_id));
        revisions.insert((&step.note_id, &step.target_revision));
    }
    let source = &journal.steps[0];
    if source.database_id != request.database_id
        || source.note_id != request.note_id
        || source.original_revision != request.expected_revision
    {
        return Err(Refusal::new(
            FailureReason::RecoveryRequired,
            "Invalid Relation recovery source",
        ));
    }
    if let Some(value) = &journal.result {
        let result: UpdateDatabaseRelationValueResult = serde_json::from_value(value.clone())?;
        let mut requested_targets = Vec::new();
        for id in &request.target_note_ids {
            if !requested_targets.contains(id) {
                requested_targets.push(id.clone());
            }
        }
        // maxItems=1 retains only the first requested target; other supported
        // Relation configurations retain the whole deduplicated request.
        let first_target = requested_targets
            .first()
            .cloned()
            .into_iter()
            .collect::<Vec<_>>();
        if result.operation_id != journal.operation_id
            || result.database_id != request.database_id
            || result.note_id != request.note_id
            || (result.target_note_ids != requested_targets
                && result.target_note_ids != first_target)
            || result
                .target_note_ids
                .iter()
                .any(|id| !frontmatter::is_amby_id(id))
            || result
                .affected_notes
                .iter()
                .map(|note| (&note.database_id, &note.note_id))
                .collect::<BTreeSet<_>>()
                != affected
            || result.affected_notes.len() != affected.len()
            || result
                .revisions
                .iter()
                .map(|revision| (&revision.note_id, &revision.revision))
                .collect::<BTreeSet<_>>()
                != revisions
            || result.revisions.len() != revisions.len()
        {
            return Err(Refusal::new(
                FailureReason::RecoveryRequired,
                "Invalid Relation recovery outcome",
            ));
        }
    } else if journal.status == "completed" {
        return Err(Refusal::new(
            FailureReason::RecoveryRequired,
            "Completed Relation recovery outcome is missing",
        ));
    }
    Ok(())
}

fn read_journal_with_revision(path: &Path) -> Result<(RelationRecoveryJournal, String), Refusal> {
    if fs::metadata(path)?.len() > MAX_JSON_BYTES as u64 {
        return Err(Refusal::new(
            FailureReason::RecoveryRequired,
            "Relation recovery journal is too large",
        ));
    }
    let bytes = fs::read(path)?;
    let journal = serde_json::from_slice(&bytes).map_err(|error| {
        Refusal::new(
            FailureReason::RecoveryRequired,
            format!("Invalid Relation recovery journal: {error}"),
        )
    })?;
    validate_journal(&journal, path)?;
    Ok((journal, raw_revision(&bytes)))
}

fn read_journal(path: &Path) -> Result<RelationRecoveryJournal, Refusal> {
    read_journal_with_revision(path).map(|(journal, _)| journal)
}

pub(super) fn replay(
    vault: &Path,
    request: &UpdateDatabaseRelationValueRequest,
) -> Result<Option<UpdateDatabaseRelationValueResult>, Refusal> {
    let vault = vault.canonicalize()?;
    let path = journal_path(&vault, &request.operation_id)?;
    if !path.try_exists()? {
        return Ok(None);
    }
    let journal = read_journal(&path)?;
    if journal.request_revision != request_revision(&request_value(request)?)? {
        // The desktop reason is what the sentence's words always gave it.
        return Err(Refusal::value_as(
            ValueRefusal::OperationIdReused,
            FailureReason::RelationInvalid,
            "Relation operationId was already used for a different request",
        ));
    }
    match journal.status.as_str() {
        "completed" => serde_json::from_value(journal.result.ok_or_else(|| {
            Refusal::new(
                FailureReason::RelationInvalid,
                "Relation operation is marked completed but its result was not recorded",
            )
        })?)
        .map(Some)
        .map_err(Refusal::from),
        "rolledBack" => Err(Refusal::new(
            FailureReason::RolledBack,
            "Relation operation was rolled back; use a new operationId",
        )),
        // An unfinished journal of this ID: the vault has to recover it first.
        _ => Err(Refusal::new(
            FailureReason::RecoveryRequired,
            "Relation operation requires recovery before retrying",
        )),
    }
}

fn prepare_backup_directory(
    vault: &Path,
    recovery_root: &Path,
    backup_root_relative: &str,
    backup_root: &Path,
    journal_path: &Path,
) -> Result<(), Refusal> {
    fs::create_dir_all(recovery_root)?;
    JOURNALS.guarded_path(vault, RECOVERY_ROOT)?;
    // Publishing a synced file is insufficient if a newly created ancestor's
    // directory entry has not reached disk yet.
    for relative in [".amby", ".amby/recovery", RECOVERY_ROOT] {
        let directory = JOURNALS.guarded_path(vault, relative)?;
        sync_directory(
            directory
                .parent()
                .ok_or_else(|| Refusal::storage("Invalid Relation recovery directory"))?,
        )?;
    }
    if backup_root.try_exists().map_err(Refusal::io)? {
        if journal_path.try_exists().map_err(Refusal::io)? {
            return Err(Refusal::new(
                FailureReason::RecoveryRequired,
                "Relation operation requires recovery before retrying",
            ));
        }
        JOURNALS.quarantine_orphan_dir(recovery_root, backup_root)?;
    }
    crate::atomic_fs::create_dir_with_retry(backup_root)
        .map_err(|error| Refusal::io(error).context("Cannot create Relation backup directory"))?;
    JOURNALS.guarded_path(vault, backup_root_relative)?;
    sync_directory(recovery_root)?;
    Ok(())
}

pub(super) fn prepare(
    vault: &Path,
    request: &UpdateDatabaseRelationValueRequest,
    writes: &[RelationPlannedWrite],
    result: &UpdateDatabaseRelationValueResult,
) -> Result<RelationJournal, Refusal> {
    let vault = vault.canonicalize()?;
    let path = journal_path(&vault, &request.operation_id)?;
    let backup_root_relative = format!("{RECOVERY_ROOT}/{}", request.operation_id);
    let backup_root = JOURNALS.guarded_path(&vault, &backup_root_relative)?;
    let request = request_value(request)?;
    let steps = writes
        .iter()
        .enumerate()
        .map(|(index, write)| {
            Ok(RelationRecoveryStep {
                database_id: write.affected_note.database_id.clone(),
                note_id: write.affected_note.note_id.clone(),
                record_path: JOURNALS.relative_string(&vault, &write.path)?,
                backup_path: format!("{backup_root_relative}/{index}.bin"),
                original_revision: raw_revision(&write.pre_bytes),
                target_revision: raw_revision(&write.post_bytes),
                status: "planned".to_owned(),
                extra: Default::default(),
            })
        })
        .collect::<Result<Vec<_>, Refusal>>()?;
    let journal = RelationRecoveryJournal {
        format: "amby-relation-recovery".to_owned(),
        format_version: 1,
        operation_id: result.operation_id.clone(),
        request_revision: request_revision(&request)?,
        request,
        status: "inProgress".to_owned(),
        steps,
        result: Some(serde_json::to_value(result)?),
        extra: Default::default(),
    };
    validate_journal(&journal, &path)?;
    let bytes = journal_bytes(&journal)?;
    // Validate all paths and source bytes before creating any backups.
    for (step, write) in journal.steps.iter().zip(writes) {
        let record = JOURNALS.guarded_path(&vault, &step.record_path)?;
        JOURNALS.guarded_path(&vault, &step.backup_path)?;
        if fs::read(record)? != write.pre_bytes {
            return Err(Refusal::new(
                FailureReason::RevisionConflict,
                "Relation record changed before journal preparation",
            ));
        }
    }
    let recovery_root = JOURNALS.guarded_path(&vault, RECOVERY_ROOT)?;
    prepare_backup_directory(
        &vault,
        &recovery_root,
        &backup_root_relative,
        &backup_root,
        &path,
    )?;
    for (step, write) in journal.steps.iter().zip(writes) {
        let backup = JOURNALS.guarded_path(&vault, &step.backup_path)?;
        JOURNALS.create_new(&backup, &write.pre_bytes)?;
        if fs::read(backup)? != write.pre_bytes {
            return Err(Refusal::new(
                FailureReason::Io,
                "Relation backup verification failed",
            ));
        }
    }
    let path = journal_path(&vault, &journal.operation_id)?;
    JOURNALS.create_new(&path, &bytes)?;
    Ok(RelationJournal {
        vault,
        path,
        persisted_revision: raw_revision(&bytes),
        journal,
    })
}

impl RelationJournal {
    pub(super) fn check_revision(&self) -> Result<(), Refusal> {
        let path = journal_path(&self.vault, &self.journal.operation_id)?;
        if path != self.path {
            return Err(Refusal::new(
                FailureReason::RecoveryRequired,
                "Relation journal path changed",
            ));
        }
        let current = fs::read(&path)?;
        if raw_revision(&current) != self.persisted_revision {
            return Err(Refusal::new(
                FailureReason::RecoveryRequired,
                "Relation recovery journal changed externally",
            ));
        }
        Ok(())
    }

    fn write(&mut self) -> Result<(), Refusal> {
        self.check_revision()?;
        let bytes = journal_bytes(&self.journal)?;
        frontmatter::atomic_write_bytes(&self.path, &bytes).map_err(Refusal::storage)?;
        self.persisted_revision = raw_revision(&bytes);
        Ok(())
    }

    pub(super) fn applied(&mut self, index: usize) -> Result<(), Refusal> {
        self.journal.steps[index].status = "applied".to_owned();
        self.write()
    }

    pub(super) fn completed(&mut self) -> Result<(), Refusal> {
        self.journal.status = "completed".to_owned();
        self.write()
    }

    pub(super) fn rolled_back(&mut self) -> Result<(), Refusal> {
        for step in &mut self.journal.steps {
            step.status = "rolledBack".to_owned();
        }
        self.journal.status = "rolledBack".to_owned();
        self.journal.result = None;
        self.write()
    }
}

/// Opaque read-only recovery plan shared with vault activation so value and
/// schema journals can both be preflighted before either namespace is
/// restored. The fields intentionally remain private to this module.
pub(crate) struct PendingRelationRecovery {
    journal: RelationJournal,
    restore: Vec<RestoreStep>,
}

impl PendingRelationRecovery {
    pub(crate) fn operation_id(&self) -> &str {
        &self.journal.journal.operation_id
    }

    pub(crate) fn database_ids(&self) -> BTreeSet<String> {
        self.journal.journal.database_ids()
    }
}

/// What the journal file at `path` holds back; a link or a folder in its place is unreadable.
pub(crate) fn journal_state(path: &Path) -> JournalState {
    super::relation_journal::journal_state::<RelationRecoveryJournal>(path)
}

pub(super) fn pending_summary(vault: &Path) -> PendingJournalSummary {
    super::relation_journal::pending_summary::<RelationRecoveryJournal>(vault)
}

fn preflight_restore(journal: &RelationJournal) -> Result<Vec<RestoreStep>, Refusal> {
    journal.check_revision()?;
    let mut restore = Vec::new();
    for step in &journal.journal.steps {
        let path = JOURNALS.guarded_path(&journal.vault, &step.record_path)?;
        let backup = JOURNALS.guarded_path(&journal.vault, &step.backup_path)?;
        let original = fs::read(backup)
            .map_err(|error| Refusal::io(error).context("Relation backup unavailable"))?;
        if raw_revision(&original) != step.original_revision {
            return Err(Refusal::new(
                FailureReason::RecoveryRequired,
                format!("Relation backup is corrupt for note {}", step.note_id),
            ));
        }
        let content = std::str::from_utf8(&original)?;
        if frontmatter::parse_markdown(content).note_id() != Some(step.note_id.as_str()) {
            return Err(Refusal::new(
                FailureReason::RecoveryRequired,
                "Relation backup note identity does not match",
            ));
        }
        let current = fs::read(&path)
            .map_err(|error| Refusal::io(error).context("Relation record unavailable"))?;
        let current_revision = raw_revision(&current);
        if current_revision != step.original_revision && current_revision != step.target_revision {
            return Err(Refusal::new(
                FailureReason::RecoveryRequired,
                format!(
                    "Relation note {} changed after the operation; recovery refused",
                    step.note_id
                ),
            ));
        }
        let content = std::str::from_utf8(&current)?;
        if frontmatter::parse_markdown(content).note_id() != Some(step.note_id.as_str()) {
            return Err(Refusal::new(
                FailureReason::RecoveryRequired,
                "Relation record note identity does not match",
            ));
        }
        restore.push(RestoreStep {
            path,
            original,
            current_revision,
        });
    }
    journal.check_revision()?;
    Ok(restore)
}

/// Validate every pending operation independently before any restoration.
/// Failed journals are returned as blocked entries (preserving journal and
/// backup bytes untouched); completed outcomes remain untouched.
pub(crate) fn prepare_pending_relations(
    vault: &Path,
) -> (Vec<PendingRelationRecovery>, Vec<BlockedRecoveryJournal>) {
    let (journals, mut blocked) = read_journal_entries::<RelationRecoveryJournal>(vault);
    let mut pending = Vec::new();
    let mut records = BTreeSet::new();
    for journal in journals {
        if !journal.journal.is_pending() {
            continue;
        }
        let op_id = journal.journal.operation_id.clone();
        let db_ids = journal.journal.database_ids();
        let restore = match preflight_restore(&journal) {
            Ok(restore) => restore,
            Err(error) => {
                blocked.push(BlockedRecoveryJournal {
                    namespace: RecoveryNamespace::Relation,
                    operation_id: op_id,
                    scope: BlockedDatabaseScope::Databases(db_ids),
                    detail: error.message,
                });
                continue;
            }
        };
        let overlaps = restore.iter().any(|step| records.contains(&step.path));
        if overlaps {
            blocked.push(BlockedRecoveryJournal {
                namespace: RecoveryNamespace::Relation,
                operation_id: op_id,
                scope: BlockedDatabaseScope::Databases(db_ids),
                detail: "Overlapping pending Relation journals".to_owned(),
            });
            continue;
        }
        for step in &restore {
            records.insert(step.path.clone());
        }
        pending.push(PendingRelationRecovery { journal, restore });
    }
    // Orphans only hold copies of notes that were never replaced. Moving
    // them is housekeeping and must never block opening the vault.
    if let Err(error) = JOURNALS.quarantine_orphan_backup_dirs(vault) {
        tracing::warn!(
            event = "relation_orphan_backup_quarantine_failed",
            detail = %error.message
        );
    }
    (pending, blocked)
}

fn restore_single_relation(
    journal: &mut RelationJournal,
    restore: Vec<RestoreStep>,
) -> Result<(), Refusal> {
    for (index, step) in restore.into_iter().enumerate().rev() {
        journal.check_revision()?;
        let relative = JOURNALS.relative_string(&journal.vault, &step.path)?;
        let path = JOURNALS.guarded_path(&journal.vault, &relative)?;
        let current = fs::read(&path)?;
        if raw_revision(&current) != step.current_revision {
            return Err(Refusal::new(
                FailureReason::RevisionConflict,
                "Relation record changed during recovery",
            ));
        }
        if current != step.original {
            crate::atomic_fs::replace_bytes(&journal.vault, &path, &current, &step.original)?;
        }
        journal.journal.steps[index].status = "rolledBack".to_owned();
        journal.write()?;
    }
    journal.rolled_back()?;
    Ok(())
}

pub(crate) fn restore_prepared_relations(
    pending: Vec<PendingRelationRecovery>,
    blocked_scope: &mut BlockedDatabaseScope,
) -> (usize, Vec<BlockedRecoveryJournal>) {
    let mut restored = 0;
    let mut blocked = Vec::new();
    for PendingRelationRecovery {
        mut journal,
        restore,
    } in pending
    {
        let op_id = journal.journal.operation_id.clone();
        let db_ids = journal.journal.database_ids();
        if blocked_scope.blocks_any(db_ids.iter().map(String::as_str)) {
            blocked.push(BlockedRecoveryJournal {
                namespace: RecoveryNamespace::Relation,
                operation_id: op_id,
                scope: BlockedDatabaseScope::Databases(db_ids),
                detail: "Deferred because an affected database has a blocked recovery journal"
                    .to_owned(),
            });
            continue;
        }
        match restore_single_relation(&mut journal, restore) {
            Ok(()) => restored += 1,
            Err(error) => {
                blocked_scope.extend_databases(db_ids.iter().cloned());
                blocked.push(BlockedRecoveryJournal {
                    namespace: RecoveryNamespace::Relation,
                    operation_id: op_id,
                    scope: BlockedDatabaseScope::Databases(db_ids),
                    detail: error.message,
                });
            }
        }
    }
    (restored, blocked)
}

#[cfg(test)]
pub fn recover_pending_relations(vault: &Path) -> Result<usize, String> {
    let (pending, mut blocked) = prepare_pending_relations(vault);
    if let Some(first) = blocked.first() {
        return Err(first.detail.clone());
    }
    let mut scope = BlockedDatabaseScope::default();
    let (count, restore_blocked) = restore_prepared_relations(pending, &mut scope);
    blocked.extend(restore_blocked);
    if let Some(first) = blocked.first() {
        return Err(first.detail.clone());
    }
    Ok(count)
}

#[cfg(test)]
#[path = "relation_recovery_test.rs"]
mod tests;
