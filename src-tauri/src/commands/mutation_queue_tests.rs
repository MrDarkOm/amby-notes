//! Regression tests for FIFO ordering and invocation-time vault generation capture
//! on blocking mutation commands (Card 39 review return).

use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::commands::mutation_queue::{
    run_ordered_mutation_with, run_recovery_mutation_with, run_staged_reindex_with,
    run_vault_mutation_with, VaultMutationRefusal, VAULT_MUTATION_KEY,
};
use crate::commands::mutations::{delete_item_locked, rename_item_locked};
use crate::commands::notes::WriteSequencer;
use crate::database::model::DatabaseError;
use crate::database::runtime_state::DatabaseRuntimeState;
use crate::project::model::ProjectError;
use crate::recycle_bin::DeleteMode;
use crate::storage_error::StorageError;
use crate::vault_context::VaultContext;
use crate::watcher::WatcherState;

fn temp_vault(label: &str) -> PathBuf {
    let root = std::env::temp_dir().join(format!(
        "amby-mutation-queue-{label}-{}",
        ulid::Ulid::generate()
    ));
    fs::create_dir_all(&root).unwrap();
    root.canonicalize().unwrap()
}

fn storage_refusal(refusal: VaultMutationRefusal) -> StorageError {
    match refusal {
        VaultMutationRefusal::NoVaultOpen => crate::vault_context::NoVaultOpen.into(),
        VaultMutationRefusal::StaleGeneration { .. } => "vaultGenerationConflict".into(),
    }
}

fn db_refusal(refusal: VaultMutationRefusal) -> DatabaseError {
    match refusal {
        VaultMutationRefusal::NoVaultOpen
        | VaultMutationRefusal::StaleGeneration { actual: None, .. } => DatabaseError::VaultNotOpen,
        VaultMutationRefusal::StaleGeneration {
            actual: Some(actual_generation),
            ..
        } => DatabaseError::VaultGenerationConflict { actual_generation },
    }
}

fn project_refusal(refusal: VaultMutationRefusal) -> ProjectError {
    match refusal {
        VaultMutationRefusal::NoVaultOpen
        | VaultMutationRefusal::StaleGeneration { actual: None, .. } => ProjectError::VaultNotOpen,
        VaultMutationRefusal::StaleGeneration {
            actual: Some(actual_generation),
            ..
        } => ProjectError::VaultGenerationConflict { actual_generation },
    }
}

#[test]
fn rapid_same_property_writes_never_apply_reversed_even_when_second_worker_starts_first() {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();

    let sequencer: &'static WriteSequencer = Box::leak(Box::new(WriteSequencer::new_for_test()));
    let vault = temp_vault("prop-order");
    let note_id = ulid::Ulid::generate().to_string();
    let note_path = vault.join("Note.md");
    fs::write(&note_path, format!("---\namby-id: {note_id}\n---\nbody\n")).unwrap();

    let context = Arc::new(VaultContext::new());
    context
        .activate(vault.to_str().unwrap(), |_| Ok(()), |_, _| ())
        .unwrap();
    {
        let conn = context.conn.lock().unwrap();
        let active = conn.as_ref().unwrap();
        crate::property_groups::migration::open_vault(
            active,
            &active.root,
            &crate::property_groups::migration::Context::default(),
        )
        .unwrap();
    }

    let order = Arc::new(Mutex::new(Vec::new()));

    rt.block_on(async {
        let held = context.mutation_gate.lock().unwrap();

        // Invoke write #1 ("first"), then immediately write #2 ("second").
        let fut1 = {
            let ctx = Arc::clone(&context);
            let order = Arc::clone(&order);
            let note_id = note_id.clone();
            run_vault_mutation_with(
                sequencer,
                ctx,
                |c| c.as_ref(),
                StorageError::from,
                storage_refusal,
                move |c, _gen, _gate| {
                    let conn_guard = c.conn.lock().unwrap();
                    let conn = conn_guard.as_ref().unwrap();
                    crate::property_groups::create_property(
                        conn,
                        &conn.root,
                        &note_id,
                        crate::property_groups::Design {
                            name: "Status".into(),
                            icon: String::new(),
                            property_type: "text".into(),
                            settings: String::new(),
                        },
                        "first",
                    )
                    .map_err(|e| StorageError::from(e.to_string()))?;
                    order.lock().unwrap().push("first");
                    Ok(())
                },
            )
        };

        let fut2 = {
            let ctx = Arc::clone(&context);
            let order = Arc::clone(&order);
            let note_id = note_id.clone();
            run_vault_mutation_with(
                sequencer,
                ctx,
                |c| c.as_ref(),
                StorageError::from,
                storage_refusal,
                move |c, _gen, _gate| {
                    let conn_guard = c.conn.lock().unwrap();
                    let conn = conn_guard.as_ref().unwrap();
                    crate::property_groups::set_value(
                        conn, &conn.root, &note_id, "Status", "second",
                    )
                    .map_err(|e| StorageError::from(e.to_string()))?;
                    order.lock().unwrap().push("second");
                    Ok(())
                },
            )
        };

        // Start fut2 on a task FIRST so its blocking worker races ahead of fut1.
        let h2 = tokio::spawn(fut2);
        std::thread::sleep(Duration::from_millis(50));
        drop(held);
        let h1 = tokio::spawn(fut1);

        let (r1, r2) = tokio::join!(h1, h2);
        r1.unwrap().expect("create Status=first must succeed");
        r2.unwrap()
            .expect("set Status=second must succeed after create");
    });

    assert_eq!(*order.lock().unwrap(), vec!["first", "second"]);
    let content = fs::read_to_string(&note_path).unwrap();
    assert!(
        content.contains("Status: second"),
        "second write must win in invocation order, got:\n{content}"
    );
    drop(context);
    let _ = fs::remove_dir_all(&vault);
}

#[test]
fn rename_then_delete_runs_in_invocation_order_even_when_delete_worker_starts_first() {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();

    let sequencer: &'static WriteSequencer = Box::leak(Box::new(WriteSequencer::new_for_test()));
    let vault = temp_vault("rename-delete-order");
    let note_a = vault.join("Alpha.md");
    let note_b = vault.join("Beta.md");
    fs::write(
        &note_a,
        "---\namby-id: 01J0000000000000000000002A\n---\nbody\n",
    )
    .unwrap();

    let context = Arc::new(VaultContext::new());
    context
        .activate(vault.to_str().unwrap(), |_| Ok(()), |_, _| ())
        .unwrap();
    let runtime = Arc::new(DatabaseRuntimeState::default());
    let watcher = Arc::new(WatcherState::new());

    rt.block_on(async {
        let held = context.mutation_gate.lock().unwrap();

        let rename_fut = {
            let ctx = Arc::clone(&context);
            let runtime = Arc::clone(&runtime);
            let watcher = Arc::clone(&watcher);
            let src = note_a.to_string_lossy().into_owned();
            run_vault_mutation_with(
                sequencer,
                ctx,
                |c| c.as_ref(),
                StorageError::from,
                storage_refusal,
                move |c, _gen, _gate| {
                    rename_item_locked(c, &runtime, &watcher, &|_, _| {}, src, "Beta".to_owned())
                },
            )
        };

        let delete_fut = {
            let ctx = Arc::clone(&context);
            let runtime = Arc::clone(&runtime);
            let watcher = Arc::clone(&watcher);
            let target = note_b.to_string_lossy().into_owned();
            run_vault_mutation_with(
                sequencer,
                ctx,
                |c| c.as_ref(),
                StorageError::from,
                storage_refusal,
                move |c, _gen, _gate| {
                    delete_item_locked(c, &watcher, Some(&runtime), target, DeleteMode::Archive)
                },
            )
        };

        // Start delete worker first; without FIFO sequencing it would fail with NotFound on Beta.md.
        let h_delete = tokio::spawn(delete_fut);
        std::thread::sleep(Duration::from_millis(50));
        drop(held);
        let h_rename = tokio::spawn(rename_fut);

        let (r_rename, r_delete) = tokio::join!(h_rename, h_delete);
        r_rename
            .unwrap()
            .expect("rename Alpha -> Beta must succeed");
        r_delete
            .unwrap()
            .expect("delete Beta must run after rename and succeed");
    });

    assert!(!note_a.exists());
    assert!(!note_b.exists());
    drop(context);
    let _ = fs::remove_dir_all(&vault);
}

#[test]
fn queued_mutation_refuses_after_vault_switch_and_never_touches_new_vault() {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();

    let sequencer: &'static WriteSequencer = Box::leak(Box::new(WriteSequencer::new_for_test()));
    let vault_a = temp_vault("switch-a");
    let vault_b = temp_vault("switch-b");
    fs::write(
        vault_a.join("Target.md"),
        "---\namby-id: 01J0000000000000000000001A\n---\nA\n",
    )
    .unwrap();
    fs::write(
        vault_b.join("Target.md"),
        "---\namby-id: 01J0000000000000000000001B\n---\nB\n",
    )
    .unwrap();

    let context = Arc::new(VaultContext::new());
    context
        .activate(vault_a.to_str().unwrap(), |_| Ok(()), |_, _| ())
        .unwrap();
    assert_eq!(context.generation().unwrap(), 1);

    rt.block_on(async {
        let held = context.mutation_gate.lock().unwrap();

        let storage_fut = {
            let ctx = Arc::clone(&context);
            run_vault_mutation_with(
                sequencer,
                ctx,
                |c| c.as_ref(),
                StorageError::from,
                storage_refusal,
                move |c, _gen, _gate| {
                    let root = c.root()?;
                    fs::write(root.join("Target.md"), "CORRUPTED").unwrap();
                    Ok(())
                },
            )
        };

        let db_fut = {
            let ctx = Arc::clone(&context);
            run_vault_mutation_with(
                sequencer,
                ctx,
                |c| c.as_ref(),
                |e| DatabaseError::failed("test", e),
                db_refusal,
                move |_c, _gen, _gate| Ok(()),
            )
        };

        let project_fut = {
            let ctx = Arc::clone(&context);
            run_vault_mutation_with(
                sequencer,
                ctx,
                |c| c.as_ref(),
                |e| ProjectError::failed("test", e),
                project_refusal,
                move |_c, _gen, _gate| Ok(()),
            )
        };

        drop(held);
        context
            .activate(vault_b.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();
        assert_eq!(context.generation().unwrap(), 2);

        let err = storage_fut.await.unwrap_err();
        assert_eq!(err.detail, "vaultGenerationConflict");

        let db_err = db_fut.await.unwrap_err();
        assert!(
            matches!(
                db_err,
                DatabaseError::VaultGenerationConflict {
                    actual_generation: 2
                }
            ),
            "expected VaultGenerationConflict(2), got {db_err:?}"
        );

        let proj_err = project_fut.await.unwrap_err();
        assert!(
            matches!(
                proj_err,
                ProjectError::VaultGenerationConflict {
                    actual_generation: 2
                }
            ),
            "expected ProjectError::VaultGenerationConflict(2), got {proj_err:?}"
        );
    });

    let vault_b_content = fs::read_to_string(vault_b.join("Target.md")).unwrap();
    assert!(
        vault_b_content.ends_with("\nB\n"),
        "Vault B was modified by a stale queued mutation: {vault_b_content}"
    );
    drop(context);
    let _ = fs::remove_dir_all(&vault_a);
    let _ = fs::remove_dir_all(&vault_b);
}

#[test]
fn ordered_vault_switch_runs_earlier_mutations_on_old_vault_and_refuses_later_ones_from_old_gen() {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(4)
        .enable_all()
        .build()
        .unwrap();

    let sequencer: &'static WriteSequencer = Box::leak(Box::new(WriteSequencer::new_for_test()));
    let vault_a = temp_vault("ord-switch-a");
    let vault_b = temp_vault("ord-switch-b");
    fs::write(vault_a.join("Note.md"), "# A\n").unwrap();
    fs::write(vault_b.join("Note.md"), "# B\n").unwrap();

    let context = Arc::new(VaultContext::new());
    context
        .activate(vault_a.to_str().unwrap(), |_| Ok(()), |_, _| ())
        .unwrap();

    let events = Arc::new(Mutex::new(Vec::new()));

    rt.block_on(async {
        let held = context.mutation_gate.lock().unwrap();

        let before_switch = {
            let ctx = Arc::clone(&context);
            let events = Arc::clone(&events);
            let expected_a = vault_a.clone();
            run_vault_mutation_with(
                sequencer,
                ctx,
                |c| c.as_ref(),
                StorageError::from,
                storage_refusal,
                move |c, gen, _gate| {
                    assert_eq!(gen, 1);
                    assert_eq!(c.root().unwrap(), expected_a);
                    events.lock().unwrap().push("before-on-A");
                    Ok(())
                },
            )
        };

        let switch_to_b = {
            let ctx = Arc::clone(&context);
            let events = Arc::clone(&events);
            let vb = vault_b.clone();
            run_ordered_mutation_with(sequencer, StorageError::from, move || {
                ctx.activate(vb.to_str().unwrap(), |_| Ok(()), |_, _| ())
                    .map_err(|e| StorageError::from(e.to_string()))?;
                events.lock().unwrap().push("switched-to-B");
                Ok(())
            })
        };

        let after_switch_stale = {
            let ctx = Arc::clone(&context);
            let events = Arc::clone(&events);
            run_vault_mutation_with(
                sequencer,
                ctx,
                |c| c.as_ref(),
                StorageError::from,
                storage_refusal,
                move |_c, _gen, _gate| {
                    events.lock().unwrap().push("stale-ran");
                    Ok(())
                },
            )
        };

        let h3 = tokio::spawn(after_switch_stale);
        let h2 = tokio::spawn(switch_to_b);
        std::thread::sleep(Duration::from_millis(40));
        drop(held);
        let h1 = tokio::spawn(before_switch);

        let (r1, r2, r3) = tokio::join!(h1, h2, h3);
        r1.unwrap()
            .expect("before-switch mutation must succeed on A");
        r2.unwrap().expect("vault switch to B must succeed");
        let err = r3
            .unwrap()
            .expect_err("stale mutation queued after switch must be refused");
        assert_eq!(err.detail, "vaultGenerationConflict");
    });

    assert_eq!(
        *events.lock().unwrap(),
        vec!["before-on-A", "switched-to-B"]
    );
    drop(context);
    let _ = fs::remove_dir_all(&vault_a);
    let _ = fs::remove_dir_all(&vault_b);
}

#[test]
fn close_and_reopen_advances_generation_so_queued_mutation_refuses() {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();

    let sequencer: &'static WriteSequencer = Box::leak(Box::new(WriteSequencer::new_for_test()));
    let vault_a = temp_vault("close-a");
    let vault_b = temp_vault("close-b");

    let context = Arc::new(VaultContext::new());
    context
        .activate(vault_a.to_str().unwrap(), |_| Ok(()), |_, _| ())
        .unwrap();
    assert_eq!(context.generation().unwrap(), 1);

    rt.block_on(async {
        let queued = {
            let held = context.mutation_gate.lock().unwrap();
            let ctx = Arc::clone(&context);
            let queued = run_vault_mutation_with(
                sequencer,
                ctx,
                |c| c.as_ref(),
                StorageError::from,
                storage_refusal,
                move |_c, _gen, _gate| Ok(()),
            );
            context.close_under_gate(&held);
            queued
        };
        context
            .activate(vault_b.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();
        assert_eq!(
            context.generation().unwrap(),
            2,
            "generation must never reset to 1 after close + reopen"
        );

        let err = queued.await.unwrap_err();
        assert_eq!(err.detail, "vaultGenerationConflict");
    });

    drop(context);
    let _ = fs::remove_dir_all(&vault_a);
    let _ = fs::remove_dir_all(&vault_b);
}

#[test]
fn pending_ticket_is_visible_to_start_over_and_cancelled_future_never_stalls_queue() {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();

    let sequencer: &'static WriteSequencer = Box::leak(Box::new(WriteSequencer::new_for_test()));
    let vault = temp_vault("cancel-pending");
    let context = Arc::new(VaultContext::new());
    context
        .activate(vault.to_str().unwrap(), |_| Ok(()), |_, _| ())
        .unwrap();

    assert!(!sequencer.has_pending());

    rt.block_on(async {
        let cancelled_fut = run_vault_mutation_with(
            sequencer,
            Arc::clone(&context),
            |c| c.as_ref(),
            StorageError::from,
            storage_refusal,
            |_c, _gen, _gate| Ok(()),
        );
        assert!(
            sequencer.has_pending(),
            "start_over must observe queued mutation tickets via write_sequencer().has_pending()"
        );

        let second_fut = run_vault_mutation_with(
            sequencer,
            Arc::clone(&context),
            |c| c.as_ref(),
            StorageError::from,
            storage_refusal,
            |_c, _gen, _gate| Ok(42u32),
        );

        // Drop the first future without ever polling it.
        drop(cancelled_fut);

        let value = second_fut.await.expect("second mutation must not stall");
        assert_eq!(value, 42);
    });

    assert!(!sequencer.has_pending());
    drop(context);
    let _ = fs::remove_dir_all(&vault);
}

#[test]
fn note_save_completes_while_reindex_walks_disk_and_prepares_projections_without_stale_publish() {
    use crate::vault_context::ReindexPhase;
    use std::sync::Barrier;

    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(4)
        .enable_all()
        .build()
        .unwrap();

    let sequencer: &'static WriteSequencer = Box::leak(Box::new(WriteSequencer::new_for_test()));
    let vault = temp_vault("save-during-reindex");
    let note_id = "01J00000000000000000000201";
    let note_path = vault.join("Note.md");
    fs::write(&note_path, format!("---\namby-id: {note_id}\n---\n# v1\n")).unwrap();

    let context = Arc::new(VaultContext::new());
    context
        .activate(vault.to_str().unwrap(), |_| Ok(()), |_, _| ())
        .unwrap();
    let canonical_note = note_path.canonicalize().unwrap();

    let entered_scan = Arc::new(Barrier::new(2));
    let release_scan = Arc::new(Barrier::new(2));
    let entered_proj = Arc::new(Barrier::new(2));
    let release_proj = Arc::new(Barrier::new(2));

    rt.block_on(async {
        let reindex_handle = {
            let ctx = Arc::clone(&context);
            let entered_scan = Arc::clone(&entered_scan);
            let release_scan = Arc::clone(&release_scan);
            let entered_proj = Arc::clone(&entered_proj);
            let release_proj = Arc::clone(&release_proj);
            let fut = run_staged_reindex_with(
                sequencer,
                ctx,
                |c| c.as_ref(),
                StorageError::from,
                storage_refusal,
                move |c, expected_gen, acquire_turn| {
                    let mut scan_hits = 0usize;
                    let mut proj_hits = 0usize;
                    c.reindex_staged_with_hooks(expected_gen, acquire_turn, |_| {}, &mut |phase| {
                        match phase {
                            ReindexPhase::DiskScan => {
                                scan_hits += 1;
                                if scan_hits == 1 {
                                    entered_scan.wait();
                                    release_scan.wait();
                                }
                            }
                            ReindexPhase::TreeAndProjectionPrepare => {
                                proj_hits += 1;
                                if proj_hits == 1 {
                                    entered_proj.wait();
                                    release_proj.wait();
                                }
                            }
                            _ => {}
                        }
                    })
                    .map_err(|e| StorageError::from(format!("{e:?}")))
                },
            );
            tokio::spawn(fut)
        };

        // Wait until reindex is paused inside DiskScan (first attempt).
        tokio::task::spawn_blocking({
            let entered_scan = Arc::clone(&entered_scan);
            move || entered_scan.wait()
        })
        .await
        .unwrap();

        // Save #1 MUST complete while reindex is still paused in DiskScan.
        let save_v2 = {
            let ctx = Arc::clone(&context);
            let path = canonical_note.clone();
            run_vault_mutation_with(
                sequencer,
                ctx,
                |c| c.as_ref(),
                StorageError::from,
                storage_refusal,
                move |c, _gen, _gate| {
                    fs::write(&path, format!("---\namby-id: {note_id}\n---\n# v2\n")).unwrap();
                    let conn = c.conn.lock().unwrap();
                    let active = conn.as_ref().unwrap();
                    crate::vault_index::upsert_note_index(
                        active,
                        &active.root,
                        note_id,
                        "# v2\n",
                        &path,
                    )
                    .map_err(|e| StorageError::from(e.to_string()))?;
                    Ok(())
                },
            )
        };
        tokio::time::timeout(Duration::from_secs(5), save_v2)
            .await
            .expect("note save must not wait behind reindex DiskScan")
            .unwrap();

        // Release DiskScan; reindex sees stale epoch, retries, and enters TreeAndProjectionPrepare.
        tokio::task::spawn_blocking({
            let release_scan = Arc::clone(&release_scan);
            let entered_proj = Arc::clone(&entered_proj);
            move || {
                release_scan.wait();
                entered_proj.wait();
            }
        })
        .await
        .unwrap();

        // Save #2 and Save #3 MUST complete in invocation order while reindex is paused in
        // TreeAndProjectionPrepare.
        let write_order = Arc::new(Mutex::new(Vec::new()));
        let save_v3 = {
            let ctx = Arc::clone(&context);
            let path = canonical_note.clone();
            let order = Arc::clone(&write_order);
            run_vault_mutation_with(
                sequencer,
                ctx,
                |c| c.as_ref(),
                StorageError::from,
                storage_refusal,
                move |c, _gen, _gate| {
                    std::thread::sleep(Duration::from_millis(20));
                    fs::write(&path, format!("---\namby-id: {note_id}\n---\n# v3\n")).unwrap();
                    let conn = c.conn.lock().unwrap();
                    let active = conn.as_ref().unwrap();
                    crate::vault_index::upsert_note_index(
                        active,
                        &active.root,
                        note_id,
                        "# v3\n",
                        &path,
                    )
                    .map_err(|e| StorageError::from(e.to_string()))?;
                    order.lock().unwrap().push("v3");
                    Ok(())
                },
            )
        };
        let save_v4 = {
            let ctx = Arc::clone(&context);
            let path = canonical_note.clone();
            let order = Arc::clone(&write_order);
            run_vault_mutation_with(
                sequencer,
                ctx,
                |c| c.as_ref(),
                StorageError::from,
                storage_refusal,
                move |c, _gen, _gate| {
                    fs::write(&path, format!("---\namby-id: {note_id}\n---\n# v4\n")).unwrap();
                    let conn = c.conn.lock().unwrap();
                    let active = conn.as_ref().unwrap();
                    crate::vault_index::upsert_note_index(
                        active,
                        &active.root,
                        note_id,
                        "# v4\n",
                        &path,
                    )
                    .map_err(|e| StorageError::from(e.to_string()))?;
                    order.lock().unwrap().push("v4");
                    Ok(())
                },
            )
        };
        let h4 = tokio::spawn(save_v4);
        let h3 = tokio::spawn(save_v3);
        let (r3, r4) = tokio::time::timeout(Duration::from_secs(5), async { tokio::join!(h3, h4) })
            .await
            .expect("saves must not wait behind reindex projection preparation");
        r3.unwrap().unwrap();
        r4.unwrap().unwrap();
        assert_eq!(*write_order.lock().unwrap(), vec!["v3", "v4"]);

        // Release projection prepare; reindex discards stale v2 snapshot and publishes fresh v4.
        tokio::task::spawn_blocking({
            let release_proj = Arc::clone(&release_proj);
            move || release_proj.wait()
        })
        .await
        .unwrap();

        let loaded = reindex_handle.await.unwrap().unwrap();
        assert_eq!(loaded.notes[0].title, "v4");
    });

    let indexed = context
        .with_active(|active| {
            crate::vault_index::note_by_id(active, &active.root, note_id)
                .map(|n| n.title)
                .map_err(String::from)
        })
        .unwrap();
    assert_eq!(indexed, "v4", "reindex must never publish stale index data");
    drop(context);
    let _ = fs::remove_dir_all(&vault);
}

#[test]
fn recovery_draft_never_waits_for_vault_queue_or_mutation_gate_and_stays_ordered() {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();

    let sequencer: &'static WriteSequencer = Box::leak(Box::new(WriteSequencer::new_for_test()));
    let vault_a = temp_vault("recovery-a");
    let vault_b = temp_vault("recovery-b");
    let context = Arc::new(VaultContext::new());
    context
        .activate(vault_a.to_str().unwrap(), |_| Ok(()), |_, _| ())
        .unwrap();

    rt.block_on(async {
        // Hold BOTH the vault mutation queue ticket AND mutation_gate on a separate thread
        // (worst-case reindex publish or fallback).
        let _vault_ticket = sequencer.ticket(VAULT_MUTATION_KEY.to_owned());
        let gate_held = Arc::new(std::sync::Barrier::new(2));
        let release_gate = Arc::new(std::sync::Barrier::new(2));
        let holder = {
            let ctx = Arc::clone(&context);
            let gate_held = Arc::clone(&gate_held);
            let release_gate = Arc::clone(&release_gate);
            std::thread::spawn(move || {
                let _vault_gate = ctx.mutation_gate.lock().unwrap();
                gate_held.wait();
                release_gate.wait();
            })
        };
        gate_held.wait();

        let save_fut = {
            let ctx = Arc::clone(&context);
            run_recovery_mutation_with(
                sequencer,
                ctx,
                |c| c.as_ref(),
                StorageError::from,
                storage_refusal,
                move |c, gen| {
                    let root = c.root()?;
                    crate::recovery::save_recovery_from(
                        &root, gen, "note-1", "markdown", "Note.md", "draft v1", None, None,
                    )
                    .map_err(StorageError::from)
                },
            )
        };
        let saved = tokio::time::timeout(Duration::from_secs(5), save_fut)
            .await
            .expect("recovery draft must never wait for vault mutation queue or mutation_gate")
            .unwrap();
        assert_eq!(saved.content, "draft v1");

        // Rapid save -> delete on the recovery queue stay FIFO even when delete starts first.
        let save_v2 = {
            let ctx = Arc::clone(&context);
            let replaces = saved.content_hash.clone();
            run_recovery_mutation_with(
                sequencer,
                ctx,
                |c| c.as_ref(),
                StorageError::from,
                storage_refusal,
                move |c, gen| {
                    std::thread::sleep(Duration::from_millis(25));
                    let root = c.root()?;
                    crate::recovery::save_recovery_from(
                        &root,
                        gen,
                        "note-1",
                        "markdown",
                        "Note.md",
                        "draft v2",
                        Some(&replaces),
                        None,
                    )
                    .map_err(StorageError::from)
                },
            )
        };
        let delete_all = {
            let ctx = Arc::clone(&context);
            run_recovery_mutation_with(
                sequencer,
                ctx,
                |c| c.as_ref(),
                StorageError::from,
                storage_refusal,
                move |c, _gen| {
                    let root = c.root()?;
                    crate::recovery::delete_recovery(&root, "note-1", None)
                        .map_err(StorageError::from)
                },
            )
        };
        let h_del = tokio::spawn(delete_all);
        let h_save = tokio::spawn(save_v2);
        let (r_save, r_del) = tokio::join!(h_save, h_del);
        r_save.unwrap().unwrap();
        r_del.unwrap().unwrap();
        assert!(
            crate::recovery::read_recovery(&vault_a, "note-1", None)
                .unwrap()
                .is_none(),
            "delete must run after save_v2 in FIFO order"
        );

        release_gate.wait();
        holder.join().unwrap();
        drop(_vault_ticket);

        // Recovery ticket is visible to start_over (`has_pending`) and refuses after vault switch.
        let stale_recovery = run_recovery_mutation_with(
            sequencer,
            Arc::clone(&context),
            |c| c.as_ref(),
            StorageError::from,
            storage_refusal,
            move |c, gen| {
                let root = c.root()?;
                crate::recovery::save_recovery_from(
                    &root,
                    gen,
                    "stale",
                    "markdown",
                    "Stale.md",
                    "should not land",
                    None,
                    None,
                )
                .map_err(StorageError::from)
            },
        );
        assert!(
            sequencer.has_pending(),
            "start_over must observe pending recovery writes via has_pending()"
        );
        context
            .activate(vault_b.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();
        let err = stale_recovery.await.unwrap_err();
        assert_eq!(err.detail, "vaultGenerationConflict");
        assert!(crate::recovery::list_recovery(&vault_b).unwrap().is_empty());
    });

    assert!(!sequencer.has_pending());
    drop(context);
    let _ = fs::remove_dir_all(&vault_a);
    let _ = fs::remove_dir_all(&vault_b);
}

/// Start over lists the drafts and then deletes the vault's metadata. A draft written between the
/// two would be reported as saved and deleted with it.
#[test]
// The guards are held across the await on purpose: that is what start over does.
#[allow(clippy::await_holding_lock)]
fn start_over_holds_recovery_drafts_off_until_the_vault_is_closed() {
    let command = include_str!("start_over.rs");
    let hold = command
        .find("start_over::hold_recovery_writes(")
        .expect("start over must hold recovery writes");
    assert!(hold < command.find("check_vault_recovery_clear(").unwrap());

    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();
    let sequencer: &'static WriteSequencer = Box::leak(Box::new(WriteSequencer::new_for_test()));
    let vault = temp_vault("start-over-drafts");
    let context = Arc::new(VaultContext::new());
    context
        .activate(vault.to_str().unwrap(), |_| Ok(()), |_, _| ())
        .unwrap();

    // Repeated here: clippy on Windows does not take the function's allow into the async block.
    #[allow(clippy::await_holding_lock)]
    rt.block_on(async {
        let gate = crate::start_over::try_acquire_mutation_gate(&context).unwrap();
        let drafts = crate::start_over::hold_recovery_writes(&context);
        let (ran, started) = std::sync::mpsc::channel();
        let draft = tokio::spawn(run_recovery_mutation_with(
            sequencer,
            Arc::clone(&context),
            |c| c.as_ref(),
            StorageError::from,
            storage_refusal,
            move |_c, _gen| {
                ran.send(()).unwrap();
                Ok(())
            },
        ));
        assert!(
            started.recv_timeout(Duration::from_millis(300)).is_err(),
            "a draft was written while start over was about to delete the vault metadata"
        );
        context.close_under_gate(&gate);
        drop(drafts);
        let err = draft.await.unwrap().unwrap_err();
        assert_eq!(err.detail, "vaultGenerationConflict");
    });

    drop(context);
    let _ = fs::remove_dir_all(&vault);
}
