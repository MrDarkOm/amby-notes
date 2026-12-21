//! Card 50: the sidecars 0.1.11 adds to the synced tree (`.amby/icons.jsonl`,
//! `.amby/favorites.jsonl`, `.amby/icon-images/`) travel through the real engine: merged by key
//! against the engine's base, whole-file conflict sets for divergent rows, readable local files kept
//! when the incoming one is not, folder keys that follow a rename, and image bytes unchanged.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;
use common::*;

const ICONS: &str = ".amby/icons.jsonl";
const FAVS: &str = ".amby/favorites.jsonl";
const IMAGE: &str =
    ".amby/icon-images/9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08.png";

fn icon(id: &str, icon: &str) -> String {
    format!("{{\"id\":\"{id}\",\"icon\":\"{icon}\"}}\n")
}

fn fav(id: &str) -> String {
    format!("{{\"id\":\"{id}\"}}\n")
}

fn disk(w: &World, d: usize, path: &str) -> String {
    w.read(d, path)
        .unwrap_or_else(|| panic!("{path} is missing on device {d}"))
}

/// Both devices hold the same synced `path` with `content`.
fn synced(path: &str, content: &str) -> World {
    let w = pair_with_a(Engine::boxed);
    w.save(0, path, content);
    w.pass(0);
    w.pass(1);
    assert_eq!(disk(&w, 1, path), content);
    w
}

#[test]
fn sidecars_made_apart_on_two_devices_merge_without_a_conflict() {
    let w = pair_with_a(Engine::boxed);
    w.save(0, FAVS, &fav("A1"));
    w.save(1, FAVS, &fav("B1"));
    w.save(0, ICONS, &icon("note-a", "x"));
    w.save(1, ICONS, &icon("note-b", "y"));
    w.pass(0);
    let report = w.pass(1);
    assert!(report.conflicts.is_empty(), "{:?}", report.conflicts);
    w.pass(0);
    // Local additions come first at a shared position (sync-format section 7).
    for d in [0, 1] {
        assert_eq!(
            disk(&w, d, FAVS),
            format!("{}{}", fav("B1"), fav("A1")),
            "device {d}"
        );
        assert_eq!(
            disk(&w, d, ICONS),
            format!("{}{}", icon("note-a", "x"), icon("note-b", "y")),
            "device {d}"
        );
        assert!(w.sets(d).is_empty());
    }
    w.finish(false);
}

#[test]
fn additions_and_a_removal_on_two_devices_merge_by_key() {
    let w = synced(FAVS, &format!("{}{}{}", fav("a"), fav("b"), fav("c")));
    w.save(0, FAVS, &format!("{}{}", fav("a"), fav("c")));
    w.save(
        1,
        FAVS,
        &format!("{}{}{}{}", fav("a"), fav("b"), fav("c"), fav("d")),
    );
    w.pass(0);
    let report = w.pass(1);
    assert!(report.conflicts.is_empty());
    w.pass(0);
    for d in [0, 1] {
        assert_eq!(
            disk(&w, d, FAVS),
            format!("{}{}{}", fav("a"), fav("c"), fav("d")),
            "device {d}"
        );
    }
    w.finish(false);
}

#[test]
fn rows_added_to_icons_on_both_devices_are_both_kept() {
    let w = synced(ICONS, &icon("n1", "one"));
    w.save(
        0,
        ICONS,
        &format!("{}{}", icon("n1", "one"), icon("n2", "two")),
    );
    w.save(
        1,
        ICONS,
        &format!("{}{}", icon("n1", "one"), icon("n3", "three")),
    );
    w.pass(0);
    assert!(w.pass(1).conflicts.is_empty());
    w.pass(0);
    let merged = format!(
        "{}{}{}",
        icon("n1", "one"),
        icon("n2", "two"),
        icon("n3", "three")
    );
    assert_eq!(disk(&w, 0, ICONS), merged);
    assert_eq!(disk(&w, 1, ICONS), merged);
    w.finish(false);
}

#[test]
fn a_divergent_edit_of_one_icon_keeps_both_files_as_a_conflict() {
    let w = synced(ICONS, &icon("n1", "one"));
    w.save(0, ICONS, &icon("n1", "from-zero"));
    w.save(1, ICONS, &icon("n1", "from-one"));
    w.pass(0);
    let report = w.pass(1);
    assert_eq!(report.conflicts.len(), 1, "{:?}", report.conflicts);
    // The path keeps the version that reached the server first, the other lies in a set.
    assert_eq!(disk(&w, 1, ICONS), icon("n1", "from-zero"));
    assert_eq!(w.others(1, ICONS), vec![icon("n1", "from-one")]);
    let set = &w.sets(1)[0];
    assert_eq!(set.base.as_deref(), Some(icon("n1", "one").as_bytes()));
    w.finish(false);
}

#[test]
fn an_unreadable_incoming_sidecar_never_replaces_a_readable_local_one() {
    let w = pair_with_a(Engine::boxed);
    w.save(0, ICONS, "this is not json\n");
    w.pass(0);
    w.save(1, ICONS, &icon("n1", "mine"));
    let report = w.pass(1);
    assert_eq!(report.conflicts.len(), 1, "{:?}", report.conflicts);
    assert_eq!(
        disk(&w, 1, ICONS),
        icon("n1", "mine"),
        "the readable file stays"
    );
    assert_eq!(w.others(1, ICONS), vec!["this is not json\n".to_string()]);
    w.finish(false);
}

#[test]
fn a_folder_rename_and_an_unrelated_icon_on_the_other_device_merge_cleanly() {
    // Device 0 renames the folder: its sidecar loses `folder:Notes` and gains `folder:Notes2`
    // (identity keys follow the path). Device 1 adds an icon for another item meanwhile.
    let w = synced(ICONS, &icon("folder:Notes", "star"));
    w.dev(0).fs.user_rename("Notes", "Notes2");
    w.save(0, ICONS, &icon("folder:Notes2", "star"));
    w.save(
        1,
        ICONS,
        &format!("{}{}", icon("folder:Notes", "star"), icon("note-x", "bolt")),
    );
    w.pass(0);
    let report = w.pass(1);
    assert!(report.conflicts.is_empty(), "{:?}", report.conflicts);
    w.pass(0);
    let merged = format!(
        "{}{}",
        icon("folder:Notes2", "star"),
        icon("note-x", "bolt")
    );
    assert_eq!(disk(&w, 0, ICONS), merged);
    assert_eq!(disk(&w, 1, ICONS), merged);
    assert_eq!(w.read(1, "Notes2/a.md").as_deref(), Some("base"));
    w.finish(false);
}

#[test]
fn a_folder_rename_against_an_icon_change_of_the_same_folder_is_a_whole_file_conflict() {
    // The key `folder:Notes` is removed on one device and edited on the other: the engine does
    // not guess, both files are kept (sync-format section 7, divergent edit of one key).
    let w = synced(ICONS, &icon("folder:Notes", "star"));
    w.dev(0).fs.user_rename("Notes", "Notes2");
    w.save(0, ICONS, &icon("folder:Notes2", "star"));
    w.save(1, ICONS, &icon("folder:Notes", "moon"));
    w.pass(0);
    let report = w.pass(1);
    assert_eq!(report.conflicts.len(), 1, "{:?}", report.conflicts);
    assert_eq!(disk(&w, 1, ICONS), icon("folder:Notes2", "star"));
    assert_eq!(w.others(1, ICONS), vec![icon("folder:Notes", "moon")]);
    w.finish(false);
}

#[test]
fn an_icon_image_travels_byte_for_byte() {
    let w = pair_with_a(Engine::boxed);
    let png: Vec<u8> = (0..=255u8).cycle().take(5000).collect();
    w.dev(0).fs.user_write(IMAGE, &png);
    w.save(
        0,
        ICONS,
        &icon("n1", &format!("amby-image:{}", &IMAGE[19..])),
    );
    w.pass(0);
    w.pass(1);
    assert_eq!(w.dev(1).fs.content(IMAGE).as_deref(), Some(png.as_slice()));
    assert!(w.sets(1).is_empty());
    w.finish(false);
}

#[test]
fn rows_with_unknown_fields_survive_a_merge_verbatim() {
    let w = synced(ICONS, &icon("n1", "one"));
    let future = "{\"id\":\"n2\",\"icon\":\"two\", \"future\": {\"k\": [1, 2]}}\n";
    w.save(0, ICONS, &format!("{}{future}", icon("n1", "one")));
    w.save(
        1,
        ICONS,
        &format!("{}{}", icon("n0", "zero"), icon("n1", "one")),
    );
    w.pass(0);
    assert!(w.pass(1).conflicts.is_empty());
    w.pass(0);
    let merged = format!("{}{}{future}", icon("n0", "zero"), icon("n1", "one"));
    assert_eq!(disk(&w, 0, ICONS), merged);
    assert_eq!(disk(&w, 1, ICONS), merged);
    w.finish(false);
}
