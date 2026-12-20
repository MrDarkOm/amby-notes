//! Real process-kill matrix for database value batches (`value_batch_recovery.rs`).
//!
//! Spawns the test binary as a child process that calls
//! `frontmatter::inject_nth_atomic_write_abort(nth, after_publish)` and runs a
//! 3-note value batch.  For every `nth` in `1..=write_count` and both
//! `after_publish` values, the parent runs `vault_context::recover_before_load`
//! and checks note bytes, journal state, idempotency, retry semantics, and the
//! rebuilt SQLite projection.

use super::*;
use crate::database::rows::{
    create_database_row, CreateDatabaseRowRequest, CreatedDatabaseRow, DatabaseRowTemplate,
};
use crate::index::sync_vault;

struct ValueBatchCrashFixture {
    vault: PathBuf,
    watcher: SelfWriteTracker,
    database_id: String,
    property_id: String,
    rows: Vec<CreatedDatabaseRow>,
    original_notes: Vec<Vec<u8>>,
    unrelated_path: PathBuf,
    unrelated_original: Vec<u8>,
    request: DatabaseValueBatchRequest,
    values: Vec<String>,
}

fn value_batch_crash_fixture() -> ValueBatchCrashFixture {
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
            name: "Tasks".to_owned(),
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
            before_property_id: None,
            options: Vec::new(),
            formula_expression: None,
            ..Default::default()
        },
    )
    .unwrap();
    let mut rows = Vec::new();
    let mut original_notes = Vec::new();
    let mut cells = Vec::new();
    let values = vec![
        "Updated Alpha".to_owned(),
        "Updated Beta".to_owned(),
        "Updated Gamma".to_owned(),
    ];
    for (idx, value) in values.iter().enumerate() {
        let row = create_database_row(
            &vault,
            &watcher,
            &CreateDatabaseRowRequest {
                expected_generation: 1,
                database_id: created.database_id.clone(),
                title: format!("Task {}", idx + 1),
                template: DatabaseRowTemplate::Default,
                lane: None,
            },
        )
        .unwrap();
        let original = fs::read(&row.note_path).unwrap();
        let rev = raw_revision(&original);
        cells.push(DatabaseValueMutation {
            note_id: row.note_id.clone(),
            property_id: property.property_id.clone(),
            value_json: Some(json!({ "type": "text", "value": value }).to_string()),
            expected_revision: rev,
        });
        original_notes.push(original);
        rows.push(row);
    }
    let unrelated = create_database_row(
        &vault,
        &watcher,
        &CreateDatabaseRowRequest {
            expected_generation: 1,
            database_id: created.database_id.clone(),
            title: "Unrelated".to_owned(),
            template: DatabaseRowTemplate::Default,
            lane: None,
        },
    )
    .unwrap();
    let unrelated_path = PathBuf::from(&unrelated.note_path);
    let unrelated_original = fs::read(&unrelated_path).unwrap();

    let request = DatabaseValueBatchRequest {
        expected_generation: 1,
        database_id: created.database_id.clone(),
        operation_id: format!("batch-crash-{}", ulid::Ulid::generate()),
        cells,
    };

    ValueBatchCrashFixture {
        vault,
        watcher,
        database_id: created.database_id,
        property_id: property.property_id,
        rows,
        original_notes,
        unrelated_path,
        unrelated_original,
        request,
        values,
    }
}

fn copy_dir_all(src: &Path, dst: &Path) {
    fs::create_dir_all(dst).unwrap();
    for entry in fs::read_dir(src).unwrap() {
        let entry = entry.unwrap();
        let target = dst.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy_dir_all(&entry.path(), &target);
        } else {
            fs::copy(entry.path(), target).unwrap();
        }
    }
}

/// Computes the byte-exact output of an uninterrupted `apply_value_batch` on a
/// throwaway copy of `fixture.vault`, so every affected file can be compared
/// byte-for-byte against either its original bytes or the uninterrupted run.
fn expected_uninterrupted_notes(fixture: &ValueBatchCrashFixture) -> Vec<Vec<u8>> {
    let ref_vault = temp_vault();
    copy_dir_all(&fixture.vault, &ref_vault);
    let result = apply_value_batch(&ref_vault, &SelfWriteTracker::new(), &fixture.request, None)
        .expect("uninterrupted reference batch must succeed");
    assert!(result.warnings.is_empty());
    let expected = fixture
        .rows
        .iter()
        .map(|row| {
            let rel = Path::new(&row.note_path)
                .strip_prefix(&fixture.vault)
                .unwrap();
            fs::read(ref_vault.join(rel)).unwrap()
        })
        .collect();
    let _ = fs::remove_dir_all(&ref_vault);
    expected
}

fn list_batch_journals(root: &Path) -> Vec<(PathBuf, Option<String>)> {
    let mut out = Vec::new();
    let Ok(entries) = fs::read_dir(root) else {
        return out;
    };
    for entry in entries {
        let path = entry.unwrap().path();
        if path.is_file() && path.extension().and_then(|ext| ext.to_str()) == Some("json") {
            let status = fs::read(&path)
                .ok()
                .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
                .and_then(|value| value["status"].as_str().map(str::to_owned));
            out.push((path, status));
        }
    }
    out.sort();
    out
}

fn count_temp_files(dir: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return found;
    };
    for entry in entries {
        let path = entry.unwrap().path();
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        if name.contains(".amby-tmp-") {
            found.push(path);
        } else if path.is_dir() {
            found.extend(count_temp_files(&path));
        }
    }
    found
}

#[test]
fn value_batch_crash_child() {
    let Ok(request_path) = std::env::var("AMBY_CRASH_REQUEST") else {
        return;
    };
    let vault = PathBuf::from(std::env::var("AMBY_CRASH_VAULT").unwrap());
    let nth: u64 = std::env::var("AMBY_CRASH_NTH").unwrap().parse().unwrap();
    let after = std::env::var("AMBY_CRASH_AFTER").unwrap() == "1";
    let request: DatabaseValueBatchRequest =
        serde_json::from_slice(&fs::read(request_path).unwrap()).unwrap();
    frontmatter::inject_nth_atomic_write_abort(nth, after);
    let _ = apply_value_batch(&vault, &SelfWriteTracker::new(), &request, None);
}

#[test]
fn value_batch_survives_real_process_abort_at_each_write() {
    // 1. Measure the atomic write count of one uninterrupted 3-note batch.
    let probe = value_batch_crash_fixture();
    frontmatter::inject_nth_atomic_write_failure(u64::MAX, false);
    let probe_res = apply_value_batch(&probe.vault, &probe.watcher, &probe.request, None);
    let write_count = frontmatter::clear_atomic_write_failure();
    assert!(probe_res.is_ok(), "probe batch must succeed: {probe_res:?}");
    let _ = fs::remove_dir_all(&probe.vault);
    assert!(
        write_count >= 5,
        "expected at least 5 atomic writes for a 3-note batch, got {write_count}"
    );
    eprintln!("value_batch atomic write count: {write_count}");

    let exe = std::env::current_exe().unwrap();
    let mut killed = 0usize;
    let total_runs = (write_count as usize) * 2;

    for after_publish in [false, true] {
        for nth in 1..=write_count {
            let fixture = value_batch_crash_fixture();
            let expected_notes = expected_uninterrupted_notes(&fixture);
            let request_file = fixture.vault.join(".crash-request.json");
            fs::write(&request_file, serde_json::to_vec(&fixture.request).unwrap()).unwrap();

            let status = std::process::Command::new(&exe)
                .args([
                    "--exact",
                    "database::mutations::tests::value_batch_crash::value_batch_crash_child",
                    "--test-threads=1",
                    "--nocapture",
                ])
                .env("AMBY_CRASH_REQUEST", &request_file)
                .env("AMBY_CRASH_VAULT", &fixture.vault)
                .env("AMBY_CRASH_NTH", nth.to_string())
                .env("AMBY_CRASH_AFTER", if after_publish { "1" } else { "0" })
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .unwrap();
            let was_killed = !status.success();
            if was_killed {
                killed += 1;
            }
            let _ = fs::remove_file(&request_file);

            let ctx = format!("value_batch nth={nth}/{write_count} after_publish={after_publish} killed={was_killed}");

            // 2. Run the exact recovery path used by vault activation.
            let (conn, notices) = crate::vault_context::recover_before_load(&fixture.vault)
                .unwrap_or_else(|error| panic!("activation recovery failed ({ctx}): {error}"));
            drop(conn);

            // 3. Check every affected note matches either original or uninterrupted output.
            let mut matched_original = 0usize;
            let mut matched_expected = 0usize;
            let mut after_notes = Vec::new();
            for (idx, row) in fixture.rows.iter().enumerate() {
                let bytes = fs::read(&row.note_path).unwrap();
                if bytes == fixture.original_notes[idx] {
                    matched_original += 1;
                } else if bytes == expected_notes[idx] {
                    matched_expected += 1;
                } else {
                    panic!(
                        "note {idx} matches neither original nor uninterrupted output ({ctx})\nactual: {}\noriginal: {}\nexpected: {}",
                        String::from_utf8_lossy(&bytes),
                        String::from_utf8_lossy(&fixture.original_notes[idx]),
                        String::from_utf8_lossy(&expected_notes[idx]),
                    );
                }
                after_notes.push(bytes);
            }
            assert!(
                matched_original == fixture.rows.len() || matched_expected == fixture.rows.len(),
                "mixed note states after recovery ({ctx}): original={matched_original}, expected={matched_expected}"
            );
            assert_eq!(
                fs::read(&fixture.unrelated_path).unwrap(),
                fixture.unrelated_original,
                "unrelated note was modified ({ctx})"
            );

            // 4. No journal left planned or inProgress; temp files cleaned up.
            let recovery_root = fixture
                .vault
                .join(".amby")
                .join("recovery")
                .join("database_batches");
            let journals = list_batch_journals(&recovery_root);
            let quarantined = list_batch_journals(&recovery_root.join("quarantine"));
            for (path, status) in &journals {
                assert!(
                    !matches!(status.as_deref(), Some("planned") | Some("inProgress")),
                    "pending journal left behind: {} status={status:?} ({ctx})",
                    path.display()
                );
            }
            let temps = count_temp_files(&fixture.vault);
            assert!(
                temps.is_empty(),
                "temp files left behind ({ctx}): {temps:?}"
            );

            // 5. Recovery is idempotent: running activation recovery again changes nothing.
            let (conn2, _notices2) = crate::vault_context::recover_before_load(&fixture.vault)
                .unwrap_or_else(|error| panic!("second recovery failed ({ctx}): {error}"));
            for (idx, row) in fixture.rows.iter().enumerate() {
                assert_eq!(
                    fs::read(&row.note_path).unwrap(),
                    after_notes[idx],
                    "second recovery modified note {idx} ({ctx})"
                );
            }
            assert_eq!(
                list_batch_journals(&recovery_root),
                journals,
                "second recovery changed journals ({ctx})"
            );
            assert_eq!(
                list_batch_journals(&recovery_root.join("quarantine")),
                quarantined,
                "second recovery changed quarantined journals ({ctx})"
            );

            let outcome = if matched_expected == fixture.rows.len() {
                "committed"
            } else {
                "rolled_back"
            };
            let j_status = journals
                .first()
                .and_then(|(_, s)| s.as_deref())
                .unwrap_or("none");
            eprintln!(
                "MATRIX value_batch nth={nth} after={after_publish} killed={was_killed} outcome={outcome} journal={j_status} quarantined={} notices={}",
                quarantined.len(),
                notices.len()
            );

            // 6. Rebuild projection index and verify it agrees with the files.
            sync_vault(&conn2, &fixture.vault).unwrap();
            crate::database::projection::rebuild_database_projection(&conn2, &fixture.vault)
                .unwrap();
            for (idx, row) in fixture.rows.iter().enumerate() {
                let projected: Option<String> = conn2
                    .query_row(
                        "SELECT text_value FROM db_values WHERE database_id = ?1 AND note_id = ?2 AND property_id = ?3",
                        rusqlite::params![fixture.database_id, row.note_id, fixture.property_id],
                        |r| r.get(0),
                    )
                    .ok()
                    .flatten();
                let expected_val = if matched_expected == fixture.rows.len() {
                    Some(fixture.values[idx].clone())
                } else {
                    None
                };
                assert_eq!(
                    projected, expected_val,
                    "projection disagrees with files for note {idx} ({ctx})"
                );
            }
            drop(conn2);

            // 7. Retry with the same operationId: returns recorded result or refuses with a recovery reason.
            let retry_same =
                apply_value_batch(&fixture.vault, &fixture.watcher, &fixture.request, None);
            if let Err(ref err) = retry_same {
                let lower = err.to_lowercase();
                assert!(
                    lower.contains("recovery") || lower.contains("unfinished"),
                    "same operationId refused without recovery reason ({ctx}): {err}"
                );
            }

            // 8. A new operationId succeeds from the recovered state.
            let fresh_cells = fixture
                .rows
                .iter()
                .enumerate()
                .map(|(idx, row)| {
                    let rev = raw_revision(&fs::read(&row.note_path).unwrap());
                    DatabaseValueMutation {
                        note_id: row.note_id.clone(),
                        property_id: fixture.property_id.clone(),
                        value_json: Some(
                            json!({ "type": "text", "value": format!("After {}", idx + 1) })
                                .to_string(),
                        ),
                        expected_revision: rev,
                    }
                })
                .collect();
            let fresh_request = DatabaseValueBatchRequest {
                expected_generation: 1,
                database_id: fixture.database_id.clone(),
                operation_id: format!("batch-fresh-{}", ulid::Ulid::generate()),
                cells: fresh_cells,
            };
            let fresh_res =
                apply_value_batch(&fixture.vault, &fixture.watcher, &fresh_request, None);
            assert!(
                fresh_res.is_ok(),
                "fresh operationId failed after recovery ({ctx}): {fresh_res:?}"
            );

            let _ = fs::remove_dir_all(&fixture.vault);
        }
    }

    eprintln!("value_batch crash matrix killed {killed}/{total_runs} child runs");
    assert!(
        killed * 2 >= total_runs,
        "expected at least half of runs killed, got {killed}/{total_runs}"
    );
}
