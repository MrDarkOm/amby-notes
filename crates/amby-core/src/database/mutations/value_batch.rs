use std::fs;
use std::path::{Path, PathBuf};

use crate::database::failure::{FailureReason, Refusal};
use crate::database::format::{parse_manifest, raw_revision, PropertyDefinition, PropertyValue};
use crate::database::value_batch_recovery::BatchRecovery;
use crate::durable::valid_operation_id;
use crate::frontmatter::{self};
use crate::self_write::{self, SelfWriteTracker};

use super::*;

pub(super) fn relation_targets_from_content(
    content: &str,
    property: &PropertyDefinition,
) -> Result<Vec<String>, String> {
    let Some(mapping) = frontmatter::frontmatter_yaml_mapping(content)? else {
        return Ok(Vec::new());
    };
    let Some(value) = crate::database::format::resolve_property_yaml_value(&mapping, property)
    else {
        return Ok(Vec::new());
    };
    let items = match value {
        serde_yaml::Value::String(item) => vec![item.as_str()],
        serde_yaml::Value::Sequence(items) => items
            .iter()
            .map(|item| {
                item.as_str()
                    .ok_or_else(|| "Invalid stored relation value".to_owned())
            })
            .collect::<Result<Vec<_>, _>>()?,
        _ => return Err("Invalid stored relation value".to_owned()),
    };
    items
        .into_iter()
        .map(|item| {
            let item = item.trim();
            let id = match item.strip_prefix("[[") {
                Some(inner) => inner
                    .strip_suffix("]]")
                    .ok_or_else(|| "Invalid stored relation target ID".to_owned())?
                    .trim(),
                None => item,
            };
            if !frontmatter::is_amby_id(id) {
                return Err("Invalid stored relation target ID".to_owned());
            }
            Ok(id.to_owned())
        })
        .collect()
}

/// Validate the complete batch and write property values directly into each
/// note's frontmatter using raw-byte CAS.
pub fn apply_value_batch(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &DatabaseValueBatchRequest,
    history: Option<&crate::database::history::DatabaseHistoryState>,
) -> Result<DatabaseValueBatchResult, String> {
    apply_value_batch_typed(vault, watcher, request, history).map_err(|error| error.to_string())
}

/// Why a value batch was refused. A stale revision is told apart by type, so callers do not
/// have to read a message to learn that the page changed and which revision it has now.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ValueBatchError {
    RevisionConflict {
        note_id: String,
        /// The revision of the note's bytes on disk when the conflict was found.
        actual_revision: String,
        path: PathBuf,
    },
    /// A refusal that carries its own reason and tool code.
    Failed(Refusal),
}

/// An untyped helper error: its reason is read from the sentence, as before.
impl From<String> for ValueBatchError {
    fn from(message: String) -> Self {
        ValueBatchError::Failed(Refusal::classified(message))
    }
}

impl From<Refusal> for ValueBatchError {
    fn from(refusal: Refusal) -> Self {
        ValueBatchError::Failed(refusal)
    }
}

impl From<frontmatter::YamlBindingError> for ValueBatchError {
    fn from(error: frontmatter::YamlBindingError) -> Self {
        ValueBatchError::Failed(Refusal::from(error))
    }
}

/// A stale revision is a revision conflict, with the sentence it always had.
impl From<ValueBatchError> for Refusal {
    fn from(error: ValueBatchError) -> Self {
        match error {
            ValueBatchError::Failed(refusal) => refusal,
            conflict @ ValueBatchError::RevisionConflict { .. } => {
                Refusal::new(FailureReason::RevisionConflict, conflict.to_string())
            }
        }
    }
}

impl std::fmt::Display for ValueBatchError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ValueBatchError::RevisionConflict { path, .. } => {
                write!(formatter, "Record revision conflict for {}", path.display())
            }
            ValueBatchError::Failed(refusal) => write!(formatter, "{refusal}"),
        }
    }
}

fn invalid_value(property_id: &str) -> Refusal {
    Refusal::new(
        FailureReason::InvalidValue,
        format!("Invalid value for {property_id}"),
    )
}

/// [`apply_value_batch`] with a typed error.
pub fn apply_value_batch_typed(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &DatabaseValueBatchRequest,
    history: Option<&crate::database::history::DatabaseHistoryState>,
) -> Result<DatabaseValueBatchResult, ValueBatchError> {
    apply_value_batch_inner(vault, watcher, request, history, None)
}

pub(crate) fn apply_scoped_value_batch(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &DatabaseValueBatchRequest,
) -> Result<DatabaseValueBatchResult, ValueBatchError> {
    let revision = raw_revision(&serde_json::to_vec(request).map_err(|error| error.to_string())?);
    apply_value_batch_inner(vault, watcher, request, None, Some(revision))
}

/// [`apply_scoped_value_batch`] whose replay identity is the caller's, not the batch itself.
pub(crate) fn apply_scoped_value_batch_as(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &DatabaseValueBatchRequest,
    identity: String,
) -> Result<DatabaseValueBatchResult, ValueBatchError> {
    apply_value_batch_inner(vault, watcher, request, None, Some(identity))
}

/// The result of a scoped batch that has already completed with this identity.
pub(crate) fn scoped_batch_result(
    vault: &Path,
    operation_id: &str,
    identity: &str,
) -> Result<Option<DatabaseValueBatchResult>, Refusal> {
    crate::database::value_batch_recovery::scoped_completed_result(vault, operation_id, identity)
}

fn apply_value_batch_inner(
    vault: &Path,
    watcher: &SelfWriteTracker,
    request: &DatabaseValueBatchRequest,
    history: Option<&crate::database::history::DatabaseHistoryState>,
    scoped_revision: Option<String>,
) -> Result<DatabaseValueBatchResult, ValueBatchError> {
    if !valid_operation_id(&request.operation_id) || request.cells.is_empty() {
        return Err(Refusal::new(
            FailureReason::Failed,
            "operationId and at least one cell are required",
        )
        .into());
    }
    if let Some(revision) = scoped_revision.as_deref() {
        if let Some(result) = crate::database::value_batch_recovery::scoped_completed_result(
            vault,
            &request.operation_id,
            revision,
        )? {
            return Ok(result);
        }
    }
    // This operation's own journal speaks first: its sentence names the operation, not the database.
    crate::database::value_batch_recovery::ensure_own_journal_settled(
        vault,
        &request.operation_id,
    )?;
    // Scoped tool calls never heal stale journals, so check the full scope immediately.
    // Desktop/CLI batches check Relation scopes immediately (they cannot heal those),
    // and check/heal value-batch journals only after read-only preflight succeeds.
    if scoped_revision.is_some() {
        crate::database::recovery_scope::ensure_databases_writable(
            vault,
            &[request.database_id.as_str()],
        )?;
    } else {
        crate::database::recovery_scope::ensure_databases_writable_for_relations(
            vault,
            &[request.database_id.as_str()],
        )?;
    }
    let container = find_database_container(vault, &request.database_id)?;
    let manifest_path = crate::database::discovery::manifest_path_for_container(&container);
    let manifest_bytes = fs::read(&manifest_path).map_err(Refusal::io)?;
    let manifest = parse_manifest(&manifest_bytes).map_err(Refusal::from)?;

    let mut cells_by_note =
        std::collections::BTreeMap::<String, Vec<&DatabaseValueMutation>>::new();
    for cell in &request.cells {
        if cell.expected_revision.is_empty() {
            return Err(Refusal::new(
                FailureReason::Failed,
                "expectedRevision is required for every cell",
            )
            .into());
        }
        if ulid::Ulid::from_string(&cell.note_id).is_err()
            || ulid::Ulid::from_string(&cell.property_id).is_err()
        {
            return Err(Refusal::new(
                FailureReason::InvalidValue,
                "noteId and propertyId must be canonical ULIDs",
            )
            .into());
        }
        if !manifest
            .value
            .properties
            .iter()
            .any(|p| p.id() == Some(cell.property_id.as_str()))
        {
            return Err(Refusal::new(
                FailureReason::NotFound,
                format!("Property does not belong to database: {}", cell.property_id),
            )
            .into());
        }
        cells_by_note
            .entry(cell.note_id.clone())
            .or_default()
            .push(cell);
    }

    let mut planned_writes = Vec::new();
    let mut revisions = Vec::new();
    let hint = open_hint_connection(vault);

    for (note_id, cells) in cells_by_note {
        let note_path =
            resolve_note_path_for_id_hinted(hint.as_ref(), vault, &container, &note_id)?;
        let original_bytes = fs::read(&note_path).map_err(Refusal::io)?;
        let original_rev = raw_revision(&original_bytes);
        let mut content = String::from_utf8(original_bytes.clone())
            .map_err(|error| Refusal::new(FailureReason::InvalidValue, error.to_string()))?;

        // Ensure frontmatter envelope and amby-id exist
        if frontmatter::frontmatter_yaml_mapping(&content)
            .ok()
            .flatten()
            .is_none()
        {
            content = format!("---\namby-id: {note_id}\n---\n{content}");
        } else if frontmatter::read_markdown(&note_path)
            .ok()
            .and_then(|p| p.id)
            .is_none()
        {
            if let Ok(updated) = frontmatter::replace_yaml_binding_lossless(
                &content,
                "amby-id",
                &serde_yaml::Value::String(note_id.clone()),
            ) {
                content = updated;
            }
        }

        let mut all_already_matched = true;
        let mut updated_content = content.clone();

        for cell in &cells {
            let prop_def = manifest
                .value
                .properties
                .iter()
                .find(|p| p.id() == Some(cell.property_id.as_str()))
                .ok_or_else(|| {
                    Refusal::new(
                        FailureReason::NotFound,
                        format!("Property does not belong to database: {}", cell.property_id),
                    )
                })?;
            let prop_name = prop_def.frontmatter_key().ok_or_else(|| {
                Refusal::new(FailureReason::Failed, "Property has no storage key or name")
            })?;

            // A Status that has options always has a value: nobody clears it (undo restores bytes
            // through the history, not through this batch).
            if crate::database::format::status_is_required(prop_def) {
                let cleared = match cell.value_json.as_deref() {
                    None => true,
                    Some(raw) => matches!(
                        serde_json::from_str::<PropertyValue>(raw),
                        Ok(PropertyValue::Status { option_id, .. }) if option_id.trim().is_empty()
                    ),
                };
                if cleared {
                    return Err(Refusal::new(
                        FailureReason::StatusRequired,
                        format!(
                            "A Status cannot be cleared: {} always has a value",
                            cell.property_id
                        ),
                    )
                    .into());
                }
            }
            if let Some(raw_val) = cell.value_json.as_deref() {
                let prop_val = serde_json::from_str::<PropertyValue>(raw_val)
                    .map_err(|error| format!("Invalid value for {}: {error}", cell.property_id))?;
                if prop_val.kind() != prop_def.kind() {
                    return Err(invalid_value(&cell.property_id).into());
                }
                if let Some(yaml_val) = crate::database::format::property_value_to_frontmatter_value(
                    &prop_val, prop_def,
                ) {
                    if !crate::database::validation::is_valid_assignment(&prop_val, prop_def) {
                        return Err(invalid_value(&cell.property_id).into());
                    }
                    let next = frontmatter::replace_yaml_binding_lossless_typed(
                        &updated_content,
                        prop_name,
                        &yaml_val,
                    )?;
                    if next != updated_content {
                        all_already_matched = false;
                        updated_content = next;
                    }
                } else {
                    let next = frontmatter::remove_yaml_binding_lossless_typed(
                        &updated_content,
                        prop_name,
                    )?;
                    if next != updated_content {
                        all_already_matched = false;
                        updated_content = next;
                    }
                }
            } else {
                let next =
                    frontmatter::remove_yaml_binding_lossless_typed(&updated_content, prop_name)?;
                if next != updated_content {
                    all_already_matched = false;
                    updated_content = next;
                }
            }
        }

        // Check revision conflict only if changes are actually needed
        if !all_already_matched {
            for cell in &cells {
                if cell.expected_revision != original_rev {
                    return Err(ValueBatchError::RevisionConflict {
                        note_id: note_id.clone(),
                        actual_revision: original_rev,
                        path: note_path,
                    });
                }
            }
            planned_writes.push((
                note_path,
                updated_content.into_bytes(),
                original_bytes,
                note_id,
            ));
        } else {
            revisions.push(DatabaseNoteRevision {
                note_id,
                revision: original_rev,
            });
        }
    }

    if let Some(result) =
        crate::database::value_batch_recovery::completed_result(vault, &request.operation_id)
    {
        return Ok(result);
    }
    if planned_writes.is_empty() {
        return Ok(DatabaseValueBatchResult {
            operation_id: request.operation_id.clone(),
            database_id: request.database_id.clone(),
            revisions,
            warnings: Vec::new(),
        });
    }

    // Heal stale journals of this database only after read-only preflight succeeds, so a
    // failing or no-op batch never rolls back an unfinalized batch anywhere.
    if scoped_revision.is_none() {
        crate::database::value_batch_recovery::recover_stale_batches(
            vault,
            &request.operation_id,
            &request.database_id,
        );
        crate::database::recovery_scope::ensure_databases_writable(
            vault,
            &[request.database_id.as_str()],
        )?;
        // Revalidate every planned preimage after same-database recovery so a rolled-back
        // note (or concurrent edit) never causes a stale write or backup of wrong bytes.
        for (path, _, pre_bytes, note_id) in &planned_writes {
            let current_bytes = fs::read(path).map_err(Refusal::io)?;
            let actual_revision = raw_revision(&current_bytes);
            if actual_revision != raw_revision(pre_bytes) {
                return Err(ValueBatchError::RevisionConflict {
                    note_id: note_id.clone(),
                    actual_revision,
                    path: path.clone(),
                });
            }
        }
    }

    // The recovery point (backups + journal) must exist before the first note
    // changes; any failure here aborts the operation with the notes untouched.
    let recovery = BatchRecovery::publish(
        vault,
        &request.operation_id,
        &request.database_id,
        scoped_revision.unwrap_or_else(|| raw_revision(&manifest_bytes)),
        &planned_writes,
    )?;

    let prepared_writes = watcher.prepare_write(
        planned_writes
            .iter()
            .map(|(path, bytes, _, _)| (path.as_path(), self_write::fingerprint_for_bytes(bytes))),
    );

    let mut write_error = None;
    for (path, bytes, _, _) in &planned_writes {
        if let Err(error) = frontmatter::atomic_write_bytes(path, bytes) {
            write_error = Some(error);
            break;
        }
    }

    if let Some(error) = write_error {
        watcher.cancel_prepared_write(&prepared_writes);
        let refusal = match recovery.roll_back() {
            Ok(()) => Refusal::new(
                FailureReason::RolledBack,
                format!("Batch write failed; rolled back written notes: {error}"),
            ),
            Err(rollback_error) => Refusal::new(
                FailureReason::RecoveryRequired,
                format!(
                    "Batch write failed ({error}) and the rollback is incomplete; the recovery \
                 journal and backups were kept: {rollback_error}"
                ),
            ),
        };
        return Err(refusal.into());
    }
    watcher.confirm_prepared_write(&prepared_writes);

    if let Some(history) = history {
        let files = planned_writes
            .iter()
            .map(|(path, post_bytes, pre_bytes, note_id)| {
                crate::database::history::DatabaseHistoryFile {
                    path: path.clone(),
                    note_id: note_id.clone(),
                    pre_bytes: pre_bytes.clone(),
                    pre_revision: raw_revision(pre_bytes),
                    post_bytes: post_bytes.clone(),
                    post_revision: raw_revision(post_bytes),
                }
            })
            .collect();
        history.push(crate::database::history::DatabaseHistoryEntry {
            database_id: request.database_id.clone(),
            description: format!("Update {} cell(s)", request.cells.len()),
            created: None,
            files,
        });
    }

    for (_, bytes, _, note_id) in &planned_writes {
        revisions.push(DatabaseNoteRevision {
            note_id: note_id.clone(),
            revision: raw_revision(bytes),
        });
    }

    Ok(recovery.complete(DatabaseValueBatchResult {
        operation_id: request.operation_id.clone(),
        database_id: request.database_id.clone(),
        revisions,
        warnings: Vec::new(),
    }))
}
