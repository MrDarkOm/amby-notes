use std::collections::BTreeMap;
use std::path::Path;

use amby_sync_core::engine::icons_favorites::Kind;
use serde::Deserialize;
use serde_json::value::RawValue;

use super::{disk_key, images, read_optional, replace_checked, IconsError, Records};
use crate::{atomic_fs, paths};

const BACKUP: &str = ".amby/migrations/icons-favorites-v1/backup.json";
const OUTCOME: &str = ".amby/migrations/icons-favorites-v1/outcome.json";
const SESSION: &str = ".amby/session.json";
const BOM: &[u8] = b"\xef\xbb\xbf";

#[derive(Default, Deserialize)]
#[serde(default)]
struct Legacy {
    favorites: Vec<String>,
    icons: BTreeMap<String, String>,
}

fn read_json<T: serde::de::DeserializeOwned>(bytes: &[u8]) -> Result<T, IconsError> {
    Ok(serde_json::from_slice(
        bytes.strip_prefix(BOM).unwrap_or(bytes),
    )?)
}

type SessionFields = BTreeMap<String, Box<RawValue>>;

fn without_legacy(fields: &mut SessionFields) -> bool {
    let had_icons = fields.remove("icons").is_some();
    let had_favorites = fields.remove("favorites").is_some();
    had_icons || had_favorites
}

fn write_fields(
    path: &Path,
    before: Option<&[u8]>,
    fields: &SessionFields,
) -> Result<(), IconsError> {
    let mut cleaned = Vec::new();
    if before.is_some_and(|bytes| bytes.starts_with(BOM)) {
        cleaned.extend_from_slice(BOM);
    }
    serde_json::to_writer(&mut cleaned, fields)?;
    if before.is_some_and(|bytes| bytes.ends_with(b"\r\n")) {
        cleaned.extend_from_slice(b"\r\n");
    } else if before.is_some_and(|bytes| bytes.ends_with(b"\n")) {
        cleaned.push(b'\n');
    }
    if before == Some(&cleaned) {
        return Ok(());
    }
    Ok(replace_checked(path, before, &cleaned)?)
}

pub(super) fn write_session(root: &Path, contents: &str) -> Result<(), IconsError> {
    let path = paths::confine_rel_no_symlinks(root, SESSION)?;
    let before = read_optional(&path)?;
    let mut fields: SessionFields = before
        .as_deref()
        .map(read_json)
        .transpose()?
        .unwrap_or_default();
    let patch: SessionFields = read_json(contents.as_bytes())?;
    fields.extend(patch);
    without_legacy(&mut fields);
    write_fields(&path, before.as_deref(), &fields)
}

fn mark(path: &Path, status: &str) -> Result<(), IconsError> {
    Ok(atomic_fs::atomic_write_bytes(
        path,
        format!("{{\"status\":\"{status}\"}}\n").as_bytes(),
    )?)
}

pub(super) fn run(root: &Path) -> Result<(), IconsError> {
    let outcome = paths::confine_rel_no_symlinks(root, OUTCOME)?;
    if read_optional(&outcome)?.is_some_and(|bytes| {
        read_json::<serde_json::Value>(&bytes).is_ok_and(|value| value["status"] == "completed")
    }) {
        return Ok(());
    }

    let result = mark(&outcome, "in_progress")
        .and_then(|()| migrate(root))
        .and_then(|()| mark(&outcome, "completed"));
    if let Err(error) = &result {
        tracing::error!(event = "icons_favorites_migration_failed", %error);
        if let Err(outcome_error) = mark(&outcome, "failed") {
            tracing::error!(event = "icons_favorites_migration_failed", %outcome_error);
        }
    }
    result
}

fn legacy_key(root: &Path, id: &str) -> Option<String> {
    match disk_key(root, id) {
        Ok(id) => Some(id),
        Err(error) => {
            tracing::warn!(event = "icons_favorites_migration_key_skipped", %error);
            None
        }
    }
}

fn migrate(root: &Path) -> Result<(), IconsError> {
    let session = paths::confine_rel_no_symlinks(root, SESSION)?;
    let backup = paths::confine_rel_no_symlinks(root, BACKUP)?;
    let current = read_optional(&session)?;
    let original = match (read_optional(&backup)?, &current) {
        (Some(bytes), _) => Some(bytes),
        (None, Some(bytes)) => {
            atomic_fs::atomic_write_bytes_new(&backup, bytes)?;
            if read_optional(&backup)?.as_deref() != Some(bytes) {
                return Err(IconsError::damaged(
                    "Workspace metadata migration backup did not verify",
                ));
            }
            Some(bytes.clone())
        }
        (None, None) => None,
    };
    let legacy: Legacy = original
        .as_deref()
        .map(read_json)
        .transpose()?
        .unwrap_or_default();
    let current_fields: Option<SessionFields> = current.as_deref().map(read_json).transpose()?;

    let mut icons = Records::read(root, Kind::Icons)?;
    let mut favorites = Records::read(root, Kind::Favorites)?;
    for (id, icon) in legacy.icons {
        if let Some(id) = legacy_key(root, &id) {
            if !icons.rows.iter().any(|row| row.id == id) {
                // One unreadable legacy image must not stop the whole migration: the vault would
                // then lose every icon, every favorite and its session saves. Its bytes stay in
                // `backup.json`.
                match images::store(root, &icon) {
                    Ok(icon) => icons.set_icon(&id, &icon)?,
                    Err(error) => {
                        tracing::warn!(event = "icons_favorites_migration_icon_skipped", %error);
                    }
                }
            }
        }
    }
    for id in legacy.favorites {
        if let Some(id) = legacy_key(root, &id) {
            favorites.add_favorite(&id);
        }
    }
    for mut file in [icons, favorites] {
        let expected = file.render();
        let path = file.path.clone();
        file.publish()?;
        if read_optional(&path)?.as_deref() != Some(&expected) {
            return Err(IconsError::damaged(
                "Workspace metadata sidecar did not verify",
            ));
        }
    }

    if let (Some(mut fields), Some(before)) = (current_fields, current) {
        if without_legacy(&mut fields) {
            write_fields(&session, Some(&before), &fields)?;
        }
    }
    Ok(())
}
