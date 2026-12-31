//! Why an operation on the archive did not happen. The interface gets a code (`StorageError`); the
//! `Display` text is for the logs and for the callers that still carry text.
use std::fmt;

use crate::recycle_bin::TrashError;
use crate::storage_error::{StorageError, StorageErrorCode};

#[derive(Debug)]
pub enum ArchiveError {
    InvalidId,
    EntryNotFound,
    NothingBelow,
    RecordNotObject,
    RecordWithoutPath,
    RecordWithoutTime,
    NoRelativePath,
    VaultItself,
    ServiceFiles,
    NoParent,
    NoName,
    LeftArchive,
    NoRestoreParent,
    NoPlaceToReturn,
    /// The rules of the trash, which the archive shares for what may be removed at all.
    Trash(TrashError),
    Io(std::io::Error),
    /// A path was refused, or a file was not read, locked or written.
    File(crate::file_error::FileError),
    Json(serde_json::Error),
    /// The system trash did not take the item. It stays in the archive.
    TrashUnavailable(String),
    /// The path guards and the atomic writes still report a sentence.
    Helper(String),
}

impl fmt::Display for ArchiveError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let sentence = match self {
            Self::InvalidId => "Invalid archive identifier",
            Self::EntryNotFound => "Archive entry not found",
            Self::NothingBelow => "An archived file has nothing below it",
            Self::RecordNotObject => "An archive record is not an object",
            Self::RecordWithoutPath => "An archive record has no `path`",
            Self::RecordWithoutTime => "An archive record has no `archivedAtMs`",
            Self::NoRelativePath => "Cannot determine the vault-relative archive path",
            Self::VaultItself => "The vault itself cannot be archived",
            Self::ServiceFiles => "Service files cannot be archived",
            Self::NoParent => "Archive target has no parent",
            Self::NoName => "Archive target has no name",
            Self::LeftArchive => "Archive target left the archive",
            Self::NoRestoreParent => "Restore target has no parent",
            Self::NoPlaceToReturn => "The archived item has no place to return to",
            Self::Trash(error) => return error.fmt(f),
            Self::Io(error) => return error.fmt(f),
            Self::File(error) => return error.fmt(f),
            Self::Json(error) => return error.fmt(f),
            Self::TrashUnavailable(sentence) | Self::Helper(sentence) => sentence,
        };
        f.write_str(sentence)
    }
}

impl std::error::Error for ArchiveError {}

impl From<TrashError> for ArchiveError {
    fn from(error: TrashError) -> Self {
        Self::Trash(error)
    }
}

impl From<crate::file_error::FileError> for ArchiveError {
    fn from(error: crate::file_error::FileError) -> Self {
        Self::File(error)
    }
}

impl From<std::io::Error> for ArchiveError {
    fn from(error: std::io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<serde_json::Error> for ArchiveError {
    fn from(error: serde_json::Error) -> Self {
        Self::Json(error)
    }
}

impl From<String> for ArchiveError {
    fn from(sentence: String) -> Self {
        Self::Helper(sentence)
    }
}

impl From<ArchiveError> for StorageError {
    fn from(error: ArchiveError) -> Self {
        let code = match error {
            ArchiveError::Trash(error) => return error.into(),
            ArchiveError::Io(error) => return StorageError::from_io(&error),
            ArchiveError::File(error) => return error.into(),
            ArchiveError::Helper(sentence) => return sentence.into(),
            ArchiveError::EntryNotFound => StorageErrorCode::NotFound,
            ArchiveError::InvalidId | ArchiveError::LeftArchive => StorageErrorCode::InvalidPath,
            ArchiveError::TrashUnavailable(_) => StorageErrorCode::TrashUnavailable,
            _ => StorageErrorCode::Failed,
        };
        StorageError::new(code, error.to_string())
    }
}

/// For the callers that still carry text.
impl From<ArchiveError> for String {
    fn from(error: ArchiveError) -> Self {
        error.to_string()
    }
}
