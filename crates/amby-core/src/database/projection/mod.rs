//! Rebuildable SQLite projection for discovered database files.
//!
//! All filesystem reads and JSON parsing happen before the publish transaction.
//! The transaction only replaces the db_* projection, so a durable-file error
//! cannot turn into a destructive source-file write or a partial SQLite view.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::Path;
use std::time::UNIX_EPOCH;

use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::Value;
use ulid::Ulid;

use super::discovery::{
    discover_indexed_vault, discover_readable_vault, DiagnosticCode, DiagnosticSeverity,
    DiscoveredDatabase, DiscoveredNote, DiscoveryDiagnostic, DiscoveryResult,
};
use super::failure::{FailureReason, Refusal};
use super::format::{
    parse_manifest, parse_record, parse_template, parse_view, raw_revision, view_bytes,
    DatabaseManifest, FileValue, ParsedJson, PropertyDefinition, PropertyValue, RecordShard,
};
use super::validation::canonical_decimal;
use crate::frontmatter;
use crate::index::schema::init_schema;

const HEALTHY: &str = "healthy";
const STALE_READ_ONLY: &str = "staleReadOnly";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProjectionReport {
    pub published: bool,
    pub state: String,
    pub epoch: String,
    pub seq: u64,
    pub diagnostics: usize,
}

#[derive(Default)]
pub struct RelationProjectionReport {
    pub projection: Option<ProjectionReport>,
    pub warnings: Vec<String>,
}

/// Rebuild all database tables from the current durable filesystem snapshot.
/// A watcher can report a database change before its Markdown index update is consumed.
/// Reconcile pending paths first so newly arrived notes can become database members.
pub fn rebuild_after_pending_index(
    active: &crate::vault_context::ActiveVault,
) -> Result<ProjectionReport, Refusal> {
    active.refresh_pending_index()?;
    rebuild_database_projection(&active.connection, &active.root)
}

pub fn rebuild_database_projection(
    conn: &Connection,
    vault: &Path,
) -> Result<ProjectionReport, Refusal> {
    rebuild_projection(conn, vault, None)
}

/// [`rebuild_database_projection`] for the opening of a vault, right after its index was compared
/// with the disk: a note that did not change is not read to learn its ID and title again.
pub(crate) fn rebuild_after_index_sync(
    conn: &Connection,
    vault: &Path,
) -> Result<ProjectionReport, Refusal> {
    rebuild_indexed(conn, vault)
}

/// Prepared full-vault database projection built without holding the SQLite connection lock.
pub(crate) use rebuild::PreparedDatabaseProjection;

/// Walk disk, read manifests, parse record shards/views/templates and compute the source stamp
/// without touching SQLite. Pass `indexed` when the note index was just refreshed to avoid
/// re-reading non-database notes.
pub(crate) fn prepare_database_projection(
    vault: &Path,
    indexed: Option<&HashMap<String, crate::index::KnownNote>>,
) -> Result<PreparedDatabaseProjection, Refusal> {
    prepare_projection(vault, indexed)
}

/// Publish a [`PreparedDatabaseProjection`] in a single SQLite transaction without doing any
/// vault filesystem I/O while the connection is locked.
pub(crate) fn publish_prepared_database_projection(
    conn: &Connection,
    prepared: PreparedDatabaseProjection,
) -> Result<ProjectionReport, Refusal> {
    publish_prepared(conn, prepared)
}

/// Rebuild only the databases in `changed` and the databases tied to them by relations
/// (a rollup reads the related database), keeping every other database's published rows.
/// Whenever that cannot be proven safe (a frozen database, a database added or removed, a
/// kept database that no longer matches its files) it is a full rebuild, so the result
/// never differs from `rebuild_database_projection`. The projection epoch is kept and the
/// sequence advances, as for any incremental refresh.
pub fn rebuild_database_projection_scoped(
    conn: &Connection,
    vault: &Path,
    changed: &[&str],
) -> Result<ProjectionReport, Refusal> {
    rebuild_projection(conn, vault, Some(changed))
}

mod diagnostics;
mod incremental;
mod inputs;
mod insert;
mod keys;
mod publication;
mod rebuild;

use diagnostics::*;
use incremental::*;
use inputs::*;
use insert::*;
use keys::*;
use publication::*;
use rebuild::*;

pub use incremental::{
    cached_projection_version, refresh_database_views, update_database_values_incremental,
    update_relation_values_incremental,
};
pub(crate) use keys::{date_key, decimal_sort_key, text_sort_key};

#[cfg(test)]
mod tests;

#[cfg(test)]
mod scope_tests;

#[cfg(test)]
mod yaml_conflict_tests;
