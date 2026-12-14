//! The sync engine (docs/sync-plan.md, Э3; rules: appendix В «Движок v1», decisions Д1–Д69).
//!
//! The engine decides what to download, upload, overwrite, copy and delete. It sees the world
//! only through the ports of [`ports`]: the local file system ([`ports::LocalFs`]), the server
//! ([`ports::Remote`], protocol of appendix Б), the state of the device ([`ports::StateStore`]),
//! the clock and randomness (Р12, Д2). There is no Tauri, SQLite or network in this crate: the
//! real ports live in the application (Э4), the test ports in `sync/sim`.
//!
//! Stage Э3 (plan, раздел 6): the interfaces were written first, then the tests of `sync/sim` and
//! of `sync/core/tests`, and the engine last, against them.
//!
//! - [`ports`]: the traits the engine reaches the world through;
//! - [`model`]: the state kept on the device and the report of a pass;
//! - [`names`]: names that cannot exist on this system, conflict copy names (Р7, Р9);
//! - [`consistency`]: meaning of the header fields (Ф14 checks only their shape);
//! - [`history`]: earlier versions and deleted files from the server (appendix И);
//! - [`stream`]: opening a body as a stream (Ф24);
//! - [`rules`]: what is not synchronised (Р4) and the mass-change threshold (Р8);
//! - [`merge`]: the three-way merge of a note (Э4б, К1, appendix Г);
//! - [`props_groups`]: the merge of the groups of note properties (appendix З);
//! - [`conflict_set`]: the files of a conflict in `.amby/conflicts/` (Э4б, К2, appendix Г);
//! - [`sync`]: the engine itself.

mod apply;
mod classify;
pub mod conflict_set;
pub mod consistency;
mod decide;
mod feed;
mod flow;
pub mod history;
pub mod icons_favorites;
pub mod merge;
pub mod model;
pub mod names;
mod plan;
pub mod ports;
pub mod props_groups;
mod push;
pub mod rules;
mod scan;
pub mod stream;
pub mod sync;
mod util;

pub use model::{
    Approvals, ConflictKind, ConflictRecord, CycleOutcome, CycleReport, CycleRequest, Direction,
    EngineError, ItemError, ItemErrorKind, ItemRecord, PassLimits, PendingCommit, PendingUpload,
    PlannedChange, PlannedKind, ReadOnlyItem, RenameHint, StateOp, StateTx, StopReason, SyncState,
    UnsyncedReason, UnsyncedRecord,
};
pub use ports::{
    AccountInfo, BlobState, ChangeEntry, ChangesPage, Clock, CommitAccepted, CommitItem,
    CommitReply, ExpectedLocal, FsError, LimitSource, Listing, LocalEntry, LocalFs, LocalKind,
    NameRules, Remote, RemoteError, RootState, ServerInfo, SnapshotReason, StagedWrite, StateError,
    StateLock, StateStore, TrashReason, VersionConflict, VersionEntry,
};
pub use sync::{Engine, EngineBuilder, EngineConfig, Ports, SyncEngine};
