//! The exact text of every refusal of the trash: it crosses IPC, where it is classified into a
//! `StorageErrorCode`, so it has to stay byte for byte.
use super::*;

fn scratch() -> PathBuf {
    let path = std::env::temp_dir().join(format!("amby-trash-errors-{}", Ulid::generate()));
    fs::create_dir_all(&path).unwrap();
    path.canonicalize().unwrap()
}

fn text<T, E: std::fmt::Display>(result: Result<T, E>) -> String {
    result
        .err()
        .expect("the operation must be refused")
        .to_string()
}

/// What the standard library says about a missing file, on the OS the test runs on.
fn missing(path: &Path) -> String {
    fs::metadata(path).unwrap_err().to_string()
}

#[test]
fn moving_to_the_trash_refuses_with_the_same_sentences() {
    let vault = scratch();
    let outside = scratch();
    fs::write(outside.join("Out.md"), "out").unwrap();
    fs::create_dir_all(vault.join("Folder")).unwrap();
    fs::create_dir_all(vault.join(".amby")).unwrap();
    for (path, scope, expected) in [
        (
            vault.join("Folder"),
            TrashScope::ExactFile,
            "Exact deletion requires a file",
        ),
        (
            outside.join("Out.md"),
            TrashScope::Item,
            "Cannot trash a path outside the vault",
        ),
        (
            vault.clone(),
            TrashScope::Item,
            "The vault itself cannot be deleted",
        ),
        (
            vault.join(".amby"),
            TrashScope::Item,
            "Service files cannot be deleted",
        ),
    ] {
        assert_eq!(
            text(preview_move_to_trash_scoped(&vault, &path, scope)),
            expected
        );
        assert_eq!(
            text(delete_permanently_scoped(&vault, &path, scope)),
            expected
        );
    }
    let gone = vault.join("Gone.md");
    assert_eq!(text(preview_move_to_trash(&vault, &gone)), missing(&gone));
    let _ = fs::remove_dir_all(vault);
    let _ = fs::remove_dir_all(outside);
}

#[cfg(unix)]
#[test]
fn a_link_is_not_deleted_for_good() {
    let vault = scratch();
    std::os::unix::fs::symlink(vault.join("Target.md"), vault.join("Link.md")).unwrap();
    assert_eq!(
        text(reject_symlink_for_permanent_delete(&vault.join("Link.md"))),
        "Refusing to permanently delete a symbolic link: it would remove its target. \
         Delete the link itself in the file manager."
    );
    let _ = fs::remove_dir_all(vault);
}

#[test]
fn restoring_previewing_and_purging_refuse_with_the_same_sentences() {
    let vault = scratch();
    let trash = root(&vault);
    fs::create_dir_all(&trash).unwrap();
    assert_eq!(
        text(preview_restore(&vault, "../bad")),
        "Invalid trash identifier"
    );
    assert_eq!(text(restore(&vault, "../bad")), "Invalid trash identifier");
    assert_eq!(text(purge(&vault, "../bad")), "Invalid trash identifier");
    assert_eq!(
        text(read_preview(&vault, "../bad", "")),
        "Invalid trash identifier"
    );

    let id = Ulid::generate().to_string();
    let manifest = manifest_path(&trash, &id);
    assert_eq!(text(purge(&vault, &id)), "Trash entry not found");
    assert_eq!(text(preview_restore(&vault, &id)), missing(&manifest));

    fs::write(&manifest, "not json").unwrap();
    let parse = serde_json::from_slice::<TrashEntry>(b"not json")
        .unwrap_err()
        .to_string();
    assert_eq!(text(preview_restore(&vault, &id)), parse);
    assert_eq!(text(read_preview(&vault, &id, "")), parse);

    fs::write(&manifest, vec![b' '; 64 * 1024 + 1]).unwrap();
    assert_eq!(
        text(read_preview(&vault, &id, "")),
        "Trash manifest is too large"
    );

    let write = |id_inside: &str, name: &str| {
        let entry = TrashEntry {
            id: id_inside.to_owned(),
            original_path: "Note.md".to_owned(),
            deleted_at_ms: 1,
            name: name.to_owned(),
        };
        fs::write(&manifest, serde_json::to_vec(&entry).unwrap()).unwrap();
    };
    write("other", "Note.md");
    assert_eq!(text(preview_restore(&vault, &id)), "Invalid trash manifest");
    assert_eq!(
        text(read_preview(&vault, &id, "")),
        "Invalid trash manifest"
    );
    write(&id, "..");
    assert_eq!(text(preview_restore(&vault, &id)), "Invalid trash manifest");

    write(&id, "Note.md");
    fs::create_dir_all(trash.join(&id)).unwrap();
    fs::write(trash.join(&id).join("Note.md"), "kept").unwrap();
    assert_eq!(
        text(read_preview(&vault, &id, "a\\b")),
        "Unsafe archive preview path"
    );
    fs::write(vault.join("Note.md"), "new").unwrap();
    assert_eq!(
        text(preview_restore(&vault, &id)),
        format!(
            "Cannot restore because the original path is occupied: {}",
            vault.join("Note.md").display()
        )
    );
    let _ = fs::remove_dir_all(vault);
}
