//! Card 50: a file written while a pass is applying server changes is not lost. The cycle then
//! lists the vault twice (the first listing is stale once the apply step wrote something), and the
//! upload hashes the bytes it sends, so a write after the second listing is sent whole or waits for
//! the next cycle. Complements `idle_cycle_listing.rs` (idle cycles) and `scan_counts.rs`.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;
use amby_sync_sim::vfs::hash_of;
use common::*;

fn settled() -> World {
    let w = two(Engine::boxed);
    for n in 0..6 {
        w.save(0, &format!("D/n{n}.md"), &format!("note {n}"));
    }
    w.pass(0);
    w.pass(1);
    w.pass(0);
    w.pass(1);
    w
}

fn listed(w: &World, d: usize) -> (u64, CycleReport) {
    let before = w.dev(d).fs.lists();
    let report = w.pass(d);
    (w.dev(d).fs.lists() - before, report)
}

/// Runs `action` right after the `nth` (1 or 2) listing of the next pass of device `d`.
fn after_listing(w: &World, d: usize, nth: usize, action: impl FnOnce() + 'static) {
    let faults = w.dev(d).faults.clone();
    if nth == 1 {
        faults.after_named("Fs.list", action);
    } else {
        let again = faults.clone();
        faults.after_named("Fs.list", move || again.after_named("Fs.list", action));
    }
}

#[test]
fn a_file_written_after_the_second_listing_of_an_applying_cycle_is_not_lost() {
    let w = settled();
    w.save(1, "D/n3.md", "edited there");
    w.pass(1);
    // A local edit that is in the listing, then rewritten (longer) after the second listing.
    w.save(0, "D/n5.md", "second");
    let vfs = w.dev(0).fs.clone();
    let third = "third, saved after the listing and longer than the second one";
    after_listing(&w, 0, 2, move || {
        vfs.user_write("D/n5.md", third.as_bytes())
    });
    let (lists, report) = listed(&w, 0);
    assert_eq!(lists, 2, "the apply step wrote a file: two listings");
    assert_eq!(w.read(0, "D/n3.md").as_deref(), Some("edited there"));
    assert!(report.errors.is_empty());
    let newest = w.versions_at("D/n5.md").remove(0);
    let content = newest.content.expect("the newest version has content");
    assert_eq!(newest.header.content_hash, Some(hash_of(&content)));
    assert_eq!(
        content,
        third.as_bytes(),
        "the sent bytes are the final ones or the file waits"
    );
    // Whatever was sent, nothing is sent twice and nothing is lost.
    assert_eq!(w.pass(0).uploaded, 0);
    w.pass(1);
    assert_eq!(w.read(1, "D/n5.md").as_deref(), Some(third));
    w.finish(false);
}

#[test]
fn an_unlisted_file_written_after_the_second_listing_is_uploaded_by_the_next_cycle() {
    let w = settled();
    w.save(1, "D/n3.md", "edited there");
    w.pass(1);
    let vfs = w.dev(0).fs.clone();
    after_listing(&w, 0, 2, move || {
        vfs.user_write("D/n1.md", b"typed during the apply cycle")
    });
    let (lists, report) = listed(&w, 0);
    assert_eq!(lists, 2);
    assert_eq!(report.uploaded, 0, "the write came after the listing");
    assert_eq!(w.pass(0).uploaded, 1, "the next cycle sends it");
    w.pass(1);
    assert_eq!(
        w.read(1, "D/n1.md").as_deref(),
        Some("typed during the apply cycle")
    );
    assert_eq!(w.read(1, "D/n3.md").as_deref(), Some("edited there"));
    w.finish(false);
}

#[test]
fn a_local_write_to_the_file_being_replaced_keeps_both_versions() {
    // The remote edit of `D/n3.md` is about to be applied; the person saves the same file between the
    // listing and the write. The write is checked against what was listed: nothing is overwritten.
    let w = settled();
    w.save(1, "D/n3.md", "remote edit");
    w.pass(1);
    let vfs = w.dev(0).fs.clone();
    after_listing(&w, 0, 1, move || {
        vfs.user_write("D/n3.md", b"local edit made during the pass")
    });
    w.pass(0);
    w.pass(1);
    w.pass(0);
    let everything: Vec<String> = (0..2).flat_map(|d| w.texts(d).into_values()).collect();
    for text in ["remote edit", "local edit made during the pass"] {
        assert!(
            everything.iter().any(|t| t == text),
            "{text:?} is lost: {everything:?}"
        );
    }
    w.finish(false);
}
