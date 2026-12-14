use amby_core::icons_favorites as metadata;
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
fn edits_keep_unknown_fields_and_opaque_lines() {
    let vault = Vault::new();
    vault.put("icons.jsonl", " { \"id\": \"b\", \"icon\": \"🌿\", \"future\": [ 1,  2 ] } \n{broken\n{\"future\":true}\n");
    metadata::set_icon(&vault.0, "a", "🎈").unwrap();
    metadata::set_icon(&vault.0, "b", "🪴").unwrap();
    assert_eq!(vault.get("icons.jsonl"), "{\"id\":\"a\",\"icon\":\"🎈\"}\n { \"id\": \"b\", \"icon\": \"🪴\", \"future\": [ 1,  2 ] } \n{broken\n{\"future\":true}\n");
    assert_eq!(metadata::load(&vault.0).unwrap().icons["b"], "🪴");
}

#[test]
fn migration_merges_extracts_and_retries_from_an_exact_backup() {
    let vault = Vault::new();
    let folder = format!("folder:{}", vault.0.join("Work").join("Child").display());
    let image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==";
    let session = serde_json::json!({
        "icons": { (&folder): image, "same": "local", "folder:/outside": "🍎" },
        "favorites": [ &folder, "same", "local", "folder:/outside" ],
        "unknown": { "precision": [1, 2], "name": "keep" },
        "activeFileId": "active"
    });
    let original = format!(
        "\u{feff}{}\r\n",
        serde_json::to_string_pretty(&session).unwrap()
    );
    vault.put("session.json", &original);
    vault.put("icons.jsonl", "{\"id\":\"same\",\"icon\":\"remote\"}\n");
    fs::create_dir(vault.0.join(".amby/favorites.jsonl")).unwrap();
    assert!(metadata::load(&vault.0).is_err());
    let journal = "migrations/icons-favorites-v1";
    assert!(vault
        .get(&format!("{journal}/outcome.json"))
        .contains("failed"));
    assert_eq!(vault.get(&format!("{journal}/backup.json")), original);
    assert_eq!(vault.get("session.json"), original);
    fs::remove_dir(vault.0.join(".amby/favorites.jsonl")).unwrap();
    vault.put(
        "favorites.jsonl",
        "{\"id\":\"remote\"}\n{\"id\":\"same\"}\n",
    );
    vault.put("session.json", original.replace("local", "later"));
    let loaded = metadata::load(&vault.0).unwrap();
    assert_eq!(loaded.favorites, ["remote", "same", &folder, "local"]);
    assert_eq!(loaded.icons["same"], "remote");
    assert_eq!(loaded.icons[&folder], image);
    assert_eq!(loaded.icons.len(), 2);
    assert!(vault.get("icons.jsonl").contains("amby-image:"));
    assert!(!vault.get("icons.jsonl").contains("data:image/"));
    assert_eq!(
        fs::read_dir(vault.0.join(".amby/icon-images"))
            .unwrap()
            .count(),
        1
    );
    assert_eq!(vault.get(&format!("{journal}/backup.json")), original);
    assert!(vault
        .get(&format!("{journal}/outcome.json"))
        .contains("completed"));
    assert_eq!(
        metadata::load(&vault.0).unwrap().favorites,
        loaded.favorites
    );
    let cleaned = vault.get("session.json");
    let cleaned: serde_json::Value =
        serde_json::from_str(cleaned.trim_start_matches('\u{feff}')).unwrap();
    assert!(cleaned.get("icons").is_none());
    assert!(cleaned.get("favorites").is_none());
    assert_eq!(cleaned["unknown"], session["unknown"]);
    assert_eq!(cleaned["activeFileId"], session["activeFileId"]);
}

#[test]
fn an_unreadable_legacy_image_does_not_stop_the_migration() {
    let vault = Vault::new();
    let original = serde_json::json!({
        "icons": { "bad": "data:image/svg+xml;base64,PHN2Zy8+", "good": "🌿" },
        "favorites": ["good"],
        "activeFileId": "good"
    })
    .to_string();
    vault.put("session.json", &original);
    let loaded = metadata::load(&vault.0).unwrap();
    assert_eq!(loaded.icons.len(), 1);
    assert_eq!(loaded.icons["good"], "🌿");
    assert_eq!(loaded.favorites, ["good"]);
    let journal = "migrations/icons-favorites-v1";
    assert!(vault
        .get(&format!("{journal}/outcome.json"))
        .contains("completed"));
    // The skipped image is kept byte for byte in the backup.
    assert_eq!(vault.get(&format!("{journal}/backup.json")), original);
}
