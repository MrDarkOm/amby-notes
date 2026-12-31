//! Vault-wide icons and favorites. Disk keys are portable, while the workspace
//! continues to use absolute folder keys for its tree and open tabs.

mod error;
mod images;
mod migration;

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::ops::Range;
use std::path::{Path, PathBuf};

use amby_sync_core::engine::icons_favorites::{is_portable_id, Kind};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

pub use error::IconsError;

use crate::file_error::FileError;
use crate::{atomic_fs, paths};

const KINDS: [Kind; 2] = [Kind::Icons, Kind::Favorites];
const FOLDER: &str = "folder:";

#[derive(Default, Serialize, specta::Type)]
pub struct IconsFavorites {
    pub icons: BTreeMap<String, String>,
    pub favorites: Vec<String>,
}

pub fn is_watched_path(relative: &Path) -> bool {
    relative == Path::new(".amby/icons.jsonl")
        || relative == Path::new(".amby/favorites.jsonl")
        || relative.starts_with(".amby/icon-images")
}

pub fn load(root: &Path) -> Result<IconsFavorites, IconsError> {
    let _lock = paths::lock_text_write(root)?;
    migration::run(root)?;
    let icons = Records::read(root, Kind::Icons)?;
    let favorites = Records::read(root, Kind::Favorites)?;
    let mut result = IconsFavorites::default();
    for row in icons.rows {
        let id = workspace_key(root, &row.id);
        let Some(icon) = row.icon else { continue };
        match images::resolve(root, &icon) {
            Ok(Some(icon)) => {
                result.icons.insert(id, icon);
            }
            Ok(None) => {} // An image may arrive later than its sidecar.
            Err(error) => tracing::warn!(event = "icons_favorites_image_unreadable", %error),
        }
    }
    let mut seen = BTreeSet::new();
    for row in favorites.rows {
        if seen.insert(row.id.clone()) {
            result.favorites.push(workspace_key(root, &row.id));
        }
    }
    Ok(result)
}

pub fn set_icon(root: &Path, id: &str, icon: &str) -> Result<(), IconsError> {
    let id = disk_key(root, id)?;
    let _lock = paths::lock_text_write(root)?;
    migration::run(root)?;
    let mut records = Records::read(root, Kind::Icons)?;
    let icon = images::store(root, icon)?;
    records.set_icon(&id, &icon)?;
    records.publish()
}

pub fn set_favorite(root: &Path, id: &str, favorited: bool) -> Result<(), IconsError> {
    let id = disk_key(root, id)?;
    let _lock = paths::lock_text_write(root)?;
    migration::run(root)?;
    let mut records = Records::read(root, Kind::Favorites)?;
    if favorited {
        records.add_favorite(&id);
    } else {
        records.rows.retain(|row| row.id != id);
    }
    records.publish()
}

/// Preserve session fields owned by other builds when saving local view state.
pub fn write_session(root: &Path, contents: &str) -> Result<(), IconsError> {
    let _lock = paths::lock_text_write(root)?;
    migrate_under_lock(root)?;
    migration::write_session(root, contents)
}

fn workspace_key(root: &Path, id: &str) -> String {
    id.strip_prefix(FOLDER).map_or_else(
        || id.to_owned(),
        |relative| {
            format!(
                "{FOLDER}{}",
                crate::bundle::path_string(&root.join(relative))
            )
        },
    )
}

fn disk_key(root: &Path, id: &str) -> Result<String, IconsError> {
    let key = if let Some(folder) = id.strip_prefix(FOLDER) {
        let path = Path::new(folder);
        if path.is_absolute() {
            let path = paths::confine(root, path)?;
            folder_key(root, &path)?
        } else {
            id.to_owned()
        }
    } else {
        id.to_owned()
    };
    if !is_portable_id(&key) {
        return Err(IconsError::refused("Invalid workspace item key"));
    }
    Ok(key)
}

fn folder_key(root: &Path, path: &Path) -> Result<String, IconsError> {
    let relative = crate::durable::relative_string(root, path, "folder icon")?;
    let key = format!("{FOLDER}{relative}");
    is_portable_id(&key)
        .then_some(key)
        .ok_or_else(|| IconsError::refused("Invalid folder key"))
}

pub(crate) fn read_optional(path: &Path) -> Result<Option<Vec<u8>>, FileError> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(FileError::from(error).context(path.display())),
    }
}

struct Row {
    id: String,
    icon: Option<String>,
    raw: String,
}

#[derive(Deserialize)]
struct Tokens<'a> {
    #[serde(borrow)]
    id: &'a RawValue,
    #[serde(borrow)]
    icon: Option<&'a RawValue>,
}

impl Row {
    fn parse(kind: Kind, raw: &str) -> Option<Self> {
        let tokens: Tokens<'_> = serde_json::from_str(raw).ok()?;
        let id: String = serde_json::from_str(tokens.id.get()).ok()?;
        if !is_portable_id(&id) {
            return None;
        }
        let icon = match kind {
            Kind::Icons => Some(serde_json::from_str(tokens.icon?.get()).ok()?),
            Kind::Favorites => None,
        };
        Some(Self {
            id,
            icon,
            raw: raw.into(),
        })
    }

    fn new(id: &str, icon: Option<&str>) -> Self {
        #[derive(Serialize)]
        struct Entry<'a> {
            id: &'a str,
            #[serde(skip_serializing_if = "Option::is_none")]
            icon: Option<&'a str>,
        }
        // Serialization of two strings cannot fail.
        let raw = serde_json::to_string(&Entry { id, icon }).unwrap_or_default();
        Self {
            id: id.into(),
            icon: icon.map(str::to_owned),
            raw,
        }
    }

    fn token_range(&self, field: Kind) -> Result<Range<usize>, IconsError> {
        let tokens: Tokens<'_> = serde_json::from_str(&self.raw)?;
        let token = match field {
            Kind::Favorites => tokens.id,
            Kind::Icons => tokens
                .icon
                .ok_or_else(|| IconsError::damaged("Missing icon token"))?,
        }
        .get();
        // RawValue borrows the exact JSON value directly from this line.
        let start = token.as_ptr() as usize - self.raw.as_ptr() as usize;
        Ok(start..start + token.len())
    }

    fn replace(&mut self, field: Kind, value: &str) -> Result<(), IconsError> {
        let range = self.token_range(field)?;
        let encoded = serde_json::to_string(value)?;
        self.raw.replace_range(range, &encoded);
        match field {
            Kind::Icons => self.icon = Some(value.into()),
            Kind::Favorites => self.id = value.into(),
        }
        Ok(())
    }
}

struct Records {
    path: PathBuf,
    before: Option<Vec<u8>>,
    kind: Kind,
    rows: Vec<Row>,
    opaque: Vec<Vec<u8>>,
}

impl Records {
    fn read(root: &Path, kind: Kind) -> Result<Self, IconsError> {
        let path = paths::confine_rel_no_symlinks(root, &format!(".amby/{}", kind.file()))?;
        let before = read_optional(&path)?;
        let mut rows = Vec::new();
        let mut opaque = Vec::new();
        for (index, line) in before
            .as_deref()
            .unwrap_or_default()
            .split_inclusive(|byte| *byte == b'\n')
            .enumerate()
        {
            let line = line.strip_suffix(b"\n").unwrap_or(line);
            if let Some(row) = std::str::from_utf8(line)
                .ok()
                .and_then(|raw| Row::parse(kind, raw))
            {
                rows.push(row);
            } else {
                if serde_json::from_slice::<&RawValue>(line).is_err() {
                    tracing::warn!(
                        event = "icons_favorites_malformed_line",
                        file = kind.file(),
                        line = index + 1
                    );
                }
                opaque.push(line.to_vec());
            }
        }
        Ok(Self {
            path,
            before,
            kind,
            rows,
            opaque,
        })
    }

    fn set_icon(&mut self, id: &str, icon: &str) -> Result<(), IconsError> {
        let mut found = false;
        for row in self.rows.iter_mut().filter(|row| row.id == id) {
            if row.icon.as_deref() != Some(icon) {
                row.replace(Kind::Icons, icon)?;
            }
            found = true;
        }
        if !found {
            self.rows.push(Row::new(id, Some(icon)));
        }
        Ok(())
    }

    fn add_favorite(&mut self, id: &str) {
        if !self.rows.iter().any(|row| row.id == id) {
            self.rows.push(Row::new(id, None));
        }
    }

    fn render(&mut self) -> Vec<u8> {
        if self.kind == Kind::Icons {
            self.rows.sort_by(|left, right| left.id.cmp(&right.id));
        }
        let mut bytes = Vec::new();
        for line in self
            .rows
            .iter()
            .map(|row| row.raw.as_bytes())
            .chain(self.opaque.iter().map(Vec::as_slice))
        {
            bytes.extend_from_slice(line);
            bytes.push(b'\n');
        }
        bytes
    }

    fn publish(mut self) -> Result<(), IconsError> {
        let bytes = self.render();
        if self.before.as_deref() == Some(&bytes) {
            return Ok(());
        }
        Ok(replace_checked(&self.path, self.before.as_deref(), &bytes)?)
    }
}

pub(crate) fn replace_checked(
    path: &Path,
    before: Option<&[u8]>,
    after: &[u8],
) -> Result<(), FileError> {
    atomic_fs::atomic_write_bytes_checked(path, after, || {
        if read_optional(path)?.as_deref() == before {
            Ok(())
        } else {
            Err(FileError::failed(
                "Workspace metadata changed before publication",
            ))
        }
    })
}

/// Destination keys changed by a folder move, used to undo only those rows.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct MovedFolderMetadata {
    pub icons: Vec<String>,
    pub favorites: Vec<String>,
}

impl MovedFolderMetadata {
    fn keys(&self, kind: Kind) -> &[String] {
        match kind {
            Kind::Icons => &self.icons,
            Kind::Favorites => &self.favorites,
        }
    }
}

/// A checked pair of sidecar updates prepared before moving a folder.
pub(crate) struct FolderRemap {
    _lock: Option<paths::TextWriteLock>,
    changes: Vec<SidecarChange>,
}

pub(crate) struct SidecarChange {
    pub relative: String,
    pub before: Vec<u8>,
    pub after: Vec<u8>,
    moved: Vec<String>,
    kind: Kind,
}

impl FolderRemap {
    pub fn prepare(root: &Path, from: &Path, to: &Path) -> Result<Self, IconsError> {
        Self::prepare_selected(root, from, to, None)
    }

    pub fn prepare_selected(
        root: &Path,
        from: &Path,
        to: &Path,
        selection: Option<&MovedFolderMetadata>,
    ) -> Result<Self, IconsError> {
        // Direct bundle callers can operate before a directory has been
        // initialized as a vault. There is no metadata to move in that case.
        if fs::symlink_metadata(root.join(".amby"))
            .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
        {
            return Ok(Self {
                _lock: None,
                changes: Vec::new(),
            });
        }
        let lock = paths::lock_text_write(root)?;
        migrate_under_lock(root)?;
        Ok(Self {
            _lock: Some(lock),
            changes: plan_remap_selected(root, from, to, selection)?,
        })
    }

    pub fn publish(&self, root: &Path) -> Result<MovedFolderMetadata, IconsError> {
        let mut moved = MovedFolderMetadata::default();
        for (index, change) in self.changes.iter().enumerate() {
            let path = root.join(&change.relative);
            if let Err(error) = replace_checked(&path, Some(&change.before), &change.after) {
                // Publication can return an error after its atomic rename.
                Self::restore(root, &self.changes[..=index]);
                return Err(error.into());
            }
            match change.kind {
                Kind::Icons => moved.icons.clone_from(&change.moved),
                Kind::Favorites => moved.favorites.clone_from(&change.moved),
            }
        }
        Ok(moved)
    }

    /// Undo stages the inverse sidecar changes before moving the folder back.
    pub fn reverse_with<E: From<IconsError>>(
        &self,
        root: &Path,
        relocate: impl FnOnce() -> Result<(), E>,
    ) -> Result<(), E> {
        self.publish(root)?;
        if let Err(error) = relocate() {
            Self::restore(root, &self.changes);
            return Err(error);
        }
        Ok(())
    }

    fn restore(root: &Path, changes: &[SidecarChange]) {
        for written in changes.iter().rev() {
            let path = root.join(&written.relative);
            if read_optional(&path).is_ok_and(|bytes| bytes.as_deref() == Some(&written.after)) {
                if let Err(rollback) = replace_checked(&path, Some(&written.after), &written.before)
                {
                    tracing::error!(event = "icons_favorites_remap_rollback_failed", %rollback);
                }
            }
        }
    }
}

pub(crate) fn plan_remap(
    root: &Path,
    from: &Path,
    to: &Path,
) -> Result<Vec<SidecarChange>, IconsError> {
    plan_remap_selected(root, from, to, None)
}

fn plan_remap_selected(
    root: &Path,
    from: &Path,
    to: &Path,
    selection: Option<&MovedFolderMetadata>,
) -> Result<Vec<SidecarChange>, IconsError> {
    if from == to {
        return Ok(Vec::new());
    }
    let from = folder_key(root, from)?;
    let to = folder_key(root, to)?;
    let mut changes = Vec::new();
    for kind in KINDS {
        let mut records = Records::read(root, kind)?;
        let ids: BTreeSet<_> = records.rows.iter().map(|row| row.id.clone()).collect();
        let selected =
            selection.map(|selection| selection.keys(kind).iter().collect::<BTreeSet<_>>());
        let mut moved = BTreeSet::new();
        for row in &mut records.rows {
            if selected.as_ref().is_some_and(|ids| !ids.contains(&row.id)) {
                continue;
            }
            let Some(suffix) = row
                .id
                .strip_prefix(&from)
                .filter(|suffix| suffix.is_empty() || suffix.starts_with('/'))
            else {
                continue;
            };
            let id = format!("{to}{suffix}");
            if ids.contains(&id) {
                return Err(IconsError::Taken);
            }
            row.replace(Kind::Favorites, &id)?;
            moved.insert(id);
        }
        if !moved.is_empty() {
            changes.push(SidecarChange {
                relative: format!(".amby/{}", kind.file()),
                after: records.render(),
                before: records.before.unwrap_or_default(),
                kind,
                moved: moved.into_iter().collect(),
            });
        }
    }
    Ok(changes)
}

pub(crate) fn migrate_under_lock(root: &Path) -> Result<(), IconsError> {
    let session = paths::confine_rel_no_symlinks(root, ".amby/session.json")?;
    if session.exists() {
        migration::run(root)?;
    }
    Ok(())
}
