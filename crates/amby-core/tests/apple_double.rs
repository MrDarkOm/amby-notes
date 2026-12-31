//! On a disk without extended attributes (exFAT, FAT, many network folders) macOS keeps them in a
//! companion file next to each file: `._Note.md` for `Note.md`. The companions are the system's:
//! they are never a note, a journal or a database file.

use amby_core::vault_context::VaultContext;
use std::fs;
use std::path::{Path, PathBuf};

const COMPANION: &[u8] = b"\x00\x05\x16\x07\x00\x02\x00\x00Mac OS X        \x00\x02";

struct Vault(PathBuf);

impl Vault {
    fn new() -> Self {
        let path =
            std::env::temp_dir().join(format!("amby-apple-double-{}", ulid::Ulid::generate()));
        fs::create_dir_all(&path).expect("create test vault");
        Self(path.canonicalize().expect("resolve test vault"))
    }

    fn open(&self) -> Result<(), String> {
        let context = VaultContext::new();
        context
            .activate(
                self.0.to_str().expect("UTF-8 test path"),
                |_| Ok(()),
                |_, _| (),
            )
            .map_err(|error| error.to_string())
    }
}

impl Drop for Vault {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// A companion next to every file and folder, as macOS leaves them on exFAT.
fn add_companions(dir: &Path) {
    let entries: Vec<_> = fs::read_dir(dir)
        .expect("list test folder")
        .flatten()
        .collect();
    for entry in entries {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with("._") {
            continue;
        }
        if entry.file_type().expect("entry type").is_dir() {
            add_companions(&entry.path());
        }
        fs::write(dir.join(format!("._{name}")), COMPANION).expect("write companion");
    }
}

#[test]
fn a_vault_with_companion_files_opens_again() {
    let vault = Vault::new();
    fs::write(vault.0.join("Note.md"), "# Note\n").unwrap();
    amby_core::vault_index::apply_id_migration(&vault.0).expect("give the note an identity");
    vault.open().expect("first opening");
    let journals = vault.0.join(".amby/migrations");
    assert!(
        fs::read_dir(&journals)
            .unwrap()
            .flatten()
            .any(|entry| entry.path().extension().is_some_and(|ext| ext == "json")),
        "a finished journal stays"
    );
    add_companions(&vault.0);

    vault.open().expect("second opening");
    vault.open().expect("third opening");
    assert_eq!(fs::read(vault.0.join("._Note.md")).unwrap(), COMPANION);
}

#[test]
fn a_journal_that_cannot_be_read_still_keeps_the_vault_closed() {
    let vault = Vault::new();
    fs::write(vault.0.join("Note.md"), "# Note\n").unwrap();
    amby_core::vault_index::apply_id_migration(&vault.0).expect("give the note an identity");
    vault.open().expect("first opening");
    fs::write(vault.0.join(".amby/migrations/broken.json"), COMPANION).unwrap();

    assert!(vault.open().is_err());
}

#[test]
fn a_companion_file_is_not_an_added_item_when_a_move_is_undone() {
    let vault = Vault::new();
    let target = vault.0.join("Target.md");
    let group = vault.0.join("Target");
    fs::create_dir_all(&group).unwrap();
    for name in ["Target.md", "Moved.md", "._Target.md", "._Moved.md"] {
        fs::write(group.join(name), "text").unwrap();
    }
    let changes = [amby_core::model::PathChange {
        old_path: target.to_string_lossy().into_owned(),
        new_path: group.join("Target.md").to_string_lossy().into_owned(),
    }];
    let check =
        || amby_core::undo::check_move_target(&target, &vault.0.join("Moved.md"), &changes).is_ok();
    assert!(check());
    fs::write(group.join("Added.md"), "text").unwrap();
    assert!(!check());
}
