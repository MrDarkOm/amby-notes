use crate::index::IndexError;
use crate::lock_util::LockExt;
use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::ops::Deref;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};

use rusqlite::Connection;

use crate::{model::IndexState, property_groups, vault_index};

/// The answer to a refresh of a few paths: the tree patch and the sync report for them.
#[derive(serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PathsRefresh {
    pub generation: u64,
    pub patch: crate::vault::tree_patch::TreePatch,
    pub sync: vault_index::SyncReport,
}

pub struct ActiveVault {
    pub root: PathBuf,
    pub connection: Connection,
    pub generation: u64,
    pub watcher_identity: Option<u64>,
    // Access is already serialized by VaultContext::conn. Interior mutation
    // lets a command record failure without recursively locking that mutex.
    pub index_health: Cell<IndexState>,
    /// Owned by this activation, so delayed callbacks cannot dirty a new vault.
    pub index_changes: Arc<Mutex<HashSet<PathBuf>>>,
}

impl ActiveVault {
    pub fn refresh(&self) -> Result<vault_index::LoadVaultResult, IndexError> {
        self.refresh_with_policy(true)
    }

    fn refresh_with_policy(
        &self,
        assign_ids: bool,
    ) -> Result<vault_index::LoadVaultResult, IndexError> {
        // Do not hold the event queue lock during I/O. New events remain queued
        // for the next refresh, even when they refer to a path in this batch.
        let changed = std::mem::take(&mut *self.index_changes.lock_or_recover());
        let result = vault_index::load_vault_with_policy(self, &self.root, &changed, assign_ids);
        if result.is_err() {
            self.index_changes.lock_or_recover().extend(changed);
        }
        result.map(|mut loaded| {
            loaded.generation = self.generation;
            loaded
        })
    }

    /// Reconcile watcher changes before rebuilding projections that depend on the note index.
    pub fn refresh_pending_index(&self) -> Result<(), IndexError> {
        if !self.index_changes.lock_or_recover().is_empty() {
            self.refresh()?;
        }
        Ok(())
    }

    /// A capability-scoped publish may rebuild cache rows but must never
    /// assign identities to other files as part of its refresh.
    pub fn refresh_pending_index_without_assigning_ids(&self) -> Result<(), IndexError> {
        if !self.index_changes.lock_or_recover().is_empty() {
            self.refresh_with_policy(false)?;
        }
        Ok(())
    }

    /// Bring the index and the tree up to date for `changed` only. `None` means the change is
    /// not one a point refresh can cover (the vault root, too many paths, an identity clash that
    /// needs the whole picture) and the caller has to run `refresh`.
    pub fn refresh_paths(
        &self,
        changed: HashSet<PathBuf>,
    ) -> Result<Option<PathsRefresh>, IndexError> {
        let Some(sync) = vault_index::sync_paths(self, &self.root, &changed)? else {
            return Ok(None);
        };
        let touched = changed
            .iter()
            .cloned()
            .chain(sync.path_to_id.keys().map(PathBuf::from))
            .collect::<Vec<_>>();
        let Some(patch) =
            crate::vault::tree_patch::patch_for_paths(&self.connection, &self.root, &touched)?
        else {
            return Ok(None);
        };
        // These events are answered; the next full refresh need not re-read their files.
        self.index_changes
            .lock_or_recover()
            .retain(|path| !changed.contains(path));
        Ok(Some(PathsRefresh {
            generation: self.generation,
            patch,
            sync,
        }))
    }

    pub fn reindex(&self) -> Result<vault_index::LoadVaultResult, IndexError> {
        let _ = property_groups::restore_cache_any(&self.connection, &self.root);
        let mut changed = HashSet::new();
        changed.insert(self.root.clone());
        self.index_changes.lock_or_recover().clear();
        let result = vault_index::load_vault_with_changes(self, &self.root, &changed);
        let _ =
            crate::database::projection::rebuild_database_projection(&self.connection, &self.root);
        result.map(|mut loaded| {
            loaded.generation = self.generation;
            loaded
        })
    }
}

impl Deref for ActiveVault {
    type Target = Connection;

    fn deref(&self) -> &Self::Target {
        &self.connection
    }
}

pub struct PreparedVault {
    root: PathBuf,
    connection: Connection,
    loaded: vault_index::LoadVaultResult,
}

#[cfg(test)]
impl PreparedVault {
    pub(crate) fn warnings(&self) -> &[String] {
        &self.loaded.sync.warnings
    }
}

/// The only managed backend state for an open vault. Root and SQLite
/// connection are always read under one mutex, so a command cannot observe a
/// new root paired with the prior vault's index connection.
/// What an opening of a vault is busy with, for the person who waits.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OpeningStage {
    /// The index is built from nothing: `done` of `total` notes are in it.
    Notes {
        done: usize,
        total: usize,
    },
    /// All notes are read; their links and the search are prepared.
    Search,
    Databases,
}

/// How a vault is opened.
pub struct Opening<'a> {
    /// False: a note without an `amby-id` refuses the opening with [`IndexError::NeedsIdentity`]
    /// before any note is written. The caller then runs the ID migration, which keeps a backup.
    pub assign_ids: bool,
    pub progress: &'a mut dyn FnMut(OpeningStage),
}

#[derive(Default)]
pub struct VaultContext {
    /// Kept as `conn` during the transition so all database command call sites
    /// lock this single context rather than a separate connection mutex.
    pub conn: Mutex<Option<ActiveVault>>,
    /// Serializes filesystem mutations and vault activation without keeping
    /// the SQLite connection mutex across the disk-heavy phase.
    pub mutation_gate: Mutex<()>,
    /// Lock-free mirror of `ActiveVault::generation` (`0` when no vault is open).
    /// Updated only while holding `conn` in `commit_activation_locked` and `close_under_gate`.
    active_generation: AtomicU64,
    /// Highest generation ever committed on this context, so closing and reopening a vault
    /// never reuses a prior generation number.
    last_committed_generation: AtomicU64,
    // The active vault and in-flight work own their reservations. Keep only
    // weak references here so a reactivation can reuse a reservation while
    // other work finishes, without keeping inactive vaults locked.
    desktop_leases: Mutex<HashMap<PathBuf, Weak<File>>>,
    active_desktop_lease: Mutex<Option<(PathBuf, Arc<File>)>>,
}

/// No vault is open, so there is nothing to answer about.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct NoVaultOpen;

impl std::fmt::Display for NoVaultOpen {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("No vault is open")
    }
}

impl std::error::Error for NoVaultOpen {}

impl From<NoVaultOpen> for String {
    fn from(error: NoVaultOpen) -> Self {
        error.to_string()
    }
}

impl From<NoVaultOpen> for crate::storage_error::StorageError {
    fn from(error: NoVaultOpen) -> Self {
        Self::new(
            crate::storage_error::StorageErrorCode::Failed,
            error.to_string(),
        )
    }
}

impl VaultContext {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn get(&self) -> Result<PathBuf, NoVaultOpen> {
        self.root()
    }

    pub fn generation(&self) -> Result<u64, NoVaultOpen> {
        self.conn
            .lock_or_recover()
            .as_ref()
            .map(|active| active.generation)
            .ok_or(NoVaultOpen)
    }

    /// Lock-free read of the currently active vault generation (`None` when no vault is open).
    /// Safe to call from the UI/event-loop thread before spawning blocking work.
    pub fn generation_fast(&self) -> Option<u64> {
        match self.active_generation.load(Ordering::Acquire) {
            0 => None,
            generation => Some(generation),
        }
    }

    pub fn root(&self) -> Result<PathBuf, NoVaultOpen> {
        let active = self.conn.lock_or_recover();
        let active = active.as_ref().ok_or(NoVaultOpen)?;
        Ok(active.root.clone())
    }

    #[cfg(any(test, feature = "test-support"))]
    pub fn with_active<T>(
        &self,
        operation: impl FnOnce(&ActiveVault) -> Result<T, String>,
    ) -> Result<T, String> {
        let active = self.conn.lock_or_recover();
        operation(active.as_ref().ok_or("No vault is open")?)
    }

    pub fn reserve_desktop(&self, root: &Path) -> Result<Arc<File>, String> {
        let mut leases = self.desktop_leases.lock_or_recover();
        if let Some(lease) = leases.get(root).and_then(Weak::upgrade) {
            return Ok(lease);
        }
        leases.retain(|_, lease| lease.strong_count() > 0);
        let lease = Arc::new(crate::structural::try_lease(root).map_err(str::to_owned)?);
        leases.insert(root.to_owned(), Arc::downgrade(&lease));
        Ok(lease)
    }

    pub fn active_desktop_lease(&self) -> Option<(PathBuf, Arc<File>)> {
        self.active_desktop_lease.lock_or_recover().clone()
    }

    /// Observe an active or in-flight reservation without opening the lock file.
    pub fn holds_desktop_lease(&self, root: &Path) -> bool {
        let leases = self.desktop_leases.lock_or_recover();
        let active = |path: &Path| {
            leases
                .get(path)
                .is_some_and(|lease| lease.strong_count() > 0)
        };
        active(root)
            || root
                .canonicalize()
                .is_ok_and(|canonical| active(&canonical))
    }

    fn canonical_vault(candidate: &str) -> Result<PathBuf, IndexError> {
        let root = Path::new(candidate)
            .canonicalize()
            .map_err(|error| IndexError::Unscannable(format!("Vault not accessible: {error}")))?;
        if !root.is_dir() {
            return Err(IndexError::Unscannable(format!(
                "Vault is not a directory: {}",
                root.display()
            )));
        }

        Ok(root)
    }

    #[cfg(test)]
    pub(crate) fn prepare_activation(candidate: &str) -> Result<PreparedVault, IndexError> {
        let root = Self::canonical_vault(candidate)?;
        let _lease = crate::structural::try_lease(&root).map_err(str::to_owned)?;
        Self::prepare_root(
            root,
            Opening {
                assign_ids: true,
                progress: &mut |_| {},
            },
        )
    }

    fn prepare_root(root: PathBuf, opening: Opening<'_>) -> Result<PreparedVault, IndexError> {
        let Opening {
            assign_ids,
            progress,
        } = opening;
        let (connection, recovery_notices) = recover_before_load(&root)?;
        let mut loaded = vault_index::load_vault_to_open(
            &connection,
            &root,
            assign_ids,
            progress,
            |progress| {
                progress(OpeningStage::Databases);
                let _ = crate::database::projection::rebuild_after_index_sync(&connection, &root);
                // Files may have changed while the vault was closed.
                let _ = crate::project::index::rebuild_project_index(&connection, &root);
            },
        )?;
        loaded.sync.warnings.extend(recovery_notices);

        Ok(PreparedVault {
            root,
            connection,
            loaded,
        })
    }

    /// Commit a fully prepared vault in one replacement, then run the
    /// post-commit setup while the context remains locked. If setup fails, the
    /// prior active vault is restored before any command can observe the new
    /// context.
    fn commit_activation_locked(
        &self,
        prepared: PreparedVault,
        after_commit: impl FnOnce(&ActiveVault) -> Result<(), String>,
    ) -> Result<(vault_index::LoadVaultResult, u64), IndexError> {
        let mut active = self.conn.lock_or_recover();
        let current = active.as_ref().map_or(0, |current| current.generation);
        let floor = self
            .last_committed_generation
            .load(Ordering::Acquire)
            .max(current);
        let generation = floor.saturating_add(1);
        let previous = active.take();
        *active = Some(ActiveVault {
            root: prepared.root,
            connection: prepared.connection,
            generation,
            watcher_identity: None,
            index_health: Cell::new(IndexState::Healthy),
            index_changes: Arc::new(Mutex::new(HashSet::new())),
        });
        if let Err(error) = after_commit(active.as_ref().expect("active vault was just set")) {
            *active = previous;
            return Err(error.into());
        }
        self.last_committed_generation
            .store(generation, Ordering::Release);
        self.active_generation.store(generation, Ordering::Release);
        Ok((prepared.loaded, generation))
    }

    pub fn activate<T>(
        &self,
        candidate: &str,
        update_scopes: impl FnOnce(&Path) -> Result<(), String>,
        result: impl FnOnce(vault_index::LoadVaultResult, u64) -> T,
    ) -> Result<T, IndexError> {
        let opening = Opening {
            assign_ids: true,
            progress: &mut |_| {},
        };
        self.activate_with(candidate, opening, update_scopes, result)
    }

    pub fn activate_with<T>(
        &self,
        candidate: &str,
        opening: Opening<'_>,
        update_scopes: impl FnOnce(&Path) -> Result<(), String>,
        result: impl FnOnce(vault_index::LoadVaultResult, u64) -> T,
    ) -> Result<T, IndexError> {
        let _mutation_guard = self.mutation_gate.lock_or_recover();
        let root = Self::canonical_vault(candidate)?;
        let lease = self.reserve_desktop(&root)?;
        let prepared = Self::prepare_root(root.clone(), opening)?;
        let (loaded, generation) =
            self.commit_activation_locked(prepared, |active| update_scopes(&active.root))?;
        // The desktop finishes the old sync session here, after the connection
        // lock is released and before the previous reservation is dropped.
        let result = result(loaded, generation);
        *self.active_desktop_lease.lock_or_recover() = Some((root, lease));
        Ok(result)
    }

    pub fn set_watcher_identity(&self, watcher_identity: Option<u64>) -> Result<(), NoVaultOpen> {
        let mut active = self.conn.lock_or_recover();
        let active = active.as_mut().ok_or(NoVaultOpen)?;
        if active.watcher_identity == watcher_identity {
            return Ok(());
        }
        active.watcher_identity = watcher_identity;
        Ok(())
    }

    pub fn mark_index_rebuild_required(&self) -> Result<(), NoVaultOpen> {
        let mut active = self.conn.lock_or_recover();
        let active = active.as_mut().ok_or(NoVaultOpen)?;
        active.index_health.set(IndexState::RebuildRequired);
        Ok(())
    }

    /// Closes the active vault and drops its desktop lease while the caller already holds
    /// `mutation_gate`, so no window or CLI write can run between the final flush and close.
    pub fn close_under_gate(&self, _gate: &std::sync::MutexGuard<'_, ()>) -> Option<PathBuf> {
        let mut active = self.conn.lock_or_recover();
        let previous = active.take().map(|active| active.root);
        self.active_generation.store(0, Ordering::Release);
        drop(active);
        *self.active_desktop_lease.lock_or_recover() = None;
        previous
    }

    /// Reindex the open vault while the caller holds `mutation_gate`.
    pub fn reindex_under_gate(
        &self,
        gate: &std::sync::MutexGuard<'_, ()>,
    ) -> Result<vault_index::LoadVaultResult, IndexError> {
        self.reindex_under_gate_with_hooks(gate, &mut |_| {})
    }

    /// Reindex with a test hook invoked during disk-prepare phases so concurrency tests can assert
    /// that `conn` is unlocked while `mutation_gate` stays held.
    ///
    /// Safety: the caller holds `mutation_gate` across the entire reindex, so no desktop write,
    /// vault switch, close, or CLI mutation can interleave between preparation and SQLite apply.
    /// `index_changes` is cleared *before* scanning disk (and restored with `root` on failure), so
    /// external editor or encrypted sync changes arriving during the scan remain pending for the
    /// next refresh. `conn` is locked only for short SQLite reads/transactions so concurrent read
    /// commands do not wait behind disk walking, Markdown parsing, tree building, or database
    /// shard discovery.
    pub(crate) fn reindex_under_gate_with_hooks(
        &self,
        _gate: &std::sync::MutexGuard<'_, ()>,
        on_phase: &mut dyn FnMut(ReindexPhase),
    ) -> Result<vault_index::LoadVaultResult, IndexError> {
        // Phase 1 (short conn lock): snapshot active root/generation/db_by_id and clear pending
        // watcher queue before scanning disk so later external/sync events are preserved.
        let (root, generation, index_changes, db_by_id) = {
            let guard = self.conn.lock_or_recover();
            let active = guard
                .as_ref()
                .ok_or_else(|| IndexError::from("No vault open".to_owned()))?;
            let db_by_id = vault_index::db_snapshot(&active.connection)?.0;
            active.index_changes.lock_or_recover().clear();
            (
                active.root.clone(),
                active.generation,
                Arc::clone(&active.index_changes),
                db_by_id,
            )
        };

        // Phase 2 (unlocked): walk disk, read and parse notes in parallel, assign missing IDs,
        // compute tags/links/searchable text, and detect moves without holding `conn`.
        let prepared_sync = match crate::index::prepare_full_sync(&root, &db_by_id) {
            Ok(prepared) => prepared,
            Err(error) => {
                index_changes.lock_or_recover().insert(root);
                return Err(error);
            }
        };
        on_phase(ReindexPhase::DiskScan);

        // Phase 3 (short conn lock): apply prepared note rows in one SQLite transaction and read
        // back the indexed note list for tree building and database discovery.
        let (sync, notes, indexed) = {
            let guard = self.conn.lock_or_recover();
            let active = guard
                .as_ref()
                .ok_or_else(|| IndexError::from("No vault open".to_owned()))?;
            if active.generation != generation {
                return Err(IndexError::from(
                    "Vault changed while reindexing".to_owned(),
                ));
            }
            let sync = match crate::index::apply_prepared_sync(
                &active.connection,
                &active.root,
                prepared_sync,
            ) {
                Ok(sync) => sync,
                Err(error) => {
                    index_changes.lock_or_recover().insert(root);
                    return Err(error);
                }
            };
            let notes = vault_index::list_notes(&active.connection, &active.root)?;
            let indexed = crate::index::indexed_notes(&active.connection)?;
            (sync, notes, indexed)
        };

        // Phase 4 (unlocked): build sidebar tree, prepare property cache rows, and discover/parse
        // database manifests, shards, views and templates without holding `conn`.
        on_phase(ReindexPhase::TreeAndProjectionPrepare);
        let tree = crate::vault::tree::build_tree(&root, &notes)?;
        let prepared_props = property_groups::prepare_cache_any(&root, &notes);
        let prepared_db =
            crate::database::projection::prepare_database_projection(&root, Some(&indexed));

        // Phase 5 (short conn lock): publish pre-parsed property cache and database projection.
        {
            let guard = self.conn.lock_or_recover();
            let active = guard
                .as_ref()
                .ok_or_else(|| IndexError::from("No vault open".to_owned()))?;
            if active.generation != generation {
                return Err(IndexError::from(
                    "Vault changed while reindexing".to_owned(),
                ));
            }
            if let Ok(prepared_props) = prepared_props {
                let _ = property_groups::apply_prepared_cache(&active.connection, prepared_props);
            }
            if let Ok(prepared_db) = prepared_db {
                let _ = crate::database::projection::publish_prepared_database_projection(
                    &active.connection,
                    prepared_db,
                );
            }
        }

        Ok(vault_index::LoadVaultResult {
            generation,
            vault_path: vault_index::path_string(&root),
            tree,
            notes,
            sync,
        })
    }

    /// Rebuild the database projection while the caller holds `mutation_gate`.
    pub fn rebuild_database_projection_under_gate(
        &self,
        gate: &std::sync::MutexGuard<'_, ()>,
    ) -> Result<crate::database::projection::ProjectionReport, crate::database::failure::Refusal>
    {
        self.rebuild_database_projection_under_gate_with_hook(gate, &mut || {})
    }

    pub(crate) fn rebuild_database_projection_under_gate_with_hook(
        &self,
        _gate: &std::sync::MutexGuard<'_, ()>,
        on_prepare: &mut dyn FnMut(),
    ) -> Result<crate::database::projection::ProjectionReport, crate::database::failure::Refusal>
    {
        // Reconcile pending note-index watcher changes first, then release `conn` before walking
        // database containers and parsing shards/views/templates on disk.
        let (root, generation, indexed) = {
            let guard = self.conn.lock_or_recover();
            let active = guard.as_ref().ok_or_else(|| {
                crate::database::failure::Refusal::from(IndexError::from(
                    "No vault open".to_owned(),
                ))
            })?;
            active.refresh_pending_index()?;
            let indexed = crate::index::indexed_notes(&active.connection)?;
            (active.root.clone(), active.generation, indexed)
        };

        on_prepare();
        let prepared =
            crate::database::projection::prepare_database_projection(&root, Some(&indexed))?;

        let guard = self.conn.lock_or_recover();
        let active = guard.as_ref().ok_or_else(|| {
            crate::database::failure::Refusal::from(IndexError::from("No vault open".to_owned()))
        })?;
        if active.generation != generation {
            return Err(crate::database::failure::Refusal::from(IndexError::from(
                "Vault changed while rebuilding projection".to_owned(),
            )));
        }
        crate::database::projection::publish_prepared_database_projection(
            &active.connection,
            prepared,
        )
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ReindexPhase {
    DiskScan,
    TreeAndProjectionPrepare,
}

/// Repair interrupted vault operations before opening or rebuilding the index.
pub(crate) fn recover_before_load(root: &Path) -> Result<(Connection, Vec<String>), IndexError> {
    crate::structural::recover_desktop(root)?;
    // К11 (ж): the old trash moves into the archive when the vault is opened, before the index,
    // the watcher and the synchronisation look at it. A failure leaves everything in place (the
    // journal resumes it at the next opening) and does not stop the vault from opening.
    crate::archive_migration::run_when_opening(root);
    // Stale atomic-write staging files from a crash are moved (never deleted) into
    // `.amby/recovery/staging/`; a failure never stops the vault from opening.
    let _ = crate::staging_recovery::recover_stale_staging(root);

    // Activation only consumes the migration journal check. The index load
    // scans and reconciles notes after recovery has finished.
    if !root.is_dir() {
        return Err(IndexError::Unscannable(format!(
            "Not a directory: {}",
            vault_index::path_string(root)
        )));
    }
    if let Some(recovery) = vault_index::unfinished_id_migrations(root)?.first() {
        return Err(format!(
            "An unfinished ID migration must be recovered before opening this vault: {}",
            recovery.journal_path
        )
        .into());
    }
    let blocked_relations = crate::database::recovery_scope::recover_relation_journals(root);
    let connection = vault_index::open_connection(root)?;
    // What this device began before it stopped is finished first (З29); then the mirror.
    let mut property_ops_quarantined: Vec<String> = Vec::new();
    let mut property_ops_failed: Vec<String> = Vec::new();
    if property_groups::in_groups(root) {
        match property_groups::recover_operations(&connection, root) {
            Ok(report) => {
                property_ops_quarantined = report.quarantined;
                property_ops_failed = report.failed;
            }
            Err(error) => {
                property_ops_failed.push(error.to_string());
            }
        }
        property_groups::check_old_version_on_open(&connection, root);
    }
    property_groups::restore_cache_any(&connection, root)?;
    let _ = crate::recovery::sweep_expired_recovery(root);
    // Notices for the user, prefixed `recovery:` so the renderer shows only
    // these from the sync warnings. Evidence is always preserved.
    let mut recovery_notices: Vec<String> = Vec::new();
    for entry in &blocked_relations {
        let event = match entry.namespace {
            crate::database::recovery_scope::RecoveryNamespace::Relation => {
                "relation_recovery_blocked"
            }
            crate::database::recovery_scope::RecoveryNamespace::RelationSchema => {
                "relation_schema_recovery_blocked"
            }
        };
        tracing::error!(
            event = event,
            operation_id = %entry.operation_id,
            detail = %entry.detail
        );
        recovery_notices.push(entry.notice());
    }
    // An unreadable or newer property-edit journal was moved aside, not deleted.
    for name in &property_ops_quarantined {
        tracing::error!(event = "property_ops_journal_quarantined", detail = %name);
        recovery_notices.push(format!("recovery:property-ops:{name}"));
    }
    for detail in &property_ops_failed {
        tracing::error!(event = "property_ops_recovery_failed", detail = %detail);
        recovery_notices.push(format!("recovery:property-ops:{detail}"));
    }
    for anomaly in crate::recycle_bin::detect_anomalies(root) {
        tracing::warn!(
            event = "trash_anomaly",
            id = %anomaly.id,
            kind = ?anomaly.kind
        );
        recovery_notices.push(format!("recovery:trash:{}:{:?}", anomaly.id, anomaly.kind));
    }
    // Unreadable or unrecoverable batch journals are quarantined, never
    // dropped, and must not lock the user out of the vault.
    match crate::database::mutations::recover_pending_batches(root) {
        Ok(report) => {
            for entry in &report.quarantined {
                tracing::error!(event = "database_batch_journal_quarantined", detail = %entry);
                recovery_notices.push(format!("recovery:batch:{entry}"));
            }
        }
        Err(error) => {
            tracing::error!(event = "database_batch_recovery_failed", error = %error);
            recovery_notices.push(format!("recovery:batch:{error}"));
        }
    }
    // A project creation interrupted before its structure file was written
    // is cleaned up conditionally; whatever cannot be is quarantined.
    match crate::project::recovery::recover_pending_projects(root) {
        Ok(report) => {
            for entry in &report.quarantined {
                tracing::error!(event = "project_journal_quarantined", detail = %entry);
                recovery_notices.push(format!("recovery:project:{entry}"));
            }
        }
        Err(error) => {
            tracing::error!(event = "project_recovery_failed", error = %error);
            recovery_notices.push(format!("recovery:project:{error}"));
        }
    }
    Ok((connection, recovery_notices))
}

#[cfg(test)]
mod opening_tests;
#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::Arc;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("amby-context-{name}-{nanos}"));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("Note.md"), "# Note").unwrap();
        root
    }

    #[test]
    fn failed_database_open_keeps_the_previous_active_vault() {
        let context = VaultContext::default();
        let first = temp_dir("first");
        context
            .activate(first.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();
        let original_root = context.root().unwrap();

        let broken = temp_dir("broken");
        fs::write(broken.join(".amby"), "not a directory").unwrap();
        assert!(context
            .activate(broken.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .is_err());

        assert_eq!(context.root().unwrap(), original_root);
    }

    #[test]
    fn unfinished_id_migration_blocks_activation_before_index_or_identity_writes() {
        let context = VaultContext::default();
        let first = temp_dir("migration-first");
        context
            .activate(first.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();
        let generation = context.conn.lock_or_recover().as_ref().unwrap().generation;

        let interrupted = temp_dir("migration-interrupted");
        vault_index::fail_next_migration_stage(2);
        assert!(vault_index::apply_id_migration(&interrupted).is_err());
        let pending = vault_index::unfinished_id_migrations(&interrupted).unwrap();
        assert_eq!(pending.len(), 1);
        let original = fs::read(interrupted.join("Note.md")).unwrap();
        let new_note = interrupted.join("New.md");
        fs::write(&new_note, "# New").unwrap();

        let error = context
            .activate(interrupted.to_str().unwrap(), |_| unreachable!(), |_, _| ())
            .unwrap_err()
            .to_string();
        assert!(error.contains("An unfinished ID migration must be recovered"));
        assert!(error.contains(&pending[0].journal_path));
        assert!(!vault_index::db_path(&interrupted).exists());
        assert_eq!(fs::read(interrupted.join("Note.md")).unwrap(), original);
        assert_eq!(fs::read(&new_note).unwrap(), b"# New");
        assert_eq!(context.root().unwrap(), first.canonicalize().unwrap());
        assert_eq!(
            context.conn.lock_or_recover().as_ref().unwrap().generation,
            generation
        );
    }

    #[test]
    fn failed_scope_update_does_not_commit_a_half_active_vault() {
        let context = VaultContext::default();
        let first = temp_dir("scope-first");
        context
            .activate(first.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();
        let original_root = context.root().unwrap();
        let second = temp_dir("scope-second");

        assert!(context
            .activate(
                second.to_str().unwrap(),
                |_| Err("scope rejected".to_string()),
                |_, _| ()
            )
            .is_err());

        assert_eq!(context.root().unwrap(), original_root);
    }

    #[test]
    fn generation_advances_only_after_a_successful_commit() {
        let context = VaultContext::default();
        let first = temp_dir("generation-first");
        let (first_path, first_generation) = context
            .activate(
                first.to_str().unwrap(),
                |_| Ok(()),
                |loaded, generation| (loaded.vault_path, generation),
            )
            .unwrap();
        let failed = temp_dir("generation-failed");
        assert!(context
            .activate(
                failed.to_str().unwrap(),
                |_| Err("scope rejected".to_string()),
                |_, _| ()
            )
            .is_err());
        let second = temp_dir("generation-second");
        let second_generation = context
            .activate(
                second.to_str().unwrap(),
                |_| Ok(()),
                |_, generation| generation,
            )
            .unwrap();

        assert_eq!(first_generation, 1);
        assert_eq!(second_generation, 2);
        assert_eq!(PathBuf::from(first_path), first.canonicalize().unwrap());
    }

    #[test]
    fn reading_active_vault_data_does_not_advance_generation() {
        let context = VaultContext::default();
        let vault = temp_dir("active-refresh");
        let generation = context
            .activate(
                vault.to_str().unwrap(),
                |_| Ok(()),
                |_, generation| generation,
            )
            .unwrap();

        let loaded = context
            .with_active(|active| {
                vault_index::load_vault(active, &active.root).map_err(String::from)
            })
            .unwrap();

        assert_eq!(loaded.generation, 0);
        assert_eq!(
            PathBuf::from(loaded.vault_path),
            vault.canonicalize().unwrap()
        );
        assert_eq!(context.generation().unwrap(), generation);
    }

    #[test]
    fn index_failure_marks_the_active_context_for_rebuild() {
        let context = VaultContext::default();
        let vault = temp_dir("index-rebuild");
        context
            .activate(vault.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();

        context.mark_index_rebuild_required().unwrap();
        context
            .with_active(|active| {
                assert_eq!(active.index_health.get(), IndexState::RebuildRequired);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn root_and_connection_are_observed_from_the_same_active_vault() {
        let context = VaultContext::default();
        let vault = temp_dir("consistent");
        context
            .activate(vault.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();

        context
            .with_active(|active| {
                let database: String = active
                    .connection
                    .query_row("PRAGMA database_list", [], |row| row.get(2))
                    .map_err(|error| error.to_string())?;
                assert!(Path::new(&database).starts_with(&active.root));
                assert_eq!(active.index_health.get(), IndexState::Healthy);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn concurrent_commands_observe_a_consistent_root_and_connection() {
        let context = Arc::new(VaultContext::default());
        let vault = temp_dir("concurrent-first");
        let alternate_vault = temp_dir("concurrent-second");
        context
            .activate(vault.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();

        let switcher_context = Arc::clone(&context);
        let switcher = std::thread::spawn(move || {
            for index in 0..16 {
                let target = if index % 2 == 0 {
                    &alternate_vault
                } else {
                    &vault
                };
                switcher_context
                    .activate(target.to_str().unwrap(), |_| Ok(()), |_, _| ())
                    .unwrap();
            }
        });
        let commands = (0..8)
            .map(|_| {
                let context = Arc::clone(&context);
                std::thread::spawn(move || {
                    for _ in 0..16 {
                        context.with_active(|active| {
                            let database: String = active
                                .connection
                                .query_row("PRAGMA database_list", [], |row| row.get(2))
                                .map_err(|error| error.to_string())?;
                            assert!(Path::new(&database).starts_with(&active.root));
                            Ok(())
                        })?;
                    }
                    Ok::<(), String>(())
                })
            })
            .collect::<Vec<_>>();

        switcher.join().unwrap();
        for command in commands {
            command.join().unwrap().unwrap();
        }
    }

    #[test]
    fn stuck_batch_journal_is_quarantined_and_reported_without_blocking_activation() {
        let vault = temp_dir("quarantine-notice");
        fs::write(vault.join("Note.md"), "# Note\n").unwrap();
        let batches = vault.join(".amby/recovery/database_batches");
        fs::create_dir_all(&batches).unwrap();
        fs::write(batches.join("broken.json"), b"{ not a journal").unwrap();

        let prepared = VaultContext::prepare_activation(vault.to_str().unwrap()).unwrap();
        assert!(
            prepared
                .loaded
                .sync
                .warnings
                .iter()
                .any(|warning| warning.starts_with("recovery:batch:")
                    && warning.contains("broken.json")),
            "{:?}",
            prepared.loaded.sync.warnings
        );
        assert_eq!(prepared.loaded.notes.len(), 1, "the vault still opens");
        assert_eq!(
            fs::read(batches.join("quarantine/broken.json")).unwrap(),
            b"{ not a journal"
        );
    }

    #[test]
    fn reindexing_active_vault_rescans_all_notes_and_rebuilds_tree() {
        let context = VaultContext::default();
        let vault = temp_dir("reindex");
        fs::write(vault.join("Note.md"), "# Note Content\n").unwrap();
        context
            .activate(vault.to_str().unwrap(), |_| Ok(()), |loaded, _| loaded)
            .unwrap();

        let reindexed = context
            .with_active(|active| active.reindex().map_err(String::from))
            .unwrap();
        assert_eq!(reindexed.notes.len(), 1);
        assert_eq!(reindexed.tree.len(), 1);
    }

    #[test]
    fn open_and_reindex_do_not_mutate_legacy_database_or_recovery() {
        let context = VaultContext::default();
        let vault = temp_dir("legacy_db_open_reindex");
        let db_dir = vault.join("MyDatabase");
        fs::create_dir_all(db_dir.join(".ambd/views")).unwrap();
        fs::create_dir_all(db_dir.join(".ambd/records")).unwrap();
        let recovery_dir = db_dir.join(".ambd/recovery");
        fs::create_dir_all(&recovery_dir).unwrap();

        let manifest_bytes = br#"{
  "format": "amby-database",
  "formatVersion": 1,
  "databaseId": "01J00000000000000000000001",
  "name": "MyDatabase",
  "locked": false,
  "membership": {"kind": "filesystem-descendants", "recursive": true},
  "properties": [],
  "viewOrder": ["01J00000000000000000000002"],
  "defaultViewId": "01J00000000000000000000002"
}"#;
        let view_bytes = br#"{
  "format": "amby-database-view",
  "formatVersion": 1,
  "databaseId": "01J00000000000000000000001",
  "viewId": "01J00000000000000000000002",
  "name": "Table",
  "layout": "table"
}"#;
        let record_bytes = br#"{
  "format": "amby-database-record",
  "formatVersion": 1,
  "databaseId": "01J00000000000000000000001",
  "noteId": "01J00000000000000000000003",
  "values": {}
}"#;
        let recovery_bytes = b"durable recovery data to preserve";
        let note_bytes =
            b"---\namby-id: 01J00000000000000000000003\n---\n# My Note\nBody content\n";

        let manifest_path = db_dir.join("ambd.json");
        let view_path = db_dir.join(".ambd/views/01J00000000000000000000002.json");
        let record_path = db_dir.join(".ambd/records/01J00000000000000000000003.json");
        let recovery_file = recovery_dir.join("journal.json");
        let note_path = db_dir.join("My Note.md");

        fs::write(&manifest_path, manifest_bytes).unwrap();
        fs::write(&view_path, view_bytes).unwrap();
        fs::write(&record_path, record_bytes).unwrap();
        fs::write(&recovery_file, recovery_bytes).unwrap();
        fs::write(&note_path, note_bytes).unwrap();

        // 1. Activate vault (prepare_activation)
        context
            .activate(vault.to_str().unwrap(), |_| Ok(()), |loaded, _| loaded)
            .unwrap();

        // Verify files are completely untouched after activation
        assert_eq!(fs::read(&manifest_path).unwrap(), manifest_bytes);
        assert_eq!(fs::read(&view_path).unwrap(), view_bytes);
        assert_eq!(fs::read(&record_path).unwrap(), record_bytes);
        assert_eq!(fs::read(&recovery_file).unwrap(), recovery_bytes);
        assert_eq!(fs::read(&note_path).unwrap(), note_bytes);

        // 2. Reindex vault
        context
            .with_active(|active| active.reindex().map_err(String::from))
            .unwrap();

        // Verify files are still completely untouched after reindex
        assert_eq!(fs::read(&manifest_path).unwrap(), manifest_bytes);
        assert_eq!(fs::read(&view_path).unwrap(), view_bytes);
        assert_eq!(fs::read(&record_path).unwrap(), record_bytes);
        assert_eq!(fs::read(&recovery_file).unwrap(), recovery_bytes);
        assert_eq!(fs::read(&note_path).unwrap(), note_bytes);
    }

    #[test]
    fn generation_survives_a_connection_mutex_poisoned_by_a_panic() {
        let context = Arc::new(VaultContext::default());
        let clone = Arc::clone(&context);
        let _ = std::thread::spawn(move || {
            let _guard = clone.conn.lock().unwrap();
            panic!("poison the connection mutex");
        })
        .join();
        assert!(context.conn.is_poisoned());

        assert_eq!(context.generation(), Err(NoVaultOpen));
    }

    #[test]
    fn switching_vaults_releases_the_previous_desktop_lease() {
        let context = VaultContext::default();
        let first = temp_dir("lease-first");
        let second = temp_dir("lease-second");
        let failed = temp_dir("lease-failed");

        context
            .activate(first.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();
        assert!(
            crate::structural::try_lease(&first).is_err(),
            "active vault must hold its desktop lease"
        );

        context
            .activate(second.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();
        assert!(!context.holds_desktop_lease(&first));
        assert!(context.holds_desktop_lease(&second));
        assert!(
            crate::structural::try_lease(&first).is_ok(),
            "switching away must release the previous vault's lease"
        );
        assert!(
            crate::structural::try_lease(&second).is_err(),
            "new active vault must hold its desktop lease"
        );

        // A failed switch keeps the current vault locked and releases the rejected vault.
        assert!(context
            .activate(
                failed.to_str().unwrap(),
                |_| Err("scope rejected".to_string()),
                |_, _| (),
            )
            .is_err());
        assert!(crate::structural::try_lease(&second).is_err());
        assert!(crate::structural::try_lease(&failed).is_ok());

        // In-flight work holding a cloned lease keeps that vault reserved until the work ends.
        let in_flight = context.active_desktop_lease().expect("second lease");
        context
            .activate(first.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();
        assert!(context.holds_desktop_lease(&second));
        assert!(crate::structural::try_lease(&second).is_err());
        drop(in_flight);
        assert!(!context.holds_desktop_lease(&second));
        assert!(crate::structural::try_lease(&second).is_ok());
    }

    #[test]
    fn reindex_leaves_connection_unlocked_during_disk_prepare() {
        let context = VaultContext::default();
        let vault = temp_dir("reindex-short-lock");
        let db_dir = vault.join("Tasks");
        fs::create_dir_all(&db_dir).unwrap();
        fs::write(
            db_dir.join("Tasks.json"),
            r#"{"format":"amby-database","formatVersion":1,"databaseId":"01J00000000000000000000091","name":"Tasks","properties":[],"viewOrder":[],"templateOrder":[]}"#,
        )
        .unwrap();
        fs::write(
            db_dir.join("Task 1.md"),
            "---\namby-id: 01J00000000000000000000092\n---\n# Task 1\nBody\n",
        )
        .unwrap();
        context
            .activate(vault.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();

        let mut saw_disk_scan = false;
        let mut saw_tree_prepare = false;
        let gate = context.mutation_gate.lock_or_recover();
        let loaded = context
            .reindex_under_gate_with_hooks(&gate, &mut |phase| {
                assert!(
                    context.mutation_gate.try_lock().is_err(),
                    "mutation_gate must stay held so writes remain serialized"
                );
                assert!(
                    context.conn.try_lock().is_ok(),
                    "conn must be free for read commands during {phase:?}"
                );
                match phase {
                    ReindexPhase::DiskScan => saw_disk_scan = true,
                    ReindexPhase::TreeAndProjectionPrepare => saw_tree_prepare = true,
                }
            })
            .unwrap();
        drop(gate);
        assert!(saw_disk_scan && saw_tree_prepare);
        assert_eq!(loaded.notes.len(), 2);
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn reindex_preserves_watcher_and_sync_changes_arriving_during_scan() {
        let context = VaultContext::default();
        let vault = temp_dir("reindex-watcher-race");
        let note_path = vault.join("Note.md");
        fs::write(
            &note_path,
            "---\namby-id: 01J00000000000000000000093\n---\n# v1\n",
        )
        .unwrap();
        context
            .activate(vault.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();
        let index_changes = {
            let active = context.conn.lock_or_recover();
            Arc::clone(&active.as_ref().unwrap().index_changes)
        };
        let canonical_note = note_path.canonicalize().unwrap();

        let gate = context.mutation_gate.lock_or_recover();
        context
            .reindex_under_gate_with_hooks(&gate, &mut |phase| {
                if phase == ReindexPhase::DiskScan {
                    // Simulate an external editor or encrypted sync writing after the disk scan
                    // read the old bytes and the watcher queuing the path into index_changes.
                    fs::write(
                        &canonical_note,
                        "---\namby-id: 01J00000000000000000000093\n---\n# v2 from sync\n",
                    )
                    .unwrap();
                    index_changes
                        .lock_or_recover()
                        .insert(canonical_note.clone());
                }
            })
            .unwrap();
        drop(gate);

        assert!(
            index_changes.lock_or_recover().contains(&canonical_note),
            "watcher/sync change queued during scan must remain pending for the next refresh"
        );
        // Subsequent refresh_paths picks up the v2 content.
        let mut changed = HashSet::new();
        changed.insert(canonical_note);
        context
            .with_active(|active| active.refresh_paths(changed).map_err(String::from))
            .unwrap();
        let note = context
            .with_active(|active| {
                vault_index::note_by_id(active, &active.root, "01J00000000000000000000093")
                    .map_err(String::from)
            })
            .unwrap();
        assert_eq!(note.title, "v2 from sync");
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn reindex_allows_concurrent_reads_while_serializing_writes() {
        use std::sync::Barrier;

        let context = Arc::new(VaultContext::default());
        let vault = temp_dir("reindex-concurrent");
        let note_path = vault.join("Note.md");
        let note_id = "01J00000000000000000000094";
        fs::write(&note_path, format!("---\namby-id: {note_id}\n---\n# v1\n")).unwrap();
        context
            .activate(vault.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();
        let canonical_note = note_path.canonicalize().unwrap();

        let in_scan = Arc::new(Barrier::new(2));
        let release_scan = Arc::new(Barrier::new(2));

        let reindex_ctx = Arc::clone(&context);
        let in_scan_tx = Arc::clone(&in_scan);
        let release_rx = Arc::clone(&release_scan);
        let reindex_thread = std::thread::spawn(move || {
            let gate = reindex_ctx.mutation_gate.lock_or_recover();
            reindex_ctx
                .reindex_under_gate_with_hooks(&gate, &mut |phase| {
                    if phase == ReindexPhase::DiskScan {
                        in_scan_tx.wait();
                        release_rx.wait();
                    }
                })
                .unwrap()
        });

        // Wait until reindex is paused inside DiskScan.
        in_scan.wait();

        // A concurrent reader must acquire `conn` immediately without waiting for reindex.
        if context.conn.try_lock().is_err() {
            release_scan.wait();
            let _ = reindex_thread.join();
            panic!("conn was still locked during reindex DiskScan; concurrent reads would block");
        }
        let read_title = context
            .with_active(|active| {
                vault_index::note_by_id(active, &active.root, note_id)
                    .map(|note| note.title)
                    .map_err(String::from)
            })
            .unwrap();
        assert_eq!(read_title, "v1");

        // A concurrent writer waiting on mutation_gate must not lose its update.
        let writer_ctx = Arc::clone(&context);
        let writer_note = canonical_note.clone();
        let writer_thread = std::thread::spawn(move || {
            let _gate = writer_ctx.mutation_gate.lock_or_recover();
            fs::write(
                &writer_note,
                format!("---\namby-id: {note_id}\n---\n# v2 from writer\n"),
            )
            .unwrap();
            let conn = writer_ctx.conn.lock_or_recover();
            let active = conn.as_ref().unwrap();
            vault_index::upsert_note_index(
                active,
                &active.root,
                note_id,
                "# v2 from writer\n",
                &writer_note,
            )
            .unwrap();
        });

        release_scan.wait();
        reindex_thread.join().unwrap();
        writer_thread.join().unwrap();

        let final_title = context
            .with_active(|active| {
                vault_index::note_by_id(active, &active.root, note_id)
                    .map(|note| note.title)
                    .map_err(String::from)
            })
            .unwrap();
        assert_eq!(final_title, "v2 from writer");
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn rebuild_database_projection_leaves_connection_unlocked_during_prepare() {
        let context = VaultContext::default();
        let vault = temp_dir("db-proj-short-lock");
        let db_dir = vault.join("Projects");
        fs::create_dir_all(&db_dir).unwrap();
        fs::write(
            db_dir.join("Projects.json"),
            r#"{"format":"amby-database","formatVersion":1,"databaseId":"01J00000000000000000000095","name":"Projects","properties":[],"viewOrder":[],"templateOrder":[]}"#,
        )
        .unwrap();
        fs::write(
            db_dir.join("Alpha.md"),
            "---\namby-id: 01J00000000000000000000096\n---\n# Alpha\n",
        )
        .unwrap();
        context
            .activate(vault.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();

        let mut saw_prepare = false;
        let gate = context.mutation_gate.lock_or_recover();
        let report = context
            .rebuild_database_projection_under_gate_with_hook(&gate, &mut || {
                assert!(context.mutation_gate.try_lock().is_err());
                assert!(
                    context.conn.try_lock().is_ok(),
                    "conn must be free for read commands during database projection discovery"
                );
                saw_prepare = true;
            })
            .unwrap();
        drop(gate);
        assert!(saw_prepare);
        assert!(report.published);
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn reindex_under_gate_rebuilds_notes_properties_and_databases() {
        let context = VaultContext::default();
        let vault = temp_dir("reindex-full-parity");
        // Add a note without an amby-id, a legacy properties.json, and a standalone database.
        fs::write(vault.join("Fresh.md"), "# Fresh\nBody #alpha [[Note]]\n").unwrap();
        let db_dir = vault.join("Board");
        fs::create_dir_all(&db_dir).unwrap();
        fs::write(
            db_dir.join("Board.json"),
            r#"{"format":"amby-database","formatVersion":1,"databaseId":"01J00000000000000000000097","name":"Board","properties":[],"viewOrder":[],"templateOrder":[]}"#,
        )
        .unwrap();
        fs::write(
            db_dir.join("Card.md"),
            "---\namby-id: 01J00000000000000000000098\n---\n# Card\n",
        )
        .unwrap();
        context
            .activate(vault.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();
        // Add an external note without amby-id after activation, plus a legacy properties.json.
        fs::write(vault.join("External.md"), "# External\n#beta\n").unwrap();
        fs::write(
            vault.join(".amby/properties.json"),
            r#"{"version":1,"notes":{"01J00000000000000000000098":[{"id":"p1","name":"Priority","icon":"tag","propertyType":"text","value":"High","settings":""}]}}"#,
        )
        .unwrap();

        let gate = context.mutation_gate.lock_or_recover();
        let loaded = context.reindex_under_gate(&gate).unwrap();
        drop(gate);

        assert_eq!(loaded.notes.len(), 4);
        assert!(fs::read_to_string(vault.join("External.md"))
            .unwrap()
            .contains("amby-id:"));
        context
            .with_active(|active| {
                let tags = vault_index::list_tags(active, &active.root).unwrap();
                assert!(tags.iter().any(|t| t.tag == "beta"));
                let props =
                    crate::property_store::list(active, "01J00000000000000000000098").unwrap();
                assert_eq!(props.len(), 1);
                assert_eq!(props[0].value, "High");
                let cached = crate::database::projection::cached_projection_version(
                    &active.connection,
                    &active.root,
                )
                .unwrap();
                assert!(cached.is_some());
                Ok(())
            })
            .unwrap();
        let _ = fs::remove_dir_all(vault);
    }

    #[test]
    fn reindex_restores_pending_root_change_on_failure() {
        let context = VaultContext::default();
        let vault = temp_dir("reindex-failure-restore");
        context
            .activate(vault.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();
        // Point the vault at a missing folder so `prepare_full_sync` fails. Removing the
        // real one is not portable: Windows refuses while the database file is open.
        let (missing_root, index_changes) = {
            let mut guard = context.conn.lock_or_recover();
            let active = guard.as_mut().unwrap();
            active.root = active.root.join("missing");
            (active.root.clone(), Arc::clone(&active.index_changes))
        };

        let gate = context.mutation_gate.lock_or_recover();
        assert!(context.reindex_under_gate(&gate).is_err());
        drop(gate);

        assert!(
            index_changes.lock_or_recover().contains(&missing_root),
            "failed reindex must re-queue the vault root in index_changes"
        );
        let _ = fs::remove_dir_all(vault);
    }
}
