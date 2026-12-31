//! Why the structural journal could not be read, checked or applied. Desktop activation sends the
//! `Display` text behind `vaultRecoveryRequired: `, so a change of wording is a change of contract.
//! The CLI entry points answer with codes of their own.
use std::fmt;

#[derive(Debug)]
pub(in crate::structural) enum JournalError {
    TooLarge,
    NotRegular,
    Invalid,
    Unsupported,
    UnsafeStep,
    InvalidCursor,
    MissingJournalParent,
    MissingParent,
    MissingDestinationParent,
    MissingSourceParent,
    MissingRewriteParent,
    MissingRecordParent,
    MovePathsChanged,
    RewriteSourceChanged,
    ChangedBeforePublication,
    ArchiveRecordChanged,
    ExpectedRegularFile,
    InvalidFilename,
    UnpublishedWrite,
    NonUtf8Path,
    SpecialFile,
    Io(std::io::Error),
    /// A path was refused, or a file was not read, locked or written.
    File(crate::file_error::FileError),
    /// The version of a rewritten note was not kept or did not follow a move.
    History(crate::history_error::HistoryError),
    Json(serde_json::Error),
    Walk(walkdir::Error),
    OutsideTree(std::path::StripPrefixError),
    SnapshotId(ulid::DecodeError),
    /// The path guards, the atomic writes, history and the sidecar files still report a sentence.
    Helper(String),
    /// The first step could not run and nothing was changed, so the journal was dropped.
    Cancelled(Box<JournalError>),
}

impl fmt::Display for JournalError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let sentence = match self {
            Self::TooLarge => "Structural journal exceeds its size limit",
            Self::NotRegular => "Structural journal is not a regular file",
            Self::Invalid => "Invalid structural journal",
            Self::Unsupported => "Unsupported or invalid structural journal",
            Self::UnsafeStep => "Unsafe structural journal step",
            Self::InvalidCursor => "Invalid structural recovery cursor",
            Self::MissingJournalParent => "Missing journal parent",
            Self::MissingParent => "Missing parent",
            Self::MissingDestinationParent => "Missing destination parent",
            Self::MissingSourceParent => "Missing source parent",
            Self::MissingRewriteParent => "Missing rewrite parent",
            Self::MissingRecordParent => "Missing archive record parent",
            Self::MovePathsChanged => "Move paths changed during structural recovery",
            Self::RewriteSourceChanged => "Rewrite source changed during structural recovery",
            Self::ChangedBeforePublication => "Rewrite source changed before publication",
            Self::ArchiveRecordChanged => "Archive record changed during structural recovery",
            Self::ExpectedRegularFile => "Expected a regular file",
            Self::InvalidFilename => "Invalid filename",
            Self::UnpublishedWrite => "The moved tree contains an unpublished write",
            Self::NonUtf8Path => "Non-UTF-8 moved path",
            Self::SpecialFile => "The moved tree contains a symbolic link or special file",
            Self::Io(error) => return error.fmt(f),
            Self::File(error) => return error.fmt(f),
            Self::History(error) => return error.fmt(f),
            Self::Json(error) => return error.fmt(f),
            Self::Walk(error) => return error.fmt(f),
            Self::OutsideTree(error) => return error.fmt(f),
            Self::SnapshotId(error) => return error.fmt(f),
            Self::Helper(sentence) => sentence,
            Self::Cancelled(cause) => return cause.fmt(f),
        };
        f.write_str(sentence)
    }
}

impl std::error::Error for JournalError {}

impl From<crate::file_error::FileError> for JournalError {
    fn from(error: crate::file_error::FileError) -> Self {
        Self::File(error)
    }
}

impl From<crate::history_error::HistoryError> for JournalError {
    fn from(error: crate::history_error::HistoryError) -> Self {
        Self::History(error)
    }
}

impl From<std::io::Error> for JournalError {
    fn from(error: std::io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<serde_json::Error> for JournalError {
    fn from(error: serde_json::Error) -> Self {
        Self::Json(error)
    }
}

impl From<walkdir::Error> for JournalError {
    fn from(error: walkdir::Error) -> Self {
        Self::Walk(error)
    }
}

impl From<std::path::StripPrefixError> for JournalError {
    fn from(error: std::path::StripPrefixError) -> Self {
        Self::OutsideTree(error)
    }
}

impl From<ulid::DecodeError> for JournalError {
    fn from(error: ulid::DecodeError) -> Self {
        Self::SnapshotId(error)
    }
}

impl From<String> for JournalError {
    fn from(sentence: String) -> Self {
        Self::Helper(sentence)
    }
}
