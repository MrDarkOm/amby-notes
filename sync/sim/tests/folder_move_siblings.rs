//! Д13, Р7: a whole folder moved keeps the identity of its files even when the vault holds siblings
//! whose names sort between `A` and `A/` (`A-old`, `A.md`, `A 2`, `A (old)`, ...). The classifier
//! once walked the sorted records from `A` and stopped at the first such neighbour, so the folder
//! looked half present, no move was recognised and every file became a delete plus a create.
//! Real engine only: the mini-engine has no folders.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;
use common::*;

use std::collections::BTreeMap;

/// Seed of the two-device runs (recorded so a failure can be replayed).
const SEED: u64 = 0xF1_0001;

type Ids = BTreeMap<String, [u8; 16]>;

/// Live items on the server: path → item id.
fn live_ids(w: &World) -> Ids {
    w.server_items(false)
        .into_iter()
        .filter(|i| !i.versions[0].header.deleted)
        .map(|i| (i.versions[0].header.path.clone(), *i.item_id.as_bytes()))
        .collect()
}

/// Files that must keep their identity: relative path → content.
const BODY: &[(&str, &str)] = &[
    ("x.md", "same bytes"),
    ("y.md", "same bytes"),
    ("empty1.md", ""),
    ("empty2.md", ""),
    ("deep/uniq.md", "unique one"),
    ("deep/er/uniq2.md", "unique two"),
];

fn build(w: &World, dir: &str, siblings: &[&str]) {
    for (rel, text) in BODY {
        w.save(0, &format!("{dir}/{rel}"), text);
    }
    w.dev(0).fs.user_mkdir(&format!("{dir}/EmptyFolder"));
    w.save(0, "Z.md", "control");
    for s in siblings {
        // A sibling with a trailing `.md` is a file; the others are populated directories.
        if s.ends_with(".md") {
            w.save(0, s, "sibling file");
        } else {
            w.save(0, &format!("{s}/inner.md"), &format!("inner of {s}"));
        }
    }
}

fn moved_keeps_ids(dir: &str, to: &str, siblings: &[&str]) {
    let w = two(Engine::boxed);
    w.save(0, "Keep/k.md", "keep");
    build(&w, dir, siblings);
    w.pass(0);
    w.pass(1);
    let before = live_ids(&w);
    let items = w.server_item_count();
    w.dev(0).fs.user_rename(dir, to);
    w.pass(0);
    let after = live_ids(&w);
    for (rel, _) in BODY {
        let (old, new) = (format!("{dir}/{rel}"), format!("{to}/{rel}"));
        assert_eq!(
            after[&new], before[&old],
            "{old} must keep its item id at {new} (siblings {siblings:?})"
        );
        assert!(!after.contains_key(&old), "{old} must be gone");
    }
    assert_eq!(
        after[&format!("{to}/EmptyFolder")],
        before[&format!("{dir}/EmptyFolder")],
        "the folder record keeps its id"
    );
    assert_eq!(w.server_item_count(), items, "renames, not new records");
    for s in siblings {
        let p = if s.ends_with(".md") {
            s.to_string()
        } else {
            format!("{s}/inner.md")
        };
        assert_eq!(after[&p], before[&p], "sibling {p} untouched");
    }
    assert_eq!(after["Z.md"], before["Z.md"]);
    w.pass(1);
    assert_eq!(
        w.read(1, &format!("{to}/x.md")).as_deref(),
        Some("same bytes")
    );
    assert!(!w.dev(1).fs.exists(dir));
    // A second cycle is a no-op: no repeated move.
    let head = w.server_head();
    w.pass(0);
    w.pass(1);
    assert_eq!(w.server_head(), head);
    w.finish(true);
}

#[test]
fn z_control_without_siblings() {
    moved_keeps_ids("A", "B", &[]);
}

#[test]
fn siblings_between_a_and_slash() {
    for sibling in ["A.md", "A-old", "A-old.md", "A 2", "A (old)", "A2", "A!"] {
        moved_keeps_ids("A", "B", &[sibling]);
    }
}

#[test]
fn all_siblings_at_once() {
    moved_keeps_ids(
        "A",
        "B",
        &["A.md", "A-old", "A-old.md", "A 2", "A (old)", "A2"],
    );
}

#[test]
fn non_ascii_folder_with_space_sibling() {
    moved_keeps_ids("Ünï ĉode", "Moved ünï", &["Ünï ĉode 2", "Ünï ĉode-old.md"]);
}

#[test]
fn nested_folder_move() {
    moved_keeps_ids("P/A", "P/B", &["P/A-old", "P/A.md"]);
}

#[test]
fn explicit_folder_record_moves_with_its_descendants() {
    let w = two(Engine::boxed);
    w.dev(0).fs.user_mkdir("A");
    w.pass(0);
    let folder_id = live_ids(&w)["A"];
    build(&w, "A", &["A.md", "A-old"]);
    w.pass(0);
    w.pass(1);
    let before = live_ids(&w);
    assert_eq!(before["A"], folder_id);
    w.dev(0).fs.user_rename("A", "B");
    w.pass(0);
    w.finish(true);
    let after = live_ids(&w);
    assert_eq!(after["B"], folder_id);
    for (rel, _) in BODY {
        assert_eq!(after[&format!("B/{rel}")], before[&format!("A/{rel}")]);
    }
    assert_eq!(w.server_item_count(), before.len());
}

#[test]
fn remaining_child_is_not_a_folder_move() {
    let w = two(Engine::boxed);
    w.save(0, "Keep/k.md", "keep");
    build(&w, "A", &["A-old"]);
    w.pass(0);
    w.pass(1);
    let before = live_ids(&w);
    // Only one child leaves; the other stays: the folder did not move.
    w.dev(0).fs.user_rename("A/deep/uniq.md", "B/uniq.md");
    w.pass(0);
    let after = live_ids(&w);
    assert_eq!(after.get("A/x.md"), before.get("A/x.md"));
    assert_eq!(after.get("A/y.md"), before.get("A/y.md"));
    assert_eq!(after.get("B/uniq.md"), before.get("A/deep/uniq.md"));
    w.pass(1);
    w.finish(true);
}

#[test]
fn ambiguous_destinations_invent_no_move() {
    let w = two(Engine::boxed);
    w.save(0, "Keep/k.md", "keep");
    build(&w, "A", &["A-old"]);
    w.pass(0);
    w.pass(1);
    let before = live_ids(&w);
    // A went to B, and a second identical copy appeared at C: two equal destinations.
    for (rel, text) in BODY {
        w.save(0, &format!("C/{rel}"), text);
    }
    w.dev(0).fs.user_mkdir("C/EmptyFolder");
    w.dev(0).fs.user_rename("A", "B");
    w.pass(0);
    let after = live_ids(&w);
    for rel in BODY.iter().map(|(rel, _)| *rel).chain(["EmptyFolder"]) {
        let old = before[&format!("A/{rel}")];
        assert!(!after.contains_key(&format!("A/{rel}")));
        for root in ["B", "C"] {
            assert_ne!(
                after[&format!("{root}/{rel}")],
                old,
                "ambiguous {root}/{rel}"
            );
        }
    }
    w.pass(1);
    w.finish(true);
}

fn two_devices(order_a_first: bool, explicit_root: bool) {
    let w = World::new(Engine::boxed, WorldOptions::new(2).seed(SEED));
    w.save(0, "Keep/k.md", "keep");
    if explicit_root {
        w.dev(0).fs.user_mkdir("A");
        w.pass(0);
        w.pass(1);
    }
    build(&w, "A", &["A-old", "A.md"]);
    w.pass(0);
    w.pass(1);
    let before = live_ids(&w);
    assert_eq!(before.contains_key("A"), explicit_root);
    // Device 0 moves the folder offline; device 1 edits one old file offline.
    w.dev(0).fs.user_rename("A", "B");
    w.save(1, "A/x.md", "edited on device one");
    if order_a_first {
        w.pass(0);
        w.pass(1);
    } else {
        w.pass(1);
        w.pass(0);
    }
    w.finish(true);
    // Р7: concurrent rename and edit merge into the original item at the new path.
    for d in 0..2 {
        assert_eq!(w.read(d, "B/x.md").as_deref(), Some("edited on device one"));
        assert!(!w.dev(d).fs.exists("A"));
    }
    let expected: Ids = before
        .into_iter()
        .map(|(path, id)| {
            let new_path = if path == "A" {
                "B".to_owned()
            } else if let Some(rel) = path.strip_prefix("A/") {
                format!("B/{rel}")
            } else {
                path
            };
            (new_path, id)
        })
        .collect();
    assert_eq!(live_ids(&w), expected);
    assert_eq!(w.server_items(false).len(), expected.len());
    // A second no-op cycle: no repeated move.
    let head = w.server_head();
    w.pass(0);
    w.pass(1);
    assert_eq!(w.server_head(), head, "the second cycle must be a no-op");
    w.finish(true);
}

#[test]
fn move_then_edit_device_zero_first() {
    two_devices(true, false);
    two_devices(true, true);
}

#[test]
fn move_then_edit_device_one_first() {
    two_devices(false, false);
    two_devices(false, true);
}
