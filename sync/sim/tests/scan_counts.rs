//! Audit 11.1 / item 16: how often one sync cycle scans the local vault (SYNC-P3).
//!
//! This is a MEASUREMENT, not a contract. The numbers below document the behaviour of the engine
//! at the time of writing: a later optimisation that avoids a repeated scan lowers them on
//! purpose, and that change must edit these numbers in the same commit with the reason.
//!
//! Counted at the `LocalFs` port of the simulated file system: `list` calls (directory walks),
//! entries returned by them (the per-file size and modification time, i.e. the metadata reads of
//! the port: there is no separate `stat`), and `read` calls (content reads). In the engine every
//! read made by `scan` and by the push is hashed at once, so content reads are also the upper
//! bound of hash computations by those two; `apply` reads for snapshots and comparisons.
//! Hash computations are not observable from the port without touching the engine.
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;
use common::*;

/// Files in the vault: a few hundred, in folders.
const FOLDERS: usize = 20;
const PER_FOLDER: usize = 15;

/// `(list calls, listed entries, content reads)` of one cycle.
type Counts = (u64, u64, u64);

fn counters(w: &World, d: usize) -> Counts {
    let fs = &w.dev(d).fs;
    (fs.lists(), fs.listed_entries(), fs.reads())
}

/// Runs one cycle of device `d` and returns what it cost.
fn measured(w: &World, d: usize) -> Counts {
    let before = counters(w, d);
    w.pass(d);
    let after = counters(w, d);
    (after.0 - before.0, after.1 - before.1, after.2 - before.2)
}

/// Two devices holding the same vault, settled: nothing pending anywhere.
fn settled_vault() -> World {
    let w = two(Engine::boxed);
    for f in 0..FOLDERS {
        for n in 0..PER_FOLDER {
            w.save(0, &format!("F{f:02}/n{n:02}.md"), &format!("note {f}/{n}"));
        }
    }
    w.pass(0);
    w.pass(1);
    w.pass(0);
    w.pass(1);
    w
}

#[test]
fn scan_counts_per_cycle() {
    let w = settled_vault();
    let files = (FOLDERS * PER_FOLDER) as u64;
    let entries = files + FOLDERS as u64;
    assert_eq!(w.dev(0).fs.listed_entries() / w.dev(0).fs.lists(), entries);

    // (a) Nothing changed anywhere: every file is known by size and time, nothing is read.
    let a0 = measured(&w, 0);
    let a1 = measured(&w, 1);

    // (b) One local edit on device 0.
    w.save(0, "F03/n04.md", "edited here");
    let b = measured(&w, 0);
    w.pass(1);

    // (c) One remote edit: device 1 edits, device 0 receives it.
    w.save(1, "F07/n02.md", "edited there");
    w.pass(1);
    let c = measured(&w, 0);
    w.pass(1);

    // (d) One remote folder move (a folder of PER_FOLDER files): device 0 renames, device 1 applies.
    w.dev(0).fs.user_rename("F10", "Moved");
    w.pass(0);
    let d = measured(&w, 1);
    w.pass(0);

    // Documented current behaviour (see the header), as (lists, entries, reads). A cycle whose
    // apply step wrote nothing (idle, or only a local edit to send) walks the vault once: `push`
    // reuses the listing of `sync.rs` step 3 (SYNC-P4). A cycle that applied a remote change
    // walks twice, because the disk and the bases moved. The reads: (b) the edited file is hashed
    // by the scan and read once more for the upload (it is not prefetched); (c) the written file
    // is read by `put_file` and hashed again by the push scan (its time is not in the base yet);
    // (d) one read per moved file, `apply_move` re-checks the bytes before it renames.
    let (one_walk, two_walks) = (entries, 2 * entries);
    assert_eq!(a0, (1, one_walk, 0), "a: device 0, no changes");
    assert_eq!(a1, (1, one_walk, 0), "a: device 1, no changes");
    assert_eq!(b, (1, one_walk, 2), "b: one local edit");
    assert_eq!(c, (2, two_walks, 2), "c: one remote edit");
    assert_eq!(
        d,
        (2, two_walks, PER_FOLDER as u64),
        "d: one remote folder move"
    );
}

// Д10, Д12. A remote move of ten folders must reconcile the whole vault.
// A local edit after the first walk must also reach the other device.
#[test]
fn bulk_remote_move_reconciles_a_late_local_edit() {
    for late_edit in [false, true] {
        let w = settled_vault();
        let moved = FOLDERS / 2;
        for f in 0..moved {
            w.dev(0)
                .fs
                .user_rename(&format!("F{f:02}"), &format!("Moved{f:02}"));
        }
        w.pass(0);
        if late_edit {
            let fs = w.dev(1).fs.clone();
            w.dev(1).faults.after_named("Fs.list", move || {
                fs.user_write("F19/n00.md", b"edited during apply")
            });
        }
        let counts = measured(&w, 1);
        eprintln!("bulk, late_edit={late_edit}: {counts:?}");
        assert_eq!(
            counts,
            (
                2,
                (2 * FOLDERS * (PER_FOLDER + 1)) as u64,
                (moved * PER_FOLDER) as u64 + if late_edit { 2 } else { 0 }
            )
        );
        for f in 0..moved {
            for n in 0..PER_FOLDER {
                assert_eq!(
                    w.read(1, &format!("Moved{f:02}/n{n:02}.md")),
                    Some(format!("note {f}/{n}"))
                );
                assert_eq!(w.read(1, &format!("F{f:02}/n{n:02}.md")), None);
            }
        }
        if late_edit {
            w.pass(0);
            assert_eq!(
                w.read(0, "F19/n00.md").as_deref(),
                Some("edited during apply")
            );
        }
        w.finish(true);
    }
}
