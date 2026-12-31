//! Why the properties of a note were not read or changed. The sentences are for the logs and may
//! name a property or a file.

use crate::atomic_fs::ReplaceError;
use crate::file_error::FileError;
use crate::frontmatter::AtomicCreateError;
use crate::history_error::HistoryError;
use crate::index::IndexError;
use crate::storage_error::{StorageError, StorageErrorCode};

#[derive(Debug)]
pub enum PropertyError {
    Sqlite(rusqlite::Error),
    Io(std::io::Error),
    /// A path was refused, or a file was not read, locked or written.
    File(FileError),
    /// The version of a note was not kept, so the note was not written.
    History(HistoryError),
    /// The vault still has `properties.json`; the groups are not written yet.
    NotMigrated,
    /// A newer Amby wrote the properties; this one does not change them.
    NewerFormat,
    /// Carries the identity.
    NoteNotFound(String),
    /// The `amby-id` of the note is missing, invalid or belongs to two notes.
    NoIdentity(&'static str),
    /// The header of the note cannot be read, or a value cannot be rewritten without loss.
    Header(&'static str),
    /// The properties of this note are read only.
    ReadOnly,
    /// The note has no such property, sleeping record or key. The whole sentence.
    NotFound(String),
    /// Another property of the note has this name.
    NameTaken(String),
    InvalidName(&'static str),
    /// A file of the properties or a journal cannot be used. It is not overwritten.
    Damaged(String),
    /// Another program changed the file between reading and writing it.
    Changed,
    /// The header of the note was not read or rewritten.
    Frontmatter(crate::frontmatter::YamlBindingError),
    /// The sentence of a shared helper.
    Helper(String),
    /// The change is not one the note or the vault takes now.
    Refused(String),
}

impl PropertyError {
    /// A new file of the properties was not made; `what` begins the sentence.
    pub(super) fn not_created(what: &str, error: AtomicCreateError) -> Self {
        match error {
            AtomicCreateError::AlreadyExists => {
                Self::Refused(format!("{what}: the file exists already"))
            }
            AtomicCreateError::Other(error) => Self::File(error.context(what)),
        }
    }
}

impl std::fmt::Display for PropertyError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Sqlite(error) => write!(formatter, "{error}"),
            Self::Io(error) => write!(formatter, "{error}"),
            Self::File(error) => write!(formatter, "{error}"),
            Self::Frontmatter(error) => write!(formatter, "{error}"),
            Self::History(error) => write!(formatter, "{error}"),
            Self::NotMigrated => formatter.write_str("Properties are not migrated to groups yet"),
            Self::NewerFormat => formatter
                .write_str("The format of the properties is newer than this version of Amby"),
            Self::NoteNotFound(id) => write!(formatter, "Note not found: {id}"),
            Self::ReadOnly => formatter.write_str("The properties of this note are read only"),
            Self::NameTaken(name) => write!(formatter, "A property named {name} exists already"),
            Self::Changed => write!(formatter, "{}", ReplaceError::Changed),
            Self::NoIdentity(sentence) | Self::Header(sentence) | Self::InvalidName(sentence) => {
                formatter.write_str(sentence)
            }
            Self::NotFound(sentence)
            | Self::Damaged(sentence)
            | Self::Helper(sentence)
            | Self::Refused(sentence) => formatter.write_str(sentence),
        }
    }
}

impl std::error::Error for PropertyError {}

impl From<rusqlite::Error> for PropertyError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Sqlite(error)
    }
}

impl From<std::io::Error> for PropertyError {
    fn from(error: std::io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<FileError> for PropertyError {
    fn from(error: FileError) -> Self {
        Self::File(error)
    }
}

impl From<HistoryError> for PropertyError {
    fn from(error: HistoryError) -> Self {
        Self::History(error)
    }
}

impl From<ReplaceError> for PropertyError {
    fn from(error: ReplaceError) -> Self {
        match error {
            ReplaceError::Changed => Self::Changed,
            ReplaceError::Failed(error) => Self::File(error),
        }
    }
}

/// A file of the properties or a journal is not the JSON it should be.
impl From<serde_json::Error> for PropertyError {
    fn from(error: serde_json::Error) -> Self {
        Self::Damaged(error.to_string())
    }
}

impl From<std::str::Utf8Error> for PropertyError {
    fn from(error: std::str::Utf8Error) -> Self {
        Self::Damaged(error.to_string())
    }
}

impl From<crate::frontmatter::YamlBindingError> for PropertyError {
    fn from(error: crate::frontmatter::YamlBindingError) -> Self {
        Self::Frontmatter(error)
    }
}

impl From<String> for PropertyError {
    fn from(sentence: String) -> Self {
        Self::Helper(sentence)
    }
}

impl From<IndexError> for PropertyError {
    fn from(error: IndexError) -> Self {
        match error {
            IndexError::Properties(error) => error,
            IndexError::Sqlite(error) => Self::Sqlite(error),
            IndexError::Io(error) => Self::Io(error),
            IndexError::File(error) => Self::File(error),
            IndexError::History(error) => Self::History(error),
            IndexError::Frontmatter(error) => Self::Frontmatter(error),
            IndexError::NoteNotFound(id) => Self::NoteNotFound(id),
            IndexError::Identity(sentence) => Self::NoIdentity(sentence),
            other => Self::Helper(other.to_string()),
        }
    }
}

/// For the callers that still carry text.
impl From<PropertyError> for String {
    fn from(error: PropertyError) -> Self {
        error.to_string()
    }
}

impl From<PropertyError> for StorageError {
    fn from(error: PropertyError) -> Self {
        let code = match error {
            PropertyError::Io(error) => return StorageError::from_io(&error),
            PropertyError::File(error) => return error.into(),
            PropertyError::History(error) => return error.into(),
            PropertyError::Helper(sentence) => return sentence.into(),
            PropertyError::NoteNotFound(_) | PropertyError::NotFound(_) => {
                StorageErrorCode::NotFound
            }
            PropertyError::NameTaken(_) => StorageErrorCode::AlreadyExists,
            _ => StorageErrorCode::Failed,
        };
        StorageError::new(code, error.to_string())
    }
}
