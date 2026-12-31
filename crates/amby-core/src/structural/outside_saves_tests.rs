//! A program that does not know Amby's locks saves a note while a rename or a move runs. Its text
//! stays, the links follow the move, and the vault never waits for a recovery that cannot succeed.
use std::fs;
use std::path::{Path, PathBuf};

use super::*;
use crate::atomic_fs;

const HUB: &str = "See [[Old]] and [[Old|label]].\n";
const REWRITTEN: &str = "See [[New]] and [[New|label]].\n";
const ID_OLD: &str = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const ID_OTHER: &str = "01ARZ3NDEKTSV4RRFFQ69G5FAW";
const ID_HUB: &str = "01ARZ3NDEKTSV4RRFFQ69G5FAX";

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
            let old_text = format!("---\namby-id: {ID_OLD}\n---\n# Old\n");
            vault.put("Old.md", &old_text);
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
                vault.put("Box/Old.md", &format!("{old_text}Outside\n"));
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
    vault.put(
        "Old.md",
        &format!("---\namby-id: {ID_OLD}\namby-title: Old\n---\nBody\n"),
    );
    let new = vault.0.join("New.md");
    let outside = format!("---\namby-id: {ID_OLD}\namby-title: Old\n---\nBody\nOutside\n");
    atomic_fs::before_replacing(&new, save(&new, &outside));
    vault.rename().unwrap();
    assert_eq!(
        vault.read("New.md"),
        format!("---\namby-id: {ID_OLD}\namby-title: New\n---\nBody\nOutside\n")
    );
    vault.assert_nothing_pending();
}

fn setup_titled_rename(vault: &Vault) -> (String, String, String, Vec<journal::Step>) {
    let note = format!("---\namby-id: {ID_OLD}\namby-title: Note\n---\nNote body\n");
    let other = format!("---\namby-id: {ID_OTHER}\namby-title: Other\n---\nOther body\n");
    let hub = format!("---\namby-id: {ID_HUB}\n---\nSee [[Note]] and [[Note|label]].\n");
    let _ = fs::remove_file(vault.0.join("Old.md"));
    vault.put("Note.md", &note);
    vault.put("Other.md", &other);
    vault.put("Hub.md", &hub);
    crate::history::snapshot_before_structural_write(
        &vault.0,
        &vault.0.join("Note.md"),
        b"newer",
        ulid::Ulid::generate(),
    )
    .unwrap();
    let (_, steps) = plan::prepare(
        &vault.0,
        Operation::Rename {
            path: "Note.md",
            name: "Renamed",
        },
    )
    .unwrap();
    (note, other, hub, steps)
}

fn write_journal(vault: &Vault, value: &serde_json::Value, cursor: Option<usize>) {
    vault.put(".amby/recovery/cli/structural.json", &value.to_string());
    if let Some(cursor) = cursor {
        vault.put(".amby/recovery/cli/cursor", &cursor.to_string());
    }
}

fn strip_move_identities(value: &mut serde_json::Value) {
    if let Some(steps) = value.get_mut("steps").and_then(|s| s.as_array_mut()) {
        for step in steps {
            if let Some(object) = step.as_object_mut() {
                if object.get("kind").and_then(|k| k.as_str()) == Some("move") {
                    object.remove("identity");
                }
            }
        }
    }
}

#[test]
fn interrupted_rename_replaced_by_other_note_stops_before_and_after_cursor_advance() {
    for cursor in [None, Some(1), Some(2), Some(3)] {
        let vault = Vault::new();
        let (note, other, hub, steps) = setup_titled_rename(&vault);
        let value = serde_json::json!({ "version": 1, "steps": steps });
        write_journal(&vault, &value, cursor);
        // Simulate step 0 having moved Note.md -> Renamed.md (and later steps up to `cursor`).
        fs::rename(vault.0.join("Note.md"), vault.0.join("Renamed.md")).unwrap();
        if cursor.unwrap_or(0) >= 2 {
            vault.put(
                "Hub.md",
                &format!("---\namby-id: {ID_HUB}\n---\nSee [[Renamed]] and [[Renamed|label]].\n"),
            );
        }
        if cursor.unwrap_or(0) >= 3 {
            vault.put(
                "Renamed.md",
                &format!("---\namby-id: {ID_OLD}\namby-title: Renamed\n---\nNote body\n"),
            );
        }
        let history_before = vault.read(".amby/history/manifest.json");
        let hub_before_recover = vault.read("Hub.md");
        // Replace Renamed.md outside Amby with Other.md (different amby-id).
        fs::rename(
            vault.0.join("Renamed.md"),
            vault.0.join("SavedElsewhere.md"),
        )
        .unwrap();
        fs::rename(vault.0.join("Other.md"), vault.0.join("Renamed.md")).unwrap();

        assert_eq!(
            recover(&vault.0),
            Err("recoveryRequired"),
            "cursor={cursor:?}"
        );
        assert_eq!(vault.read("Renamed.md"), other, "cursor={cursor:?}");
        assert_eq!(
            vault.read("Hub.md"),
            hub_before_recover,
            "cursor={cursor:?}"
        );
        if cursor.unwrap_or(0) <= 1 {
            assert_eq!(vault.read("Hub.md"), hub, "cursor={cursor:?}");
        }
        if cursor.unwrap_or(0) <= 2 {
            assert_eq!(vault.read("SavedElsewhere.md"), note, "cursor={cursor:?}");
        }
        assert!(
            crate::history::list_snapshots(&vault.0, &vault.0.join("Renamed.md"))
                .unwrap()
                .is_empty(),
            "cursor={cursor:?}"
        );
        assert_eq!(vault.read(".amby/history/manifest.json"), history_before);
        assert_eq!(recovery_pending(&vault.0), Ok(true), "cursor={cursor:?}");
    }
}

#[test]
fn interrupted_rename_preserves_same_id_edit_before_and_after_cursor_advance() {
    for cursor in [None, Some(1)] {
        let vault = Vault::new();
        let (note, _other, _hub, steps) = setup_titled_rename(&vault);
        let value = serde_json::json!({ "version": 1, "steps": steps });
        write_journal(&vault, &value, cursor);
        fs::rename(vault.0.join("Note.md"), vault.0.join("Renamed.md")).unwrap();
        vault.put("Renamed.md", &format!("{note}Outside edit\n"));

        assert_eq!(recover(&vault.0), Ok(true), "cursor={cursor:?}");
        assert_eq!(
            vault.read("Renamed.md"),
            format!("---\namby-id: {ID_OLD}\namby-title: Renamed\n---\nNote body\nOutside edit\n"),
            "cursor={cursor:?}"
        );
        assert_eq!(
            vault.read("Hub.md"),
            format!("---\namby-id: {ID_HUB}\n---\nSee [[Renamed]] and [[Renamed|label]].\n"),
            "cursor={cursor:?}"
        );
        // Original history follows the note. The pre-title outside edit is also retained.
        let snapshots =
            crate::history::list_snapshots(&vault.0, &vault.0.join("Renamed.md")).unwrap();
        let versions: Vec<_> = snapshots
            .iter()
            .map(|entry| crate::history::read_snapshot_bytes(&vault.0, &entry.id).unwrap())
            .collect();
        assert!(versions.contains(&note.as_bytes().to_vec()));
        assert!(versions.contains(&format!("{note}Outside edit\n").into_bytes()));
        vault.assert_nothing_pending();
    }
}

#[test]
fn interrupted_rename_stops_on_ambiguous_or_missing_identity() {
    // 1. Duplicate amby-id inside the vault makes edited destination ambiguous.
    {
        let vault = Vault::new();
        let (note, _other, hub, steps) = setup_titled_rename(&vault);
        let value = serde_json::json!({ "version": 1, "steps": steps });
        write_journal(&vault, &value, Some(1));
        fs::rename(vault.0.join("Note.md"), vault.0.join("Renamed.md")).unwrap();
        fs::copy(
            vault.0.join("Renamed.md"),
            vault.0.join("SavedElsewhere.md"),
        )
        .unwrap();
        vault.put("Renamed.md", &format!("{note}Outside edit\n"));

        assert_eq!(recover(&vault.0), Err("recoveryRequired"));
        assert_eq!(vault.read("Hub.md"), hub);
        assert_eq!(vault.read("Renamed.md"), format!("{note}Outside edit\n"));
        assert_eq!(recovery_pending(&vault.0), Ok(true));
    }
    // 2. Replacement with missing amby-id stops recovery.
    {
        let vault = Vault::new();
        let (_note, _other, hub, steps) = setup_titled_rename(&vault);
        let value = serde_json::json!({ "version": 1, "steps": steps });
        write_journal(&vault, &value, None);
        fs::rename(vault.0.join("Note.md"), vault.0.join("SavedElsewhere.md")).unwrap();
        let no_id = "---\namby-title: Other\n---\nNo id\n";
        vault.put("Renamed.md", no_id);

        assert_eq!(recover(&vault.0), Err("recoveryRequired"));
        assert_eq!(vault.read("Hub.md"), hub);
        assert_eq!(vault.read("Renamed.md"), no_id);
        assert_eq!(recovery_pending(&vault.0), Ok(true));
    }
    // 3. Replacement with invalid amby-id stops recovery.
    {
        let vault = Vault::new();
        let (_note, _other, hub, steps) = setup_titled_rename(&vault);
        let value = serde_json::json!({ "version": 1, "steps": steps });
        write_journal(&vault, &value, Some(1));
        fs::rename(vault.0.join("Note.md"), vault.0.join("SavedElsewhere.md")).unwrap();
        let bad_id = "---\namby-id: not-a-ulid\namby-title: Other\n---\nBad id\n";
        vault.put("Renamed.md", bad_id);

        assert_eq!(recover(&vault.0), Err("recoveryRequired"));
        assert_eq!(vault.read("Hub.md"), hub);
        assert_eq!(vault.read("Renamed.md"), bad_id);
        assert_eq!(recovery_pending(&vault.0), Ok(true));
    }
    // 4. ID-less renamed note edited after move cannot prove identity.
    {
        let vault = Vault::new();
        vault.put("Old.md", "---\namby-title: Old\n---\nBody\n");
        let (_, steps) = plan::prepare(
            &vault.0,
            Operation::Rename {
                path: "Old.md",
                name: "New",
            },
        )
        .unwrap();
        let value = serde_json::json!({ "version": 1, "steps": steps });
        write_journal(&vault, &value, None);
        fs::remove_file(vault.0.join("Old.md")).unwrap();
        let other = "---\namby-title: Other\n---\nDifferent\n";
        vault.put("New.md", other);

        assert_eq!(recover(&vault.0), Err("recoveryRequired"));
        assert_eq!(vault.read("New.md"), other);
        assert_eq!(vault.read("Hub.md"), HUB);
        assert_eq!(recovery_pending(&vault.0), Ok(true));
    }
}

#[test]
fn legacy_journal_without_move_identity_stops_on_other_and_accepts_same_id() {
    // Replacement note with a different amby-id is rejected even on an old journal.
    for cursor in [None, Some(1)] {
        let vault = Vault::new();
        let (note, other, hub, steps) = setup_titled_rename(&vault);
        let mut value = serde_json::json!({ "version": 1, "steps": steps });
        strip_move_identities(&mut value);
        write_journal(&vault, &value, cursor);
        fs::rename(vault.0.join("Note.md"), vault.0.join("SavedElsewhere.md")).unwrap();
        fs::rename(vault.0.join("Other.md"), vault.0.join("Renamed.md")).unwrap();

        assert_eq!(
            recover(&vault.0),
            Err("recoveryRequired"),
            "cursor={cursor:?}"
        );
        assert_eq!(vault.read("Renamed.md"), other, "cursor={cursor:?}");
        assert_eq!(vault.read("SavedElsewhere.md"), note, "cursor={cursor:?}");
        assert_eq!(vault.read("Hub.md"), hub, "cursor={cursor:?}");
        assert_eq!(recovery_pending(&vault.0), Ok(true), "cursor={cursor:?}");
    }
    // Same amby-id edit still succeeds via the rewrite step's `before` header.
    for cursor in [None, Some(1)] {
        let vault = Vault::new();
        let (note, _other, _hub, steps) = setup_titled_rename(&vault);
        let mut value = serde_json::json!({ "version": 1, "steps": steps });
        strip_move_identities(&mut value);
        write_journal(&vault, &value, cursor);
        fs::rename(vault.0.join("Note.md"), vault.0.join("Renamed.md")).unwrap();
        vault.put("Renamed.md", &format!("{note}Edited\n"));

        assert_eq!(recover(&vault.0), Ok(true), "cursor={cursor:?}");
        assert_eq!(
            vault.read("Renamed.md"),
            format!("---\namby-id: {ID_OLD}\namby-title: Renamed\n---\nNote body\nEdited\n"),
            "cursor={cursor:?}"
        );
        assert_eq!(
            vault.read("Hub.md"),
            format!("---\namby-id: {ID_HUB}\n---\nSee [[Renamed]] and [[Renamed|label]].\n"),
            "cursor={cursor:?}"
        );
        vault.assert_nothing_pending();
    }
    // Legacy journal without `identity` and without a rewrite step for the moved note:
    // untouched destination succeeds, changed destination stops.
    for modified in [false, true] {
        let vault = Vault::new();
        let note = format!("---\namby-id: {ID_OLD}\n---\nPlain body\n");
        let hub = format!("---\namby-id: {ID_HUB}\n---\nSee [[Note]].\n");
        fs::remove_file(vault.0.join("Old.md")).unwrap();
        vault.put("Note.md", &note);
        vault.put("Hub.md", &hub);
        let (_, steps) = plan::prepare(
            &vault.0,
            Operation::Rename {
                path: "Note.md",
                name: "Renamed",
            },
        )
        .unwrap();
        let mut value = serde_json::json!({ "version": 1, "steps": steps });
        strip_move_identities(&mut value);
        write_journal(&vault, &value, Some(1));
        fs::rename(vault.0.join("Note.md"), vault.0.join("Renamed.md")).unwrap();
        if modified {
            vault.put(
                "Renamed.md",
                &format!("---\namby-id: {ID_OTHER}\n---\nOther\n"),
            );
            assert_eq!(recover(&vault.0), Err("recoveryRequired"));
            assert_eq!(vault.read("Hub.md"), hub);
        } else {
            assert_eq!(recover(&vault.0), Ok(true));
            assert_eq!(
                vault.read("Hub.md"),
                format!("---\namby-id: {ID_HUB}\n---\nSee [[Renamed]].\n")
            );
            vault.assert_nothing_pending();
        }
    }
}

#[test]
fn interrupted_bundle_rename_verifies_child_identity_after_cursor_advance() {
    for replace in [true, false] {
        let vault = Vault::new();
        let proj = format!("---\namby-id: {ID_OLD}\namby-title: Proj\n---\nBundle\n");
        let hub = format!("---\namby-id: {ID_HUB}\n---\nSee [[Proj]].\n");
        fs::remove_file(vault.0.join("Old.md")).unwrap();
        vault.put("Proj/Proj.md", &proj);
        vault.put("Hub.md", &hub);
        let (_, steps) = plan::prepare(
            &vault.0,
            Operation::Rename {
                path: "Proj/Proj.md",
                name: "RenamedProj",
            },
        )
        .unwrap();
        let value = serde_json::json!({ "version": 1, "steps": steps });
        write_journal(&vault, &value, Some(1));
        fs::rename(vault.0.join("Proj"), vault.0.join("RenamedProj")).unwrap();
        if replace {
            let other = format!("---\namby-id: {ID_OTHER}\namby-title: Other\n---\nOther\n");
            vault.put("RenamedProj/Proj.md", &other);
            assert_eq!(recover(&vault.0), Err("recoveryRequired"));
            assert_eq!(vault.read("RenamedProj/Proj.md"), other);
            assert_eq!(vault.read("Hub.md"), hub);
            assert_eq!(recovery_pending(&vault.0), Ok(true));
        } else {
            vault.put("RenamedProj/Proj.md", &format!("{proj}Same bundle edit\n"));
            assert_eq!(recover(&vault.0), Ok(true));
            assert_eq!(
                vault.read("RenamedProj/RenamedProj.md"),
                format!("---\namby-id: {ID_OLD}\namby-title: RenamedProj\n---\nBundle\nSame bundle edit\n")
            );
            assert_eq!(
                vault.read("Hub.md"),
                format!("---\namby-id: {ID_HUB}\n---\nSee [[RenamedProj]].\n")
            );
            vault.assert_nothing_pending();
        }
    }
}

#[test]
fn rewrite_rule_refuses_title_change_without_matching_expected_id() {
    let rule = rewrite_rule::RewriteRule::default().with_title("Renamed");
    let path = Path::new("Renamed.md");
    let other = format!("---\namby-id: {ID_OTHER}\namby-title: Other\n---\nBody\n");
    assert_eq!(rule.render_again(path, &other, Some(ID_OLD)), None);
    assert_eq!(rule.render_again(path, &other, None), None);
    let same = format!("---\namby-id: {ID_OLD}\namby-title: Note\n---\nBody\nEdited\n");
    assert_eq!(
        rule.render_again(path, &same, Some(ID_OLD)),
        Some(format!(
            "---\namby-id: {ID_OLD}\namby-title: Renamed\n---\nBody\nEdited\n"
        ))
    );
}
