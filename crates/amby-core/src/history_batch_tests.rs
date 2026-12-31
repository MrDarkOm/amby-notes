use super::*;
use crate::index::{apply_planned_wiki_rewrites_recorded, PlannedWikiRewrite};

struct Vault(PathBuf);

impl Vault {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("amby-history-batch-{}", Ulid::generate()));
        fs::create_dir_all(&path).unwrap();
        Self(path.canonicalize().unwrap())
    }

    fn note(&self, index: usize) -> PathBuf {
        let folder = self.0.join(format!("f{index}"));
        fs::create_dir_all(&folder).unwrap();
        let path = folder.join("note.md");
        fs::write(&path, before(index)).unwrap();
        path
    }
}

impl Drop for Vault {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn before(index: usize) -> String {
    format!("\u{feff}# Note {index}\r\n\r\nSee [[Old]].\r\n")
}

fn after(index: usize) -> String {
    format!("\u{feff}# Note {index}\r\n\r\nSee [[New]].\r\n")
}

fn plan(paths: &[PathBuf]) -> Vec<PlannedWikiRewrite> {
    paths
        .iter()
        .map(|path| PlannedWikiRewrite {
            source_path: path.clone(),
            replacements: vec![("Old".into(), "New".into())],
            literal_replacements: Vec::new(),
        })
        .collect()
}

#[test]
#[ignore = "timing; run with --profile scale --ignored --nocapture"]
fn time_link_rewrite_of_a_thousand_notes() {
    let vault = Vault::new();
    let paths = (0..1_000)
        .map(|index| vault.note(index))
        .collect::<Vec<_>>();
    let plan = plan(&paths);
    let started = std::time::Instant::now();
    let rewritten = apply_planned_wiki_rewrites_recorded(&vault.0, &plan).unwrap();
    let elapsed = started.elapsed();
    assert_eq!(rewritten.len(), 1_000);
    println!(
        "rewrote 1000 notes in {:.2} s = {:.2} ms per note",
        elapsed.as_secs_f64(),
        elapsed.as_secs_f64()
    );

    // The two durable writes a rewritten note still costs, timed apart on the same files.
    let started = std::time::Instant::now();
    snapshot_batch_before_write(&vault.0, &items(&paths, b"next"), LINK_REFACTOR_REASON).unwrap();
    let snapshots = started.elapsed().as_secs_f64();
    let started = std::time::Instant::now();
    for path in &paths {
        frontmatter::atomic_write_bytes(path, b"next").unwrap();
    }
    let writes = started.elapsed().as_secs_f64();
    println!("snapshot batch {snapshots:.2} ms per note, note writes {writes:.2} ms per note");
}

fn read(path: &Path) -> String {
    fs::read_to_string(path).unwrap()
}

fn manifest(vault: &Path) -> Vec<SnapshotMetadata> {
    load_manifest(&history_root(vault)).unwrap().snapshots
}

type Version = (u8, String, String, u64, Option<String>, Vec<u8>);

/// Everything about a version that does not depend on when it was taken.
fn versions(vault: &Path) -> Vec<Version> {
    manifest(vault)
        .into_iter()
        .map(|entry| {
            let bytes = read_snapshot_bytes(vault, &entry.id).unwrap();
            (
                entry.version,
                entry.source_path,
                entry.reason,
                entry.size_bytes,
                entry.content_hash,
                bytes,
            )
        })
        .collect()
}

fn files_with_extension(vault: &Path, extension: &str) -> usize {
    fs::read_dir(history_root(vault))
        .unwrap()
        .flatten()
        .filter(|entry| entry.path().extension().is_some_and(|e| e == extension))
        .count()
}

fn items<'a>(paths: &'a [PathBuf], replacement: &'a [u8]) -> Vec<(&'a Path, &'a [u8])> {
    paths
        .iter()
        .map(|path| (path.as_path(), replacement))
        .collect()
}

fn disable_history(vault: &Path) {
    fs::create_dir_all(vault.join(".amby")).unwrap();
    fs::write(
        vault.join(".amby/workspace.json"),
        r#"{"history":{"enabled":false}}"#,
    )
    .unwrap();
}

#[test]
fn a_batch_records_the_same_versions_as_single_snapshots_with_one_manifest_write() {
    let single = Vault::new();
    let batch = Vault::new();
    let single_paths = (0..5).map(|i| single.note(i)).collect::<Vec<_>>();
    let batch_paths = (0..5).map(|i| batch.note(i)).collect::<Vec<_>>();
    for path in &single_paths {
        snapshot_before_write(&single.0, path, b"next", LINK_REFACTOR_REASON).unwrap();
    }

    MANIFEST_WRITES.with(|count| count.set(0));
    let taken = snapshot_batch_before_write(
        &batch.0,
        &items(&batch_paths, b"next"),
        LINK_REFACTOR_REASON,
    )
    .unwrap();

    // One write creates the empty manifest of a vault without history, one publishes the batch.
    assert_eq!(MANIFEST_WRITES.with(|count| count.get()), 2);
    assert_eq!(versions(&batch.0), versions(&single.0));
    for (index, snapshot) in taken.iter().enumerate() {
        let snapshot = snapshot.as_ref().unwrap();
        assert_eq!(snapshot.bytes, before(index).as_bytes());
        assert_eq!(
            read_snapshot_bytes(&batch.0, &snapshot.id).unwrap(),
            snapshot.bytes
        );
    }
    assert!(!batch_journal_path(&history_root(&batch.0)).exists());
}

#[test]
fn a_batch_skips_coalesces_and_honors_the_history_switch() {
    let vault = Vault::new();
    let note = vault.note(0);
    let missing = vault.0.join("missing.md");
    let same = before(0);

    let skipped = snapshot_batch_before_write(
        &vault.0,
        &[(&note, same.as_bytes()), (&missing, b"x")],
        "note-save",
    )
    .unwrap();
    assert!(skipped.iter().all(Option::is_none));
    assert!(!history_root(&vault.0).exists());

    let twice = snapshot_batch_before_write(&vault.0, &[(&note, b"a"), (&note, b"b")], "note-save")
        .unwrap();
    assert!(twice[0].is_some() && twice[1].is_none());

    disable_history(&vault.0);
    let off = snapshot_batch_before_write(&vault.0, &[(&note, b"c")], "edit").unwrap();
    assert!(off[0].is_none());
    let kept =
        snapshot_batch_before_write(&vault.0, &[(&note, b"c")], LINK_REFACTOR_REASON).unwrap();
    assert!(kept[0].is_some());
}

#[test]
fn a_batch_prunes_like_single_snapshots() {
    let vault = Vault::new();
    fs::create_dir_all(vault.0.join(".amby")).unwrap();
    fs::write(
        vault.0.join(".amby/workspace.json"),
        r#"{"moduleSettings":{"history":{"autoPrune":true,"maxCopies":2}}}"#,
    )
    .unwrap();
    let paths = [vault.note(0), vault.note(1)];
    for next in [b"v1", b"v2", b"v3"] {
        snapshot_batch_before_write(&vault.0, &items(&paths, next), "edit").unwrap();
        for path in &paths {
            fs::write(path, next).unwrap();
        }
    }
    for path in &paths {
        assert_eq!(list_snapshots(&vault.0, path).unwrap().len(), 2);
    }
    assert_eq!(files_with_extension(&vault.0, "snapshot"), 4);
}

#[test]
fn a_failed_manifest_write_leaves_no_batch_data_and_no_note_rewritten() {
    let vault = Vault::new();
    let paths = (0..3).map(|i| vault.note(i)).collect::<Vec<_>>();
    snapshot_before_write(&vault.0, &paths[0], b"older", "edit").unwrap();

    FAIL_MANIFEST_WRITE.with(|fail| fail.set(true));
    let result = apply_planned_wiki_rewrites_recorded(&vault.0, &plan(&paths));
    FAIL_MANIFEST_WRITE.with(|fail| fail.set(false));

    assert!(result.is_err());
    for (index, path) in paths.iter().enumerate() {
        assert_eq!(read(path), before(index));
    }
    assert_eq!(manifest(&vault.0).len(), 1);
    assert_eq!(files_with_extension(&vault.0, "snapshot"), 1);
    assert!(!batch_journal_path(&history_root(&vault.0)).exists());
}

/// The state a crash leaves: journal and data of a batch, with or without the manifest entries.
fn interrupted_batch(committed: bool) {
    let vault = Vault::new();
    let paths = (0..3).map(|i| vault.note(i)).collect::<Vec<_>>();
    snapshot_before_write(&vault.0, &paths[0], b"older", "edit").unwrap();
    let root = history_root(&vault.0);
    let older = fs::read(manifest_path(&root)).unwrap();
    let taken =
        snapshot_batch_before_write(&vault.0, &items(&paths, b"next"), LINK_REFACTOR_REASON)
            .unwrap();
    let snapshots = manifest(&vault.0).split_off(1);
    frontmatter::atomic_write_bytes(
        &batch_journal_path(&root),
        &serde_json::to_vec_pretty(&SnapshotBatchJournal {
            version: HISTORY_FORMAT_VERSION,
            snapshots,
        })
        .unwrap(),
    )
    .unwrap();
    if committed {
        // Some notes were already rewritten.
        fs::write(&paths[0], after(0)).unwrap();
    } else {
        fs::write(manifest_path(&root), older).unwrap();
    }

    let expected = if committed { 4 } else { 1 };
    assert_eq!(manifest(&vault.0).len(), expected);
    assert_eq!(files_with_extension(&vault.0, "snapshot"), expected);
    assert!(!batch_journal_path(&root).exists());
    if committed {
        for (index, snapshot) in taken.into_iter().enumerate() {
            assert_eq!(
                read_snapshot_bytes(&vault.0, &snapshot.unwrap().id).unwrap(),
                before(index).as_bytes()
            );
        }
    }
}

#[test]
fn a_crash_before_the_manifest_write_removes_the_batch_data() {
    interrupted_batch(false);
}

#[test]
fn a_crash_after_the_manifest_write_keeps_every_version() {
    interrupted_batch(true);
}

#[cfg(unix)]
#[test]
fn a_failed_note_write_puts_earlier_notes_back_and_leaves_later_ones() {
    use std::os::unix::fs::PermissionsExt;
    let vault = Vault::new();
    let paths = (0..3).map(|i| vault.note(i)).collect::<Vec<_>>();
    let locked = paths[1].parent().unwrap();
    fs::set_permissions(locked, fs::Permissions::from_mode(0o500)).unwrap();

    let result = apply_planned_wiki_rewrites_recorded(&vault.0, &plan(&paths));
    fs::set_permissions(locked, fs::Permissions::from_mode(0o700)).unwrap();

    assert!(result.is_err());
    for (index, path) in paths.iter().enumerate() {
        assert_eq!(read(path), before(index));
    }
    // Every planned note was versioned before the first write; the extra versions stay.
    assert_eq!(manifest(&vault.0).len(), 3);
}

#[test]
fn a_rewrite_keeps_versions_with_history_switched_off() {
    let vault = Vault::new();
    disable_history(&vault.0);
    let paths = (0..3).map(|i| vault.note(i)).collect::<Vec<_>>();

    let rewritten = apply_planned_wiki_rewrites_recorded(&vault.0, &plan(&paths)).unwrap();

    assert_eq!(rewritten.len(), 3);
    for (index, note) in rewritten.iter().enumerate() {
        assert_eq!(read(&note.path), after(index));
        assert_eq!(
            read_snapshot_bytes(&vault.0, &note.snapshot_id).unwrap(),
            before(index).as_bytes()
        );
    }
}

/// The versions of a batch are taken before the first write, so a note that changed since (here by
/// an earlier entry of the same plan, in life by another program) is versioned again.
#[test]
fn a_note_that_changed_after_the_batch_snapshot_is_versioned_again() {
    let vault = Vault::new();
    let path = vault.note(0);
    let both = |text: &str| format!("{text}And [[Second]].\r\n");
    fs::write(&path, both(&before(0))).unwrap();
    let mut twice = plan(&[path.clone(), path.clone()]);
    twice[1].replacements = vec![("Second".into(), "Other".into())];

    let rewritten = apply_planned_wiki_rewrites_recorded(&vault.0, &twice).unwrap();

    assert_eq!(
        read_snapshot_bytes(&vault.0, &rewritten[1].snapshot_id).unwrap(),
        both(&after(0)).as_bytes()
    );
    // The second entry works on what the first one wrote and does not undo it.
    assert_eq!(read(&path), both(&after(0)).replace("Second", "Other"));
}

/// Another writer changes the last note while the first ones are rewritten: its text stays and the
/// links in it are rewritten too.
#[test]
fn a_rewrite_keeps_what_was_added_to_a_note_meanwhile() {
    let vault = Vault::new();
    let paths = (0..60).map(|i| vault.note(i)).collect::<Vec<_>>();
    let (first, last) = (&paths[0], &paths[59]);
    let done = std::sync::atomic::AtomicBool::new(false);
    let rewritten = std::thread::scope(|scope| {
        scope.spawn(|| {
            while !done.load(std::sync::atomic::Ordering::Relaxed)
                && !read(first).contains("[[New]]")
            {
                std::thread::yield_now();
            }
            let mut text = read(last);
            text.push_str("ADDED [[Old]]\r\n");
            fs::write(last, text).unwrap();
        });
        let result = apply_planned_wiki_rewrites_recorded(&vault.0, &plan(&paths));
        done.store(true, std::sync::atomic::Ordering::Relaxed);
        result
    })
    .unwrap();
    let text = read(last);
    assert!(text.contains("ADDED"), "{text}");
    assert!(text.contains("See [[New]]"), "{text}");
    assert_eq!(rewritten.len(), 60);
}

#[test]
fn pruning_at_capacity_has_a_constant_manifest_write_count() {
    let vault = Vault::new();
    let paths = (0..100).map(|i| vault.note(i)).collect::<Vec<_>>();
    let inputs = items(&paths, b"next");
    for _ in 0..2 {
        snapshot_batch_before_write(&vault.0, &inputs, LINK_REFACTOR_REASON).unwrap();
    }
    fs::write(
        vault.0.join(".amby/workspace.json"),
        r#"{"moduleSettings":{"history":{"autoPrune":true,"maxCopies":1}}}"#,
    )
    .unwrap();
    MANIFEST_WRITES.with(|count| count.set(0));
    let started = std::time::Instant::now();
    let taken = snapshot_batch_before_write(&vault.0, &inputs, LINK_REFACTOR_REASON).unwrap();
    let writes = MANIFEST_WRITES.with(|count| count.get());
    eprintln!(
        "100 capped notes: {writes} manifest writes in {:?}",
        started.elapsed()
    );
    let retained = manifest(&vault.0);
    assert_eq!(retained.len(), 200);
    assert_eq!(files_with_extension(&vault.0, "snapshot"), 200);
    for snapshot in taken.into_iter().flatten() {
        assert!(retained.iter().any(|entry| entry.id == snapshot.id));
    }
    assert!(writes <= 2, "{writes} manifest writes");
}

#[test]
fn a_failed_retention_publish_keeps_all_snapshot_bytes_on_reopen() {
    let vault = Vault::new();
    let paths = [vault.note(0), vault.note(1)];
    snapshot_batch_before_write(&vault.0, &items(&paths, b"next"), "edit").unwrap();
    let root = history_root(&vault.0);
    let current = load_manifest(&root).unwrap();
    FAIL_MANIFEST_WRITE.with(|fail| fail.set(true));
    let result = prune_versions(&root, &current, current.snapshots.clone());
    FAIL_MANIFEST_WRITE.with(|fail| fail.set(false));
    assert!(result.is_err());
    assert!(batch_journal_path(&root).is_file());
    assert_eq!(manifest(&vault.0).len(), 2);
    assert!(!batch_journal_path(&root).exists());
    for (index, snapshot) in current.snapshots.iter().enumerate() {
        assert_eq!(
            read_snapshot_bytes(&vault.0, &snapshot.id).unwrap(),
            before(index).as_bytes()
        );
    }
}

#[test]
fn reopening_completes_only_the_committed_removals_after_partial_cleanup() {
    let vault = Vault::new();
    let paths = [vault.note(0), vault.note(1), vault.note(2)];
    snapshot_batch_before_write(&vault.0, &items(&paths, b"next"), "edit").unwrap();
    let root = history_root(&vault.0);
    let mut next = load_manifest(&root).unwrap();
    let removed = next.snapshots.split_off(1);
    let journal = SnapshotBatchJournal {
        version: HISTORY_FORMAT_VERSION,
        snapshots: removed,
    };
    frontmatter::atomic_write_bytes(
        &batch_journal_path(&root),
        &serde_json::to_vec(&journal).unwrap(),
    )
    .unwrap();
    write_manifest(&root, &next).unwrap();
    fs::remove_file(snapshot_data_path(&root, &journal.snapshots[0].id)).unwrap();
    for _ in 0..2 {
        assert_eq!(manifest(&vault.0).len(), 1);
        assert_eq!(
            read_snapshot_bytes(&vault.0, &next.snapshots[0].id).unwrap(),
            before(0).as_bytes()
        );
        assert_eq!(files_with_extension(&vault.0, "snapshot"), 1);
        assert!(!batch_journal_path(&root).exists());
    }
}

#[test]
fn missing_snapshot_keeps_its_record_without_blocking_other_removals() {
    let vault = Vault::new();
    let paths = [vault.note(0), vault.note(1)];
    snapshot_batch_before_write(&vault.0, &items(&paths, b"next"), "edit").unwrap();
    let root = history_root(&vault.0);
    let current = load_manifest(&root).unwrap();
    let missing = &current.snapshots[0].id;
    fs::remove_file(snapshot_data_path(&root, missing)).unwrap();
    prune_versions(&root, &current, current.snapshots.clone()).unwrap();
    let remaining = load_manifest(&root).unwrap();
    assert_eq!(remaining.snapshots.len(), 1);
    assert_eq!(&remaining.snapshots[0].id, missing);
    assert!(!snapshot_data_path(&root, &current.snapshots[1].id).exists());
    assert!(!batch_journal_path(&root).exists());
}

#[test]
fn assigning_ids_batches_versions_and_preserves_every_original() {
    let vault = Vault::new();
    let paths = (0..65).map(|i| vault.note(i)).collect::<Vec<_>>();
    let conn = crate::index::open_connection(&vault.0).unwrap();
    MANIFEST_WRITES.with(|count| count.set(0));
    let report = crate::index::sync_vault(&conn, &vault.0).unwrap();
    assert_eq!(report.inserted, paths.len());
    // An empty manifest, then two bounded publications.
    assert_eq!(MANIFEST_WRITES.with(|count| count.get()), 3);
    for (index, path) in paths.iter().enumerate() {
        let versions = list_snapshots(&vault.0, path).unwrap();
        assert_eq!(versions.len(), 1);
        assert_eq!(versions[0].reason, "id-assignment");
        assert_eq!(
            read_snapshot_bytes(&vault.0, &versions[0].id).unwrap(),
            before(index).as_bytes()
        );
        let id = &report.path_to_id[path.to_str().unwrap()];
        assert_eq!(
            read(path),
            crate::frontmatter::body_with_id(&before(index), id).unwrap()
        );
    }
    assert_eq!(
        crate::index::sync_vault(&conn, &vault.0).unwrap().updated,
        0
    );
    assert_eq!(manifest(&vault.0).len(), paths.len());
}

#[test]
fn failed_identity_snapshot_publication_leaves_the_batch_untouched() {
    let vault = Vault::new();
    let paths = (0..3).map(|i| vault.note(i)).collect::<Vec<_>>();
    let conn = crate::index::open_connection(&vault.0).unwrap();
    snapshot_before_write(&vault.0, &paths[0], b"older", "edit").unwrap();
    FAIL_MANIFEST_WRITE.with(|fail| fail.set(true));
    let result = crate::index::sync_vault(&conn, &vault.0);
    FAIL_MANIFEST_WRITE.with(|fail| fail.set(false));
    assert!(result.is_err());
    for (index, path) in paths.iter().enumerate() {
        assert_eq!(read(path), before(index));
    }
    assert_eq!(manifest(&vault.0).len(), 1);
    assert_eq!(files_with_extension(&vault.0, "snapshot"), 1);
    assert!(!batch_journal_path(&history_root(&vault.0)).exists());
    assert_eq!(
        crate::index::sync_vault(&conn, &vault.0).unwrap().inserted,
        3
    );
}

#[test]
fn a_long_history_lists_newest_first_and_a_missing_version_does_not_touch_the_note() {
    let vault = Vault::new();
    let note = vault.note(0);
    let ids = (0..120)
        .map(|index| {
            let text = format!("version {index}");
            fs::write(&note, &text).unwrap();
            snapshot_before_write(&vault.0, &note, b"next", &format!("manual-{index}"))
                .unwrap()
                .unwrap()
        })
        .collect::<Vec<_>>();
    let listed = list_snapshots(&vault.0, &note).unwrap();
    assert!(!listed.is_empty());
    assert!(listed
        .windows(2)
        .all(|pair| pair[0].created_at_ms >= pair[1].created_at_ms));

    let current = read(&note);
    let last = ids.last().unwrap();
    fs::remove_file(snapshot_data_path(&history_root(&vault.0), last)).unwrap();
    assert!(restore_snapshot(&vault.0, last).is_err());
    assert_eq!(read(&note), current);
    assert_eq!(
        list_snapshots(&vault.0, &note).unwrap().len(),
        listed.len(),
        "the record of the missing version stays"
    );
    let older = listed.iter().find(|entry| &entry.id != last).unwrap();
    restore_snapshot(&vault.0, &older.id).unwrap();
    assert_ne!(read(&note), current);
}
