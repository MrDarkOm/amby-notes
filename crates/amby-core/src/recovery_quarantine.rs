//! Collision-safe moves into a recovery `quarantine/` directory.
//!
//! Recovery evidence is never overwritten or deleted. Related paths (for
//! example a journal file and its backup directory) move under one shared
//! free suffix via [`crate::atomic_fs::rename_no_replace`].

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use crate::atomic_fs;

/// Suffixing scheme used when a destination name already exists in `quarantine/`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum SuffixStyle {
    /// `<stem><ext>`, `<stem>-2<ext>`, `<stem>-3<ext>`, ... up to `max_attempts`.
    DashFromTwo { max_attempts: u32 },
    /// `<stem><ext>`, `<stem>.1<ext>`, `<stem>.2<ext>`, ...
    DotFromOne,
}

/// Failure returned by [`move_into_quarantine_with_style`] so each caller can
/// keep its own error sentences, refusal codes, and logging.
#[derive(Debug)]
pub(crate) enum QuarantineError {
    MissingName,
    CreateDir(io::Error),
    ExhaustedNames,
    Rename(io::Error),
}

struct NameParts {
    stem: String,
    extension: String,
}

fn name_parts(path: &Path) -> Result<NameParts, QuarantineError> {
    let file_name = path.file_name().ok_or(QuarantineError::MissingName)?;
    // Use symlink_metadata so a symlink pointing to a directory keeps its own
    // filename extension and is never followed during quarantine naming.
    if fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_dir()) {
        return Ok(NameParts {
            stem: file_name.to_string_lossy().into_owned(),
            extension: String::new(),
        });
    }
    let name = Path::new(file_name);
    let stem = name
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_default();
    let extension = name
        .extension()
        .map(|extension| format!(".{}", extension.to_string_lossy()))
        .unwrap_or_default();
    Ok(NameParts { stem, extension })
}

fn candidate_name(parts: &NameParts, style: SuffixStyle, attempt: u32) -> String {
    if attempt == 0 {
        return format!("{}{}", parts.stem, parts.extension);
    }
    match style {
        SuffixStyle::DashFromTwo { .. } => {
            format!("{}-{}{}", parts.stem, attempt + 1, parts.extension)
        }
        SuffixStyle::DotFromOne => format!("{}.{attempt}{}", parts.stem, parts.extension),
    }
}

/// Moves one or more related recovery paths into `quarantine_dir` under a
/// single free suffix, creating `quarantine_dir` when missing.
///
/// Uses [`atomic_fs::rename_no_replace`] so existing quarantined evidence is
/// never overwritten and nothing is deleted. If a later item in a multi-item
/// move collides or fails, already-moved items from that attempt are moved back
/// before retrying or returning the error.
pub(crate) fn move_into_quarantine(
    quarantine_dir: &Path,
    items: &[&Path],
) -> Result<Vec<PathBuf>, QuarantineError> {
    move_into_quarantine_with_style(
        quarantine_dir,
        items,
        SuffixStyle::DashFromTwo {
            max_attempts: 10_000,
        },
    )
}

/// Same as [`move_into_quarantine`], with an explicit [`SuffixStyle`] so
/// callers with established quarantine naming keep their exact names.
pub(crate) fn move_into_quarantine_with_style(
    quarantine_dir: &Path,
    items: &[&Path],
    style: SuffixStyle,
) -> Result<Vec<PathBuf>, QuarantineError> {
    fs::create_dir_all(quarantine_dir).map_err(QuarantineError::CreateDir)?;
    if items.is_empty() {
        return Ok(Vec::new());
    }
    let parts = items
        .iter()
        .map(|item| name_parts(item))
        .collect::<Result<Vec<_>, _>>()?;

    let mut attempt = 0_u32;
    loop {
        if let SuffixStyle::DashFromTwo { max_attempts } = style {
            if attempt >= max_attempts {
                return Err(QuarantineError::ExhaustedNames);
            }
        }
        let targets: Vec<PathBuf> = parts
            .iter()
            .map(|part| quarantine_dir.join(candidate_name(part, style, attempt)))
            .collect();

        // Fast-forward past suffixes where any target already exists so a
        // multi-item batch keeps one shared suffix without unnecessary moves.
        if targets.iter().any(|target| target.exists()) {
            attempt = attempt
                .checked_add(1)
                .ok_or(QuarantineError::ExhaustedNames)?;
            continue;
        }

        let mut moved: Vec<(&Path, &Path)> = Vec::with_capacity(items.len());
        let mut collided = false;
        for (source, target) in items.iter().zip(targets.iter()) {
            match atomic_fs::rename_no_replace(source, target) {
                Ok(()) => moved.push((*source, target.as_path())),
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                    for (orig, dest) in moved.into_iter().rev() {
                        let _ = atomic_fs::rename_no_replace(dest, orig);
                    }
                    collided = true;
                    break;
                }
                Err(error) => {
                    for (orig, dest) in moved.into_iter().rev() {
                        let _ = atomic_fs::rename_no_replace(dest, orig);
                    }
                    return Err(QuarantineError::Rename(error));
                }
            }
        }
        if collided {
            attempt = attempt
                .checked_add(1)
                .ok_or(QuarantineError::ExhaustedNames)?;
            continue;
        }
        return Ok(targets);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "amby-quarantine-{label}-{}",
            ulid::Ulid::generate()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn single_file_dash_suffixes_never_overwrite() {
        let root = temp_dir("dash");
        let quarantine = root.join("quarantine");
        for label in ["first", "second", "third"] {
            let file = root.join("item.json");
            fs::write(&file, label).unwrap();
            let targets = move_into_quarantine(&quarantine, &[&file]).unwrap();
            assert_eq!(targets.len(), 1);
            assert!(!file.exists());
        }
        assert_eq!(
            fs::read_to_string(quarantine.join("item.json")).unwrap(),
            "first"
        );
        assert_eq!(
            fs::read_to_string(quarantine.join("item-2.json")).unwrap(),
            "second"
        );
        assert_eq!(
            fs::read_to_string(quarantine.join("item-3.json")).unwrap(),
            "third"
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn directory_with_dot_in_name_keeps_full_name_before_suffix() {
        let root = temp_dir("dir-dot");
        let quarantine = root.join("quarantine");
        for label in ["first", "second"] {
            let dir = root.join("op.v1");
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("0.bin"), label).unwrap();
            move_into_quarantine(&quarantine, &[&dir]).unwrap();
        }
        assert_eq!(
            fs::read_to_string(quarantine.join("op.v1").join("0.bin")).unwrap(),
            "first"
        );
        assert_eq!(
            fs::read_to_string(quarantine.join("op.v1-2").join("0.bin")).unwrap(),
            "second"
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn multi_item_move_shares_one_free_suffix() {
        let root = temp_dir("multi");
        let quarantine = root.join("quarantine");
        // Occupy only the journal file at attempt 0 and only the directory at attempt 1.
        fs::create_dir_all(&quarantine).unwrap();
        fs::write(quarantine.join("batch.json"), "taken-0").unwrap();
        fs::create_dir_all(quarantine.join("batch.1")).unwrap();

        let dir = root.join("batch");
        let journal = root.join("batch.json");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("0.bin"), "backup-2").unwrap();
        fs::write(&journal, "journal-2").unwrap();

        let targets = move_into_quarantine_with_style(
            &quarantine,
            &[&dir, &journal],
            SuffixStyle::DotFromOne,
        )
        .unwrap();
        assert_eq!(
            targets,
            vec![quarantine.join("batch.2"), quarantine.join("batch.2.json")]
        );
        assert_eq!(
            fs::read_to_string(quarantine.join("batch.2").join("0.bin")).unwrap(),
            "backup-2"
        );
        assert_eq!(
            fs::read_to_string(quarantine.join("batch.2.json")).unwrap(),
            "journal-2"
        );
        let _ = fs::remove_dir_all(root);
    }
}
