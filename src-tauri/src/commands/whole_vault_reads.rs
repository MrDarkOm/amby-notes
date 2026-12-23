//! Reads that go through every note of the vault. They run on the blocking pool and hold neither the
//! connection nor `mutation_gate` while they walk: opening a note must not wait for them.

use std::path::Path;
use std::sync::Mutex;

use crate::database::discovery::DiscoveryResult;
use crate::database::failure::Refusal;
use crate::database::layout::LayoutStatus;
use crate::database::model::{DatabaseError, DatabaseModuleState, DatabaseSummary};
use crate::database::runtime_state::DatabaseRuntimeState;
use crate::database::summary;
use crate::lock_util::LockExt;
use crate::vault_context::{ActiveVault, VaultContext};
use crate::vault_index;

/// One listing at a time: an answer sent later then never holds older data than one sent before it.
static LISTING: Mutex<()> = Mutex::new(());

/// Walks tried without the lock before the last one is made under it.
const FREE_WALKS: usize = 2;

/// The databases of the open vault. If a database, the module or the vault changed during the walk,
/// what it found is not used and it is made again.
pub(super) fn list(
    context: &VaultContext,
    runtime: &DatabaseRuntimeState,
    discover: impl Fn(&Path) -> Result<DiscoveryResult, Refusal>,
) -> Result<Vec<DatabaseSummary>, DatabaseError> {
    let discover = |root: &Path| {
        discover(root).map_err(|refusal| DatabaseError::refused("discoveryFailed", refusal))
    };
    let _one = LISTING.lock_or_recover();
    let (mut before, root) = {
        let guard = context.conn.lock_or_recover();
        let active = open(guard.as_ref())?;
        (enabled_state(runtime, active)?, active.root.clone())
    };
    for _ in 0..FREE_WALKS {
        let found = discover(&root);
        let guard = context.conn.lock_or_recover();
        let active = open(guard.as_ref())?;
        same_vault(active, before.vault_generation)?;
        let now = enabled_state(runtime, active)?;
        if now == before {
            return Ok(summary::list_database_summaries(&active.connection, found?));
        }
        before = now;
    }
    let guard = context.conn.lock_or_recover();
    let active = open(guard.as_ref())?;
    same_vault(active, before.vault_generation)?;
    enabled_state(runtime, active)?;
    let found = discover(&active.root)?;
    Ok(summary::list_database_summaries(&active.connection, found))
}

/// How many databases of the vault still have the old layout.
pub(super) fn layout_status(
    context: &VaultContext,
    expected_generation: u64,
    scan: impl FnOnce(&Path) -> Result<LayoutStatus, Refusal>,
) -> Result<LayoutStatus, DatabaseError> {
    let root = {
        let guard = context.conn.lock_or_recover();
        let active = open(guard.as_ref())?;
        same_vault(active, Some(expected_generation))?;
        active.root.clone()
    };
    scan(&root).map_err(|refusal| DatabaseError::refused("databaseLayoutFailed", refusal))
}

/// The links of the whole vault, from a connection of its own and from one state of the index.
pub(super) fn graph_of(root: &Path) -> Result<vault_index::LinkGraph, String> {
    let connection = vault_index::open_reading_connection(root)?;
    let snapshot = connection
        .unchecked_transaction()
        .map_err(|error| error.to_string())?;
    vault_index::link_graph(&snapshot, root)
}

fn open(active: Option<&ActiveVault>) -> Result<&ActiveVault, DatabaseError> {
    active.ok_or(DatabaseError::VaultNotOpen)
}

fn same_vault(active: &ActiveVault, expected: Option<u64>) -> Result<(), DatabaseError> {
    if Some(active.generation) == expected {
        return Ok(());
    }
    Err(DatabaseError::VaultGenerationConflict {
        actual_generation: active.generation,
    })
}

/// Asked only with the connection locked: asking about a vault that was left would reset the state
/// of the new one.
fn enabled_state(
    runtime: &DatabaseRuntimeState,
    active: &ActiveVault,
) -> Result<DatabaseModuleState, DatabaseError> {
    let state = runtime.state(Some(active.generation));
    if state.enabled {
        Ok(state)
    } else {
        Err(DatabaseError::ModuleDisabled)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::discovery::discover_vault;
    use crate::database::model::ProjectionVersion;
    use std::cell::Cell;
    use std::fs;
    use std::path::PathBuf;

    const DATABASE: &str = "01J00000000000000000000000";
    const NOTE: &str = "01J00000000000000000000002";

    struct Fixture {
        root: PathBuf,
        context: VaultContext,
        runtime: DatabaseRuntimeState,
        generation: u64,
    }

    impl Fixture {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!("amby-reads-{}", ulid::Ulid::generate()));
            fs::create_dir_all(root.join("Db")).unwrap();
            fs::write(root.join("Db/Db.json"), manifest("Db")).unwrap();
            fs::write(
                root.join("Note.md"),
                format!("---\namby-id: {NOTE}\n---\nSee [[Missing]].\n"),
            )
            .unwrap();
            let context = VaultContext::new();
            let generation = context
                .activate(
                    root.to_str().unwrap(),
                    |_| Ok(()),
                    |_, generation| generation,
                )
                .unwrap();
            let runtime = DatabaseRuntimeState::default();
            runtime.set_enabled(generation, true);
            runtime.set_projection(generation, Some(version(1)));
            Self {
                root: root.canonicalize().unwrap(),
                context,
                runtime,
                generation,
            }
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    fn manifest(name: &str) -> Vec<u8> {
        serde_json::to_vec(&serde_json::json!({
            "format": "amby-database", "formatVersion": 1, "databaseId": DATABASE, "name": name,
            "properties": [], "viewOrder": [], "templateOrder": []
        }))
        .unwrap()
    }

    fn version(seq: u64) -> ProjectionVersion {
        ProjectionVersion {
            epoch: "epoch".to_owned(),
            seq,
        }
    }

    #[test]
    fn the_vault_stays_available_while_the_databases_are_listed() {
        let it = Fixture::new();
        let listed = list(&it.context, &it.runtime, |root| {
            assert!(it.context.conn.try_lock().is_ok(), "a note can be read");
            assert!(it.context.mutation_gate.try_lock().is_ok(), "and saved");
            discover_vault(root)
        })
        .unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].title, "Db");
    }

    #[test]
    fn databases_changed_during_the_walk_are_read_again() {
        let it = Fixture::new();
        let walks = Cell::new(0);
        let listed = list(&it.context, &it.runtime, |root| {
            let found = discover_vault(root);
            walks.set(walks.get() + 1);
            if walks.get() == 1 {
                fs::write(it.root.join("Db/Db.json"), manifest("Renamed")).unwrap();
                it.runtime.set_projection(it.generation, Some(version(2)));
            }
            found
        })
        .unwrap();
        assert_eq!(walks.get(), 2);
        assert_eq!(listed[0].title, "Renamed");
    }

    #[test]
    fn a_vault_that_keeps_changing_is_listed_under_the_lock_at_last() {
        let it = Fixture::new();
        let walks = Cell::new(0);
        let listed = list(&it.context, &it.runtime, |root| {
            walks.set(walks.get() + 1);
            if it.context.conn.try_lock().is_ok() {
                it.runtime
                    .set_projection(it.generation, Some(version(walks.get() + 1)));
            }
            discover_vault(root)
        })
        .unwrap();
        assert_eq!(walks.get(), 3);
        assert_eq!(listed.len(), 1);
    }

    #[test]
    fn databases_of_a_vault_that_was_left_are_not_returned() {
        let it = Fixture::new();
        let other = std::env::temp_dir().join(format!("amby-reads-{}", ulid::Ulid::generate()));
        fs::create_dir_all(&other).unwrap();
        let result = list(&it.context, &it.runtime, |root| {
            let found = discover_vault(root);
            let generation = it
                .context
                .activate(other.to_str().unwrap(), |_| Ok(()), |_, g| g)
                .unwrap();
            it.runtime.set_enabled(generation, true);
            found
        });
        assert!(matches!(
            result,
            Err(DatabaseError::VaultGenerationConflict { .. })
        ));
        let now = it.context.generation().unwrap();
        assert!(
            it.runtime.state(Some(now)).enabled,
            "the state of the new vault is untouched"
        );
        // Windows does not delete the folder of an index that is still open.
        drop(it);
        fs::remove_dir_all(other).unwrap();
    }

    #[test]
    fn a_module_switched_off_during_the_walk_gives_no_list() {
        let it = Fixture::new();
        let result = list(&it.context, &it.runtime, |root| {
            it.runtime.set_enabled(it.generation, false);
            discover_vault(root)
        });
        assert!(matches!(result, Err(DatabaseError::ModuleDisabled)));
    }

    #[test]
    fn the_layout_check_leaves_the_vault_available() {
        let it = Fixture::new();
        let status = layout_status(&it.context, it.generation, |root| {
            assert!(it.context.conn.try_lock().is_ok());
            crate::database::layout::scan(root)
        })
        .unwrap();
        assert_eq!(status.pending_databases, 1);
        assert!(matches!(
            layout_status(&it.context, it.generation + 1, |_| unreachable!()),
            Err(DatabaseError::VaultGenerationConflict { .. })
        ));
    }

    #[test]
    fn the_link_graph_is_read_while_the_connection_is_busy() {
        let it = Fixture::new();
        let root = it.context.root().unwrap();
        let _busy = it.context.conn.lock().unwrap();
        let graph = graph_of(&root).unwrap();
        assert!(graph.nodes.iter().any(|node| node.id == NOTE));
        assert_eq!(graph.edges.len(), 1);
    }

    #[test]
    fn whole_vault_reads_never_run_on_the_main_thread() {
        for (source, name) in [
            (include_str!("database.rs"), "database_layout_status"),
            (include_str!("database.rs"), "list_databases"),
            (include_str!("notes.rs"), "get_link_graph"),
        ] {
            assert!(source.contains(&format!("pub async fn {name}(")), "{name}");
        }
    }
}
