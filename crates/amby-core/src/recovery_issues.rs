//! What crash recovery could not finish, for the Archive panel: databases held read-only by an
//! unfinished or unreadable journal, and journals that were set aside in `quarantine/`.
//!
//! Listing writes nothing. [`retry`] runs the same recovery as opening the vault does; nothing
//! here deletes a journal or a backup.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;

use crate::database::recovery_scope::{self, JournalState};
use crate::storage_error::StorageError;

/// Listed journals are for a person to look at; a folder with more is damaged in another way.
const MAX_ISSUES: usize = 500;

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum RecoveryIssueKind {
    /// The databases it names stay read-only until the recovery succeeds.
    Blocking,
    /// Moved to `quarantine/` with its data. It holds nothing back.
    SetAside,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum RecoveryIssueOperation {
    RelationValue,
    RelationProperty,
    Values,
    PropertyEdit,
    Workshop,
    /// The recovery folder itself could not be read.
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryIssue {
    /// Stable while the journal stays where it is; not a path to act on.
    pub id: String,
    pub kind: RecoveryIssueKind,
    pub operation: RecoveryIssueOperation,
    /// The journal could not be read, so it is not known what it was doing.
    pub unreadable: bool,
    /// Names of the databases it holds; empty with `all_databases`.
    pub databases: Vec<String>,
    /// Their IDs, the ones the interface matches by; empty with `all_databases`.
    pub database_ids: Vec<String>,
    pub all_databases: bool,
    /// The vault-relative path of the journal (or of its backups when only they are left).
    pub location: String,
    pub saved_at_ms: Option<u64>,
}

const DATABASE_ROOTS: [(&str, RecoveryIssueOperation); 3] = [
    (
        ".amby/recovery/database_relations",
        RecoveryIssueOperation::RelationValue,
    ),
    (
        ".amby/recovery/database_relation_schemas",
        RecoveryIssueOperation::RelationProperty,
    ),
    (
        ".amby/recovery/database_batches",
        RecoveryIssueOperation::Values,
    ),
];

const OTHER_ROOTS: [(&str, RecoveryIssueOperation); 2] = [
    (".amby/property-ops", RecoveryIssueOperation::PropertyEdit),
    (".amby/recovery/creative", RecoveryIssueOperation::Workshop),
];

/// Names directly in a folder of the vault. Nothing for a missing folder or one behind a link.
fn names_in(vault: &Path, relative: &str) -> Vec<String> {
    let Ok(directory) = crate::paths::confine_rel_no_symlinks(vault, relative) else {
        return Vec::new();
    };
    let mut names: Vec<String> = fs::read_dir(directory)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| !crate::vault::scan::is_companion_file(&entry.path()))
        .filter_map(|entry| entry.file_name().to_str().map(str::to_owned))
        .collect();
    names.sort();
    names
}

fn saved_at(vault: &Path, relative: &str) -> Option<u64> {
    fs::symlink_metadata(vault.join(relative))
        .and_then(|metadata| metadata.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|elapsed| elapsed.as_millis() as u64)
}

/// Everything that recovery left, the blocking ones first.
pub fn list(vault: &Path) -> Vec<RecoveryIssue> {
    let mut issues = blocking(vault);
    for (root, operation) in DATABASE_ROOTS.into_iter().chain(OTHER_ROOTS) {
        let quarantine = format!("{root}/quarantine");
        let mut by_stem = BTreeMap::<String, String>::new();
        for name in names_in(vault, &quarantine) {
            if name.starts_with('.') {
                continue;
            }
            // A journal and the folder of its backups are one item; the journal names it.
            match name.strip_suffix(".json") {
                Some(stem) => {
                    by_stem.insert(stem.to_owned(), name.clone());
                }
                None => {
                    by_stem.entry(name.clone()).or_insert(name);
                }
            }
        }
        for name in by_stem.into_values() {
            let location = format!("{quarantine}/{name}");
            issues.push(RecoveryIssue {
                id: location.clone(),
                kind: RecoveryIssueKind::SetAside,
                operation,
                unreadable: false,
                databases: Vec::new(),
                database_ids: Vec::new(),
                all_databases: false,
                saved_at_ms: saved_at(vault, &location),
                location,
            });
        }
    }
    issues.truncate(MAX_ISSUES);
    issues
}

fn blocking(vault: &Path) -> Vec<RecoveryIssue> {
    let mut found = Vec::new();
    for (root, operation) in DATABASE_ROOTS {
        for name in names_in(vault, root) {
            if !name.ends_with(".json") {
                continue;
            }
            let location = format!("{root}/{name}");
            let path = vault.join(&location);
            let state = match operation {
                RecoveryIssueOperation::RelationValue => {
                    crate::database::relation_recovery::journal_state(&path)
                }
                RecoveryIssueOperation::RelationProperty => {
                    crate::database::relation_schema_recovery::journal_state(&path)
                }
                _ => crate::database::value_batch_recovery::journal_state(&path),
            };
            match state {
                JournalState::Finished => {}
                JournalState::Pending(ids) => found.push((operation, location, Some(ids))),
                JournalState::Unreadable => found.push((operation, location, None)),
            }
        }
    }
    if found.is_empty() && !recovery_scope::blocked_scope(vault).is_empty() {
        // Writes are refused, but no journal explains it: the folder is a link or unreadable.
        found.push((
            RecoveryIssueOperation::Unknown,
            ".amby/recovery".to_owned(),
            None,
        ));
    }
    if found.is_empty() {
        return Vec::new();
    }
    let names: BTreeMap<String, String> = crate::database::discovery::discover_vault(vault)
        .map(|discovery| {
            discovery
                .databases
                .into_iter()
                .map(|database| (database.database_id, database.name))
                .collect()
        })
        .unwrap_or_default();
    found
        .into_iter()
        .map(
            |(operation, location, ids): (_, _, Option<BTreeSet<String>>)| {
                let mut databases: Vec<String> = ids
                    .iter()
                    .flatten()
                    .filter_map(|id| names.get(id).cloned())
                    .collect();
                databases.sort();
                RecoveryIssue {
                    id: location.clone(),
                    kind: RecoveryIssueKind::Blocking,
                    operation,
                    unreadable: ids.is_none(),
                    databases,
                    database_ids: ids.iter().flatten().cloned().collect(),
                    all_databases: ids.is_none(),
                    saved_at_ms: saved_at(vault, &location),
                    location,
                }
            },
        )
        .collect()
}

/// Runs the recovery of database journals again, as opening the vault does, and lists what is
/// left. The caller holds the vault's mutation gate. A note a recovery restores reaches the index
/// and the editor through the watcher, like any change from outside.
pub fn retry(vault: &Path) -> Result<Vec<RecoveryIssue>, StorageError> {
    let _text = crate::paths::lock_text_write(vault)?;
    for entry in recovery_scope::recover_relation_journals(vault) {
        tracing::warn!(
            event = "recovery_retry_blocked",
            operation_id = %entry.operation_id,
            detail = %entry.detail
        );
    }
    crate::database::mutations::recover_pending_batches(vault)
        .map_err(|refusal| StorageError::from(refusal.message))?;
    Ok(list(vault))
}

#[cfg(test)]
#[path = "recovery_issues_test.rs"]
mod tests;
