//! A folder of the vault that cannot be entered (no access) must not stop the vault from opening, and its
//! notes are never treated as deleted: their rows, their history and their place in the tree stay.

use crate::index::{load_vault, open_connection, sync_paths, sync_vault, CLOSED_FOLDER_WARNING};
use crate::vault::TreeItem;
use rusqlite::Connection;
use std::collections::HashSet;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use ulid::Ulid;

struct Vault(PathBuf);

impl Vault {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("amby-closed-{}", Ulid::generate()));
        fs::create_dir_all(path.join("Closed/Deep")).unwrap();
        Self(path.canonicalize().unwrap())
    }

    fn note(&self, relative: &str) -> String {
        let id = Ulid::generate().to_string();
        self.write(relative, &id);
        id
    }

    fn write(&self, relative: &str, id: &str) {
        let text = format!("---\namby-id: {id}\n---\n{relative}\n");
        fs::write(self.0.join(relative), text).unwrap();
    }

    /// `false` where permissions do not bind the user (root), so nothing can be checked.
    fn close(&self, mode: u32) -> bool {
        let folder = self.0.join("Closed");
        fs::set_permissions(&folder, fs::Permissions::from_mode(mode)).unwrap();
        fs::metadata(folder.join("Inside.md")).is_err()
    }

    fn open(&self) {
        let folder = self.0.join("Closed");
        fs::set_permissions(folder, fs::Permissions::from_mode(0o755)).unwrap();
    }
}

impl Drop for Vault {
    fn drop(&mut self) {
        self.open();
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn paths(conn: &Connection) -> Vec<(String, String)> {
    let mut statement = conn
        .prepare("SELECT id, path FROM notes ORDER BY path")
        .unwrap();
    let rows = statement
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap();
    rows.map(Result::unwrap).collect()
}

fn ids(tree: &[TreeItem]) -> Vec<String> {
    tree.iter()
        .flat_map(|item| {
            let below = ids(item.children.as_deref().unwrap_or_default());
            std::iter::once(item.id.clone()).chain(below)
        })
        .collect()
}

fn closed_folders(warnings: &[String]) -> Vec<&str> {
    warnings
        .iter()
        .filter_map(|warning| warning.strip_prefix(CLOSED_FOLDER_WARNING))
        .collect()
}

#[test]
fn a_vault_with_a_closed_folder_opens_for_the_first_time() {
    let vault = Vault::new();
    let good = vault.note("Good.md");
    vault.note("Closed/Inside.md");
    if !vault.close(0o000) {
        return;
    }
    let conn = open_connection(&vault.0).unwrap();
    let loaded = load_vault(&conn, &vault.0).unwrap();
    assert_eq!(paths(&conn), [(good, "Good.md".to_string())]);
    assert_eq!(closed_folders(&loaded.sync.warnings), ["Closed"]);
    assert!(loaded.tree.iter().any(|item| item.name == "Closed"));

    vault.open();
    let loaded = load_vault(&conn, &vault.0).unwrap();
    assert_eq!(loaded.notes.len(), 2);
    assert!(closed_folders(&loaded.sync.warnings).is_empty());
}

#[test]
fn the_notes_of_a_folder_that_closes_keep_their_rows_and_their_place_in_the_tree() {
    // 0o000: the folder cannot be listed. 0o444: it can, but nothing in it can be reached.
    for mode in [0o000, 0o444] {
        let vault = Vault::new();
        let good = vault.note("Good.md");
        let inside = vault.note("Closed/Inside.md");
        let deep = vault.note("Closed/Deep/Note.md");
        let conn = open_connection(&vault.0).unwrap();
        sync_vault(&conn, &vault.0).unwrap();
        let before = paths(&conn);
        if !vault.close(mode) {
            return;
        }
        let loaded = load_vault(&conn, &vault.0).unwrap();
        assert_eq!(loaded.sync.deleted, 0, "{mode:o}");
        assert_eq!(paths(&conn), before, "{mode:o}");
        let listed = ids(&loaded.tree);
        for id in [&good, &inside, &deep] {
            assert_eq!(listed.iter().filter(|item| *item == id).count(), 1);
        }
        assert!(!closed_folders(&loaded.sync.warnings).is_empty());

        vault.open();
        let loaded = load_vault(&conn, &vault.0).unwrap();
        assert!(closed_folders(&loaded.sync.warnings).is_empty());
        assert_eq!(paths(&conn), before);
    }
}

#[test]
fn a_note_really_deleted_elsewhere_still_goes() {
    let vault = Vault::new();
    vault.note("Good.md");
    vault.note("Closed/Inside.md");
    // Shares the beginning of its name with the closed folder, but is not in it.
    vault.note("Closed notes.md");
    let conn = open_connection(&vault.0).unwrap();
    sync_vault(&conn, &vault.0).unwrap();
    if !vault.close(0o000) {
        return;
    }
    fs::remove_file(vault.0.join("Closed notes.md")).unwrap();
    assert_eq!(sync_vault(&conn, &vault.0).unwrap().deleted, 1);
    assert_eq!(paths(&conn).len(), 2);
}

#[test]
fn a_copy_does_not_take_the_identity_of_a_note_in_a_closed_folder() {
    let vault = Vault::new();
    let inside = vault.note("Closed/Inside.md");
    let conn = open_connection(&vault.0).unwrap();
    sync_vault(&conn, &vault.0).unwrap();
    if !vault.close(0o000) {
        return;
    }
    vault.write("Copy.md", &inside);
    let owner = (inside, "Closed/Inside.md".to_string());

    let changed = HashSet::from([vault.0.join("Copy.md")]);
    assert!(sync_paths(&conn, &vault.0, &changed).unwrap().is_none());
    assert!(paths(&conn).contains(&owner));

    sync_vault(&conn, &vault.0).unwrap();
    assert!(paths(&conn).contains(&owner));
    assert_eq!(paths(&conn).len(), 2);
}

#[test]
fn an_event_in_a_closed_folder_is_left_to_the_full_scan() {
    let vault = Vault::new();
    vault.note("Closed/Inside.md");
    let conn = open_connection(&vault.0).unwrap();
    sync_vault(&conn, &vault.0).unwrap();
    if !vault.close(0o000) {
        return;
    }
    for path in ["Closed", "Closed/Inside.md"] {
        let changed = HashSet::from([vault.0.join(path)]);
        assert!(sync_paths(&conn, &vault.0, &changed).unwrap().is_none());
    }
    assert_eq!(paths(&conn).len(), 1);
}
