//! What plugins may do with notes and attachments: inside the vault, never over another file.

use crate::commands::plugin_notes::{
    add_attachment_inner, create_inner, list_inner, read_attachment_inner, TOO_LARGE,
};
use crate::storage_error::StorageErrorCode;
use crate::vault_context::VaultContext;
use crate::watcher::WatcherState;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use std::fs;
use std::path::PathBuf;
use ulid::Ulid;

const NOTE_ID: &str = "01JC0000000000000000000009";

struct Vault {
    root: PathBuf,
    context: VaultContext,
    watcher: WatcherState,
}

impl Vault {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("amby-plugin-notes-{}", Ulid::generate()));
        fs::create_dir_all(root.join("Projects")).unwrap();
        fs::write(
            root.join("Projects/Plan.md"),
            format!("---\namby-id: {NOTE_ID}\n---\nText\n"),
        )
        .unwrap();
        fs::write(root.join("Sketch.excalidraw.md"), "drawing").unwrap();
        let root = root.canonicalize().unwrap();
        let context = VaultContext::new();
        context
            .activate(root.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();
        Self {
            root,
            context,
            watcher: WatcherState::new(),
        }
    }

    fn create(&self, folder: &str, title: &str, text: &str) -> Result<String, StorageErrorCode> {
        create_inner(&self.context, &self.watcher, folder, title.into(), text)
            .map(|(note, _)| note.path)
            .map_err(|error| error.code)
    }
}

impl Drop for Vault {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

#[test]
fn a_new_note_has_its_text_and_id_and_is_listed() {
    let vault = Vault::new();
    assert_eq!(
        vault.create("Import/2026", " Report ", "# Report\n"),
        Ok("Import/2026/Report.md".into())
    );
    let text = fs::read_to_string(vault.root.join("Import/2026/Report.md")).unwrap();
    assert!(text.starts_with("---\namby-id: ") && text.ends_with("# Report\n"));
    let notes = list_inner(&vault.context).unwrap();
    let paths: Vec<_> = notes.iter().map(|note| note.path.as_str()).collect();
    assert_eq!(paths, ["Import/2026/Report.md", "Projects/Plan.md"]);
    assert_eq!(notes[1].id, NOTE_ID);
    assert_eq!(notes[1].title, "Plan");
}

#[test]
fn a_note_is_never_created_over_another_or_outside_the_vault() {
    let vault = Vault::new();
    assert_eq!(
        vault.create("Projects", "Plan", "new"),
        Err(StorageErrorCode::AlreadyExists)
    );
    for folder in [
        "..",
        "Projects/../..",
        "/tmp",
        ".amby",
        "Projects/.git",
        "a//b",
        "C:",
    ] {
        assert_eq!(
            vault.create(folder, "Escape", "x"),
            Err(StorageErrorCode::InvalidPath),
            "{folder}"
        );
    }
    assert!(vault.create("Projects", "../Escape", "x").is_err());
    // An ID belongs to one note only.
    assert!(vault
        .create("", "Copy", &format!("---\namby-id: {NOTE_ID}\n---\nText"))
        .is_err());
    assert!(!vault.root.join("Copy.md").exists());
}

#[test]
fn an_attachment_is_stored_linked_and_read_back() {
    let vault = Vault::new();
    let add = |name: &str| {
        add_attachment_inner(
            &vault.context,
            &vault.watcher,
            NOTE_ID,
            name,
            &BASE64.encode(b"%PDF-1"),
        )
    };
    let first = add("My report [1].pdf").unwrap();
    let second = add("My report [1].pdf").unwrap();
    assert_ne!(first.path, second.path);
    assert!(
        first.markdown.starts_with("[My report _1_.pdf](") && first.path.ends_with(".pdf"),
        "{first:?}"
    );
    assert_eq!(
        read_attachment_inner(&vault.root, &first.path).unwrap(),
        BASE64.encode(b"%PDF-1")
    );
    for name in ["", "../x.pdf", "a/b.pdf"] {
        assert_eq!(add(name).unwrap_err().code, StorageErrorCode::InvalidPath);
    }
}

#[test]
fn an_attachment_needs_an_existing_note_and_a_size_within_the_limit() {
    let vault = Vault::new();
    let add = |id: &str, data: &str| {
        add_attachment_inner(&vault.context, &vault.watcher, id, "a.bin", data).unwrap_err()
    };
    assert_eq!(add("missing", "AAAA").code, StorageErrorCode::NotFound);
    let large = "A".repeat(crate::bundle::MAX_PASTED_BYTES / 3 * 4 + 16);
    assert_eq!(add(NOTE_ID, &large).detail, TOO_LARGE);
    assert_eq!(add(NOTE_ID, "not base64!").detail, "invalidData");
}

#[test]
fn only_visible_files_that_are_not_notes_are_read() {
    let vault = Vault::new();
    fs::create_dir_all(vault.root.join(".amby")).unwrap();
    fs::write(vault.root.join(".amby/workspace.json"), "{}").unwrap();
    let code = |path: &str| read_attachment_inner(&vault.root, path).unwrap_err().code;
    for path in [
        ".amby/workspace.json",
        "../x.png",
        "/etc/hosts",
        "Projects/Plan.md",
        "",
    ] {
        assert_eq!(code(path), StorageErrorCode::InvalidPath, "{path}");
    }
    assert_eq!(code("Projects/none.png"), StorageErrorCode::NotFound);
    let large = fs::File::create(vault.root.join("large.bin")).unwrap();
    large
        .set_len(crate::bundle::MAX_PASTED_BYTES as u64 + 1)
        .unwrap();
    assert_eq!(
        read_attachment_inner(&vault.root, "large.bin")
            .unwrap_err()
            .detail,
        TOO_LARGE
    );
}

#[test]
fn plugin_read_is_bound_to_the_original_activation_even_after_returning() {
    use crate::commands::plugin_notes::read_inner;
    let vault = Vault::new();
    let db = &vault.context;
    let first = db.generation().unwrap();
    let original = read_inner(db, NOTE_ID, first).unwrap();
    assert!(original.content.contains("Text"));
    assert_eq!(
        PathBuf::from(original.path),
        vault.root.join("Projects/Plan.md")
    );
    let other = vault.root.with_extension("other");
    fs::create_dir(&other).unwrap();
    let path = other.join("Other.md");
    let bytes = format!("---\namby-id: {NOTE_ID}\n---\nOther body\n");
    fs::write(&path, &bytes).unwrap();
    db.activate(other.to_str().unwrap(), |_| Ok(()), |_, _| ())
        .unwrap();
    let second = db.generation().unwrap();
    assert_eq!(
        read_inner(db, NOTE_ID, first).err().unwrap().detail,
        "vaultChanged"
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), bytes);
    assert!(read_inner(db, NOTE_ID, second)
        .unwrap()
        .content
        .contains("Other body"));
    db.activate(vault.root.to_str().unwrap(), |_| Ok(()), |_, _| ())
        .unwrap();
    assert_eq!(
        read_inner(db, NOTE_ID, first).err().unwrap().detail,
        "vaultChanged"
    );
    fs::remove_dir_all(other).unwrap();
}
