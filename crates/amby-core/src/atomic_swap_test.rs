use super::*;
use std::os::unix::fs::PermissionsExt;

fn make_vault(label: &str, history_enabled: bool) -> std::path::PathBuf {
    let dir = rename_test_dir(&format!("d32-{label}"));
    let dir = dir.canonicalize().unwrap();
    let amby = dir.join(".amby");
    fs::create_dir_all(&amby).unwrap();
    if !history_enabled {
        fs::write(
            amby.join("workspace.json"),
            r#"{"profile":{"id":"minimal"}}"#,
        )
        .unwrap();
    }
    dir
}

fn clear_hooks() {
    BEFORE_SWAP.with(|slot| *slot.borrow_mut() = None);
    BEFORE_ROLLBACK_SWAP.with(|slot| *slot.borrow_mut() = None);
    FORCE_SWAP_UNSUPPORTED.with(|slot| slot.set(None));
    FORCE_ROLLBACK_SWAP_ERROR.with(|slot| slot.set(None));
}

fn set_before_swap(path: &Path, hook: impl FnOnce() + 'static) {
    BEFORE_SWAP.with(|slot| *slot.borrow_mut() = Some((path.to_path_buf(), Box::new(hook))));
}

fn set_before_rollback_swap(path: &Path, hook: impl FnOnce() + 'static) {
    BEFORE_ROLLBACK_SWAP
        .with(|slot| *slot.borrow_mut() = Some((path.to_path_buf(), Box::new(hook))));
}

fn atomic_external_replace(path: &Path, bytes: &[u8]) {
    let tmp = path.parent().unwrap().join(".ext.tmp");
    fs::write(&tmp, bytes).unwrap();
    fs::rename(&tmp, path).unwrap();
}

fn temp_entries(dir: &Path) -> Vec<std::path::PathBuf> {
    fs::read_dir(dir)
        .unwrap()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.contains(".amby-tmp-"))
        })
        .collect()
}

fn external_snapshots(vault: &Path, note: &Path) -> Vec<Vec<u8>> {
    crate::history::list_snapshots(vault, note)
        .unwrap()
        .into_iter()
        .filter(|entry| entry.reason == "external-save")
        .map(|entry| crate::history::read_snapshot_bytes(vault, &entry.id).unwrap())
        .collect()
}

#[test]
fn cli_edit_reports_a_conflict_after_the_final_comparison() {
    use crate::note_edit::{Edit, EditKind};
    let vault = make_vault("cli-swap", true).canonicalize().unwrap();
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();
    let edit = Edit::prepare(&vault, "Note.md", None, EditKind::Append, "ours").unwrap();
    let target = note.clone();
    set_before_swap(&note, move || atomic_external_replace(&target, b"external"));
    assert_eq!(edit.commit(&vault, None, false), Err("revisionConflict"));
    assert_eq!(fs::read(&note).unwrap(), b"external");
    assert_eq!(
        external_snapshots(&vault, &note),
        vec![b"external".to_vec()]
    );
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn replace_bytes_preserves_external_save_between_check_and_swap_and_conflicts() {
    let vault = make_vault("external-rename", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();

    let target = note.clone();
    set_before_swap(&note, move || atomic_external_replace(&target, b"external"));
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();

    assert_eq!(result, Err(ReplaceError::Changed));
    assert_eq!(fs::read(&note).unwrap(), b"external");
    assert_eq!(
        external_snapshots(&vault, &note),
        vec![b"external".to_vec()]
    );
    assert!(temp_entries(&vault).is_empty());
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn replace_bytes_refuses_in_place_external_edit_between_check_and_swap() {
    let vault = make_vault("external-inplace", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();

    let target = note.clone();
    set_before_swap(&note, move || fs::write(&target, b"in-place-ext").unwrap());
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();

    assert_eq!(result, Err(ReplaceError::Changed));
    assert_eq!(fs::read(&note).unwrap(), b"in-place-ext");
    assert_eq!(
        external_snapshots(&vault, &note),
        vec![b"in-place-ext".to_vec()]
    );
    assert!(temp_entries(&vault).is_empty());
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn replace_bytes_same_length_and_empty_races_are_caught() {
    let vault = make_vault("same-len", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"aaaa").unwrap();

    let target = note.clone();
    set_before_swap(&note, move || atomic_external_replace(&target, b"bbbb"));
    let result = replace_bytes(&vault, &note, b"aaaa", b"ours");
    clear_hooks();
    assert_eq!(result, Err(ReplaceError::Changed));
    assert_eq!(fs::read(&note).unwrap(), b"bbbb");
    assert_eq!(external_snapshots(&vault, &note), vec![b"bbbb".to_vec()]);

    let empty = vault.join("Empty.md");
    fs::write(&empty, b"").unwrap();
    let target = empty.clone();
    set_before_swap(&empty, move || atomic_external_replace(&target, b"x"));
    let result = replace_bytes(&vault, &empty, b"", b"ours");
    clear_hooks();
    assert_eq!(result, Err(ReplaceError::Changed));
    assert_eq!(fs::read(&empty).unwrap(), b"x");
    assert_eq!(external_snapshots(&vault, &empty), vec![b"x".to_vec()]);
    assert!(temp_entries(&vault).is_empty());
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn replace_bytes_handles_delete_between_check_and_swap_without_recreating() {
    let vault = make_vault("delete-race", true);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();

    let target = note.clone();
    set_before_swap(&note, move || fs::remove_file(&target).unwrap());
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();

    assert_eq!(result, Err(ReplaceError::Changed));
    assert!(!note.exists());
    assert!(!vault.join(".amby/history").exists());
    assert!(temp_entries(&vault).is_empty());
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn replace_bytes_double_race_keeps_second_external_save_in_history_and_fails() {
    let vault = make_vault("double-race", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();

    let target1 = note.clone();
    let target2 = note.clone();
    set_before_swap(&note, move || atomic_external_replace(&target1, b"ext-1"));
    set_before_rollback_swap(&note, move || {
        assert_eq!(fs::read(&target2).unwrap(), b"ours");
        atomic_external_replace(&target2, b"ext-2");
    });
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();

    assert!(matches!(result, Err(ReplaceError::Failed(_))));
    assert_eq!(fs::read(&note).unwrap(), b"ext-1");
    assert_eq!(external_snapshots(&vault, &note), vec![b"ext-2".to_vec()]);
    assert!(temp_entries(&vault).is_empty());
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn rollback_keeps_a_second_external_save_equal_to_our_staged_bytes() {
    let vault = make_vault("same-content-rollback", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();
    let first = note.clone();
    let second = note.clone();
    set_before_swap(&note, move || atomic_external_replace(&first, b"outside"));
    set_before_rollback_swap(&note, move || atomic_external_replace(&second, b"ours"));
    assert!(replace_bytes(&vault, &note, b"expected", b"ours").is_err());
    assert_eq!(fs::read(&note).unwrap(), b"outside");
    assert_eq!(external_snapshots(&vault, &note), vec![b"ours".to_vec()]);
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn replace_bytes_double_race_keeps_temp_when_history_fails() {
    let vault = make_vault("double-race-history-fail", true);
    fs::create_dir_all(vault.join(".amby/history")).unwrap();
    fs::write(vault.join(".amby/history/manifest.json"), "{broken").unwrap();
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();

    let target1 = note.clone();
    let target2 = note.clone();
    set_before_swap(&note, move || atomic_external_replace(&target1, b"ext-1"));
    set_before_rollback_swap(&note, move || atomic_external_replace(&target2, b"ext-2"));
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();

    assert!(matches!(result, Err(ReplaceError::Failed(_))));
    assert_eq!(fs::read(&note).unwrap(), b"ext-1");
    let temps = temp_entries(&vault);
    assert_eq!(temps.len(), 1);
    assert_eq!(fs::read(&temps[0]).unwrap(), b"ext-2");
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn replace_bytes_rollback_failure_never_deletes_displaced_temp() {
    let vault = make_vault("rollback-fail", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();

    let target = note.clone();
    set_before_swap(&note, move || atomic_external_replace(&target, b"ext-1"));
    FORCE_ROLLBACK_SWAP_ERROR.with(|slot| slot.set(Some(libc::EIO)));
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();

    assert!(matches!(result, Err(ReplaceError::Failed(_))));
    let temps = temp_entries(&vault);
    assert_eq!(temps.len(), 1);
    assert_eq!(fs::read(&temps[0]).unwrap(), b"ext-1");
    assert_eq!(external_snapshots(&vault, &note), vec![b"ext-1".to_vec()]);
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn replace_bytes_rollback_non_regular_temp_is_never_deleted() {
    let vault = make_vault("rollback-dir", true);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();

    let target1 = note.clone();
    let target2 = note.clone();
    set_before_swap(&note, move || atomic_external_replace(&target1, b"ext-1"));
    set_before_rollback_swap(&note, move || {
        fs::remove_file(&target2).unwrap();
        fs::create_dir(&target2).unwrap();
        fs::write(target2.join("inside.txt"), b"keep-me").unwrap();
    });
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();

    assert!(matches!(result, Err(ReplaceError::Failed(_))));
    assert_eq!(fs::read(&note).unwrap(), b"ext-1");
    let temps = temp_entries(&vault);
    assert_eq!(temps.len(), 1);
    assert!(temps[0].is_dir());
    assert_eq!(fs::read(temps[0].join("inside.txt")).unwrap(), b"keep-me");
    assert!(!vault.join(".amby/history").exists());
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn replace_bytes_never_snapshots_service_hidden_non_md_or_special_files() {
    let vault = make_vault("filters", true);
    let cases = [
        ".amby/notes.md",
        ".hidden.md",
        ".hidden/note.md",
        "assets/note.md",
        "Assets/note.md",
        "data.json",
        "drawing.canvas",
    ];
    for rel in cases {
        let path = vault.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, b"expected").unwrap();
        let target = path.clone();
        set_before_swap(&path, move || atomic_external_replace(&target, b"ext"));
        let result = replace_bytes(&vault, &path, b"expected", b"ours");
        clear_hooks();
        assert_eq!(result, Err(ReplaceError::Changed), "{rel}");
        assert_eq!(fs::read(&path).unwrap(), b"ext", "{rel}");
        assert!(temp_entries(path.parent().unwrap()).is_empty(), "{rel}");
    }

    // Race replacing a regular note with a directory.
    let dir_note = vault.join("DirRace.md");
    fs::write(&dir_note, b"expected").unwrap();
    let target = dir_note.clone();
    set_before_swap(&dir_note, move || {
        fs::remove_file(&target).unwrap();
        fs::create_dir(&target).unwrap();
        fs::write(target.join("child.txt"), b"dir-data").unwrap();
    });
    let result = replace_bytes(&vault, &dir_note, b"expected", b"ours");
    clear_hooks();
    assert_eq!(result, Err(ReplaceError::Changed));
    assert!(dir_note.is_dir());
    assert_eq!(fs::read(dir_note.join("child.txt")).unwrap(), b"dir-data");

    // Race replacing a regular note with a symlink.
    let outside = vault.join("outside.txt");
    fs::write(&outside, b"outside").unwrap();
    let sym_note = vault.join("SymRace.md");
    fs::write(&sym_note, b"expected").unwrap();
    let target = sym_note.clone();
    let link_dest = outside.clone();
    set_before_swap(&sym_note, move || {
        fs::remove_file(&target).unwrap();
        std::os::unix::fs::symlink(link_dest, &target).unwrap();
    });
    let result = replace_bytes(&vault, &sym_note, b"expected", b"ours");
    clear_hooks();
    assert_eq!(result, Err(ReplaceError::Changed));
    assert!(fs::symlink_metadata(&sym_note)
        .unwrap()
        .file_type()
        .is_symlink());
    assert_eq!(fs::read(&outside).unwrap(), b"outside");

    // Race replacing a regular note with a FIFO (must not block).
    let fifo_note = vault.join("FifoRace.md");
    fs::write(&fifo_note, b"expected").unwrap();
    let target = fifo_note.clone();
    set_before_swap(&fifo_note, move || {
        fs::remove_file(&target).unwrap();
        let c = c_path(&target).unwrap();
        // SAFETY: c is a valid NUL-terminated path.
        assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o600) }, 0);
    });
    let result = replace_bytes(&vault, &fifo_note, b"expected", b"ours");
    clear_hooks();
    assert_eq!(result, Err(ReplaceError::Changed));
    assert!(!fs::symlink_metadata(&fifo_note).unwrap().is_file());

    assert!(!vault.join(".amby/history").exists());
    assert!(temp_entries(&vault).is_empty());
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn replace_bytes_keeps_existing_behavior_for_existing_symlink() {
    let vault = make_vault("existing-symlink", true);
    let real = vault.join("real.md");
    let link = vault.join("link.md");
    fs::write(&real, b"expected").unwrap();
    std::os::unix::fs::symlink(&real, &link).unwrap();

    replace_bytes(&vault, &link, b"expected", b"ours").unwrap();
    assert!(!fs::symlink_metadata(&link)
        .unwrap()
        .file_type()
        .is_symlink());
    assert_eq!(fs::read(&link).unwrap(), b"ours");
    assert_eq!(fs::read(&real).unwrap(), b"expected");
    assert!(!vault.join(".amby/history").exists());
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn replace_bytes_falls_back_when_swap_is_unsupported() {
    let vault = make_vault("unsupported-swap", true);
    for code in [libc::ENOTSUP, libc::EOPNOTSUPP, libc::EINVAL, libc::ENOSYS] {
        let note = vault.join(format!("Note-{code}.md"));
        fs::write(&note, b"expected").unwrap();

        FORCE_SWAP_UNSUPPORTED.with(|slot| slot.set(Some(code)));
        replace_bytes(&vault, &note, b"expected", b"updated").unwrap();
        let mismatch = replace_bytes(&vault, &note, b"expected", b"stale");
        clear_hooks();

        assert_eq!(mismatch, Err(ReplaceError::Changed));
        assert_eq!(fs::read(&note).unwrap(), b"updated");
    }
    assert!(temp_entries(&vault).is_empty());
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn replace_bytes_normal_save_preserves_mode_and_ignores_broken_history() {
    let vault = make_vault("normal", true);
    fs::create_dir_all(vault.join(".amby/history")).unwrap();
    fs::write(vault.join(".amby/history/manifest.json"), "{broken").unwrap();
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();
    fs::set_permissions(&note, fs::Permissions::from_mode(0o600)).unwrap();

    replace_bytes(&vault, &note, b"expected", b"updated").unwrap();
    assert_eq!(fs::read(&note).unwrap(), b"updated");
    let mode = fs::metadata(&note).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode, 0o600);
    assert!(temp_entries(&vault).is_empty());
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn replace_unchanged_protects_external_save_and_keeps_double_race_temp() {
    let vault = make_vault("unchanged", true);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();

    let target = note.clone();
    set_before_swap(&note, move || atomic_external_replace(&target, b"ext-1"));
    let result = replace_unchanged(&note, b"expected", b"ours");
    clear_hooks();
    assert_eq!(result, Err(ReplaceError::Changed));
    assert_eq!(fs::read(&note).unwrap(), b"ext-1");
    assert!(temp_entries(&vault).is_empty());

    fs::write(&note, b"expected").unwrap();
    let target1 = note.clone();
    let target2 = note.clone();
    set_before_swap(&note, move || atomic_external_replace(&target1, b"ext-1"));
    set_before_rollback_swap(&note, move || atomic_external_replace(&target2, b"ext-2"));
    let result = replace_unchanged(&note, b"expected", b"ours");
    clear_hooks();
    assert!(matches!(result, Err(ReplaceError::Failed(_))));
    assert_eq!(fs::read(&note).unwrap(), b"ext-1");
    let temps = temp_entries(&vault);
    assert_eq!(temps.len(), 1);
    assert_eq!(fs::read(&temps[0]).unwrap(), b"ext-2");
    assert!(!vault.join(".amby/history").exists());
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn replace_bytes_race_stress_never_loses_external_saves() {
    let vault = make_vault("stress", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"seed\n").unwrap();

    let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let stop_writer = stop.clone();
    let writer_note = note.clone();
    let writer = std::thread::spawn(move || {
        let mut marks = Vec::new();
        let tmp = writer_note.parent().unwrap().join(".ext-stress.tmp");
        let mut n = 0usize;
        while !stop_writer.load(std::sync::atomic::Ordering::Relaxed) {
            n += 1;
            let mark = format!("ext-{n};");
            let mut bytes = fs::read(&writer_note).unwrap_or_default();
            bytes.extend_from_slice(mark.as_bytes());
            bytes.push(b'\n');
            fs::write(&tmp, &bytes).unwrap();
            fs::rename(&tmp, &writer_note).unwrap();
            marks.push(mark);
            std::thread::yield_now();
        }
        marks
    });

    for i in 0..80 {
        let expected = fs::read(&note).unwrap();
        let mut replacement = expected.clone();
        replacement.extend_from_slice(format!("amby-{i}\n").as_bytes());
        let _ = replace_bytes(&vault, &note, &expected, &replacement);
    }
    stop.store(true, std::sync::atomic::Ordering::Relaxed);
    let marks = writer.join().unwrap();
    assert!(!marks.is_empty());

    let mut corpus = fs::read(&note).unwrap();
    for temp in temp_entries(&vault) {
        corpus.push(0);
        corpus.extend_from_slice(&fs::read(temp).unwrap());
    }
    if vault.join(".amby/history").exists() {
        for snap in external_snapshots(&vault, &note) {
            corpus.push(0);
            corpus.extend_from_slice(&snap);
        }
    }
    for mark in &marks {
        assert!(
            corpus
                .windows(mark.len())
                .any(|window| window == mark.as_bytes()),
            "lost external save mark {mark}"
        );
    }
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn recovery_does_not_move_an_old_external_file_during_rollback() {
    let vault = make_vault("recover-during-swap", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();
    let target = note.clone();
    set_before_swap(&note, move || {
        atomic_external_replace(&target, b"external");
        fs::File::open(&target)
            .unwrap()
            .set_modified(std::time::UNIX_EPOCH)
            .unwrap();
    });
    let root = vault.clone();
    set_before_rollback_swap(&note, move || {
        assert!(crate::staging_recovery::recover_stale_staging(&root).is_empty());
    });
    assert_eq!(
        replace_bytes(&vault, &note, b"expected", b"ours"),
        Err(ReplaceError::Changed)
    );
    assert_eq!(fs::read(&note).unwrap(), b"external");
    fs::remove_dir_all(vault).unwrap();
}
