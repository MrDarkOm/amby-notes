use crate::archive::test_support::Vault;
use crate::recycle_bin::{self, DeleteMode};
use crate::watcher::WatcherState;

const NOTE_DELETED: &[u8] =
    b"---\namby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\n---\ndeleted into the archive";
const NOTE_ARCHIVED: &[u8] =
    b"---\namby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAW\n---\narchived by the command";

fn active(vault: &Vault) -> crate::vault_context::VaultContext {
    let context = crate::vault_context::VaultContext::new();
    context
        .activate(vault.root.to_str().unwrap(), |_| Ok(()), |_, _| ())
        .unwrap();
    context
}

#[test]
fn k4_delete_with_the_archive_setting_does_what_the_archive_action_does() {
    // К4: «Переносить в архив» — «Удалить» делает то же, что «В архив» (К1).
    let vault = Vault::new();
    // The note already has its amby-id, so opening the vault does not add one (frozen-test fix).
    vault.put("Notes/a.md", NOTE_DELETED);
    let context = active(&vault);
    crate::commands::mutations::delete_item_inner(
        &context,
        &WatcherState::new(),
        None,
        vault.path("Notes/a.md").to_string_lossy().to_string(),
        DeleteMode::Archive,
    )
    .unwrap();
    assert!(!vault.exists("Notes/a.md"));
    assert_eq!(
        vault.read(".amby/archive/Notes/a.md").as_deref(),
        Some(NOTE_DELETED)
    );
    assert!(
        recycle_bin::list(&vault.root).is_empty(),
        "not the old trash"
    );
}

#[test]
fn k1_the_archive_action_of_the_command_writes_the_archive() {
    let vault = Vault::new();
    // The note already has its amby-id, so opening the vault does not add one (frozen-test fix).
    vault.put("Notes/a.md", NOTE_ARCHIVED);
    let context = active(&vault);
    crate::commands::mutations::archive_item_inner(
        &context,
        &WatcherState::new(),
        None,
        vault.path("Notes/a.md").to_string_lossy().to_string(),
    )
    .unwrap();
    assert!(!vault.exists("Notes/a.md"));
    assert_eq!(
        vault.read(".amby/archive/Notes/a.md").as_deref(),
        Some(NOTE_ARCHIVED)
    );
    assert!(recycle_bin::list(&vault.root).is_empty());
    assert_eq!(
        vault.metas().len(),
        1,
        "К8: the record is written by the command too"
    );
}

#[test]
fn restore_refuses_a_stale_workspace_even_if_the_archive_paths_match() {
    let original = Vault::new();
    let other = Vault::new();
    let relative = "Project/Project.md";
    original.put(".amby/archive/Project/Project.md", NOTE_ARCHIVED);
    other.put(".amby/archive/Project/Project.md", NOTE_DELETED);
    let context = active(&other);
    let watcher = WatcherState::new();
    let restore = crate::commands::history::restore_archive_inner;
    assert!(restore(
        &context,
        &watcher,
        relative,
        original.root.to_str().unwrap()
    )
    .is_err());
    assert!(!other.exists(relative));
    assert_eq!(
        other.read(".amby/archive/Project/Project.md").as_deref(),
        Some(NOTE_DELETED)
    );
    context
        .activate(original.root.to_str().unwrap(), |_| Ok(()), |_, _| ())
        .unwrap();
    let restored = restore(
        &context,
        &watcher,
        relative,
        original.root.to_str().unwrap(),
    )
    .unwrap();
    assert_eq!(
        restored.outcome.mutation.primary_path.as_deref(),
        original.path(relative).to_str()
    );
    assert_eq!(original.read(relative).as_deref(), Some(NOTE_ARCHIVED));
    assert!(!other.exists(relative));
}

#[test]
fn a_restored_folder_is_searchable_and_keeps_its_versions_without_reopening() {
    let vault = Vault::new();
    vault.put("Project/a.md", NOTE_ARCHIVED);
    let empty = vault.path("Project/Empty");
    std::fs::create_dir_all(&empty).unwrap();
    let context = active(&vault);
    let watcher = WatcherState::new();
    let hits = |query: &str| {
        let conn = context.conn.lock().unwrap();
        crate::vault_index::search_notes(conn.as_ref().unwrap(), &vault.root, query)
            .unwrap()
            .len()
    };
    let note = vault.path("Project/a.md");
    crate::history::snapshot_before_write(&vault.root, &note, b"next", "manual").unwrap();
    assert_eq!(hits("archived by the command"), 1);
    crate::commands::mutations::archive_item_inner(
        &context,
        &watcher,
        None,
        vault.path("Project").to_string_lossy().to_string(),
    )
    .unwrap();
    assert_eq!(hits("archived by the command"), 0);
    crate::commands::history::restore_archive_inner(
        &context,
        &watcher,
        "Project/a.md",
        vault.root.to_str().unwrap(),
    )
    .unwrap();
    assert_eq!(hits("archived by the command"), 1);
    assert!(empty.is_dir());
    assert!(!crate::history::list_snapshots(&vault.root, &note)
        .unwrap()
        .is_empty());
}

type Removal = fn(
    &crate::vault_context::VaultContext,
    &WatcherState,
    String,
) -> Result<crate::model::MutationOutcome, crate::storage_error::StorageError>;

/// The ways of the commands to take an item away that a test may run. The system trash is not
/// among them: a refusal of the system asks Finder, and a success leaves the file in the user's
/// real trash.
const REMOVALS: [(&str, Removal); 3] = [
    ("delete permanently", |context, watcher, path| {
        crate::commands::mutations::delete_item_inner(
            context,
            watcher,
            None,
            path,
            DeleteMode::Permanent,
        )
    }),
    ("delete into the archive", |context, watcher, path| {
        crate::commands::mutations::delete_item_inner(
            context,
            watcher,
            None,
            path,
            DeleteMode::Archive,
        )
    }),
    ("archive", |context, watcher, path| {
        crate::commands::mutations::archive_item_inner(context, watcher, None, path)
    }),
];

fn own_writes(
    watcher: &WatcherState,
) -> std::collections::BTreeMap<std::path::PathBuf, crate::watcher::PathFingerprint> {
    let records = watcher.self_writes.own_writes.lock().unwrap();
    records
        .iter()
        .map(|(path, record)| (path.clone(), record.expected.clone()))
        .collect()
}

fn hits(context: &crate::vault_context::VaultContext, vault: &Vault, query: &str) -> usize {
    let conn = context.conn.lock().unwrap();
    crate::vault_index::search_notes(conn.as_ref().unwrap(), &vault.root, query)
        .unwrap()
        .len()
}

#[test]
fn a_removal_registers_its_paths_reports_the_root_and_says_how_to_undo_it() {
    for (name, remove) in REMOVALS {
        let vault = Vault::new();
        let note = vault.put("Project/a.md", NOTE_ARCHIVED);
        vault.put("Project/picture.png", b"image");
        let context = active(&vault);
        let watcher = WatcherState::new();
        let folder = vault.path("Project");

        let outcome = remove(&context, &watcher, folder.to_string_lossy().into_owned()).unwrap();

        assert!(!folder.exists(), "{name}");
        let gone = crate::watcher::PathFingerprint::Missing;
        let own = own_writes(&watcher);
        assert_eq!(own.get(&folder), Some(&gone), "{name}");
        assert_eq!(own.get(&note), Some(&gone), "{name}");
        assert_eq!(hits(&context, &vault, "archived by the command"), 0);
        assert_eq!(outcome.index_state, crate::model::IndexState::Healthy);
        assert!(outcome.warnings.is_empty(), "{name}");
        assert_eq!(outcome.mutation.also_touched, vec![folder.clone()]);
        assert_eq!(
            outcome.mutation.deleted_ids,
            vec!["01ARZ3NDEKTSV4RRFFQ69G5FAW".to_owned()]
        );
        assert_eq!(
            outcome.rewritten_notes,
            Some((context.generation().unwrap(), Vec::new()))
        );
        let undo = (name != "delete permanently").then(|| crate::model::UndoRecord::Archive {
            source_path: folder.to_string_lossy().into_owned(),
            archive_id: "Project".to_owned(),
        });
        assert_eq!(outcome.mutation.undo, undo, "{name}");
    }
}

/// The name in the archive is taken: the record of the undo names the free one the item got.
#[test]
fn a_removal_into_a_taken_archive_name_replaces_nothing_and_names_the_new_place() {
    for (name, remove) in &REMOVALS[1..] {
        let vault = Vault::new();
        let note = vault.put("a.md", NOTE_ARCHIVED);
        vault.put(".amby/archive/a.md", NOTE_DELETED);
        let context = active(&vault);
        let outcome = remove(
            &context,
            &WatcherState::new(),
            note.to_string_lossy().into_owned(),
        )
        .unwrap();
        let Some(crate::model::UndoRecord::Archive { archive_id, .. }) = outcome.mutation.undo
        else {
            panic!("{name}: no archive record");
        };
        assert_ne!(archive_id, "a.md");
        let archived = vault.archived();
        assert_eq!(archived.get("a.md").map(Vec::as_slice), Some(NOTE_DELETED));
        assert_eq!(
            archived.get(&archive_id).map(Vec::as_slice),
            Some(NOTE_ARCHIVED),
            "{name}"
        );
    }
}

/// A move the file system refuses: the item, its row in the index and the archive stay as they
/// were, and the expected removal is forgotten, so a later real one is not taken for our own.
#[cfg(unix)]
#[test]
fn a_refused_removal_changes_nothing_and_forgets_the_expected_paths() {
    use std::os::unix::fs::PermissionsExt;
    for (name, remove) in REMOVALS {
        let vault = Vault::new();
        let note = vault.put("Locked/a.md", NOTE_ARCHIVED);
        let context = active(&vault);
        let watcher = WatcherState::new();
        let locked = vault.path("Locked");
        let set_mode = |mode| {
            std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(mode)).unwrap();
        };
        set_mode(0o555);
        if std::fs::write(locked.join("probe"), b"x").is_ok() {
            // Running as a user who ignores permissions: the failure cannot be provoked here.
            set_mode(0o755);
            return;
        }
        let result = remove(&context, &watcher, note.to_string_lossy().into_owned());
        set_mode(0o755);

        assert!(result.is_err(), "{name}");
        assert_eq!(vault.read("Locked/a.md").as_deref(), Some(NOTE_ARCHIVED));
        assert!(own_writes(&watcher).is_empty(), "{name}");
        assert_eq!(hits(&context, &vault, "archived by the command"), 1);
        assert!(vault.archived().is_empty(), "{name}");
        assert!(vault.metas().is_empty(), "{name}");
        // The same item can be taken away once the folder lets it go.
        remove(&context, &watcher, note.to_string_lossy().into_owned()).unwrap();
        assert!(!note.exists(), "{name}");
    }
}

/// The index cannot be updated after the item is gone: the removal is a success with a warning,
/// and an archived item can still be brought back.
#[test]
fn a_removal_with_a_broken_index_is_done_and_asks_for_a_rebuild() {
    for (name, remove) in REMOVALS {
        let vault = Vault::new();
        let note = vault.put("a.md", NOTE_ARCHIVED);
        let context = active(&vault);
        context
            .with_active(|active| {
                active
                    .connection
                    .execute_batch("ALTER TABLE notes RENAME TO notes_away")
                    .map_err(|error| error.to_string())
            })
            .unwrap();
        let watcher = WatcherState::new();
        let outcome = remove(&context, &watcher, note.to_string_lossy().into_owned()).unwrap();
        assert!(!note.exists(), "{name}");
        assert!(own_writes(&watcher).contains_key(&note), "{name}");
        assert_eq!(
            outcome.index_state,
            crate::model::IndexState::RebuildRequired
        );
        assert_eq!(
            outcome.warnings,
            vec![crate::model::OperationWarning::IndexRebuildRequired]
        );
        assert_eq!(
            outcome.mutation.undo.is_some(),
            name != "delete permanently",
            "{name}"
        );
    }
}
