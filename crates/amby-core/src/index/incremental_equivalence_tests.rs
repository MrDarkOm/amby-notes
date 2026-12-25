use std::{fs, path::PathBuf};
use ulid::Ulid;

use super::{connection::open_connection, note_index::index_apply_mutation, sync::sync_vault};
use crate::model::PathChange;

struct TempVault(PathBuf);
impl TempVault {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("amby-index-patch-{}", Ulid::generate()));
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }
    fn note(&self, name: &str, id: &str, body: &str) {
        fs::write(
            self.0.join(name),
            format!("---\namby-id: {id}\ntitle: {name}\n---\n{body}"),
        )
        .unwrap();
    }
}
impl Drop for TempVault {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn rows(conn: &rusqlite::Connection, sql: &str, columns: usize) -> Vec<Vec<String>> {
    let mut statement = conn.prepare(sql).unwrap();
    statement
        .query_map([], |row| {
            (0..columns)
                .map(|index| {
                    row.get::<_, Option<String>>(index)
                        .map(|value| value.unwrap_or_default())
                })
                .collect()
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

#[test]
fn batched_point_updates_match_a_fresh_full_sync() {
    let point = TempVault::new();
    let fresh = TempVault::new();
    let target_id = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
    let moving_id = "01ARZ3NDEKTSV4RRFFQ69G5FAW";
    let edited_id = "01ARZ3NDEKTSV4RRFFQ69G5FAX";
    let deleted_id = "01ARZ3NDEKTSV4RRFFQ69G5FAY";
    for vault in [&point, &fresh] {
        vault.note("Target.md", target_id, "# Target\n\n[[Delete]]\n");
        vault.note("Move.md", moving_id, "# Moving\n");
        vault.note("Edit.md", edited_id, "# Old\n\n[[missing]]\n");
        vault.note("Delete.md", deleted_id, "# Delete\n");
    }
    let point_conn = open_connection(&point.0).unwrap();
    sync_vault(&point_conn, &point.0).unwrap();

    fs::rename(point.0.join("Move.md"), point.0.join("Move.tmp")).unwrap();
    fs::rename(point.0.join("Move.tmp"), point.0.join("move.md")).unwrap();
    fs::write(point.0.join("Edit.md"), format!("---\namby-id: {edited_id}\ntitle: Edit\ntags: [changed]\n---\n# New\n\n[[Target|alias]] [[move]]\n")).unwrap();
    fs::remove_file(point.0.join("Delete.md")).unwrap();
    index_apply_mutation(
        &point_conn,
        &point.0,
        &[
            PathChange {
                old_path: point.0.join("Move.md").to_string_lossy().into_owned(),
                new_path: point.0.join("move.md").to_string_lossy().into_owned(),
            },
            PathChange {
                old_path: point.0.join("Edit.md").to_string_lossy().into_owned(),
                new_path: point.0.join("Edit.md").to_string_lossy().into_owned(),
            },
        ],
        &[point.0.join("Delete.md").to_string_lossy().into_owned()],
    )
    .unwrap();

    fs::rename(fresh.0.join("Move.md"), fresh.0.join("Move.tmp")).unwrap();
    fs::rename(fresh.0.join("Move.tmp"), fresh.0.join("move.md")).unwrap();
    fs::write(fresh.0.join("Edit.md"), format!("---\namby-id: {edited_id}\ntitle: Edit\ntags: [changed]\n---\n# New\n\n[[Target|alias]] [[move]]\n")).unwrap();
    fs::remove_file(fresh.0.join("Delete.md")).unwrap();
    let fresh_conn = open_connection(&fresh.0).unwrap();
    sync_vault(&fresh_conn, &fresh.0).unwrap();

    for (sql, cols) in [
        ("SELECT id,path,title,content FROM notes ORDER BY id", 4),
        (
            "SELECT note_id,raw,target,label,target_note_id FROM links ORDER BY note_id,raw",
            5,
        ),
        ("SELECT note_id,tag FROM tags ORDER BY note_id,tag", 2),
    ] {
        assert_eq!(
            rows(&point_conn, sql, cols),
            rows(&fresh_conn, sql, cols),
            "{sql}"
        );
    }
}

#[test]
fn link_target_updates_use_target_note_index() {
    let conn = rusqlite::Connection::open_in_memory().unwrap();
    super::schema::init_schema(&conn).unwrap();
    let plan: Vec<String> = conn.prepare("EXPLAIN QUERY PLAN UPDATE links SET target_note_id = NULL WHERE target_note_id = 'target'")
        .unwrap().query_map([], |row| row.get(3)).unwrap().collect::<Result<_, _>>().unwrap();
    assert!(
        plan.iter()
            .any(|line| line.contains("idx_links_target_note")),
        "{plan:?}"
    );
}

#[test]
fn empty_index_matches_rescan_with_duplicates_conflict_copy_and_bad_files() {
    let vault = TempVault::new();
    let id = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
    vault.note("Z.md", id, "# Duplicate\n#second");
    vault.note("A.012345abcdef-conflict.md", id, "# Copy\n[[Z]]");
    vault.note("A.md", id, "# First\n#first [[Z]]");
    fs::write(vault.0.join("Broken.md"), "---\ntags: [\n---\n# Broken").unwrap();
    fs::write(vault.0.join("Unreadable.md"), [0xff]).unwrap();
    let conn = open_connection(&vault.0).unwrap();
    let cold = sync_vault(&conn, &vault.0).unwrap();
    assert_eq!(cold.inserted, 4);
    assert_eq!(
        cold.path_to_id[&vault.0.join("A.md").to_string_lossy().to_string()],
        id
    );
    for name in ["Z.md", "Broken.md", "Unreadable.md"] {
        assert!(cold.warnings.iter().any(|message| message.contains(name)));
    }
    let snapshot = || {
        [
            rows(
                &conn,
                "SELECT id,path,title,content FROM notes ORDER BY id",
                4,
            ),
            rows(
                &conn,
                "SELECT note_id,raw,target_note_id FROM links ORDER BY note_id,raw",
                3,
            ),
            rows(
                &conn,
                "SELECT note_id,tag FROM tags ORDER BY note_id,tag",
                2,
            ),
        ]
    };
    let initial = snapshot();
    let rescan =
        super::sync_vault_with_changes(&conn, &vault.0, &[vault.0.clone()].into()).unwrap();
    assert_eq!(rescan.path_to_id, cold.path_to_id);
    assert_eq!(snapshot(), initial);
}

#[test]
fn late_missing_identity_rolls_back_before_retrying_with_writes() {
    let vault = TempVault::new();
    vault.note("A.md", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "[[Z]] #first");
    let last = vault.0.join("Z.md");
    fs::write(&last, "untouched\r\n").unwrap();
    let conn = open_connection(&vault.0).unwrap();
    let error = super::load_vault_read_only(&conn, &vault.0).unwrap_err();
    assert!(matches!(error, super::IndexError::NeedsIdentity));
    for table in ["notes", "tags", "links"] {
        assert!(rows(&conn, &format!("SELECT 1 FROM {table}"), 1).is_empty());
    }
    assert_eq!(fs::read_to_string(&last).unwrap(), "untouched\r\n");
    let report = sync_vault(&conn, &vault.0).unwrap();
    assert_eq!((report.inserted, report.updated, report.deleted), (2, 0, 0));
    assert_eq!(
        rows(&conn, "SELECT target_note_id FROM links", 1)[0][0],
        report.path_to_id[last.to_str().unwrap()]
    );
    assert!(fs::read_to_string(last).unwrap().ends_with("untouched\r\n"));
}

#[test]
fn unchanged_sync_avoids_writes_but_honors_deletions_and_watcher_events() {
    let vault = TempVault::new();
    vault.note("A.md", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "old");
    vault.note("B.md", "01ARZ3NDEKTSV4RRFFQ69G5FAW", "[[A]]");
    let conn = open_connection(&vault.0).unwrap();
    let first = sync_vault(&conn, &vault.0).unwrap();
    let changes = conn.total_changes();
    let warm = sync_vault(&conn, &vault.0).unwrap();
    assert_eq!(warm.path_to_id, first.path_to_id);
    assert_eq!(conn.total_changes(), changes);
    let path = vault.0.join("A.md");
    let modified = fs::metadata(&path).unwrap().modified().unwrap();
    vault.note("A.md", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "new");
    fs::File::options()
        .write(true)
        .open(&path)
        .unwrap()
        .set_modified(modified)
        .unwrap();
    let forced = super::sync_vault_with_changes(&conn, &vault.0, &[path.clone()].into()).unwrap();
    assert_eq!(forced.updated, 1);
    assert_eq!(
        rows(&conn, "SELECT content FROM notes WHERE path='A.md'", 1)[0][0],
        "new"
    );
    fs::remove_file(path).unwrap();
    assert_eq!(sync_vault(&conn, &vault.0).unwrap().deleted, 1);
    assert!(rows(
        &conn,
        "SELECT raw FROM links WHERE target_note_id IS NOT NULL",
        1
    )
    .is_empty());
}

#[test]
#[ignore = "timing; run with --profile scale --ignored --nocapture"]
fn compare_cold_index_with_one_missing_id() {
    let vault = TempVault::new();
    let body = "A paragraph of text with [[Note]] and #tag.\n".repeat(60);
    for index in 0..2000 {
        vault.note(
            &format!("Note{index:04}.md"),
            &Ulid::generate().to_string(),
            &body,
        );
    }
    for name in ["Ready.md", "First.md", "ZLast.md"] {
        let path = vault.0.join(name);
        if name == "Ready.md" {
            vault.note(name, &Ulid::generate().to_string(), &body);
        } else {
            fs::write(&path, &body).unwrap();
        }
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        super::init_schema(&conn).unwrap();
        let start = std::time::Instant::now();
        let report = sync_vault(&conn, &vault.0).unwrap();
        eprintln!(
            "{name}: {:?}, {} changes",
            start.elapsed(),
            conn.total_changes()
        );
        assert_eq!(report.inserted, 2001);
        assert!(report.warnings.is_empty());
        assert!(fs::read_to_string(&path).unwrap().ends_with(&body));
        fs::remove_file(path).unwrap();
    }
}

#[test]
fn a_busy_text_lock_requests_retry_without_holding_sqlite_or_writing_ids() {
    let vault = TempVault::new();
    vault.note("A.md", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "first");
    let last = vault.0.join("Z.md");
    fs::write(&last, "untouched").unwrap();
    let conn = open_connection(&vault.0).unwrap();
    let lock = crate::paths::lock_text_write(&vault.0).unwrap();
    assert!(
        super::sync::rebuild_empty_index(&conn, &vault.0, true, &mut |_| {})
            .unwrap()
            .is_none()
    );
    assert!(conn.is_autocommit());
    assert!(rows(&conn, "SELECT id FROM notes", 1).is_empty());
    assert_eq!(fs::read_to_string(&last).unwrap(), "untouched");
    drop(lock);
    assert_eq!(sync_vault(&conn, &vault.0).unwrap().inserted, 2);
}

#[test]
fn a_large_suffix_falls_back_before_any_id_write_and_keeps_duplicate_order() {
    let vault = TempVault::new();
    let id = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
    vault.note("A.md", id, "first");
    let missing = vault.0.join("B.md");
    fs::write(&missing, "untouched").unwrap();
    for index in 0..256 {
        vault.note(
            &format!("C{index}.md"),
            &Ulid::generate().to_string(),
            "later",
        );
    }
    vault.note("D.md", id, "second");
    let conn = open_connection(&vault.0).unwrap();
    assert!(
        super::sync::rebuild_empty_index(&conn, &vault.0, true, &mut |_| {})
            .unwrap()
            .is_none()
    );
    assert_eq!(fs::read_to_string(&missing).unwrap(), "untouched");
    assert!(rows(&conn, "SELECT id FROM notes", 1).is_empty());
    let report = sync_vault(&conn, &vault.0).unwrap();
    assert_eq!(report.inserted, 259);
    assert_eq!(
        report.path_to_id[vault.0.join("A.md").to_str().unwrap()],
        id
    );
    assert!(report
        .warnings
        .iter()
        .any(|message| message.contains("D.md: duplicate")));
}

#[test]
fn scoped_changes_keep_siblings_and_cover_nested_moves() {
    let v = TempVault::new();
    for dir in ["A/deep", "A-old", "A0", "A.md-old"] {
        fs::create_dir_all(v.0.join(dir)).unwrap();
    }
    for name in [
        "A/deep/one.md",
        "A-old/keep.md",
        "A0/keep.md",
        "A.md-old/keep.md",
        "A.md",
    ] {
        v.note(name, &Ulid::generate().to_string(), "# Original");
    }
    let db = open_connection(&v.0).unwrap();
    sync_vault(&db, &v.0).unwrap();
    fs::rename(v.0.join("A"), v.0.join("É_%")).unwrap();
    fs::remove_file(v.0.join("A.md")).unwrap();
    let changed = [
        "A",
        "A/deep",
        "A-old/missing",
        "A.md",
        "É_%",
        "É_%/deep/one.md",
        ".hidden",
    ]
    .map(|name| v.0.join(name))
    .into_iter()
    .collect();
    let report = super::sync_paths(&db, &v.0, &changed).unwrap().unwrap();
    assert_eq!(report.deleted, 1);
    assert_eq!(report.path_to_id.len(), 1);
    let sql = "SELECT path,id FROM notes ORDER BY path";
    let actual = rows(&db, sql, 2);
    assert_eq!(actual.len(), 4);
    sync_vault(&db, &v.0).unwrap();
    assert_eq!(actual, rows(&db, sql, 2));
}

#[test]
fn scoped_changes_bound_missing_prefixes_before_writing() {
    let v = TempVault::new();
    let db = open_connection(&v.0).unwrap();
    fs::write(v.0.join("pending.md"), "no id").unwrap();
    let mut changed: std::collections::HashSet<_> = (0..16_385)
        .map(|i| v.0.join(format!("missing-{i}")))
        .collect();
    changed.insert(v.0.join("pending.md"));
    assert!(super::sync_paths(&db, &v.0, &changed).unwrap().is_none());
    assert_eq!(fs::read_to_string(v.0.join("pending.md")).unwrap(), "no id");
}

#[test]
#[ignore = "manual timing on generated attachment events"]
fn scoped_changes_timing() {
    let v = TempVault::new();
    let db = open_connection(&v.0).unwrap();
    for n in [1, 100, 10_000] {
        let changed = (0..n)
            .map(|i| v.0.join(format!("missing-{i}.png")))
            .collect();
        let mut times = Vec::new();
        for _ in 0..5 {
            let start = std::time::Instant::now();
            assert!(super::sync_paths(&db, &v.0, &changed).unwrap().is_some());
            times.push(start.elapsed());
        }
        times.sort();
        eprintln!("{n} paths: {:?}", times[2]);
    }
}

#[test]
fn busy_index_writer_prevents_identity_writes_before_rebuild() {
    let v = TempVault::new();
    let db = open_connection(&v.0).unwrap();
    let other = open_connection(&v.0).unwrap();
    db.busy_timeout(std::time::Duration::ZERO).unwrap();
    other.execute_batch("BEGIN IMMEDIATE").unwrap();
    let note = v.0.join("first.md");
    fs::write(&note, "no id").unwrap();
    assert!(super::sync::rebuild_empty_index(&db, &v.0, true, &mut |_| {}).is_err());
    assert_eq!(fs::read_to_string(&note).unwrap(), "no id");
    other.execute_batch("ROLLBACK").unwrap();
    assert_eq!(sync_vault(&db, &v.0).unwrap().inserted, 1);
}

#[test]
fn scoped_changes_use_two_index_probes_per_batch() {
    use super::sync_paths::SCOPED_ROWS;
    use rusqlite::StatementStatus;
    let v = TempVault::new();
    let db = open_connection(&v.0).unwrap();
    let plan = db
        .prepare(&format!("EXPLAIN QUERY PLAN {SCOPED_ROWS}"))
        .unwrap()
        .query_map(["[]"], |row| row.get::<_, String>(3))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    assert_eq!(
        plan.iter()
            .filter(|s| s.contains("SEARCH n USING INDEX"))
            .count(),
        2,
        "{plan:?}"
    );
    let mut changed: std::collections::HashSet<_> = (0..1024)
        .map(|i| v.0.join(format!("missing-{i}")))
        .collect();
    changed.insert(v.0.join("missing-0/child.md"));
    changed.insert(v.0.join("missing-0-old"));
    changed.remove(&v.0.join("missing-1"));
    assert!(super::sync_paths(&db, &v.0, &changed).unwrap().is_some());
    let stmt = db.prepare_cached(SCOPED_ROWS).unwrap();
    assert_eq!(stmt.get_status(StatementStatus::Run), 2);
}

#[cfg(unix)]
#[test]
fn scoped_changes_do_not_hide_a_directory_symlink_below_a_parent() {
    let v = TempVault::new();
    let db = open_connection(&v.0).unwrap();
    fs::create_dir(v.0.join("parent")).unwrap();
    fs::create_dir(v.0.join("real")).unwrap();
    std::os::unix::fs::symlink(v.0.join("real"), v.0.join("parent/link")).unwrap();
    let paths = [v.0.join("parent/"), v.0.join("parent/link/note.md")]
        .into_iter()
        .collect();
    assert!(super::sync_paths(&db, &v.0, &paths).unwrap().is_none());
}

#[test]
fn case_only_watcher_events_preserve_one_identity_per_file() {
    for (old, new) in [("Plan.md", "plan.md"), ("CaseFolder", "casefolder")] {
        for events in [vec![old], vec![new], vec![old, new]] {
            let v = TempVault::new();
            let id = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
            let nested = old == "CaseFolder";
            if nested {
                fs::create_dir(v.0.join(old)).unwrap();
            }
            let suffix = if nested { "/Child.md" } else { "" };
            v.note(&format!("{old}{suffix}"), id, "original");
            let db = open_connection(&v.0).unwrap();
            sync_vault(&db, &v.0).unwrap();
            fs::rename(v.0.join(old), v.0.join("temporary")).unwrap();
            fs::rename(v.0.join("temporary"), v.0.join(new)).unwrap();
            // The bug needs a filesystem on which both names resolve.
            if !v.0.join(old).exists() {
                continue;
            }
            let changed = events.iter().map(|name| v.0.join(name)).collect();
            assert!(
                super::sync_paths(&db, &v.0, &changed).unwrap().is_none(),
                "{events:?}"
            );
            sync_vault(&db, &v.0).unwrap();
            assert_eq!(
                rows(&db, "SELECT id,path FROM notes", 2),
                vec![vec![id.to_string(), format!("{new}{suffix}")]]
            );
            assert_eq!(
                fs::read_to_string(v.0.join(format!("{new}{suffix}"))).unwrap(),
                format!("---\namby-id: {id}\ntitle: {old}{suffix}\n---\noriginal")
            );
        }
    }
}

#[test]
fn distinct_case_sensitive_files_remain_separate() {
    let v = TempVault::new();
    v.note("Plan.md", "01ARZ3NDEKTSV4RRFFQ69G5FAV", "one");
    if v.0.join("plan.md").exists() {
        return;
    }
    v.note("plan.md", "01ARZ3NDEKTSV4RRFFQ69G5FAW", "two");
    let db = open_connection(&v.0).unwrap();
    let changed = [v.0.join("Plan.md"), v.0.join("plan.md")]
        .into_iter()
        .collect();
    assert!(super::sync_paths(&db, &v.0, &changed).unwrap().is_some());
    assert_eq!(
        rows(&db, "SELECT path FROM notes ORDER BY path", 1),
        vec![vec!["Plan.md".to_string()], vec!["plan.md".to_string()]]
    );
}
