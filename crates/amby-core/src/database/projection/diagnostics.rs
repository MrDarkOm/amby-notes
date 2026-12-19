use super::*;

pub(super) fn note_exists(tx: &Transaction<'_>, note_id: &str) -> Result<bool, String> {
    tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM notes WHERE id = ?1)",
        [note_id],
        |row| row.get(0),
    )
    .map_err(|error| error.to_string())
}

pub(super) fn replace_diagnostics(
    tx: &Transaction<'_>,
    diagnostics: &[DiscoveryDiagnostic],
) -> Result<(), String> {
    tx.execute("DELETE FROM db_diagnostics", [])
        .map_err(|error| error.to_string())?;
    insert_diagnostics(tx, diagnostics)
}

/// Like `replace_diagnostics`, but a kept database's own diagnostics (computed failures,
/// YAML conflicts) stay: only vault-wide ones and those of rebuilt databases are replaced.
pub(super) fn replace_scoped_diagnostics(
    tx: &Transaction<'_>,
    diagnostics: &[DiscoveryDiagnostic],
    kept: &HashSet<String>,
) -> Result<(), String> {
    let kept_ids = serde_json::to_string(&kept.iter().collect::<Vec<_>>())
        .map_err(|error| error.to_string())?;
    tx.execute(
        "DELETE FROM db_diagnostics WHERE scope_kind = 'vault' \
         OR scope_key NOT IN (SELECT value FROM json_each(?1))",
        [kept_ids],
    )
    .map_err(|error| error.to_string())?;
    insert_diagnostics(tx, diagnostics)
}

pub(super) fn insert_diagnostics(
    tx: &Transaction<'_>,
    diagnostics: &[DiscoveryDiagnostic],
) -> Result<(), String> {
    for diagnostic in diagnostics {
        tx.execute(
            "INSERT INTO db_diagnostics (diagnostic_id, scope_kind, scope_key, code, severity, details_json, first_seen_at, last_seen_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, strftime('%s','now'), strftime('%s','now'))",
            params![
                Ulid::generate().to_string(),
                "vault",
                diagnostic.path,
                diagnostic_code(diagnostic.code),
                diagnostic_severity(diagnostic.severity),
                serde_json::json!({
                    "path": diagnostic.path,
                    "message": diagnostic.message,
                })
                .to_string(),
            ],
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(super) fn diagnostic_code(code: DiagnosticCode) -> &'static str {
    match code {
        DiagnosticCode::BrokenManifest => "brokenManifest",
        DiagnosticCode::UnsupportedManifest => "unsupportedManifest",
        DiagnosticCode::InvalidManifest => "invalidManifest",
        DiagnosticCode::DuplicateDatabaseId => "duplicateDatabaseId",
        DiagnosticCode::DuplicateDatabaseTitle => "duplicateDatabaseTitle",
        DiagnosticCode::BrokenNote => "brokenNote",
        DiagnosticCode::InvalidNoteId => "invalidNoteId",
        DiagnosticCode::DuplicateNoteId => "duplicateNoteId",
        DiagnosticCode::DuplicateNoteTitle => "duplicateNoteTitle",
        DiagnosticCode::BrokenShard => "brokenShard",
        DiagnosticCode::OrphanShard => "orphanShard",
        DiagnosticCode::MissingShard => "missingShard",
        DiagnosticCode::DatabaseIdMismatch => "databaseIdMismatch",
        DiagnosticCode::InvalidShardFilename => "invalidShardFilename",
        DiagnosticCode::SymlinkEscape => "symlinkEscape",
        DiagnosticCode::NestedBoundary => "nestedBoundary",
    }
}

pub(super) fn diagnostic_severity(severity: DiagnosticSeverity) -> &'static str {
    match severity {
        DiagnosticSeverity::Warning => "warning",
        DiagnosticSeverity::Error => "error",
    }
}

pub(super) fn set_metadata(tx: &Transaction<'_>, key: &str, value: &str) -> Result<(), String> {
    tx.execute(
        "INSERT INTO index_metadata (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

pub(super) fn metadata_value(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    conn.query_row(
        "SELECT value FROM index_metadata WHERE key = ?1",
        [key],
        |row| row.get(0),
    )
    .optional()
    .map_err(|error| error.to_string())
}

pub(super) fn database_source_stamp(vault: &Path) -> Result<String, String> {
    let mut files = Vec::new();
    let mut walker = walkdir::WalkDir::new(vault).follow_links(false).into_iter();
    while let Some(entry) = walker.next() {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        if entry.file_type().is_dir() {
            if path.components().any(|component| {
                component
                    .as_os_str()
                    .to_str()
                    .is_some_and(crate::vault::scan::is_reserved_directory)
            }) {
                walker.skip_current_dir();
            }
            continue;
        }
        let relative = path
            .strip_prefix(vault)
            .map_err(|error| error.to_string())?;
        let components = relative.components().collect::<Vec<_>>();
        if components.iter().any(|component| {
            component
                .as_os_str()
                .to_str()
                .is_some_and(crate::vault::scan::is_reserved_directory)
        }) {
            continue;
        }
        let is_manifest = crate::database::discovery::is_manifest_file_candidate(path);
        let is_database_shard = components
            .iter()
            .position(|component| component.as_os_str() == ".ambd")
            .and_then(|index| components.get(index + 1))
            .and_then(|scope| scope.as_os_str().to_str())
            .is_some_and(|scope| matches!(scope, "records" | "views" | "templates"));
        if !is_manifest && !is_database_shard {
            continue;
        }
        let metadata = fs::symlink_metadata(path).map_err(|error| error.to_string())?;
        if !metadata.file_type().is_file() {
            continue;
        }
        let modified = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_nanos())
            .unwrap_or_default();
        files.push((
            relative.to_string_lossy().replace('\\', "/"),
            metadata.len(),
            modified,
        ));
    }
    files.sort();
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    files.hash(&mut hasher);
    Ok(format!("{:016x}", hasher.finish()))
}
