//! Regression coverage for synchronized workspace metadata.

use amby_sync_core::engine::rules::is_excluded_path;

#[test]
fn only_expected_metadata_paths_travel() {
    for path in [
        ".amby/icons.jsonl",
        ".amby/favorites.jsonl",
        ".amby/icon-images/hash.png",
    ] {
        assert!(!is_excluded_path(path), "{path}");
    }
    assert!(is_excluded_path(
        ".amby/migrations/icons-favorites-v1/backup.json"
    ));
    assert!(is_excluded_path(".amby/icons.jsonl/extra"));
}
