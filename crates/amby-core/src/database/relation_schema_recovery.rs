//! Durable recovery for reciprocal Relation schema creation.
//!
//! A reciprocal Relation changes one or two user-owned manifest files.  The
//! journal in this module is deliberately separate from value journals: a
//! pending schema operation must never be interpreted as a pending note-value
//! operation, and vice versa.

use crate::database::failure::{FailureReason, Refusal, ValueRefusal};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::format::{parse_manifest, raw_revision, MAX_JSON_BYTES};
use super::mutations::{
    ChangeDatabasePropertyTypeRequest, ChangedDatabasePropertyType, CreateDatabasePropertyRequest,
    CreatedDatabaseProperty,
};
use super::recovery_scope::{
    BlockedDatabaseScope, BlockedRecoveryJournal, PendingJournalSummary, RecoveryNamespace,
};
use crate::frontmatter;
use crate::self_write::SelfWriteTracker;

const RECOVERY_ROOT: &str = ".amby/recovery/database_relation_schemas";

use crate::durable::{self, valid_operation_id};

const LABEL: &str = "Relation schema recovery";

fn valid_revision(value: &str) -> bool {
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

const RECOVERY_FORMAT: &str = "amby-relation-schema-recovery";
const RECOVERY_VERSION: u64 = 1;
const MAX_STEPS: usize = 2;
const TYPE_CHANGE_VERSION: u64 = 2;
const TYPE_CHANGE_MAX_STEPS: usize = 3;

/// A complete manifest replacement prepared by the schema planner.  The
/// fields stay visible to the sibling mutations module, while the journal
/// remains the only durable publication mechanism for reciprocal Relations.
pub(super) struct SchemaPlannedWrite {
    pub(super) database_id: String,
    pub(super) path: PathBuf,
    pub(super) pre_bytes: Vec<u8>,
    pub(super) post_bytes: Vec<u8>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct SchemaRecoveryStep {
    database_id: String,
    manifest_path: String,
    backup_path: String,
    original_revision: String,
    target_revision: String,
    status: String,
    #[serde(flatten)]
    extra: BTreeMap<String, Value>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct SchemaRecoveryJournal {
    format: String,
    format_version: u64,
    operation_id: String,
    request_revision: String,
    request: Value,
    status: String,
    steps: Vec<SchemaRecoveryStep>,
    result: Option<Value>,
    #[serde(flatten)]
    extra: BTreeMap<String, Value>,
}

struct SchemaJournal {
    vault: PathBuf,
    path: PathBuf,
    persisted_revision: String,
    journal: SchemaRecoveryJournal,
}

#[derive(Clone)]
struct RestoreStep {
    path: PathBuf,
    original: Vec<u8>,
    current_revision: String,
}

struct ReadOnlySchemaGuard {
    database_id: String,
    path: PathBuf,
    revision: String,
}

fn type_change_readonly_guards(
    vault: &Path,
    request: &ChangeDatabasePropertyTypeRequest,
    writes: &[SchemaPlannedWrite],
) -> Result<Vec<ReadOnlySchemaGuard>, Refusal> {
    if request
        .expected_related_manifest_revisions
        .iter()
        .all(|revision| {
            writes
                .iter()
                .any(|write| write.database_id == revision.database_id)
        })
    {
        return Ok(Vec::new());
    }
    let discovery = super::discovery::discover_vault(vault)?;
    request
        .expected_related_manifest_revisions
        .iter()
        .filter(|revision| {
            !writes
                .iter()
                .any(|write| write.database_id == revision.database_id)
        })
        .map(|revision| {
            let matches = discovery
                .databases
                .iter()
                .filter(|database| database.database_id == revision.database_id)
                .collect::<Vec<_>>();
            if matches.len() != 1 {
                return Err(Refusal::new(
                    FailureReason::RelationInvalid,
                    "Related Relation database identity is missing or ambiguous",
                ));
            }
            Ok(ReadOnlySchemaGuard {
                database_id: revision.database_id.clone(),
                path: matches[0].manifest_path.clone(),
                revision: revision.revision.clone(),
            })
        })
        .collect()
}

fn recheck_readonly_guards(vault: &Path, guards: &[ReadOnlySchemaGuard]) -> Result<(), Refusal> {
    for guard in guards {
        let relative = relative_string(vault, &guard.path)?;
        let path = guarded_path(vault, &relative)?;
        resolve_manifest_path(vault, &guard.database_id, &path)?;
        let bytes = fs::read(&path).map_err(Refusal::io)?;
        if raw_revision(&bytes) != guard.revision {
            return Err(Refusal::new(
                FailureReason::RevisionConflict,
                "Related manifest revision conflict before publication",
            ));
        }
        parse_manifest_identity(&bytes, &guard.database_id)?;
    }
    Ok(())
}

pub(crate) struct PendingSchemaRecovery {
    journal: SchemaJournal,
    restore: Vec<RestoreStep>,
}

impl PendingSchemaRecovery {
    pub(crate) fn operation_id(&self) -> &str {
        &self.journal.journal.operation_id
    }

    pub(crate) fn database_ids(&self) -> BTreeSet<String> {
        journal_database_ids(&self.journal.journal)
    }
}

fn request_value(request: &CreateDatabasePropertyRequest) -> Result<Value, Refusal> {
    serde_json::to_value(request)
        .map_err(|error| Refusal::new(FailureReason::Failed, error.to_string()))
}

/// Generation is an in-memory command guard and is intentionally excluded
/// from the durable operation identity. Every other request field remains part
/// of the fingerprint, including both manifest revisions.
fn request_revision(request: &Value) -> Result<String, Refusal> {
    let mut value = request.clone();
    value
        .as_object_mut()
        .ok_or_else(|| {
            Refusal::new(
                FailureReason::RelationInvalid,
                "Invalid Relation schema request",
            )
        })?
        .remove("expectedGeneration");
    let bytes = serde_json::to_vec(&value)?;
    Ok(raw_revision(&bytes))
}

fn journal_path(vault: &Path, operation_id: &str) -> Result<PathBuf, Refusal> {
    if !valid_operation_id(operation_id) {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation schema operationId",
        ));
    }
    guarded_path(vault, &format!("{RECOVERY_ROOT}/{operation_id}.json"))
}

fn journal_bytes(journal: &SchemaRecoveryJournal) -> Result<Vec<u8>, Refusal> {
    let mut bytes = serde_json::to_vec_pretty(journal)?;
    bytes.push(b'\n');
    if bytes.len() > MAX_JSON_BYTES {
        return Err(Refusal::new(
            FailureReason::RecoveryRequired,
            "Relation schema recovery journal is too large",
        ));
    }
    Ok(bytes)
}

fn manifest_path_shape(relative: &str) -> Result<(), Refusal> {
    let components = relative_components(relative)?;
    if components.len() < 2
        || components
            .iter()
            .any(|part| crate::vault::scan::is_service_directory(part))
    {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation schema manifest path",
        ));
    }
    let parent = components[components.len() - 2];
    let file = components[components.len() - 1];
    if file == "ambd.json" {
        return Ok(());
    }
    let Some((stem, extension)) = file.rsplit_once('.') else {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation schema manifest path",
        ));
    };
    if stem != parent || !matches!(extension, "json" | "database") {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation schema manifest path",
        ));
    }
    Ok(())
}

fn target_database_id(request: &CreateDatabasePropertyRequest) -> Option<&str> {
    request
        .relation_target_database_id
        .as_deref()
        .or_else(|| {
            request
                .options
                .first()
                .filter(|id| !id.trim().is_empty())
                .map(String::as_str)
        })
        .or(Some(request.database_id.as_str()))
}

fn validate_request(request: &CreateDatabasePropertyRequest) -> Result<&str, Refusal> {
    if request.property_type != "relation" || request.relation_two_way != Some(true) {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Relation schema recovery requires a reciprocal Relation request",
        ));
    }
    if !frontmatter::is_amby_id(&request.database_id)
        || !valid_revision(&request.expected_manifest_revision)
    {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation schema source database or revision",
        ));
    }
    let operation_id = request
        .operation_id
        .as_deref()
        .filter(|value| valid_operation_id(value))
        .ok_or_else(|| {
            Refusal::new(
                FailureReason::RelationInvalid,
                "Reciprocal Relation operationId is required",
            )
        })?;
    let target = target_database_id(request).ok_or_else(|| {
        Refusal::new(
            FailureReason::RelationInvalid,
            "Relation target database is required",
        )
    })?;
    if !frontmatter::is_amby_id(target) {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation target database ID",
        ));
    }
    if target == request.database_id {
        if request
            .expected_target_manifest_revision
            .as_deref()
            .is_some_and(|revision| revision != request.expected_manifest_revision)
        {
            return Err(Refusal::new(
                FailureReason::RevisionConflict,
                "Self Relation target revision conflicts with source",
            ));
        }
    } else if request
        .expected_target_manifest_revision
        .as_deref()
        .is_none_or(|revision| !valid_revision(revision))
    {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Cross-database Relation target revision is required",
        ));
    }
    Ok(operation_id)
}

fn validate_result(
    result: &CreatedDatabaseProperty,
    request: &CreateDatabasePropertyRequest,
    operation_id: &str,
    steps: &[SchemaRecoveryStep],
) -> Result<(), Refusal> {
    if result.database_id != request.database_id
        || result.property_type != "relation"
        || result.operation_id.as_deref() != Some(operation_id)
        || !frontmatter::is_amby_id(&result.property_id)
        || !result
            .inverse_property_id
            .as_deref()
            .is_some_and(frontmatter::is_amby_id)
        || result.name != request.name.trim()
        || result.manifest_revision != steps[0].target_revision
    {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation schema recovery outcome",
        ));
    }
    if result.inverse_property_id.as_deref() == Some(result.property_id.as_str()) {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Relation schema outcome reuses its property ID",
        ));
    }
    if result.manifest_revisions.len() != steps.len() {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Relation schema outcome revisions do not match steps",
        ));
    }
    let expected = steps
        .iter()
        .map(|step| (step.database_id.as_str(), step.target_revision.as_str()))
        .collect::<BTreeMap<_, _>>();
    let actual = result
        .manifest_revisions
        .iter()
        .map(|revision| {
            if !frontmatter::is_amby_id(&revision.database_id)
                || !valid_revision(&revision.revision)
            {
                return Err(Refusal::new(
                    FailureReason::RelationInvalid,
                    "Invalid Relation schema manifest revision",
                ));
            }
            Ok((revision.database_id.as_str(), revision.revision.as_str()))
        })
        .collect::<Result<BTreeMap<_, _>, _>>()?;
    if actual != expected {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Relation schema outcome revisions do not match steps",
        ));
    }
    Ok(())
}

fn validate_v1_journal(journal: &SchemaRecoveryJournal, path: &Path) -> Result<(), Refusal> {
    if journal.format != RECOVERY_FORMAT
        || journal.format_version != RECOVERY_VERSION
        || !valid_operation_id(&journal.operation_id)
        || path.file_stem().and_then(|name| name.to_str()) != Some(&journal.operation_id)
        || !matches!(
            journal.status.as_str(),
            "planned" | "inProgress" | "completed" | "rolledBack"
        )
        || journal.steps.is_empty()
        || journal.steps.len() > MAX_STEPS
        || request_revision(&journal.request)? != journal.request_revision
    {
        return Err(Refusal::new(
            FailureReason::RecoveryRequired,
            "Invalid or unsupported Relation schema recovery journal",
        ));
    }
    let request: CreateDatabasePropertyRequest = serde_json::from_value(journal.request.clone())?;
    let operation_id = validate_request(&request)?;
    if operation_id != journal.operation_id {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Relation schema operationId does not match journal",
        ));
    }
    let target = target_database_id(&request)
        .ok_or_else(|| Refusal::new(FailureReason::RelationInvalid, "Missing Relation target"))?;
    let mut databases = BTreeSet::new();
    let mut paths = BTreeSet::new();
    for (index, step) in journal.steps.iter().enumerate() {
        if !frontmatter::is_amby_id(&step.database_id)
            || !valid_revision(&step.original_revision)
            || !valid_revision(&step.target_revision)
            || step.original_revision == step.target_revision
            || !matches!(step.status.as_str(), "planned" | "applied" | "rolledBack")
            || (journal.status == "completed" && step.status != "applied")
            || (journal.status == "rolledBack" && step.status != "rolledBack")
            || step.backup_path != format!("{RECOVERY_ROOT}/{}/{index}.bin", journal.operation_id)
        {
            return Err(Refusal::new(
                FailureReason::RelationInvalid,
                "Invalid Relation schema recovery step",
            ));
        }
        manifest_path_shape(&step.manifest_path)?;
        if !databases.insert(step.database_id.as_str())
            || !paths.insert(step.manifest_path.as_str())
        {
            return Err(Refusal::new(
                FailureReason::RelationInvalid,
                "Duplicate Relation schema recovery step",
            ));
        }
    }
    let source = &journal.steps[0];
    if source.database_id != request.database_id
        || source.original_revision != request.expected_manifest_revision
        || (target == request.database_id && journal.steps.len() != 1)
        || (target != request.database_id
            && (journal.steps.len() != 2 || journal.steps[1].database_id != target))
    {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation schema recovery source or target",
        ));
    }
    if target != request.database_id
        && journal.steps[1].original_revision
            != request
                .expected_target_manifest_revision
                .as_deref()
                .unwrap_or_default()
    {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation schema target revision",
        ));
    }
    if let Some(result) = journal.result.as_ref() {
        let result: CreatedDatabaseProperty = serde_json::from_value(result.clone())?;
        validate_result(
            &result,
            &request,
            journal.operation_id.as_str(),
            &journal.steps,
        )?;
    } else if journal.status != "rolledBack" {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Relation schema recovery outcome is missing",
        ));
    }
    Ok(())
}

fn validate_journal(journal: &SchemaRecoveryJournal, path: &Path) -> Result<(), Refusal> {
    match journal.format_version {
        RECOVERY_VERSION => validate_v1_journal(journal, path),
        TYPE_CHANGE_VERSION => validate_v2_journal(journal, path),
        _ => Err(Refusal::new(
            FailureReason::RecoveryRequired,
            "Invalid or unsupported Relation schema recovery journal",
        )),
    }
}

fn type_change_request_value(
    request: &ChangeDatabasePropertyTypeRequest,
) -> Result<Value, Refusal> {
    serde_json::to_value(request)
        .map_err(|error| Refusal::new(FailureReason::Failed, error.to_string()))
}

fn type_change_journal_request(
    request: &ChangeDatabasePropertyTypeRequest,
) -> Result<Value, Refusal> {
    Ok(serde_json::json!({
        "kind": "changePropertyType",
        "payload": type_change_request_value(request)?,
    }))
}

fn type_change_request_revision(request: &Value) -> Result<String, Refusal> {
    let mut request = request.clone();
    let payload = request
        .as_object_mut()
        .and_then(|object| object.get_mut("payload"))
        .and_then(Value::as_object_mut)
        .ok_or_else(|| {
            Refusal::new(
                FailureReason::RelationInvalid,
                "Invalid Relation property-type request",
            )
        })?;
    payload.remove("expectedGeneration");
    let bytes = serde_json::to_vec(&request)?;
    Ok(raw_revision(&bytes))
}

fn validate_v2_result(
    result: &ChangedDatabasePropertyType,
    request: &ChangeDatabasePropertyTypeRequest,
    operation_id: &str,
    steps: &[SchemaRecoveryStep],
) -> Result<(), Refusal> {
    if result.database_id != request.database_id
        || result.property_id != request.property_id
        || result.property_type != request.property_type
        || result.operation_id.as_deref() != Some(operation_id)
        || !frontmatter::is_amby_id(&result.property_id)
        || result.manifest_revision != steps[0].target_revision
        || result.manifest_revisions.len() != steps.len()
    {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation property-type recovery outcome",
        ));
    }
    if let Some(inverse) = result.inverse_property_id.as_deref() {
        if !frontmatter::is_amby_id(inverse) || inverse == result.property_id {
            return Err(Refusal::new(
                FailureReason::RelationInvalid,
                "Invalid Relation property-type inverse ID",
            ));
        }
    }
    let expected = steps
        .iter()
        .map(|step| (step.database_id.as_str(), step.target_revision.as_str()))
        .collect::<BTreeMap<_, _>>();
    let actual = result
        .manifest_revisions
        .iter()
        .map(|revision| {
            if !frontmatter::is_amby_id(&revision.database_id)
                || !valid_revision(&revision.revision)
            {
                return Err(Refusal::new(
                    FailureReason::RelationInvalid,
                    "Invalid Relation property-type manifest revision",
                ));
            }
            Ok((revision.database_id.as_str(), revision.revision.as_str()))
        })
        .collect::<Result<BTreeMap<_, _>, _>>()?;
    if actual != expected {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Relation property-type outcome revisions do not match steps",
        ));
    }
    Ok(())
}

fn validate_v2_journal(journal: &SchemaRecoveryJournal, path: &Path) -> Result<(), Refusal> {
    if journal.format != RECOVERY_FORMAT
        || journal.format_version != TYPE_CHANGE_VERSION
        || !valid_operation_id(&journal.operation_id)
        || path.file_stem().and_then(|name| name.to_str()) != Some(&journal.operation_id)
        || !matches!(
            journal.status.as_str(),
            "planned" | "inProgress" | "completed" | "rolledBack"
        )
        || journal.steps.is_empty()
        || journal.steps.len() > TYPE_CHANGE_MAX_STEPS
        || type_change_request_revision(&journal.request)? != journal.request_revision
    {
        return Err(Refusal::new(
            FailureReason::RecoveryRequired,
            "Invalid or unsupported Relation property-type recovery journal",
        ));
    }
    let object = journal.request.as_object().ok_or_else(|| {
        Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation property-type request",
        )
    })?;
    if object.get("kind").and_then(Value::as_str) != Some("changePropertyType") {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation property-type request kind",
        ));
    }
    let request: ChangeDatabasePropertyTypeRequest =
        serde_json::from_value(object.get("payload").cloned().ok_or_else(|| {
            Refusal::new(
                FailureReason::RelationInvalid,
                "Missing Relation property-type request payload",
            )
        })?)?;
    let operation_id = request
        .operation_id
        .as_deref()
        .filter(|id| valid_operation_id(id))
        .ok_or_else(|| {
            Refusal::new(
                FailureReason::RelationInvalid,
                "Relation property-type operationId is required",
            )
        })?;
    if operation_id != journal.operation_id
        || !frontmatter::is_amby_id(&request.database_id)
        || !frontmatter::is_amby_id(&request.property_id)
        || !valid_revision(&request.expected_manifest_revision)
    {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation property-type request",
        ));
    }
    let mut expected_related = BTreeMap::new();
    for revision in &request.expected_related_manifest_revisions {
        if !frontmatter::is_amby_id(&revision.database_id)
            || revision.database_id == request.database_id
            || !valid_revision(&revision.revision)
            || expected_related
                .insert(revision.database_id.as_str(), revision.revision.as_str())
                .is_some()
        {
            return Err(Refusal::new(
                FailureReason::RelationInvalid,
                "Invalid related Relation manifest revision",
            ));
        }
    }
    let mut database_ids = BTreeSet::new();
    let mut paths = BTreeSet::new();
    for (index, step) in journal.steps.iter().enumerate() {
        if !frontmatter::is_amby_id(&step.database_id)
            || !valid_revision(&step.original_revision)
            || !valid_revision(&step.target_revision)
            || step.original_revision == step.target_revision
            || !matches!(step.status.as_str(), "planned" | "applied" | "rolledBack")
            || (journal.status == "completed" && step.status != "applied")
            || (journal.status == "rolledBack" && step.status != "rolledBack")
            || step.backup_path != format!("{RECOVERY_ROOT}/{}/{index}.bin", journal.operation_id)
            || !database_ids.insert(step.database_id.as_str())
            || !paths.insert(step.manifest_path.as_str())
        {
            return Err(Refusal::new(
                FailureReason::RelationInvalid,
                "Invalid Relation property-type recovery step",
            ));
        }
        manifest_path_shape(&step.manifest_path)?;
    }
    let source = &journal.steps[0];
    if source.database_id != request.database_id
        || source.original_revision != request.expected_manifest_revision
    {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation property-type recovery source",
        ));
    }
    let actual_related = journal
        .steps
        .iter()
        .skip(1)
        .map(|step| (step.database_id.as_str(), step.original_revision.as_str()))
        .collect::<BTreeMap<_, _>>();
    for (database_id, revision) in actual_related {
        if expected_related.get(database_id).copied() != Some(revision) {
            return Err(Refusal::new(
                FailureReason::RelationInvalid,
                "Related Relation manifest revisions do not match steps",
            ));
        }
    }
    if let Some(result) = journal.result.as_ref() {
        let result: ChangedDatabasePropertyType = serde_json::from_value(result.clone())?;
        validate_v2_result(&result, &request, operation_id, &journal.steps)?;
    } else if journal.status != "rolledBack" {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Relation property-type recovery outcome is missing",
        ));
    }
    Ok(())
}

fn read_journal_with_revision(path: &Path) -> Result<(SchemaRecoveryJournal, String), Refusal> {
    if fs::metadata(path).map_err(Refusal::io)?.len() > MAX_JSON_BYTES as u64 {
        return Err(Refusal::new(
            FailureReason::RecoveryRequired,
            "Relation schema recovery journal is too large",
        ));
    }
    let bytes = fs::read(path).map_err(Refusal::io)?;
    let journal = serde_json::from_slice(&bytes).map_err(|error| {
        Refusal::new(
            FailureReason::RecoveryRequired,
            format!("Invalid Relation schema recovery journal: {error}"),
        )
    })?;
    validate_journal(&journal, path)?;
    Ok((journal, raw_revision(&bytes)))
}

fn read_journal(path: &Path) -> Result<SchemaRecoveryJournal, Refusal> {
    read_journal_with_revision(path).map(|(journal, _)| journal)
}

fn journal_database_ids(journal: &SchemaRecoveryJournal) -> BTreeSet<String> {
    journal
        .steps
        .iter()
        .map(|step| step.database_id.clone())
        .collect()
}

fn read_journal_entries(vault: &Path) -> (Vec<SchemaJournal>, Vec<BlockedRecoveryJournal>) {
    let mut loaded = Vec::new();
    let mut blocked = Vec::new();
    let vault = match vault.canonicalize() {
        Ok(vault) => vault,
        Err(error) => {
            blocked.push(BlockedRecoveryJournal {
                namespace: RecoveryNamespace::RelationSchema,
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
                namespace: RecoveryNamespace::RelationSchema,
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
                namespace: RecoveryNamespace::RelationSchema,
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
                namespace: RecoveryNamespace::RelationSchema,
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
                namespace: RecoveryNamespace::RelationSchema,
                operation_id: "unknown".to_owned(),
                scope: BlockedDatabaseScope::All,
                detail: error.to_string(),
            }),
        }
    }
    paths.sort();
    for path in paths {
        if path.extension().and_then(|extension| extension.to_str()) != Some("json") {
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
                    namespace: RecoveryNamespace::RelationSchema,
                    operation_id: op_id,
                    scope: BlockedDatabaseScope::All,
                    detail: error.message,
                });
                continue;
            }
        };
        if let Err(error) = guarded_path(&vault, &relative) {
            blocked.push(BlockedRecoveryJournal {
                namespace: RecoveryNamespace::RelationSchema,
                operation_id: op_id,
                scope: BlockedDatabaseScope::All,
                detail: error.message,
            });
            continue;
        }
        match read_journal_with_revision(&path) {
            Ok((journal, persisted_revision)) => loaded.push(SchemaJournal {
                vault: vault.clone(),
                path,
                persisted_revision,
                journal,
            }),
            Err(error) => blocked.push(BlockedRecoveryJournal {
                namespace: RecoveryNamespace::RelationSchema,
                operation_id: op_id,
                scope: BlockedDatabaseScope::All,
                detail: error.message,
            }),
        }
    }
    (loaded, blocked)
}

fn resolve_manifest_path(
    vault: &Path,
    database_id: &str,
    expected_path: &Path,
) -> Result<(), Refusal> {
    let discovery = super::discovery::discover_vault(vault)?;
    let matches = discovery
        .databases
        .iter()
        .filter(|database| database.database_id == database_id)
        .collect::<Vec<_>>();
    if matches.len() != 1 {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            format!("Relation schema database identity is ambiguous for {database_id}"),
        ));
    }
    let actual = matches[0].manifest_path.canonicalize()?;
    let expected = expected_path.canonicalize()?;
    if actual != expected {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Relation schema manifest path no longer resolves to its database",
        ));
    }
    Ok(())
}

fn parse_manifest_identity(bytes: &[u8], database_id: &str) -> Result<(), Refusal> {
    let parsed = parse_manifest(bytes)?;
    if parsed.value.database_id != database_id {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Relation schema manifest database identity mismatch",
        ));
    }
    Ok(())
}

impl SchemaJournal {
    fn check_revision(&self) -> Result<(), Refusal> {
        let path = journal_path(&self.vault, &self.journal.operation_id)?;
        if path != self.path {
            return Err(Refusal::new(
                FailureReason::RelationInvalid,
                "Relation schema journal path changed",
            ));
        }
        let bytes = fs::read(&path).map_err(Refusal::io)?;
        if raw_revision(&bytes) != self.persisted_revision {
            return Err(Refusal::new(
                FailureReason::RecoveryRequired,
                "Relation schema recovery journal changed externally",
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

    fn applied(&mut self, index: usize) -> Result<(), Refusal> {
        self.journal.steps[index].status = "applied".to_owned();
        self.write()
    }

    fn completed(&mut self) -> Result<(), Refusal> {
        self.journal.status = "completed".to_owned();
        self.write()
    }

    fn rolled_back(&mut self) -> Result<(), Refusal> {
        for step in &mut self.journal.steps {
            step.status = "rolledBack".to_owned();
        }
        self.journal.status = "rolledBack".to_owned();
        self.journal.result = None;
        self.write()
    }
}

fn build_journal(
    vault: &Path,
    request: &CreateDatabasePropertyRequest,
    writes: &[SchemaPlannedWrite],
    result: &CreatedDatabaseProperty,
) -> Result<(SchemaRecoveryJournal, PathBuf), Refusal> {
    let operation_id = validate_request(request)?;
    if writes.is_empty() || writes.len() > MAX_STEPS {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation schema write plan",
        ));
    }
    let vault = vault.canonicalize().map_err(Refusal::io)?;
    let journal_path = journal_path(&vault, operation_id)?;
    let request_value = request_value(request)?;
    let mut seen_database_ids = BTreeSet::new();
    let mut seen_paths = BTreeSet::new();
    let steps = writes
        .iter()
        .enumerate()
        .map(|(index, write)| {
            if !frontmatter::is_amby_id(&write.database_id)
                || !seen_database_ids.insert(write.database_id.as_str())
                || crate::paths::confine(&vault, &write.path).map_err(Refusal::storage)?
                    != write.path
            {
                return Err(Refusal::new(
                    FailureReason::RelationInvalid,
                    "Invalid Relation schema write plan",
                ));
            }
            let relative = relative_string(&vault, &write.path)?;
            manifest_path_shape(&relative)?;
            if !seen_paths.insert(relative.clone()) {
                return Err(Refusal::new(
                    FailureReason::RelationInvalid,
                    "Duplicate Relation schema manifest path",
                ));
            }
            Ok(SchemaRecoveryStep {
                database_id: write.database_id.clone(),
                manifest_path: relative,
                backup_path: format!("{RECOVERY_ROOT}/{operation_id}/{index}.bin"),
                original_revision: raw_revision(&write.pre_bytes),
                target_revision: raw_revision(&write.post_bytes),
                status: "planned".to_owned(),
                extra: Default::default(),
            })
        })
        .collect::<Result<Vec<_>, Refusal>>()?;
    let journal = SchemaRecoveryJournal {
        format: RECOVERY_FORMAT.to_owned(),
        format_version: RECOVERY_VERSION,
        operation_id: operation_id.to_owned(),
        request_revision: request_revision(&request_value)?,
        request: request_value,
        status: "inProgress".to_owned(),
        steps,
        result: Some(serde_json::to_value(result)?),
        extra: Default::default(),
    };
    validate_journal(&journal, &journal_path)?;
    validate_result(result, request, operation_id, &journal.steps)?;
    Ok((journal, journal_path))
}

fn build_type_change_journal(
    vault: &Path,
    request: &ChangeDatabasePropertyTypeRequest,
    writes: &[SchemaPlannedWrite],
    result: &ChangedDatabasePropertyType,
) -> Result<(SchemaRecoveryJournal, PathBuf), Refusal> {
    let operation_id = request
        .operation_id
        .as_deref()
        .filter(|id| valid_operation_id(id))
        .ok_or_else(|| {
            Refusal::new(
                FailureReason::RelationInvalid,
                "Relation property-type operationId is required",
            )
        })?;
    if writes.is_empty() || writes.len() > TYPE_CHANGE_MAX_STEPS {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation property-type write plan",
        ));
    }
    let vault = vault.canonicalize().map_err(Refusal::io)?;
    let journal_path = journal_path(&vault, operation_id)?;
    let request_value = type_change_journal_request(request)?;
    let mut seen_database_ids = BTreeSet::new();
    let mut seen_paths = BTreeSet::new();
    let steps = writes
        .iter()
        .enumerate()
        .map(|(index, write)| {
            if !frontmatter::is_amby_id(&write.database_id)
                || !seen_database_ids.insert(write.database_id.as_str())
                || crate::paths::confine(&vault, &write.path).map_err(Refusal::storage)?
                    != write.path
            {
                return Err(Refusal::new(
                    FailureReason::RelationInvalid,
                    "Invalid Relation property-type write plan",
                ));
            }
            let relative = relative_string(&vault, &write.path)?;
            manifest_path_shape(&relative)?;
            if !seen_paths.insert(relative.clone()) {
                return Err(Refusal::new(
                    FailureReason::RelationInvalid,
                    "Duplicate Relation property-type manifest path",
                ));
            }
            Ok(SchemaRecoveryStep {
                database_id: write.database_id.clone(),
                manifest_path: relative,
                backup_path: format!("{RECOVERY_ROOT}/{operation_id}/{index}.bin"),
                original_revision: raw_revision(&write.pre_bytes),
                target_revision: raw_revision(&write.post_bytes),
                status: "planned".to_owned(),
                extra: Default::default(),
            })
        })
        .collect::<Result<Vec<_>, Refusal>>()?;
    let journal = SchemaRecoveryJournal {
        format: RECOVERY_FORMAT.to_owned(),
        format_version: TYPE_CHANGE_VERSION,
        operation_id: operation_id.to_owned(),
        request_revision: type_change_request_revision(&request_value)?,
        request: request_value,
        status: "inProgress".to_owned(),
        steps,
        result: Some(serde_json::to_value(result)?),
        extra: Default::default(),
    };
    validate_journal(&journal, &journal_path)?;
    validate_v2_result(result, request, operation_id, &journal.steps)?;
    Ok((journal, journal_path))
}

fn preflight_publication(
    vault: &Path,
    request: &CreateDatabasePropertyRequest,
    writes: &[SchemaPlannedWrite],
    journal: &SchemaRecoveryJournal,
) -> Result<(), Refusal> {
    preflight_schema_writes(vault, writes, journal)?;
    let target = target_database_id(request)
        .ok_or_else(|| Refusal::new(FailureReason::RelationInvalid, "Missing Relation target"))?;
    if journal.steps[0].database_id != request.database_id
        || journal.steps.len() != if target == request.database_id { 1 } else { 2 }
    {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Relation schema write plan does not match request",
        ));
    }
    Ok(())
}

fn preflight_schema_writes(
    vault: &Path,
    writes: &[SchemaPlannedWrite],
    journal: &SchemaRecoveryJournal,
) -> Result<(), Refusal> {
    if writes.len() != journal.steps.len() || writes.is_empty() {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Relation schema write plan does not match journal",
        ));
    }
    for (step, write) in journal.steps.iter().zip(writes) {
        let path = guarded_path(vault, &step.manifest_path)?;
        if path != write.path {
            return Err(Refusal::new(
                FailureReason::RelationInvalid,
                "Relation schema manifest path changed",
            ));
        }
        resolve_manifest_path(vault, &step.database_id, &path)?;
        let current = fs::read(&path).map_err(Refusal::io)?;
        if current != write.pre_bytes || raw_revision(&current) != step.original_revision {
            return Err(Refusal::new(
                FailureReason::RevisionConflict,
                "Relation schema manifest revision conflict",
            ));
        }
        parse_manifest_identity(&current, &step.database_id)?;
        parse_manifest_identity(&write.post_bytes, &step.database_id)?;
    }
    Ok(())
}

fn quarantine_orphan_dir(recovery_root: &Path, dir: &Path) -> Result<PathBuf, Refusal> {
    use crate::recovery_quarantine::{move_into_quarantine, QuarantineError};

    let name = dir
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .ok_or_else(|| {
            Refusal::new(
                FailureReason::RecoveryRequired,
                "Cannot quarantine orphan Relation schema backup directory without a name",
            )
        })?;
    if name == "quarantine" {
        return Err(Refusal::new(
            FailureReason::RecoveryRequired,
            "Refusing to quarantine the Relation schema quarantine directory itself",
        ));
    }
    let quarantine = recovery_root.join("quarantine");
    let mut targets = move_into_quarantine(&quarantine, &[dir]).map_err(|error| match error {
        QuarantineError::MissingName => Refusal::new(
            FailureReason::RecoveryRequired,
            "Cannot quarantine orphan Relation schema backup directory without a name",
        ),
        QuarantineError::CreateDir(_) => Refusal::new(
            FailureReason::RecoveryRequired,
            format!("Cannot create Relation schema quarantine directory for '{name}'"),
        ),
        QuarantineError::ExhaustedNames => Refusal::new(
            FailureReason::RecoveryRequired,
            format!("No free quarantine name for orphan Relation schema backup directory '{name}'"),
        ),
        QuarantineError::Rename(_) => Refusal::new(
            FailureReason::RecoveryRequired,
            format!("Cannot quarantine orphan Relation schema backup directory '{name}'"),
        ),
    })?;
    let target = targets.pop().ok_or_else(|| {
        Refusal::new(
            FailureReason::RecoveryRequired,
            format!("Cannot quarantine orphan Relation schema backup directory '{name}'"),
        )
    })?;
    tracing::warn!(
        event = "relation_schema_orphan_backup_quarantined",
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
    if backup_root.try_exists().map_err(Refusal::io)? {
        if journal_path.try_exists().map_err(Refusal::io)? {
            return Err(Refusal::new(
                FailureReason::RecoveryRequired,
                "Relation schema operation requires recovery before retrying",
            ));
        }
        quarantine_orphan_dir(recovery_root, backup_root)?;
    }
    crate::atomic_fs::create_dir_with_retry(backup_root).map_err(|error| {
        Refusal::io(error).context("Cannot create Relation schema backup directory")
    })?;
    guarded_path(vault, backup_root_relative)?;
    // Flush newly-created recovery ancestors before publishing backup files.
    for relative in [".amby", ".amby/recovery", RECOVERY_ROOT] {
        let directory = guarded_path(vault, relative)?;
        sync_directory(directory.parent().ok_or_else(|| {
            Refusal::new(
                FailureReason::RelationInvalid,
                "Invalid Relation schema recovery directory",
            )
        })?)?;
    }
    sync_directory(backup_root)?;
    Ok(())
}

fn prepare_journal(
    vault: &Path,
    request: &CreateDatabasePropertyRequest,
    writes: &[SchemaPlannedWrite],
    result: &CreatedDatabaseProperty,
) -> Result<SchemaJournal, Refusal> {
    let vault = vault.canonicalize().map_err(Refusal::io)?;
    let (journal, path) = build_journal(&vault, request, writes, result)?;
    preflight_publication(&vault, request, writes, &journal)?;
    let bytes = journal_bytes(&journal)?;
    // Preserve the same raw history snapshots as ordinary schema writes. A
    // snapshot is created only after every planned manifest has passed its
    // preflight check and before creating any recovery directory or replacing
    // any manifest, so a crash during snapshotting leaves no orphan backup dir.
    for write in writes {
        crate::history::snapshot_before_write(
            &vault,
            &write.path,
            &write.post_bytes,
            "database-schema",
        )
        .map_err(Refusal::storage)?;
    }
    let backup_root_relative = format!("{RECOVERY_ROOT}/{}", journal.operation_id);
    let backup_root = guarded_path(&vault, &backup_root_relative)?;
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
        if fs::read(&backup).map_err(Refusal::io)? != write.pre_bytes {
            return Err(Refusal::new(
                FailureReason::RelationInvalid,
                "Relation schema backup verification failed",
            ));
        }
    }
    sync_directory(&backup_root)?;
    // The durable operation outcome is visible before any manifest can be
    // replaced. A crash while creating a backup leaves no journal and only
    // orphaned recovery bytes; a crash after this point is recoverable.
    create_new(&path, &bytes)?;
    sync_directory(&recovery_root)?;
    let persisted_revision = raw_revision(&bytes);
    Ok(SchemaJournal {
        vault,
        path,
        persisted_revision,
        journal,
    })
}

fn prepare_type_change_journal(
    vault: &Path,
    request: &ChangeDatabasePropertyTypeRequest,
    writes: &[SchemaPlannedWrite],
    result: &ChangedDatabasePropertyType,
) -> Result<SchemaJournal, Refusal> {
    let vault = vault.canonicalize().map_err(Refusal::io)?;
    let (journal, path) = build_type_change_journal(&vault, request, writes, result)?;
    preflight_schema_writes(&vault, writes, &journal)?;
    let bytes = journal_bytes(&journal)?;
    for write in writes {
        crate::history::snapshot_before_write(
            &vault,
            &write.path,
            &write.post_bytes,
            "database-schema",
        )
        .map_err(Refusal::storage)?;
    }
    let backup_root_relative = format!("{RECOVERY_ROOT}/{}", journal.operation_id);
    let backup_root = guarded_path(&vault, &backup_root_relative)?;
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
        if fs::read(&backup).map_err(Refusal::io)? != write.pre_bytes {
            return Err(Refusal::new(
                FailureReason::RelationInvalid,
                "Relation schema backup verification failed",
            ));
        }
    }
    sync_directory(&backup_root)?;
    create_new(&path, &bytes)?;
    sync_directory(&recovery_root)?;
    Ok(SchemaJournal {
        vault,
        path,
        persisted_revision: raw_revision(&bytes),
        journal,
    })
}

fn rollback_written(
    journal: &SchemaJournal,
    writes: &[SchemaPlannedWrite],
    written: &[usize],
) -> Vec<Refusal> {
    let mut errors = Vec::new();
    for index in written.iter().rev().copied() {
        let write = &writes[index];
        let result = (|| {
            journal.check_revision()?;
            let relative = relative_string(&journal.vault, &write.path)?;
            let path = guarded_path(&journal.vault, &relative)?;
            if path != write.path {
                return Err(Refusal::new(
                    FailureReason::RecoveryRequired,
                    "manifest path changed; rollback refused",
                ));
            }
            let current = fs::read(&path).map_err(Refusal::io)?;
            if current == write.pre_bytes {
                return Ok(());
            }
            if current != write.post_bytes {
                return Err(Refusal::new(
                    FailureReason::RecoveryRequired,
                    "manifest changed externally; rollback refused",
                ));
            }
            Ok(crate::atomic_fs::replace_bytes(
                &journal.vault,
                &path,
                &current,
                &write.pre_bytes,
            )?)
        })();
        if let Err(error) = result {
            errors.push(Refusal::new(
                error.reason,
                format!("{}: {error}", write.database_id),
            ));
        }
    }
    errors
}

fn recheck_publication_state(
    journal: &SchemaJournal,
    writes: &[SchemaPlannedWrite],
    written: &[usize],
) -> Result<(), Refusal> {
    journal.check_revision()?;
    for (index, (step, write)) in journal.journal.steps.iter().zip(writes).enumerate() {
        let path = guarded_path(&journal.vault, &step.manifest_path)?;
        if path != write.path {
            return Err(Refusal::new(
                FailureReason::RevisionConflict,
                "Relation schema manifest path changed before publication",
            ));
        }
        resolve_manifest_path(&journal.vault, &step.database_id, &path)?;
        let current = fs::read(&path).map_err(Refusal::io)?;
        let expected = if written.contains(&index) {
            &write.post_bytes
        } else {
            &write.pre_bytes
        };
        if &current != expected {
            return Err(Refusal::new(
                FailureReason::RevisionConflict,
                "Relation schema manifest changed before publication",
            ));
        }
        parse_manifest_identity(&current, &step.database_id)?;
    }
    journal.check_revision()
}

fn publish_error(
    mut journal: SchemaJournal,
    writes: &[SchemaPlannedWrite],
    written: &[usize],
    watcher: &SelfWriteTracker,
    prepared: &crate::self_write::PreparedSelfWrite,
    error: Refusal,
) -> Result<(), Refusal> {
    watcher.cancel_prepared_write(prepared);
    let rollback_errors = rollback_written(&journal, writes, written);
    if rollback_errors.is_empty() {
        if let Err(journal_error) = journal.rolled_back() {
            let reason = publication_reason(&error, std::slice::from_ref(&journal_error));
            return Err(Refusal::new(reason, format!(
                "Relation schema publication failed: {error}; rollback completed but journal update failed: {journal_error}"
            )));
        }
        let reason = if error.reason == FailureReason::RecoveryRequired {
            FailureReason::RecoveryRequired
        } else {
            FailureReason::RolledBack
        };
        return Err(Refusal::new(
            reason,
            format!("Relation schema publication failed and rolled back: {error}"),
        ));
    }
    let reason = publication_reason(&error, &rollback_errors);
    let messages = rollback_errors
        .into_iter()
        .map(|error| error.message)
        .collect::<Vec<_>>();
    Err(Refusal::new(
        reason,
        format!(
            "Relation schema publication failed: {error}; rollback incomplete: {}",
            messages.join("; ")
        ),
    ))
}

// Preserve the desktop priority for compound publication errors without parsing nested paths.
fn publication_reason(error: &Refusal, rollback: &[Refusal]) -> FailureReason {
    rollback.iter().fold(
        FailureReason::RelationInvalid.combine(error.reason),
        |reason, failure| reason.combine(failure.reason),
    )
}

/// Publish all reciprocal Relation manifests with a durable, conditional
/// rollback journal.  The completed outcome is committed before watcher
/// confirmation; callers may record history only after this returns success.
fn publish_prepared(
    watcher: &SelfWriteTracker,
    operation_id: &str,
    mut journal: SchemaJournal,
    writes: &[SchemaPlannedWrite],
    publication_guard: impl Fn() -> Result<(), Refusal>,
) -> Result<(), Refusal> {
    let prepared = watcher.prepare_write(writes.iter().map(|write| {
        (
            write.path.clone(),
            crate::self_write::fingerprint_for_bytes(&write.post_bytes),
        )
    }));
    let mut written = Vec::new();
    for (index, write) in writes.iter().enumerate() {
        if let Err(error) = (|| {
            publication_guard()?;
            recheck_publication_state(&journal, writes, &written)?;
            let path = guarded_path(&journal.vault, &journal.journal.steps[index].manifest_path)?;
            if path != write.path {
                return Err(Refusal::new(
                    FailureReason::RevisionConflict,
                    "Relation schema manifest path changed before publication",
                ));
            }
            let current = fs::read(&path).map_err(Refusal::io)?;
            if current != write.pre_bytes {
                return Err(Refusal::new(
                    FailureReason::RevisionConflict,
                    "Relation schema manifest changed before publication",
                ));
            }
            // A write that failed may still have published its bytes, so it is rolled back too.
            // One refused because the manifest changed wrote nothing: that text is not ours.
            written.push(index);
            crate::atomic_fs::replace_bytes(
                &journal.vault,
                &path,
                &write.pre_bytes,
                &write.post_bytes,
            )
            .inspect_err(|error| {
                if *error == crate::atomic_fs::ReplaceError::Changed {
                    written.pop();
                }
            })?;
            let after = fs::read(&path).map_err(Refusal::io)?;
            if after != write.post_bytes {
                return Err(Refusal::new(
                    FailureReason::RelationInvalid,
                    "Relation schema manifest write verification failed",
                ));
            }
            journal.applied(index)
        })() {
            return publish_error(journal, writes, &written, watcher, &prepared, error);
        }
    }
    if let Err(error) =
        publication_guard().and_then(|()| recheck_publication_state(&journal, writes, &written))
    {
        return publish_error(journal, writes, &written, watcher, &prepared, error);
    }
    if let Err(error) = journal.completed() {
        watcher.cancel_prepared_write(&prepared);
        return Err(Refusal::new(FailureReason::RecoveryRequired, format!(
            "Relation schema files were written but completion could not be recorded for operation {operation_id}: {error}; recovery journal retained"
        )));
    }
    watcher.confirm_prepared_write(&prepared);
    Ok(())
}

pub(super) fn publish(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &CreateDatabasePropertyRequest,
    writes: &[SchemaPlannedWrite],
    result: &CreatedDatabaseProperty,
) -> Result<(), Refusal> {
    let operation_id = validate_request(request)?;
    if request.operation_id.as_deref() != Some(operation_id) {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Invalid Relation schema operationId",
        ));
    }
    let touched_ids: Vec<&str> = writes
        .iter()
        .map(|write| write.database_id.as_str())
        .collect();
    super::recovery_scope::ensure_databases_writable(vault, &touched_ids)?;
    // From the check of the plan to the last manifest: sync, the CLI and MCP wait, so a manifest
    // they changed is refused before there is a journal.
    let _text_write = crate::paths::hold_text_write(vault).map_err(Refusal::storage)?;
    let journal = prepare_journal(vault, request, writes, result)?;
    publish_prepared(watcher, operation_id, journal, writes, || Ok(()))
}

/// Return a durable completed result before the caller performs a source CAS.
/// Completed replay intentionally does not inspect current manifests or
/// backups: those are user-owned and may have changed after a successful run.
pub(super) fn replay(
    vault: &Path,
    request: &CreateDatabasePropertyRequest,
) -> Result<Option<CreatedDatabaseProperty>, Refusal> {
    let operation_id = validate_request(request)?;
    let vault = vault.canonicalize().map_err(Refusal::io)?;
    let path = journal_path(&vault, operation_id)?;
    if !path.try_exists().map_err(Refusal::io)? {
        return Ok(None);
    }
    let journal = read_journal(&path)?;
    if journal.request_revision != request_revision(&request_value(request)?)? {
        return Err(Refusal::value_as(
            ValueRefusal::OperationIdReused,
            FailureReason::RelationInvalid,
            "Relation schema operationId was already used for a different request",
        ));
    }
    match journal.status.as_str() {
        "completed" => {
            let result = journal.result.ok_or_else(|| {
                Refusal::new(
                    FailureReason::RelationInvalid,
                    "Completed Relation schema outcome is missing",
                )
            })?;
            let result: CreatedDatabaseProperty = serde_json::from_value(result)?;
            validate_result(&result, request, operation_id, &journal.steps)?;
            Ok(Some(result))
        }
        "rolledBack" => Err(Refusal::new(
            FailureReason::RolledBack,
            "Relation schema operation was rolled back; use a new operationId",
        )),
        _ => Err(Refusal::new(
            FailureReason::RecoveryRequired,
            "Relation schema operation requires recovery before retrying",
        )),
    }
}

pub(super) fn replay_type_change(
    vault: &Path,
    request: &ChangeDatabasePropertyTypeRequest,
) -> Result<Option<ChangedDatabasePropertyType>, Refusal> {
    let operation_id = request
        .operation_id
        .as_deref()
        .filter(|id| valid_operation_id(id))
        .ok_or_else(|| {
            Refusal::new(
                FailureReason::RelationInvalid,
                "Relation property-type operationId is required",
            )
        })?;
    let vault = vault.canonicalize().map_err(Refusal::io)?;
    let path = journal_path(&vault, operation_id)?;
    if !path.try_exists().map_err(Refusal::io)? {
        return Ok(None);
    }
    let journal = read_journal(&path)?;
    if journal.format_version != TYPE_CHANGE_VERSION {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            "Relation operationId belongs to a different operation kind",
        ));
    }
    let request_value = type_change_journal_request(request)?;
    if journal.request_revision != type_change_request_revision(&request_value)? {
        return Err(Refusal::value_as(
            ValueRefusal::OperationIdReused,
            FailureReason::RelationInvalid,
            "Relation property-type operationId was already used for a different request",
        ));
    }
    match journal.status.as_str() {
        "completed" => {
            let result = journal.result.ok_or_else(|| {
                Refusal::new(
                    FailureReason::RelationInvalid,
                    "Completed Relation property-type outcome is missing",
                )
            })?;
            let result: ChangedDatabasePropertyType = serde_json::from_value(result)?;
            validate_v2_result(&result, request, operation_id, &journal.steps)?;
            Ok(Some(result))
        }
        "rolledBack" => Err(Refusal::new(
            FailureReason::RolledBack,
            "Relation property-type operation was rolled back; use a new operationId",
        )),
        _ => Err(Refusal::new(
            FailureReason::RecoveryRequired,
            "Relation property-type operation requires recovery before retrying",
        )),
    }
}

pub(super) fn publish_type_change(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &ChangeDatabasePropertyTypeRequest,
    writes: &[SchemaPlannedWrite],
    result: &ChangedDatabasePropertyType,
) -> Result<(), Refusal> {
    let canonical_vault = vault.canonicalize().map_err(Refusal::io)?;
    let vault = canonical_vault.as_path();
    let operation_id = request
        .operation_id
        .as_deref()
        .filter(|id| valid_operation_id(id))
        .ok_or_else(|| {
            Refusal::new(
                FailureReason::RelationInvalid,
                "Relation property-type operationId is required",
            )
        })?;
    let touched_ids: Vec<&str> = writes
        .iter()
        .map(|write| write.database_id.as_str())
        .collect();
    super::recovery_scope::ensure_databases_writable(vault, &touched_ids)?;
    let _text_write = crate::paths::hold_text_write(vault).map_err(Refusal::storage)?;
    let readonly_guards = type_change_readonly_guards(vault, request, writes)?;
    recheck_readonly_guards(vault, &readonly_guards)?;
    let journal = prepare_type_change_journal(vault, request, writes, result)?;
    publish_prepared(watcher, operation_id, journal, writes, || {
        recheck_readonly_guards(vault, &readonly_guards)
    })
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
        if path.extension().and_then(|extension| extension.to_str()) != Some("json") {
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
            summary.paths.insert(step.manifest_path.clone());
            summary.paths.insert(step.backup_path.clone());
        }
    }
    summary
}

/// Whether the manifest of a step that is not in either planned state was certainly never replaced.
/// The steps go in order and each is recorded before the next one is written, so everything after
/// the first unrecorded step was not reached. That first step itself may have been written without
/// being recorded: a created property has a fresh ID, and a manifest without it holds nothing of
/// the operation. Without such an ID (a type change) the answer is no.
fn never_applied(journal: &SchemaRecoveryJournal, index: usize, current: &[u8]) -> bool {
    let planned = |step: &SchemaRecoveryStep| step.status == "planned";
    if !planned(&journal.steps[index]) {
        return false;
    }
    if journal.steps[..index].iter().any(planned) {
        return true;
    }
    if journal.format_version != RECOVERY_VERSION {
        return false;
    }
    let Some(result) = journal
        .result
        .clone()
        .and_then(|result| serde_json::from_value::<CreatedDatabaseProperty>(result).ok())
    else {
        return false;
    };
    let text = String::from_utf8_lossy(current);
    !text.contains(&result.property_id)
        && result
            .inverse_property_id
            .is_some_and(|id| !text.contains(&id))
}

fn preflight_restore(journal: &SchemaJournal) -> Result<Vec<RestoreStep>, Refusal> {
    journal.check_revision()?;
    let mut restore = Vec::new();
    for (index, step) in journal.journal.steps.iter().enumerate() {
        let path = guarded_path(&journal.vault, &step.manifest_path)?;
        let backup = guarded_path(&journal.vault, &step.backup_path)?;
        resolve_manifest_path(&journal.vault, &step.database_id, &path)?;
        let original = fs::read(&backup)
            .map_err(|error| Refusal::io(error).context("Relation schema backup unavailable"))?;
        if raw_revision(&original) != step.original_revision {
            return Err(Refusal::new(
                FailureReason::RelationInvalid,
                "Relation schema backup is corrupt",
            ));
        }
        parse_manifest_identity(&original, &step.database_id)?;
        let mut original = original;
        let current = fs::read(&path)
            .map_err(|error| Refusal::io(error).context("Relation schema manifest unavailable"))?;
        let current_revision = raw_revision(&current);
        if current_revision != step.original_revision && current_revision != step.target_revision {
            if never_applied(&journal.journal, index, &current) {
                // Nothing to undo here: the edit of the other program is what stays.
                original.clone_from(&current);
            } else {
                return Err(Refusal::new(
                    FailureReason::RelationInvalid,
                    "Relation schema manifest changed after the operation; recovery refused",
                ));
            }
        }
        parse_manifest_identity(&current, &step.database_id)?;
        restore.push(RestoreStep {
            path,
            original,
            current_revision,
        });
    }
    journal.check_revision()?;
    Ok(restore)
}

pub(crate) fn prepare_pending_relation_schemas(
    vault: &Path,
) -> (Vec<PendingSchemaRecovery>, Vec<BlockedRecoveryJournal>) {
    let (journals, mut blocked) = read_journal_entries(vault);
    let mut pending = Vec::new();
    let mut paths = BTreeSet::new();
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
                    namespace: RecoveryNamespace::RelationSchema,
                    operation_id: op_id,
                    scope: BlockedDatabaseScope::Databases(db_ids),
                    detail: error.message,
                });
                continue;
            }
        };
        let overlaps = restore.iter().any(|step| paths.contains(&step.path));
        if overlaps {
            blocked.push(BlockedRecoveryJournal {
                namespace: RecoveryNamespace::RelationSchema,
                operation_id: op_id,
                scope: BlockedDatabaseScope::Databases(db_ids),
                detail: "Overlapping pending Relation schema journals".to_owned(),
            });
            continue;
        }
        for step in &restore {
            paths.insert(step.path.clone());
        }
        pending.push(PendingSchemaRecovery { journal, restore });
    }
    // Orphans only hold copies of manifests that were never replaced. Moving
    // them is housekeeping and must never block opening the vault.
    if let Err(error) = quarantine_orphan_backup_dirs(vault) {
        tracing::warn!(
            event = "relation_schema_orphan_backup_quarantine_failed",
            detail = %error.message
        );
    }
    (pending, blocked)
}

fn restore_single_schema(
    journal: &mut SchemaJournal,
    restore: Vec<RestoreStep>,
) -> Result<(), Refusal> {
    for (index, step) in restore.into_iter().enumerate().rev() {
        journal.check_revision()?;
        let relative = relative_string(&journal.vault, &step.path)?;
        let path = guarded_path(&journal.vault, &relative)?;
        let current = fs::read(&path).map_err(Refusal::io)?;
        if raw_revision(&current) != step.current_revision {
            return Err(Refusal::new(
                FailureReason::RelationInvalid,
                "Relation schema manifest changed during recovery",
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

pub(crate) fn restore_prepared_relation_schemas(
    pending: Vec<PendingSchemaRecovery>,
    blocked_scope: &mut BlockedDatabaseScope,
) -> (usize, Vec<BlockedRecoveryJournal>) {
    let mut restored = 0;
    let mut blocked = Vec::new();
    for PendingSchemaRecovery {
        mut journal,
        restore,
    } in pending
    {
        let op_id = journal.journal.operation_id.clone();
        let db_ids = journal_database_ids(&journal.journal);
        if blocked_scope.blocks_any(db_ids.iter().map(String::as_str)) {
            blocked.push(BlockedRecoveryJournal {
                namespace: RecoveryNamespace::RelationSchema,
                operation_id: op_id,
                scope: BlockedDatabaseScope::Databases(db_ids),
                detail: "Deferred because an affected database has a blocked recovery journal"
                    .to_owned(),
            });
            continue;
        }
        match restore_single_schema(&mut journal, restore) {
            Ok(()) => restored += 1,
            Err(error) => {
                blocked_scope.extend_databases(db_ids.iter().cloned());
                blocked.push(BlockedRecoveryJournal {
                    namespace: RecoveryNamespace::RelationSchema,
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
pub(crate) fn recover_pending_relation_schemas(vault: &Path) -> Result<usize, Refusal> {
    let (pending, mut blocked) = prepare_pending_relation_schemas(vault);
    if let Some(first) = blocked.first() {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            first.detail.clone(),
        ));
    }
    let mut scope = BlockedDatabaseScope::default();
    let (count, restore_blocked) = restore_prepared_relation_schemas(pending, &mut scope);
    blocked.extend(restore_blocked);
    if let Some(first) = blocked.first() {
        return Err(Refusal::new(
            FailureReason::RelationInvalid,
            first.detail.clone(),
        ));
    }
    Ok(count)
}

#[cfg(test)]
#[path = "relation_schema_recovery_test.rs"]
mod tests;
