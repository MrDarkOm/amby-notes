use super::*;

#[test]
fn atomic_write_failure_at_each_phase_keeps_original_and_cleans_temp() {
    let dir = std::env::temp_dir().join(format!(
        "amby-atomic-failure-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("note.md");

    for stage in 1..=4 {
        fs::write(&path, "original").unwrap();
        FAIL_ATOMIC_WRITE_STAGE.with(|requested| requested.set(stage));
        let error = atomic_write_bytes(&path, b"replacement").unwrap_err();
        assert!(error.message.contains("injected"));
        assert_eq!(fs::read_to_string(&path).unwrap(), "original");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1, "stage {stage}");
    }
    FAIL_ATOMIC_WRITE_STAGE.with(|requested| requested.set(0));
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn atomic_write_new_never_replaces_an_existing_file() {
    let dir = std::env::temp_dir().join(format!(
        "amby-create-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("note.md");
    fs::write(&path, "original").unwrap();

    assert_eq!(
        atomic_write_new(&path, "replacement"),
        Err(AtomicCreateError::AlreadyExists)
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), "original");

    let new_path = dir.join("copy.md");
    atomic_write_new(&new_path, "copy").unwrap();
    assert_eq!(fs::read_to_string(&new_path).unwrap(), "copy");
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn target_created_at_publish_barrier_is_never_replaced() {
    let dir = std::env::temp_dir().join(format!(
        "amby-publish-race-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("note.md");
    let sentinel = b"foreign target bytes".to_vec();

    CREATE_TARGET_AT_PUBLISH.with(|pending| pending.replace(Some(sentinel.clone())));
    let result = atomic_write_new(&path, "our prepared bytes");

    eprintln!("WIN-FS.4b: foreign target created at pre-publication barrier");
    assert_eq!(result, Err(AtomicCreateError::AlreadyExists));
    assert_eq!(fs::read(&path).unwrap(), sentinel);
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn no_replace_fallback_handles_unsupported_hard_links_and_collisions() {
    let dir = std::env::temp_dir().join(format!(
        "amby-no-replace-fallback-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("note.md");
    let source = dir.join("source.bin");
    let copied = dir.join("copied.bin");
    fs::write(&source, b"source bytes").unwrap();

    FORCE_HARD_LINK_UNSUPPORTED.with(|forced| forced.set(true));
    atomic_write_new(&path, "created by fallback").unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "created by fallback");
    assert_eq!(
        atomic_write_new(&path, "must not replace"),
        Err(AtomicCreateError::AlreadyExists)
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), "created by fallback");

    assert_eq!(
        atomic_copy_file_new(&source, &copied, 1024).unwrap(),
        b"source bytes".len() as u64
    );
    assert_eq!(fs::read(&copied).unwrap(), b"source bytes");
    FORCE_HARD_LINK_UNSUPPORTED.with(|forced| forced.set(false));

    assert_eq!(fs::read_dir(&dir).unwrap().count(), 3);
    fs::remove_dir_all(dir).unwrap();
}

// Android publishes through the staged rename instead, covered below.
#[cfg(not(target_os = "android"))]
#[test]
fn no_replace_fallback_cleans_a_reserved_target_after_copy_failure() {
    let dir = std::env::temp_dir().join(format!(
        "amby-no-replace-cleanup-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("note.md");

    FORCE_HARD_LINK_UNSUPPORTED.with(|forced| forced.set(true));
    FAIL_NO_REPLACE_FALLBACK_COPY.with(|fail| fail.set(true));
    let error = atomic_write_new(&path, "partial").unwrap_err();
    FAIL_NO_REPLACE_FALLBACK_COPY.with(|fail| fail.set(false));
    FORCE_HARD_LINK_UNSUPPORTED.with(|forced| forced.set(false));

    assert!(matches!(error, AtomicCreateError::Other(_)));
    assert!(!path.exists());
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn unsupported_hard_link_error_classes_select_the_fallback() {
    for code in [1, 5, 17, 18, 31, 45, 50, 95] {
        assert!(hard_link_is_unsupported(
            &std::io::Error::from_raw_os_error(code)
        ));
    }
}

#[test]
fn atomic_copy_file_new_streams_file_and_enforces_max_bytes() {
    let dir = std::env::temp_dir().join(format!(
        "amby-copy-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    let src = dir.join("source.bin");
    let dest = dir.join("dest.bin");

    // Write 1KB payload
    let payload = vec![0x42u8; 1024];
    fs::write(&src, &payload).unwrap();

    // 1. Success copy
    let copied = atomic_copy_file_new(&src, &dest, 2048).unwrap();
    assert_eq!(copied, 1024);
    assert_eq!(fs::read(&dest).unwrap(), payload);

    // 2. Reject existing destination
    assert_eq!(
        atomic_copy_file_new(&src, &dest, 2048),
        Err(AtomicCreateError::AlreadyExists)
    );

    // 3. Reject if source exceeds max_bytes
    let dest_small_limit = dir.join("dest2.bin");
    assert!(atomic_copy_file_new(&src, &dest_small_limit, 512).is_err());
    assert!(!dest_small_limit.exists());

    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn test_rename_with_retry_succeeds_after_transient_sharing_violations() {
    let mut count = 0;
    let result = rename_with_retry(|| {
        count += 1;
        if count < 3 {
            Err(std::io::Error::from_raw_os_error(32))
        } else {
            Ok(())
        }
    });
    assert!(result.is_ok());
    assert_eq!(count, 3);
}

#[test]
fn test_rename_with_retry_fails_when_non_retryable() {
    let mut count = 0;
    let result = rename_with_retry(|| {
        count += 1;
        Err(std::io::Error::from_raw_os_error(2)) // ENOENT
    });
    assert!(result.is_err());
    assert_eq!(count, 1);
}

#[cfg(unix)]
#[test]
fn atomic_write_keeps_the_permissions_of_the_replaced_file() {
    use std::os::unix::fs::PermissionsExt;
    let dir = std::env::temp_dir().join(format!(
        "amby-atomic-mode-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("private.md");
    fs::write(&path, "old").unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();

    atomic_write_bytes(&path, b"new").unwrap();

    assert_eq!(fs::read(&path).unwrap(), b"new");
    let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode, 0o600, "mode after the atomic replace: {mode:o}");
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn atomic_write_saves_a_file_whose_name_is_close_to_the_limit() {
    let dir = std::env::temp_dir().join(format!(
        "amby-atomic-long-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    let name = format!("{}.md", "a".repeat(237));
    assert_eq!(name.len(), 240);
    let path = dir.join(&name);
    fs::write(&path, "old").unwrap();

    atomic_write_bytes(&path, b"new").unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"new");
    let created = dir.join(format!("{}.md", "b".repeat(237)));
    atomic_write_bytes_new(&created, b"fresh").unwrap();
    assert_eq!(fs::read(&created).unwrap(), b"fresh");
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn temp_name_keeps_the_recognised_shape_and_stays_short() {
    let long = "я".repeat(120);
    let temp = temp_sibling(Path::new("/vault"), &long);
    let name = temp.file_name().unwrap().to_string_lossy().to_string();
    assert!(name.starts_with('.'));
    assert!(name.find(".amby-tmp-").is_some_and(|at| at >= 2));
    assert!(name.len() <= 120, "{} bytes", name.len());
}

// Windows refused to replace a file that was published as a hard link (os error 5) for longer than
// the retries last; macOS reported no event when such a file was deleted.
#[cfg(any(target_os = "macos", windows))]
#[test]
fn a_new_file_is_the_prepared_file_itself_and_not_a_second_link_to_it() {
    let dir = std::env::temp_dir().join(format!(
        "amby-publish-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir(&dir).unwrap();
    let (prepared, target) = (dir.join("prepared"), dir.join("target"));
    fs::write(&prepared, "first").unwrap();
    publish_prepared_no_replace(&prepared, &target).unwrap();
    assert!(!prepared.exists());
    assert_eq!(fs::read_to_string(&target).unwrap(), "first");
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_new_file_with_a_long_path_is_published_and_never_replaced() {
    let root = std::env::temp_dir().join(format!(
        "amby-long-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let mut dir = root.clone();
    while dir.as_os_str().len() < 300 {
        dir = dir.join("a folder with a rather long name");
    }
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("note.md");
    atomic_write_new(&path, "first").unwrap();
    assert_eq!(
        atomic_write_new(&path, "second"),
        Err(AtomicCreateError::AlreadyExists)
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), "first");
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn rename_no_replace_moves_to_a_free_name_and_refuses_a_taken_one() {
    let dir = std::env::temp_dir().join(format!(
        "amby-rename-noreplace-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    let (a, b, c) = (dir.join("a"), dir.join("b"), dir.join("c"));
    fs::write(&a, "a").unwrap();
    fs::write(&b, "b").unwrap();

    let error = rename_no_replace(&a, &b).unwrap_err();
    assert_eq!(error.kind(), std::io::ErrorKind::AlreadyExists);
    assert_eq!(fs::read_to_string(&a).unwrap(), "a");
    assert_eq!(fs::read_to_string(&b).unwrap(), "b");

    rename_no_replace(&a, &c).unwrap();
    assert!(!a.exists());
    assert_eq!(fs::read_to_string(&c).unwrap(), "a");
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(any(
    target_os = "android",
    target_os = "linux",
    target_os = "macos",
    windows
))]
#[test]
fn strict_rename_preserves_the_losing_source_when_publishers_race() {
    let dir = std::env::temp_dir().join(format!(
        "amby-strict-rename-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir(&dir).unwrap();
    let target = dir.join("published");
    let start = std::sync::Barrier::new(2);
    let sources = ["first", "second"];
    for name in sources {
        fs::write(dir.join(name), name).unwrap();
    }
    let results = std::thread::scope(|scope| {
        let writers = sources.map(|name| {
            let from = dir.join(name);
            let (start, target) = (&start, &target);
            scope.spawn(move || {
                start.wait();
                rename_no_replace(&from, target)
            })
        });
        writers.map(|writer| writer.join().unwrap())
    });
    let winner = results.iter().position(Result::is_ok).unwrap();
    let loser = 1 - winner;
    assert_eq!(
        results[loser].as_ref().unwrap_err().kind(),
        std::io::ErrorKind::AlreadyExists
    );
    assert_eq!(fs::read_to_string(target).unwrap(), sources[winner]);
    assert!(!dir.join(sources[winner]).exists());
    assert_eq!(
        fs::read_to_string(dir.join(sources[loser])).unwrap(),
        sources[loser]
    );
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(target_os = "android")]
#[test]
fn denied_link_can_publish_without_consuming_the_prepared_source() {
    assert!(hard_link_is_unsupported(
        &std::io::Error::from_raw_os_error(libc::EACCES)
    ));
    let dir = std::env::temp_dir().join(format!(
        "amby-android-publish-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir(&dir).unwrap();
    let source = dir.join("prepared");
    let target = dir.join("target");
    fs::write(&source, "first").unwrap();
    publish_prepared_no_replace(&source, &target).unwrap();
    assert_eq!(fs::read_to_string(&source).unwrap(), "first");
    let other = dir.join("other");
    fs::write(&other, "second").unwrap();
    assert_eq!(
        publish_prepared_no_replace(&other, &target),
        Err(AtomicCreateError::AlreadyExists)
    );
    assert_eq!(fs::read_to_string(&other).unwrap(), "second");
    assert_eq!(fs::read_to_string(&target).unwrap(), "first");
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(target_os = "android")]
#[test]
fn android_publish_never_exposes_a_partial_target_after_copy_failure() {
    let dir = std::env::temp_dir().join(format!(
        "amby-android-partial-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("note.md");

    FAIL_STAGED_COPY.with(|fail| fail.set(true));
    let error = atomic_write_new(&path, "partial").unwrap_err();
    FAIL_STAGED_COPY.with(|fail| fail.set(false));

    assert!(matches!(error, AtomicCreateError::Other(_)));
    assert!(!path.exists());
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(unix)]
mod staged_publish {
    use super::*;

    fn scratch(label: &str) -> (std::path::PathBuf, std::path::PathBuf, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!(
            "amby-staged-{label}-{}-{}",
            std::process::id(),
            TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&dir).unwrap();
        let source = dir.join(".note.md.amby-tmp-prepared");
        fs::write(&source, b"prepared bytes").unwrap();
        let target = dir.join("note.md");
        (dir, source, target)
    }

    /// Only the prepared source (and, when expected, the target) may remain.
    fn assert_only(dir: &Path, expected: usize) {
        assert_eq!(fs::read_dir(dir).unwrap().count(), expected);
    }

    #[test]
    fn staged_publish_creates_the_target_whole_and_keeps_the_source() {
        let (dir, source, target) = scratch("ok");
        publish_via_staged_rename(&source, &target).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"prepared bytes");
        assert_eq!(fs::read(&source).unwrap(), b"prepared bytes");
        assert_only(&dir, 2);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn staged_publish_never_replaces_an_existing_target() {
        let (dir, source, target) = scratch("exists");
        fs::write(&target, b"competitor").unwrap();
        assert_eq!(
            publish_via_staged_rename(&source, &target),
            Err(AtomicCreateError::AlreadyExists)
        );
        assert_eq!(fs::read(&target).unwrap(), b"competitor");
        assert_eq!(fs::read(&source).unwrap(), b"prepared bytes");
        assert_only(&dir, 2);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn staged_publish_failure_after_a_partial_copy_leaves_no_target() {
        let (dir, source, target) = scratch("partial");
        FAIL_STAGED_COPY.with(|fail| fail.set(true));
        let result = publish_via_staged_rename(&source, &target);
        FAIL_STAGED_COPY.with(|fail| fail.set(false));
        assert!(matches!(result, Err(AtomicCreateError::Other(_))));
        assert!(!target.exists());
        assert_eq!(fs::read(&source).unwrap(), b"prepared bytes");
        assert_only(&dir, 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn staged_publish_loses_a_race_without_touching_the_competitor() {
        let (dir, source, target) = scratch("race");
        CREATE_TARGET_BEFORE_STAGED_RENAME
            .with(|pending| pending.replace(Some(b"late competitor".to_vec())));
        let result = publish_via_staged_rename(&source, &target);
        CREATE_TARGET_BEFORE_STAGED_RENAME.with(|pending| pending.replace(None));
        assert_eq!(result, Err(AtomicCreateError::AlreadyExists));
        assert_eq!(fs::read(&target).unwrap(), b"late competitor");
        assert_eq!(fs::read(&source).unwrap(), b"prepared bytes");
        assert_only(&dir, 2);
        fs::remove_dir_all(dir).unwrap();
    }
}

fn rename_test_dir(label: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "amby-{label}-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn renameat2_is_only_trusted_from_android_api_30() {
    assert!(!renameat2_allowed_for_api(24));
    assert!(!renameat2_allowed_for_api(26));
    assert!(!renameat2_allowed_for_api(29));
    assert!(renameat2_allowed_for_api(30));
    assert!(renameat2_allowed_for_api(35));
}

#[cfg(unix)]
#[test]
fn old_android_api_never_reaches_the_syscall_but_still_refuses_to_replace() {
    // API 26-29 may kill the process (SIGSYS) on renameat2, so it must not be called.
    let dir = rename_test_dir("api29-rename");
    let (a, b, c) = (dir.join("a"), dir.join("b"), dir.join("c"));
    fs::write(&a, "a").unwrap();
    fs::write(&b, "b").unwrap();
    FORCE_API_LEVEL.with(|level| level.set(Some(29)));
    let kernel = rename_no_replace_kernel(&a, &c).unwrap_err();
    assert!(rename_flag_is_unsupported(&kernel));
    assert!(
        a.exists() && !c.exists(),
        "the gate must not touch the files"
    );
    let refused = rename_no_replace(&a, &b).unwrap_err();
    assert_eq!(refused.kind(), std::io::ErrorKind::AlreadyExists);
    assert_eq!(fs::read_to_string(&a).unwrap(), "a");
    assert_eq!(fs::read_to_string(&b).unwrap(), "b");
    rename_no_replace(&a, &c).unwrap();
    assert!(!a.exists());
    assert_eq!(fs::read_to_string(&c).unwrap(), "a");
    FORCE_API_LEVEL.with(|level| level.set(None));
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(unix)]
#[test]
fn unsupported_exclusive_rename_falls_back_without_replacing_or_losing_bytes() {
    let dir = rename_test_dir("enosys-rename");
    let (a, b, c) = (dir.join("a"), dir.join("b"), dir.join("c"));
    fs::write(&a, "a").unwrap();
    fs::write(&b, "b").unwrap();
    let folder = dir.join("folder");
    fs::create_dir(&folder).unwrap();
    FORCE_RENAME_UNSUPPORTED.with(|forced| forced.set(true));
    for result in [rename_no_replace(&a, &b), rename_no_replace(&a, &folder)] {
        assert_eq!(
            result.unwrap_err().kind(),
            std::io::ErrorKind::AlreadyExists
        );
    }
    assert_eq!(fs::read_to_string(&a).unwrap(), "a");
    assert_eq!(fs::read_to_string(&b).unwrap(), "b");
    assert!(folder.is_dir());
    rename_no_replace(&a, &c).unwrap();
    assert!(!a.exists());
    assert_eq!(fs::read_to_string(&c).unwrap(), "a");
    FORCE_RENAME_UNSUPPORTED.with(|forced| forced.set(false));
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(unix)]
#[test]
fn unsupported_exclusive_rename_keeps_the_inode_of_a_moved_file() {
    use std::os::unix::fs::MetadataExt;
    let dir = rename_test_dir("enosys-inode");
    let (a, c) = (dir.join("a"), dir.join("c"));
    fs::write(&a, "payload").unwrap();
    let inode = fs::metadata(&a).unwrap().ino();
    FORCE_RENAME_UNSUPPORTED.with(|forced| forced.set(true));
    rename_no_replace(&a, &c).unwrap();
    FORCE_RENAME_UNSUPPORTED.with(|forced| forced.set(false));
    assert_eq!(fs::metadata(&c).unwrap().ino(), inode);
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(unix)]
#[test]
fn staged_publish_on_old_android_uses_check_then_rename_and_never_replaces() {
    let dir = rename_test_dir("api29-staged");
    let (source, target) = (dir.join("prepared"), dir.join("target"));
    fs::write(&source, "new").unwrap();
    FORCE_API_LEVEL.with(|level| level.set(Some(26)));
    publish_via_staged_rename(&source, &target).unwrap();
    assert_eq!(fs::read_to_string(&target).unwrap(), "new");
    assert_eq!(fs::read_to_string(&source).unwrap(), "new");
    fs::write(&source, "other").unwrap();
    assert_eq!(
        publish_via_staged_rename(&source, &target),
        Err(AtomicCreateError::AlreadyExists)
    );
    FORCE_API_LEVEL.with(|level| level.set(None));
    assert_eq!(fs::read_to_string(&target).unwrap(), "new");
    assert_eq!(
        fs::read_dir(&dir).unwrap().count(),
        2,
        "no staging leftovers"
    );
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn streamed_import_never_publishes_partial_or_replaces_existing_bytes() {
    let dir = std::env::temp_dir().join(format!(
        "amby-stream-test-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("image.jpg");
    let bytes = b"original";
    let mut observed = false;
    atomic_copy_reader_new(&bytes[..], &path, 8, |tmp| {
        assert_eq!(fs::read(tmp).unwrap(), bytes);
        assert!(!path.exists());
        observed = true;
    })
    .unwrap();
    assert!(observed);
    assert!(matches!(
        atomic_copy_reader_new(&b"new"[..], &path, 8, |_| {}),
        Err(AtomicCreateError::AlreadyExists)
    ));
    assert_eq!(fs::read(&path).unwrap(), bytes);
    let other = dir.join("other.jpg");
    assert!(atomic_copy_reader_new(&bytes[..], &other, 7, |_| panic!("over limit")).is_err());
    struct Broken;
    impl Read for Broken {
        fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> {
            Err(std::io::Error::other("provider disconnected"))
        }
    }
    assert!(
        atomic_copy_reader_new((&bytes[..]).chain(Broken), &other, 99, |_| panic!(
            "truncated"
        ))
        .is_err()
    );
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(unix)]
#[test]
fn old_android_new_file_publish_only_renames_a_complete_staging_file() {
    let dir = rename_test_dir("api26-whole");
    let (source, target) = (dir.join("prepared"), dir.join("target"));
    fs::write(&source, "complete content").unwrap();
    let observed = std::rc::Rc::new(std::cell::RefCell::new(Vec::new()));
    let seen = observed.clone();
    let watched_dir = dir.clone();
    BEFORE_FALLBACK_PUBLISH.with(|hook| {
        *hook.borrow_mut() = Some(Box::new(move |staging: &Path| {
            let target_exists = watched_dir.join("target").exists();
            let staged = fs::read(staging).ok();
            seen.borrow_mut().push((target_exists, staged));
            Ok(())
        }));
    });
    FORCE_API_LEVEL.with(|level| level.set(Some(26)));
    let result = publish_via_staged_rename(&source, &target);
    FORCE_API_LEVEL.with(|level| level.set(None));
    BEFORE_FALLBACK_PUBLISH.with(|hook| *hook.borrow_mut() = None);
    result.unwrap();
    assert_eq!(
        observed.borrow().as_slice(),
        &[(false, Some(b"complete content".to_vec()))],
        "the final name must not exist while the content is still being staged"
    );
    assert_eq!(fs::read_to_string(&target).unwrap(), "complete content");
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(unix)]
#[test]
fn old_android_failure_before_publish_leaves_no_target_and_no_temp() {
    let dir = rename_test_dir("api26-fail");
    let (source, target) = (dir.join("prepared"), dir.join("target"));
    fs::write(&source, "content").unwrap();
    BEFORE_FALLBACK_PUBLISH.with(|hook| {
        *hook.borrow_mut() = Some(Box::new(|_: &Path| Err("injected".to_string())));
    });
    FORCE_API_LEVEL.with(|level| level.set(Some(26)));
    let result = publish_via_staged_rename(&source, &target);
    FORCE_API_LEVEL.with(|level| level.set(None));
    BEFORE_FALLBACK_PUBLISH.with(|hook| *hook.borrow_mut() = None);
    assert!(matches!(result, Err(AtomicCreateError::Other(_))));
    assert!(!target.exists());
    assert_eq!(fs::read_to_string(&source).unwrap(), "content");
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(unix)]
#[test]
fn old_android_publish_refuses_a_competing_target_and_cleans_staging() {
    let dir = rename_test_dir("api26-race");
    let (source, target) = (dir.join("prepared"), dir.join("target"));
    fs::write(&source, "new").unwrap();
    CREATE_TARGET_BEFORE_STAGED_RENAME.with(|pending| pending.replace(Some(b"late".to_vec())));
    FORCE_API_LEVEL.with(|level| level.set(Some(26)));
    let result = publish_via_staged_rename(&source, &target);
    FORCE_API_LEVEL.with(|level| level.set(None));
    CREATE_TARGET_BEFORE_STAGED_RENAME.with(|pending| pending.replace(None));
    assert_eq!(result, Err(AtomicCreateError::AlreadyExists));
    assert_eq!(fs::read_to_string(&target).unwrap(), "late");
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(target_os = "macos")]
fn set_attribute(path: &Path, name: &std::ffi::CStr, value: &[u8]) {
    let path = std::ffi::CString::new(path.as_os_str().as_encoded_bytes()).unwrap();
    // SAFETY: both strings are NUL-terminated and `value` is `value.len()` bytes.
    let set = unsafe {
        libc::setxattr(
            path.as_ptr(),
            name.as_ptr(),
            value.as_ptr().cast(),
            value.len(),
            0,
            0,
        )
    };
    assert_eq!(set, 0, "{}", std::io::Error::last_os_error());
}

#[cfg(target_os = "macos")]
fn attribute(path: &Path, name: &std::ffi::CStr) -> Option<Vec<u8>> {
    let path = std::ffi::CString::new(path.as_os_str().as_encoded_bytes()).unwrap();
    let mut value = vec![0u8; 256];
    // SAFETY: both strings are NUL-terminated and `value` has room for `value.len()` bytes.
    let length = unsafe {
        libc::getxattr(
            path.as_ptr(),
            name.as_ptr(),
            value.as_mut_ptr().cast(),
            value.len(),
            0,
            0,
        )
    };
    let length = usize::try_from(length).ok()?;
    value.truncate(length);
    Some(value)
}

/// What marks a downloaded file (Gatekeeper) and what the person put on it go with a copy.
#[cfg(target_os = "macos")]
#[test]
fn a_copy_of_a_file_keeps_its_extended_attributes() {
    let dir = rename_test_dir("copy-attributes");
    let (source, target) = (dir.join("download.pdf"), dir.join("copy.pdf"));
    fs::write(&source, "payload").unwrap();
    let attributes = [
        (c"com.apple.quarantine", &b"0081;00000000;Safari;"[..]),
        (c"com.amby.test", &b"kept"[..]),
    ];
    for (name, value) in attributes {
        set_attribute(&source, name, value);
    }
    for older in [false, true] {
        if older {
            fs::write(&target, "older").unwrap();
        }
        atomic_copy_file(&source, &target).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"payload");
        for (name, value) in attributes {
            assert_eq!(attribute(&target, name).as_deref(), Some(value), "{name:?}");
        }
        fs::remove_file(&target).unwrap();
    }
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_read_only_source_is_copied_and_a_failed_copy_of_it_leaves_no_temp() {
    let dir = rename_test_dir("copy-read-only-source");
    let (source, target) = (dir.join("source"), dir.join("target"));
    fs::write(&source, "payload").unwrap();
    let mut permissions = fs::metadata(&source).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&source, permissions).unwrap();

    inject_nth_atomic_write_failure(1, false);
    atomic_copy_file(&source, &target).unwrap_err();
    clear_atomic_write_failure();
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);

    atomic_copy_file(&source, &target).unwrap();
    assert_eq!(fs::read(&target).unwrap(), b"payload");
    assert!(fs::metadata(&target).unwrap().permissions().readonly());
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
    // Windows may refuse to remove the read-only files.
    let _ = fs::remove_dir_all(dir);
}

/// A file locked in Finder still copies: its lock must not hold the temporary file in place.
#[cfg(target_os = "macos")]
#[test]
fn a_locked_source_is_copied_and_leaves_no_temp() {
    let dir = rename_test_dir("copy-locked-source");
    let (source, target) = (dir.join("source"), dir.join("target"));
    fs::write(&source, "payload").unwrap();
    let lock = |path: &Path, flags| {
        let path = std::ffi::CString::new(path.as_os_str().as_encoded_bytes()).unwrap();
        // SAFETY: the path is NUL-terminated.
        unsafe { libc::chflags(path.as_ptr(), flags) }
    };
    assert_eq!(lock(&source, libc::UF_IMMUTABLE), 0);
    let result = atomic_copy_file(&source, &target);
    let names = fs::read_dir(&dir).unwrap().count();
    for entry in fs::read_dir(&dir).unwrap() {
        lock(&entry.unwrap().path(), 0);
    }
    result.unwrap();
    assert_eq!(fs::read(&target).unwrap(), b"payload");
    assert_eq!(names, 2);
    fs::remove_dir_all(dir).unwrap();
}

#[cfg(any(target_os = "macos", target_os = "linux", target_os = "android"))]
#[path = "atomic_swap_test.rs"]
mod unix_checked_replace;

/// Readers take no lock: the CLI looks a note up before it writes, and other programs know
/// nothing of Amby. A save must never leave a moment without the file.
///
/// Windows: a replacement by two renames (`ReplaceFileW`) fails this every time, but under heavy
/// load the plain rename can also hide the file from a reader for an instant, so the suite cannot
/// require it there. Run it alone with `--ignored` before changing how Windows publishes.
#[test]
#[cfg_attr(
    windows,
    ignore = "the plain rename hides the file now and then under load"
)]
fn a_reader_never_finds_the_note_missing_during_saves() {
    use std::sync::atomic::{AtomicBool, Ordering};
    let vault = rename_test_dir("reader-during-saves");
    let note = vault.join("Note.md");
    fs::write(&note, b"0").unwrap();
    let done = AtomicBool::new(false);
    let missing = std::thread::scope(|scope| {
        let reader = scope.spawn(|| {
            let mut missing = 0u32;
            while !done.load(Ordering::Relaxed) {
                if fs::metadata(&note)
                    .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
                {
                    missing += 1;
                }
            }
            missing
        });
        let mut current = b"0".to_vec();
        for turn in 1..500u32 {
            let next = turn.to_string().into_bytes();
            // A reader's handle may make one save fail on Windows; that is not what is measured.
            if replace_bytes(&vault, &note, &current, &next).is_ok() {
                current = next;
            }
        }
        done.store(true, Ordering::Relaxed);
        reader.join().unwrap()
    });
    assert_eq!(missing, 0, "the note was missing to a reader");
    fs::remove_dir_all(vault).unwrap();
}
