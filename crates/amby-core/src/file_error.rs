//! Why a path was refused or a file was not read, locked or written. The kind decides what the
//! caller does; the sentence is for the logs and may name a file.

use crate::storage_error::{StorageError, StorageErrorCode};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FileErrorKind {
    /// The operating system refused.
    Io(std::io::ErrorKind),
    /// The path leads out of the vault, goes through a link or has a name that is not allowed.
    UnsafePath,
    /// Something is at the place already; it was not replaced.
    AlreadyExists,
    /// Anything else: a wrong use of a helper, an entry that is not a file.
    Failed,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FileError {
    pub kind: FileErrorKind,
    pub message: String,
}

impl FileError {
    pub fn new(kind: FileErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }

    pub fn unsafe_path(message: impl Into<String>) -> Self {
        Self::new(FileErrorKind::UnsafePath, message)
    }

    pub fn failed(message: impl Into<String>) -> Self {
        Self::new(FileErrorKind::Failed, message)
    }

    /// The same failure with its sentence put in context; the kind stays.
    pub fn context(mut self, prefix: impl std::fmt::Display) -> Self {
        self.message = format!("{prefix}: {}", self.message);
        self
    }
}

impl std::fmt::Display for FileError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for FileError {}

impl From<std::io::Error> for FileError {
    fn from(error: std::io::Error) -> Self {
        Self::new(FileErrorKind::Io(error.kind()), error.to_string())
    }
}

/// For the callers that still carry text.
impl From<FileError> for String {
    fn from(error: FileError) -> Self {
        error.message
    }
}

impl From<FileError> for StorageError {
    fn from(error: FileError) -> Self {
        use std::io::ErrorKind;
        let code = match error.kind {
            FileErrorKind::Io(ErrorKind::NotFound) => StorageErrorCode::NotFound,
            FileErrorKind::Io(ErrorKind::PermissionDenied) => StorageErrorCode::PermissionDenied,
            FileErrorKind::Io(ErrorKind::AlreadyExists) | FileErrorKind::AlreadyExists => {
                StorageErrorCode::AlreadyExists
            }
            FileErrorKind::UnsafePath => StorageErrorCode::InvalidPath,
            FileErrorKind::Io(_) | FileErrorKind::Failed => StorageErrorCode::Failed,
        };
        StorageError::new(code, error.message)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_kind_decides_the_code_and_not_the_words() {
        let denied = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        for (error, code) in [
            (
                FileError::from(denied).context("Vault not accessible (/Already exists)"),
                StorageErrorCode::PermissionDenied,
            ),
            (
                FileError::unsafe_path("Symbolic links are not allowed: x not found"),
                StorageErrorCode::InvalidPath,
            ),
            (
                FileError::failed("Note already exists"),
                StorageErrorCode::Failed,
            ),
        ] {
            assert_eq!(StorageError::from(error).code, code);
        }
    }

    #[test]
    fn a_path_out_of_the_vault_and_a_missing_vault_are_told_apart() {
        let vault = std::env::temp_dir();
        let outside = crate::paths::confine(&vault, &vault.join("../x.md")).unwrap_err();
        assert_eq!(outside.kind, FileErrorKind::UnsafePath);
        let missing = vault.join("amby-no-such-vault");
        let missing = crate::paths::confine(&missing, &missing.join("x.md")).unwrap_err();
        assert_eq!(
            missing.kind,
            FileErrorKind::Io(std::io::ErrorKind::NotFound)
        );
    }
}
