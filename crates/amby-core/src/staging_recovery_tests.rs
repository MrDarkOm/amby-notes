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
