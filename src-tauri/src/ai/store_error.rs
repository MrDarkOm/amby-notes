//! Why a conversation or a consent of the vault was not read or written.

use crate::storage_error::{StorageError, StorageErrorCode};

#[derive(Debug)]
pub enum AiStoreError {
    /// Not an identifier of a chat, so it is not turned into a path.
    InvalidId,
    /// A link or a file stands where a folder of the AI data belongs.
    UnsafeDirectory,
    /// Not a regular file, larger than the limit, or (a consent) not readable as one.
    Unavailable,
    TooLarge,
    /// Written by another version of Amby.
    UnsupportedVersion,
    AlreadyExists,
    /// The file is not the one the caller read: another program or device wrote it.
    ChangedExternally,
    /// Damaged, or with fields this version does not know: never rewritten.
    ReadOnly,
    /// Another vault, or none, is open by now.
    VaultChanged,
    Io(std::io::Error),
    /// A path was refused, or a file was not read, locked or written.
    File(amby_core::file_error::FileError),
    Json(serde_json::Error),
    /// The sentence of a shared helper (path guard, atomic write, provider address).
    Helper(String),
}

impl std::fmt::Display for AiStoreError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(match self {
            Self::InvalidId => "Invalid chat identifier",
            Self::UnsafeDirectory => "Unsafe AI storage directory",
            Self::Unavailable => "AI file unavailable",
            Self::TooLarge => "Chat exceeds size limit",
            Self::UnsupportedVersion => "Unsupported version of an AI file",
            Self::AlreadyExists => "Chat already exists",
            Self::ChangedExternally => "Chat changed externally",
            Self::ReadOnly => "Chat is read-only",
            Self::VaultChanged => "Vault changed",
            Self::Io(error) => return write!(formatter, "{error}"),
            Self::File(error) => return write!(formatter, "{error}"),
            Self::Json(error) => return write!(formatter, "{error}"),
            Self::Helper(sentence) => sentence,
        })
    }
}

impl From<std::io::Error> for AiStoreError {
    fn from(error: std::io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<serde_json::Error> for AiStoreError {
    fn from(error: serde_json::Error) -> Self {
        Self::Json(error)
    }
}

impl From<amby_core::file_error::FileError> for AiStoreError {
    fn from(error: amby_core::file_error::FileError) -> Self {
        Self::File(error)
    }
}

impl From<String> for AiStoreError {
    fn from(sentence: String) -> Self {
        Self::Helper(sentence)
    }
}

impl From<AiStoreError> for StorageError {
    fn from(error: AiStoreError) -> Self {
        let code = match &error {
            AiStoreError::Io(error) => return StorageError::from_io(error),
            AiStoreError::File(error) => return error.clone().into(),
            AiStoreError::Helper(sentence) => return sentence.as_str().into(),
            AiStoreError::InvalidId | AiStoreError::UnsafeDirectory => {
                StorageErrorCode::InvalidPath
            }
            AiStoreError::AlreadyExists => StorageErrorCode::AlreadyExists,
            _ => StorageErrorCode::Failed,
        };
        StorageError::new(code, error.to_string())
    }
}
