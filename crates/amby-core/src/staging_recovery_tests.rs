use super::*;

fn vault() -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "amby-staging-recovery-{}-{}",
        std::process::id(),
        ulid::Ulid::generate()
    ));
    fs::create_dir_all(dir.join("Notes")).unwrap();
    // Vault roots are canonical when they reach recovery.
    dir.canonicalize().unwrap()
}

fn age(path: &Path, seconds: u64) {
    let file = fs::OpenOptions::new().write(true).open(path).unwrap();
    file.set_modified(SystemTime::now() - Duration::from_secs(seconds))
        .unwrap();
}

const DAY: u64 = 24 * 60 * 60;

#[test]
fn stale_staging_file_is_moved_with_its_bytes_and_origin() {
    let root = vault();
    let staged = root.join("Notes/.a.md.amby-tmp-12-3");
    fs::write(&staged, b"only copy\r\n\xff").unwrap();
    age(&staged, 2 * DAY);

    let recovered = recover_stale_staging(&root);

    assert_eq!(recovered.len(), 1);
    assert!(!staged.exists());
    assert_eq!(recovered[0].original, "Notes/.a.md.amby-tmp-12-3");
    assert_eq!(
        fs::read(&recovered[0].recovered).unwrap(),
        b"only copy\r\n\xff"
    );
    assert!(recovered[0]
        .recovered
        .starts_with(root.join(".amby/recovery/staging")));
    let origins = fs::read_dir(root.join(".amby/recovery/staging"))
        .unwrap()
        .flatten()
        .filter(|entry| entry.file_name().to_string_lossy().ends_with(".origin.txt"))
        .map(|entry| fs::read_to_string(entry.path()).unwrap())
        .collect::<Vec<_>>();
    assert_eq!(origins, vec!["Notes/.a.md.amby-tmp-12-3\n".to_string()]);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn cli_staging_file_with_a_ulid_is_recovered() {
    let root = vault();
    let staged = root.join(format!(".amby-tmp-cli-{}", ulid::Ulid::generate()));
    fs::write(&staged, b"cli").unwrap();
    age(&staged, 2 * DAY);
    assert_eq!(recover_stale_staging(&root).len(), 1);
    assert!(!staged.exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn fresh_staging_file_is_untouched() {
    let root = vault();
    let staged = root.join("Notes/.a.md.amby-tmp-12-3");
    fs::write(&staged, b"in flight").unwrap();
    age(&staged, DAY - 600);
    assert!(recover_stale_staging(&root).is_empty());
    assert_eq!(fs::read(&staged).unwrap(), b"in flight");
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn user_files_that_only_look_similar_are_untouched() {
    let root = vault();
    let names = [
        "tmp.md",
        ".tmp-notes.md",
        "my.amby-tmp-1-2",
        "Notes/.x.amby-tmp-notes",
        "Notes/.x.md.amby-tmp-1",
        "Notes/.x.md.amby-tmp-a-b",
        "Notes/.amby-tmp-cli-notaulid",
        "Notes/..amby-tmp-1-2",
    ];
    for name in names {
        let path = root.join(name);
        fs::write(&path, b"user").unwrap();
        age(&path, 5 * DAY);
    }
    assert!(recover_stale_staging(&root).is_empty());
    for name in names {
        assert_eq!(fs::read(root.join(name)).unwrap(), b"user", "{name}");
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn internals_of_amby_and_git_are_not_walked() {
    let root = vault();
    for dir in [".amby/recovery", ".git"] {
        fs::create_dir_all(root.join(dir)).unwrap();
        let path = root.join(dir).join(".f.amby-tmp-1-1");
        fs::write(&path, b"own").unwrap();
        age(&path, 5 * DAY);
    }
    assert!(recover_stale_staging(&root).is_empty());
    assert!(root.join(".amby/recovery/.f.amby-tmp-1-1").exists());
    fs::remove_dir_all(root).unwrap();
}

#[cfg(unix)]
#[test]
fn symlinks_are_untouched() {
    let root = vault();
    let target = root.join("Notes/real.md");
    fs::write(&target, b"real").unwrap();
    let link = root.join("Notes/.real.md.amby-tmp-1-1");
    std::os::unix::fs::symlink(&target, &link).unwrap();
    let outside = std::env::temp_dir().join(format!("amby-outside-{}", ulid::Ulid::generate()));
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join(".o.md.amby-tmp-1-1"), b"outside").unwrap();
    age(&outside.join(".o.md.amby-tmp-1-1"), 5 * DAY);
    std::os::unix::fs::symlink(&outside, root.join("linked")).unwrap();

    assert!(recover_stale_staging(&root).is_empty());
    assert!(fs::symlink_metadata(&link)
        .unwrap()
        .file_type()
        .is_symlink());
    assert!(outside.join(".o.md.amby-tmp-1-1").exists());
    fs::remove_dir_all(root).unwrap();
    fs::remove_dir_all(outside).unwrap();
}

#[test]
fn staging_file_named_by_the_structural_journal_is_untouched() {
    let root = vault();
    let staged = root.join(format!("Notes/.amby-tmp-cli-{}", ulid::Ulid::generate()));
    fs::write(&staged, b"owned by journal").unwrap();
    age(&staged, 5 * DAY);
    let relative = format!("Notes/{}", staged.file_name().unwrap().to_string_lossy());
    fs::create_dir_all(root.join(".amby/recovery/cli")).unwrap();
    fs::write(
        root.join(".amby/recovery/cli/structural.json"),
        format!("{{\"steps\":[{{\"to\":\"{relative}\"}}]}}"),
    )
    .unwrap();

    assert!(recover_stale_staging(&root).is_empty());
    assert_eq!(fs::read(&staged).unwrap(), b"owned by journal");
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn recovery_names_never_overwrite_existing_files() {
    let root = vault();
    let directory = root.join(".amby/recovery/staging");
    fs::create_dir_all(&directory).unwrap();
    fs::write(directory.join("keep.txt"), b"keep").unwrap();
    for number in 0..3 {
        let staged = root.join(format!("Notes/.a.md.amby-tmp-1-{number}"));
        fs::write(&staged, format!("content {number}")).unwrap();
        age(&staged, 2 * DAY);
    }
    let recovered = recover_stale_staging(&root);
    assert_eq!(recovered.len(), 3);
    let mut contents = recovered
        .iter()
        .map(|item| fs::read_to_string(&item.recovered).unwrap())
        .collect::<Vec<_>>();
    contents.sort();
    assert_eq!(contents, ["content 0", "content 1", "content 2"]);
    assert_eq!(fs::read(directory.join("keep.txt")).unwrap(), b"keep");
    // A second pass finds nothing and changes nothing.
    assert!(recover_stale_staging(&root).is_empty());
    fs::remove_dir_all(root).unwrap();
}

/// Put a recovered staging file (and its origin label) where the recovery pass puts them,
/// including a decoy that looks like a note and one that looks like an editor draft.
fn plant_recovered(root: &Path) {
    let directory = root.join(".amby/recovery/staging");
    fs::create_dir_all(&directory).unwrap();
    fs::write(
        directory.join("01ARZ3NDEKTSV4RRFFQ69G5FAV.a.md.amby-tmp-1-2"),
        "# Hidden\nstagingtoken",
    )
    .unwrap();
    fs::write(
        directory.join("01ARZ3NDEKTSV4RRFFQ69G5FAV.origin.txt"),
        "a.md\n",
    )
    .unwrap();
    fs::write(directory.join("decoy.md"), "# Decoy\nstagingtoken").unwrap();
    fs::write(directory.join("decoy.json"), "{\"not\":\"a draft\"}").unwrap();
}

#[test]
fn recovered_staging_is_not_indexed_searched_or_shown_in_the_tree() {
    let root = vault();
    fs::write(root.join("Notes/Visible.md"), "# Visible\nvisibletoken").unwrap();
    plant_recovered(&root);

    let conn = crate::index::open_connection(&root).unwrap();
    for _ in 0..2 {
        let loaded = crate::index::load_vault(&conn, &root).unwrap();
        assert_eq!(loaded.notes.len(), 1, "{:?}", loaded.notes);
        assert_eq!(loaded.notes[0].title, "Visible");
        let rendered = format!("{:?}", loaded.tree);
        assert!(rendered.contains("Visible"));
        assert!(!rendered.contains("/.amby") && !rendered.contains("decoy"));
        assert!(!rendered.contains("Hidden") && !rendered.contains("origin"));
        let hidden: i64 = conn
            .query_row(
                "SELECT count(*) FROM notes_fts WHERE notes_fts MATCH 'stagingtoken'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(hidden, 0);
    }
    drop(conn);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn recovery_sweep_leaves_recovered_staging_untouched() {
    let root = vault();
    plant_recovered(&root);
    let directory = root.join(".amby/recovery/staging");
    let before = fs::read_dir(&directory).unwrap().count();

    assert_eq!(crate::recovery::sweep_expired_recovery(&root).unwrap(), 0);
    assert!(crate::recovery::list_recovery(&root).unwrap().is_empty());

    assert_eq!(fs::read_dir(&directory).unwrap().count(), before);
    assert_eq!(
        fs::read(directory.join("01ARZ3NDEKTSV4RRFFQ69G5FAV.a.md.amby-tmp-1-2")).unwrap(),
        b"# Hidden\nstagingtoken"
    );
    fs::remove_dir_all(root).unwrap();
}

fn recover_one(root: &Path, relative: &str, bytes: &[u8]) -> String {
    let staged = root.join(relative);
    fs::create_dir_all(staged.parent().unwrap()).unwrap();
    fs::write(&staged, bytes).unwrap();
    age(&staged, 2 * DAY);
    // By the moved file, not by the first entry of the list: two files recovered in the same
    // millisecond are listed in a random order.
    let recovered = recover_stale_staging(root);
    assert_eq!(recovered.len(), 1);
    let name = recovered[0]
        .recovered
        .file_name()
        .unwrap()
        .to_str()
        .unwrap();
    split_recovered_name(name).unwrap().0
}

#[test]
fn listing_shows_origin_size_time_and_text_preview() {
    let root = vault();
    recover_one(&root, "Notes/.a.md.amby-tmp-12-3", "héllo\n".as_bytes());
    let entries = list_recovered_staging(&root).unwrap();
    assert_eq!(entries.len(), 1);
    let entry = &entries[0];
    assert_eq!(
        entry.original_path.as_deref(),
        Some("Notes/.a.md.amby-tmp-12-3")
    );
    assert_eq!(entry.file_name, ".a.md.amby-tmp-12-3");
    assert_eq!(entry.size_bytes, 7);
    assert_eq!(entry.preview.as_deref(), Some("héllo\n"));
    assert!(entry.recovered_at_ms > 0);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn listing_without_origin_label_or_with_binary_content() {
    let root = vault();
    let id = recover_one(&root, "Notes/.b.bin.amby-tmp-1-1", b"\xff\xfe\x00");
    fs::remove_file(root.join(format!(".amby/recovery/staging/{id}.origin.txt"))).unwrap();
    let entries = list_recovered_staging(&root).unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].original_path, None);
    assert_eq!(entries[0].preview, None);
    // No recovery folder at all is an empty list, not an error.
    let empty = vault();
    assert!(list_recovered_staging(&empty).unwrap().is_empty());
    fs::remove_dir_all(root).unwrap();
    fs::remove_dir_all(empty).unwrap();
}

#[test]
fn restore_copy_never_overwrites_and_takes_the_next_free_name() {
    let root = vault();
    let id = recover_one(&root, "Notes/.a.md.amby-tmp-12-3", b"recovered");
    fs::write(root.join("Notes/a.md"), b"current").unwrap();
    assert_eq!(
        restore_recovered_staging_copy(&root, &id).unwrap(),
        "Notes/a (recovered).md"
    );
    assert_eq!(
        restore_recovered_staging_copy(&root, &id).unwrap(),
        "Notes/a (recovered 2).md"
    );
    assert_eq!(fs::read(root.join("Notes/a.md")).unwrap(), b"current");
    assert_eq!(
        fs::read(root.join("Notes/a (recovered 2).md")).unwrap(),
        b"recovered"
    );
    // The entry stays until the person removes it.
    assert_eq!(list_recovered_staging(&root).unwrap().len(), 1);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn restore_without_a_usable_origin_goes_to_the_vault_root() {
    let root = vault();
    let staged = root.join(format!(".amby-tmp-cli-{}", ulid::Ulid::generate()));
    fs::write(&staged, b"cli").unwrap();
    age(&staged, 2 * DAY);
    recover_stale_staging(&root);
    let id = list_recovered_staging(&root).unwrap()[0].id.clone();
    assert_eq!(
        restore_recovered_staging_copy(&root, &id).unwrap(),
        "Recovered file (recovered)"
    );
    // A label that points into .amby is not trusted either.
    let id = recover_one(&root, "Notes/.c.md.amby-tmp-5-5", b"x");
    let label = root.join(format!(".amby/recovery/staging/{id}.origin.txt"));
    fs::write(label, "../../etc/.c.md.amby-tmp-5-5\n").unwrap();
    let path = restore_recovered_staging_copy(&root, &id).unwrap();
    assert_eq!(path, "c (recovered).md");
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn delete_removes_only_the_selected_pair() {
    let root = vault();
    let first = recover_one(&root, "Notes/.a.md.amby-tmp-12-3", b"one");
    let second = recover_one(&root, "Notes/.b.md.amby-tmp-12-4", b"two");
    assert_ne!(first, second);
    delete_recovered_staging(&root, &first).unwrap();
    let left = list_recovered_staging(&root).unwrap();
    assert_eq!(left.len(), 1);
    assert_eq!(left[0].id, second);
    let names = fs::read_dir(root.join(".amby/recovery/staging"))
        .unwrap()
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().to_string())
        .collect::<Vec<_>>();
    assert!(names.iter().all(|name| !name.starts_with(&first)));
    assert_eq!(names.len(), 2);
    assert!(delete_recovered_staging(&root, &first).is_err());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn ids_that_are_not_listed_ulids_are_refused() {
    let root = vault();
    recover_one(&root, "Notes/.a.md.amby-tmp-12-3", b"one");
    fs::write(root.join("Notes/secret.md"), b"keep").unwrap();
    for bad in [
        "../../Notes/secret.md",
        "..",
        "",
        "01ARZ3NDEKTSV4RRFFQ69G5FA",
        "01arz3ndektsv4rrffq69g5fav",
        "01ARZ3NDEKTSV4RRFFQ69G5FAV",
    ] {
        assert!(delete_recovered_staging(&root, bad).is_err(), "{bad}");
        assert!(restore_recovered_staging_copy(&root, bad).is_err(), "{bad}");
    }
    assert!(root.join("Notes/secret.md").exists());
    assert_eq!(list_recovered_staging(&root).unwrap().len(), 1);
    fs::remove_dir_all(root).unwrap();
}

#[cfg(unix)]
#[test]
fn a_symlink_in_the_recovery_folder_is_neither_listed_nor_followed() {
    let root = vault();
    let id = recover_one(&root, "Notes/.a.md.amby-tmp-12-3", b"one");
    let outside = root.join("Notes/outside.md");
    fs::write(&outside, b"outside").unwrap();
    let link_id = ulid::Ulid::generate().to_string();
    let link = root.join(format!(".amby/recovery/staging/{link_id}.x.amby-tmp-1-1"));
    std::os::unix::fs::symlink(&outside, &link).unwrap();
    let entries = list_recovered_staging(&root).unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].id, id);
    assert!(delete_recovered_staging(&root, &link_id).is_err());
    assert!(outside.exists());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn restored_names_cannot_smuggle_a_windows_path_or_an_internal_folder() {
    let root = vault();
    let id = recover_one(&root, "Notes/.a.md.amby-tmp-12-3", b"copy");
    let label = root.join(format!(".amby/recovery/staging/{id}.origin.txt"));
    fs::write(&label, r".C:\outside\note.md.amby-tmp-12-3").unwrap();
    assert_eq!(
        restore_recovered_staging_copy(&root, &id).unwrap(),
        "Recovered file (recovered)"
    );
    fs::create_dir_all(root.join("Notes/.git")).unwrap();
    fs::write(&label, "Notes/.git/.config.amby-tmp-12-3").unwrap();
    assert_eq!(
        restore_recovered_staging_copy(&root, &id).unwrap(),
        "config (recovered)"
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn ambiguous_recovery_ids_cannot_delete_or_copy_an_arbitrary_file() {
    let root = vault();
    let id = recover_one(&root, "Notes/.a.md.amby-tmp-12-3", b"one");
    let folder = root.join(DESTINATION);
    fs::write(folder.join(format!("{id}.b.md.amby-tmp-99-9")), b"two").unwrap();
    assert!(delete_recovered_staging(&root, &id).is_err());
    assert!(restore_recovered_staging_copy(&root, &id).is_err());
    assert_eq!(fs::read_dir(folder).unwrap().count(), 3);
    fs::remove_dir_all(root).unwrap();
}
