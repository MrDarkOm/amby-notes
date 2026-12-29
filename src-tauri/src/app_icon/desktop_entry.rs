//! The Linux launcher override: the user's `.desktop` entry and its icon files.

use std::fs;
use std::path::{Path, PathBuf};

use amby_core::atomic_fs::atomic_write_bytes;
use sha2::{Digest, Sha256};

use super::{cleanup_prefixed_files, AppIconPersistenceStatus};

const CANDIDATE_NAMES: [&str; 3] = ["amby-notes.desktop", "amby.desktop", "Amby.desktop"];
const ICON_PREFIX: &str = "amby-notes-icon-";

fn icons_dir(data_home: &Path) -> PathBuf {
    data_home.join("icons/hicolor/512x512/apps")
}

/// Kept inside the entry, so that the original and our icon change in one atomic write.
/// Holds the user's whole `Icon` line, or nothing when there was none.
const ORIGINAL_KEY: &str = "X-Amby-Original-Icon";
/// Marks an override we created from a system entry: the hash of that entry.
const CREATED_KEY: &str = "X-Amby-Created-From";
const MAIN_GROUP: &str = "[Desktop Entry]";
const PACKAGED_ICON_LINE: &str = "Icon=amby-notes";

pub(super) fn apply(
    data_home: &Path,
    system_dirs: &[PathBuf],
    icon_stem: &str,
    png_bytes: &[u8],
) -> AppIconPersistenceStatus {
    let apps_icons_dir = icons_dir(data_home);
    let apps_dir = data_home.join("applications");
    let source_desktop = CANDIDATE_NAMES.iter().find_map(|name| {
        std::iter::once(&apps_dir)
            .chain(system_dirs)
            .map(|dir| dir.join(name))
            .find(|p| p.is_file())
            .map(|path| (name, path))
    });

    let icon_file = format!("{icon_stem}.png");
    if atomic_write_bytes(&apps_icons_dir.join(&icon_file), png_bytes).is_err() {
        return AppIconPersistenceStatus::PermissionDenied;
    }

    // The previous icon goes only once no launcher is waiting to be moved off it.
    let status = match source_desktop {
        None => AppIconPersistenceStatus::RuntimeOnly,
        Some((name, source_path)) => {
            let Ok(content) = fs::read_to_string(&source_path) else {
                return AppIconPersistenceStatus::PermissionDenied;
            };
            let target = apps_dir.join(name);
            let original = if source_path == target {
                restore(&content, system_entry(system_dirs, name).as_deref())
            } else {
                Restored {
                    created_from: Some(hash(&content)),
                    content,
                }
            };
            match with_icon(&original, icon_stem) {
                None => AppIconPersistenceStatus::RuntimeOnly,
                Some(updated) => {
                    if atomic_write_bytes(&target, updated.as_bytes()).is_err() {
                        return AppIconPersistenceStatus::PermissionDenied;
                    }
                    AppIconPersistenceStatus::Applied
                }
            }
        }
    };
    cleanup_prefixed_files(&apps_icons_dir, ICON_PREFIX, ".png", Some(&icon_file));
    status
}

pub(super) struct ResetOutcome {
    pub(super) status: AppIconPersistenceStatus,
    pub(super) desktop_changed: bool,
    pub(super) icons_changed: bool,
}

#[cfg(test)]
pub(super) fn reset(data_home: &Path, system_dirs: &[PathBuf]) -> AppIconPersistenceStatus {
    reset_with_changes(data_home, system_dirs).status
}

pub(super) fn reset_with_changes(data_home: &Path, system_dirs: &[PathBuf]) -> ResetOutcome {
    let mut failed = false;
    let mut desktop_changed = false;
    for name in CANDIDATE_NAMES {
        let path = data_home.join("applications").join(name);
        if !path.is_file() {
            continue;
        }
        let Ok(content) = fs::read_to_string(&path) else {
            failed = true;
            continue;
        };
        let restored = restore(&content, system_entry(system_dirs, name).as_deref());
        // An override of ours that the user never edited goes away, so that the system
        // entry, including its later updates, applies again.
        let written = if restored.created_from.as_deref() == Some(&hash(&restored.content)) {
            let removed = fs::remove_file(&path).is_ok();
            desktop_changed |= removed;
            removed
        } else if restored.content == content {
            true
        } else {
            let updated = atomic_write_bytes(&path, restored.content.as_bytes()).is_ok();
            desktop_changed |= updated;
            updated
        };
        failed |= !written;
    }
    if failed {
        // A launcher may still name our icon file, so it stays.
        return ResetOutcome {
            status: AppIconPersistenceStatus::PermissionDenied,
            desktop_changed: false,
            icons_changed: false,
        };
    }
    let icons_changed = cleanup_prefixed_files(&icons_dir(data_home), ICON_PREFIX, ".png", None);
    ResetOutcome {
        status: AppIconPersistenceStatus::Applied,
        desktop_changed,
        icons_changed,
    }
}

struct Restored {
    content: String,
    created_from: Option<String>,
}

fn system_entry(system_dirs: &[PathBuf], name: &str) -> Option<String> {
    system_dirs
        .iter()
        .find_map(|dir| fs::read_to_string(dir.join(name)).ok())
}

fn hash(content: &str) -> String {
    hex::encode(Sha256::digest(content.as_bytes()))
}

fn value_of<'a>(line: &'a str, key: &str) -> Option<&'a str> {
    let rest = line.strip_prefix(key)?.trim_start();
    rest.strip_prefix('=').map(str::trim)
}

fn without_ending(line: &str) -> &str {
    line.trim_end_matches(['\r', '\n'])
}

fn ending(line: &str) -> &str {
    &line[without_ending(line).len()..]
}

fn icon_line<'a>(content: &'a str, group: &str) -> Option<&'a str> {
    let mut current = "";
    content.lines().find(|line| {
        if line.starts_with('[') {
            current = line.trim_end();
        }
        current == group && value_of(line, "Icon").is_some()
    })
}

/// The entry as it was before our changes, keeping every other edit and the line endings.
/// An `Icon` the user set after us stays.
fn restore(content: &str, system: Option<&str>) -> Restored {
    let marker = |key: &str| content.lines().find_map(|line| value_of(line, key));
    let original = marker(ORIGINAL_KEY);
    let mut created_from = marker(CREATED_KEY).map(str::to_string);
    let mut legacy = false;
    let mut group = "";
    let mut out = String::with_capacity(content.len());

    for line in content.split_inclusive('\n') {
        let body = without_ending(line);
        if body.starts_with('[') {
            group = body.trim_end();
        }
        if value_of(body, ORIGINAL_KEY).is_some() || value_of(body, CREATED_KEY).is_some() {
            continue;
        }
        if !value_of(body, "Icon").is_some_and(|icon| icon.starts_with(ICON_PREFIX)) {
            out.push_str(line);
            continue;
        }
        let system_line = system.and_then(|text| icon_line(text, group));
        let replacement = if group != MAIN_GROUP {
            // Earlier versions could write our icon into a desktop action.
            system_line
        } else if let Some(original) = original {
            Some(original).filter(|line| !line.is_empty())
        } else {
            legacy = true;
            Some(system_line.unwrap_or(PACKAGED_ICON_LINE))
        };
        if let Some(replacement) = replacement {
            out.push_str(replacement);
            out.push_str(ending(line));
        }
    }

    // Earlier versions left no mark on a copy of the system entry.
    if legacy && system.is_some_and(|text| text.lines().eq(out.lines())) {
        created_from = Some(hash(&out));
    }
    Restored {
        content: out,
        created_from,
    }
}

/// Puts our icon and the record of the original into the main group. `None` when there is none.
fn with_icon(original: &Restored, icon_stem: &str) -> Option<String> {
    let lines: Vec<&str> = original.content.split_inclusive('\n').collect();
    let header = lines
        .iter()
        .position(|line| line.trim_end() == MAIN_GROUP)?;
    let previous = icon_line(&original.content, MAIN_GROUP);
    let eol = match ending(lines[header]) {
        "" => "\n",
        eol => eol,
    };

    let mut out = String::new();
    let mut group = "";
    for (index, line) in lines.iter().enumerate() {
        if line.starts_with('[') {
            group = line.trim_end();
        }
        if group == MAIN_GROUP && value_of(line, "Icon").is_some() {
            out.push_str(&format!("Icon={icon_stem}{}", ending(line)));
            continue;
        }
        out.push_str(line);
        if index != header {
            continue;
        }
        if ending(line).is_empty() {
            out.push_str(eol);
        }
        if previous.is_none() {
            out.push_str(&format!("Icon={icon_stem}{eol}"));
        }
        let previous = previous.unwrap_or_default();
        out.push_str(&format!("{ORIGINAL_KEY}={previous}{eol}"));
        if let Some(created_from) = &original.created_from {
            out.push_str(&format!("{CREATED_KEY}={created_from}{eol}"));
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests;
