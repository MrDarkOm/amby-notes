//! Why the note index did not answer or was not updated. The variants say what the caller can do
//! about it; the sentences are for the logs and may name a file.

use crate::atomic_fs::ReplaceError;
use crate::file_error::FileError;
use crate::history_error::HistoryError;
use crate::property_groups::PropertyError;
use crate::storage_error::{StorageError, StorageErrorCode};

#[derive(Debug)]
pub enum IndexError {
    /// SQLite refused. The index can be rebuilt from the notes.
    Sqlite(rusqlite::Error),
    Io(std::io::Error),
    /// No note with this identity is in the index. Carries the identity.
    NoteNotFound(String),
    /// The identity of a note is missing, invalid or belongs to two notes; nothing was written.
    Identity(&'static str),
    /// A note has no `amby-id` and this load may not write one.
    NeedsIdentity,
    /// The vault could not be walked, or is not a folder.
    Unscannable(String),
    /// Another program wrote the note between reading and writing it.
    NoteChanged(String),
    /// A path was refused, or a file was not read, locked or written.
    File(FileError),
    /// The version of a note was not kept, so the note was not written.
    History(HistoryError),
    Properties(PropertyError),
    /// The header of the note was not read or rewritten.
    Frontmatter(crate::frontmatter::YamlBindingError),
    /// The sentence of a shared helper.
    Helper(String),
}

impl std::fmt::Display for IndexError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::File(error) => write!(formatter, "{error}"),
            Self::Frontmatter(error) => write!(formatter, "{error}"),
            Self::History(error) => write!(formatter, "{error}"),
            Self::Properties(error) => write!(formatter, "{error}"),
            Self::Sqlite(error) => write!(formatter, "{error}"),
            Self::Io(error) => write!(formatter, "{error}"),
            Self::NoteNotFound(id) => write!(formatter, "Note not found: {id}"),
            Self::Identity(sentence) => formatter.write_str(sentence),
            Self::NeedsIdentity => formatter.write_str("a note needs an identity written"),
            Self::Unscannable(sentence) | Self::NoteChanged(sentence) | Self::Helper(sentence) => {
                formatter.write_str(sentence)
            }
        }
    }
}

impl From<rusqlite::Error> for IndexError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Sqlite(error)
    }
}

impl From<std::io::Error> for IndexError {
    fn from(error: std::io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<FileError> for IndexError {
    fn from(error: FileError) -> Self {
        Self::File(error)
    }
}

impl From<HistoryError> for IndexError {
    fn from(error: HistoryError) -> Self {
        Self::History(error)
    }
}

impl From<PropertyError> for IndexError {
    fn from(error: PropertyError) -> Self {
        Self::Properties(error)
    }
}

impl From<crate::frontmatter::YamlBindingError> for IndexError {
    fn from(error: crate::frontmatter::YamlBindingError) -> Self {
        Self::Frontmatter(error)
    }
}

impl From<String> for IndexError {
    fn from(sentence: String) -> Self {
        Self::Helper(sentence)
    }
}

/// Helpers whose failure is told in their own words.
macro_rules! from_helper {
    ($($error:ty),+ $(,)?) => {$(
        impl From<$error> for IndexError {
            fn from(error: $error) -> Self {
                Self::Helper(error.to_string())
            }
        }
    )+};
}

from_helper!(
    std::path::StripPrefixError,
    std::string::FromUtf8Error,
    serde_json::Error,
    crate::vault::MigrationError,
);

impl From<walkdir::Error> for IndexError {
    fn from(error: walkdir::Error) -> Self {
        Self::Unscannable(error.to_string())
    }
}

impl From<ReplaceError> for IndexError {
    fn from(error: ReplaceError) -> Self {
        match error {
            ReplaceError::Changed => Self::NoteChanged(error.to_string()),
            ReplaceError::Failed(error) => Self::File(error),
        }
    }
}

/// For the callers that still carry text.
impl From<IndexError> for String {
    fn from(error: IndexError) -> Self {
        error.to_string()
    }
}

impl From<IndexError> for StorageError {
    fn from(error: IndexError) -> Self {
        let code = match error {
            IndexError::File(error) => return error.into(),
            IndexError::History(error) => return error.into(),
            IndexError::Properties(error) => return error.into(),
            IndexError::Io(error) => return StorageError::from_io(&error),
            IndexError::Helper(sentence) => return sentence.into(),
            IndexError::NoteNotFound(_) => StorageErrorCode::NotFound,
            IndexError::NeedsIdentity => StorageErrorCode::VaultNeedsIds,
            _ => StorageErrorCode::Failed,
        };
        StorageError::new(code, error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_interface_gets_the_category_of_an_index_failure() {
        for (error, code) in [
            (
                IndexError::NoteNotFound("01A".into()),
                StorageErrorCode::NotFound,
            ),
            (IndexError::NeedsIdentity, StorageErrorCode::VaultNeedsIds),
            // The name of the note decides nothing.
            (
                IndexError::NoteChanged("Already exists: x.md".into()),
                StorageErrorCode::Failed,
            ),
            (
                IndexError::Helper("vaultBusy".into()),
                StorageErrorCode::VaultBusy,
            ),
            (
                IndexError::Sqlite(rusqlite::Error::QueryReturnedNoRows),
                StorageErrorCode::Failed,
            ),
        ] {
            assert_eq!(StorageError::from(error).code, code);
        }
    }
}
