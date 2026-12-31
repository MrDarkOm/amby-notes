//! Why a note, a folder or a layer was not created, renamed or moved. The sentences are for the
//! logs and may name a file.

use crate::atomic_fs::ReplaceError;
use crate::file_error::FileError;
use crate::frontmatter::AtomicCreateError;
use crate::icons_favorites::IconsError;
use crate::recycle_bin::TrashError;
use crate::storage_error::{StorageError, StorageErrorCode};

#[derive(Debug)]
pub enum ItemError {
    Io(std::io::Error),
    /// A path was refused, or a file was not read, locked or written.
    File(FileError),
    NotFound(String),
    /// Something is at the new place already; it was not replaced.
    AlreadyExists(String),
    InvalidName(String),
    /// The operation failed and its rollback failed too: files may be half-way.
    Unfinished(String),
    /// The icons and favorites of a folder cannot follow it.
    Icons(IconsError),
    /// The header of the note was not read or rewritten.
    Frontmatter(crate::frontmatter::YamlBindingError),
    /// The item was not put in the trash.
    Trash(TrashError),
    /// The sentence of a helper.
    Helper(String),
    /// The item does not take this operation: the vault itself, a folder into itself, a wrong file.
    Refused(String),
}

impl ItemError {
    /// The same failure with its sentence put in context; the kind stays.
    pub(super) fn context(self, prefix: &str) -> Self {
        let say = |sentence: String| format!("{prefix}: {sentence}");
        match self {
            Self::Io(error) => Self::File(FileError::from(error).context(prefix)),
            Self::File(error) => Self::File(error.context(prefix)),
            Self::Icons(error) => Self::Refused(say(error.to_string())),
            Self::Trash(error) => Self::Refused(say(error.to_string())),
            Self::Frontmatter(error) => Self::Refused(say(error.to_string())),
            Self::NotFound(sentence) => Self::NotFound(say(sentence)),
            Self::AlreadyExists(sentence) => Self::AlreadyExists(say(sentence)),
            Self::InvalidName(sentence) => Self::InvalidName(say(sentence)),
            Self::Unfinished(sentence) => Self::Unfinished(say(sentence)),
            Self::Helper(sentence) => Self::Helper(say(sentence)),
            Self::Refused(sentence) => Self::Refused(say(sentence)),
        }
    }

    /// A new file was not made; `taken` is the sentence for a place that is taken.
    pub(super) fn not_created(taken: String, error: AtomicCreateError) -> Self {
        match error {
            AtomicCreateError::AlreadyExists => Self::AlreadyExists(taken),
            AtomicCreateError::Other(error) => Self::File(error),
        }
    }
}

impl std::fmt::Display for ItemError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Io(error) => write!(formatter, "{error}"),
            Self::File(error) => write!(formatter, "{error}"),
            Self::Icons(error) => write!(formatter, "{error}"),
            Self::Trash(error) => write!(formatter, "{error}"),
            Self::Frontmatter(error) => write!(formatter, "{error}"),
            Self::NotFound(sentence)
            | Self::AlreadyExists(sentence)
            | Self::InvalidName(sentence)
            | Self::Unfinished(sentence)
            | Self::Helper(sentence)
            | Self::Refused(sentence) => formatter.write_str(sentence),
        }
    }
}

impl std::error::Error for ItemError {}

impl From<std::io::Error> for ItemError {
    fn from(error: std::io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<FileError> for ItemError {
    fn from(error: FileError) -> Self {
        Self::File(error)
    }
}

impl From<crate::frontmatter::YamlBindingError> for ItemError {
    fn from(error: crate::frontmatter::YamlBindingError) -> Self {
        Self::Frontmatter(error)
    }
}

impl From<TrashError> for ItemError {
    fn from(error: TrashError) -> Self {
        Self::Trash(error)
    }
}

impl From<IconsError> for ItemError {
    fn from(error: IconsError) -> Self {
        Self::Icons(error)
    }
}

impl From<ReplaceError> for ItemError {
    fn from(error: ReplaceError) -> Self {
        match error {
            ReplaceError::Changed => Self::Refused(error.to_string()),
            ReplaceError::Failed(error) => Self::File(error),
        }
    }
}

impl From<String> for ItemError {
    fn from(sentence: String) -> Self {
        Self::Helper(sentence)
    }
}

/// For the callers that still carry text.
impl From<ItemError> for String {
    fn from(error: ItemError) -> Self {
        error.to_string()
    }
}

impl From<ItemError> for StorageError {
    fn from(error: ItemError) -> Self {
        let code = match error {
            ItemError::Io(error) => return StorageError::from_io(&error),
            ItemError::File(error) => return error.into(),
            ItemError::Icons(error) => return error.into(),
            ItemError::Trash(error) => return error.into(),
            ItemError::Helper(sentence) => return sentence.into(),
            ItemError::NotFound(_) => StorageErrorCode::NotFound,
            ItemError::AlreadyExists(_) => StorageErrorCode::AlreadyExists,
            ItemError::InvalidName(_) => StorageErrorCode::InvalidPath,
            ItemError::Frontmatter(_) | ItemError::Unfinished(_) | ItemError::Refused(_) => {
                StorageErrorCode::Failed
            }
        };
        StorageError::new(code, error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bundle::{create_note_impl, move_item_impl, rename_item_impl};
    use std::fs;

    #[test]
    fn a_taken_place_a_bad_name_and_a_missing_item_are_told_apart() {
        let vault =
            std::env::temp_dir().join(format!("amby-item-error-{}", ulid::Ulid::generate()));
        fs::create_dir_all(vault.join("Folder")).unwrap();
        let vault = vault.canonicalize().unwrap();
        // A name that reads like another failure decides nothing.
        for name in ["Path not found.md", "B.md", "Folder/B.md"] {
            fs::write(vault.join(name), name).unwrap();
        }
        let source = vault.join("Path not found.md");
        let missing = vault.join("Already exists.md");
        let code = |error: ItemError| StorageError::from(error).code;

        let taken = rename_item_impl(&vault, &source, "B").err().unwrap();
        assert!(matches!(taken, ItemError::AlreadyExists(_)));
        assert_eq!(code(taken), StorageErrorCode::AlreadyExists);
        let taken = move_item_impl(&vault, &vault.join("B.md"), &vault.join("Folder"))
            .err()
            .unwrap();
        assert_eq!(code(taken), StorageErrorCode::AlreadyExists);
        let taken = create_note_impl(&vault, "B").err().unwrap();
        assert_eq!(code(taken), StorageErrorCode::AlreadyExists);
        let invalid = rename_item_impl(&vault, &source, "a/b").err().unwrap();
        assert_eq!(code(invalid), StorageErrorCode::InvalidPath);
        let gone = rename_item_impl(&vault, &missing, "C").err().unwrap();
        assert_eq!(code(gone), StorageErrorCode::NotFound);
        let itself = move_item_impl(&vault, &vault, &vault.join("Folder"))
            .err()
            .unwrap();
        assert_eq!(code(itself), StorageErrorCode::Failed);

        for name in ["Path not found.md", "B.md", "Folder/B.md"] {
            assert_eq!(fs::read_to_string(vault.join(name)).unwrap(), name);
        }
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn the_cause_keeps_its_code_when_the_rollback_worked() {
        let denied = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        let told = ItemError::from(denied).context("Could not rename bundle file");
        assert!(told
            .to_string()
            .starts_with("Could not rename bundle file: "));
        assert_eq!(
            StorageError::from(told).code,
            StorageErrorCode::PermissionDenied
        );
    }
}
