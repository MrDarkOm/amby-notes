//! The sync secrets on Android: `android-native-keyring-store` over `keyring-core`. Each secret is
//! AES-256-GCM encrypted by a non-exportable Android Keystore key (no user authentication) and the
//! ciphertext lives in the app-private SharedPreferences file `keyring-amby-secrets`.
//!
//! keyring v3, which the desktop uses, has no Android backend and would keep secrets in memory only.
//! Like [`super::secrets::KeyringStore`], no platform detail is copied into an error, and nothing
//! here logs a value.

use std::collections::HashMap;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{Arc, Mutex};

use android_native_keyring_store::Store;
use keyring_core::api::CredentialStoreApi;
use keyring_core::{Entry, Error};

use super::secrets::{SecretError, SecretStore, KEYRING_SERVICE};

/// The sync store name; its SharedPreferences file and its Keystore alias are `keyring-amby-secrets`.
const STORE_NAME: &str = "amby-secrets";

/// The Android Keystore secret store. The store is opened on first use (the Android context is set
/// up by tao when the activity is created) and an open failure is not remembered, so it is retried.
pub struct AndroidKeystoreSecrets {
    store_name: &'static str,
    service: &'static str,
    store: Mutex<Option<Arc<Store>>>,
}

impl Default for AndroidKeystoreSecrets {
    /// The sync secrets store.
    fn default() -> Self {
        Self::new(STORE_NAME, KEYRING_SERVICE)
    }
}

impl AndroidKeystoreSecrets {
    /// A store with its own SharedPreferences file and Keystore alias (`keyring-<store_name>`),
    /// so two stores never share a namespace.
    pub fn new(store_name: &'static str, service: &'static str) -> Self {
        Self {
            store_name,
            service,
            store: Mutex::new(None),
        }
    }

    fn entry(&self, name: &str) -> Result<Entry, SecretError> {
        let mut slot = self.store.lock().map_err(|_| SecretError)?;
        let store = match slot.as_ref() {
            Some(store) => store.clone(),
            None => {
                // `ndk-context` panics when the context was never initialised.
                let opened = catch_unwind(AssertUnwindSafe(|| {
                    Store::new_with_configuration(&HashMap::from([("name", self.store_name)]))
                }))
                .map_err(|_| SecretError)?
                .map_err(|_| SecretError)?;
                *slot = Some(opened.clone());
                opened
            }
        };
        drop(slot);
        store
            .build(self.service, name, None)
            .map_err(|_| SecretError)
    }
}

impl SecretStore for AndroidKeystoreSecrets {
    fn get(&self, name: &str) -> Result<Option<String>, SecretError> {
        match self.entry(name)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(Error::NoEntry) => Ok(None),
            Err(_) => Err(SecretError),
        }
    }

    fn set(&self, name: &str, value: &str) -> Result<(), SecretError> {
        self.entry(name)?
            .set_password(value)
            .map_err(|_| SecretError)?;
        // A fresh read must see the exact stored value.
        match self.get(name)? {
            Some(stored) if stored == value => Ok(()),
            _ => Err(SecretError),
        }
    }

    fn delete(&self, name: &str) -> Result<(), SecretError> {
        match self.entry(name)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(_) => Err(SecretError),
        }
    }
}
