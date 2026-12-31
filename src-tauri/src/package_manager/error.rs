//! Why an operation on a module package did not happen. `code` is what the interface chooses its
//! text by; the `Display` sentence goes to the diagnostic log only.
use std::fmt;

#[derive(Debug)]
pub enum PackageError {
    /// The description of the package or its set of files is wrong.
    Invalid(String),
    /// A path in the package leads outside it or cannot exist on every system.
    Path(String),
    Checksum(String),
    Signature(String),
    /// The package is for another version of Amby or of the plugin API.
    Incompatible(String),
    Dependency(String),
    NotNewer(String),
    /// The id belongs to a module that ships inside Amby.
    Reserved(String),
    /// The address of a repository or of a release is not one Amby loads from.
    Address(String),
    /// GitHub answered that there is no such file.
    NotFound(String),
    /// There is no installed module, or no earlier version of it.
    NotInstalled(String),
    TooLarge(&'static str),
    /// The network or the server failed.
    Download(String),
    /// The state on the disk or in the request does not allow the operation.
    Refused(String),
    Io(std::io::Error),
    Json(serde_json::Error),
    /// The path guards and the atomic writes still report a sentence.
    Helper(String),
}

impl PackageError {
    /// The code of a reason a person can act on. The other failures get the general code of the
    /// operation that failed.
    pub fn code(&self) -> Option<&'static str> {
        Some(match self {
            Self::Invalid(_) => "INVALID_PACKAGE",
            Self::Path(_) => "PATH_TRAVERSAL",
            Self::Checksum(_) => "CHECKSUM_MISMATCH",
            Self::Signature(_) => "INVALID_SIGNATURE",
            Self::Incompatible(_) => "INCOMPATIBLE_VERSION",
            Self::Dependency(_) => "UNSATISFIED_DEPENDENCIES",
            Self::NotNewer(_) => "VERSION_NOT_NEWER",
            Self::Reserved(_) => "RESERVED_ID",
            Self::Address(_) => "INVALID_GITHUB_REPO",
            Self::NotFound(_) => "RELEASE_NOT_FOUND",
            Self::NotInstalled(_) => "CATALOG_ERROR",
            Self::TooLarge(_)
            | Self::Download(_)
            | Self::Refused(_)
            | Self::Io(_)
            | Self::Json(_)
            | Self::Helper(_) => return None,
        })
    }

    /// A failure in what is already installed: its reason must not be read as a fault of the
    /// package being installed.
    pub(super) fn in_installed(self) -> Self {
        match self {
            Self::Io(_) | Self::Json(_) | Self::Helper(_) | Self::Refused(_) => self,
            other => Self::Refused(other.to_string()),
        }
    }
}

impl fmt::Display for PackageError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Invalid(sentence)
            | Self::Path(sentence)
            | Self::Checksum(sentence)
            | Self::Signature(sentence)
            | Self::Incompatible(sentence)
            | Self::Dependency(sentence)
            | Self::NotNewer(sentence)
            | Self::Reserved(sentence)
            | Self::Address(sentence)
            | Self::NotFound(sentence)
            | Self::NotInstalled(sentence)
            | Self::Download(sentence)
            | Self::Refused(sentence)
            | Self::Helper(sentence) => f.write_str(sentence),
            Self::TooLarge(sentence) => f.write_str(sentence),
            Self::Io(error) => error.fmt(f),
            Self::Json(error) => error.fmt(f),
        }
    }
}

impl std::error::Error for PackageError {}

impl From<std::io::Error> for PackageError {
    fn from(error: std::io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<serde_json::Error> for PackageError {
    fn from(error: serde_json::Error) -> Self {
        Self::Json(error)
    }
}

impl From<amby_core::file_error::FileError> for PackageError {
    fn from(error: amby_core::file_error::FileError) -> Self {
        Self::Helper(error.message)
    }
}

impl From<String> for PackageError {
    fn from(sentence: String) -> Self {
        Self::Helper(sentence)
    }
}
