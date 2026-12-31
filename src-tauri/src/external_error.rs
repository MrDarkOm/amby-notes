//! Why something outside the notes was not opened, shown, saved or fetched: an attachment, a
//! folder, a web address, the title of a page. The interface turns the code into a sentence.

use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
pub enum ExternalErrorCode {
    AttachmentNotFound,
    AttachmentOutsideAssets,
    AttachmentTypeNotAllowed,
    AddressNotAllowed,
    /// An address of this computer or of the local network.
    PrivateAddress,
    TooManyRedirects,
    PageNotHtml,
    PageBadStatus,
    PageEncodingUnsupported,
    PageHasNoTitle,
    PageNetworkFailed,
    PageTimeout,
    VaultNotKnown,
    VaultFolderMissing,
    /// The copy of an attachment was not written where the person chose.
    SaveFailed,
    /// Everything else: the system could not be asked, or did not do it.
    OpenFailed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
pub struct ExternalError {
    pub code: ExternalErrorCode,
    /// For the logs only; may contain paths. Never shown.
    pub detail: String,
}

impl ExternalError {
    /// A failure without a code of its own.
    pub fn failed(detail: impl std::fmt::Display) -> Self {
        Self {
            code: ExternalErrorCode::OpenFailed,
            detail: detail.to_string(),
        }
    }
}

impl From<ExternalErrorCode> for ExternalError {
    fn from(code: ExternalErrorCode) -> Self {
        Self {
            code,
            detail: String::new(),
        }
    }
}

impl From<amby_core::file_error::FileError> for ExternalError {
    fn from(error: amby_core::file_error::FileError) -> Self {
        Self::failed(error.message)
    }
}

impl From<amby_core::vault_context::NoVaultOpen> for ExternalError {
    fn from(error: amby_core::vault_context::NoVaultOpen) -> Self {
        Self::failed(error.to_string())
    }
}

/// The folder of the app data still answers with a sentence.
impl From<String> for ExternalError {
    fn from(detail: String) -> Self {
        Self::failed(detail)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_interface_gets_the_code_apart_from_the_detail() {
        let refused = ExternalError::from(ExternalErrorCode::AttachmentNotFound);
        assert_eq!(
            serde_json::to_value(refused).unwrap(),
            serde_json::json!({ "code": "AttachmentNotFound", "detail": "" })
        );
        // A sentence with the name of a file decides nothing.
        let failed = ExternalError::from("Path escapes vault: /v/PageTimeout.pdf".to_string());
        assert_eq!(failed.code, ExternalErrorCode::OpenFailed);
        assert_eq!(failed.detail, "Path escapes vault: /v/PageTimeout.pdf");
    }
}
