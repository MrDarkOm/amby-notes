//! The durable journal of a workshop operation (`.amby/recovery/creative/`).
//!
//! The journal is data only: IDs, relative paths and one precomputed answer.
//! It is written before the first artifact exists, so a crash can always be
//! cleaned up, and it is untrusted input when read back.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::model::ProjectError;
use super::presets::PlannedTemplate;
use crate::database::failure::{FailureReason, Refusal};
use crate::database::mutations::NewDatabaseExtras;
use crate::durable::{self, valid_operation_id};
use crate::frontmatter;

pub const JOURNAL_FORMAT: &str = "amby-creative-operation";
pub const JOURNAL_VERSION: u64 = 1;
pub const STATUS_IN_PROGRESS: &str = "inProgress";
pub const STATUS_COMPLETED: &str = "completed";

pub const OP_CREATE_WORKSHOP: &str = "createWorkshop";
pub const OP_INIT_WORKSHOP: &str = "initWorkshop";
pub const OP_CREATE_STORY: &str = "createStory";
pub const OP_CREATE_SECTION: &str = "createSection";
pub const OP_UPDATE_WORKSHOP: &str = "updateWorkshop";
pub const OP_REMOVE_SECTION: &str = "removeSection";
pub const OP_REORDER_SECTIONS: &str = "reorderSections";
pub const OP_UPDATE_TEXT_LEVELS: &str = "updateTextLevels";
pub const OP_ADD_TEXT_STATUS: &str = "addTextStatus";
pub const OP_ADD_STORY_LINKS: &str = "addStoryLinks";
pub const OP_ENSURE_PLOT_LINKS: &str = "ensurePlotLinks";

const LABEL: &str = "Creative recovery";
const MAX_JOURNAL_BYTES: u64 = 256 * 1024;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PlannedSection {
    pub id: String,
    pub role: String,
    pub name: String,
    pub path: String,
    pub database_id: String,
    pub view_id: String,
    #[serde(default)]
    pub(crate) extras: NewDatabaseExtras,
    #[serde(default)]
    pub template: Option<PlannedTemplate>,
    /// The "Stories" relation the section starts with, recorded in the structure file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stories_property_id: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PlannedManifestWrite {
    pub manifest_path: String,
    pub pre_revision: String,
    pub post_revision: String,
    pub pre_text: String,
    pub post_text: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PlannedStory {
    pub story_id: String,
    pub folder_path: String,
    pub card_path: String,
    pub card_bytes: Vec<u8>,
    pub manifest_path: String,
    pub manifest_bytes: Vec<u8>,
    pub story_file_path: String,
    pub story_file_bytes: Vec<u8>,
    pub story_file_revision: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    #[serde(default)]
    pub workshop_id: Option<String>,
    #[serde(default)]
    pub workshop_path: Option<String>,
    #[serde(default)]
    pub creates_workshop_folder: bool,
    #[serde(default)]
    pub workshop_file_revision: Option<String>,
    #[serde(default)]
    pub sections: Vec<PlannedSection>,
    #[serde(default)]
    pub story: Option<PlannedStory>,
    #[serde(default)]
    pub story_file_path: Option<String>,
    #[serde(default)]
    pub story_file_revision: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub manifest_write: Option<PlannedManifestWrite>,
    /// The exact text (BOM included) the operation writes to `amby-workshop.json`, so a resume
    /// writes the same IDs. Absent in journals of operations that do not need it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workshop_file_text: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Journal {
    pub format: String,
    pub format_version: u64,
    pub operation_id: String,
    pub operation: String,
    pub request_revision: String,
    pub status: String,
    pub plan: Plan,
    pub expected_result: Value,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

pub fn journal_dir(vault: &Path) -> PathBuf {
    vault.join(".amby").join("recovery").join("creative")
}

pub fn legacy_journal_dir(vault: &Path) -> PathBuf {
    vault.join(".amby").join("recovery").join("projects")
}

pub fn journal_path(vault: &Path, operation_id: &str) -> PathBuf {
    journal_dir(vault).join(format!("{operation_id}.json"))
}

fn failure(message: impl Into<String>) -> ProjectError {
    ProjectError::failed("projectJournal", message)
}

pub fn journal_bytes(journal: &Journal) -> Result<Vec<u8>, ProjectError> {
    let mut bytes =
        serde_json::to_vec_pretty(journal).map_err(|error| failure(error.to_string()))?;
    bytes.push(b'\n');
    Ok(bytes)
}

pub fn validate_journal(journal: &Journal) -> Result<(), ProjectError> {
    if (journal.format != JOURNAL_FORMAT && journal.format != "amby-project-operation")
        || journal.format_version != JOURNAL_VERSION
    {
        return Err(failure("Unknown project journal format"));
    }
    if !valid_operation_id(&journal.operation_id) {
        return Err(failure("Invalid operation ID in project journal"));
    }
    if !matches!(
        journal.operation.as_str(),
        OP_CREATE_WORKSHOP
            | OP_INIT_WORKSHOP
            | OP_CREATE_STORY
            | OP_CREATE_SECTION
            | OP_UPDATE_WORKSHOP
            | OP_REMOVE_SECTION
            | OP_REORDER_SECTIONS
            | OP_UPDATE_TEXT_LEVELS
            | OP_ADD_TEXT_STATUS
            | OP_ADD_STORY_LINKS
            | OP_ENSURE_PLOT_LINKS
            | "createProject"
            | "updateProject"
    ) || !matches!(
        journal.status.as_str(),
        STATUS_IN_PROGRESS | STATUS_COMPLETED
    ) {
        return Err(failure("Unknown project journal state"));
    }
    if !durable::valid_revision(&journal.request_revision) {
        return Err(failure("Invalid revision in project journal"));
    }
    if let Some(path) = &journal.plan.workshop_path {
        durable::relative_components(path, LABEL).map_err(failure)?;
    }
    Ok(())
}

pub fn create_journal(vault: &Path, journal: &Journal) -> Result<(), ProjectError> {
    validate_journal(journal)?;
    let directory = journal_dir(vault);
    crate::atomic_fs::create_dir_all_with_retry(&directory)
        .map_err(|error| failure(error.to_string()))?;
    let path = journal_path(vault, &journal.operation_id);
    let bytes = journal_bytes(journal)?;
    durable::create_new(&path, &bytes, LABEL).map_err(failure)
}

pub fn replace_journal(vault: &Path, journal: &Journal) -> Result<(), ProjectError> {
    validate_journal(journal)?;
    let path = journal_path(vault, &journal.operation_id);
    let bytes = journal_bytes(journal)?;
    frontmatter::atomic_write_bytes(&path, &bytes).map_err(failure)
}

pub fn read_journal_file(path: &Path) -> Result<Option<Journal>, ProjectError> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(failure(error.to_string())),
    };
    if !metadata.is_file() {
        return Ok(None);
    }
    if metadata.len() > MAX_JOURNAL_BYTES {
        return Err(unreadable(
            path,
            "UNREADABLE_TOO_LARGE",
            "the file is too large",
        ));
    }
    let bytes = fs::read(path).map_err(|error| failure(error.to_string()))?;
    let journal: Journal = match serde_json::from_slice(&bytes) {
        Ok(parsed) => parsed,
        Err(error) => {
            return Err(unreadable(
                path,
                "UNREADABLE_NOT_JSON",
                &format!("it is not a journal: {error}"),
            ))
        }
    };
    if let Err(error) = validate_journal(&journal) {
        return Err(unreadable(path, "UNREADABLE_INVALID", &error.to_string()));
    }
    Ok(Some(journal))
}

/// A journal file that exists but cannot be read is recovery data nobody can interpret, so it is
/// neither skipped nor deleted: the caller gets `RecoveryRequired` naming the operation, and
/// activation moves the file (bytes intact) to the quarantine.
fn unreadable(path: &Path, code: &str, reason: &str) -> ProjectError {
    let operation_id = path
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_default();
    tracing::warn!(event = "project_journal_unreadable", code = code);
    ProjectError::RecoveryRequired {
        operation_id,
        message: format!("The project journal cannot be read: {reason}"),
    }
}

pub fn read_journal(vault: &Path, operation_id: &str) -> Result<Option<Journal>, ProjectError> {
    if !valid_operation_id(operation_id) {
        return Err(ProjectError::InvalidOperationId);
    }
    let creative_p = journal_path(vault, operation_id);
    if let Some(j) = read_journal_file(&creative_p)? {
        return Ok(Some(j));
    }
    let legacy_p = legacy_journal_dir(vault).join(format!("{operation_id}.json"));
    read_journal_file(&legacy_p)
}

pub fn remove_journal(vault: &Path, operation_id: &str) {
    if valid_operation_id(operation_id) {
        let _ = fs::remove_file(journal_path(vault, operation_id));
        let _ = fs::remove_file(legacy_journal_dir(vault).join(format!("{operation_id}.json")));
    }
}

// ---------------------------------------------------------------------------
// Databases held read-only by an unfinished recovery journal
//
// A workshop operation that writes into an existing database (a link property in its manifest,
// a card in the stories base, a text level) must wait while that database has an unfinished or
// unreadable Relation, Relation schema or value-batch journal, exactly as a database command
// does. Journals of workshop operations themselves are not part of that scope: their rollback
// only removes what the operation created and restores a manifest only when it is still byte
// for byte the planned one, so a later edit can never be overwritten and activation
// quarantines what it cannot undo.
// ---------------------------------------------------------------------------

/// The error a refusal of the database layer becomes. A refusal that says "recover first"
/// stays `RecoveryRequired` (the interface words it from a dictionary); every other one keeps
/// the code of the operation that met it.
pub(super) fn from_refusal(code: &str, operation_id: &str, refusal: Refusal) -> ProjectError {
    match refusal.reason {
        FailureReason::RecoveryRequired => ProjectError::RecoveryRequired {
            operation_id: operation_id.to_owned(),
            message: refusal.message,
        },
        _ => ProjectError::failed(code, refusal.to_string()),
    }
}

/// Refuses an operation that is about to write into one of `database_ids` while it is held
/// read-only. Nothing has been written when this answers.
pub(super) fn ensure_databases_writable(
    vault: &Path,
    operation_id: &str,
    database_ids: &[&str],
) -> Result<(), ProjectError> {
    crate::database::recovery_scope::ensure_databases_writable(vault, database_ids)
        .map_err(|refusal| from_refusal("projectDatabaseBlocked", operation_id, refusal))
}

/// The same check for the one existing database manifest a planned operation rewrites.
pub(super) fn ensure_plan_writable(vault: &Path, journal: &Journal) -> Result<(), ProjectError> {
    let Some(write) = &journal.plan.manifest_write else {
        return Ok(());
    };
    let manifest = crate::database::format::parse_manifest(write.pre_text.as_bytes())
        .map_err(|error| failure(format!("Unreadable manifest in project journal: {error}")))?;
    ensure_databases_writable(
        vault,
        &journal.operation_id,
        &[manifest.value.database_id.as_str()],
    )
}
