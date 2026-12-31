//! The sync secrets on Android: `android-native-keyring-store` over `keyring-core`. Each secret is
//! AES-256-GCM encrypted by a non-exportable Android Keystore key (no user authentication) and the
//! ciphertext lives in the app-private SharedPreferences file `keyring-amby-secrets`.
//!
//! keyring v3, which the desktop uses, has no Android backend and would keep secrets in memory only.
//! A failure is classified once, by [`classify_failure`]: an entry that exists but can never be
//! decrypted or decoded (bad tag, bad payload, a Keystore key that is gone) is corrupt, so a new
//! sign-in replaces it and a sign-out removes it; anything that may pass is unavailable and never
//! overwrites or removes a secret that might still be readable.
//!
//! Like [`super::secrets::KeyringStore`], no platform detail is copied into an error, and nothing
//! here logs a value.

use std::collections::HashMap;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{Arc, Mutex};

use android_native_keyring_store::Store;
use keyring_core::api::CredentialStoreApi;
use keyring_core::{Entry, Error};

use super::secrets::{
    classify_failure, FailureVerdict, KeyringFailure, SecretError, SecretFault, SecretStore,
    KEYRING_SERVICE,
};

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

    fn open(&self) -> Result<Arc<Store>, SecretFault> {
        let mut slot = self.store.lock().map_err(|_| SecretFault::Unavailable)?;
        if let Some(store) = slot.as_ref() {
            return Ok(store.clone());
        }
        // `ndk-context` panics when the context was never initialised.
        let opened = catch_unwind(AssertUnwindSafe(|| {
            Store::new_with_configuration(&HashMap::from([("name", self.store_name)]))
        }))
        .map_err(|_| SecretFault::Unavailable)?
        .map_err(|error| fault_of(&error))?;
        *slot = Some(opened.clone());
        Ok(opened)
    }

    fn entry(&self, name: &str) -> Result<Entry, SecretFault> {
        self.open()?
            .build(self.service, name, None)
            .map_err(|error| fault_of(&error))
    }

    /// Deletes the whole store: its SharedPreferences file and Keystore key. Only for a store whose
    /// Keystore key is gone, where every entry is permanently undecryptable and `Store::delete`
    /// is the crate's own way out. A store opened in this run is in use and is never deleted.
    fn reset(&self) -> Result<(), SecretFault> {
        let mut slot = self.store.lock().map_err(|_| SecretFault::Unavailable)?;
        if slot.is_some() {
            return Err(SecretFault::Unavailable);
        }
        catch_unwind(AssertUnwindSafe(|| self.delete_store(false)))
            .map_err(|_| SecretFault::Unavailable)??;
        *slot = None;
        Ok(())
    }

    /// Deletes a store that is not open. The crate finds a store by the settings in its file, so when
    /// the file is lost or unreadable it reports "nothing to delete" and leaves the Keystore key,
    /// and that key then stops every new store. No entry can be read without the file, so the
    /// remains are removed here. `damaged` also covers a file whose settings are not readable.
    fn delete_store(&self, damaged: bool) -> Result<(), SecretFault> {
        match Store::delete(&HashMap::from([("name", self.store_name)])) {
            Ok(true) => Ok(()),
            Ok(false) => remove_remains(self.store_name),
            Err(Error::BadStoreFormat(_)) if damaged => remove_remains(self.store_name),
            Err(_) => Err(SecretFault::Unavailable),
        }
    }

    fn try_set(&self, name: &str, value: &str) -> Result<(), SecretFault> {
        self.entry(name)?
            .set_password(value)
            .map_err(|error| fault_of(&error))?;
        // A fresh read must see the exact stored value.
        match self.get_checked(name)? {
            Some(stored) if stored == value => Ok(()),
            _ => Err(SecretFault::Unavailable),
        }
    }
}

/// Deletes the Keystore key and the SharedPreferences file of a store, whatever is left of them.
fn remove_remains(store_name: &str) -> Result<(), SecretFault> {
    let name = format!("keyring-{store_name}");
    let context = ndk_context::android_context();
    // SAFETY: tao initialises ndk-context with the process-wide VM and a global reference to the
    // activity before any command runs; `android_context` panics when it has not.
    let vm = unsafe { jni::JavaVM::from_raw(context.vm().cast()) }
        .map_err(|_| SecretFault::Unavailable)?;
    let activity = unsafe { jni::objects::JObject::from_raw(context.context().cast()) };
    let mut env = vm
        .attach_current_thread()
        .map_err(|_| SecretFault::Unavailable)?;
    let removed = env.with_local_frame(16, |env| -> jni::errors::Result<()> {
        let provider = env.new_string("AndroidKeyStore")?;
        let name = env.new_string(&name)?;
        let keystore = env
            .call_static_method(
                "java/security/KeyStore",
                "getInstance",
                "(Ljava/lang/String;)Ljava/security/KeyStore;",
                &[(&provider).into()],
            )?
            .l()?;
        let no_parameters = jni::objects::JObject::null();
        env.call_method(
            &keystore,
            "load",
            "(Ljava/security/KeyStore$LoadStoreParameter;)V",
            &[(&no_parameters).into()],
        )?;
        env.call_method(
            &keystore,
            "deleteEntry",
            "(Ljava/lang/String;)V",
            &[(&name).into()],
        )?;
        env.call_method(
            &activity,
            "deleteSharedPreferences",
            "(Ljava/lang/String;)Z",
            &[(&name).into()],
        )?;
        Ok(())
    });
    if removed.is_err() {
        // A Java exception left pending would break the next call on this thread.
        let _ = env.exception_clear();
    }
    removed.map_err(|_| SecretFault::Unavailable)
}

/// What a keyring-core error means; the mapping itself is [`classify_failure`].
fn fault_of(error: &Error) -> SecretFault {
    let failure = match error {
        Error::NoEntry => KeyringFailure::NoEntry,
        Error::BadEncoding(_) => KeyringFailure::BadEncoding,
        Error::BadDataFormat(..) => KeyringFailure::BadDataFormat,
        Error::BadStoreFormat(_) => KeyringFailure::BadStoreFormat,
        Error::NoStorageAccess(_) => KeyringFailure::NoStorageAccess,
        Error::PlatformFailure(_) => KeyringFailure::PlatformFailure,
        _ => KeyringFailure::Other,
    };
    match classify_failure(failure) {
        FailureVerdict::Corrupt => SecretFault::Corrupt,
        FailureVerdict::Absent | FailureVerdict::Unavailable => SecretFault::Unavailable,
    }
}

impl SecretStore for AndroidKeystoreSecrets {
    fn get(&self, name: &str) -> Result<Option<String>, SecretError> {
        self.get_checked(name).map_err(|_| SecretError)
    }

    fn get_checked(&self, name: &str) -> Result<Option<String>, SecretFault> {
        match self.entry(name)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(Error::NoEntry) => Ok(None),
            Err(error) => Err(fault_of(&error)),
        }
    }

    fn set(&self, name: &str, value: &str) -> Result<(), SecretError> {
        match self.try_set(name, value) {
            Ok(()) => Ok(()),
            // The Keystore key is gone, so nothing in the store can be read again: start it over.
            Err(SecretFault::Corrupt) => {
                self.reset().map_err(|_| SecretError)?;
                self.try_set(name, value).map_err(|_| SecretError)
            }
            Err(SecretFault::Unavailable) => Err(SecretError),
        }
    }

    fn wipe(&self) -> Result<(), SecretError> {
        // The Android crate retains opened vaults globally, even after dropping Store.
        // Its delete-by-name operation refuses those vaults. Enumerating IDs and deleting
        // their entries requires no decryption and stays within this dedicated namespace.
        let slot = self.store.lock().map_err(|_| SecretError)?;
        catch_unwind(AssertUnwindSafe(|| {
            if let Some(store) = slot.as_ref() {
                let all = HashMap::new();
                for entry in store.search(&all).map_err(|_| SecretError)? {
                    match entry.delete_credential() {
                        Ok(()) | Err(Error::NoEntry) => {}
                        Err(_) => return Err(SecretError),
                    }
                }
                if !store.search(&all).map_err(|_| SecretError)?.is_empty() {
                    return Err(SecretError);
                }
            } else {
                // A missing key, a missing file or a damaged one prevents opening the store at all.
                self.delete_store(true).map_err(|_| SecretError)?;
            }
            Ok(())
        }))
        .map_err(|_| SecretError)?
    }

    fn delete(&self, name: &str) -> Result<(), SecretError> {
        let entry = match self.entry(name) {
            Ok(entry) => entry,
            Err(SecretFault::Corrupt) => return self.reset().map_err(|_| SecretError),
            Err(SecretFault::Unavailable) => return Err(SecretError),
        };
        match entry.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(_) => Err(SecretError),
        }
    }
}
