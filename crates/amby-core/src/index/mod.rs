pub mod connection;
pub mod error;
pub mod filter;
pub mod identity;
pub mod links;
pub mod note_index;
mod ordered_read;
pub mod query;
pub mod read_only;
pub mod refactor;
pub mod schema;
pub mod snapshot;
pub mod sync;
pub(crate) use sync::{
    apply_prepared_sync, indexed_notes, load_vault_to_open, load_vault_with_policy,
    prepare_full_sync, scan_for_full_sync, KnownNote,
};
pub mod sync_paths;
pub mod tags;

pub use connection::*;
pub use error::IndexError;
pub use filter::*;
pub use identity::*;
pub use links::*;
pub use note_index::*;
pub use query::*;
pub use refactor::*;
pub use schema::*;
pub use sync::*;
pub use sync_paths::*;
pub use tags::*;

#[cfg(test)]
mod build_tests;

#[cfg(test)]
#[cfg(unix)]
mod closed_folder_tests;

#[cfg(test)]
mod compatibility_fixtures_test;

#[cfg(test)]
mod delete_unseen_tests;

#[cfg(test)]
mod incremental_equivalence_tests;

#[cfg(test)]
mod history_follow_tests;

#[cfg(test)]
mod identity_tests;

#[cfg(test)]
mod refactor_scope_tests;

#[cfg(test)]
mod line_ending_tests;

#[cfg(test)]
mod link_resolution_tests;

#[cfg(test)]
mod malformed_tests;

#[cfg(test)]
mod read_reason_tests;

#[cfg(test)]
mod unreadable_tests;
