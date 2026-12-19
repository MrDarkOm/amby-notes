//! Audit 11.1 / item 16 (SYNC-P4): a cycle whose apply step changed nothing lists the vault once.
//!
//! Push reuses the listing of the first walk then; every other cycle still lists twice. The
//! upload always reads the bytes itself and hashes exactly the bytes it sends, so a file edited
//! after the listing is never sent with a stale hash.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;
use amby_sync_sim::vfs::hash_of;
use common::*;

const FILES: usize = 12;

fn settled_vault() -> World {
    let w = two(Engine::boxed);
    for n in 0..FILES {
        w.save(0, &format!("D/n{n:02}.md"), &format!("note {n}"));
    }
    w.pass(0);
    w.pass(1);
    w.pass(0);
    w.pass(1);
    w
}

/// Runs one cycle of device `d`; returns `(list calls, report)`.
fn listed(w: &World, d: usize) -> (u64, CycleReport) {
    let before = w.dev(d).fs.lists();
    let report = w.pass(d);
    (w.dev(d).fs.lists() - before, report)
}

#[test]
fn an_idle_cycle_lists_the_vault_once() {
    let w = settled_vault();
    for d in [0, 1] {
        let (lists, report) = listed(&w, d);
        assert_eq!(lists, 1, "device {d}: an idle cycle lists once");
        assert_eq!(report.uploaded, 0);
    }
}

#[test]
fn a_cycle_that_applied_a_remote_edit_still_lists_twice() {
    let w = settled_vault();
    w.save(1, "D/n03.md", "edited there");
    w.pass(1);
    let (lists, _) = listed(&w, 0);
    assert_eq!(
        lists, 2,
        "the apply wrote a file: the vault is looked at again"
    );
    assert_eq!(w.read(0, "D/n03.md").as_deref(), Some("edited there"));
    w.finish(false);
}

#[test]
fn a_file_edited_after_the_listing_is_sent_with_the_hash_of_the_sent_bytes() {
    let w = settled_vault();
    w.save(0, "D/n05.md", "second");
    let vfs = w.dev(0).fs.clone();
    let third = "third, saved after the listing and longer than the second";
    w.dev(0).faults.after_named("Fs.list", move || {
        vfs.user_write("D/n05.md", third.as_bytes())
    });
    w.pass(0);
    let newest = w.versions_at("D/n05.md").remove(0);
    let content = newest.content.expect("the newest version has content");
    assert_eq!(
        newest.header.content_hash,
        Some(hash_of(&content)),
        "the header carries the hash of the bytes that were sent"
    );
    assert_eq!(
        content,
        third.as_bytes(),
        "or the file waits for the next cycle"
    );
    // Whatever was sent, the next cycle must not send the same file again.
    let again = w.pass(0);
    assert_eq!(again.uploaded, 0);
    w.pass(1);
    assert_eq!(w.read(1, "D/n05.md").as_deref(), Some(third));
    w.finish(false);
}

#[test]
fn a_local_edit_made_during_an_idle_cycle_is_uploaded_by_the_next_cycle() {
    let w = settled_vault();
    let vfs = w.dev(0).fs.clone();
    w.dev(0).faults.after_named("Fs.list", move || {
        vfs.user_write("D/n07.md", b"typed during the idle cycle")
    });
    let (lists, report) = listed(&w, 0);
    assert_eq!(lists, 1);
    assert_eq!(report.uploaded, 0, "the edit came after the listing");
    let (_, next) = listed(&w, 0);
    assert_eq!(next.uploaded, 1, "the next cycle sends it");
    w.pass(1);
    assert_eq!(
        w.read(1, "D/n07.md").as_deref(),
        Some("typed during the idle cycle")
    );
    w.finish(false);
}

/// A tiny deterministic generator, so that the seeds below are reproducible.
struct Lcg(u64);

impl Lcg {
    fn next(&mut self, bound: u64) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) % bound
    }
}

#[test]
fn idle_cycles_interleaved_with_edits_on_two_devices_converge() {
    for seed in 1..=6u64 {
        let w = World::new(Engine::boxed, WorldOptions::new(2).seed(seed));
        for n in 0..4 {
            w.save(0, &format!("D/n{n}.md"), &format!("note {n}"));
        }
        w.pass(0);
        w.pass(1);
        let mut rng = Lcg(seed);
        for step in 0..24u64 {
            let d = rng.next(2) as usize;
            let path = format!("D/n{}.md", rng.next(4));
            match rng.next(3) {
                // An edit by the user, then a cycle.
                0 => {
                    w.save(d, &path, &format!("seed {seed} step {step} on {d}"));
                    w.pass(d);
                }
                // An edit in the middle of a cycle.
                1 => {
                    let vfs = w.dev(d).fs.clone();
                    let text = format!("seed {seed} step {step} during {d}");
                    w.dev(d)
                        .faults
                        .after_named("Fs.list", move || vfs.user_write(&path, text.as_bytes()));
                    w.pass(d);
                }
                // A plain cycle.
                _ => {
                    w.pass(d);
                }
            }
        }
        w.finish(false);
        // A final no-op round: nothing is uploaded again and every cycle lists once.
        for d in [0, 1] {
            let (lists, report) = listed(&w, d);
            assert_eq!(
                report.uploaded, 0,
                "seed {seed}, device {d}: repeated upload"
            );
            assert_eq!(
                lists, 1,
                "seed {seed}, device {d}: the idle cycle lists once"
            );
        }
    }
}
