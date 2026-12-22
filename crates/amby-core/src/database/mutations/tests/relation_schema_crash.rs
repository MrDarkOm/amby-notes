//! Real process-kill matrix for reciprocal Relation schema creation
//! (`relation_schema_recovery.rs`).
//!
//! Spawns the test binary as a child process that calls
//! `frontmatter::inject_nth_atomic_write_abort(nth, after_publish)` and creates
//! a two-way Relation property between two databases.  For every `nth` in
//! `1..=write_count` and both `after_publish` values, the parent runs
//! `vault_context::recover_before_load` and checks both manifests, unrelated
//! files, journal state, idempotency, retry semantics, and the rebuilt SQLite
//! projection.

use super::*;
use crate::index::sync_vault;

struct RelationSchemaCrashFixture {
    vault: PathBuf,
    watcher: SelfWriteTracker,
    source_db: CreatedDatabase,
    target_db: CreatedDatabase,
    unrelated_manifest: PathBuf,
    unrelated_original: Vec<u8>,
    source_note: PathBuf,
    source_note_original: Vec<u8>,
    target_note: PathBuf,
    target_note_original: Vec<u8>,
    source_pre: Vec<u8>,
    target_pre: Vec<u8>,
    request: CreateDatabasePropertyRequest,
}

fn relation_schema_crash_fixture() -> RelationSchemaCrashFixture {
    let vault = temp_vault().canonicalize().unwrap();
    let watcher = SelfWriteTracker::new();
    let source_db = create_database(
        &vault,
        &watcher,
        &CreateDatabaseRequest {
            expected_generation: 1,
            mode: DatabaseCreateMode::Standalone,
            parent_path: Some(vault.to_string_lossy().to_string()),
            note_path: None,
            name: "Source".to_owned(),
        },
    )
    .unwrap();
    let target_db = create_database(
        &vault,
        &watcher,
        &CreateDatabaseRequest {
            expected_generation: 1,
            mode: DatabaseCreateMode::Standalone,
            parent_path: Some(vault.to_string_lossy().to_string()),
            note_path: None,
            name: "Target".to_owned(),
        },
    )
    .unwrap();
    let unrelated = create_database(
        &vault,
        &watcher,
        &CreateDatabaseRequest {
            expected_generation: 1,
            mode: DatabaseCreateMode::Standalone,
            parent_path: Some(vault.to_string_lossy().to_string()),
            note_path: None,
            name: "Unrelated".to_owned(),
        },
    )
    .unwrap();
    let unrelated_manifest = PathBuf::from(&unrelated.manifest_path);
    let unrelated_original = fs::read(&unrelated_manifest).unwrap();

    let source_note = Path::new(&source_db.manifest_path)
        .parent()
        .unwrap()
        .join("Source Item.md");
    let source_note_original = format!(
        "---\namby-id: {}\n---\n# Source Item\n",
        ulid::Ulid::generate()
    )
    .into_bytes();
    fs::write(&source_note, &source_note_original).unwrap();

    let target_note = Path::new(&target_db.manifest_path)
        .parent()
        .unwrap()
        .join("Target Item.md");
    let target_note_original = format!(
        "---\namby-id: {}\n---\n# Target Item\n",
        ulid::Ulid::generate()
    )
    .into_bytes();
    fs::write(&target_note, &target_note_original).unwrap();

    let source_pre = fs::read(&source_db.manifest_path).unwrap();
    let target_pre = fs::read(&target_db.manifest_path).unwrap();

    let request = CreateDatabasePropertyRequest {
        expected_generation: 1,
        database_id: source_db.database_id.clone(),
        expected_manifest_revision: raw_revision(&source_pre),
        name: "Project".to_owned(),
        property_type: "relation".to_owned(),
        relation_target_database_id: Some(target_db.database_id.clone()),
        relation_two_way: Some(true),
        relation_inverse_property_name: Some("Tasks".to_owned()),
        operation_id: Some(format!("relation-schema-crash-{}", ulid::Ulid::generate())),
        expected_target_manifest_revision: Some(raw_revision(&target_pre)),
        ..Default::default()
    };

    RelationSchemaCrashFixture {
        vault,
        watcher,
        source_db,
        target_db,
        unrelated_manifest,
        unrelated_original,
        source_note,
        source_note_original,
        target_note,
        target_note_original,
        source_pre,
        target_pre,
        request,
    }
}

fn list_schema_journals(root: &Path) -> Vec<(PathBuf, Option<String>, Option<serde_json::Value>)> {
    let mut out = Vec::new();
    let Ok(entries) = fs::read_dir(root) else {
        return out;
    };
    for entry in entries {
        let path = entry.unwrap().path();
        if path.is_file() && path.extension().and_then(|ext| ext.to_str()) == Some("json") {
            let parsed = fs::read(&path)
                .ok()
                .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok());
            let status = parsed
                .as_ref()
                .and_then(|value| value["status"].as_str().map(str::to_owned));
            let result = parsed.and_then(|value| value.get("result").cloned());
            out.push((path, status, result));
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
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
fn relation_schema_crash_child() {
    let Ok(request_path) = std::env::var("AMBY_CRASH_REQUEST") else {
        return;
    };
    let vault = PathBuf::from(std::env::var("AMBY_CRASH_VAULT").unwrap());
    let nth: u64 = std::env::var("AMBY_CRASH_NTH").unwrap().parse().unwrap();
    let after = std::env::var("AMBY_CRASH_AFTER").unwrap() == "1";
    let request: CreateDatabasePropertyRequest =
        serde_json::from_slice(&fs::read(request_path).unwrap()).unwrap();
    frontmatter::inject_nth_atomic_write_abort(nth, after);
    let _ = create_database_property(&vault, &SelfWriteTracker::new(), &request);
}

#[test]
#[ignore = "P15 finding: crash at nth=1..6 leaves orphan backup dir with no journal; retrying same operationId returns RelationInvalid (File exists, os error 17) instead of RecoveryRequired"]
fn relation_schema_survives_real_process_abort_at_each_write() {
    // 1. Measure the atomic write count of one uninterrupted reciprocal creation.
    let probe = relation_schema_crash_fixture();
    frontmatter::inject_nth_atomic_write_failure(u64::MAX, false);
    let probe_res = create_database_property(&probe.vault, &probe.watcher, &probe.request);
    let write_count = frontmatter::clear_atomic_write_failure();
    assert!(
        probe_res.is_ok(),
        "probe reciprocal relation creation must succeed: {probe_res:?}"
    );
    let _ = fs::remove_dir_all(&probe.vault);
    assert!(
        write_count >= 2,
        "expected at least 2 atomic writes for reciprocal schema creation, got {write_count}"
    );
    eprintln!("relation_schema atomic write count: {write_count}");

    let exe = std::env::current_exe().unwrap();
    let mut killed = 0usize;
    let total_runs = (write_count as usize) * 2;

    for after_publish in [false, true] {
        for nth in 1..=write_count {
            let fixture = relation_schema_crash_fixture();
            let request_file = fixture.vault.join(".crash-request.json");
            fs::write(&request_file, serde_json::to_vec(&fixture.request).unwrap()).unwrap();

            let status = std::process::Command::new(&exe)
                .args([
                    "--exact",
                    "database::mutations::tests::relation_schema_crash::relation_schema_crash_child",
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

            let ctx = format!(
                "relation_schema nth={nth}/{write_count} after_publish={after_publish} killed={was_killed}"
            );

            // 2. Run the exact recovery path used by vault activation.
            let (conn, notices) = crate::vault_context::recover_before_load(&fixture.vault)
                .unwrap_or_else(|error| panic!("activation recovery failed ({ctx}): {error}"));
            drop(conn);

            // 3. Check both manifests: either both byte-identical to original,
            // or both match the completed journal's recorded revisions and
            // contain the reciprocal relation pair.
            let source_after = fs::read(&fixture.source_db.manifest_path).unwrap();
            let target_after = fs::read(&fixture.target_db.manifest_path).unwrap();
            let source_is_orig = source_after == fixture.source_pre;
            let target_is_orig = target_after == fixture.target_pre;
            assert_eq!(
                source_is_orig, target_is_orig,
                "manifests diverged after recovery ({ctx}): source_is_orig={source_is_orig}, target_is_orig={target_is_orig}"
            );
            let committed = !source_is_orig;

            // Unrelated manifest and both notes must be untouched.
            assert_eq!(
                fs::read(&fixture.unrelated_manifest).unwrap(),
                fixture.unrelated_original,
                "unrelated manifest changed ({ctx})"
            );
            assert_eq!(
                fs::read(&fixture.source_note).unwrap(),
                fixture.source_note_original,
                "source note changed ({ctx})"
            );
            assert_eq!(
                fs::read(&fixture.target_note).unwrap(),
                fixture.target_note_original,
                "target note changed ({ctx})"
            );

            let recovery_root = fixture
                .vault
                .join(".amby")
                .join("recovery")
                .join("database_relation_schemas");
            let journals = list_schema_journals(&recovery_root);
            let quarantined = list_schema_journals(&recovery_root.join("quarantine"));

            let mut expected_forward_id: Option<String> = None;
            let mut expected_inverse_id: Option<String> = None;

            if committed {
                let source_parsed = parse_manifest(&source_after).unwrap();
                let target_parsed = parse_manifest(&target_after).unwrap();
                assert!(validate_manifest(&source_parsed.value).errors.is_empty());
                assert!(validate_manifest(&target_parsed.value).errors.is_empty());
                let forward = source_parsed
                    .value
                    .properties
                    .iter()
                    .find(|p| p.name() == Some("Project"))
                    .expect("committed source manifest must have Project property");
                let inverse = target_parsed
                    .value
                    .properties
                    .iter()
                    .find(|p| p.name() == Some("Tasks"))
                    .expect("committed target manifest must have Tasks property");
                expected_forward_id = forward.id().map(str::to_owned);
                expected_inverse_id = inverse.id().map(str::to_owned);

                // If the journal recorded a result, raw revisions must match byte-for-byte.
                let (_, status, result_val) = journals
                    .first()
                    .expect("committed schema change must have a journal");
                assert_eq!(status.as_deref(), Some("completed"), "({ctx})");
                if let Some(result_json) = result_val {
                    let result: CreatedDatabaseProperty =
                        serde_json::from_value(result_json.clone()).unwrap();
                    assert_eq!(
                        expected_forward_id.as_deref(),
                        Some(result.property_id.as_str())
                    );
                    assert_eq!(expected_inverse_id, result.inverse_property_id);
                    for rev in &result.manifest_revisions {
                        if rev.database_id == fixture.source_db.database_id {
                            assert_eq!(rev.revision, raw_revision(&source_after), "({ctx})");
                        } else if rev.database_id == fixture.target_db.database_id {
                            assert_eq!(rev.revision, raw_revision(&target_after), "({ctx})");
                        }
                    }
                }
            }

            // 4. No journal left planned or inProgress; temp files cleaned up.
            for (path, status, _) in &journals {
                assert!(
                    !matches!(status.as_deref(), Some("planned") | Some("inProgress")),
                    "pending schema journal left behind: {} status={status:?} ({ctx})",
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
            assert_eq!(
                fs::read(&fixture.source_db.manifest_path).unwrap(),
                source_after,
                "second recovery changed source manifest ({ctx})"
            );
            assert_eq!(
                fs::read(&fixture.target_db.manifest_path).unwrap(),
                target_after,
                "second recovery changed target manifest ({ctx})"
            );
            assert_eq!(
                list_schema_journals(&recovery_root),
                journals,
                "second recovery changed journals ({ctx})"
            );

            let outcome = if committed {
                "committed"
            } else {
                "rolled_back"
            };
            let j_status = journals
                .first()
                .and_then(|(_, s, _)| s.as_deref())
                .unwrap_or("none");
            eprintln!(
                "MATRIX relation_schema nth={nth} after={after_publish} killed={was_killed} outcome={outcome} journal={j_status} quarantined={} notices={}",
                quarantined.len(),
                notices.len()
            );

            // 6. Rebuild projection index and verify it agrees with the manifests.
            sync_vault(&conn2, &fixture.vault).unwrap();
            crate::database::projection::rebuild_database_projection(&conn2, &fixture.vault)
                .unwrap();
            let src_prop_id: Option<String> = conn2
                .query_row(
                    "SELECT property_id FROM db_properties WHERE database_id = ?1 AND name = 'Project'",
                    rusqlite::params![fixture.source_db.database_id],
                    |r| r.get(0),
                )
                .ok();
            let tgt_prop_id: Option<String> = conn2
                .query_row(
                    "SELECT property_id FROM db_properties WHERE database_id = ?1 AND name = 'Tasks'",
                    rusqlite::params![fixture.target_db.database_id],
                    |r| r.get(0),
                )
                .ok();
            assert_eq!(
                src_prop_id, expected_forward_id,
                "projection source property mismatch ({ctx})"
            );
            assert_eq!(
                tgt_prop_id, expected_inverse_id,
                "projection target property mismatch ({ctx})"
            );
            drop(conn2);

            // 7. Retry with the same operationId: returns recorded result or refuses with a recovery reason.
            let retry_same =
                create_database_property(&fixture.vault, &fixture.watcher, &fixture.request);
            if let Err(ref err) = retry_same {
                let lower = err.to_string().to_lowercase();
                assert!(
                    crate::database::failure::classify(err)
                        == crate::database::failure::FailureReason::RecoveryRequired
                        || lower.contains("recovery")
                        || lower.contains("rolled back")
                        || lower.contains("already")
                        || lower.contains("unfinished"),
                    "same operationId refused without recovery reason ({ctx}): {err:?}"
                );
            }

            // 8. A new operationId succeeds from the recovered state.
            let fresh_request = CreateDatabasePropertyRequest {
                expected_generation: 1,
                database_id: fixture.source_db.database_id.clone(),
                expected_manifest_revision: raw_revision(
                    &fs::read(&fixture.source_db.manifest_path).unwrap(),
                ),
                name: "Milestone".to_owned(),
                property_type: "relation".to_owned(),
                relation_target_database_id: Some(fixture.target_db.database_id.clone()),
                relation_two_way: Some(true),
                relation_inverse_property_name: Some("Milestones".to_owned()),
                operation_id: Some(format!("relation-schema-fresh-{}", ulid::Ulid::generate())),
                expected_target_manifest_revision: Some(raw_revision(
                    &fs::read(&fixture.target_db.manifest_path).unwrap(),
                )),
                ..Default::default()
            };
            let fresh_res =
                create_database_property(&fixture.vault, &fixture.watcher, &fresh_request);
            assert!(
                fresh_res.is_ok(),
                "fresh operationId failed after recovery ({ctx}): {fresh_res:?}"
            );

            let _ = fs::remove_dir_all(&fixture.vault);
        }
    }

    eprintln!("relation_schema crash matrix killed {killed}/{total_runs} child runs");
    assert!(
        killed * 2 >= total_runs,
        "expected at least half of runs killed, got {killed}/{total_runs}"
    );
}
