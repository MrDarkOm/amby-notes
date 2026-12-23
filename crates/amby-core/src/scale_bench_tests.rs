//! Scale measurements of vault open, indexing and queries. Every test is `#[ignore]`d and is run
//! one per process by `npm run scale:benchmark`, which reads the single `SCALE_JSON=` line.
//! The size comes from `AMBY_SCALE_SIZE`.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use rusqlite::Connection;
use serde_json::{json, Map, Value};

use crate::database::model::{
    DatabaseFieldRef, DatabaseFilterNode, DatabasePageRequest, DatabaseQueryRequest,
    DatabaseQuerySource, DatabaseQuerySpec, DatabaseSortSpec,
};
use crate::database::projection::{cached_projection_version, rebuild_database_projection};
use crate::model::PathChange;

#[path = "scale_bench_fixture.rs"]
mod fixture;

struct Run {
    size: usize,
    vault: PathBuf,
    phase: &'static str,
    timings: Map<String, Value>,
}

impl Run {
    fn new(phase: &'static str) -> Self {
        let size = std::env::var("AMBY_SCALE_SIZE")
            .ok()
            .and_then(|value| value.parse().ok())
            .expect("AMBY_SCALE_SIZE must be 1000, 10000, 50000 or 100000");
        Self {
            size,
            vault: fixture::ensure(size),
            phase,
            timings: Map::new(),
        }
    }

    fn time<T>(&mut self, step: &str, operation: impl FnOnce() -> T) -> T {
        let started = Instant::now();
        let value = operation();
        let milliseconds = started.elapsed().as_secs_f64() * 1000.0;
        self.timings.insert(step.to_owned(), json!(milliseconds));
        value
    }

    /// The existing index, brought up to date with what earlier phases wrote.
    fn synced(&mut self) -> Connection {
        let connection = crate::index::open_connection(&self.vault).unwrap();
        let vault = self.vault.clone();
        self.time("setupSync", || {
            crate::index::sync_vault(&connection, &vault).unwrap()
        });
        connection
    }

    fn emit(self, connection: &Connection, counts: Value) {
        let notes: i64 = connection
            .query_row("SELECT COUNT(*) FROM notes", [], |row| row.get(0))
            .unwrap();
        let file_size = |name: &str| {
            fs::metadata(self.vault.join(".amby").join(name)).map_or(0, |meta| meta.len())
        };
        println!(
            "SCALE_JSON={}",
            json!({
                "size": self.size,
                "phase": self.phase,
                "timingsMs": self.timings,
                "notes": notes,
                "counts": counts,
                "sqliteBytes": {
                    "db": file_size("notes.db"),
                    "wal": file_size("notes.db-wal"),
                },
            })
        );
    }
}

fn count(connection: &Connection, sql: &str) -> i64 {
    connection.query_row(sql, [], |row| row.get(0)).unwrap()
}

/// The steps of `VaultContext::prepare_root`, timed one by one.
fn open_vault(mut run: Run) {
    let vault = run.vault.clone();
    let started = Instant::now();
    let (connection, _) = run.time("recover", || {
        crate::vault_context::recover_before_load(&vault).unwrap()
    });
    let report = run.time("sync", || {
        crate::index::sync_vault(&connection, &vault).unwrap()
    });
    let notes = run.time("listNotes", || {
        crate::index::list_notes(&connection, &vault).unwrap()
    });
    let tree = run.time("tree", || {
        crate::vault::tree::build_tree(&vault, &notes).unwrap()
    });
    let projection = run.time("projection", || {
        rebuild_database_projection(&connection, &vault).unwrap()
    });
    run.time("projectIndex", || {
        crate::project::index::rebuild_project_index(&connection, &vault).unwrap()
    });
    run.timings.insert(
        "total".to_owned(),
        json!(started.elapsed().as_secs_f64() * 1000.0),
    );
    // Not part of the total: discovery again on its own, as the projection runs it inside.
    let discovery = run.time("discoveryAlone", || {
        crate::database::discovery::discover_vault(&vault).unwrap()
    });
    run.time("cachedProjectionCheck", || {
        cached_projection_version(&connection, &vault).unwrap()
    });
    // Also outside the total: what the window asks for before the open, and the size of the answer.
    run.time("preflight", || {
        crate::vault_index::preflight_vault(&vault).unwrap()
    });
    let answer = run.time("serializeAnswer", || {
        [
            serde_json::to_vec(&tree).unwrap().len(),
            serde_json::to_vec(&notes).unwrap().len(),
            serde_json::to_vec(&report).unwrap().len(),
        ]
    });

    // A fixture the app does not read as intended would measure nothing.
    assert_eq!(notes.len(), run.size);
    assert_eq!(discovery.databases.len(), fixture::DATABASES);
    let members = count(&connection, "SELECT COUNT(*) FROM db_members");
    let values = count(&connection, "SELECT COUNT(*) FROM db_values");
    let edges = count(&connection, "SELECT COUNT(*) FROM db_relation_edges");
    let formulas = count(
        &connection,
        "SELECT COUNT(*) FROM db_values WHERE value_type = 'formula'",
    );
    let rollups = count(
        &connection,
        "SELECT COUNT(*) FROM db_values WHERE value_type = 'rollup'",
    );
    assert!(projection.published, "projection was not published");
    assert_eq!(members, fixture::row_count(run.size) as i64);
    assert!(values > 0 && edges > 0 && formulas > 0 && rollups > 0);

    let counts = json!({
        "inserted": report.inserted,
        "updated": report.updated,
        "warnings": report.warnings.len(),
        "answerBytesTree": answer[0],
        "answerBytesNotes": answer[1],
        "answerBytesSync": answer[2],
        "treeRoots": tree.len(),
        "links": count(&connection, "SELECT COUNT(*) FROM links"),
        "tags": count(&connection, "SELECT COUNT(*) FROM tags"),
        "members": members,
        "values": values,
        "relationEdges": edges,
        "formulaValues": formulas,
        "rollupValues": rollups,
        "diagnostics": projection.diagnostics,
    });
    run.emit(&connection, counts);
}

#[test]
#[ignore = "scale benchmark: npm run scale:benchmark"]
fn scale_generate() {
    let run = Run::new("scale_generate");
    let connection = Connection::open_in_memory().unwrap();
    crate::index::init_schema(&connection).unwrap();
    run.emit(&connection, json!({}));
}

#[test]
#[ignore = "scale benchmark: npm run scale:benchmark"]
fn cold_open() {
    let run = Run::new("cold_open");
    // Only the rebuildable index (docs/vault-format.md). History and recovery stay.
    for name in ["notes.db", "notes.db-wal", "notes.db-shm"] {
        let path = run.vault.join(".amby").join(name);
        if path.exists() {
            fs::remove_file(path).unwrap();
        }
    }
    open_vault(run);
}

#[test]
#[ignore = "scale benchmark: npm run scale:benchmark"]
fn warm_open() {
    open_vault(Run::new("warm_open"));
}

/// Compare repeated opens before and after external identity edits on ordinary notes.
/// The dirty marker keeps a killed benchmark from contaminating the next phase.
#[test]
#[ignore = "set AMBY_SCALE_SIZE and run warm_open_identity_changes with --nocapture"]
fn warm_open_identity_changes() {
    let run = Run::new("prime");
    let size = run.size;
    let vault = run.vault.clone();
    open_vault(run);
    let repeat = |phase| {
        open_vault(Run {
            size,
            vault: vault.clone(),
            phase,
            timings: Map::new(),
        });
    };
    for _ in 0..3 {
        repeat("unchanged");
    }
    let dirty = fixture::dirty_marker(size);
    fs::write(&dirty, b"identity changes").unwrap();
    let mut originals = Vec::new();
    for index in (0..size).step_by(100) {
        for offset in [1, 2] {
            let n = index + offset;
            assert!(!fixture::is_row(n));
            let path = fixture::note_path(&vault, n);
            let original = fs::read_to_string(&path).unwrap();
            let id = fixture::note_id(n);
            let edited = if offset == 1 {
                original.replacen(&format!("amby-id: {id}\n"), "", 1)
            } else {
                original.replacen(&id, &fixture::note_id(index + 3), 1)
            };
            assert_ne!(edited, original);
            fs::write(&path, &edited).unwrap();
            originals.push((path, original, edited, offset));
        }
    }
    repeat("external_edits");
    for _ in 0..3 {
        repeat("reopen");
    }
    for (path, original, edited, offset) in originals {
        let current = fs::read_to_string(&path).unwrap();
        if offset == 2 {
            assert_eq!(current, edited);
        } else {
            assert_eq!(
                current
                    .lines()
                    .filter(|line| !line.starts_with("amby-id: "))
                    .collect::<Vec<_>>(),
                edited.lines().collect::<Vec<_>>()
            );
        }
        fs::write(path, original).unwrap();
    }
    repeat("restored");
    fs::remove_file(dirty).unwrap();
}

fn incremental(phase: &'static str, wanted: usize) {
    let mut run = Run::new(phase);
    let size = run.size;
    let connection = run.synced();
    let vault = run.vault.clone();
    let regular = (0..size)
        .filter(|index| !fixture::is_row(*index))
        .collect::<Vec<_>>();
    let step = (regular.len() / wanted).max(1);
    let chosen = regular
        .into_iter()
        .step_by(step)
        .take(wanted)
        .collect::<Vec<_>>();
    let paths = chosen
        .iter()
        .map(|index| fixture::note_path(&vault, *index))
        .collect::<Vec<_>>();
    let changed = paths.iter().cloned().collect::<HashSet<PathBuf>>();
    let write = |suffix: &str| {
        for (index, path) in chosen.iter().zip(&paths) {
            let text = format!("{}{suffix}", fixture::note_text(size, *index));
            fs::write(path, text).unwrap();
        }
    };
    let dirty = fixture::dirty_marker(size);
    fs::write(&dirty, b"").unwrap();

    write("\nEdited once.\n");
    let report = run.time("syncPaths", || {
        crate::index::sync_paths(&connection, &vault, &changed).unwrap()
    });
    let report = report.expect("a point update covers these paths");

    write("\nEdited a second time.\n");
    let changes = paths
        .iter()
        .map(|path| {
            let path = path.to_string_lossy().into_owned();
            PathChange {
                old_path: path.clone(),
                new_path: path,
            }
        })
        .collect::<Vec<_>>();
    let prepared = run.time("preparePathChanges", || {
        crate::index::prepare_path_changes(&connection, &vault, &changes).unwrap()
    });
    run.time("applyPreparedUpdates", || {
        crate::index::apply_prepared_index_updates(&connection, &prepared, &[]).unwrap()
    });

    write("");
    run.time("restoreSyncPaths", || {
        crate::index::sync_paths(&connection, &vault, &changed).unwrap()
    });
    fs::remove_file(dirty).unwrap();
    let counts = json!({
        "changed": chosen.len(),
        "updated": report.updated,
        "inserted": report.inserted,
    });
    run.emit(&connection, counts);
}

#[test]
#[ignore = "scale benchmark: npm run scale:benchmark"]
fn incremental_1() {
    incremental("incremental_1", 1);
}

#[test]
#[ignore = "scale benchmark: npm run scale:benchmark"]
fn incremental_100() {
    incremental("incremental_100", 100);
}

#[test]
#[ignore = "scale benchmark: npm run scale:benchmark"]
fn incremental_2000() {
    incremental("incremental_2000", 2_000);
}

/// One folder rename as the desktop does it: plan the link rewrites, rename, rewrite, update the
/// index for the moved and the rewritten notes, move the history.
fn rename_folder(
    run: &mut Run,
    connection: &Connection,
    label: &str,
    from: &Path,
    name: &str,
) -> (usize, usize) {
    let vault = run.vault.clone();
    let started = Instant::now();
    let preview = crate::bundle::preview_rename_item(&vault, from, name).unwrap();
    let plan = run.time(&format!("{label}Plan"), || {
        let inputs = crate::index::collect_inbound_wiki_rewrite_inputs(
            connection,
            &vault,
            &preview.path_changes,
        )
        .unwrap();
        crate::index::build_inbound_wiki_rewrites(&vault, &preview.path_changes, inputs).unwrap()
    });
    let result = run.time(&format!("{label}Rename"), || {
        crate::bundle::rename_item_impl(&vault, from, name).unwrap()
    });
    let rewritten = run.time(&format!("{label}Rewrite"), || {
        crate::index::apply_planned_wiki_rewrites_recorded(&vault, &plan).unwrap()
    });
    run.time(&format!("{label}IndexMoved"), || {
        let (identities, deleted) = crate::index::collect_index_mutation_inputs(
            connection,
            &vault,
            &result.path_changes,
            &result.deleted_paths,
        )
        .unwrap();
        let prepared = crate::index::prepare_index_mutation(
            &vault,
            &result.path_changes,
            &identities,
            deleted,
        )
        .unwrap();
        let mut removed = prepared.deleted_ids.clone();
        removed.extend(crate::index::stale_path_identities(
            &vault,
            &identities,
            &result.path_changes,
            &prepared.notes,
        ));
        crate::index::apply_prepared_index_updates(connection, &prepared.notes, &removed).unwrap();
    });
    run.time(&format!("{label}IndexRewritten"), || {
        let changes = rewritten
            .iter()
            .map(|note| {
                let path = note.path.to_string_lossy().into_owned();
                PathChange {
                    old_path: path.clone(),
                    new_path: path,
                }
            })
            .collect::<Vec<_>>();
        crate::index::index_apply_path_changes(connection, &vault, &changes).unwrap();
    });
    run.time(&format!("{label}History"), || {
        crate::history::move_snapshot_sources(&vault, &result.path_changes).unwrap()
    });
    run.timings.insert(
        format!("{label}Total"),
        json!(started.elapsed().as_secs_f64() * 1000.0),
    );
    (result.path_changes.len(), rewritten.len())
}

#[test]
#[ignore = "scale benchmark: npm run scale:benchmark"]
fn folder_rename() {
    let mut run = Run::new("folder_rename");
    let size = run.size;
    let connection = run.synced();
    let original = fixture::area(1);
    let renamed = format!("{original} renamed");
    let dirty = fixture::dirty_marker(size);
    fs::write(&dirty, b"").unwrap();

    let from = run.vault.join(&original);
    let (moved, rewritten) = rename_folder(&mut run, &connection, "forward", &from, &renamed);
    let from = run.vault.join(&renamed);
    let (moved_back, rewritten_back) =
        rename_folder(&mut run, &connection, "back", &from, &original);

    for index in 0..size {
        let path = fixture::note_path(&run.vault, index);
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            fixture::note_text(size, index),
            "the round trip changed {}",
            path.display()
        );
    }
    fs::remove_file(dirty).unwrap();
    let counts = json!({
        "moved": moved,
        "rewritten": rewritten,
        "movedBack": moved_back,
        "rewrittenBack": rewritten_back,
    });
    run.emit(&connection, counts);
}

#[test]
#[ignore = "scale benchmark: npm run scale:benchmark"]
fn search() {
    let mut run = Run::new("search");
    let size = run.size;
    let connection = run.synced();
    let terms = (0..50)
        .map(|number| match number % 5 {
            0 => fixture::word(number).to_owned(),
            1 => format!("{} {}", fixture::word(number), fixture::word(number + 7)),
            2 => fixture::stem((number * 7919 + 1) % size),
            3 => format!("#topic-{}", number % 40),
            _ => format!("absent{number}"),
        })
        .collect::<Vec<_>>();
    let mut samples = Vec::new();
    let mut results = 0;
    for term in &terms {
        let started = Instant::now();
        results += crate::index::search_notes(&connection, &run.vault, term)
            .unwrap()
            .len();
        samples.push(started.elapsed().as_secs_f64() * 1000.0);
    }
    samples.sort_by(f64::total_cmp);
    for (name, position) in [("p50", 24), ("p95", 47), ("max", 49)] {
        run.timings
            .insert(name.to_owned(), json!(samples[position]));
    }
    run.emit(
        &connection,
        json!({ "terms": terms.len(), "results": results }),
    );
}

#[test]
#[ignore = "scale benchmark: npm run scale:benchmark"]
fn tree_build() {
    let mut run = Run::new("tree_build");
    let connection = run.synced();
    let vault = run.vault.clone();
    let notes = run.time("listNotes", || {
        crate::index::list_notes(&connection, &vault).unwrap()
    });
    let tree = run.time("tree", || {
        crate::vault::tree::build_tree(&vault, &notes).unwrap()
    });
    run.emit(&connection, json!({ "treeRoots": tree.len() }));
}

#[test]
#[ignore = "scale benchmark: npm run scale:benchmark"]
fn db_query() {
    let mut run = Run::new("db_query");
    let connection = run.synced();
    if cached_projection_version(&connection, &run.vault)
        .unwrap()
        .is_none()
    {
        rebuild_database_projection(&connection, &run.vault).unwrap();
    }
    // Every database has the same number of rows, give or take one; the first has the formula.
    let request = DatabaseQueryRequest {
        expected_generation: 1,
        database_id: fixture::database_id(0),
        context_page_id: None,
        manual_order: None,
        property_ids: None,
        search: None,
        sorts: None,
        filter: None,
        source: DatabaseQuerySource::Inline {
            spec: DatabaseQuerySpec {
                filter: None,
                sorts: Vec::new(),
            },
        },
        page: DatabasePageRequest {
            limit: 100,
            cursor: None,
        },
    };
    let mut filtered = request.clone();
    filtered.filter = Some(DatabaseFilterNode::Condition {
        field: DatabaseFieldRef::Property {
            property_id: fixture::property_id(0, 1),
        },
        operator: "equals".to_owned(),
        value: Some("true".to_owned()),
    });
    let mut sorted = request.clone();
    sorted.sorts = Some(vec![DatabaseSortSpec {
        field: DatabaseFieldRef::Property {
            property_id: fixture::property_id(0, 0),
        },
        direction: "desc".to_owned(),
        nulls: "last".to_owned(),
    }]);

    let mut counts = Map::new();
    for (name, request) in [
        ("firstPage", request),
        ("filter", filtered),
        ("sort", sorted),
    ] {
        let result = run.time(name, || {
            crate::database::query::query_database(&connection, &request).unwrap()
        });
        counts.insert(format!("{name}Total"), json!(result.total_count));
        counts.insert(format!("{name}Rows"), json!(result.rows.len()));
    }
    run.emit(&connection, Value::Object(counts));
}
