//! A batch over many rows against another writer of the last row: an append of the CLI or MCP, and a
//! program that knows nothing about the locks of Amby.
use super::*;
use crate::database::failure::{FailureReason, Refusal};
use crate::note_edit::{Edit, EditKind};

const ROWS: usize = 40;

struct Rows {
    vault: PathBuf,
    paths: Vec<PathBuf>,
    request: DatabaseValueBatchRequest,
}

impl Drop for Rows {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.vault);
    }
}

fn rows() -> Rows {
    let vault = temp_vault().canonicalize().unwrap();
    let watcher = SelfWriteTracker::new();
    let created = create_database(
        &vault,
        &watcher,
        &CreateDatabaseRequest {
            expected_generation: 1,
            mode: DatabaseCreateMode::Standalone,
            parent_path: Some(vault.to_string_lossy().to_string()),
            note_path: None,
            name: "Projects".to_owned(),
        },
    )
    .unwrap();
    let property = create_database_property(
        &vault,
        &watcher,
        &CreateDatabasePropertyRequest {
            expected_generation: 1,
            database_id: created.database_id.clone(),
            expected_manifest_revision: created.manifest_revision,
            name: "Summary".to_owned(),
            property_type: "text".to_owned(),
            ..Default::default()
        },
    )
    .unwrap();
    let mut paths = Vec::new();
    let mut cells = Vec::new();
    for index in 0..ROWS {
        let row = crate::database::rows::create_database_row(
            &vault,
            &watcher,
            &crate::database::rows::CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: created.database_id.clone(),
                title: format!("Row {index:02}"),
                template: crate::database::rows::DatabaseRowTemplate::Default,
                lane: None,
            },
        )
        .unwrap();
        let path = PathBuf::from(&row.note_path);
        cells.push(DatabaseValueMutation {
            note_id: row.note_id,
            property_id: property.property_id.clone(),
            value_json: Some(r#"{"type":"text","value":"done"}"#.to_owned()),
            expected_revision: raw_revision(&fs::read(&path).unwrap()),
        });
        paths.push(path);
    }
    Rows {
        vault,
        paths,
        request: DatabaseValueBatchRequest {
            expected_generation: 1,
            database_id: created.database_id,
            operation_id: ulid::Ulid::generate().to_string(),
            cells,
        },
    }
}

/// Runs the batch and, as soon as its first row is written, `other` on its last row.
fn race<T: Send>(
    it: &Rows,
    other: impl FnOnce(&Path) -> T + Send,
) -> (Result<DatabaseValueBatchResult, ValueBatchError>, T) {
    let (first, last) = (&it.paths[0], &it.paths[ROWS - 1]);
    let stop = std::sync::atomic::AtomicBool::new(false);
    std::thread::scope(|scope| {
        let writer = scope.spawn(|| {
            while !stop.load(std::sync::atomic::Ordering::Relaxed)
                && !fs::read_to_string(first)
                    .unwrap_or_default()
                    .contains("done")
            {
                std::thread::yield_now();
            }
            other(last)
        });
        let result =
            apply_value_batch_typed(&it.vault, &SelfWriteTracker::new(), &it.request, None);
        stop.store(true, std::sync::atomic::Ordering::Relaxed);
        (result, writer.join().unwrap())
    })
}

#[test]
fn an_append_reported_as_saved_survives_a_running_batch() {
    let it = rows();
    let (result, appended) = race(&it, |last| {
        let relative = last.strip_prefix(&it.vault).unwrap().to_string_lossy();
        Edit::prepare(&it.vault, &relative, None, EditKind::Append, "AGENT APPEND")
            .unwrap()
            .commit(&it.vault, None, true)
    });
    result.unwrap();
    let text = fs::read_to_string(&it.paths[ROWS - 1]).unwrap();
    // The append waits for the batch; one prepared from the older text is refused, not lost.
    assert!(
        appended.is_err() || text.contains("AGENT APPEND"),
        "{appended:?}\n{text}"
    );
    assert!(text.contains("done"), "{text}");
}

#[test]
fn a_batch_never_writes_over_a_row_another_program_changed() {
    let it = rows();
    let (result, written) = race(&it, |last| {
        let text = fs::read_to_string(last).unwrap();
        // The batch may already have come to this row: then its value is in the text.
        fs::write(last, format!("{text}\nOTHER PROGRAM\n")).unwrap();
        text.contains("done")
    });
    let text = fs::read_to_string(&it.paths[ROWS - 1]).unwrap();
    assert!(text.contains("OTHER PROGRAM"), "{text}");
    if !written {
        let refusal = Refusal::from(result.unwrap_err());
        assert_eq!(refusal.reason, FailureReason::RevisionConflict, "{refusal}");
        // All or nothing: the rows written before the conflict have their old text again.
        assert!(!fs::read_to_string(&it.paths[0]).unwrap().contains("done"));
    }
}
