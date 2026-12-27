//! Why a version of a note was not kept, read or put back. The sentences are for the logs and may
//! name a file.

use crate::file_error::FileError;
use crate::storage_error::{StorageError, StorageErrorCode};

#[derive(Debug)]
pub enum HistoryError {
    Io(std::io::Error),
    /// A path was refused, or a file was not read, locked or written.
    File(FileError),
    /// The list of versions, a journal of it or the bytes of a version cannot be trusted, or a
    /// newer Amby wrote them. Nothing is overwritten.
    Damaged(String),
    /// There is no such version, or it belongs to another note.
    VersionNotFound(&'static str),
    /// A write failed and what it left could not be cleaned up; the journal does it later.
    Unfinished(String),
    /// The caller asked for what the history does not do.
    Refused(String),
    /// Another program saved the file while a version was being put back over it.
    Changed,
}

impl std::fmt::Display for HistoryError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Io(error) => write!(formatter, "{error}"),
            Self::File(error) => write!(formatter, "{error}"),
            Self::VersionNotFound(sentence) => formatter.write_str(sentence),
            Self::Damaged(sentence) | Self::Unfinished(sentence) | Self::Refused(sentence) => {
                formatter.write_str(sentence)
            }
            Self::Changed => formatter.write_str("The file changed meanwhile; nothing was written"),
        }
    }
}

impl std::error::Error for HistoryError {}

impl From<std::io::Error> for HistoryError {
    fn from(error: std::io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<FileError> for HistoryError {
    fn from(error: FileError) -> Self {
        Self::File(error)
    }
}

/// Only Amby's own lists and journals are written as JSON here, and that does not fail.
impl From<serde_json::Error> for HistoryError {
    fn from(error: serde_json::Error) -> Self {
        Self::Refused(error.to_string())
    }
}

/// For the callers that still carry text.
impl From<HistoryError> for String {
    fn from(error: HistoryError) -> Self {
        error.to_string()
    }
}

impl From<HistoryError> for StorageError {
    fn from(error: HistoryError) -> Self {
        let code = match error {
            HistoryError::Io(error) => return StorageError::from_io(&error),
            HistoryError::File(error) => return error.into(),
            HistoryError::VersionNotFound(_) => StorageErrorCode::NotFound,
            HistoryError::Changed => StorageErrorCode::RevisionConflict,
            HistoryError::Damaged(_) | HistoryError::Unfinished(_) | HistoryError::Refused(_) => {
                StorageErrorCode::Failed
            }
        };
        StorageError::new(code, error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history;
    use ulid::Ulid;

    #[test]
    fn a_missing_version_a_damaged_list_and_a_denied_file_are_told_apart() {
        let vault = std::env::temp_dir().join(format!("amby-history-error-{}", Ulid::generate()));
        std::fs::create_dir_all(vault.join(".amby/history")).unwrap();
        let id = Ulid::generate().to_string();
        for id in [id.as_str(), "not-an-id"] {
            let missing = history::read_snapshot_text(&vault, id).unwrap_err();
            assert_eq!(StorageError::from(missing).code, StorageErrorCode::NotFound);
        }
        let manifest = vault.join(".amby/history/manifest.json");
        std::fs::write(&manifest, "{broken").unwrap();
        let damaged = history::read_snapshot_text(&vault, &id).unwrap_err();
        assert!(matches!(damaged, HistoryError::Damaged(_)));
        assert_eq!(StorageError::from(damaged).code, StorageErrorCode::Failed);
        assert_eq!(std::fs::read(&manifest).unwrap(), b"{broken");
        let denied = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        assert_eq!(
            StorageError::from(HistoryError::from(denied)).code,
            StorageErrorCode::PermissionDenied
        );
        std::fs::remove_dir_all(vault).unwrap();
    }
}
