//! Card 50, appendix Г, Г23: a set is made as `other`, then `base`, then `meta.json`. A process that
//! dies in between leaves a prefix that is not a set (nothing is listed, nothing else is touched)
//! and the next pass completes the very same set. A set of a newer format and a set that is still
//! arriving from another computer are never rewritten by the engine.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;
use common::*;

use amby_sync_core::crypto::keys::ItemId;
use amby_sync_core::crypto::primitives::blake3_hash;
use amby_sync_core::engine::conflict_set::{encode_meta, set_id, set_paths, SetMeta};
use amby_sync_core::engine::ConflictKind;
use amby_sync_sim::conflicts::read_sets;
use std::collections::{BTreeMap, BTreeSet};

/// The files under `.amby/conflicts/` of device `d`, by path.
fn conflict_files(w: &World, d: usize) -> BTreeMap<String, Vec<u8>> {
    w.dev(d)
        .fs
        .files()
        .into_iter()
        .filter(|(path, _)| path.starts_with(".amby/conflicts/"))
        .collect()
}

fn names(files: &BTreeMap<String, Vec<u8>>) -> BTreeSet<String> {
    files
        .keys()
        .map(|path| {
            let name = path.rsplit('/').next().unwrap();
            if name.starts_with("other") {
                "other".to_string()
            } else if name.starts_with("base") {
                "base".to_string()
            } else {
                name.to_string()
            }
        })
        .collect()
}

fn conflict_between_edits() -> World {
    let w = pair_with_a(Engine::boxed);
    w.save(0, "Notes/a.md", "zero");
    w.save(1, "Notes/a.md", "one");
    w.pass(0);
    w
}

#[test]
fn a_crash_between_the_files_of_a_set_leaves_a_prefix_that_the_repeat_completes() {
    let reference = {
        let w = conflict_between_edits();
        w.pass(1);
        conflict_files(&w, 1)
    };
    assert_eq!(
        names(&reference),
        ["base", "meta.json", "other"]
            .map(String::from)
            .into_iter()
            .collect()
    );
    let mut seen: BTreeSet<Vec<String>> = BTreeSet::new();
    for crash_at in 1..250 {
        let w = conflict_between_edits();
        w.dev(1).faults.crash_at(crash_at);
        let _ = w.dev(1).sync();
        let calls = w.dev(1).faults.calls();

        // What the crash left: a prefix of other, base, meta.json (Г23), never a listed set
        // unless it is whole.
        let left = conflict_files(&w, 1);
        let present = names(&left);
        assert!(
            !present.contains("meta.json") || present.len() == 3,
            "crash at {crash_at}: meta.json before the others: {present:?}"
        );
        assert!(
            !present.contains("base") || present.contains("other"),
            "crash at {crash_at}: base before other: {present:?}"
        );
        let found = read_sets(&w.dev(1).fs.files());
        if present.len() < 3 {
            assert!(
                found.complete.is_empty(),
                "crash at {crash_at}: a prefix is listed as a set: {present:?}"
            );
            assert!(
                found.problems.is_empty(),
                "crash at {crash_at}: {:?}",
                found.problems
            );
        } else {
            assert_eq!(left, reference, "crash at {crash_at}: a whole set differs");
        }
        // Nothing but the prefix was invented, and what is there equals the reference bytes.
        for (path, bytes) in &left {
            assert_eq!(
                Some(bytes),
                reference.get(path),
                "crash at {crash_at}: {path}"
            );
        }
        seen.insert(present.iter().cloned().collect());

        // The repeated pass completes the same set and no other.
        w.pass(1);
        assert_eq!(
            conflict_files(&w, 1),
            reference,
            "crash at {crash_at}: not the same set"
        );
        let found = read_sets(&w.dev(1).fs.files());
        assert_eq!((found.complete.len(), found.incomplete.len()), (1, 0));
        assert_eq!(w.read(1, "Notes/a.md").as_deref(), Some("zero"));
        w.finish_light();
        if calls < crash_at {
            break;
        }
    }
    let seen: BTreeSet<String> = seen.into_iter().map(|set| set.join("+")).collect();
    for prefix in ["", "other", "base+other", "base+meta.json+other"] {
        assert!(
            seen.contains(prefix),
            "the sweep never stopped in the state {prefix:?}: {seen:?}"
        );
    }
}

fn meta_of(id: &str, item: ItemId, other: &[u8], base: &[u8]) -> Vec<u8> {
    encode_meta(&SetMeta {
        id: id.to_string(),
        kind: ConflictKind::BothEdited,
        item_id: item,
        path: "Notes/a.md".into(),
        other: "other.md".into(),
        other_hash: blake3_hash(other),
        other_size: other.len() as u64,
        base: Some("base.md".into()),
        base_hash: Some(blake3_hash(base)),
    })
}

#[test]
fn a_set_that_arrives_in_pieces_is_not_a_set_until_meta_json_arrives_and_is_never_rewritten() {
    let w = pair_with_a(Engine::boxed);
    let item = ItemId::from_bytes([0x5a; 16]);
    let (other, base) = (b"their version".as_slice(), b"their base".as_slice());
    let id = set_id(
        &ItemId::from_bytes([0x11; 16]),
        &blake3_hash(other),
        2,
        Some(&blake3_hash(base)),
        0,
    );
    let paths = set_paths(&id, "Notes/a.md");
    // The second computer's commit carried `other` and `base`; `meta.json` is still on its way.
    w.inject_file(&ItemId::from_bytes([0x51; 16]), 0, &paths.other, other);
    w.inject_file(&ItemId::from_bytes([0x52; 16]), 0, &paths.base, base);
    w.pass(1);
    let files = w.dev(1).fs.files();
    assert_eq!(files.get(&paths.other).map(Vec::as_slice), Some(other));
    let found = read_sets(&files);
    assert!(found.complete.is_empty());
    assert_eq!(found.incomplete, vec![id.clone()]);
    // A pass that has nothing to do touches none of the pieces, and sends none of them back.
    let versions_before = w.server_item_count();
    w.dev(1).fs.clear_events();
    let report = w.pass(1);
    assert_eq!(report.uploaded, 0);
    assert!(disk_changes(&w, 1).is_empty(), "{:?}", disk_changes(&w, 1));
    assert_eq!(w.server_item_count(), versions_before);
    // Now the last piece arrives.
    let meta = meta_of(&id, item, other, base);
    w.inject_file(&ItemId::from_bytes([0x53; 16]), 0, &paths.meta, &meta);
    w.pass(1);
    let found = read_sets(&w.dev(1).fs.files());
    assert_eq!(found.complete.len(), 1);
    assert_eq!(found.complete[0].id, id);
    assert!(found.incomplete.is_empty());
    w.pass(0);
    assert_eq!(w.dev(0).fs.content(&paths.meta), Some(meta));
    w.finish(false);
}

#[test]
fn a_set_of_a_newer_format_is_copied_and_never_changed_or_removed() {
    let w = pair_with_a(Engine::boxed);
    let dir = ".amby/conflicts/aaaaaaaaaaaa";
    let meta = br#"{"v":2,"id":"aaaaaaaaaaaa","kind":"bothEdited","item_id":"00","path":"Notes/a.md","other":"other.md","other_hash":"00","other_size":1,"base":null,"base_hash":null,"future":{"x":[1,2,3]}}"#;
    let files: [(String, &[u8]); 3] = [
        (format!("{dir}/other.md"), b"a newer build's other"),
        (format!("{dir}/base.md"), b"a newer build's base"),
        (format!("{dir}/meta.json"), meta),
    ];
    for (path, bytes) in &files {
        w.dev(0).fs.user_write(path, bytes);
    }
    w.pass(0);
    w.pass(1);
    // A real conflict on the same note, repeated passes, and a convergence round change nothing there.
    w.save(0, "Notes/a.md", "zero");
    w.save(1, "Notes/a.md", "one");
    w.pass(0);
    w.pass(1);
    w.pass(0);
    w.pass(1);
    // `finish` would reject the newer `meta.json` as a damaged set: the simulation's own reader
    // knows format 1 only, which is the point of this test.
    w.finish_light();
    for d in [0, 1] {
        for (path, bytes) in &files {
            assert_eq!(
                w.dev(d).fs.content(path).as_deref(),
                Some(*bytes),
                "device {d}: {path}"
            );
        }
        let found = read_sets(&w.dev(d).fs.files());
        assert_eq!(found.problems.len(), 1, "the newer set is not a listed set");
        assert_eq!(found.complete.len(), 1, "only the real conflict is a set");
        assert_ne!(found.complete[0].id, "aaaaaaaaaaaa");
    }
    let on_server = w.server_files();
    for (path, bytes) in &files {
        assert_eq!(
            on_server.get(path.as_str()).map(Vec::as_slice),
            Some(*bytes)
        );
    }
}

#[test]
fn an_existing_other_with_other_bytes_is_never_overwritten_by_a_new_set() {
    // The would-be `other.md` of the set is taken by a file with other bytes (a set still being
    // downloaded, or one the person edited): the new conflict takes the next attempt, the file stays.
    let reference = {
        let w = conflict_between_edits();
        w.pass(1);
        w.sets(1)[0].id.clone()
    };
    let w = conflict_between_edits();
    let taken = format!(".amby/conflicts/{reference}/other.md");
    w.dev(1).fs.user_write(&taken, b"somebody else's bytes");
    w.pass(1);
    assert_eq!(
        w.dev(1).fs.content(&taken).as_deref(),
        Some(b"somebody else's bytes".as_slice())
    );
    let found = read_sets(&w.dev(1).fs.files());
    assert_eq!(found.complete.len(), 1);
    assert_ne!(
        found.complete[0].id, reference,
        "the conflict took the next free name"
    );
    assert_eq!(found.complete[0].other, b"one");
    assert_eq!(w.read(1, "Notes/a.md").as_deref(), Some("zero"));
    w.finish(false);
}

/// Crashes device 1 while its pass makes the conflict set, stopping the sweep at the first crash
/// point that leaves exactly the files `wanted` (names as in `names`).
fn crash_leaving(wanted: &[&str]) -> World {
    for crash_at in 1..250 {
        let w = conflict_between_edits();
        w.dev(1).faults.crash_at(crash_at);
        let _ = w.dev(1).sync();
        let present = names(&conflict_files(&w, 1));
        if present == wanted.iter().map(|n| (*n).to_string()).collect() {
            return w;
        }
    }
    panic!("no crash point leaves {wanted:?}");
}

#[test]
fn a_prefix_whose_conflict_is_not_made_again_stays_unlisted_and_travels_to_the_other_device() {
    // The reproduction of an incomplete set that nobody completes: the process dies after `other`,
    // and before the repeat the person edits the note again, so the repeat makes a different
    // conflict (another `other_hash`, another id). The old prefix is plain files of a synced
    // folder: it is uploaded like any file and lies, unlisted and complete in no sense, on every
    // device. Nothing is lost and nothing is shown; nothing removes it (Г.6, question 5).
    for wanted in [&["other"][..], &["base", "other"][..]] {
        let w = crash_leaving(wanted);
        let prefix = conflict_files(&w, 1);
        w.save(1, "Notes/a.md", "two");
        w.pass(1);
        w.pass(0);
        w.pass(1);
        w.finish_light();
        for d in [0, 1] {
            let found = read_sets(&w.dev(d).fs.files());
            assert_eq!(found.incomplete.len(), 1, "device {d}, prefix {wanted:?}");
            assert_eq!(found.complete.len(), 1, "device {d}, prefix {wanted:?}");
            assert_eq!(found.complete[0].other, b"two");
            let files = conflict_files(&w, d);
            for (path, bytes) in &prefix {
                assert_eq!(files.get(path), Some(bytes), "device {d}: {path} changed");
            }
        }
        let on_server = w.server_files();
        for (path, bytes) in &prefix {
            assert_eq!(
                on_server.get(path.as_str()),
                Some(bytes),
                "{path} is on the server"
            );
        }
    }
}
