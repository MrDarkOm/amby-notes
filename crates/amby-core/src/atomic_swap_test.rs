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
    #[cfg(target_os = "macos")]
    {
        BEFORE_PLAIN_OPEN.with(|slot| *slot.borrow_mut() = None);
        BEFORE_PLAIN_RENAME.with(|slot| *slot.borrow_mut() = None);
        AFTER_PLAIN_RENAME.with(|slot| *slot.borrow_mut() = None);
        BEFORE_HELD_CLOSE.with(|slot| *slot.borrow_mut() = None);
        BEFORE_PLAIN_ROLLBACK.with(|slot| *slot.borrow_mut() = None);
        FORCE_NO_EXCHANGE.with(|slot| slot.set(false));
    }
}

#[cfg(target_os = "macos")]
fn set_before_plain_open(path: &Path, hook: impl FnOnce() + 'static) {
    BEFORE_PLAIN_OPEN.with(|slot| *slot.borrow_mut() = Some((path.to_path_buf(), Box::new(hook))));
}

#[cfg(target_os = "macos")]
fn set_before_plain_rename(path: &Path, hook: impl FnOnce() + 'static) {
    BEFORE_PLAIN_RENAME
        .with(|slot| *slot.borrow_mut() = Some((path.to_path_buf(), Box::new(hook))));
}

#[cfg(target_os = "macos")]
fn set_after_plain_rename(path: &Path, hook: impl FnOnce() + 'static) {
    AFTER_PLAIN_RENAME.with(|slot| *slot.borrow_mut() = Some((path.to_path_buf(), Box::new(hook))));
}

#[cfg(target_os = "macos")]
fn set_before_held_close(path: &Path, hook: impl FnOnce() + 'static) {
    BEFORE_HELD_CLOSE.with(|slot| *slot.borrow_mut() = Some((path.to_path_buf(), Box::new(hook))));
}

#[cfg(target_os = "macos")]
fn set_before_plain_rollback(path: &Path, hook: impl FnOnce() + 'static) {
    BEFORE_PLAIN_ROLLBACK
        .with(|slot| *slot.borrow_mut() = Some((path.to_path_buf(), Box::new(hook))));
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
    before_swapping(&note, move || atomic_external_replace(&target, b"external"));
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
    before_swapping(&note, move || atomic_external_replace(&target, b"external"));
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
    before_swapping(&note, move || fs::write(&target, b"in-place-ext").unwrap());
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
    before_swapping(&note, move || atomic_external_replace(&target, b"bbbb"));
    let result = replace_bytes(&vault, &note, b"aaaa", b"ours");
    clear_hooks();
    assert_eq!(result, Err(ReplaceError::Changed));
    assert_eq!(fs::read(&note).unwrap(), b"bbbb");
    assert_eq!(external_snapshots(&vault, &note), vec![b"bbbb".to_vec()]);

    let empty = vault.join("Empty.md");
    fs::write(&empty, b"").unwrap();
    let target = empty.clone();
    before_swapping(&empty, move || atomic_external_replace(&target, b"x"));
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
    before_swapping(&note, move || fs::remove_file(&target).unwrap());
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
    before_swapping(&note, move || atomic_external_replace(&target1, b"ext-1"));
    set_before_rollback_swap(&note, move || {
        assert_eq!(fs::read(&target2).unwrap(), b"ours");
        atomic_external_replace(&target2, b"ext-2");
    });
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();

    assert!(matches!(result, Err(ReplaceError::Failed(_))));
    assert_eq!(fs::read(&note).unwrap(), b"ext-1");
    let mut kept = external_snapshots(&vault, &note);
    kept.sort();
    assert_eq!(kept, vec![b"ext-1".to_vec(), b"ext-2".to_vec()]);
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
    before_swapping(&note, move || atomic_external_replace(&first, b"outside"));
    set_before_rollback_swap(&note, move || atomic_external_replace(&second, b"ours"));
    assert!(replace_bytes(&vault, &note, b"expected", b"ours").is_err());
    assert_eq!(fs::read(&note).unwrap(), b"outside");
    let mut kept = external_snapshots(&vault, &note);
    kept.sort();
    assert_eq!(kept, vec![b"ours".to_vec(), b"outside".to_vec()]);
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
    before_swapping(&note, move || atomic_external_replace(&target1, b"ext-1"));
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
    before_swapping(&note, move || atomic_external_replace(&target, b"ext-1"));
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
    before_swapping(&note, move || atomic_external_replace(&target1, b"ext-1"));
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
        before_swapping(&path, move || atomic_external_replace(&target, b"ext"));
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
    before_swapping(&dir_note, move || {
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
    before_swapping(&sym_note, move || {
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
    before_swapping(&fifo_note, move || {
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
    before_swapping(&note, move || atomic_external_replace(&target, b"ext-1"));
    let result = replace_unchanged(&note, b"expected", b"ours");
    clear_hooks();
    assert_eq!(result, Err(ReplaceError::Changed));
    assert_eq!(fs::read(&note).unwrap(), b"ext-1");
    assert!(temp_entries(&vault).is_empty());

    fs::write(&note, b"expected").unwrap();
    let target1 = note.clone();
    let target2 = note.clone();
    before_swapping(&note, move || atomic_external_replace(&target1, b"ext-1"));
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
fn two_saves_around_one_swap_are_both_kept_in_history() {
    let vault = make_vault("double-history", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();
    let first = note.clone();
    let second = note.clone();
    before_swapping(&note, move || atomic_external_replace(&first, b"ext-1"));
    set_before_rollback_swap(&note, move || atomic_external_replace(&second, b"ext-2"));
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();
    assert!(result.is_err());
    assert_eq!(fs::read(&note).unwrap(), b"ext-1");
    // The first save is back in place, and a program that read "ours" in between may save over it.
    let kept = external_snapshots(&vault, &note);
    assert!(
        kept.contains(&b"ext-1".to_vec()),
        "the first save has no copy"
    );
    assert!(
        kept.contains(&b"ext-2".to_vec()),
        "the second save has no copy"
    );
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
    before_swapping(&note, move || {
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

#[cfg(target_os = "macos")]
#[test]
fn fallback_preserves_external_rename_before_open_and_records_history() {
    let vault = make_vault("fb-rename-before-open", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();

    let target = note.clone();
    FORCE_NO_EXCHANGE.with(|slot| slot.set(true));
    set_before_plain_open(&note, move || atomic_external_replace(&target, b"external"));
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

#[cfg(target_os = "macos")]
#[test]
fn fallback_catches_in_place_write_before_rename_and_restores_it() {
    let vault = make_vault("fb-inplace-before-rename", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();

    let target = note.clone();
    FORCE_NO_EXCHANGE.with(|slot| slot.set(true));
    set_before_plain_rename(&note, move || {
        fs::write(&target, b"in-place-before").unwrap();
    });
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();

    assert_eq!(result, Err(ReplaceError::Changed));
    assert_eq!(fs::read(&note).unwrap(), b"in-place-before");
    assert_eq!(
        external_snapshots(&vault, &note),
        vec![b"in-place-before".to_vec()]
    );
    assert!(temp_entries(&vault).is_empty());
    fs::remove_dir_all(vault).unwrap();
}

#[cfg(target_os = "macos")]
#[test]
fn fallback_catches_in_place_write_after_rename_on_held_fd() {
    let vault = make_vault("fb-inplace-after-rename", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();

    let wfd = std::sync::Arc::new(std::sync::Mutex::new(
        fs::OpenOptions::new().write(true).open(&note).unwrap(),
    ));
    let wfd_hook = wfd.clone();
    FORCE_NO_EXCHANGE.with(|slot| slot.set(true));
    set_after_plain_rename(&note, move || {
        use std::io::Seek;
        let mut f = wfd_hook.lock().unwrap();
        f.set_len(0).unwrap();
        f.seek(std::io::SeekFrom::Start(0)).unwrap();
        f.write_all(b"in-place-after").unwrap();
    });
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();
    drop(wfd);

    assert_eq!(result, Err(ReplaceError::Changed));
    assert_eq!(fs::read(&note).unwrap(), b"in-place-after");
    assert_eq!(
        external_snapshots(&vault, &note),
        vec![b"in-place-after".to_vec()]
    );
    assert!(temp_entries(&vault).is_empty());
    fs::remove_dir_all(vault).unwrap();
}

#[cfg(target_os = "macos")]
#[test]
fn fallback_rereads_held_fd_before_close_to_catch_late_in_place_write() {
    let vault = make_vault("fb-inplace-late", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();

    let wfd = std::sync::Arc::new(std::sync::Mutex::new(
        fs::OpenOptions::new().write(true).open(&note).unwrap(),
    ));
    let wfd_hook = wfd.clone();
    FORCE_NO_EXCHANGE.with(|slot| slot.set(true));
    set_before_held_close(&note, move || {
        use std::io::Seek;
        let mut f = wfd_hook.lock().unwrap();
        f.set_len(0).unwrap();
        f.seek(std::io::SeekFrom::Start(0)).unwrap();
        f.write_all(b"in-place-late").unwrap();
    });
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();
    drop(wfd);

    assert_eq!(result, Err(ReplaceError::Changed));
    assert_eq!(fs::read(&note).unwrap(), b"in-place-late");
    assert_eq!(
        external_snapshots(&vault, &note),
        vec![b"in-place-late".to_vec()]
    );
    assert!(temp_entries(&vault).is_empty());
    fs::remove_dir_all(vault).unwrap();
}

#[cfg(target_os = "macos")]
#[test]
fn fallback_late_in_place_write_after_initial_mismatch_is_preserved() {
    let vault = make_vault("fb-inplace-double", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();

    let wfd = std::sync::Arc::new(std::sync::Mutex::new(
        fs::OpenOptions::new().write(true).open(&note).unwrap(),
    ));
    let wfd1 = wfd.clone();
    let wfd2 = wfd.clone();
    FORCE_NO_EXCHANGE.with(|slot| slot.set(true));
    set_after_plain_rename(&note, move || {
        use std::io::Seek;
        let mut f = wfd1.lock().unwrap();
        f.set_len(0).unwrap();
        f.seek(std::io::SeekFrom::Start(0)).unwrap();
        f.write_all(b"ext-first").unwrap();
    });
    set_before_held_close(&note, move || {
        use std::io::Seek;
        let mut f = wfd2.lock().unwrap();
        f.set_len(0).unwrap();
        f.seek(std::io::SeekFrom::Start(0)).unwrap();
        f.write_all(b"ext-second").unwrap();
    });
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();
    drop(wfd);

    assert!(matches!(result, Err(ReplaceError::Failed(_))));
    assert_eq!(fs::read(&note).unwrap(), b"ext-first");
    let temps = temp_entries(&vault);
    assert_eq!(temps.len(), 1);
    assert_eq!(fs::read(&temps[0]).unwrap(), b"ext-second");
    let snaps = external_snapshots(&vault, &note);
    assert!(snaps.contains(&b"ext-first".to_vec()));
    assert!(snaps.contains(&b"ext-second".to_vec()));
    fs::remove_dir_all(vault).unwrap();
}

#[cfg(target_os = "macos")]
#[test]
fn fallback_non_markdown_and_service_files_skip_history_and_restore() {
    let vault = make_vault("fb-non-md", true);
    for rel in [
        ".amby/notes.md",
        ".hidden.md",
        "assets/note.md",
        "data.json",
        "drawing.canvas",
    ] {
        let path = vault.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, b"expected").unwrap();
        let target = path.clone();
        FORCE_NO_EXCHANGE.with(|slot| slot.set(true));
        set_before_plain_rename(&path, move || fs::write(&target, b"ext").unwrap());
        let result = replace_bytes(&vault, &path, b"expected", b"ours");
        clear_hooks();
        assert_eq!(result, Err(ReplaceError::Changed), "{rel}");
        assert_eq!(fs::read(&path).unwrap(), b"ext", "{rel}");
        assert!(temp_entries(path.parent().unwrap()).is_empty(), "{rel}");
    }
    assert!(!vault.join(".amby/history").exists());
    fs::remove_dir_all(vault).unwrap();
}

#[cfg(target_os = "macos")]
#[test]
fn fallback_second_race_before_putback_keeps_both_without_overwriting() {
    let vault = make_vault("fb-second-race-before", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();

    let t1 = note.clone();
    let t2 = note.clone();
    FORCE_NO_EXCHANGE.with(|slot| slot.set(true));
    set_before_plain_rename(&note, move || fs::write(&t1, b"ext-1").unwrap());
    set_before_plain_rollback(&note, move || atomic_external_replace(&t2, b"ext-2"));
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();

    assert_eq!(result, Err(ReplaceError::Changed));
    assert_eq!(fs::read(&note).unwrap(), b"ext-2");
    assert!(temp_entries(&vault).is_empty());
    assert_eq!(external_snapshots(&vault, &note), vec![b"ext-1".to_vec()]);
    fs::remove_dir_all(vault).unwrap();
}

#[cfg(target_os = "macos")]
#[test]
fn fallback_second_race_same_content_different_inode_is_not_overwritten() {
    let vault = make_vault("fb-second-race-same-bytes", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();

    let t1 = note.clone();
    let t2 = note.clone();
    FORCE_NO_EXCHANGE.with(|slot| slot.set(true));
    set_before_plain_rename(&note, move || fs::write(&t1, b"ext-1").unwrap());
    set_before_plain_rollback(&note, move || atomic_external_replace(&t2, b"ours"));
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();

    assert_eq!(result, Err(ReplaceError::Changed));
    assert_eq!(fs::read(&note).unwrap(), b"ours");
    assert!(temp_entries(&vault).is_empty());
    assert_eq!(external_snapshots(&vault, &note), vec![b"ext-1".to_vec()]);
    fs::remove_dir_all(vault).unwrap();
}

#[cfg(target_os = "macos")]
#[test]
fn fallback_putback_error_preserves_displaced_staging_and_history() {
    let vault = make_vault("fb-putback-err", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();

    let t1 = note.clone();
    FORCE_NO_EXCHANGE.with(|slot| slot.set(true));
    FORCE_ROLLBACK_SWAP_ERROR.with(|slot| slot.set(Some(libc::EIO)));
    set_before_plain_rename(&note, move || fs::write(&t1, b"ext-1").unwrap());
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();

    assert!(matches!(result, Err(ReplaceError::Failed(_))));
    let temps = temp_entries(&vault);
    assert_eq!(temps.len(), 1);
    assert_eq!(fs::read(&temps[0]).unwrap(), b"ext-1");
    assert_eq!(external_snapshots(&vault, &note), vec![b"ext-1".to_vec()]);
    fs::remove_dir_all(vault).unwrap();
}

#[cfg(target_os = "macos")]
#[test]
fn fallback_history_failure_still_restores_single_race_and_keeps_unrestored_temp() {
    let vault = make_vault("fb-history-fail", true);
    fs::create_dir_all(vault.join(".amby/history")).unwrap();
    fs::write(vault.join(".amby/history/manifest.json"), "{broken").unwrap();
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();

    // Single race: put-back succeeds, so note holds ext-1 and Changed is returned.
    let t1 = note.clone();
    FORCE_NO_EXCHANGE.with(|slot| slot.set(true));
    set_before_plain_rename(&note, move || fs::write(&t1, b"ext-1").unwrap());
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();
    assert_eq!(result, Err(ReplaceError::Changed));
    assert_eq!(fs::read(&note).unwrap(), b"ext-1");
    assert!(temp_entries(&vault).is_empty());

    // Double race with broken history: staging file MUST remain on disk.
    fs::write(&note, b"expected").unwrap();
    let t1 = note.clone();
    let t2 = note.clone();
    FORCE_NO_EXCHANGE.with(|slot| slot.set(true));
    set_before_plain_rename(&note, move || fs::write(&t1, b"ext-1").unwrap());
    set_before_plain_rollback(&note, move || atomic_external_replace(&t2, b"ext-2"));
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();
    assert!(matches!(result, Err(ReplaceError::Failed(_))));
    assert_eq!(fs::read(&note).unwrap(), b"ext-2");
    let temps = temp_entries(&vault);
    assert_eq!(temps.len(), 1);
    assert_eq!(fs::read(&temps[0]).unwrap(), b"ext-1");
    fs::remove_dir_all(vault).unwrap();
}

#[cfg(target_os = "macos")]
#[test]
fn fallback_refuses_symlink_dir_and_fifo_races_before_open() {
    let vault = make_vault("fb-special-races", true);
    let outside = vault.join("outside.txt");
    fs::write(&outside, b"outside").unwrap();

    // Symlink race
    let sym = vault.join("Sym.md");
    fs::write(&sym, b"expected").unwrap();
    let target = sym.clone();
    let link_dest = outside.clone();
    FORCE_NO_EXCHANGE.with(|slot| slot.set(true));
    set_before_plain_open(&sym, move || {
        fs::remove_file(&target).unwrap();
        std::os::unix::fs::symlink(link_dest, &target).unwrap();
    });
    let res = replace_bytes(&vault, &sym, b"expected", b"ours");
    clear_hooks();
    assert_eq!(res, Err(ReplaceError::Changed));
    assert!(fs::symlink_metadata(&sym).unwrap().file_type().is_symlink());
    assert_eq!(fs::read(&outside).unwrap(), b"outside");

    // Dir race
    let dir_note = vault.join("Dir.md");
    fs::write(&dir_note, b"expected").unwrap();
    let target = dir_note.clone();
    FORCE_NO_EXCHANGE.with(|slot| slot.set(true));
    set_before_plain_open(&dir_note, move || {
        fs::remove_file(&target).unwrap();
        fs::create_dir(&target).unwrap();
        fs::write(target.join("keep.txt"), b"keep").unwrap();
    });
    let res = replace_bytes(&vault, &dir_note, b"expected", b"ours");
    clear_hooks();
    assert_eq!(res, Err(ReplaceError::Changed));
    assert!(dir_note.is_dir());
    assert_eq!(fs::read(dir_note.join("keep.txt")).unwrap(), b"keep");

    // FIFO race (must not block)
    let fifo = vault.join("Fifo.md");
    fs::write(&fifo, b"expected").unwrap();
    let target = fifo.clone();
    FORCE_NO_EXCHANGE.with(|slot| slot.set(true));
    set_before_plain_open(&fifo, move || {
        fs::remove_file(&target).unwrap();
        let c = c_path(&target).unwrap();
        // SAFETY: c is a valid NUL-terminated path.
        assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o600) }, 0);
    });
    let res = replace_bytes(&vault, &fifo, b"expected", b"ours");
    clear_hooks();
    assert_eq!(res, Err(ReplaceError::Changed));
    assert!(!fs::symlink_metadata(&fifo).unwrap().is_file());

    // Normal fallback leaves no temp files
    let ok_note = vault.join("Ok.md");
    fs::write(&ok_note, b"expected").unwrap();
    FORCE_NO_EXCHANGE.with(|slot| slot.set(true));
    replace_bytes(&vault, &ok_note, b"expected", b"ours").unwrap();
    clear_hooks();
    assert_eq!(fs::read(&ok_note).unwrap(), b"ours");
    assert!(temp_entries(&vault).is_empty());
    fs::remove_dir_all(vault).unwrap();
}

#[cfg(target_os = "macos")]
#[test]
fn other_volumes_without_exchange_never_read_the_replaced_file() {
    // A network volume may refuse reads of a replaced file, so a good save would look failed.
    let vault = make_vault("fb-network", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();
    let opened = std::rc::Rc::new(std::cell::Cell::new(false));
    let seen = opened.clone();
    FORCE_SWAP_UNSUPPORTED.with(|slot| slot.set(Some(libc::ENOTSUP)));
    set_before_plain_open(&note, move || seen.set(true));
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();

    assert_eq!(result, Ok(()));
    assert!(!opened.get());
    assert_eq!(fs::read(&note).unwrap(), b"ours");
    fs::remove_dir_all(vault).unwrap();
}

#[cfg(target_os = "macos")]
#[test]
fn fallback_waits_for_an_outside_writer_that_has_only_emptied_the_file() {
    let vault = make_vault("fb-slow-writer", false);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();
    let writer = std::sync::Arc::new(std::sync::Mutex::new(None));
    let slot = writer.clone();
    let target = note.clone();
    FORCE_NO_EXCHANGE.with(|slot| slot.set(true));
    set_before_plain_rename(&note, move || {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .truncate(true)
            .open(&target)
            .unwrap();
        *slot.lock().unwrap() = Some(std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(15));
            file.write_all(b"whole outside text").unwrap();
        }));
    });
    let result = replace_bytes(&vault, &note, b"expected", b"ours");
    clear_hooks();
    writer.lock().unwrap().take().unwrap().join().unwrap();

    assert_eq!(result, Err(ReplaceError::Changed));
    assert_eq!(fs::read(&note).unwrap(), b"whole outside text");
    assert_eq!(
        external_snapshots(&vault, &note),
        vec![b"whole outside text".to_vec()]
    );
    assert!(temp_entries(&vault).is_empty());
    fs::remove_dir_all(vault).unwrap();
}

/// Publishes `ours` over a note as sync does, with another program saving at the last instant.
fn publish_with_outside_save(label: &str, no_exchange: bool) {
    let vault = make_vault(label, false);
    let note = vault.join("Note.md");
    let temp = vault.join(".Note.md.amby-tmp-1-1");
    fs::write(&note, b"expected").unwrap();
    fs::write(&temp, b"ours").unwrap();
    let target = note.clone();
    let save = move || fs::write(target, b"external").unwrap();
    if no_exchange {
        #[cfg(target_os = "macos")]
        {
            FORCE_NO_EXCHANGE.with(|slot| slot.set(true));
            set_before_plain_rename(&note, save);
        }
        #[cfg(not(target_os = "macos"))]
        let _ = save;
    } else {
        before_swapping(&note, save);
    }
    let result = publish_prepared_over(&vault, &temp, &note, Some(b"expected"));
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
fn a_prepared_file_never_replaces_a_save_made_at_the_exchange() {
    publish_with_outside_save("prepared-swap", false);
}

#[cfg(target_os = "macos")]
#[test]
fn a_prepared_file_never_replaces_a_save_without_exchange() {
    publish_with_outside_save("prepared-plain", true);
}

#[cfg(any(target_os = "linux", target_os = "android"))]
#[test]
fn renameat2_exchange_respects_android_api_gate_and_falls_back_cleanly() {
    let vault = make_vault("api-gate", true);
    let note = vault.join("Note.md");
    fs::write(&note, b"expected").unwrap();

    FORCE_API_LEVEL.with(|slot| slot.set(Some(29)));
    replace_bytes(&vault, &note, b"expected", b"updated").unwrap();
    let mismatch = replace_bytes(&vault, &note, b"expected", b"stale");
    FORCE_API_LEVEL.with(|slot| slot.set(None));

    assert_eq!(mismatch, Err(ReplaceError::Changed));
    assert_eq!(fs::read(&note).unwrap(), b"updated");
    assert!(temp_entries(&vault).is_empty());
    fs::remove_dir_all(vault).unwrap();
}

#[test]
fn a_prepared_file_that_holds_another_programs_text_stays_when_putting_it_back_fails() {
    let vault = make_vault("prepared-keep", false);
    let note = vault.join("Note.md");
    let temp = vault.join(".Note.md.amby-tmp-1-1");
    fs::write(&note, b"expected").unwrap();
    fs::write(&temp, b"ours").unwrap();
    let target = note.clone();
    before_swapping(&note, move || fs::write(target, b"external").unwrap());
    FORCE_ROLLBACK_SWAP_ERROR.with(|slot| slot.set(Some(libc::EIO)));
    let result = publish_prepared_over(&vault, &temp, &note, Some(b"expected"));
    clear_hooks();

    assert!(matches!(result, Err(ReplaceError::Failed(_))));
    assert_eq!(fs::read(&temp).unwrap(), b"external");
    fs::remove_dir_all(vault).unwrap();
}
