use amby_core::bundle::rename_item_impl;
use std::fs;
use std::path::PathBuf;

struct Vault(PathBuf);

impl Vault {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("amby-icons-{}", ulid::Ulid::generate()));
        fs::create_dir_all(path.join(".amby")).expect("create test vault metadata directory");
        Self(path.canonicalize().expect("resolve test vault root"))
    }

    fn put(&self, name: &str, body: impl AsRef<[u8]>) {
        fs::write(self.0.join(".amby").join(name), body).expect("write fixture metadata");
    }

    fn get(&self, name: &str) -> String {
        fs::read_to_string(self.0.join(".amby").join(name)).expect("read test metadata")
    }
}

impl Drop for Vault {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).expect("remove test vault");
    }
}

#[test]
fn folder_rename_rewrites_descendants_in_both_files() {
    let vault = Vault::new();
    let old = vault.0.join("Old");
    fs::create_dir_all(old.join("Child")).unwrap();
    vault.put(
        "icons.jsonl",
        "{\"id\":\"folder:Old/Child\",\"icon\":\"🌿\",\"future\": 3}\n",
    );
    vault.put(
        "favorites.jsonl",
        "{\"id\":\"folder:Old\"}\n{\"id\":\"folder:Older\"}\n",
    );
    rename_item_impl(&vault.0, &old, "New").unwrap();
    assert_eq!(
        vault.get("icons.jsonl"),
        "{\"id\":\"folder:New/Child\",\"icon\":\"🌿\",\"future\": 3}\n"
    );
    assert_eq!(
        vault.get("favorites.jsonl"),
        "{\"id\":\"folder:New\"}\n{\"id\":\"folder:Older\"}\n"
    );
}

#[test]
fn undo_only_moves_keys_changed_by_the_original_folder_move() {
    use amby_core::bundle::{move_item_recording_metadata, rollback_move_with_metadata};
    use amby_core::icons_favorites::MovedFolderMetadata;

    let vault = Vault::new();
    let source = vault.0.join("Old");
    let destination = vault.0.join("Parent");
    fs::create_dir_all(source.join("Child")).unwrap();
    fs::create_dir(&destination).unwrap();
    vault.put(
        "favorites.jsonl",
        "{\"id\":\"folder:Old\"}\n{\"id\":\"folder:Parent/Old/Child\"}\n",
    );

    let mut keys = MovedFolderMetadata::default();
    let moved = move_item_recording_metadata(&vault.0, &source, &destination, &mut keys).unwrap();
    assert_eq!(keys.favorites, ["folder:Parent/Old"]);
    rollback_move_with_metadata(&vault.0, &source, &destination, &moved, Some(&keys)).unwrap();
    assert!(source.join("Child").is_dir());
    assert_eq!(
        vault.get("favorites.jsonl"),
        "{\"id\":\"folder:Old\"}\n{\"id\":\"folder:Parent/Old/Child\"}\n"
    );
}
