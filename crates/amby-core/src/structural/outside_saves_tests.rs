//! A program that does not know Amby's locks saves a note while a rename or a move runs. Its text
//! stays, the links follow the move, and the vault never waits for a recovery that cannot succeed.
use std::fs;
use std::path::{Path, PathBuf};

use super::*;
use crate::atomic_fs;

const HUB: &str = "See [[Old]] and [[Old|label]].\n";
const REWRITTEN: &str = "See [[New]] and [[New|label]].\n";

struct Vault(PathBuf);

impl Vault {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("amby-outside-{}", ulid::Ulid::generate()));
        fs::create_dir_all(root.join(".amby")).unwrap();
        let vault = Self(root.canonicalize().unwrap());
        vault.put("Old.md", "# Old\n");
        vault.put("Hub.md", HUB);
        vault
    }

    fn put(&self, name: &str, text: &str) {
        fs::create_dir_all(self.0.join(name).parent().unwrap()).unwrap();
        fs::write(self.0.join(name), text).unwrap();
    }

    fn read(&self, name: &str) -> String {
        fs::read_to_string(self.0.join(name)).unwrap()
    }

    fn rename(&self) -> Result<Outcome, &'static str> {
        execute(
            &self.0,
            Operation::Rename {
                path: "Old.md",
                name: "New",
            },
            false,
        )
    }

    fn assert_nothing_pending(&self) {
        assert_eq!(recovery_pending(&self.0), Ok(false));
        assert!(!self.0.join(".amby/recovery/cli/cursor").exists());
    }
}

impl Drop for Vault {
    fn drop(&mut self) {
        atomic_fs::clear_atomic_write_failure();
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn save(path: &Path, text: &str) -> impl FnOnce() + 'static {
    let (path, text) = (path.to_path_buf(), text.to_owned());
    move || fs::write(path, text).unwrap()
}

#[test]
fn a_linked_note_saved_during_a_rename_keeps_its_text_and_gets_the_new_links() {
    let vault = Vault::new();
    let hub = vault.0.join("Hub.md");
    atomic_fs::before_replacing(&hub, save(&hub, &format!("{HUB}Outside\n")));
    vault.rename().unwrap();
    assert_eq!(vault.read("Hub.md"), format!("{REWRITTEN}Outside\n"));
    vault.assert_nothing_pending();
}

#[cfg(target_os = "macos")]
#[test]
fn a_linked_note_saved_at_the_instant_of_replacement_is_not_lost() {
    let vault = Vault::new();
    let hub = vault.0.join("Hub.md");
    atomic_fs::before_swapping(&hub, save(&hub, &format!("{HUB}Outside\n")));
    vault.rename().unwrap();
    assert_eq!(vault.read("Hub.md"), format!("{REWRITTEN}Outside\n"));
    vault.assert_nothing_pending();
}

#[test]
fn a_linked_note_deleted_during_a_rename_does_not_block_the_vault() {
    let vault = Vault::new();
    let hub = vault.0.join("Hub.md");
    let gone = hub.clone();
    atomic_fs::before_replacing(&hub, move || fs::remove_file(gone).unwrap());
    vault.rename().unwrap();
    assert!(!hub.exists());
    assert!(vault.0.join("New.md").exists());
    vault.assert_nothing_pending();
}

#[test]
fn an_edit_after_a_stop_at_any_write_is_kept_by_recovery() {
    let mut stopped = 0;
    for after_publish in [false, true] {
        for nth in 1..=12 {
            let vault = Vault::new();
            // The path of the canvas gets longer, so rewriting it twice would show.
            vault.put("Box/Keep.md", "keep\n");
            vault.put("Board.canvas", r#"{"nodes":[{"file":"Old.md"}]}"#);
            atomic_fs::inject_nth_atomic_write_failure(nth, after_publish);
            let outcome = execute(
                &vault.0,
                Operation::Move {
                    path: "Old.md",
                    folder: "Box",
                },
                false,
            );
            atomic_fs::clear_atomic_write_failure();
            if outcome.is_ok() {
                continue;
            }
            stopped += 1;
            for name in ["Hub.md", "Board.canvas"] {
                let text = vault.read(name);
                vault.put(name, &format!("{text}\nOutside\n"));
            }
            if vault.0.join("Box/Old.md").exists() {
                vault.put("Box/Old.md", "# Old\nOutside\n");
            }
            recover(&vault.0).unwrap_or_else(|error| panic!("write {nth}: {error}"));
            vault.assert_nothing_pending();
            assert!(vault.read("Hub.md").ends_with("Outside\n"));
            let board = vault.read("Board.canvas");
            assert!(board.ends_with("Outside\n"));
            let expected = if vault.0.join("Box/Old.md").exists() {
                r#""file":"Box/Old.md""#
            } else {
                r#""file":"Old.md""#
            };
            assert!(board.contains(expected), "write {nth}: {board}");
        }
    }
    assert!(stopped > 4, "the faults must reach the operation");
}

#[test]
fn a_note_changed_before_its_own_move_cancels_the_rename() {
    let vault = Vault::new();
    let note = vault.0.join("Old.md");
    let _text = crate::paths::lock_text_write(&vault.0).unwrap();
    let operation = Operation::Rename {
        path: "Old.md",
        name: "New",
    };
    let (_, steps) = plan::prepare(&vault.0, operation).unwrap();
    fs::write(&note, "# Old\nOutside\n").unwrap();
    assert_eq!(journal::start(&vault.0, steps), Err("mutationConflict"));
    assert_eq!(vault.read("Old.md"), "# Old\nOutside\n");
    assert_eq!(vault.read("Hub.md"), HUB);
    assert!(!vault.0.join("New.md").exists());
    vault.assert_nothing_pending();
}

#[test]
fn a_journal_whose_first_move_never_happened_no_longer_blocks_the_vault() {
    let vault = Vault::new();
    vault.put(
        ".amby/recovery/cli/structural.json",
        &serde_json::json!({ "version": 1, "steps": [{
            "kind": "move", "from": "Old.md", "to": "New.md", "digest": "0".repeat(64),
        }]})
        .to_string(),
    );
    assert_eq!(recover(&vault.0), Ok(true));
    assert_eq!(vault.read("Old.md"), "# Old\n");
    vault.assert_nothing_pending();
}

#[test]
fn the_title_of_a_renamed_note_saved_meanwhile_is_updated_in_the_new_text() {
    let vault = Vault::new();
    vault.put("Old.md", "---\namby-title: Old\n---\nBody\n");
    let new = vault.0.join("New.md");
    let outside = "---\namby-title: Old\n---\nBody\nOutside\n";
    atomic_fs::before_replacing(&new, save(&new, outside));
    vault.rename().unwrap();
    assert_eq!(
        vault.read("New.md"),
        "---\namby-title: New\n---\nBody\nOutside\n"
    );
    vault.assert_nothing_pending();
}
