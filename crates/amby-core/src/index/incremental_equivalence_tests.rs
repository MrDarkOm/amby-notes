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
