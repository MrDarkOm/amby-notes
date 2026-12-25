//! The opening that may not give IDs (`Opening::assign_ids` = false): one pass over the notes that
//! either opens the vault or refuses before anything is written into a note.
use super::*;
use crate::index::IndexError;
use crate::vault::apply_id_migration;
use crate::vault::tree::TreeItem;
use std::fs;

const FIRST: &str = "01J00000000000000000000001";
const SECOND: &str = "01J00000000000000000000002";

struct Vault(PathBuf);
impl Vault {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("amby-opening-{}", ulid::Ulid::generate()));
        fs::create_dir_all(&root).unwrap();
        Self(root.canonicalize().unwrap())
    }
    fn note(&self, name: &str, id: Option<&str>) {
        let header = id.map_or(String::new(), |id| format!("---\namby-id: {id}\n---\n"));
        fs::write(self.0.join(name), format!("{header}Text of {name}\n")).unwrap();
    }
    fn open(&self, context: &VaultContext, assign_ids: bool) -> Result<OpenedForTest, IndexError> {
        let mut seen = Vec::new();
        let opened = context.activate_with(
            self.0.to_str().unwrap(),
            Opening {
                assign_ids,
                progress: &mut |stage| seen.push(stage),
            },
            |_| Ok(()),
            |loaded, generation| (loaded.notes.len(), generation),
        )?;
        Ok((opened.0, opened.1, seen))
    }
}
type OpenedForTest = (usize, u64, Vec<OpeningStage>);
impl Drop for Vault {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn a_note_without_an_id_refuses_the_opening_and_nothing_is_written() {
    let (old, new) = (Vault::new(), Vault::new());
    old.note("Old.md", Some(FIRST));
    new.note("A.md", Some(SECOND));
    new.note("B.md", None);
    let before = fs::read(new.0.join("B.md")).unwrap();
    let context = VaultContext::new();
    let (_, generation, _) = old.open(&context, false).unwrap();

    assert!(matches!(
        new.open(&context, false).unwrap_err(),
        IndexError::NeedsIdentity
    ));

    assert_eq!(fs::read(new.0.join("B.md")).unwrap(), before);
    let journals = fs::read_dir(new.0.join(".amby/migrations"))
        .map(|entries| entries.filter_map(Result::ok).collect::<Vec<_>>())
        .unwrap_or_default()
        .into_iter()
        .filter(|entry| entry.path().extension().is_some_and(|kind| kind == "json"));
    assert_eq!(journals.count(), 0, "no ID migration was begun");
    assert_eq!(context.root().unwrap(), old.0, "the old vault stays open");
    assert_eq!(context.generation().unwrap(), generation);

    assert_eq!(apply_id_migration(&new.0).unwrap().modified_paths.len(), 1);
    assert_eq!(new.open(&context, false).unwrap().0, 2);
    assert_eq!(context.root().unwrap(), new.0);
}

#[test]
fn a_note_that_came_without_an_id_is_found_with_an_index_too() {
    let vault = Vault::new();
    vault.note("A.md", Some(FIRST));
    vault.open(&VaultContext::new(), false).unwrap();
    vault.note("From outside.md", None);
    let context = VaultContext::new();
    assert!(matches!(
        vault.open(&context, false).unwrap_err(),
        IndexError::NeedsIdentity
    ));
    assert_eq!(vault.open(&context, true).unwrap().0, 2);
}

#[test]
fn a_file_changed_while_the_vault_was_closed_is_read_again() {
    let vault = Vault::new();
    vault.note("A.md", Some(FIRST));
    vault.open(&VaultContext::new(), false).unwrap();
    // The ID was taken out by another program.
    vault.note("A.md", None);
    assert!(matches!(
        vault.open(&VaultContext::new(), false).unwrap_err(),
        IndexError::NeedsIdentity
    ));
}

/// A rename made in Finder while Amby was closed is first seen by the ordinary opening.
#[test]
fn a_note_renamed_while_the_vault_was_closed_keeps_its_history() {
    let vault = Vault::new();
    vault.note("Ideas.md", Some(FIRST));
    vault.open(&VaultContext::new(), false).unwrap();
    let (old, new) = (vault.0.join("Ideas.md"), vault.0.join("Renamed.md"));
    crate::history::snapshot_before_write(&vault.0, &old, b"new text", "edit").unwrap();
    fs::rename(&old, &new).unwrap();

    vault.open(&VaultContext::new(), false).unwrap();

    assert_eq!(
        crate::history::list_snapshots(&vault.0, &new)
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn broken_and_duplicate_notes_do_not_stop_the_opening() {
    let vault = Vault::new();
    vault.note("A.md", Some(FIRST));
    vault.note("Copy.md", Some(FIRST));
    fs::write(vault.0.join("Broken.md"), "---\n: [\n---\nText\n").unwrap();
    fs::write(vault.0.join("Bytes.md"), b"\xff\xfe\x00").unwrap();
    for _ in 0..2 {
        assert_eq!(vault.open(&VaultContext::new(), false).unwrap().0, 3);
    }
}

#[test]
fn an_unfinished_migration_still_stops_the_opening() {
    let vault = Vault::new();
    vault.note("A.md", None);
    apply_id_migration(&vault.0).unwrap();
    let journal = fs::read_dir(vault.0.join(".amby/migrations"))
        .unwrap()
        .filter_map(|entry| Some(entry.ok()?.path()))
        .find(|path| path.extension().is_some_and(|kind| kind == "json"))
        .unwrap();
    let mut value: serde_json::Value =
        serde_json::from_slice(&fs::read(&journal).unwrap()).unwrap();
    value["status"] = "inProgress".into();
    fs::write(&journal, serde_json::to_vec(&value).unwrap()).unwrap();
    let error = vault
        .open(&VaultContext::new(), false)
        .unwrap_err()
        .to_string();
    assert!(error.contains("must be recovered"), "{error}");
}

#[test]
fn the_answer_to_the_window_leaves_out_the_list_that_it_does_not_use() {
    let vault = Vault::new();
    vault.note("A.md", Some(FIRST));
    let root = vault.0.to_str().unwrap();
    let answer = VaultContext::new()
        .activate(
            root,
            |_| Ok(()),
            |loaded, _| serde_json::to_value(&loaded).unwrap(),
        )
        .unwrap();
    let mut keys: Vec<_> = answer.as_object().unwrap().keys().cloned().collect();
    keys.sort();
    assert_eq!(keys, ["generation", "sync", "tree", "vaultPath"]);
    assert_eq!(answer["tree"][0]["id"], FIRST);
    let mut sync: Vec<_> = answer["sync"]
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect();
    sync.sort();
    assert_eq!(sync, ["deleted", "inserted", "updated", "warnings"]);
}

#[test]
fn building_the_index_tells_how_many_notes_are_read() {
    let vault = Vault::new();
    for index in 0..5 {
        vault.note(
            &format!("N{index}.md"),
            Some(&format!("01J0000000000000000000001{index}")),
        );
    }
    let (_, _, stages) = vault.open(&VaultContext::new(), false).unwrap();
    let notes: Vec<_> = stages
        .iter()
        .filter_map(|stage| match stage {
            OpeningStage::Notes { done, total } => Some((*done, *total)),
            OpeningStage::Search | OpeningStage::Databases => None,
        })
        .collect();
    assert_eq!(notes, (1..=5).map(|done| (done, 5)).collect::<Vec<_>>());
    assert_eq!(stages[5..], [OpeningStage::Search, OpeningStage::Databases]);
    // With an index nothing is built, so nothing is told about the notes.
    let (_, _, stages) = vault.open(&VaultContext::new(), false).unwrap();
    assert_eq!(stages, [OpeningStage::Databases]);
}

/// The window no longer gets `path_to_id`: for the path ids of an old session it looks a note up in
/// the tree, through `children` and `bundle_members`. Both have to name the same id.
#[test]
fn the_tree_names_the_same_id_for_every_path_of_the_sync_report() {
    fn find<'a>(items: &'a [TreeItem], path: &str) -> Option<&'a TreeItem> {
        items.iter().find_map(|item| {
            (item.item_type == "file" && item.path == path)
                .then_some(item)
                .or_else(|| find(item.children.as_deref().unwrap_or_default(), path))
                .or_else(|| find(item.bundle_members.as_deref().unwrap_or_default(), path))
        })
    }
    let vault = Vault::new();
    for folder in ["Bundle", "Attached", "Tasks"] {
        fs::create_dir_all(vault.0.join(folder)).unwrap();
    }
    let manifest = |folder: &str, id: &str, kind: &str| {
        let value = serde_json::json!({
            "format": "amby-database",
            "formatVersion": 1,
            "containerKind": kind,
            "databaseId": id,
            "name": folder,
            "locked": false,
            "membership": {"kind": "filesystem-descendants", "recursive": true},
            "properties": [],
            "viewOrder": [],
            "defaultViewId": null,
            "templateOrder": [],
            "defaultTemplateId": null
        });
        fs::write(
            vault.0.join(folder).join("ambd.json"),
            serde_json::to_vec(&value).unwrap(),
        )
        .unwrap();
    };
    manifest("Attached", "01J00000000000000000000010", "attached");
    manifest("Tasks", "01J00000000000000000000011", "standalone");
    vault.note("Plain.md", Some(FIRST));
    vault.note("Duplicate.md", Some(FIRST));
    vault.note("Bundle/Bundle.md", Some(SECOND));
    vault.note("Bundle/Child.md", None);
    vault.note("Attached/Attached.md", Some("01J00000000000000000000003"));
    vault.note("Tasks/Tasks.md", Some("01J00000000000000000000004"));
    vault.note("Tasks/Row.md", Some("01J00000000000000000000005"));
    vault.note("Tasks/Second row.md", None);
    fs::write(vault.0.join("Broken.md"), "---\n: [\n---\nText\n").unwrap();

    // Once while the index is built, once with the index.
    for _ in 0..2 {
        let loaded = VaultContext::new()
            .activate(vault.0.to_str().unwrap(), |_| Ok(()), |loaded, _| loaded)
            .unwrap();
        assert_eq!(loaded.sync.path_to_id.len(), 9);
        for (path, id) in &loaded.sync.path_to_id {
            let item = find(&loaded.tree, path).unwrap_or_else(|| panic!("{path} is not listed"));
            assert_eq!(&item.id, id, "{path}");
        }
    }
}
