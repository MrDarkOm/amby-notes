//! Why an operation on the trash did not happen. The `Display` text is what crosses IPC, where
//! `storage_error` classifies it, so a change of wording is a change of contract.
use crate::storage_error::{StorageError, StorageErrorCode};
use std::fmt;
use std::path::PathBuf;

#[derive(Debug)]
pub enum TrashError {
    NotAFile,
    OutsideVault,
    VaultItself,
    ServiceFiles,
    SymbolicLink,
    #[cfg(any(test, feature = "test-support"))]
    NoRelativePath,
    #[cfg(any(test, feature = "test-support"))]
    NoName,
    InvalidId,
    InvalidManifest,
    ManifestTooLarge,
    NotFound,
    Occupied(PathBuf),
    NoParent,
    UnsafePreviewPath,
    /// The system trash did not take the item. Nothing was deleted.
    SystemRefused(String),
    Io(std::io::Error),
    /// A path was refused, or a file was not read, locked or written.
    File(crate::file_error::FileError),
    Json(serde_json::Error),
    #[cfg(any(test, feature = "test-support"))]
    Clock(std::time::SystemTimeError),
    /// The path guards, the atomic writes and the bundle helpers still report a sentence.
    Helper(String),
}

impl fmt::Display for TrashError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let sentence = match self {
            Self::NotAFile => "Exact deletion requires a file",
            Self::OutsideVault => "Cannot trash a path outside the vault",
            Self::VaultItself => "The vault itself cannot be deleted",
            Self::ServiceFiles => "Service files cannot be deleted",
            Self::SymbolicLink => {
                "Refusing to permanently delete a symbolic link: it would remove its target. \
                 Delete the link itself in the file manager."
            }
            #[cfg(any(test, feature = "test-support"))]
            Self::NoRelativePath => "Cannot determine the vault-relative trash path",
            #[cfg(any(test, feature = "test-support"))]
            Self::NoName => "Trash target has no name",
            Self::InvalidId => "Invalid trash identifier",
            Self::InvalidManifest => "Invalid trash manifest",
            Self::ManifestTooLarge => "Trash manifest is too large",
            Self::NotFound => "Trash entry not found",
            Self::NoParent => "Restore target has no parent",
            Self::UnsafePreviewPath => "Unsafe archive preview path",
            Self::Occupied(destination) => {
                return write!(
                    f,
                    "Cannot restore because the original path is occupied: {}",
                    destination.display()
                );
            }
            Self::Io(error) => return error.fmt(f),
            Self::File(error) => return error.fmt(f),
            Self::Json(error) => return error.fmt(f),
            #[cfg(any(test, feature = "test-support"))]
            Self::Clock(error) => return error.fmt(f),
            Self::SystemRefused(sentence) | Self::Helper(sentence) => sentence,
        };
        f.write_str(sentence)
    }
}

impl std::error::Error for TrashError {}

impl From<crate::file_error::FileError> for TrashError {
    fn from(error: crate::file_error::FileError) -> Self {
        Self::File(error)
    }
}

impl From<std::io::Error> for TrashError {
    fn from(error: std::io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<serde_json::Error> for TrashError {
    fn from(error: serde_json::Error) -> Self {
        Self::Json(error)
    }
}

#[cfg(any(test, feature = "test-support"))]
impl From<std::time::SystemTimeError> for TrashError {
    fn from(error: std::time::SystemTimeError) -> Self {
        Self::Clock(error)
    }
}

impl From<String> for TrashError {
    fn from(sentence: String) -> Self {
        Self::Helper(sentence)
    }
}

impl From<TrashError> for StorageError {
    fn from(error: TrashError) -> Self {
        let code = match error {
            TrashError::Io(error) => return StorageError::from_io(&error),
            TrashError::File(error) => return error.into(),
            TrashError::Helper(sentence) => return sentence.into(),
            TrashError::NotFound => StorageErrorCode::NotFound,
            TrashError::SystemRefused(_) => StorageErrorCode::TrashUnavailable,
            TrashError::Occupied(_) => StorageErrorCode::AlreadyExists,
            TrashError::OutsideVault => StorageErrorCode::InvalidPath,
            _ => StorageErrorCode::Failed,
        };
        StorageError::new(code, error.to_string())
    }
}

/// For the callers that still carry text.
impl From<TrashError> for String {
    fn from(error: TrashError) -> Self {
        error.to_string()
    }
}
