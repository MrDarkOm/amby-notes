//! The exact text of every refusal of the archive: it crosses IPC, where it is classified into a
//! `StorageErrorCode`, so it has to stay byte for byte.
use std::fs;

use super::test_support::{FakeTrash, Vault};
use super::*;

fn text<T, E: std::fmt::Display>(result: Result<T, E>) -> String {
    result
        .err()
        .expect("the operation must be refused")
        .to_string()
}

#[test]
fn a_damaged_record_is_refused_with_the_same_sentences() {
    for (bytes, expected) in [
        (&b"[]"[..], "An archive record is not an object"),
        (b"{}", "An archive record has no `path`"),
        (
            br#"{"path":"a.md"}"#,
            "An archive record has no `archivedAtMs`",
        ),
    ] {
        assert_eq!(text(ArchiveMeta::parse(bytes)), expected);
    }
    let parse = serde_json::from_slice::<serde_json::Value>(b"not json")
        .unwrap_err()
        .to_string();
    assert_eq!(text(ArchiveMeta::parse(b"not json")), parse);
}

#[test]
fn archive_operations_refuse_with_the_same_sentences() {
    let vault = Vault::new();
    let root = vault.root.clone();
    let trash = FakeTrash::taking();
    let destination = root.join("Back.md");
    for bad in ["../x", ".meta", ".meta/a.json"] {
        assert_eq!(text(restore(&root, bad)), "Invalid archive identifier");
        assert_eq!(
            text(restore_exact(&root, bad, &destination)),
            "Invalid archive identifier"
        );
        assert_eq!(
            text(read_preview(&root, bad, "")),
            "Invalid archive identifier"
        );
    }
    fs::create_dir_all(archive_root(&root)).unwrap();
    assert_eq!(text(restore(&root, "Gone.md")), "Archive entry not found");
    assert_eq!(
        text(restore_exact(&root, "Gone.md", &destination)),
        "Archive entry not found"
    );
    assert_eq!(
        text(purge(&root, "Gone.md", DeleteMode::Permanent, &trash)),
        "Archive entry not found"
    );

    let note = vault.put("Note.md", b"note");
    move_to_archive(&root, &note).unwrap();
    assert_eq!(
        text(read_preview(&root, "Note.md", "below")),
        "An archived file has nothing below it"
    );

    // The text of the trash's own refusal comes through unchanged.
    let outside = Vault::new();
    let elsewhere = outside.put("Out.md", b"out");
    assert_eq!(
        text(move_to_archive(&root, &elsewhere)),
        "Cannot trash a path outside the vault"
    );
    assert_eq!(
        text(move_to_archive(&root, &root)),
        "The vault itself cannot be deleted"
    );
}
