//! Why a draft or a file left by a crash was not kept, read, restored or removed. The sentences are
//! for the logs and may name a file.

use crate::file_error::FileError;
use crate::storage_error::{StorageError, StorageErrorCode};

#[derive(Debug)]
pub enum RecoveryError {
    /// A path was refused, or a file was not read, moved, copied or written.
    File(FileError),
    /// The file is not a draft this build of Amby can trust. It stays on the disk.
    Damaged(String),
    /// The draft is over the limit of one entry.
    TooLarge,
    /// The identifier is not one Amby gave.
    InvalidId,
    /// Nothing is kept under this identifier.
    NotFound,
    Refused(&'static str),
}

impl std::fmt::Display for RecoveryError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::File(error) => write!(formatter, "{error}"),
            Self::Damaged(sentence) => formatter.write_str(sentence),
            Self::TooLarge => write!(
                formatter,
                "Recovery draft exceeds maximum allowed size of {} bytes",
                crate::recovery::MAX_ENTRY_SIZE_BYTES
            ),
            Self::InvalidId => formatter.write_str("Invalid recovery id"),
            Self::NotFound => formatter.write_str("Recovered file not found"),
            Self::Refused(sentence) => formatter.write_str(sentence),
        }
    }
}

impl std::error::Error for RecoveryError {}

impl From<FileError> for RecoveryError {
    fn from(error: FileError) -> Self {
        Self::File(error)
    }
}

impl From<std::io::Error> for RecoveryError {
    fn from(error: std::io::Error) -> Self {
        Self::File(error.into())
    }
}

impl From<serde_json::Error> for RecoveryError {
    fn from(error: serde_json::Error) -> Self {
        Self::Damaged(error.to_string())
    }
}

impl From<RecoveryError> for StorageError {
    fn from(error: RecoveryError) -> Self {
        let code = match error {
            RecoveryError::File(error) => return error.into(),
            RecoveryError::NotFound => StorageErrorCode::NotFound,
            RecoveryError::InvalidId => StorageErrorCode::InvalidPath,
            RecoveryError::Damaged(_) | RecoveryError::TooLarge | RecoveryError::Refused(_) => {
                StorageErrorCode::Failed
            }
        };
        StorageError::new(code, error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::recovery::{save_recovery, MAX_ENTRY_SIZE_BYTES};
    use crate::staging_recovery::{delete_recovered_staging, restore_recovered_staging_copy};
    use std::fs;

    fn code(error: RecoveryError) -> StorageErrorCode {
        StorageError::from(error).code
    }

    #[test]
    fn a_missing_file_a_foreign_id_and_a_large_draft_are_told_apart() {
        let root = std::env::temp_dir().join(format!("amby-drafts-{}", ulid::Ulid::generate()));
        fs::create_dir_all(root.join(".amby/recovery/staging")).unwrap();
        let root = root.canonicalize().unwrap();

        let id = ulid::Ulid::generate().to_string();
        let missing = delete_recovered_staging(&root, &id).unwrap_err();
        assert!(matches!(missing, RecoveryError::NotFound), "{missing}");
        assert_eq!(code(missing), StorageErrorCode::NotFound);
        let foreign = restore_recovered_staging_copy(&root, "../note").unwrap_err();
        assert!(matches!(foreign, RecoveryError::InvalidId), "{foreign}");
        assert_eq!(code(foreign), StorageErrorCode::InvalidPath);

        let text = "x".repeat(MAX_ENTRY_SIZE_BYTES as usize + 1);
        let large = save_recovery(&root, 1, "note", "markdown", "a.md", &text, None).unwrap_err();
        assert!(matches!(large, RecoveryError::TooLarge), "{large}");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_denied_file_keeps_its_code() {
        let denied = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        assert_eq!(code(denied.into()), StorageErrorCode::PermissionDenied);
    }
}
