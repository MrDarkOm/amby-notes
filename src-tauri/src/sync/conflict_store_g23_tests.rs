//! Card 50, appendix Г, Г23 at the border of the application: the store that the comparison reads.
//! A prefix of a set (a crash after `other`, after `base`, before `meta.json`, or a set that is still
//! arriving from another computer) and a set of a newer format are never listed, never read, never
//! resolved and never touched, not even by the pass that closes settled conflicts. A set made here
//! whose files were edited stays open and visible. The engine side (crash sweep, repeat, same set)
//! is in `sync/sim/tests/conflict_set_crash_g23.rs`.

use std::collections::{BTreeMap, BTreeSet};

use amby_sync_core::crypto::keys::ItemId;
use amby_sync_core::crypto::primitives::blake3_hash;
use amby_sync_core::engine::conflict_set::{encode_meta, SetMeta};
use amby_sync_core::engine::ConflictKind;

use super::conflict_store::{ConflictError, ConflictStore, FileConflictStore, Resolution};
use super::test_support::TempVault;

const ID: &str = "0123456789ab";
const OTHER: &[u8] = b"their version\n";
const BASE: &[u8] = b"base\n";
const CURRENT: &[u8] = b"my version\n";

fn item() -> ItemId {
    ItemId::from_bytes([0xd4; 16])
}

fn meta_bytes(id: &str, other: &[u8], base: Option<&[u8]>) -> Vec<u8> {
    encode_meta(&SetMeta {
        id: id.to_string(),
        kind: ConflictKind::BothEdited,
        item_id: item(),
        path: "Notes/n.md".into(),
        other: "other.md".into(),
        other_hash: blake3_hash(other),
        other_size: other.len() as u64,
        base: base.map(|_| "base.md".into()),
        base_hash: base.map(blake3_hash),
    })
}

fn vault() -> TempVault {
    let vault = TempVault::new("g23");
    vault.put("Notes/n.md", CURRENT);
    vault
}

fn store(vault: &TempVault, here: &[&str]) -> FileConflictStore {
    let created_here: BTreeSet<String> = here.iter().map(|id| (*id).to_string()).collect();
    FileConflictStore::new(vault.root.clone(), BTreeMap::new(), created_here)
}

fn everything(vault: &TempVault) -> BTreeMap<String, Vec<u8>> {
    walkdir::WalkDir::new(&vault.root)
        .into_iter()
        .flatten()
        .filter(|e| e.file_type().is_file())
        .map(|e| {
            let rel = e
                .path()
                .strip_prefix(&vault.root)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            (rel, std::fs::read(e.path()).unwrap())
        })
        .collect()
}

fn dir(id: &str) -> String {
    format!(".amby/conflicts/{id}")
}

/// Every way the store can be asked to act on `id`; each must refuse and change nothing.
fn nothing_can_act_on(vault: &TempVault, id: &str, expected: ConflictError) {
    let before = everything(vault);
    let mut store = store(vault, &[]);
    assert!(store.list().unwrap().is_empty(), "{id} is listed");
    assert_eq!(store.read(id).unwrap_err(), expected);
    for resolution in [
        Resolution::Current,
        Resolution::Other,
        Resolution::Assembled {
            text: "assembled\n".into(),
        },
    ] {
        assert_eq!(store.resolve(id, resolution).unwrap_err(), expected);
    }
    assert_eq!(store.keep_both(id).unwrap_err(), expected);
    assert!(store.settled().is_empty());
    assert!(store.close_settled().unwrap().is_empty());
    assert_eq!(everything(vault), before, "the store touched {id}");
}

#[test]
fn every_prefix_of_a_set_is_invisible_and_untouched() {
    // Crash after `other`; after `base`; and `meta.json` that names a base which is not there yet.
    for (label, base_there, meta_there) in [
        ("after other", false, false),
        ("after base", true, false),
        ("meta without its base", false, true),
    ] {
        let vault = vault();
        vault.put(&format!("{}/other.md", dir(ID)), OTHER);
        if base_there {
            vault.put(&format!("{}/base.md", dir(ID)), BASE);
        }
        if meta_there {
            vault.put(
                &format!("{}/meta.json", dir(ID)),
                &meta_bytes(ID, OTHER, Some(BASE)),
            );
        }
        eprintln!("prefix: {label}");
        nothing_can_act_on(&vault, ID, ConflictError::Incomplete);
    }
}

#[test]
fn the_files_arriving_last_make_the_set_appear_and_nothing_before_that() {
    // The order of Г23 (other, base, meta.json) is also the order of a download in the worst case.
    let vault = vault();
    vault.put(&format!("{}/other.md", dir(ID)), OTHER);
    assert!(store(&vault, &[]).list().unwrap().is_empty());
    vault.put(&format!("{}/base.md", dir(ID)), BASE);
    assert!(store(&vault, &[]).list().unwrap().is_empty());
    vault.put(
        &format!("{}/meta.json", dir(ID)),
        &meta_bytes(ID, OTHER, Some(BASE)),
    );
    let listed = store(&vault, &[]).list().unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, ID);
    assert!(listed[0].has_base);
    let read = store(&vault, &[]).read(ID).unwrap();
    assert_eq!(read.other.size as usize, OTHER.len());
    assert_eq!(read.base.map(|b| b.size as usize), Some(BASE.len()));
}

#[test]
fn a_set_of_a_newer_format_is_neither_listed_nor_closed_even_when_it_looks_settled() {
    // The other version equals the file on the path, so a build that read the set would close it.
    let vault = vault();
    vault.put("Notes/n.md", OTHER);
    let id = "aaaaaaaaaaaa";
    let meta = String::from_utf8(meta_bytes(id, OTHER, None))
        .unwrap()
        .replacen("\"v\":1", "\"v\":2", 1)
        .replacen('}', ",\"future\":{\"k\":[1]}}", 1);
    vault.put(&format!("{}/other.md", dir(id)), OTHER);
    vault.put(&format!("{}/meta.json", dir(id)), meta.as_bytes());
    nothing_can_act_on(&vault, id, ConflictError::Incomplete);
}

#[test]
fn an_incomplete_set_that_equals_the_file_is_not_closed_as_settled() {
    let vault = vault();
    vault.put("Notes/n.md", OTHER);
    vault.put(&format!("{}/other.md", dir(ID)), OTHER);
    nothing_can_act_on(&vault, ID, ConflictError::Incomplete);
}

#[test]
fn resolving_one_set_leaves_prefixes_and_newer_sets_in_place() {
    let vault = vault();
    // a complete set
    vault.put(&format!("{}/other.md", dir(ID)), OTHER);
    vault.put(&format!("{}/base.md", dir(ID)), BASE);
    vault.put(
        &format!("{}/meta.json", dir(ID)),
        &meta_bytes(ID, OTHER, Some(BASE)),
    );
    // a prefix and a newer set beside it
    vault.put(&format!("{}/other.md", dir("bbbbbbbbbbbb")), b"half");
    let newer = String::from_utf8(meta_bytes("cccccccccccc", OTHER, None))
        .unwrap()
        .replacen("\"v\":1", "\"v\":3", 1);
    vault.put(&format!("{}/other.md", dir("cccccccccccc")), OTHER);
    vault.put(
        &format!("{}/meta.json", dir("cccccccccccc")),
        newer.as_bytes(),
    );
    // The files of other sets; the trash and history of the resolution are not neighbours.
    let neighbour =
        |path: &String| path.starts_with(".amby/conflicts/") && !path.starts_with(&dir(ID));
    let untouched: BTreeMap<String, Vec<u8>> = everything(&vault)
        .into_iter()
        .filter(|(path, _)| neighbour(path))
        .collect();

    let mut store = store(&vault, &[]);
    assert_eq!(store.list().unwrap().len(), 1);
    store.resolve(ID, Resolution::Other).unwrap();
    assert_eq!(vault.bytes("Notes/n.md").unwrap(), OTHER);
    assert!(store.list().unwrap().is_empty());
    let after: BTreeMap<String, Vec<u8>> = everything(&vault)
        .into_iter()
        .filter(|(path, _)| neighbour(path))
        .collect();
    assert_eq!(
        after, untouched,
        "resolving a set must not touch its neighbours"
    );
}

#[test]
fn a_set_made_here_stays_open_and_visible_when_its_files_were_edited() {
    // Г23 clarification: a changed `other` or `base` does not hide the set; the stale-version
    // check of the comparison (the stamp) protects the choice.
    let vault = vault();
    vault.put(&format!("{}/other.md", dir(ID)), OTHER);
    vault.put(&format!("{}/base.md", dir(ID)), BASE);
    vault.put(
        &format!("{}/meta.json", dir(ID)),
        &meta_bytes(ID, OTHER, Some(BASE)),
    );
    vault.put(
        &format!("{}/other.md", dir(ID)),
        b"their version, edited by me\n",
    );
    vault.put(&format!("{}/base.md", dir(ID)), b"base, edited too\n");
    let mut here = store(&vault, &[ID]);
    let listed = here.list().unwrap();
    assert_eq!(listed.len(), 1);
    assert!(listed[0].created_here);
    let read = here.read(ID).unwrap();
    assert_eq!(
        read.other.text.as_deref(),
        Some("their version, edited by me\n")
    );
    assert_eq!(
        read.base.unwrap().text.as_deref(),
        Some("base, edited too\n")
    );
    here.resolve(ID, Resolution::Other).unwrap();
    assert_eq!(
        vault.bytes("Notes/n.md").unwrap(),
        b"their version, edited by me\n"
    );
}

#[test]
fn a_set_from_another_computer_whose_files_differ_from_its_meta_is_hidden_today() {
    // Documents the current behaviour that differs from the wording of the Г23 clarification: only
    // a set made on this computer is lenient. A set that arrived from elsewhere with an `other` or a
    // `base` that does not match `meta.json` (an edit synced from the computer that made it, or a
    // torn copy) is treated as incomplete: not listed, nothing deleted. Owner decision, see the
    // card 50 report.
    for edited in ["other", "base"] {
        let vault = vault();
        vault.put(&format!("{}/other.md", dir(ID)), OTHER);
        vault.put(&format!("{}/base.md", dir(ID)), BASE);
        vault.put(
            &format!("{}/meta.json", dir(ID)),
            &meta_bytes(ID, OTHER, Some(BASE)),
        );
        vault.put(&format!("{}/{edited}.md", dir(ID)), b"edited elsewhere\n");
        nothing_can_act_on(&vault, ID, ConflictError::Incomplete);
        // The same files are listed on the computer that made the set.
        assert_eq!(store(&vault, &[ID]).list().unwrap().len(), 1, "{edited}");
    }
}

#[test]
fn a_set_pointing_at_an_excluded_path_is_invisible_and_untouched() {
    for path in [".amby/sync/state.json", ".git/config", ".GIT/config"] {
        let vault = vault();
        vault.put(path, b"original\n");
        let meta = encode_meta(&SetMeta {
            id: ID.to_string(),
            kind: ConflictKind::BothEdited,
            item_id: item(),
            path: path.into(),
            other: "other.md".into(),
            other_hash: blake3_hash(OTHER),
            other_size: OTHER.len() as u64,
            base: None,
            base_hash: None,
        });
        vault.put(&format!("{}/other.md", dir(ID)), OTHER);
        vault.put(&format!("{}/meta.json", dir(ID)), &meta);
        nothing_can_act_on(&vault, ID, ConflictError::Incomplete);
    }
}
