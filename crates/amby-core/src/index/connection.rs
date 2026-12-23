use rusqlite::{Connection, OpenFlags};
use std::fs;
use std::path::{Path, PathBuf};

use super::schema::init_schema;

pub fn db_path(vault: &Path) -> PathBuf {
    vault.join(".amby").join("notes.db")
}

/// A second connection for a long read, so that the vault's own one stays free. It never creates
/// or changes the index; WAL lets it read beside a writer.
pub fn open_reading_connection(vault: &Path) -> Result<Connection, String> {
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = Connection::open_with_flags(db_path(vault), flags).map_err(|e| e.to_string())?;
    conn.execute_batch("PRAGMA busy_timeout = 5000;")
        .map_err(|e| e.to_string())?;
    Ok(conn)
}

pub fn open_connection(vault: &Path) -> Result<Connection, String> {
    let amby_dir = vault.join(".amby");
    fs::create_dir_all(&amby_dir).map_err(|e| e.to_string())?;
    let conn = Connection::open(db_path(vault)).map_err(|e| e.to_string())?;
    // WAL + a busy timeout keep reads and writes from colliding now that heavy
    // commands run concurrently on the blocking thread pool.
    conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;")
        .map_err(|e| e.to_string())?;
    init_schema(&conn)?;
    Ok(conn)
}
