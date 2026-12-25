//! Why icons and favorites were not read or changed. The sentences are for the logs and may name a
//! file.

use crate::atomic_fs::AtomicCreateError;
use crate::file_error::FileError;
use crate::storage_error::{StorageError, StorageErrorCode};

#[derive(Debug)]
pub enum IconsError {
    /// A path was refused, or a file was not read, locked or written.
    File(FileError),
    /// A file of Amby is not what it should be. It is not overwritten.
    Damaged(String),
    /// The icon or the item it was asked for is not one Amby keeps.
    Refused(String),
    /// The folder moves to a place that has icons or favorites of its own.
    Taken,
}

impl IconsError {
    pub(super) fn damaged(sentence: &str) -> Self {
        Self::Damaged(sentence.into())
    }

    pub(super) fn refused(sentence: &str) -> Self {
        Self::Refused(sentence.into())
    }
}

impl std::fmt::Display for IconsError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::File(error) => write!(formatter, "{error}"),
            Self::Damaged(sentence) | Self::Refused(sentence) => formatter.write_str(sentence),
            Self::Taken => formatter
                .write_str("The destination already has workspace metadata for a moved folder"),
        }
    }
}

impl std::error::Error for IconsError {}

impl From<FileError> for IconsError {
    fn from(error: FileError) -> Self {
        Self::File(error)
    }
}

impl From<AtomicCreateError> for IconsError {
    fn from(error: AtomicCreateError) -> Self {
        match error {
            AtomicCreateError::AlreadyExists => Self::refused("The file exists already"),
            AtomicCreateError::Other(error) => Self::File(error),
        }
    }
}

impl From<serde_json::Error> for IconsError {
    fn from(error: serde_json::Error) -> Self {
        Self::Damaged(error.to_string())
    }
}

impl From<IconsError> for StorageError {
    fn from(error: IconsError) -> Self {
        match error {
            IconsError::File(error) => error.into(),
            other => StorageError::new(StorageErrorCode::Failed, other.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::icons_favorites::{load, set_icon};
    use std::fs;

    #[test]
    fn a_damaged_file_a_bad_icon_and_a_refused_path_are_told_apart() {
        let root = std::env::temp_dir().join(format!("amby-icons-{}", ulid::Ulid::generate()));
        fs::create_dir_all(root.join(".amby")).unwrap();
        let root = root.canonicalize().unwrap();
        let note = "01M4QNH4T7BJ3BNBMPAD63TZQ9";

        let refused = set_icon(&root, note, "data:text/plain;base64,eA==").unwrap_err();
        assert!(matches!(refused, IconsError::Refused(_)), "{refused}");
        // A full path of this system: `/name` alone is not one on Windows.
        let elsewhere = root.with_file_name("amby-not-in-the-vault");
        let outside = set_icon(&root, &format!("folder:{}", elsewhere.display()), "x").unwrap_err();
        assert_eq!(
            StorageError::from(outside).code,
            StorageErrorCode::InvalidPath
        );

        fs::remove_dir_all(root.join(".amby/migrations")).unwrap();
        fs::write(root.join(".amby/session.json"), "{broken").unwrap();
        let damaged = load(&root).err().unwrap();
        assert!(matches!(damaged, IconsError::Damaged(_)), "{damaged}");
        assert_eq!(StorageError::from(damaged).code, StorageErrorCode::Failed);
        assert_eq!(
            fs::read(root.join(".amby/session.json")).unwrap(),
            b"{broken"
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_denied_file_keeps_its_code() {
        let denied = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        let error = IconsError::from(FileError::from(denied).context("/vault/.amby/icons.jsonl"));
        assert_eq!(
            StorageError::from(error).code,
            StorageErrorCode::PermissionDenied
        );
    }
}
