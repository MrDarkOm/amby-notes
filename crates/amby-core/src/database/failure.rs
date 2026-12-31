//! Why a database operation failed, as a stable machine code.
//!
//! The interface never shows a failure sentence (docs/notices.md §10): it shows a text chosen by
//! this code.
//!
//! A failure carries its reason from where it is raised, as a [`Refusal`]: the reason stands next to
//! the sentence, so neither its wording nor a path, a property name or a diagnostic of another
//! library inside it can change what the person is told. There is no conversion from a bare
//! `String`; a helper that still reports one is wrapped by the caller, who knows what it does:
//! [`Refusal::storage`] for a file that could not be resolved, read or written, and
//! [`Refusal::backend`] for the index and the deletion commands.
//!
//! Adding a refusal that a person can act on: raise it as `Refusal::new(reason, sentence)`. For a
//! reason that does not exist yet also give it a variant and a text in the dictionaries under
//! `src/locales/` (`databaseErrors.reason.*`).

use serde::Serialize;

use crate::storage_error::{self, StorageError, StorageErrorCode};

/// The meaning of a failure for a person, not the internal type that raised it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum FailureReason {
    /// The file changed after it was read (another window, another app, sync).
    RevisionConflict,
    /// The database is locked by its owner against edits.
    Locked,
    /// The database or view is in a newer format and is open for reading only.
    ReadOnly,
    /// The property, view, row or database is no longer there.
    NotFound,
    /// The name is already used.
    NameTaken,
    /// The name or title is empty, too long or not allowed.
    InvalidName,
    /// A row still uses the former name of another option, so the name cannot change hands.
    FormerNameInUse,
    /// A property type can change only after its values are cleared.
    ValuesNotEmpty,
    /// Another property is computed from this one.
    HasDependents,
    /// The formula does not parse.
    FormulaInvalid,
    /// The last view of a database cannot be deleted.
    LastView,
    /// The settings are not allowed for this property or view.
    InvalidConfig,
    /// A relation is not valid: no reciprocal property, wrong target.
    RelationInvalid,
    /// A value or a file is not valid (a number, a date, a frontmatter value).
    InvalidValue,
    /// A file is too large or over a limit.
    TooLarge,
    /// The operation failed half-way and was rolled back; nothing changed.
    RolledBack,
    /// An earlier interrupted operation must finish first.
    RecoveryRequired,
    /// The result list moved on; the caller asks again from the start.
    StaleCursor,
    /// The two sources of a value disagree and a person must choose.
    YamlConflict,
    /// A Status always has a value: it cannot be cleared.
    StatusRequired,
    /// A file could not be read or written.
    Io,
    /// Nothing more specific is known.
    Failed,
}

impl FailureReason {
    /// Match the legacy precedence for a compound failure without scanning
    /// interpolated paths or diagnostics. Recovery always takes priority.
    pub(super) fn combine(self, other: Self) -> Self {
        use FailureReason::*;
        [
            RecoveryRequired,
            RolledBack,
            RevisionConflict,
            Locked,
            ReadOnly,
            StatusRequired,
            ValuesNotEmpty,
            HasDependents,
            FormulaInvalid,
            LastView,
            NameTaken,
            FormerNameInUse,
            InvalidName,
            YamlConflict,
            NotFound,
            RelationInvalid,
            TooLarge,
            InvalidConfig,
            InvalidValue,
            Io,
            StaleCursor,
            Failed,
        ]
        .into_iter()
        .find(|&r| r == self || r == other)
        .unwrap_or(self)
    }
}

/// The refusals of an option edit whose CLI and MCP code is finer than any [`FailureReason`]
/// (an option name already taken is `optionExists`, not `mutationConflict`). Each kind answers
/// both questions without reading a sentence: the desktop reason, and the vault-tool code. Both
/// equal what the sentence produced before the refusals were typed. A refusal of an option edit
/// that is not listed here carries only its [`FailureReason`], and its tool code follows from that.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OptionRefusal {
    NameTaken,
    FormerNameInUse,
    NameRequired,
    TooManyOptions,
    NoOptions,
    GroupOnlyForStatus,
    UnknownStatusGroup,
    BadColor,
    PropertyNotFound,
}

impl OptionRefusal {
    pub fn reason(self) -> FailureReason {
        match self {
            Self::NameTaken => FailureReason::NameTaken,
            Self::FormerNameInUse => FailureReason::FormerNameInUse,
            Self::NameRequired => FailureReason::InvalidName,
            Self::PropertyNotFound => FailureReason::NotFound,
            Self::TooManyOptions | Self::NoOptions | Self::UnknownStatusGroup | Self::BadColor => {
                FailureReason::InvalidConfig
            }
            // Today's sentence matches no pattern of `classify`; the reason stays as it was.
            Self::GroupOnlyForStatus => FailureReason::Failed,
        }
    }

    /// The code the CLI and the MCP tools report.
    pub fn tool_code(self) -> &'static str {
        match self {
            Self::NameTaken => "optionExists",
            Self::FormerNameInUse => "optionNameInUse",
            Self::NoOptions | Self::GroupOnlyForStatus => "unsupportedProperty",
            Self::BadColor | Self::UnknownStatusGroup => "invalidValue",
            Self::NameRequired | Self::TooManyOptions => "invalidArguments",
            Self::PropertyNotFound => "propertyNotFound",
        }
    }
}

/// The refusals of a value write whose CLI and MCP code is a tool code of its own (a sentence
/// that is only a code, or a reused operation ID), finer than any [`FailureReason`]. The desktop
/// reason of each kind is what [`classify`] said of its sentence before the refusals were typed,
/// and so is the tool code.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ValueRefusal {
    OutsideWriteScope,
    AccessDenied,
    InvalidRelation,
    OperationTooLarge,
    TooManyRelationTargets,
    OperationIdReused,
}

impl ValueRefusal {
    /// The reason of the kind's own sentence (`classify` of the bare code).
    pub fn reason(self) -> FailureReason {
        match self {
            Self::InvalidRelation | Self::TooManyRelationTargets => FailureReason::RelationInvalid,
            Self::OutsideWriteScope
            | Self::AccessDenied
            | Self::OperationTooLarge
            | Self::OperationIdReused => FailureReason::Failed,
        }
    }

    /// The code the CLI and the MCP tools report.
    pub fn tool_code(self) -> &'static str {
        match self {
            Self::OutsideWriteScope => "outsideWriteScope",
            Self::AccessDenied => "accessDenied",
            Self::InvalidRelation => "invalidRelation",
            Self::OperationTooLarge => "operationTooLarge",
            Self::TooManyRelationTargets => "tooManyRelationTargets",
            Self::OperationIdReused => "operationIdReused",
        }
    }

    /// The kind an untyped sentence stood for; see [`Refusal::classified`].
    #[cfg(test)]
    pub fn from_sentence(sentence: &str) -> Option<Self> {
        match sentence {
            "outsideWriteScope" => Some(Self::OutsideWriteScope),
            "accessDenied" => Some(Self::AccessDenied),
            "invalidRelation" => Some(Self::InvalidRelation),
            "operationTooLarge" => Some(Self::OperationTooLarge),
            "tooManyRelationTargets" => Some(Self::TooManyRelationTargets),
            "MCP operation ID reused" => Some(Self::OperationIdReused),
            _ if sentence.contains("operationId was already used") => Some(Self::OperationIdReused),
            _ => None,
        }
    }
}

/// What a refusal says beyond its [`FailureReason`], for the tools whose code is finer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RefusalDetail {
    Option(OptionRefusal),
    Value(ValueRefusal),
}

impl RefusalDetail {
    /// The CLI and MCP code of the detail.
    pub fn tool_code(self) -> &'static str {
        match self {
            Self::Option(kind) => kind.tool_code(),
            Self::Value(kind) => kind.tool_code(),
        }
    }
}

/// A refusal with the reason chosen where it is raised. `Display` and `String` give the sentence,
/// so a caller that only wants text sees exactly what the `String` path produced.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Refusal {
    pub reason: FailureReason,
    pub message: String,
    /// Set where the tool code is finer than `reason`.
    pub detail: Option<RefusalDetail>,
}

impl Refusal {
    pub(super) fn io(error: std::io::Error) -> Self {
        Self::new(FailureReason::Io, error.to_string())
    }

    /// A file or folder that a storage helper (`paths`, `durable`, `frontmatter`, `history`)
    /// could not resolve, read or write. Those helpers report a sentence with paths in it.
    pub fn storage(message: impl Into<String>) -> Self {
        Self::new(FailureReason::Io, message)
    }

    /// A sentence of a backend outside the database module; see `From<StorageError>`.
    pub fn backend(message: impl Into<String>) -> Self {
        Self::from(StorageError::from(message.into()))
    }

    /// The same refusal with its sentence put in context; the reason and the detail stay.
    pub(crate) fn context(mut self, prefix: &str) -> Self {
        self.message = format!("{prefix}: {}", self.message);
        self
    }

    pub fn new(reason: FailureReason, message: impl Into<String>) -> Self {
        Self {
            reason,
            message: message.into(),
            detail: None,
        }
    }

    /// A refusal of an option edit: the reason and the tool code come from `kind`.
    pub fn option(kind: OptionRefusal, message: impl Into<String>) -> Self {
        Self {
            reason: kind.reason(),
            message: message.into(),
            detail: Some(RefusalDetail::Option(kind)),
        }
    }

    /// A refusal of a value write whose tool code is `kind`'s; the reason is the kind's own.
    pub fn value(kind: ValueRefusal, message: impl Into<String>) -> Self {
        Self::value_as(kind, kind.reason(), message)
    }

    /// Like [`Refusal::value`] where the desktop reason differs from the kind's own.
    pub fn value_as(kind: ValueRefusal, reason: FailureReason, message: impl Into<String>) -> Self {
        Self {
            reason,
            message: message.into(),
            detail: Some(RefusalDetail::Value(kind)),
        }
    }

    /// A refusal of a YAML binding edit with a caller-supplied message (for example, prefixed with
    /// the property key). The reason comes from `error.kind`, never from the message words.
    pub(crate) fn yaml_binding(
        error: &crate::frontmatter::YamlBindingError,
        message: impl Into<String>,
    ) -> Self {
        Self::new(FailureReason::from(error), message)
    }

    /// The reason a sentence had while reasons were read from the words. Only for the tests that
    /// pin the typed reasons to it.
    #[cfg(test)]
    pub fn classified(message: impl Into<String>) -> Self {
        let message = message.into();
        Self {
            reason: classify(&message),
            detail: ValueRefusal::from_sentence(&message).map(RefusalDetail::Value),
            message,
        }
    }

    /// The code the CLI and the MCP tools report, from the detail or else the reason.
    pub fn tool_code(&self) -> Option<&'static str> {
        self.detail.map(RefusalDetail::tool_code)
    }
}

impl std::fmt::Display for Refusal {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for Refusal {}

impl From<Refusal> for String {
    fn from(refusal: Refusal) -> Self {
        refusal.message
    }
}

impl From<super::format::FormatError> for Refusal {
    fn from(error: super::format::FormatError) -> Self {
        use super::format::FormatError::*;
        // Preserve the wire categories, including the generic size and depth errors.
        let reason = match &error {
            ReadOnly(_) | UnsupportedFormatVersion { .. } => FailureReason::ReadOnly,
            NotAnObject | InvalidFormatVersion | InvalidJson(_) | Serialization(_) => {
                FailureReason::InvalidValue
            }
            Empty
            | TooLarge { .. }
            | TooDeep { .. }
            | InvalidUtf8
            | MissingField(_)
            | WrongFormat { .. } => FailureReason::Failed,
        };
        Self::new(reason, error.to_string())
    }
}

impl From<&crate::frontmatter::YamlBindingError> for FailureReason {
    fn from(error: &crate::frontmatter::YamlBindingError) -> Self {
        use crate::frontmatter::YamlBindingErrorKind::*;
        match error.kind {
            UnsafeKey | ValueSerialize | MissingEnvelope | InconsistentBoundary
            | NonMappingRoot | DuplicateKey | UnexpectedChange | KeyTaken | Identity | NotUtf8 => {
                FailureReason::Failed
            }
            UnsupportedValue | InvalidYaml | InvalidResultEnvelope | InvalidResultYaml => {
                FailureReason::InvalidValue
            }
            FrontmatterTooLarge => FailureReason::TooLarge,
            UnsupportedKey | UnsupportedMapping | ComplexValue => FailureReason::InvalidConfig,
        }
    }
}

impl From<crate::frontmatter::YamlBindingError> for Refusal {
    fn from(error: crate::frontmatter::YamlBindingError) -> Self {
        Self::new(FailureReason::from(&error), error.message)
    }
}

/// A failed operating-system call. The caller that knows better (a missing file that was there a
/// moment ago is a conflict) says so itself.
impl From<std::io::Error> for Refusal {
    fn from(error: std::io::Error) -> Self {
        Self::io(error)
    }
}

/// The path guards and the file helpers. Whatever they refuse is storage for a database operation.
impl From<crate::file_error::FileError> for Refusal {
    fn from(error: crate::file_error::FileError) -> Self {
        Self::storage(error)
    }
}

/// A file somebody else changed is a conflict; the rest is storage.
impl From<crate::atomic_fs::ReplaceError> for Refusal {
    fn from(error: crate::atomic_fs::ReplaceError) -> Self {
        match error {
            crate::atomic_fs::ReplaceError::Changed => {
                Self::new(FailureReason::RevisionConflict, error.to_string())
            }
            crate::atomic_fs::ReplaceError::Failed(message) => Self::storage(message),
        }
    }
}

/// JSON that does not parse into what Amby expects. The parser quotes the file, so its words are
/// for the logs only.
impl From<serde_json::Error> for Refusal {
    fn from(error: serde_json::Error) -> Self {
        Self::new(FailureReason::InvalidValue, error.to_string())
    }
}

impl From<std::str::Utf8Error> for Refusal {
    fn from(error: std::str::Utf8Error) -> Self {
        Self::new(FailureReason::InvalidValue, error.to_string())
    }
}

impl From<std::string::FromUtf8Error> for Refusal {
    fn from(error: std::string::FromUtf8Error) -> Self {
        Self::new(FailureReason::InvalidValue, error.to_string())
    }
}

/// The index could not answer. Its "database is locked" means busy, not a lock of the owner.
impl From<rusqlite::Error> for Refusal {
    fn from(error: rusqlite::Error) -> Self {
        Self::new(FailureReason::Failed, error.to_string())
    }
}

/// The note index, or the opening of the vault, failed under a database operation.
impl From<crate::index::IndexError> for Refusal {
    fn from(error: crate::index::IndexError) -> Self {
        use crate::index::IndexError::*;
        match error {
            Sqlite(error) => error.into(),
            Io(error) => error.into(),
            File(error) => error.into(),
            NoteNotFound(_) => Self::new(FailureReason::NotFound, error.to_string()),
            NoteChanged(sentence) => Self::new(FailureReason::RevisionConflict, sentence),
            _ => StorageError::from(error).into(),
        }
    }
}

/// A sentence of a backend outside the database module (the index, a deletion). Only the code of
/// the operating system and Amby's own fixed heads count, never a path or a name inside it.
impl From<StorageError> for Refusal {
    fn from(error: StorageError) -> Self {
        let reason = match error.code {
            StorageErrorCode::RecoveryRequired => FailureReason::RecoveryRequired,
            StorageErrorCode::AlreadyExists => FailureReason::NameTaken,
            StorageErrorCode::RevisionConflict => FailureReason::RevisionConflict,
            StorageErrorCode::NotFound
            | StorageErrorCode::PermissionDenied
            | StorageErrorCode::InvalidPath => FailureReason::Io,
            _ if storage_error::names_os_error(&error.detail) => FailureReason::Io,
            _ => FailureReason::Failed,
        };
        Self::new(reason, error.detail)
    }
}

#[cfg(test)]
fn has(haystack: &str, needles: &[&str]) -> bool {
    needles.iter().any(|needle| haystack.contains(needle))
}

/// What a sentence of the database paths meant while reasons were read from the words. The tests
/// keep the typed reasons equal to it where that meaning was right.
///
/// Order matters: the most specific meaning is tested first, so "Related database is locked" is a
/// lock and not a relation problem.
#[cfg(test)]
pub fn classify(message: &str) -> FailureReason {
    let lower = message.to_ascii_lowercase();
    let text = lower.as_str();
    // A refused rollback leaves the files as the failed write left them: that needs recovery.
    if has(
        text,
        &[
            "requires vault recovery",
            "requires recovery before retrying",
            "recovery journal",
            "rollback refused",
        ],
    ) {
        return FailureReason::RecoveryRequired;
    }
    if text.contains("rolled back") {
        return FailureReason::RolledBack;
    }
    if has(
        text,
        &[
            "revision conflict",
            "changed externally",
            "changed during yaml sync",
            "changed before publication",
            "appeared during yaml sync",
            "revision changed",
        ],
    ) {
        return FailureReason::RevisionConflict;
    }
    if text.contains("is locked") {
        return FailureReason::Locked;
    }
    if has(text, &["is read-only", "read-only because"]) {
        return FailureReason::ReadOnly;
    }
    if text.contains("status cannot be cleared") {
        return FailureReason::StatusRequired;
    }
    if text.contains("existing values are cleared") {
        return FailureReason::ValuesNotEmpty;
    }
    if text.contains("another property depends on it") {
        return FailureReason::HasDependents;
    }
    if has(text, &["invalid formula", "formula expression is required"]) {
        return FailureReason::FormulaInvalid;
    }
    if text.contains("last database view") {
        return FailureReason::LastView;
    }
    if has(text, &["already exists"]) {
        return FailureReason::NameTaken;
    }
    if has(
        text,
        &[
            "name is required",
            "name is invalid",
            "invalid database name",
            "invalid row title",
            "cannot be renamed",
        ],
    ) {
        return FailureReason::InvalidName;
    }
    if has(text, &["yaml and database values changed independently"]) {
        return FailureReason::YamlConflict;
    }
    if has(
        text,
        &[
            "was not found",
            "not found",
            "does not belong to database",
            "row does not belong",
        ],
    ) {
        return FailureReason::NotFound;
    }
    if has(text, &["relation", "inverse property", "reciprocal"]) {
        return FailureReason::RelationInvalid;
    }
    if has(text, &["exceeds", "too large"]) {
        return FailureReason::TooLarge;
    }
    if has(
        text,
        &[
            "would make",
            "do not apply",
            "option color",
            "only one option",
            "too many options",
            "has no options",
            "unknown ",
            "unsupported",
            "not a rollup",
            "configuration is invalid",
            "view config",
            "must contain every",
            "option name",
            "option id is repeated",
            "remove the yaml binding",
        ],
    ) {
        return FailureReason::InvalidConfig;
    }
    if has(
        text,
        &["invalid ", "must be canonical", "must be a", "is invalid"],
    ) {
        return FailureReason::InvalidValue;
    }
    if has(
        text,
        &[
            "failed to read",
            "cannot scan",
            "cannot create",
            "not readable",
            "not accessible",
            "file does not belong",
            "os error",
            "permission denied",
        ],
    ) {
        return FailureReason::Io;
    }
    FailureReason::Failed
}

/// Check both public representations against fixed expectations, independent of the classifier.
#[cfg(test)]
pub(super) fn check_refusal(refusal: Refusal, code: &str, message: &str, reason: &str, tool: &str) {
    assert_eq!(
        serde_json::to_value(super::model::DatabaseError::refused(code, refusal.clone())).unwrap(),
        serde_json::json!({"kind":"failed","code":code,"message":message,"reason":reason})
    );
    assert_eq!(crate::vault_tools::database::refusal_error(refusal), tool);
}

#[cfg(test)]
#[path = "failure_test.rs"]
mod tests;
