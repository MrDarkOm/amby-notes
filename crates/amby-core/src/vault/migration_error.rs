//! Why an ID migration did not run, or stopped. The variants say what the caller can do about it;
//! the sentences are for the logs and name the file.

use crate::storage_error::{StorageError, StorageErrorCode};

#[derive(Debug)]
pub enum MigrationError {
    /// An earlier migration of this vault stopped half way. Carries the path of its journal.
    Unfinished(String),
    /// The journal cannot be read as one, or this version does not know its format.
    Journal(String),
    /// A path of the journal leads out of its place, or is not the kind of file it should be.
    UnsafePath(String),
    /// A note was edited since its backup or since the migration; it is not overwritten.
    NoteChanged(String),
    BackupMissing(String),
    /// The journal is rolled back or complete, so the asked action has nothing to do.
    NotRecoverable(String),
    /// The planned identity is not one, or the note has another.
    Identity(String),
    NotAVault(String),
    Io(std::io::Error),
    /// A path was refused, or a file was not read, locked or written.
    File(crate::file_error::FileError),
    /// The header of the note was not read or rewritten.
    Frontmatter(crate::frontmatter::YamlBindingError),
    /// The sentence of a shared helper.
    Helper(String),
}

impl std::fmt::Display for MigrationError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unfinished(journal) => write!(
                formatter,
                "An unfinished ID migration must be recovered first: {journal}"
            ),
            Self::Io(error) => write!(formatter, "{error}"),
            Self::File(error) => write!(formatter, "{error}"),
            Self::Frontmatter(error) => write!(formatter, "{error}"),
            Self::Journal(sentence)
            | Self::UnsafePath(sentence)
            | Self::NoteChanged(sentence)
            | Self::BackupMissing(sentence)
            | Self::NotRecoverable(sentence)
            | Self::Identity(sentence)
            | Self::NotAVault(sentence)
            | Self::Helper(sentence) => formatter.write_str(sentence),
        }
    }
}

impl From<crate::file_error::FileError> for MigrationError {
    fn from(error: crate::file_error::FileError) -> Self {
        Self::File(error)
    }
}

impl From<std::io::Error> for MigrationError {
    fn from(error: std::io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<crate::frontmatter::YamlBindingError> for MigrationError {
    fn from(error: crate::frontmatter::YamlBindingError) -> Self {
        Self::Frontmatter(error)
    }
}

impl From<String> for MigrationError {
    fn from(sentence: String) -> Self {
        Self::Helper(sentence)
    }
}

/// Opening a vault still reports a sentence.
impl From<MigrationError> for String {
    fn from(error: MigrationError) -> Self {
        error.to_string()
    }
}

impl From<MigrationError> for StorageError {
    fn from(error: MigrationError) -> Self {
        let code = match &error {
            MigrationError::Io(error) => return StorageError::from_io(error),
            MigrationError::File(error) => return error.clone().into(),
            MigrationError::Helper(sentence) => return sentence.as_str().into(),
            MigrationError::Unfinished(_) => StorageErrorCode::RecoveryRequired,
            MigrationError::UnsafePath(_) => StorageErrorCode::InvalidPath,
            _ => StorageErrorCode::Failed,
        };
        StorageError::new(code, error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_interface_gets_the_category_of_a_failed_migration() {
        let denied = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        for (error, code) in [
            (
                MigrationError::Unfinished("/v/.amby/migrations/a.json".into()),
                StorageErrorCode::RecoveryRequired,
            ),
            (
                MigrationError::UnsafePath("Migration source is outside vault".into()),
                StorageErrorCode::InvalidPath,
            ),
            // The name of the note decides nothing.
            (
                MigrationError::NoteChanged("Refusing: /v/Already exists.md".into()),
                StorageErrorCode::Failed,
            ),
            (
                MigrationError::Io(denied),
                StorageErrorCode::PermissionDenied,
            ),
        ] {
            assert_eq!(StorageError::from(error).code, code);
        }
    }
}
