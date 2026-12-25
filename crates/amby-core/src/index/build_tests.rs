//! The index built from nothing: read on several threads and written in bulk, it must be the
//! index that adding the same notes one by one gives.
use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

use rusqlite::Connection;

use super::ordered_read::{read_in_order, Limits};
use super::{open_connection, sync_vault, IndexError};

struct TempVault(PathBuf);
impl TempVault {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("amby-build-{}", ulid::Ulid::generate()));
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }
    fn note(&self, index: usize, text: &str) {
        let id = format!("01J0000000000000000000{index:04}");
        let content = format!("---\namby-id: {id}\n---\n{text}");
        fs::write(self.0.join(format!("N{index:04}.md")), content).unwrap();
    }
}
impl Drop for TempVault {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn dump(conn: &Connection, sql: &str) -> Vec<String> {
    let mut statement = conn.prepare(sql).unwrap();
    let columns = statement.column_count();
    let rows = statement.query_map([], |row| {
        (0..columns)
            .map(|index| Ok(format!("{:?}", row.get_ref(index)?)))
            .collect::<Result<Vec<_>, rusqlite::Error>>()
            .map(|values| values.join("|"))
    });
    rows.unwrap().collect::<Result<_, _>>().unwrap()
}

const CONTENT: [&str; 4] = [
    "SELECT id, path, title, content, word_count, size, mtime_ns FROM notes ORDER BY path",
    "SELECT note_id, tag FROM tags ORDER BY 1, 2",
    "SELECT note_id, raw, target, label, target_note_id FROM links ORDER BY 1, 2, 3, 4",
    "SELECT n.path FROM notes_fts f JOIN notes n ON n.rowid = f.rowid
     WHERE notes_fts MATCH 'seven' ORDER BY 1",
];
const SCHEMA: &str = "SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY 1, 2";

fn fill(vault: &TempVault, from: usize) {
    for index in from..300 {
        let word = if index % 7 == 0 { "seven" } else { "other" };
        vault.note(
            index,
            &format!(
                "# Title {index}\n#tag{} {word} [[N{:04}]] [[Title {}|x]] [[none]]\n",
                index % 5,
                (index * 13) % 300,
                index / 2
            ),
        );
    }
    // The same ID again: the first path keeps it.
    fs::copy(vault.0.join("N0005.md"), vault.0.join("Z copy.md")).unwrap();
    fs::write(vault.0.join("Broken.md"), "---\n: [\n---\nseven\n").unwrap();
    fs::write(vault.0.join("Bytes.md"), [0xff, 0xfe]).unwrap();
}

#[test]
fn a_build_from_nothing_equals_adding_the_notes_to_an_index() {
    let vault = TempVault::new();
    vault.note(
        0,
        "# Title 0\n#tag0 seven [[N0000]] [[Title 0|x]] [[none]]\n",
    );
    let added = open_connection(&vault.0).unwrap();
    sync_vault(&added, &vault.0).unwrap();
    let schema = dump(&added, SCHEMA);
    fill(&vault, 1);
    let added_report = sync_vault(&added, &vault.0).unwrap();
    let expected = CONTENT.map(|sql| dump(&added, sql));
    drop(added);
    fs::remove_dir_all(vault.0.join(".amby")).unwrap();

    let built = open_connection(&vault.0).unwrap();
    let cache = dump(&built, "PRAGMA cache_size");
    let report = sync_vault(&built, &vault.0).unwrap();

    assert_eq!(report.inserted, 302);
    assert_eq!(report.path_to_id, added_report.path_to_id);
    assert_eq!(CONTENT.map(|sql| dump(&built, sql)), expected);
    assert_eq!(
        dump(&built, SCHEMA),
        schema,
        "indexes and triggers are back"
    );
    assert_eq!(dump(&built, "PRAGMA cache_size"), cache);
    built
        .execute_batch("INSERT INTO notes_fts(notes_fts, rank) VALUES('integrity-check', 1);")
        .unwrap();
    assert_eq!(dump(&built, "PRAGMA integrity_check").len(), 1);
    assert!(dump(&built, "PRAGMA foreign_key_check").is_empty());

    // The search follows later changes: the trigger is alive.
    vault.note(400, "seven\n");
    sync_vault(&built, &vault.0).unwrap();
    assert_eq!(dump(&built, CONTENT[3]).len(), expected[3].len() + 1);
}

#[test]
fn a_build_that_is_refused_leaves_the_empty_index_as_it_was() {
    let vault = TempVault::new();
    fill(&vault, 0);
    fs::write(vault.0.join("Q no id.md"), "text").unwrap();
    let conn = open_connection(&vault.0).unwrap();
    let (schema, cache) = (dump(&conn, SCHEMA), dump(&conn, "PRAGMA cache_size"));
    let error = super::sync::rebuild_empty_index(&conn, &vault.0, false, &mut |_| {})
        .err()
        .unwrap();
    assert!(matches!(error, IndexError::NeedsIdentity));
    assert_eq!(dump(&conn, SCHEMA), schema);
    assert_eq!(dump(&conn, "PRAGMA cache_size"), cache);
    assert!(dump(&conn, "SELECT id FROM notes").is_empty());
}

const SMALL: Limits = Limits {
    workers: 4,
    ahead: 16,
    cost: 100,
};

#[test]
fn results_come_in_order_whatever_thread_was_faster() {
    let mut seen = Vec::new();
    read_in_order(
        500,
        SMALL,
        |_| (1, ()),
        |index, ()| {
            if index % 9 == 0 {
                std::thread::sleep(std::time::Duration::from_millis(1));
            }
            index
        },
        |index| {
            seen.push(index);
            Ok(true)
        },
    )
    .unwrap();
    assert_eq!(seen, (0..500).collect::<Vec<_>>());
}

#[test]
fn what_is_held_stays_within_the_limits_and_one_huge_item_still_passes() {
    let (held, most) = (AtomicUsize::new(0), AtomicUsize::new(0));
    let cost = |index: usize| if index == 50 { 5000 } else { 30 };
    read_in_order(
        200,
        SMALL,
        |index| (cost(index), ()),
        |index, ()| {
            if index != 50 {
                most.fetch_max(
                    held.fetch_add(cost(index), Ordering::SeqCst) + cost(index),
                    Ordering::SeqCst,
                );
            }
            index
        },
        |index| {
            if index != 50 {
                held.fetch_sub(cost(index), Ordering::SeqCst);
            }
            Ok(true)
        },
    )
    .unwrap();
    // On top of the limit: the awaited item, which may always be read, and the one handed over.
    assert!(most.load(Ordering::SeqCst) <= SMALL.cost + 2 * 30);
}

#[test]
fn an_error_or_a_stop_of_the_reader_ends_the_threads_early() {
    for answer in [Ok(false), Err("no".to_owned())] {
        let read = Mutex::new(HashSet::new());
        let result = read_in_order(
            100_000,
            SMALL,
            |_| (1, ()),
            |index, ()| {
                read.lock().unwrap().insert(index);
            },
            |()| answer.clone().map_err(IndexError::from),
        );
        assert_eq!(result.map_err(String::from), answer.map(|_| ()));
        assert!(read.lock().unwrap().len() <= SMALL.ahead + SMALL.workers + 1);
    }
}

#[test]
fn a_thread_that_panics_does_not_leave_the_reader_waiting() {
    let outcome = std::panic::catch_unwind(|| {
        read_in_order(
            100,
            SMALL,
            |_| (1, ()),
            |index, ()| assert_ne!(index, 40, "expected by the test"),
            |()| Ok(true),
        )
    });
    assert!(outcome.is_err() || outcome.unwrap().is_err());
}
