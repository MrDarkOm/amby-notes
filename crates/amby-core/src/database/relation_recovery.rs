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
    BlockedDatabaseScope, BlockedRecoveryJournal, PendingJournalSummary, RecoveryNamespace,
};
use crate::frontmatter;

const RECOVERY_ROOT: &str = ".amby/recovery/database_relations";

use crate::durable::{self, valid_operation_id};

const LABEL: &str = "Relation recovery";

fn revision_is_valid(value: &str) -> bool {
    durable::valid_revision(value)
}

fn relative_components(relative: &str) -> Result<Vec<&str>, Refusal> {
    durable::relative_components(relative, LABEL).map_err(Refusal::storage)
}

fn guarded_path(vault: &Path, relative: &str) -> Result<PathBuf, Refusal> {
    durable::guarded_path(vault, relative, LABEL).map_err(Refusal::storage)
}

fn relative_string(vault: &Path, path: &Path) -> Result<String, Refusal> {
    durable::relative_string(vault, path, LABEL).map_err(Refusal::storage)
}

fn create_new(path: &Path, bytes: &[u8]) -> Result<(), Refusal> {
    durable::create_new(path, bytes, LABEL).map_err(Refusal::storage)
}

fn sync_directory(path: &Path) -> Result<(), Refusal> {
    durable::sync_directory(path).map_err(Refusal::storage)
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct RelationRecoveryStep {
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
struct RelationRecoveryJournal {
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

pub(super) struct RelationJournal {
    vault: PathBuf,
    path: PathBuf,
    persisted_revision: String,
    journal: RelationRecoveryJournal,
}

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
    guarded_path(vault, &format!("{RECOVERY_ROOT}/{operation_id}.json"))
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
        || !revision_is_valid(&request.expected_revision)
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
        let components = relative_components(&step.record_path)?;
        if !frontmatter::is_amby_id(&step.database_id)
            || !frontmatter::is_amby_id(&step.note_id)
            || !revision_is_valid(&step.original_revision)
            || !revision_is_valid(&step.target_revision)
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

/// What the journal file at `path` holds back; a link or a folder in its place is unreadable.
pub(crate) fn journal_state(path: &Path) -> super::recovery_scope::JournalState {
    use super::recovery_scope::JournalState;
    if !fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_file()) {
        return JournalState::Unreadable;
    }
    match read_journal(path) {
        Ok(journal) if matches!(journal.status.as_str(), "planned" | "inProgress") => {
            JournalState::Pending(journal_database_ids(&journal))
        }
        Ok(_) => JournalState::Finished,
        Err(_) => JournalState::Unreadable,
    }
}

pub(super) fn pending_summary(vault: &Path) -> PendingJournalSummary {
    let mut summary = PendingJournalSummary::default();
    let Ok(vault) = vault.canonicalize() else {
        summary.scope = BlockedDatabaseScope::All;
        return summary;
    };
    match super::recovery_scope::recovery_parent_absent_or_file(&vault) {
        Ok(true) => return summary,
        Ok(false) => {}
        Err(()) => {
            summary.scope = BlockedDatabaseScope::All;
            return summary;
        }
    }
    let Ok(root) = guarded_path(&vault, RECOVERY_ROOT) else {
        summary.scope = BlockedDatabaseScope::All;
        return summary;
    };
    let paths = match super::recovery_scope::list_recovery_entries(&vault, &root) {
        Ok(Some(paths)) => paths,
        Ok(None) => return summary,
        Err(()) => {
            summary.scope = BlockedDatabaseScope::All;
            return summary;
        }
    };
    for path in paths {
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        let Ok(relative) = relative_string(&vault, &path) else {
            summary.scope = BlockedDatabaseScope::All;
            return summary;
        };
        if guarded_path(&vault, &relative).is_err() {
            summary.scope = BlockedDatabaseScope::All;
            return summary;
        }
        let Ok((journal, _)) = read_journal_with_revision(&path) else {
            summary.scope = BlockedDatabaseScope::All;
            return summary;
        };
        if !matches!(journal.status.as_str(), "planned" | "inProgress") {
            continue;
        }
        for step in &journal.steps {
            summary.scope.extend_databases([step.database_id.clone()]);
            summary.paths.insert(step.record_path.clone());
            summary.paths.insert(step.backup_path.clone());
        }
    }
    summary
}

fn quarantine_orphan_dir(recovery_root: &Path, dir: &Path) -> Result<PathBuf, Refusal> {
    use crate::recovery_quarantine::{move_into_quarantine, QuarantineError};

    let name = dir
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .ok_or_else(|| {
            Refusal::new(
                FailureReason::RecoveryRequired,
                "Cannot quarantine orphan Relation backup directory without a name",
            )
        })?;
    if name == "quarantine" {
        return Err(Refusal::new(
            FailureReason::RecoveryRequired,
            "Refusing to quarantine the Relation quarantine directory itself",
        ));
    }
    let quarantine = recovery_root.join("quarantine");
    let mut targets = move_into_quarantine(&quarantine, &[dir]).map_err(|error| match error {
        QuarantineError::MissingName => Refusal::new(
            FailureReason::RecoveryRequired,
            "Cannot quarantine orphan Relation backup directory without a name",
        ),
        QuarantineError::CreateDir(_) => Refusal::new(
            FailureReason::RecoveryRequired,
            format!("Cannot create Relation quarantine directory for '{name}'"),
        ),
        QuarantineError::ExhaustedNames => Refusal::new(
            FailureReason::RecoveryRequired,
            format!("No free quarantine name for orphan Relation backup directory '{name}'"),
        ),
        QuarantineError::Rename(_) => Refusal::new(
            FailureReason::RecoveryRequired,
            format!("Cannot quarantine orphan Relation backup directory '{name}'"),
        ),
    })?;
    let target = targets.pop().ok_or_else(|| {
        Refusal::new(
            FailureReason::RecoveryRequired,
            format!("Cannot quarantine orphan Relation backup directory '{name}'"),
        )
    })?;
    tracing::warn!(
        event = "relation_orphan_backup_quarantined",
        operation_id = %name,
        target = %target.display()
    );
    Ok(target)
}

fn quarantine_orphan_backup_dirs(vault: &Path) -> Result<(), Refusal> {
    let vault = vault.canonicalize().map_err(Refusal::io)?;
    let root = guarded_path(&vault, RECOVERY_ROOT)?;
    if !root.try_exists().map_err(Refusal::io)? {
        return Ok(());
    }
    let mut paths = fs::read_dir(&root)?
        .map(|entry| entry.map(|entry| entry.path()).map_err(Refusal::from))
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
        let relative = relative_string(&vault, &path)?;
        guarded_path(&vault, &relative)?;
        let journal = root.join(format!("{name}.json"));
        if journal.try_exists().map_err(Refusal::io)? {
            continue;
        }
        quarantine_orphan_dir(&root, &path)?;
    }
    Ok(())
}

fn prepare_backup_directory(
    vault: &Path,
    recovery_root: &Path,
    backup_root_relative: &str,
    backup_root: &Path,
    journal_path: &Path,
) -> Result<(), Refusal> {
    fs::create_dir_all(recovery_root)?;
    guarded_path(vault, RECOVERY_ROOT)?;
    // Publishing a synced file is insufficient if a newly created ancestor's
    // directory entry has not reached disk yet.
    for relative in [".amby", ".amby/recovery", RECOVERY_ROOT] {
        let directory = guarded_path(vault, relative)?;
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
        quarantine_orphan_dir(recovery_root, backup_root)?;
    }
    crate::atomic_fs::create_dir_with_retry(backup_root)
        .map_err(|error| Refusal::io(error).context("Cannot create Relation backup directory"))?;
    guarded_path(vault, backup_root_relative)?;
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
    let backup_root = guarded_path(&vault, &backup_root_relative)?;
    let request = request_value(request)?;
    let steps = writes
        .iter()
        .enumerate()
        .map(|(index, write)| {
            Ok(RelationRecoveryStep {
                database_id: write.affected_note.database_id.clone(),
                note_id: write.affected_note.note_id.clone(),
                record_path: relative_string(&vault, &write.path)?,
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
        let record = guarded_path(&vault, &step.record_path)?;
        guarded_path(&vault, &step.backup_path)?;
        if fs::read(record)? != write.pre_bytes {
            return Err(Refusal::new(
                FailureReason::RevisionConflict,
                "Relation record changed before journal preparation",
            ));
        }
    }
    let recovery_root = guarded_path(&vault, RECOVERY_ROOT)?;
    prepare_backup_directory(
        &vault,
        &recovery_root,
        &backup_root_relative,
        &backup_root,
        &path,
    )?;
    for (step, write) in journal.steps.iter().zip(writes) {
        let backup = guarded_path(&vault, &step.backup_path)?;
        create_new(&backup, &write.pre_bytes)?;
        if fs::read(backup)? != write.pre_bytes {
            return Err(Refusal::new(
                FailureReason::Io,
                "Relation backup verification failed",
            ));
        }
    }
    let path = journal_path(&vault, &journal.operation_id)?;
    create_new(&path, &bytes)?;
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

fn journal_database_ids(journal: &RelationRecoveryJournal) -> BTreeSet<String> {
    journal
        .steps
        .iter()
        .map(|step| step.database_id.clone())
        .collect()
}

fn read_journal_entries(vault: &Path) -> (Vec<RelationJournal>, Vec<BlockedRecoveryJournal>) {
    let mut loaded = Vec::new();
    let mut blocked = Vec::new();
    let vault = match vault.canonicalize() {
        Ok(vault) => vault,
        Err(error) => {
            blocked.push(BlockedRecoveryJournal {
                namespace: RecoveryNamespace::Relation,
                operation_id: "unknown".to_owned(),
                scope: BlockedDatabaseScope::All,
                detail: error.to_string(),
            });
            return (loaded, blocked);
        }
    };
    let root = match guarded_path(&vault, RECOVERY_ROOT) {
        Ok(root) => root,
        Err(error) => {
            blocked.push(BlockedRecoveryJournal {
                namespace: RecoveryNamespace::Relation,
                operation_id: "unknown".to_owned(),
                scope: BlockedDatabaseScope::All,
                detail: error.message,
            });
            return (loaded, blocked);
        }
    };
    match root.try_exists() {
        Ok(false) => return (loaded, blocked),
        Ok(true) => {}
        Err(error) => {
            blocked.push(BlockedRecoveryJournal {
                namespace: RecoveryNamespace::Relation,
                operation_id: "unknown".to_owned(),
                scope: BlockedDatabaseScope::All,
                detail: error.to_string(),
            });
            return (loaded, blocked);
        }
    }
    let entries = match fs::read_dir(&root) {
        Ok(entries) => entries,
        Err(error) => {
            blocked.push(BlockedRecoveryJournal {
                namespace: RecoveryNamespace::Relation,
                operation_id: "unknown".to_owned(),
                scope: BlockedDatabaseScope::All,
                detail: error.to_string(),
            });
            return (loaded, blocked);
        }
    };
    let mut paths = Vec::new();
    for entry in entries {
        match entry {
            Ok(entry) => paths.push(entry.path()),
            Err(error) => blocked.push(BlockedRecoveryJournal {
                namespace: RecoveryNamespace::Relation,
                operation_id: "unknown".to_owned(),
                scope: BlockedDatabaseScope::All,
                detail: error.to_string(),
            }),
        }
    }
    paths.sort();
    for path in paths {
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        let op_id = path
            .file_stem()
            .and_then(|name| name.to_str())
            .unwrap_or("unknown")
            .to_owned();
        let relative = match relative_string(&vault, &path) {
            Ok(relative) => relative,
            Err(error) => {
                blocked.push(BlockedRecoveryJournal {
                    namespace: RecoveryNamespace::Relation,
                    operation_id: op_id,
                    scope: BlockedDatabaseScope::All,
                    detail: error.message,
                });
                continue;
            }
        };
        if let Err(error) = guarded_path(&vault, &relative) {
            blocked.push(BlockedRecoveryJournal {
                namespace: RecoveryNamespace::Relation,
                operation_id: op_id,
                scope: BlockedDatabaseScope::All,
                detail: error.message,
            });
            continue;
        }
        match read_journal_with_revision(&path) {
            Ok((journal, persisted_revision)) => loaded.push(RelationJournal {
                vault: vault.clone(),
                path,
                persisted_revision,
                journal,
            }),
            Err(error) => blocked.push(BlockedRecoveryJournal {
                namespace: RecoveryNamespace::Relation,
                operation_id: op_id,
                scope: BlockedDatabaseScope::All,
                detail: error.message,
            }),
        }
    }
    (loaded, blocked)
}

struct RestoreStep {
    path: PathBuf,
    original: Vec<u8>,
    current_revision: String,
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
        journal_database_ids(&self.journal.journal)
    }
}

fn preflight_restore(journal: &RelationJournal) -> Result<Vec<RestoreStep>, Refusal> {
    journal.check_revision()?;
    let mut restore = Vec::new();
    for step in &journal.journal.steps {
        let path = guarded_path(&journal.vault, &step.record_path)?;
        let backup = guarded_path(&journal.vault, &step.backup_path)?;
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
    let (journals, mut blocked) = read_journal_entries(vault);
    let mut pending = Vec::new();
    let mut records = BTreeSet::new();
    for journal in journals {
        if !matches!(journal.journal.status.as_str(), "planned" | "inProgress") {
            continue;
        }
        let op_id = journal.journal.operation_id.clone();
        let db_ids = journal_database_ids(&journal.journal);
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
    if let Err(error) = quarantine_orphan_backup_dirs(vault) {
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
        let relative = relative_string(&journal.vault, &step.path)?;
        let path = guarded_path(&journal.vault, &relative)?;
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
        let db_ids = journal_database_ids(&journal.journal);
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
