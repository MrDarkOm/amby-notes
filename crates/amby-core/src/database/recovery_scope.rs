//! Per-database read-only scoping for unfinished or unreadable recovery
//! journals of database writes.
//!
//! When a Relation value or Relation schema journal cannot be read or
//! restored during activation, the vault still opens and only the affected
//! databases stay read-only until a later activation recovers them. A
//! value-batch journal that is unfinished (or unreadable) blocks its database
//! the same way for the time it exists; activation rolls it back or moves it
//! to `quarantine/`, so it does not outlive the next opening.

use std::collections::BTreeSet;
use std::path::Path;

use super::failure::{FailureReason, Refusal};

pub(crate) const READ_ONLY_MESSAGE: &str =
    "This database has an unfinished operation and stays read-only until the vault recovers it";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RecoveryNamespace {
    Relation,
    RelationSchema,
}

impl RecoveryNamespace {
    pub(crate) fn notice_prefix(self) -> &'static str {
        match self {
            Self::Relation => "recovery:relation-blocked:",
            Self::RelationSchema => "recovery:relation-schema-blocked:",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum BlockedDatabaseScope {
    Databases(BTreeSet<String>),
    All,
}

impl Default for BlockedDatabaseScope {
    fn default() -> Self {
        Self::Databases(BTreeSet::new())
    }
}

impl BlockedDatabaseScope {
    pub(crate) fn is_empty(&self) -> bool {
        match self {
            Self::All => false,
            Self::Databases(databases) => databases.is_empty(),
        }
    }

    pub(crate) fn blocks_any<'a>(&self, database_ids: impl IntoIterator<Item = &'a str>) -> bool {
        match self {
            Self::All => true,
            Self::Databases(databases) => database_ids.into_iter().any(|id| databases.contains(id)),
        }
    }

    pub(crate) fn merge(&mut self, other: &Self) {
        match (self, other) {
            (Self::All, _) => {}
            (this, Self::All) => *this = Self::All,
            (Self::Databases(target), Self::Databases(source)) => {
                target.extend(source.iter().cloned());
            }
        }
    }

    pub(crate) fn extend_databases(&mut self, database_ids: impl IntoIterator<Item = String>) {
        if let Self::Databases(databases) = self {
            databases.extend(database_ids);
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct BlockedRecoveryJournal {
    pub(crate) namespace: RecoveryNamespace,
    pub(crate) operation_id: String,
    pub(crate) scope: BlockedDatabaseScope,
    pub(crate) detail: String,
}

impl BlockedRecoveryJournal {
    pub(crate) fn notice(&self) -> String {
        format!("{}{}", self.namespace.notice_prefix(), self.operation_id)
    }
}

#[derive(Clone, Debug, Default)]
pub(crate) struct PendingJournalSummary {
    pub(crate) scope: BlockedDatabaseScope,
    pub(crate) paths: BTreeSet<String>,
}

impl PendingJournalSummary {
    pub(crate) fn merge(&mut self, other: Self) {
        self.scope.merge(&other.scope);
        self.paths.extend(other.paths);
    }
}

fn read_pending_summary(vault: &Path) -> PendingJournalSummary {
    let mut summary = super::relation_recovery::pending_summary(vault);
    summary.merge(super::relation_schema_recovery::pending_summary(vault));
    summary.merge(super::value_batch_recovery::pending_summary(vault));
    summary
}

pub(crate) fn blocked_scope(vault: &Path) -> BlockedDatabaseScope {
    read_pending_summary(vault).scope
}

/// Refuse a database write when any touched database has an unfinished
/// (`planned` / `inProgress`) or unreadable Relation or Relation schema journal.
/// Used before preflight by desktop/CLI value batches, which cannot heal Relation
/// journals (value-batch journals are checked after preflight and per-database heal).
pub(crate) fn ensure_databases_writable_for_relations(
    vault: &Path,
    database_ids: &[&str],
) -> Result<(), Refusal> {
    let mut summary = super::relation_recovery::pending_summary(vault);
    summary.merge(super::relation_schema_recovery::pending_summary(vault));
    if summary.scope.blocks_any(database_ids.iter().copied()) {
        return Err(Refusal::new(
            FailureReason::RecoveryRequired,
            READ_ONLY_MESSAGE,
        ));
    }
    Ok(())
}

/// Refuse a database write when any touched database has an unfinished
/// (`planned` / `inProgress`) or unreadable Relation, Relation schema or value-batch
/// recovery journal.
pub(crate) fn ensure_databases_writable(
    vault: &Path,
    database_ids: &[&str],
) -> Result<(), Refusal> {
    let scope = blocked_scope(vault);
    if scope.blocks_any(database_ids.iter().copied()) {
        return Err(Refusal::new(
            FailureReason::RecoveryRequired,
            READ_ONLY_MESSAGE,
        ));
    }
    Ok(())
}

/// [`ensure_databases_writable`] for a write that names its notes: the database of any of them,
/// or an unfinished journal that names one of them, refuses it too.
pub(crate) fn ensure_records_writable(
    vault: &Path,
    database_id: &str,
    records: &[&Path],
) -> Result<(), Refusal> {
    ensure_databases_writable(vault, &[database_id])?;
    if StructuralGuard::load(vault)
        .is_some_and(|guard| records.iter().any(|record| guard.blocks_path(record)))
    {
        return Err(Refusal::new(
            FailureReason::RecoveryRequired,
            READ_ONLY_MESSAGE,
        ));
    }
    Ok(())
}

/// Refuse a vault-wide database write (such as layout upgrade) when any
/// database has an unfinished or unreadable Relation recovery journal.
pub(crate) fn ensure_all_databases_writable(vault: &Path) -> Result<(), Refusal> {
    if !blocked_scope(vault).is_empty() {
        return Err(Refusal::new(
            FailureReason::RecoveryRequired,
            READ_ONLY_MESSAGE,
        ));
    }
    Ok(())
}

/// Restores every pending value and reciprocal-schema journal and returns those that stay.
///
/// Both namespaces are read and validated before either is restored. A failed or unreadable
/// journal never blocks opening the vault: its affected databases (or every database when
/// unreadable) stay read-only and any other journal touching them is deferred until a later run
/// recovers them.
pub(crate) fn recover_relation_journals(root: &Path) -> Vec<BlockedRecoveryJournal> {
    let (mut pending_relations, mut blocked_relations) =
        super::relation_recovery::prepare_pending_relations(root);
    let (mut pending_relation_schemas, blocked_schemas) =
        super::relation_schema_recovery::prepare_pending_relation_schemas(root);
    blocked_relations.extend(blocked_schemas);
    let mut blocked_scope = BlockedDatabaseScope::default();
    for entry in &blocked_relations {
        blocked_scope.merge(&entry.scope);
    }
    // Propagate blocked databases to a fixed point before any restore write.
    loop {
        let mut moved = false;
        let mut kept_relations = Vec::with_capacity(pending_relations.len());
        for entry in pending_relations {
            let db_ids = entry.database_ids();
            if blocked_scope.blocks_any(db_ids.iter().map(String::as_str)) {
                blocked_scope.extend_databases(db_ids.iter().cloned());
                blocked_relations.push(BlockedRecoveryJournal {
                    namespace: RecoveryNamespace::Relation,
                    operation_id: entry.operation_id().to_owned(),
                    scope: BlockedDatabaseScope::Databases(db_ids),
                    detail: "Deferred because an affected database has a blocked recovery journal"
                        .to_owned(),
                });
                moved = true;
            } else {
                kept_relations.push(entry);
            }
        }
        pending_relations = kept_relations;

        let mut kept_schemas = Vec::with_capacity(pending_relation_schemas.len());
        for entry in pending_relation_schemas {
            let db_ids = entry.database_ids();
            if blocked_scope.blocks_any(db_ids.iter().map(String::as_str)) {
                blocked_scope.extend_databases(db_ids.iter().cloned());
                blocked_relations.push(BlockedRecoveryJournal {
                    namespace: RecoveryNamespace::RelationSchema,
                    operation_id: entry.operation_id().to_owned(),
                    scope: BlockedDatabaseScope::Databases(db_ids),
                    detail: "Deferred because an affected database has a blocked recovery journal"
                        .to_owned(),
                });
                moved = true;
            } else {
                kept_schemas.push(entry);
            }
        }
        pending_relation_schemas = kept_schemas;

        if !moved {
            break;
        }
    }
    let (_, restore_blocked_relations) =
        super::relation_recovery::restore_prepared_relations(pending_relations, &mut blocked_scope);
    blocked_relations.extend(restore_blocked_relations);
    let (_, restore_blocked_schemas) =
        super::relation_schema_recovery::restore_prepared_relation_schemas(
            pending_relation_schemas,
            &mut blocked_scope,
        );
    blocked_relations.extend(restore_blocked_schemas);
    blocked_relations
}

/// What one journal file means for the databases it names.
pub(crate) enum JournalState {
    Finished,
    Pending(BTreeSet<String>),
    Unreadable,
}

fn normalize_relative(path: &str) -> String {
    let normalized = path.replace('\\', "/");
    let trimmed = normalized.trim_start_matches("./").trim_end_matches('/');
    trimmed.to_owned()
}

fn paths_overlap(candidate: &str, target: &str) -> bool {
    if candidate.is_empty() || target.is_empty() {
        return false;
    }
    if candidate == target {
        return true;
    }
    let candidate_prefix = format!("{candidate}/");
    let target_prefix = format!("{target}/");
    candidate.starts_with(&target_prefix) || target.starts_with(&candidate_prefix)
}

/// Returns `Ok(true)` when `.amby/recovery` is absent or is a regular
/// non-directory file (so no journal can exist there), `Ok(false)` when it
/// may contain recovery directories, and `Err(())` on unexpected I/O errors.
pub(super) fn recovery_parent_absent_or_file(vault: &Path) -> Result<bool, ()> {
    match std::fs::symlink_metadata(vault.join(".amby/recovery")) {
        Ok(meta) if !meta.is_dir() && !meta.file_type().is_symlink() => Ok(true),
        Ok(_) => Ok(false),
        Err(err)
            if matches!(
                err.kind(),
                std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory
            ) =>
        {
            Ok(true)
        }
        Err(_) => Err(()),
    }
}

/// List entries in a recovery namespace directory, or `Ok(None)` when the
/// namespace directory or `.amby/recovery` does not exist or is a regular
/// non-directory file (so no journal can exist there). Symlinks and all other
/// I/O errors return `Err(())` so callers fail closed to `All`.
pub(super) fn list_recovery_entries(
    vault: &Path,
    root: &Path,
) -> Result<Option<Vec<std::path::PathBuf>>, ()> {
    if recovery_parent_absent_or_file(vault)? {
        return Ok(None);
    }
    match root.try_exists() {
        Ok(false) => return Ok(None),
        Ok(true) => {}
        Err(err) if err.kind() == std::io::ErrorKind::NotADirectory => return Ok(None),
        Err(_) => return Err(()),
    }
    let entries = match std::fs::read_dir(root) {
        Ok(entries) => entries,
        Err(err) if err.kind() == std::io::ErrorKind::NotADirectory => return Ok(None),
        Err(_) => return Err(()),
    };
    let mut paths = Vec::new();
    for entry in entries {
        let path = entry.map_err(|_| ())?.path();
        if !crate::vault::scan::is_companion_file(&path) {
            paths.push(path);
        }
    }
    paths.sort();
    Ok(Some(paths))
}

/// Cached per-operation guard for structural moves, renames, deletes, and archives.
///
/// Loads the pending Relation recovery summary once and discovers the vault at
/// most once, then answers `blocks` / `blocks_path` from memory.
pub struct StructuralGuard {
    canonical_vault: Option<std::path::PathBuf>,
    journal_paths: Vec<String>,
    blocked_containers: Vec<String>,
    discovery_failed: bool,
}

impl StructuralGuard {
    /// Load a guard for `vault`. Returns `None` when nothing is blocked.
    pub fn load(vault: &Path) -> Option<Self> {
        let summary = read_pending_summary(vault);
        match &summary.scope {
            BlockedDatabaseScope::All => {}
            // A journal can hold files without holding a database (its records lie outside
            // every database), so named paths alone also keep the guard.
            BlockedDatabaseScope::Databases(blocked)
                if blocked.is_empty() && summary.paths.is_empty() =>
            {
                return None
            }
            BlockedDatabaseScope::Databases(_) => {}
        }
        let journal_paths = summary
            .paths
            .into_iter()
            .map(|path| normalize_relative(&path))
            .collect();
        let Ok(canonical_vault) = vault.canonicalize() else {
            return Some(Self {
                canonical_vault: None,
                journal_paths,
                blocked_containers: Vec::new(),
                discovery_failed: true,
            });
        };
        let Ok(discovery) = super::discovery::discover_vault(&canonical_vault) else {
            return Some(Self {
                canonical_vault: Some(canonical_vault),
                journal_paths,
                blocked_containers: Vec::new(),
                discovery_failed: true,
            });
        };
        let blocked_containers = discovery
            .databases
            .into_iter()
            .filter(|database| match &summary.scope {
                BlockedDatabaseScope::All => true,
                BlockedDatabaseScope::Databases(blocked) => blocked.contains(&database.database_id),
            })
            .filter_map(|database| {
                database
                    .container_path
                    .strip_prefix(&canonical_vault)
                    .ok()
                    .map(|container_rel| normalize_relative(&container_rel.to_string_lossy()))
            })
            .collect();
        Some(Self {
            canonical_vault: Some(canonical_vault),
            journal_paths,
            blocked_containers,
            discovery_failed: false,
        })
    }

    /// True when `relative` overlaps a journal path or a blocked database's
    /// container (or any discovered database container when a journal cannot
    /// be read). Returns `true` when discovery failed.
    pub fn blocks(&self, relative: &str) -> bool {
        if self.discovery_failed {
            return true;
        }
        let candidate = normalize_relative(relative);
        let logical = candidate
            .strip_prefix(".amby/archive/")
            .unwrap_or(&candidate);
        if self
            .journal_paths
            .iter()
            .any(|target| paths_overlap(&candidate, target) || paths_overlap(logical, target))
        {
            return true;
        }
        self.blocked_containers
            .iter()
            .any(|target| paths_overlap(&candidate, target) || paths_overlap(logical, target))
    }

    /// True when `path` (absolute under the vault, or vault-relative) overlaps
    /// a blocked journal path or database container.
    pub fn blocks_path(&self, path: &Path) -> bool {
        if self.discovery_failed {
            return true;
        }
        let Some(canonical_vault) = self.canonical_vault.as_deref() else {
            return true;
        };
        let relative = if path.is_absolute() {
            if let Ok(rel) = path.strip_prefix(canonical_vault) {
                rel.to_string_lossy().into_owned()
            } else if let Some(rel) = path.canonicalize().ok().and_then(|canon| {
                canon
                    .strip_prefix(canonical_vault)
                    .ok()
                    .map(Path::to_path_buf)
            }) {
                rel.to_string_lossy().into_owned()
            } else {
                return false;
            }
        } else {
            path.to_string_lossy().into_owned()
        };
        self.blocks(&relative)
    }
}

#[cfg(test)]
#[path = "recovery_scope_test.rs"]
mod tests;
