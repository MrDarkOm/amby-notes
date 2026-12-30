//! The local file system of the engine over a real vault in a temporary folder (docs/sync-plan.md,
//! Р4, Р8, Р10, Д17, Д53, Д59). Each test names the rule it holds.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use amby_sync_core::engine::rules::{is_excluded_path, AMBY_SYNCED_FOLDERS};
use amby_sync_core::engine::{
    ExpectedLocal, FsError, LocalFs, LocalKind, RootState, SnapshotReason, TrashReason,
};

use super::vault_fs::{is_not_entered, pending_journals, FsHooks, VaultFs};
use crate::{history, recycle_bin};

static COUNTER: AtomicU64 = AtomicU64::new(0);

/// A vault in a temporary folder, removed when the test ends.
struct Vault {
    root: PathBuf,
}

impl Vault {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!(
            "amby-vaultfs-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        Self {
            root: root.canonicalize().unwrap(),
        }
    }

    fn fs(&self) -> VaultFs {
        VaultFs::new(self.root.clone())
    }

    fn put(&self, rel: &str, bytes: &[u8]) -> PathBuf {
        let path = self.root.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, bytes).unwrap();
        path
    }

    fn read(&self, rel: &str) -> Option<Vec<u8>> {
        fs::read(self.root.join(rel)).ok()
    }

    fn history_off(&self) {
        self.put(".amby/workspace.json", br#"{"history":{"enabled":false}}"#);
    }

    fn snapshots(&self, rel: &str) -> Vec<(String, String)> {
        history::list_snapshots(&self.root, &self.root.join(rel))
            .unwrap_or_default()
            .into_iter()
            .map(|entry| {
                let text = history::read_snapshot_text(&self.root, &entry.id)
                    .map(|snapshot| snapshot.content)
                    .unwrap_or_default();
                (entry.reason, text)
            })
            .collect()
    }

    fn temp_files(&self) -> Vec<String> {
        let mut found = Vec::new();
        for entry in walkdir::WalkDir::new(&self.root).into_iter().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.contains(".amby-tmp-") {
                found.push(name);
            }
        }
        found
    }
}

impl Drop for Vault {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn write(fs: &mut VaultFs, path: &str, bytes: &[u8], snapshot: Option<SnapshotReason>) {
    let mut staged = fs.begin_write(path).unwrap();
    staged.write(bytes).unwrap();
    staged.publish(snapshot, ExpectedLocal::Any).unwrap();
}

// ----- the root and the listing -----

#[test]
fn the_root_is_present_or_missing() {
    // Р8, С8, Д55
    let vault = Vault::new();
    let mut fs = vault.fs();
    assert_eq!(fs.root_state().unwrap(), RootState::Present);
    fs::remove_dir_all(&vault.root).unwrap();
    assert_eq!(fs.root_state().unwrap(), RootState::Missing);
}

#[test]
fn the_listing_has_files_folders_sizes_and_times() {
    // Д12, Р10: path, kind, size and mtime_ns are the fast check
    let vault = Vault::new();
    vault.put("Notes/a.md", b"hello");
    vault.put("Notes/deep/b.bin", &[0u8; 300]);
    fs::create_dir_all(vault.root.join("Empty")).unwrap();
    let listing = vault.fs().list().unwrap();
    let find = |path: &str| {
        listing
            .entries
            .iter()
            .find(|entry| entry.path == path)
            .unwrap_or_else(|| panic!("{path} is not listed: {:?}", listing.entries))
    };
    assert_eq!(find("Notes/a.md").kind, LocalKind::File);
    assert_eq!(find("Notes/a.md").size, 5);
    assert!(find("Notes/a.md").mtime_ns > 1_000_000_000_000_000_000);
    assert_eq!(find("Notes/deep/b.bin").size, 300);
    assert_eq!(find("Notes").kind, LocalKind::Folder);
    assert_eq!(find("Notes/deep").kind, LocalKind::Folder);
    assert_eq!(find("Empty").kind, LocalKind::Folder);
    assert!(listing.not_utf8.is_empty());
    assert!(
        listing
            .entries
            .iter()
            .all(|entry| !entry.path.contains('\\')),
        "separators are /"
    );
}

#[test]
fn the_mtime_changes_when_the_file_changes() {
    // Д12: the fast check must notice an edit of the same size
    let vault = Vault::new();
    vault.put("a.md", b"aaaa");
    let first = vault.fs().list().unwrap().entries[0].mtime_ns;
    std::thread::sleep(std::time::Duration::from_millis(20));
    vault.put("a.md", b"bbbb");
    let second = vault.fs().list().unwrap().entries[0].mtime_ns;
    assert_ne!(first, second);
}

#[test]
fn service_folders_are_named_but_not_entered() {
    // Р4: .git, .obsidian, .trash and the private parts of .amby are never synchronised, so the
    // listing does not walk them; the documented .amby files are listed.
    let vault = Vault::new();
    vault.put("Notes/a.md", b"a");
    vault.put(".git/objects/aa/bb", b"x");
    vault.put(".obsidian/app.json", b"{}");
    vault.put(".trash/old.md", b"x");
    vault.put(".amby/history/manifest.json", b"{}");
    vault.put(".amby/recovery/draft.json", b"{}");
    vault.put(".amby/trash/01/a.md", b"x");
    vault.put(".amby/sync/state.db", b"x");
    vault.put(".amby/properties.json", b"{}");
    vault.put(".amby/blocks/n.json", b"{}");
    vault.put(".amby/graph-layout.json", b"{}");
    let listing = vault.fs().list().unwrap();
    let paths: Vec<&str> = listing.entries.iter().map(|e| e.path.as_str()).collect();
    for kept in [
        "Notes/a.md",
        ".amby/properties.json",
        ".amby/blocks",
        ".amby/blocks/n.json",
        ".amby/graph-layout.json",
        ".git",
        ".obsidian",
        ".trash",
        ".amby/history",
        ".amby/recovery",
        ".amby/trash",
        ".amby/sync",
    ] {
        assert!(paths.contains(&kept), "{kept} missing from {paths:?}");
    }
    for skipped in [
        ".git/objects",
        ".git/objects/aa/bb",
        ".obsidian/app.json",
        ".trash/old.md",
        ".amby/history/manifest.json",
        ".amby/recovery/draft.json",
        ".amby/trash/01/a.md",
        ".amby/sync/state.db",
    ] {
        assert!(!paths.contains(&skipped), "{skipped} was walked: {paths:?}");
    }
}

#[test]
fn the_groups_of_note_properties_are_walked_and_the_journal_of_edits_is_not() {
    // З14, Р4: `.amby/properties/` is synchronised (groups, marks, layout); `property-ops/` and
    // `migrations/` are local and are named but not entered. 6 Nov 2026: the walk missed the
    // folder, so no group ever left the computer.
    let vault = Vault::new();
    vault.put(".amby/properties/prop_0.jsonl", b"{\"version\":1}\n");
    vault.put(".amby/properties/legacy_0.jsonl", b"{\"version\":1}\n");
    vault.put(".amby/properties/layout.json", b"{}");
    vault.put(".amby/property-ops/01JABC.json", b"{}");
    vault.put(".amby/migrations/m1.json", b"{}");
    let listing = vault.fs().list().unwrap();
    let paths: Vec<&str> = listing.entries.iter().map(|e| e.path.as_str()).collect();
    for kept in [
        ".amby/properties",
        ".amby/properties/prop_0.jsonl",
        ".amby/properties/legacy_0.jsonl",
        ".amby/properties/layout.json",
        ".amby/property-ops",
        ".amby/migrations",
    ] {
        assert!(paths.contains(&kept), "{kept} missing from {paths:?}");
    }
    for skipped in [".amby/property-ops/01JABC.json", ".amby/migrations/m1.json"] {
        assert!(!paths.contains(&skipped), "{skipped} was walked: {paths:?}");
    }
}

#[test]
fn the_walk_enters_exactly_the_folders_of_amby_that_the_rules_of_the_core_keep() {
    // Р4: the walk of the application and `is_excluded_path` of the engine must never disagree
    // about a folder of `.amby/`: a folder the walk does not enter holds nothing the engine could
    // see, so a kept folder that is not entered is a silent loss of synchronisation.
    for folder in [
        "blocks",
        "property-backups",
        "conflicts",
        "properties",
        "property-ops",
        "migrations",
        "history",
        "recovery",
        "trash",
        "sync",
        "quarantine",
        "creative",
        "anything-else",
    ] {
        let kept_by_rules = !is_excluded_path(&format!(".amby/{folder}/file"));
        assert_eq!(
            !is_not_entered(".amby", folder),
            kept_by_rules,
            ".amby/{folder}: the walk and the rules of the core disagree"
        );
    }
}

#[test]
fn the_walk_uses_the_list_of_synchronised_folders_of_the_core() {
    // SYNC-10: one list, in `rules` of the core; every folder of it is entered by the walk and
    // kept by the rules
    for folder in AMBY_SYNCED_FOLDERS {
        assert!(
            !is_not_entered(".amby", folder),
            ".amby/{folder} is not entered"
        );
        assert!(!is_excluded_path(&format!(".amby/{folder}/file")));
    }
}

#[cfg(unix)]
#[test]
fn a_symbolic_link_is_a_link_and_is_not_followed() {
    // Р4: links are never synchronised, so they must be reported as links
    let vault = Vault::new();
    vault.put("real/inside.md", b"x");
    std::os::unix::fs::symlink(vault.root.join("real"), vault.root.join("link")).unwrap();
    std::os::unix::fs::symlink(
        vault.root.join("real/inside.md"),
        vault.root.join("file-link"),
    )
    .unwrap();
    let listing = vault.fs().list().unwrap();
    let kind = |path: &str| {
        listing
            .entries
            .iter()
            .find(|e| e.path == path)
            .map(|e| e.kind)
    };
    assert_eq!(kind("link"), Some(LocalKind::Symlink));
    assert_eq!(kind("file-link"), Some(LocalKind::Symlink));
    assert_eq!(
        kind("link/inside.md"),
        None,
        "a linked folder is not entered"
    );
}

#[cfg(unix)]
#[test]
fn a_name_that_is_not_utf8_is_reported_lossily() {
    // Р4, Д11
    use std::os::unix::ffi::OsStrExt;
    let vault = Vault::new();
    vault.put("ok.md", b"x");
    let odd = std::ffi::OsStr::from_bytes(b"odd-\xff\xfe.md");
    if fs::write(vault.root.join(odd), b"x").is_err() {
        // APFS and HFS+ refuse names that are not UTF-8: such a name cannot exist there.
        return;
    }
    let listing = vault.fs().list().unwrap();
    assert_eq!(listing.not_utf8.len(), 1, "{:?}", listing.not_utf8);
    assert!(listing.not_utf8[0].starts_with("odd-"));
    assert!(listing
        .entries
        .iter()
        .all(|e| e.path != listing.not_utf8[0]));
    assert!(listing.entries.iter().any(|e| e.path == "ok.md"));
}

// ----- reading -----

#[test]
fn a_file_is_read_whole_and_a_missing_one_is_not_found() {
    let vault = Vault::new();
    vault.put("Notes/a.md", "тест\r\n".as_bytes());
    let mut fs = vault.fs();
    assert_eq!(fs.read("Notes/a.md").unwrap(), "тест\r\n".as_bytes());
    assert!(matches!(fs.read("nope.md"), Err(FsError::NotFound(_))));
}

#[cfg(unix)]
#[test]
fn a_file_the_system_refuses_is_access_denied_not_a_vague_error() {
    // Э4 (from Э3): one unreadable file stops only itself
    use std::os::unix::fs::PermissionsExt;
    let vault = Vault::new();
    let path = vault.put("locked.md", b"secret");
    fs::set_permissions(&path, fs::Permissions::from_mode(0o000)).unwrap();
    if fs::File::open(&path).is_ok() {
        // Running as root: permissions do not apply, nothing to test.
        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
        return;
    }
    let result = vault.fs().read("locked.md");
    fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
    assert!(
        matches!(result, Err(FsError::AccessDenied(_))),
        "{result:?}"
    );
}

// ----- writing -----

#[test]
fn a_write_is_atomic_through_a_temporary_file_next_to_the_target() {
    // С3, Р4, Ф24: nothing is visible at the target until the publish
    let vault = Vault::new();
    let mut fs = vault.fs();
    let mut staged = fs.begin_write("Notes/new/a.md").unwrap();
    staged.write(b"first ").unwrap();
    staged.write(b"second").unwrap();
    assert!(vault.read("Notes/new/a.md").is_none(), "not visible yet");
    let temps = vault.temp_files();
    assert_eq!(temps.len(), 1, "{temps:?}");
    assert!(temps[0].starts_with(".a.md.amby-tmp-"), "{temps:?}");
    staged.publish(None, ExpectedLocal::Any).unwrap();
    assert_eq!(vault.read("Notes/new/a.md").unwrap(), b"first second");
    assert!(vault.temp_files().is_empty(), "no temporary file is left");
}

#[test]
fn an_aborted_write_leaves_the_target_and_no_temporary_file() {
    // С3
    let vault = Vault::new();
    vault.put("a.md", b"old");
    let mut fs = vault.fs();
    let mut staged = fs.begin_write("a.md").unwrap();
    staged.write(b"half").unwrap();
    staged.abort();
    assert_eq!(vault.read("a.md").unwrap(), b"old");
    assert!(vault.temp_files().is_empty());
}

#[test]
fn replacing_a_file_makes_a_sync_overwrite_snapshot_first() {
    // Р8, Д53: the old content is kept in the history with the reason sync-overwrite
    let vault = Vault::new();
    vault.put("Notes/a.md", b"old content");
    let mut fs = vault.fs();
    write(
        &mut fs,
        "Notes/a.md",
        b"from the server",
        Some(SnapshotReason::SyncOverwrite),
    );
    assert_eq!(vault.read("Notes/a.md").unwrap(), b"from the server");
    assert_eq!(
        vault.snapshots("Notes/a.md"),
        vec![("sync-overwrite".to_string(), "old content".to_string())]
    );
}

#[test]
fn the_snapshot_is_made_even_when_the_history_is_switched_off() {
    // Р8: "even if the history is switched off", like note-rewrite
    let vault = Vault::new();
    vault.history_off();
    vault.put("a.md", b"precious");
    let mut fs = vault.fs();
    write(&mut fs, "a.md", b"new", Some(SnapshotReason::SyncOverwrite));
    assert_eq!(
        vault.snapshots("a.md"),
        vec![("sync-overwrite".to_string(), "precious".to_string())]
    );
}

#[test]
fn snapshots_of_overwrites_are_not_merged_with_each_other() {
    // Р8: "it is not merged with the snapshots of autosave"
    let vault = Vault::new();
    vault.put("a.md", b"v1");
    let mut fs = vault.fs();
    write(&mut fs, "a.md", b"v2", Some(SnapshotReason::SyncOverwrite));
    write(&mut fs, "a.md", b"v3", Some(SnapshotReason::SyncOverwrite));
    let mut kept: Vec<String> = vault.snapshots("a.md").into_iter().map(|s| s.1).collect();
    kept.sort();
    assert_eq!(kept, vec!["v1".to_string(), "v2".to_string()]);
}

#[test]
fn a_new_file_or_a_write_without_a_snapshot_makes_none() {
    let vault = Vault::new();
    let mut fs = vault.fs();
    write(&mut fs, "new.md", b"x", Some(SnapshotReason::SyncOverwrite));
    assert!(vault.snapshots("new.md").is_empty(), "nothing was replaced");
    write(&mut fs, "new.md", b"y", None);
    assert!(
        vault.snapshots("new.md").is_empty(),
        "the engine asked for none"
    );
}

#[test]
fn a_failed_snapshot_fails_the_write_and_keeps_the_old_file() {
    // Р8, Д53: "a failure of the snapshot fails the publish and leaves the old file"
    let vault = Vault::new();
    vault.put("a.md", b"old");
    // The history folder cannot be made: a plain file is in its place.
    vault.put(".amby/history", b"not a folder");
    let mut fs = vault.fs();
    let mut staged = fs.begin_write("a.md").unwrap();
    staged.write(b"new").unwrap();
    let result = staged.publish(Some(SnapshotReason::SyncOverwrite), ExpectedLocal::Any);
    assert!(result.is_err());
    assert_eq!(vault.read("a.md").unwrap(), b"old", "the old file stays");
    assert!(
        vault.temp_files().is_empty(),
        "the temporary file is cleaned up"
    );
}

#[test]
fn the_write_of_the_engine_is_seen_by_the_watcher_as_an_external_change() {
    // Р7: "if the note is open and unsaved, the write of synchronisation is an ordinary external
    // edit" — it must not be registered as a write of the application, so that the editor hears
    // about it and the usual conflict dialog works. Checked with the real watcher of the system.
    use crate::watcher::{queue_external_changes, WatcherState};
    use notify::Watcher;
    use std::collections::HashSet;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    let vault = Vault::new();
    vault.put("Notes/open.md", b"what the editor loaded");
    let (sender, receiver) = mpsc::channel();
    let mut watcher = notify::recommended_watcher(move |event| {
        let _ = sender.send(event);
    })
    .unwrap();
    watcher
        .watch(&vault.root, notify::RecursiveMode::Recursive)
        .unwrap();
    std::thread::sleep(Duration::from_millis(300));

    let mut fs = vault.fs();
    write(
        &mut fs,
        "Notes/open.md",
        b"from another device",
        Some(SnapshotReason::SyncOverwrite),
    );

    let state = WatcherState::new();
    let index_changes = Mutex::new(HashSet::new());
    let target = vault.root.join("Notes/open.md");
    let deadline = Instant::now() + Duration::from_secs(10);
    let mut heard = false;
    while Instant::now() < deadline && !heard {
        let Ok(event) = receiver.recv_timeout(Duration::from_millis(200)) else {
            continue;
        };
        let payloads = queue_external_changes(
            event,
            &vault.root,
            &state.self_writes.own_writes,
            1,
            &index_changes,
        );
        heard = payloads
            .iter()
            .any(|payload| Path::new(&payload.path) == target);
    }
    assert!(heard, "the watcher never reported the write of the engine");
}

// ----- folders, renames, the trash -----

#[cfg(any(target_os = "macos", windows))]
#[test]
fn create_dir_updates_case_only_directory_spelling() {
    let vault = Vault::new();
    let mut fs = vault.fs();
    fs.create_dir("Foo").unwrap();
    fs.create_dir("foo").unwrap();
    let names: Vec<String> = std::fs::read_dir(&vault.root)
        .unwrap()
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name != ".amby")
        .collect();
    assert_eq!(names, vec!["foo".to_string()]);
}

#[cfg(any(target_os = "macos", windows))]
#[test]
fn a_folder_with_files_is_renamed_by_case_only() {
    let vault = Vault::new();
    let mut fs = vault.fs();
    fs.create_dir("Top/Foo").unwrap();
    vault.put("Top/Foo/a.md", b"x");
    fs.rename("Top/Foo", "Top/foo").unwrap();
    let names: Vec<String> = std::fs::read_dir(vault.root.join("Top"))
        .unwrap()
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(names, vec!["foo".to_string()]);
    assert_eq!(
        std::fs::read(vault.root.join("Top/foo/a.md")).unwrap(),
        b"x"
    );
}

#[test]
fn a_folder_is_made_with_its_parents_and_may_exist() {
    let vault = Vault::new();
    let mut fs = vault.fs();
    fs.create_dir("A/B/C").unwrap();
    assert!(vault.root.join("A/B/C").is_dir());
    fs.create_dir("A/B/C").unwrap();
    vault.put("file", b"x");
    assert!(matches!(
        fs.create_dir("file"),
        Err(FsError::AlreadyExists(_))
    ));
}

#[test]
fn a_rename_never_overwrites_and_makes_the_parents_of_the_target() {
    // Д17, Р7: an existing target is AlreadyExists and both files stay
    let vault = Vault::new();
    vault.put("a.md", b"A");
    vault.put("b.md", b"B");
    let mut fs = vault.fs();
    assert!(matches!(
        fs.rename("a.md", "b.md"),
        Err(FsError::AlreadyExists(_))
    ));
    assert_eq!(vault.read("a.md").unwrap(), b"A");
    assert_eq!(vault.read("b.md").unwrap(), b"B");
    fs.rename("a.md", "New/Deeper/c.md").unwrap();
    assert!(vault.read("a.md").is_none());
    assert_eq!(vault.read("New/Deeper/c.md").unwrap(), b"A");
    assert!(matches!(
        fs.rename("ghost.md", "x.md"),
        Err(FsError::NotFound(_))
    ));
}

#[test]
fn a_folder_is_renamed_with_everything_in_it_and_never_onto_another_folder() {
    let vault = Vault::new();
    vault.put("Old/x.md", b"x");
    vault.put("Old/sub/y.md", b"y");
    vault.put("Taken/z.md", b"z");
    let mut fs = vault.fs();
    assert!(matches!(
        fs.rename("Old", "Taken"),
        Err(FsError::AlreadyExists(_))
    ));
    fs.rename("Old", "New").unwrap();
    assert_eq!(vault.read("New/x.md").unwrap(), b"x");
    assert_eq!(vault.read("New/sub/y.md").unwrap(), b"y");
    assert!(!vault.root.join("Old").exists());
}

#[test]
fn a_removed_file_goes_to_the_trash_of_the_vault_and_can_be_restored() {
    // Р8, О4: "whatever delete mode"; the entry is the same as for Amby's own trash
    let vault = Vault::new();
    vault.put("Notes/a.md", b"keep me");
    let mut fs = vault.fs();
    fs.move_to_trash("Notes/a.md", TrashReason::RemoteDeletion)
        .unwrap();
    assert!(vault.read("Notes/a.md").is_none());
    let entries = recycle_bin::list(&vault.root);
    assert_eq!(entries.len(), 1, "{entries:?}");
    assert_eq!(entries[0].original_path, "Notes/a.md");
    recycle_bin::restore(&vault.root, &entries[0].id).unwrap();
    assert_eq!(vault.read("Notes/a.md").unwrap(), b"keep me");
}

#[test]
fn the_trash_works_with_the_history_off_and_keeps_every_deletion() {
    // Р8: not tied to history or to the delete mode
    let vault = Vault::new();
    vault.history_off();
    vault.put("a.md", b"1");
    vault.put("b.md", b"2");
    let mut fs = vault.fs();
    fs.move_to_trash("a.md", TrashReason::RemoteDeletion)
        .unwrap();
    fs.move_to_trash("b.md", TrashReason::RemoteDeletion)
        .unwrap();
    let mut originals: Vec<String> = recycle_bin::list(&vault.root)
        .into_iter()
        .map(|e| e.original_path)
        .collect();
    originals.sort();
    assert_eq!(originals, vec!["a.md", "b.md"]);
}

#[test]
fn only_the_named_file_goes_to_the_trash_not_its_bundle() {
    // Р8: `Proj/Proj.md` is the main note of a bundle; the delete command of Amby would take the
    // whole folder, the engine deletes exactly the file the server deleted
    let vault = Vault::new();
    vault.put("Proj/Proj.md", b"main");
    vault.put("Proj/other.md", b"other");
    let mut fs = vault.fs();
    fs.move_to_trash("Proj/Proj.md", TrashReason::RemoteDeletion)
        .unwrap();
    assert!(vault.read("Proj/Proj.md").is_none());
    assert_eq!(vault.read("Proj/other.md").unwrap(), b"other");
    let entries = recycle_bin::list(&vault.root);
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].original_path, "Proj/Proj.md");
}

#[test]
fn trashing_a_missing_file_is_not_found() {
    let vault = Vault::new();
    assert!(matches!(
        vault
            .fs()
            .move_to_trash("ghost.md", TrashReason::RemoteDeletion),
        Err(FsError::NotFound(_))
    ));
}

#[test]
fn an_empty_folder_is_removed_and_a_full_or_missing_one_is_not() {
    let vault = Vault::new();
    fs::create_dir_all(vault.root.join("Empty")).unwrap();
    vault.put("Full/x.md", b"x");
    let mut fs = vault.fs();
    assert!(fs.remove_empty_dir("Empty").unwrap());
    assert!(!vault.root.join("Empty").exists());
    assert!(!fs.remove_empty_dir("Full").unwrap());
    assert!(vault.root.join("Full/x.md").exists());
    assert!(!fs.remove_empty_dir("Ghost").unwrap());
}

// ----- leftovers, journals, rules, batches -----

#[test]
fn sync_cleanup_leaves_recent_writes_and_unrelated_lookalikes_alone() {
    let vault = Vault::new();
    vault.put(".a.md.amby-tmp-1-1", b"unpublished");
    vault.put(".personal.amby-tmp-backup", b"mine");
    let mut staged = vault.fs().begin_write("live.md").unwrap();
    staged.write(b"active").unwrap();
    vault.fs().cleanup_staged().unwrap();
    assert_eq!(vault.read(".a.md.amby-tmp-1-1").unwrap(), b"unpublished");
    assert_eq!(vault.read(".personal.amby-tmp-backup").unwrap(), b"mine");
    staged.publish(None, ExpectedLocal::Any).unwrap();
    assert_eq!(vault.read("live.md").unwrap(), b"active");
}

#[test]
fn sync_cleanup_moves_stale_files_out_of_the_tree_without_losing_bytes() {
    // С3, Д10
    let vault = Vault::new();
    for path in [
        vault.put(".a.md.amby-tmp-1-1", b"half"),
        vault.put("Deep/er/.b.md.amby-tmp-77-3", b"other"),
    ] {
        fs::OpenOptions::new()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_600_000_000))
            .unwrap();
    }
    vault.put("keep.md", b"keep");
    vault.put(".hidden-but-ours", b"keep");
    vault.put("Deep/er/c.md", b"keep");
    vault.fs().cleanup_staged().unwrap();
    vault.fs().cleanup_staged().unwrap();
    assert!(vault.read(".a.md.amby-tmp-1-1").is_none());
    assert!(vault.read("Deep/er/.b.md.amby-tmp-77-3").is_none());
    let mut recovered: Vec<_> = fs::read_dir(vault.root.join(".amby/recovery/staging"))
        .unwrap()
        .map(|entry| fs::read(entry.unwrap().path()).unwrap())
        .collect();
    recovered.sort();
    assert_eq!(
        recovered,
        [
            b".a.md.amby-tmp-1-1\n".to_vec(),
            b"Deep/er/.b.md.amby-tmp-77-3\n".to_vec(),
            b"half".to_vec(),
            b"other".to_vec()
        ]
    );
    assert!(vault.read("keep.md").is_some());
    assert!(vault.read(".hidden-but-ours").is_some());
    assert!(vault.read("Deep/er/c.md").is_some());
}

fn journal(vault: &Vault, folder: &str, name: &str, status: &str) {
    vault.put(
        &format!(".amby/recovery/{folder}/{name}.json"),
        format!(r#"{{"format":"x","status":"{status}","operationId":"{name}"}}"#).as_bytes(),
    );
}

#[test]
fn an_unfinished_journal_is_pending_and_a_finished_one_is_not() {
    // Р8, Д59: "while a journal is unfinished, outgoing changes are not sent"
    let vault = Vault::new();
    assert!(!pending_journals(&vault.root), "no .amby at all");
    vault.put(
        ".amby/recovery/draft-a.json",
        br#"{"id":"a","content":"unsaved text"}"#,
    );
    assert!(
        !pending_journals(&vault.root),
        "an editor draft is not a journal"
    );
    journal(&vault, "database_relations", "op1", "completed");
    journal(&vault, "database_relation_schemas", "op2", "rolledBack");
    assert!(!pending_journals(&vault.root), "finished journals");
    journal(&vault, "database_relations", "op3", "inProgress");
    assert!(pending_journals(&vault.root));
}

#[test]
fn every_kind_of_multi_file_journal_counts() {
    for (folder, status) in [
        ("database_relations", "planned"),
        ("database_relations", "inProgress"),
        ("database_relation_schemas", "inProgress"),
        ("database_batches", "planned"),
        ("creative", "inProgress"),
        ("projects", "inProgress"),
    ] {
        let vault = Vault::new();
        journal(&vault, folder, "op", status);
        assert!(pending_journals(&vault.root), "{folder} {status}");
        let mut fs = vault.fs();
        assert!(fs.recovery_pending().unwrap(), "{folder} {status}");
    }
    let vault = Vault::new();
    vault.put(".amby/migrations/mig.json", br#"{"status":"inProgress"}"#);
    assert!(pending_journals(&vault.root), "an id migration journal");
}

#[test]
fn a_companion_file_of_a_finished_journal_is_not_a_journal() {
    // macOS keeps file attributes in `._<name>` on a disk without them (exFAT, FAT).
    let vault = Vault::new();
    journal(&vault, "database_relations", "op1", "completed");
    for folder in ["recovery/database_relations", "migrations"] {
        vault.put(
            &format!(".amby/{folder}/._op1.json"),
            b"\x00\x05\x16\x07\x00\x02\x00\x00Mac OS X        ",
        );
    }
    assert!(!pending_journals(&vault.root));
}

#[test]
fn a_journal_that_cannot_be_read_holds_outgoing_changes_back() {
    // Safe side: a half-done operation must not leave the computer
    let vault = Vault::new();
    vault.put(
        ".amby/recovery/database_relations/broken.json",
        b"{ not json",
    );
    assert!(pending_journals(&vault.root));
    // A journal moved to quarantine is no longer blocking.
    let vault = Vault::new();
    vault.put(
        ".amby/recovery/database_batches/quarantine/broken.json",
        b"{ not json",
    );
    assert!(!pending_journals(&vault.root));
}

#[test]
fn the_rules_of_names_follow_the_system() {
    // Р9
    let rules = vault_rules();
    if cfg!(target_os = "macos") {
        assert!(rules.case_insensitive && !rules.windows_names);
        assert_eq!(rules.max_path_bytes, 1024);
    } else if cfg!(windows) {
        assert!(rules.case_insensitive && rules.windows_names);
        assert_eq!(rules.max_path_bytes, 259);
    } else {
        assert!(!rules.case_insensitive && !rules.windows_names);
        assert_eq!(rules.max_path_bytes, 4096);
    }
    assert_eq!(rules.max_segment_bytes, 255);
}

fn vault_rules() -> amby_sync_core::engine::NameRules {
    Vault::new().fs().name_rules()
}

#[derive(Default)]
struct Recorder(Mutex<Vec<&'static str>>);

impl FsHooks for Recorder {
    fn batch_begin(&self) {
        self.0.lock().unwrap().push("begin");
    }
    fn batch_end(&self) {
        self.0.lock().unwrap().push("end");
    }
}

#[test]
fn batches_are_reported_to_the_application() {
    // Р8: events of the watcher are merged and the index is updated once
    let vault = Vault::new();
    let hooks = Arc::new(Recorder::default());
    let mut fs = VaultFs::with_hooks(vault.root.clone(), hooks.clone());
    fs.batch_begin();
    fs.batch_end();
    fs.batch_begin();
    fs.batch_end();
    assert_eq!(
        *hooks.0.lock().unwrap(),
        vec!["begin", "end", "begin", "end"]
    );
}

#[derive(Default)]
struct WrittenRecorder(Mutex<Vec<String>>);

impl FsHooks for WrittenRecorder {
    fn batch_begin(&self) {
        self.0.lock().unwrap().push("begin".into());
    }
    fn amby_written(&self, paths: &[String]) {
        self.0
            .lock()
            .unwrap()
            .push(format!("written {}", paths.join(",")));
    }
    fn batch_end(&self) {
        self.0.lock().unwrap().push("end".into());
    }
}

fn write_file(fs: &mut VaultFs, path: &str, bytes: &[u8]) {
    let mut staged = fs.begin_write(path).unwrap();
    staged.write(bytes).unwrap();
    staged.publish(None, ExpectedLocal::Any).unwrap();
}

#[test]
fn a_batch_tells_which_files_of_amby_it_wrote_before_it_ends() {
    // З65: the watcher does not look into `.amby/`, so the files of `.amby/` that a batch wrote
    // (the groups of properties) are reported once, relative to the vault, before the end of the
    // batch; notes are the business of the watcher and are not repeated
    let vault = Vault::new();
    let hooks = Arc::new(WrittenRecorder::default());
    let mut fs = VaultFs::with_hooks(vault.root.clone(), hooks.clone());
    write_file(&mut fs, ".amby/properties/prop_0.jsonl", b"outside a batch");
    fs.batch_begin();
    write_file(&mut fs, ".amby/properties/prop_3.jsonl", b"{}");
    write_file(&mut fs, "Notes/a.md", b"a");
    write_file(&mut fs, ".amby/blocks/n.json", b"{}");
    write_file(&mut fs, ".amby/properties/prop_3.jsonl", b"{\"v\":2}");
    fs.batch_end();
    assert_eq!(
        *hooks.0.lock().unwrap(),
        vec![
            "begin".to_string(),
            "written .amby/properties/prop_3.jsonl,.amby/blocks/n.json".to_string(),
            "end".to_string(),
        ]
    );
}

#[test]
fn a_batch_that_wrote_nothing_in_amby_tells_nothing_about_it() {
    // З65
    let vault = Vault::new();
    let hooks = Arc::new(WrittenRecorder::default());
    let mut fs = VaultFs::with_hooks(vault.root.clone(), hooks.clone());
    fs.batch_begin();
    write_file(&mut fs, "Notes/a.md", b"a");
    fs.batch_end();
    fs.batch_begin();
    fs.batch_end();
    assert_eq!(
        *hooks.0.lock().unwrap(),
        vec!["begin", "end", "begin", "end"]
    );
}

#[test]
fn a_batch_reports_property_removals_and_both_sides_of_renames() {
    let vault = Vault::new();
    let hooks = Arc::new(WrittenRecorder::default());
    let mut fs = VaultFs::with_hooks(vault.root.clone(), hooks.clone());
    vault.put(".amby/properties/removed.jsonl", b"{}");
    vault.put(".amby/properties/renamed.jsonl", b"{}");
    fs.batch_begin();
    fs.move_to_trash(
        ".amby/properties/removed.jsonl",
        TrashReason::RemoteDeletion,
    )
    .unwrap();
    fs.rename(
        ".amby/properties/renamed.jsonl",
        ".amby/properties/new-name.jsonl",
    )
    .unwrap();
    fs.batch_end();

    assert_eq!(
        *hooks.0.lock().unwrap(),
        vec![
            "begin".to_string(),
            "written .amby/properties/removed.jsonl,.amby/properties/renamed.jsonl,.amby/properties/new-name.jsonl".to_string(),
            "end".to_string(),
        ]
    );
}

#[test]
fn a_batch_reports_a_renamed_properties_directory_and_its_removal() {
    let vault = Vault::new();
    let hooks = Arc::new(WrittenRecorder::default());
    let mut fs = VaultFs::with_hooks(vault.root.clone(), hooks.clone());
    vault.put(".amby/properties/prop_0.jsonl", b"{}");
    fs.batch_begin();
    fs.rename(".amby/properties", ".amby/properties-old")
        .unwrap();
    fs.create_dir(".amby/properties").unwrap();
    assert!(fs.remove_empty_dir(".amby/properties").unwrap());
    fs.batch_end();

    assert_eq!(
        *hooks.0.lock().unwrap(),
        vec![
            "begin".to_string(),
            "written .amby/properties,.amby/properties-old".to_string(),
            "end".to_string(),
        ]
    );
}

// ----- a save between the check and the publish (SYNC-01, С9) -----

#[test]
fn a_publish_over_a_file_that_changed_is_refused_and_keeps_it() {
    let vault = Vault::new();
    vault.put("a.md", b"as the decision saw it");
    let mut fs = vault.fs();
    let mut staged = fs.begin_write("a.md").unwrap();
    staged.write(b"from the server").unwrap();
    vault.put("a.md", b"saved by the person meanwhile");
    let result = staged.publish(
        Some(SnapshotReason::SyncOverwrite),
        ExpectedLocal::Hash(amby_sync_core::crypto::primitives::blake3_hash(
            b"as the decision saw it",
        )),
    );
    assert!(matches!(result, Err(FsError::Changed(_))), "{result:?}");
    assert_eq!(
        vault.read("a.md").unwrap(),
        b"saved by the person meanwhile"
    );
    assert!(vault.temp_files().is_empty());
}

#[test]
fn a_publish_of_a_new_file_is_refused_when_one_appeared() {
    let vault = Vault::new();
    let mut fs = vault.fs();
    let mut staged = fs.begin_write("n.md").unwrap();
    staged.write(b"from the server").unwrap();
    vault.put("n.md", b"made by the person meanwhile");
    let result = staged.publish(None, ExpectedLocal::Absent);
    assert!(matches!(result, Err(FsError::Changed(_))), "{result:?}");
    assert_eq!(vault.read("n.md").unwrap(), b"made by the person meanwhile");
    assert!(vault.temp_files().is_empty());
}

#[test]
fn a_save_of_another_program_at_the_replacement_stays_and_sync_is_refused() {
    let vault = Vault::new();
    let note = vault.put("a.md", b"as the decision saw it");
    let mut fs = vault.fs();
    let mut staged = fs.begin_write("a.md").unwrap();
    staged.write(b"from the server").unwrap();
    let outside = note.clone();
    amby_core::atomic_fs::before_replacing(&note, move || {
        fs::write(outside, b"saved by another program").unwrap();
    });
    let result = staged.publish(
        Some(SnapshotReason::SyncOverwrite),
        ExpectedLocal::Hash(amby_sync_core::crypto::primitives::blake3_hash(
            b"as the decision saw it",
        )),
    );
    assert!(matches!(result, Err(FsError::Changed(_))), "{result:?}");
    assert_eq!(vault.read("a.md").unwrap(), b"saved by another program");
    assert!(vault.temp_files().is_empty());
}

#[test]
fn a_file_another_program_makes_at_the_publication_stays_and_sync_is_refused() {
    let vault = Vault::new();
    let mut fs = vault.fs();
    let mut staged = fs.begin_write("n.md").unwrap();
    staged.write(b"from the server").unwrap();
    let note = vault.root.join("n.md");
    let outside = note.clone();
    amby_core::atomic_fs::before_replacing(&note, move || {
        fs::write(outside, b"made by another program").unwrap();
    });
    let result = staged.publish(None, ExpectedLocal::Absent);
    assert!(matches!(result, Err(FsError::Changed(_))), "{result:?}");
    assert_eq!(vault.read("n.md").unwrap(), b"made by another program");
    assert!(vault.temp_files().is_empty());
}

#[test]
fn a_publish_over_the_expected_file_goes_through() {
    let vault = Vault::new();
    vault.put("a.md", b"old");
    let mut fs = vault.fs();
    let mut staged = fs.begin_write("a.md").unwrap();
    staged.write(b"new").unwrap();
    staged
        .publish(
            None,
            ExpectedLocal::Hash(amby_sync_core::crypto::primitives::blake3_hash(b"old")),
        )
        .unwrap();
    assert_eq!(vault.read("a.md").unwrap(), b"new");
}

#[cfg(unix)]
#[test]
fn a_file_rename_moves_the_same_file_without_copying_and_refuses_a_taken_name() {
    use std::os::unix::fs::MetadataExt;
    let vault = Vault::new();
    vault.put("a.md", b"A");
    vault.put("taken.md", b"T");
    let inode = fs::metadata(vault.root.join("a.md")).unwrap().ino();
    let mut local = vault.fs();
    assert!(matches!(
        local.rename("a.md", "taken.md"),
        Err(FsError::AlreadyExists(_))
    ));
    assert_eq!(vault.read("a.md").unwrap(), b"A");
    assert_eq!(vault.read("taken.md").unwrap(), b"T");
    local.rename("a.md", "Sub/b.md").unwrap();
    assert!(vault.read("a.md").is_none());
    assert_eq!(vault.read("Sub/b.md").unwrap(), b"A");
    assert_eq!(
        fs::metadata(vault.root.join("Sub/b.md")).unwrap().ino(),
        inode
    );
    let leftovers = fs::read_dir(vault.root.join("Sub")).unwrap().count();
    assert_eq!(leftovers, 1, "no staging or temp sibling is left");
}

#[test]
fn recovered_staging_files_are_never_listed_or_synchronised() {
    // The recovery area (`.amby/recovery/`, including `staging/`) stays on this computer.
    let vault = Vault::new();
    vault.put("note.md", b"x");
    vault.put(
        ".amby/recovery/staging/01ARZ3NDEKTSV4RRFFQ69G5FAV.note.md.amby-tmp-1-2",
        b"unsaved",
    );
    vault.put(
        ".amby/recovery/staging/01ARZ3NDEKTSV4RRFFQ69G5FAV.origin.txt",
        b"note.md\n",
    );
    let listing = vault.fs().list().unwrap();
    assert!(
        listing
            .entries
            .iter()
            .all(|entry| !entry.path.starts_with(".amby/recovery/")),
        "recovery content was listed: {:?}",
        listing.entries
    );
    for path in [
        ".amby/recovery/staging/01ARZ3NDEKTSV4RRFFQ69G5FAV.origin.txt",
        ".amby/recovery/staging/01ARZ3NDEKTSV4RRFFQ69G5FAV.x.amby-tmp-1-2",
        ".amby/recovery/staging",
    ] {
        assert!(is_excluded_path(path), "{path} must be excluded");
    }
}

#[test]
fn create_dir_renames_ancestor_segments_of_nested_folders() {
    let vault = Vault::new();
    let mut local = vault.fs();
    if !local.name_rules().case_insensitive {
        return;
    }
    fs::create_dir_all(vault.root.join("A/B")).unwrap();
    local.create_dir("a/B").unwrap();
    let top: Vec<_> = fs::read_dir(&vault.root)
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|name| name != ".amby")
        .collect();
    assert_eq!(top, vec!["a"]);
    let inner: Vec<_> = fs::read_dir(vault.root.join("a"))
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(inner, vec!["B"]);
}

#[cfg(target_os = "macos")]
#[test]
fn create_dir_renames_nfd_entry_to_nfc_case() {
    use unicode_normalization::UnicodeNormalization;
    let vault = Vault::new();
    let mut local = vault.fs();
    if !local.name_rules().case_insensitive {
        return;
    }
    fs::create_dir_all(vault.root.join("E\u{0301}")).unwrap();
    local.create_dir("\u{00e9}").unwrap();
    let top: Vec<_> = fs::read_dir(&vault.root)
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().nfc().collect::<String>())
        .filter(|name| name != ".amby")
        .collect();
    assert_eq!(top, vec!["\u{00e9}"]);
}

#[test]
fn create_dir_renames_ancestor_when_leaf_does_not_exist() {
    let vault = Vault::new();
    let mut local = vault.fs();
    if !local.name_rules().case_insensitive {
        return;
    }
    fs::create_dir_all(vault.root.join("A")).unwrap();
    local.create_dir("a/new_sub").unwrap();
    let top: Vec<_> = fs::read_dir(&vault.root)
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|name| name != ".amby")
        .collect();
    assert_eq!(top, vec!["a"]);
    assert!(vault.root.join("a/new_sub").is_dir());
}

#[test]
fn rename_from_root_fixes_existing_ancestor_casing() {
    let vault = Vault::new();
    let mut local = vault.fs();
    if !local.name_rules().case_insensitive {
        return;
    }
    fs::create_dir_all(vault.root.join("Foo")).unwrap();
    vault.put("root.md", b"hello");
    local.rename("root.md", "foo/root.md").unwrap();
    let top: Vec<_> = fs::read_dir(&vault.root)
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|name| name != ".amby")
        .collect();
    assert_eq!(top, vec!["foo"]);
    assert!(vault.root.join("foo/root.md").is_file());
}

#[test]
fn detect_case_insensitive_does_not_probe_parent_of_root() {
    let vault = Vault::new();
    // Place a sibling with flipped case next to vault.root. If detect_case_insensitive probed
    // root.parent(), it would inspect that sibling / parent volume instead of vault.root.
    // On a case-insensitive volume, an empty vault (no ASCII entry) falls back to platform cfg;
    // with a real ASCII entry inside root, it probes inside root directly.
    let dir_name = vault
        .root
        .file_name()
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();
    let parent = vault.root.parent().unwrap().to_path_buf();
    let flipped = super::vault_fs::flip_ascii_case(&dir_name);
    if let Some(flipped_name) = flipped {
        let _ = fs::create_dir_all(parent.join(&flipped_name));
    }
    // Vault with `.amby` inside should match its own volume's behavior without using parent.
    assert_eq!(
        super::vault_fs::detect_case_insensitive(&vault.root),
        cfg!(any(target_os = "macos", windows))
    );
}

#[test]
fn publish_updates_case_only_parent_directory_spelling() {
    let vault = Vault::new();
    let mut local = vault.fs();
    if !local.name_rules().case_insensitive {
        return;
    }
    fs::create_dir_all(vault.root.join("Foo")).unwrap();
    let mut staged = local.begin_write("foo/note.md").unwrap();
    staged.write(b"hello").unwrap();
    staged.publish(None, ExpectedLocal::Absent).unwrap();
    let top: Vec<_> = fs::read_dir(&vault.root)
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|name| name != ".amby")
        .collect();
    assert_eq!(top, vec!["foo"]);
    assert_eq!(fs::read(vault.root.join("foo/note.md")).unwrap(), b"hello");
}

#[test]
fn publish_updates_case_only_ancestor_when_creating_nested_subdir() {
    let vault = Vault::new();
    let mut local = vault.fs();
    if !local.name_rules().case_insensitive {
        return;
    }
    fs::create_dir_all(vault.root.join("A")).unwrap();
    let mut staged = local.begin_write("a/new_sub/note.md").unwrap();
    staged.write(b"nested").unwrap();
    staged.publish(None, ExpectedLocal::Absent).unwrap();
    let top: Vec<_> = fs::read_dir(&vault.root)
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|name| name != ".amby")
        .collect();
    assert_eq!(top, vec!["a"]);
    assert_eq!(
        fs::read(vault.root.join("a/new_sub/note.md")).unwrap(),
        b"nested"
    );
}
