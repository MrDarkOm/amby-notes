//! A full sync drops the rows of notes it no longer sees. That statement must work for a vault
//! with more notes than SQLite takes bound parameters (32,766).

use std::{collections::HashSet, fs, path::PathBuf};
use ulid::Ulid;

use super::connection::open_connection;
use super::sync::delete_unseen_notes;

struct Vault(PathBuf);
impl Drop for Vault {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn unseen_notes_are_deleted_from_an_index_above_the_parameter_limit() {
    let vault =
        Vault(std::env::temp_dir().join(format!("amby-delete-unseen-{}", Ulid::generate())));
    fs::create_dir_all(&vault.0).unwrap();
    let conn = open_connection(&vault.0).unwrap();

    let id = |number: usize| format!("note-{number:05}");
    let tx = conn.unchecked_transaction().unwrap();
    {
        let mut insert = tx
            .prepare(
                "INSERT INTO notes (id, path, title, mtime, size, content, word_count, created_at, updated_at) VALUES (?1, ?2, ?1, 0, 0, '', 0, 0, 0)",
            )
            .unwrap();
        for number in 0..40_000 {
            insert
                .execute([id(number), format!("{}.md", id(number))])
                .unwrap();
        }
    }
    let seen: HashSet<String> = (0..40_000)
        .filter(|number| number % 400 != 0)
        .map(id)
        .collect();

    assert_eq!(delete_unseen_notes(&tx, &seen).unwrap(), 100);
    let survivors: HashSet<String> = tx
        .prepare("SELECT id FROM notes")
        .unwrap()
        .query_map([], |row| row.get::<_, String>(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(survivors, seen);

    assert_eq!(
        delete_unseen_notes(&tx, &HashSet::new()).unwrap(),
        seen.len()
    );
    tx.commit().unwrap();
    // Windows does not remove a folder while the index in it is open.
    drop(conn);
}
