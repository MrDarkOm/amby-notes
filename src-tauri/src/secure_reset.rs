//! The explicit "reset secure storage" action (Android). When the Keystore key is permanently
//! broken, the sync sign-in and the saved AI keys can be neither read nor replaced; this empties
//! exactly those two Keystore-backed stores and starts them over.
//!
//! It touches nothing else: no vault file, no `.amby` data, no recovery data. The running sync
//! session is stopped first so nothing keeps using secrets that are about to be deleted.

use crate::credentials::AiCredentials;
use crate::sync::service::SyncService;
use crate::sync::types::SyncError;

/// Stops the sync session, then empties the sync secrets (and the local connection record) and the
/// AI keys. Both stores are always attempted; the first failure is returned, as a machine code.
pub(crate) fn reset_secure_storage(
    stop_sync: impl FnOnce(),
    sync: &SyncService,
    ai: &AiCredentials,
) -> Result<(), SyncError> {
    stop_sync();
    let sync_result = sync.wipe_secure_storage();
    let ai_result = ai
        .wipe()
        .map_err(|_| SyncError::new("keychain_unavailable"));
    sync_result.and(ai_result)
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::path::Path;
    use std::sync::Arc;

    use super::*;
    use crate::sync::connection::ConnectionStore;
    use crate::sync::secrets::{SecretStore, SECRET_ACCOUNT_KEY, SECRET_DEVICE_TOKEN};
    use crate::sync::test_support::{Device, TempVault};

    fn snapshot(root: &Path) -> Vec<(String, Vec<u8>)> {
        let mut files = Vec::new();
        let mut stack = vec![root.to_path_buf()];
        while let Some(dir) = stack.pop() {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    stack.push(path);
                } else {
                    let rel = path.strip_prefix(root).unwrap().display().to_string();
                    files.push((rel, std::fs::read(&path).unwrap()));
                }
            }
        }
        files.sort();
        files
    }

    fn ai_store() -> Arc<crate::sync::test_support::MemorySecrets> {
        let store = Arc::new(crate::sync::test_support::MemorySecrets::default());
        store.set("credential-1", "sk-secret").unwrap();
        store
    }

    #[test]
    fn both_stores_are_emptied_sync_is_stopped_first_and_the_vault_is_untouched() {
        let vault = TempVault::new("secure-reset");
        vault.put("Note.md", b"# Note\r\nbody\xEF\xBB\xBF");
        vault.put(".amby/recovery/draft.md", b"recovered text");
        vault.put(".amby/sync/state.json", b"{\"keep\":true}");
        let before = snapshot(&vault.root);

        let device = Device::new();
        device.secrets.set(SECRET_ACCOUNT_KEY, "ak").unwrap();
        device.secrets.set(SECRET_DEVICE_TOKEN, "token").unwrap();
        let ai_secrets = ai_store();
        let ai = AiCredentials::over(ai_secrets.clone());

        let log = RefCell::new(Vec::new());
        let stopped_with_secrets_present = RefCell::new(false);
        reset_secure_storage(
            || {
                log.borrow_mut().push("stop");
                *stopped_with_secrets_present.borrow_mut() =
                    device.secrets.peek(SECRET_ACCOUNT_KEY).is_some()
                        && ai_secrets.peek("credential-1").is_some();
            },
            &device.service,
            &ai,
        )
        .unwrap();

        assert_eq!(*log.borrow(), vec!["stop"]);
        assert!(
            *stopped_with_secrets_present.borrow(),
            "sync must stop before any secret is deleted"
        );
        assert_eq!(device.secrets.len(), 0);
        assert_eq!(ai_secrets.len(), 0);
        assert!(device.connection.load().unwrap().is_none());
        assert_eq!(snapshot(&vault.root), before);
    }

    #[test]
    fn a_failing_sync_store_still_resets_the_ai_store_and_reports_a_code() {
        let device = Device::new();
        device
            .secrets
            .fail
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let ai_secrets = ai_store();
        let ai = AiCredentials::over(ai_secrets.clone());

        let error = reset_secure_storage(|| {}, &device.service, &ai).unwrap_err();

        assert_eq!(error.code, "keychain_unavailable");
        assert_eq!(ai_secrets.len(), 0);
    }

    #[test]
    fn a_failing_ai_store_is_reported_after_the_sync_store_was_reset() {
        let device = Device::new();
        device.secrets.set(SECRET_ACCOUNT_KEY, "ak").unwrap();
        let ai_secrets = ai_store();
        ai_secrets
            .fail
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let ai = AiCredentials::over(ai_secrets);

        let error = reset_secure_storage(|| {}, &device.service, &ai).unwrap_err();

        assert_eq!(error.code, "keychain_unavailable");
        assert_eq!(device.secrets.len(), 0);
    }
}
