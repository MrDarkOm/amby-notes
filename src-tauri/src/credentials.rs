//! OS Keychain / Credential Manager integration for AI provider API keys.
//!
//! Keys are stored securely in the platform credential manager (macOS Keychain,
//! Windows Credential Manager, Linux Secret Service) under the service name
//! `com.ambynotes.ai` keyed by `credential_id` (a stable UUID) in regular profiles.
//! Isolated profiles keep their keys in memory.
//! Plaintext secrets are never stored in settings.json or exposed in full to the renderer.

use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::sync::secrets::{self, SecretError, SecretStore};

pub const SERVICE_NAME: &str = "com.ambynotes.ai";
const KEYCHAIN_ERROR: &str = "OS credential storage unavailable";

/// The Android Keystore store name for AI keys: its own SharedPreferences file and Keystore alias
/// (`keyring-amby-ai`), apart from the sync secrets (`amby-secrets`), so names cannot collide.
#[cfg(any(target_os = "android", test))]
const ANDROID_STORE_NAME: &str = "amby-ai";

/// The desktop key store of one service (AI keys, plugin keys). OS errors are kept at this boundary because they
/// can contain credential attributes.
#[cfg(not(target_os = "android"))]
pub(crate) struct KeyringCredentials {
    service: &'static str,
}

#[cfg(not(target_os = "android"))]
impl KeyringCredentials {
    pub(crate) fn new(service: &'static str) -> Self {
        Self { service }
    }

    fn entry(&self, name: &str) -> keyring::Result<keyring::Entry> {
        keyring::Entry::new(self.service, name)
    }
}

#[cfg(not(target_os = "android"))]
impl SecretStore for KeyringCredentials {
    fn get(&self, name: &str) -> Result<Option<String>, SecretError> {
        match crate::keychain_access::access(true, || self.entry(name)?.get_password()) {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(SecretError),
        }
    }

    fn set(&self, name: &str, secret: &str) -> Result<(), SecretError> {
        crate::keychain_access::access(true, || self.entry(name)?.set_password(secret))
            .map_err(|_| SecretError)?;
        // A fresh entry must see the stored value. This also detects entry-local mock storage.
        match self.get(name)? {
            Some(stored) if stored == secret => Ok(()),
            _ => Err(SecretError),
        }
    }

    fn delete(&self, name: &str) -> Result<(), SecretError> {
        match crate::keychain_access::access(true, || self.entry(name)?.delete_credential()) {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(SecretError),
        }
    }
}

/// The system store of regular profiles: keyring on desktop, the Android Keystore on Android
/// (keyring v3 has no Android backend and would silently keep keys in memory only).
#[cfg(not(target_os = "android"))]
fn system_store() -> KeyringCredentials {
    KeyringCredentials::new(SERVICE_NAME)
}
#[cfg(target_os = "android")]
fn system_store() -> crate::sync::secrets_android::AndroidKeystoreSecrets {
    crate::sync::secrets_android::AndroidKeystoreSecrets::new(ANDROID_STORE_NAME, SERVICE_NAME)
}

pub struct AiCredentials(Arc<dyn SecretStore>);

impl AiCredentials {
    pub(crate) fn for_profile(isolated: bool) -> Self {
        Self(secrets::for_profile(isolated, system_store))
    }

    pub(crate) fn get(&self, name: &str) -> Result<Option<String>, SecretError> {
        self.0.get(name)
    }

    fn store(&self, name: &str, secret: &str) -> Result<(), String> {
        if secret.trim().is_empty() {
            return self.delete(name);
        }
        self.0.set(name, secret).map_err(|_| KEYCHAIN_ERROR.into())
    }

    pub(crate) fn delete(&self, name: &str) -> Result<(), String> {
        self.0.delete(name).map_err(|_| KEYCHAIN_ERROR.into())
    }

    /// Empties the AI key store and starts it over; only the explicit "reset secure storage"
    /// action uses this.
    #[cfg(any(target_os = "android", test))]
    pub(crate) fn wipe(&self) -> Result<(), SecretError> {
        self.0.wipe()
    }

    /// A store over given secrets (tests).
    #[cfg(test)]
    pub(crate) fn over(store: Arc<dyn SecretStore>) -> Self {
        Self(store)
    }

    fn inspect(&self, name: &str) -> Result<CredentialInfo, String> {
        let secret = self.get(name).map_err(|_| KEYCHAIN_ERROR)?;
        Ok(CredentialInfo {
            exists: secret.is_some(),
            masked: secret.as_deref().map(mask_key),
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CredentialInfo {
    pub exists: bool,
    pub masked: Option<String>,
}

pub fn mask_key(secret: &str) -> String {
    let trimmed = secret.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 8 {
        return "••••••••".to_string();
    }
    let prefix: String = chars[..3].iter().collect();
    let suffix: String = chars[chars.len() - 4..].iter().collect();
    format!("{prefix}••••{suffix}")
}

#[tauri::command]
#[specta::specta]
pub fn store_ai_credential(
    credentials: tauri::State<AiCredentials>,
    credential_id: String,
    secret: String,
) -> Result<(), String> {
    let _guard = crate::app_data::lock_app_data_writes()?;
    credentials.store(&credential_id, &secret)
}

#[tauri::command]
#[specta::specta]
pub fn delete_ai_credential(
    credentials: tauri::State<AiCredentials>,
    credential_id: String,
) -> Result<(), String> {
    let _guard = crate::app_data::lock_app_data_writes()?;
    credentials.delete(&credential_id)
}

/// Whether any section of AI settings still names the credential. A section that cannot be read
/// with certainty makes the answer an error: a key is never deleted on a guess.
fn credential_referenced(
    sections: &[serde_json::Value],
    credential_id: &str,
) -> Result<bool, String> {
    if sections.is_empty() {
        return Err("corruptAiSettings".into());
    }
    let mut referenced = false;
    for section in sections {
        let ai = section.as_object().ok_or("corruptAiSettings")?;
        if ai.get("version").is_some_and(|version| version != 1) {
            return Err("unsupportedAiVersion".into());
        }
        let items = if ai.contains_key("version") {
            ai.get("connections")
        } else {
            ai.get("models")
        }
        .and_then(serde_json::Value::as_array)
        .ok_or("corruptAiSettings")?;
        if items.iter().any(|item| {
            !item.is_object()
                || item
                    .get("credentialId")
                    .is_some_and(|id| !id.is_null() && !id.is_string())
        }) {
            return Err("corruptAiSettings".into());
        }
        referenced |= items.iter().any(|item| {
            item.get("credentialId").and_then(serde_json::Value::as_str) == Some(credential_id)
        });
    }
    Ok(referenced)
}

/// Delete only after rechecking references while settings writes are locked.
#[tauri::command]
#[specta::specta]
pub fn delete_unreferenced_ai_credential(
    app: tauri::AppHandle,
    credentials: tauri::State<AiCredentials>,
    credential_id: String,
) -> Result<bool, String> {
    let _guard = crate::app_data::lock_app_data_writes()?;
    let root = crate::app_data::app_root(&app)?;
    let sections = crate::ai::connections::credential_sections(&root)?;
    if credential_referenced(&sections, &credential_id)? {
        return Ok(false);
    }
    credentials.delete(&credential_id)?;
    Ok(true)
}

#[tauri::command]
#[specta::specta]
pub fn inspect_ai_credential(
    credentials: tauri::State<AiCredentials>,
    credential_id: String,
) -> Result<CredentialInfo, String> {
    credentials.inspect(&credential_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn isolated_ai_credentials_use_only_the_profile_store() {
        use crate::sync::secrets::{for_profile, SecretError, SecretStore};
        use std::sync::{Arc, Mutex};

        #[derive(Default)]
        struct RecordingStore(Mutex<Vec<&'static str>>);
        impl SecretStore for Arc<RecordingStore> {
            fn get(&self, _: &str) -> Result<Option<String>, SecretError> {
                self.0.lock().unwrap().push("read");
                Ok(Some("real-secret-4321".into()))
            }
            fn set(&self, _: &str, _: &str) -> Result<(), SecretError> {
                self.0.lock().unwrap().push("write");
                Ok(())
            }
            fn delete(&self, _: &str) -> Result<(), SecretError> {
                self.0.lock().unwrap().push("delete");
                Ok(())
            }
        }

        let system = Arc::new(RecordingStore::default());
        let isolated = AiCredentials(for_profile(true, || system.clone()));
        let other_profile = AiCredentials(for_profile(true, || system.clone()));
        assert!(!isolated.inspect("same-id").unwrap().exists);
        isolated.store("same-id", "test-secret-1234").unwrap();
        assert_eq!(
            isolated.get("same-id").unwrap().as_deref(),
            Some("test-secret-1234")
        );
        assert_eq!(
            isolated.inspect("same-id").unwrap().masked.as_deref(),
            Some("tes••••1234")
        );
        assert!(!other_profile.inspect("same-id").unwrap().exists);
        isolated.store("same-id", "  ").unwrap();
        assert!(!isolated.inspect("same-id").unwrap().exists);
        isolated.store("same-id", "another-test-key").unwrap();
        isolated.delete("same-id").unwrap();
        assert!(!isolated.inspect("same-id").unwrap().exists);
        assert!(system.0.lock().unwrap().is_empty());

        let normal = AiCredentials(for_profile(false, || system.clone()));
        assert_eq!(
            normal.inspect("same-id").unwrap().masked.as_deref(),
            Some("rea••••4321")
        );
        normal.store("same-id", "new-key").unwrap();
        normal.delete("same-id").unwrap();
        assert_eq!(*system.0.lock().unwrap(), ["read", "write", "delete"]);
    }

    #[test]
    fn the_ai_store_meets_the_shared_store_contract() {
        let store = AiCredentials::for_profile(true);
        crate::sync::secrets::store_contract_tests::contract(store.0.as_ref());
    }

    #[test]
    fn ai_and_sync_secrets_never_share_a_namespace() {
        assert_eq!(SERVICE_NAME, "com.ambynotes.ai");
        assert_ne!(SERVICE_NAME, crate::sync::secrets::KEYRING_SERVICE);
        assert_eq!(ANDROID_STORE_NAME, "amby-ai");
        assert_ne!(ANDROID_STORE_NAME, "amby-secrets");
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn the_desktop_store_keeps_the_service_and_entry_names() {
        let entry = KeyringCredentials::new(SERVICE_NAME)
            .entry("some-credential-id")
            .unwrap();
        #[cfg(target_os = "macos")]
        {
            let credential = entry
                .get_credential()
                .downcast_ref::<keyring::macos::MacCredential>()
                .unwrap();
            assert_eq!(credential.service, "com.ambynotes.ai");
            assert_eq!(credential.account, "some-credential-id");
        }
        #[cfg(target_os = "linux")]
        {
            let credential = entry
                .get_credential()
                .downcast_ref::<keyring::secret_service::SsCredential>()
                .unwrap();
            assert_eq!(credential.attributes["service"], "com.ambynotes.ai");
            assert_eq!(credential.attributes["username"], "some-credential-id");
        }
    }

    #[test]
    fn test_mask_key() {
        assert_eq!(mask_key(""), "");
        assert_eq!(mask_key("12345"), "••••••••");
        assert_eq!(mask_key("sk-ant-api03-abcdef1234"), "sk-••••1234");
        assert_eq!(mask_key("🔑абвгдеёжз"), "🔑аб••••еёжз");
        assert_eq!(mask_key("ключ"), "••••••••");
    }

    #[test]
    fn native_backend_is_configured() {
        // Constructing the macOS/Windows credential does not read or write a secret.
        // These references also prevent removing the required backend Cargo features.
        #[cfg(target_os = "macos")]
        assert!(keyring::Entry::new(SERVICE_NAME, "backend-type-check")
            .unwrap()
            .get_credential()
            .is::<keyring::macos::MacCredential>());
        #[cfg(target_os = "windows")]
        assert!(keyring::Entry::new(SERVICE_NAME, "backend-type-check")
            .unwrap()
            .get_credential()
            .is::<keyring::windows::WinCredential>());
        #[cfg(target_os = "linux")]
        assert_eq!(
            std::any::TypeId::of::<keyring::default::SsCredential>(),
            std::any::TypeId::of::<keyring::secret_service::SsCredential>()
        );
    }

    #[test]
    fn inspect_distinguishes_missing_from_storage_failure_without_leaking_details() {
        struct Unavailable;
        impl SecretStore for Unavailable {
            fn get(&self, _: &str) -> Result<Option<String>, SecretError> {
                Err(SecretError)
            }
            fn set(&self, _: &str, _: &str) -> Result<(), SecretError> {
                Err(SecretError)
            }
            fn delete(&self, _: &str) -> Result<(), SecretError> {
                Err(SecretError)
            }
        }

        let missing = AiCredentials::for_profile(true).inspect("missing").unwrap();
        assert!(!missing.exists);
        assert!(missing.masked.is_none());
        let unavailable = AiCredentials(Arc::new(Unavailable));
        assert_eq!(unavailable.inspect("unknown").unwrap_err(), KEYCHAIN_ERROR);
    }

    #[cfg(target_os = "windows")]
    #[test]
    #[ignore = "writes and removes one uniquely named synthetic Windows Credential Manager entry"]
    fn windows_credential_manager_round_trip_and_delete() {
        struct Cleanup(String);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = AiCredentials::for_profile(false).delete(&self.0);
            }
        }

        let credential_id = format!(
            "amby-windows-smoke-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let cleanup = Cleanup(credential_id.clone());
        let synthetic_secret = "amby-synthetic-key-123456789";

        let credentials = AiCredentials::for_profile(false);
        credentials.store(&credential_id, synthetic_secret).unwrap();
        let info = credentials.inspect(&credential_id).unwrap();
        assert!(info.exists);
        assert_eq!(info.masked.as_deref(), Some("amb••••6789"));
        assert_eq!(
            credentials.get(&credential_id).unwrap().as_deref(),
            Some(synthetic_secret)
        );

        credentials.delete(&credential_id).unwrap();
        let info = credentials.inspect(&credential_id).unwrap();
        assert!(!info.exists);
        assert!(info.masked.is_none());
        std::mem::forget(cleanup);
    }

    #[test]
    fn a_credential_is_referenced_by_the_connections_file_or_the_older_section() {
        use serde_json::json;
        let file = json!({"version":1,"connections":[{"id":"c","credentialId":"k1"}],"models":[]});
        let older = json!({"models":[{"id":"m","provider":"openai","credentialId":"k2"}]});
        let both = [file.clone(), older.clone()];
        assert!(credential_referenced(&both, "k1").unwrap());
        assert!(credential_referenced(&both, "k2").unwrap());
        assert!(!credential_referenced(&both, "k3").unwrap());
        assert_eq!(
            credential_referenced(&[], "k1").unwrap_err(),
            "corruptAiSettings"
        );
        let broken = json!({"models":[{"credentialId":7}]});
        assert_eq!(
            credential_referenced(&[file, broken], "k3").unwrap_err(),
            "corruptAiSettings"
        );
    }
}
