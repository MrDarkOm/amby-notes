//! AK and the device token live only in the system key store (Р5): macOS Keychain, Windows
//! Credential Manager, Linux Secret Service, service `com.ambynotes.sync`. Not in the settings,
//! not in the vault. Like [`crate::credentials`], no platform detail is copied into an error.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use zeroize::Zeroizing;

/// The service name of the key store entries (Р5).
pub const KEYRING_SERVICE: &str = "com.ambynotes.sync";
/// The name of the entry with AK (64 hex characters).
pub const SECRET_ACCOUNT_KEY: &str = "account-key";
/// The name of the entry with the token of this device (64 hex characters, П5).
pub const SECRET_DEVICE_TOKEN: &str = "device-token";

/// The single key store entry that holds both secrets (JSON, see [`BundledSecrets`]).
pub const SECRET_BUNDLE: &str = "credentials";

/// The key store could not be used. Carries no detail on purpose.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SecretError;

/// A place for secrets. The real one is the system key store; tests use a memory one.
pub trait SecretStore: Send + Sync {
    /// The value of `name`, or `None` when there is no such entry.
    fn get(&self, name: &str) -> Result<Option<String>, SecretError>;
    /// Stores `value` under `name` and reads it back; anything else is an error (as
    /// `credentials::set_credential` does).
    fn set(&self, name: &str, value: &str) -> Result<(), SecretError>;
    /// Removes `name`; a missing entry is not an error.
    fn delete(&self, name: &str) -> Result<(), SecretError>;
    /// Like [`get`](Self::get) but says why a read failed: an entry that exists and can never be
    /// decrypted or decoded is `Corrupt`; anything that may pass (locked or busy store, I/O) is
    /// `Unavailable`. A store that cannot tell reports every failure as `Unavailable`.
    fn get_checked(&self, name: &str) -> Result<Option<String>, SecretFault> {
        self.get(name).map_err(|_| SecretFault::Unavailable)
    }
    /// Removes every entry and starts the store over, even when its key is permanently broken.
    /// Only the explicit "reset secure storage" action calls this; a store that cannot do it
    /// reports an error and keeps everything.
    fn wipe(&self) -> Result<(), SecretError> {
        Err(SecretError)
    }
}

/// Why a stored secret could not be read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SecretFault {
    /// The entry exists but is permanently unreadable (lost key, bad ciphertext, bad payload). A new
    /// sign-in may replace it and a sign-out may remove it: nothing readable is lost.
    Corrupt,
    /// The store failed or was denied; the secret may still be readable later, so nothing is
    /// replaced or removed.
    Unavailable,
}

/// The failure kinds of a keyring-core store, mirrored so the mapping below is platform
/// independent (the Android crates compile for Android only).
#[cfg(any(target_os = "android", test))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum KeyringFailure {
    NoEntry,
    BadEncoding,
    BadDataFormat,
    BadStoreFormat,
    NoStorageAccess,
    PlatformFailure,
    Other,
}

/// What a keyring-core failure means for a secret.
#[cfg(any(target_os = "android", test))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FailureVerdict {
    /// There is no entry.
    Absent,
    /// The entry exists and is permanently unreadable.
    Corrupt,
    /// May be transient; never overwrite or delete.
    Unavailable,
}

/// Maps a keyring-core failure to a verdict. Only errors that prove the stored data itself cannot
/// be decoded are corrupt: undecryptable ciphertext or payload (`BadDataFormat`, `BadEncoding`)
/// and a store whose Keystore key is gone or whose config is unreadable (`BadStoreFormat`).
/// `PlatformFailure` (JNI/Keystore exceptions, which cannot be told apart from a Keystore that is
/// temporarily unavailable) and `NoStorageAccess` stay unavailable.
#[cfg(any(target_os = "android", test))]
pub(crate) fn classify_failure(failure: KeyringFailure) -> FailureVerdict {
    match failure {
        KeyringFailure::NoEntry => FailureVerdict::Absent,
        KeyringFailure::BadEncoding
        | KeyringFailure::BadDataFormat
        | KeyringFailure::BadStoreFormat => FailureVerdict::Corrupt,
        KeyringFailure::NoStorageAccess
        | KeyringFailure::PlatformFailure
        | KeyringFailure::Other => FailureVerdict::Unavailable,
    }
}

/// Use process-local secrets for an isolated app-data root. The system store is
/// constructed only for the regular profile.
pub(crate) fn for_profile<S: SecretStore + 'static>(
    isolated: bool,
    system_store: impl FnOnce() -> S,
) -> Arc<dyn SecretStore> {
    if isolated {
        Arc::new(MemorySecrets::default())
    } else {
        Arc::new(system_store())
    }
}

#[derive(Default)]
struct MemorySecrets(Mutex<HashMap<String, Zeroizing<String>>>);

impl SecretStore for MemorySecrets {
    fn get(&self, name: &str) -> Result<Option<String>, SecretError> {
        let values = self.0.lock().map_err(|_| SecretError)?;
        Ok(values.get(name).map(|value| value.to_string()))
    }

    fn set(&self, name: &str, value: &str) -> Result<(), SecretError> {
        let mut values = self.0.lock().map_err(|_| SecretError)?;
        values.insert(name.to_owned(), Zeroizing::new(value.to_owned()));
        Ok(())
    }

    fn delete(&self, name: &str) -> Result<(), SecretError> {
        let mut values = self.0.lock().map_err(|_| SecretError)?;
        values.remove(name);
        Ok(())
    }

    fn wipe(&self) -> Result<(), SecretError> {
        self.0.lock().map_err(|_| SecretError)?.clear();
        Ok(())
    }
}

/// The system key store (`keyring`); desktop only, as keyring v3 is not built for Android.
#[cfg(not(target_os = "android"))]
#[derive(Debug, Default, Clone, Copy)]
pub struct KeyringStore;

/// The key store of the regular profile: `keyring` on desktop, the Android Keystore on Android
/// (keyring v3 has no Android backend and would silently keep secrets in memory only).
#[cfg(not(target_os = "android"))]
pub type SystemSecrets = KeyringStore;
#[cfg(target_os = "android")]
pub type SystemSecrets = super::secrets_android::AndroidKeystoreSecrets;

#[cfg(not(target_os = "android"))]
impl SecretStore for KeyringStore {
    fn get(&self, name: &str) -> Result<Option<String>, SecretError> {
        match crate::keychain_access::sync_access(|| {
            keyring::Entry::new(KEYRING_SERVICE, name)?.get_password()
        }) {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(SecretError),
        }
    }

    fn set(&self, name: &str, value: &str) -> Result<(), SecretError> {
        crate::keychain_access::sync_access(|| {
            keyring::Entry::new(KEYRING_SERVICE, name)?.set_password(value)
        })
        .map_err(|_| SecretError)?;
        // A fresh entry must see the exact stored value; this also catches a build that fell
        // back to entry-local mock storage.
        match self.get(name)? {
            Some(stored) if stored == value => Ok(()),
            _ => Err(SecretError),
        }
    }

    fn delete(&self, name: &str) -> Result<(), SecretError> {
        match crate::keychain_access::sync_access(|| {
            keyring::Entry::new(KEYRING_SERVICE, name)?.delete_credential()
        }) {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(SecretError),
        }
    }
}

/// A memory in front of a key store: each entry is read from the store once per run and then
/// served from memory; `set` and `delete` go through and update the memory. One lock covers the
/// store call as well, so concurrent readers wait for the first read instead of each starting one.
/// On macOS every read of the Keychain by a build that is not yet trusted shows a password prompt,
/// and the sync status is asked for often: without this memory the prompts queue up endlessly.
/// A failed read is not remembered, so a denied prompt can be retried.
pub struct CachedSecrets<S> {
    inner: S,
    memory: std::sync::Mutex<std::collections::HashMap<String, Option<Zeroizing<String>>>>,
}

impl<S: SecretStore> CachedSecrets<S> {
    pub fn new(inner: S) -> Self {
        Self {
            inner,
            memory: std::sync::Mutex::new(std::collections::HashMap::new()),
        }
    }

    fn memory(
        &self,
    ) -> std::sync::MutexGuard<'_, std::collections::HashMap<String, Option<Zeroizing<String>>>>
    {
        self.memory
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

impl<S: SecretStore> SecretStore for CachedSecrets<S> {
    fn get(&self, name: &str) -> Result<Option<String>, SecretError> {
        let mut memory = self.memory();
        if let Some(known) = memory.get(name) {
            return Ok(known.as_deref().cloned());
        }
        let value = self.inner.get(name)?;
        memory.insert(name.to_string(), value.clone().map(Zeroizing::new));
        Ok(value)
    }

    fn get_checked(&self, name: &str) -> Result<Option<String>, SecretFault> {
        let mut memory = self.memory();
        if let Some(known) = memory.get(name) {
            return Ok(known.as_deref().cloned());
        }
        let value = self.inner.get_checked(name)?;
        memory.insert(name.to_string(), value.clone().map(Zeroizing::new));
        Ok(value)
    }

    fn set(&self, name: &str, value: &str) -> Result<(), SecretError> {
        let mut memory = self.memory();
        memory.remove(name);
        self.inner.set(name, value)?;
        memory.insert(name.to_string(), Some(Zeroizing::new(value.to_string())));
        Ok(())
    }

    fn delete(&self, name: &str) -> Result<(), SecretError> {
        let mut memory = self.memory();
        memory.remove(name);
        self.inner.delete(name)?;
        memory.insert(name.to_string(), None);
        Ok(())
    }

    fn wipe(&self) -> Result<(), SecretError> {
        let mut memory = self.memory();
        memory.clear();
        self.inner.wipe()
    }
}

/// Both secrets as the one key store entry [`SECRET_BUNDLE`]: a small versioned JSON value
/// `{"v":1,"account_key":…,"device_token":…}`. One entry means one macOS Keychain prompt, not two.
/// Callers keep using the logical names [`SECRET_ACCOUNT_KEY`] and [`SECRET_DEVICE_TOKEN`].
///
/// The entry is read once per run (a failed read is not remembered, so a denied prompt can be
/// retried) and served from memory afterwards. One lock covers the store calls as well.
///
/// Migration from the former two entries never loses a sign-in: when the new entry is absent both
/// old ones are read, the new one is written and read back, and only then are the old ones deleted.
/// Any failure on the way keeps the old entries, and their values are still served this run. When the
/// new entry exists it wins and the old names are not even read; a leftover is removed on sign-out.
/// An unreadable new entry (bad JSON, unknown version) is never overwritten by a read: old entries,
/// if there are any, serve this run, otherwise reading fails; a new sign-in replaces it and a
/// sign-out removes it.
pub struct BundledSecrets<S> {
    inner: S,
    memory: std::sync::Mutex<Option<Bundle>>,
}

#[derive(Clone, Default, PartialEq, Eq)]
struct Bundle {
    account_key: Option<Zeroizing<String>>,
    device_token: Option<Zeroizing<String>>,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct StoredBundle {
    v: u32,
    account_key: Option<String>,
    device_token: Option<String>,
}

const BUNDLE_VERSION: u32 = 1;

/// Why the entry could not be loaded.
enum LoadError {
    /// The key store failed or was denied; nothing is known.
    Unavailable,
    /// The entry cannot be understood or decrypted and there is no old data to fall back on.
    Corrupt,
}

impl From<SecretFault> for LoadError {
    fn from(fault: SecretFault) -> Self {
        match fault {
            SecretFault::Corrupt => Self::Corrupt,
            SecretFault::Unavailable => Self::Unavailable,
        }
    }
}

impl Bundle {
    fn parse(raw: &str) -> Option<Self> {
        let stored: StoredBundle = serde_json::from_str(raw).ok()?;
        (stored.v == BUNDLE_VERSION).then_some(Self {
            account_key: stored.account_key.map(Zeroizing::new),
            device_token: stored.device_token.map(Zeroizing::new),
        })
    }

    fn to_json(&self) -> Zeroizing<String> {
        #[derive(serde::Serialize)]
        struct Borrowed<'a> {
            v: u32,
            account_key: Option<&'a str>,
            device_token: Option<&'a str>,
        }
        Zeroizing::new(
            serde_json::to_string(&Borrowed {
                v: BUNDLE_VERSION,
                account_key: self.account_key.as_ref().map(|key| key.as_str()),
                device_token: self.device_token.as_ref().map(|token| token.as_str()),
            })
            .unwrap_or_default(),
        )
    }

    fn is_empty(&self) -> bool {
        self.account_key.is_none() && self.device_token.is_none()
    }

    fn slot(&mut self, name: &str) -> Result<&mut Option<Zeroizing<String>>, SecretError> {
        match name {
            SECRET_ACCOUNT_KEY => Ok(&mut self.account_key),
            SECRET_DEVICE_TOKEN => Ok(&mut self.device_token),
            _ => Err(SecretError),
        }
    }
}

impl<S: SecretStore> BundledSecrets<S> {
    pub fn new(inner: S) -> Self {
        Self {
            inner,
            memory: std::sync::Mutex::new(None),
        }
    }

    fn read_old(&self) -> Result<Bundle, SecretFault> {
        Ok(Bundle {
            account_key: self
                .inner
                .get_checked(SECRET_ACCOUNT_KEY)?
                .map(Zeroizing::new),
            device_token: self
                .inner
                .get_checked(SECRET_DEVICE_TOKEN)?
                .map(Zeroizing::new),
        })
    }

    /// Writes the entry and reads it back; anything but the exact bundle is an error.
    fn write(&self, bundle: &Bundle) -> Result<(), SecretError> {
        self.inner.set(SECRET_BUNDLE, &bundle.to_json())?;
        match self
            .inner
            .get(SECRET_BUNDLE)?
            .as_deref()
            .and_then(Bundle::parse)
        {
            Some(stored) if stored == *bundle => Ok(()),
            _ => Err(SecretError),
        }
    }

    fn load(&self) -> Result<Bundle, LoadError> {
        match self.inner.get_checked(SECRET_BUNDLE) {
            Err(fault) => Err(LoadError::from(fault)),
            Ok(Some(raw)) => match Bundle::parse(&raw) {
                Some(bundle) => Ok(bundle),
                None => {
                    let old = self.read_old().map_err(LoadError::from)?;
                    if old.is_empty() {
                        Err(LoadError::Corrupt)
                    } else {
                        Ok(old)
                    }
                }
            },
            Ok(None) => {
                let old = self.read_old().map_err(LoadError::from)?;
                if !old.is_empty() && self.write(&old).is_ok() {
                    // Only a verified new entry lets the old ones go; a failure here is harmless.
                    let _ = self.inner.delete(SECRET_ACCOUNT_KEY);
                    let _ = self.inner.delete(SECRET_DEVICE_TOKEN);
                }
                Ok(old)
            }
        }
    }

    fn memory(&self) -> std::sync::MutexGuard<'_, Option<Bundle>> {
        self.memory
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// The remembered bundle, loading it first. `Corrupt` is `None` for callers that replace it.
    fn current(
        &self,
        memory: &mut Option<Bundle>,
        replace_corrupt: bool,
    ) -> Result<Bundle, SecretError> {
        if let Some(bundle) = memory.as_ref() {
            return Ok(bundle.clone());
        }
        match self.load() {
            Ok(bundle) => {
                *memory = Some(bundle.clone());
                Ok(bundle)
            }
            Err(LoadError::Corrupt) if replace_corrupt => Ok(Bundle::default()),
            Err(_) => Err(SecretError),
        }
    }
}

impl<S: SecretStore> SecretStore for BundledSecrets<S> {
    fn get(&self, name: &str) -> Result<Option<String>, SecretError> {
        Bundle::default().slot(name)?;
        let mut memory = self.memory();
        let mut bundle = self.current(&mut memory, false)?;
        Ok(bundle.slot(name)?.as_deref().cloned())
    }

    fn set(&self, name: &str, value: &str) -> Result<(), SecretError> {
        Bundle::default().slot(name)?;
        let mut memory = self.memory();
        let mut bundle = self.current(&mut memory, true)?;
        *bundle.slot(name)? = Some(Zeroizing::new(value.to_string()));
        self.write(&bundle)?;
        *memory = Some(bundle);
        Ok(())
    }

    fn delete(&self, name: &str) -> Result<(), SecretError> {
        Bundle::default().slot(name)?;
        let mut memory = self.memory();
        let mut bundle = self.current(&mut memory, true)?;
        *bundle.slot(name)? = None;
        if bundle.is_empty() {
            // Old names first: if one cannot be removed the new entry stays, so the leftover
            // can never come back as a sign-in after a sign-out.
            self.inner.delete(SECRET_ACCOUNT_KEY)?;
            self.inner.delete(SECRET_DEVICE_TOKEN)?;
            self.inner.delete(SECRET_BUNDLE)?;
        } else {
            self.write(&bundle)?;
        }
        *memory = Some(bundle);
        Ok(())
    }

    fn wipe(&self) -> Result<(), SecretError> {
        let mut memory = self.memory();
        *memory = None;
        self.inner.wipe()
    }
}

#[cfg(test)]
mod cached_tests {
    use super::{CachedSecrets, SecretError, SecretStore};
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    #[derive(Default)]
    struct Counting {
        values: Mutex<HashMap<String, String>>,
        reads: AtomicUsize,
        fail_reads: AtomicUsize,
    }

    impl SecretStore for Arc<Counting> {
        fn get(&self, name: &str) -> Result<Option<String>, SecretError> {
            self.reads.fetch_add(1, Ordering::SeqCst);
            if self.fail_reads.load(Ordering::SeqCst) > 0 {
                self.fail_reads.fetch_sub(1, Ordering::SeqCst);
                return Err(SecretError);
            }
            Ok(self.values.lock().unwrap().get(name).cloned())
        }
        fn set(&self, name: &str, value: &str) -> Result<(), SecretError> {
            self.values
                .lock()
                .unwrap()
                .insert(name.into(), value.into());
            Ok(())
        }
        fn delete(&self, name: &str) -> Result<(), SecretError> {
            self.values.lock().unwrap().remove(name);
            Ok(())
        }
    }

    #[test]
    fn the_store_is_read_once_per_entry_however_often_status_asks() {
        let store = Arc::new(Counting::default());
        store
            .values
            .lock()
            .unwrap()
            .insert("account-key".into(), "k".into());
        let cached = CachedSecrets::new(store.clone());
        for _ in 0..50 {
            assert_eq!(cached.get("account-key").unwrap().as_deref(), Some("k"));
            assert_eq!(cached.get("device-token").unwrap(), None);
        }
        assert_eq!(store.reads.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn concurrent_readers_wait_for_one_read() {
        let store = Arc::new(Counting::default());
        store
            .values
            .lock()
            .unwrap()
            .insert("device-token".into(), "t".into());
        let cached = Arc::new(CachedSecrets::new(store.clone()));
        let threads: Vec<_> = (0..16)
            .map(|_| {
                let cached = cached.clone();
                std::thread::spawn(move || cached.get("device-token").unwrap())
            })
            .collect();
        for thread in threads {
            assert_eq!(thread.join().unwrap().as_deref(), Some("t"));
        }
        assert_eq!(store.reads.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn set_and_delete_update_the_memory_and_a_failed_read_is_retried() {
        let store = Arc::new(Counting::default());
        let cached = CachedSecrets::new(store.clone());
        store.fail_reads.store(1, Ordering::SeqCst);
        assert!(cached.get("account-key").is_err());
        assert_eq!(cached.get("account-key").unwrap(), None);
        cached.set("account-key", "new").unwrap();
        assert_eq!(cached.get("account-key").unwrap().as_deref(), Some("new"));
        cached.delete("account-key").unwrap();
        assert_eq!(cached.get("account-key").unwrap(), None);
        assert_eq!(store.reads.load(Ordering::SeqCst), 2);
    }
}

#[cfg(test)]
mod bundled_tests {
    use super::{BundledSecrets, SecretError, SecretFault, SecretStore};
    use std::collections::{HashMap, HashSet};
    use std::sync::{Arc, Mutex};

    const AK: &str = "account-key";
    const TOKEN: &str = "device-token";
    const BUNDLE: &str = "credentials";

    /// A key store that records every physical call and can be told to fail or to lie.
    #[derive(Default)]
    struct Fake {
        values: Mutex<HashMap<String, String>>,
        reads: Mutex<Vec<String>>,
        deletes: Mutex<Vec<String>>,
        fail_get: Mutex<HashSet<String>>,
        fail_set: Mutex<HashSet<String>>,
        fail_delete: Mutex<HashSet<String>>,
        /// `get` fails for good; the failure is reported as corrupt, and `set` or `delete` of the
        /// name clears it (the entry was replaced or removed).
        corrupt: Mutex<HashSet<String>>,
        /// `set` reports success but stores nothing.
        lie_set: Mutex<HashSet<String>>,
    }

    impl SecretStore for Arc<Fake> {
        fn get_checked(&self, name: &str) -> Result<Option<String>, SecretFault> {
            self.reads.lock().unwrap().push(name.into());
            if self.corrupt.lock().unwrap().contains(name) {
                return Err(SecretFault::Corrupt);
            }
            if self.fail_get.lock().unwrap().contains(name) {
                return Err(SecretFault::Unavailable);
            }
            Ok(self.values.lock().unwrap().get(name).cloned())
        }
        fn get(&self, name: &str) -> Result<Option<String>, SecretError> {
            self.reads.lock().unwrap().push(name.into());
            if self.corrupt.lock().unwrap().contains(name)
                || self.fail_get.lock().unwrap().contains(name)
            {
                return Err(SecretError);
            }
            Ok(self.values.lock().unwrap().get(name).cloned())
        }
        fn set(&self, name: &str, value: &str) -> Result<(), SecretError> {
            if self.fail_set.lock().unwrap().contains(name) {
                return Err(SecretError);
            }
            if self.lie_set.lock().unwrap().contains(name) {
                return Ok(());
            }
            self.corrupt.lock().unwrap().remove(name);
            self.values
                .lock()
                .unwrap()
                .insert(name.into(), value.into());
            Ok(())
        }
        fn delete(&self, name: &str) -> Result<(), SecretError> {
            self.deletes.lock().unwrap().push(name.into());
            if self.fail_delete.lock().unwrap().contains(name) {
                return Err(SecretError);
            }
            self.corrupt.lock().unwrap().remove(name);
            self.values.lock().unwrap().remove(name);
            Ok(())
        }
    }

    impl Fake {
        fn put(&self, name: &str, value: &str) {
            self.values
                .lock()
                .unwrap()
                .insert(name.into(), value.into());
        }
        fn raw(&self, name: &str) -> Option<String> {
            self.values.lock().unwrap().get(name).cloned()
        }
        fn names(&self) -> Vec<String> {
            let mut names: Vec<_> = self.values.lock().unwrap().keys().cloned().collect();
            names.sort();
            names
        }
        fn read_count(&self) -> usize {
            self.reads.lock().unwrap().len()
        }
        fn failing(&self, which: &Mutex<HashSet<String>>, name: &str) {
            which.lock().unwrap().insert(name.into());
        }
    }

    fn bundle_json(ak: Option<&str>, token: Option<&str>) -> String {
        serde_json::json!({"v": 1, "account_key": ak, "device_token": token}).to_string()
    }

    fn fresh() -> (Arc<Fake>, BundledSecrets<Arc<Fake>>) {
        let fake = Arc::new(Fake::default());
        let secrets = BundledSecrets::new(fake.clone());
        (fake, secrets)
    }

    #[test]
    fn signing_in_writes_one_entry_and_no_legacy_ones() {
        let (fake, secrets) = fresh();
        secrets.set(AK, "ak1").unwrap();
        secrets.set(TOKEN, "tok1").unwrap();
        assert_eq!(fake.names(), vec![BUNDLE.to_string()]);
        let json: serde_json::Value = serde_json::from_str(&fake.raw(BUNDLE).unwrap()).unwrap();
        assert_eq!(json["v"], 1);
        assert_eq!(json["account_key"], "ak1");
        assert_eq!(json["device_token"], "tok1");
        // a new run sees both
        let next = BundledSecrets::new(fake.clone());
        assert_eq!(next.get(AK).unwrap().as_deref(), Some("ak1"));
        assert_eq!(next.get(TOKEN).unwrap().as_deref(), Some("tok1"));
    }

    #[test]
    fn the_entry_is_read_from_the_key_store_once_per_run() {
        let (fake, secrets) = fresh();
        fake.put(BUNDLE, &bundle_json(Some("ak1"), Some("tok1")));
        for _ in 0..50 {
            assert_eq!(secrets.get(AK).unwrap().as_deref(), Some("ak1"));
            assert_eq!(secrets.get(TOKEN).unwrap().as_deref(), Some("tok1"));
        }
        assert_eq!(fake.read_count(), 1);
    }

    #[test]
    fn nothing_stored_reads_as_signed_out_and_is_remembered() {
        let (fake, secrets) = fresh();
        assert_eq!(secrets.get(AK).unwrap(), None);
        assert_eq!(secrets.get(TOKEN).unwrap(), None);
        let after_first = fake.read_count();
        assert_eq!(secrets.get(AK).unwrap(), None);
        assert_eq!(fake.read_count(), after_first);
        assert!(fake.names().is_empty());
    }

    #[test]
    fn a_failed_read_is_not_remembered() {
        let (fake, secrets) = fresh();
        fake.put(BUNDLE, &bundle_json(Some("ak1"), Some("tok1")));
        fake.failing(&fake.fail_get, BUNDLE);
        assert!(secrets.get(AK).is_err());
        fake.fail_get.lock().unwrap().clear();
        assert_eq!(secrets.get(AK).unwrap().as_deref(), Some("ak1"));
    }

    #[test]
    fn two_old_entries_move_into_the_new_one_and_are_removed() {
        let (fake, secrets) = fresh();
        fake.put(AK, "ak1");
        fake.put(TOKEN, "tok1");
        assert_eq!(secrets.get(AK).unwrap().as_deref(), Some("ak1"));
        assert_eq!(secrets.get(TOKEN).unwrap().as_deref(), Some("tok1"));
        assert_eq!(fake.names(), vec![BUNDLE.to_string()]);
        let next = BundledSecrets::new(fake.clone());
        assert_eq!(next.get(AK).unwrap().as_deref(), Some("ak1"));
        assert_eq!(next.get(TOKEN).unwrap().as_deref(), Some("tok1"));
    }

    #[test]
    fn only_one_old_entry_migrates_what_there_is() {
        let (fake, secrets) = fresh();
        fake.put(TOKEN, "tok1");
        assert_eq!(secrets.get(AK).unwrap(), None);
        assert_eq!(secrets.get(TOKEN).unwrap().as_deref(), Some("tok1"));
        assert_eq!(fake.names(), vec![BUNDLE.to_string()]);
        let json: serde_json::Value = serde_json::from_str(&fake.raw(BUNDLE).unwrap()).unwrap();
        assert!(json["account_key"].is_null());
        assert_eq!(json["device_token"], "tok1");
    }

    #[test]
    fn old_entries_stay_when_the_new_one_cannot_be_written() {
        let (fake, secrets) = fresh();
        fake.put(AK, "ak1");
        fake.put(TOKEN, "tok1");
        fake.failing(&fake.fail_set, BUNDLE);
        assert_eq!(secrets.get(AK).unwrap().as_deref(), Some("ak1"));
        assert_eq!(secrets.get(TOKEN).unwrap().as_deref(), Some("tok1"));
        assert_eq!(fake.raw(AK).as_deref(), Some("ak1"));
        assert_eq!(fake.raw(TOKEN).as_deref(), Some("tok1"));
        assert!(fake.deletes.lock().unwrap().is_empty());
    }

    #[test]
    fn old_entries_stay_when_the_new_one_does_not_read_back() {
        let (fake, secrets) = fresh();
        fake.put(AK, "ak1");
        fake.put(TOKEN, "tok1");
        fake.failing(&fake.lie_set, BUNDLE);
        assert_eq!(secrets.get(AK).unwrap().as_deref(), Some("ak1"));
        assert_eq!(secrets.get(TOKEN).unwrap().as_deref(), Some("tok1"));
        assert_eq!(fake.raw(AK).as_deref(), Some("ak1"));
        assert_eq!(fake.raw(TOKEN).as_deref(), Some("tok1"));
        assert!(fake.deletes.lock().unwrap().is_empty());
    }

    #[test]
    fn a_failed_removal_of_old_entries_does_not_lose_the_sign_in() {
        let (fake, secrets) = fresh();
        fake.put(AK, "ak1");
        fake.put(TOKEN, "tok1");
        fake.failing(&fake.fail_delete, AK);
        assert_eq!(secrets.get(AK).unwrap().as_deref(), Some("ak1"));
        assert_eq!(secrets.get(TOKEN).unwrap().as_deref(), Some("tok1"));
        assert!(fake.raw(BUNDLE).is_some());
        // the next run trusts the new entry and does not touch the leftovers
        let next = BundledSecrets::new(fake.clone());
        let before = fake.read_count();
        assert_eq!(next.get(AK).unwrap().as_deref(), Some("ak1"));
        assert_eq!(next.get(TOKEN).unwrap().as_deref(), Some("tok1"));
        assert_eq!(fake.read_count() - before, 1);
    }

    #[test]
    fn a_denied_read_of_an_old_entry_changes_nothing_and_can_be_retried() {
        let (fake, secrets) = fresh();
        fake.put(AK, "ak1");
        fake.put(TOKEN, "tok1");
        fake.failing(&fake.fail_get, TOKEN);
        assert!(secrets.get(AK).is_err());
        assert!(fake.raw(BUNDLE).is_none());
        assert!(fake.deletes.lock().unwrap().is_empty());
        fake.fail_get.lock().unwrap().clear();
        assert_eq!(secrets.get(AK).unwrap().as_deref(), Some("ak1"));
        assert_eq!(secrets.get(TOKEN).unwrap().as_deref(), Some("tok1"));
    }

    #[test]
    fn the_new_entry_wins_over_leftovers_which_are_not_even_read() {
        let (fake, secrets) = fresh();
        fake.put(BUNDLE, &bundle_json(Some("new-ak"), Some("new-tok")));
        fake.put(AK, "old-ak");
        fake.put(TOKEN, "old-tok");
        assert_eq!(secrets.get(AK).unwrap().as_deref(), Some("new-ak"));
        assert_eq!(secrets.get(TOKEN).unwrap().as_deref(), Some("new-tok"));
        assert_eq!(fake.read_count(), 1);
        assert_eq!(fake.raw(AK).as_deref(), Some("old-ak"));
    }

    #[test]
    fn a_corrupt_new_entry_without_old_ones_is_an_error_and_is_left_alone() {
        for bad in ["not json", "{}", "{\"v\":2,\"account_key\":\"a\"}", "[]"] {
            let (fake, secrets) = fresh();
            fake.put(BUNDLE, bad);
            assert!(secrets.get(AK).is_err(), "{bad}");
            assert_eq!(fake.raw(BUNDLE).as_deref(), Some(bad));
        }
    }

    #[test]
    fn a_corrupt_new_entry_falls_back_to_old_ones_without_touching_anything() {
        let (fake, secrets) = fresh();
        fake.put(BUNDLE, "garbage");
        fake.put(AK, "ak1");
        fake.put(TOKEN, "tok1");
        assert_eq!(secrets.get(AK).unwrap().as_deref(), Some("ak1"));
        assert_eq!(secrets.get(TOKEN).unwrap().as_deref(), Some("tok1"));
        assert_eq!(fake.raw(BUNDLE).as_deref(), Some("garbage"));
        assert_eq!(fake.raw(AK).as_deref(), Some("ak1"));
        assert!(fake.deletes.lock().unwrap().is_empty());
    }

    #[test]
    fn signing_in_again_replaces_a_corrupt_entry() {
        let (fake, secrets) = fresh();
        fake.put(BUNDLE, "garbage");
        secrets.set(AK, "ak2").unwrap();
        secrets.set(TOKEN, "tok2").unwrap();
        let next = BundledSecrets::new(fake.clone());
        assert_eq!(next.get(AK).unwrap().as_deref(), Some("ak2"));
        assert_eq!(next.get(TOKEN).unwrap().as_deref(), Some("tok2"));
    }

    #[test]
    fn signing_out_a_corrupt_entry_removes_it() {
        let (fake, secrets) = fresh();
        fake.put(BUNDLE, "garbage");
        secrets.delete(AK).unwrap();
        secrets.delete(TOKEN).unwrap();
        assert!(fake.names().is_empty());
    }

    #[test]
    fn an_undecryptable_entry_is_replaced_by_signing_in_again() {
        let (fake, secrets) = fresh();
        fake.put(BUNDLE, "ciphertext");
        fake.failing(&fake.corrupt, BUNDLE);
        assert!(secrets.get(AK).is_err());
        secrets.set(AK, "ak2").unwrap();
        secrets.set(TOKEN, "tok2").unwrap();
        let next = BundledSecrets::new(fake.clone());
        assert_eq!(next.get(AK).unwrap().as_deref(), Some("ak2"));
        assert_eq!(next.get(TOKEN).unwrap().as_deref(), Some("tok2"));
    }

    #[test]
    fn an_undecryptable_entry_is_removed_by_signing_out() {
        let (fake, secrets) = fresh();
        fake.put(BUNDLE, "ciphertext");
        fake.failing(&fake.corrupt, BUNDLE);
        secrets.delete(AK).unwrap();
        secrets.delete(TOKEN).unwrap();
        assert!(fake.names().is_empty());
        assert_eq!(secrets.get(AK).unwrap(), None);
    }

    #[test]
    fn an_undecryptable_old_entry_without_a_new_one_can_be_replaced() {
        let (fake, secrets) = fresh();
        fake.put(AK, "ciphertext");
        fake.failing(&fake.corrupt, AK);
        secrets.set(AK, "ak2").unwrap();
        let next = BundledSecrets::new(fake.clone());
        assert_eq!(next.get(AK).unwrap().as_deref(), Some("ak2"));
    }

    #[test]
    fn an_unavailable_store_is_never_overwritten_or_cleared() {
        let (fake, secrets) = fresh();
        fake.put(BUNDLE, &bundle_json(Some("ak1"), Some("tok1")));
        fake.failing(&fake.fail_get, BUNDLE);
        assert!(secrets.set(AK, "ak2").is_err());
        assert!(secrets.delete(AK).is_err());
        assert!(secrets.delete(TOKEN).is_err());
        assert!(fake.deletes.lock().unwrap().is_empty());
        assert_eq!(
            fake.raw(BUNDLE).as_deref(),
            Some(bundle_json(Some("ak1"), Some("tok1")).as_str())
        );
        fake.fail_get.lock().unwrap().clear();
        assert_eq!(secrets.get(AK).unwrap().as_deref(), Some("ak1"));
    }

    #[test]
    fn no_entry_is_the_normal_path() {
        let (fake, secrets) = fresh();
        secrets.set(AK, "ak1").unwrap();
        assert_eq!(secrets.get(AK).unwrap().as_deref(), Some("ak1"));
        secrets.delete(AK).unwrap();
        assert!(fake.names().is_empty());
    }

    #[test]
    fn only_proof_of_undecodable_data_is_corrupt() {
        use super::{classify_failure, FailureVerdict as V, KeyringFailure as K};
        assert_eq!(classify_failure(K::NoEntry), V::Absent);
        // lost Keystore key, bad tag or padding, bad IV, bad payload
        assert_eq!(classify_failure(K::BadDataFormat), V::Corrupt);
        assert_eq!(classify_failure(K::BadEncoding), V::Corrupt);
        assert_eq!(classify_failure(K::BadStoreFormat), V::Corrupt);
        // a Keystore or I/O failure may be transient: never overwrite on a guess
        assert_eq!(classify_failure(K::PlatformFailure), V::Unavailable);
        assert_eq!(classify_failure(K::NoStorageAccess), V::Unavailable);
        assert_eq!(classify_failure(K::Other), V::Unavailable);
    }

    #[test]
    fn setting_one_secret_keeps_the_other() {
        let (fake, secrets) = fresh();
        fake.put(BUNDLE, &bundle_json(Some("ak1"), Some("tok1")));
        secrets.set(TOKEN, "tok2").unwrap();
        let next = BundledSecrets::new(fake.clone());
        assert_eq!(next.get(AK).unwrap().as_deref(), Some("ak1"));
        assert_eq!(next.get(TOKEN).unwrap().as_deref(), Some("tok2"));
    }

    #[test]
    fn signing_out_removes_the_new_entry_and_any_leftovers() {
        let (fake, secrets) = fresh();
        fake.put(BUNDLE, &bundle_json(Some("ak1"), Some("tok1")));
        fake.put(AK, "old-ak");
        fake.put(TOKEN, "old-tok");
        secrets.delete(AK).unwrap();
        secrets.delete(TOKEN).unwrap();
        assert!(fake.names().is_empty());
        assert_eq!(secrets.get(AK).unwrap(), None);
        assert_eq!(secrets.get(TOKEN).unwrap(), None);
        let next = BundledSecrets::new(fake.clone());
        assert_eq!(next.get(AK).unwrap(), None);
    }

    #[test]
    fn deleting_one_secret_keeps_the_other_signed_in() {
        let (fake, secrets) = fresh();
        fake.put(BUNDLE, &bundle_json(Some("ak1"), Some("tok1")));
        secrets.delete(TOKEN).unwrap();
        assert_eq!(secrets.get(AK).unwrap().as_deref(), Some("ak1"));
        assert_eq!(secrets.get(TOKEN).unwrap(), None);
        let next = BundledSecrets::new(fake.clone());
        assert_eq!(next.get(AK).unwrap().as_deref(), Some("ak1"));
        assert_eq!(next.get(TOKEN).unwrap(), None);
    }

    #[test]
    fn a_failed_sign_out_keeps_the_sign_in_instead_of_resurrecting_old_entries() {
        let (fake, secrets) = fresh();
        fake.put(BUNDLE, &bundle_json(Some("ak1"), Some("tok1")));
        fake.put(AK, "old-ak");
        fake.failing(&fake.fail_delete, AK);
        secrets.delete(TOKEN).unwrap();
        assert!(secrets.delete(AK).is_err());
        // the new entry was not removed, so a later run cannot fall back to the leftovers
        assert!(fake.raw(BUNDLE).is_some());
        assert_eq!(secrets.get(AK).unwrap().as_deref(), Some("ak1"));
    }

    #[test]
    fn a_failed_write_is_not_remembered_as_stored() {
        let (fake, secrets) = fresh();
        secrets.set(AK, "ak1").unwrap();
        fake.failing(&fake.fail_set, BUNDLE);
        assert!(secrets.set(TOKEN, "tok1").is_err());
        assert_eq!(secrets.get(TOKEN).unwrap(), None);
    }

    #[test]
    fn unknown_names_are_refused() {
        let (fake, secrets) = fresh();
        assert!(secrets.get("something-else").is_err());
        assert!(secrets.set("something-else", "x").is_err());
        assert!(secrets.delete("something-else").is_err());
        assert!(fake.names().is_empty());
    }

    #[test]
    fn the_secrets_kept_in_memory_are_wiped_when_they_go() {
        // SYNC-08: the account key and the token are held as `Zeroizing`; the type is the test
        // (a plain `String` does not compile here).
        let bundle = super::Bundle::parse(
            &serde_json::json!({"v": 1, "account_key": "ak", "device_token": "tok"}).to_string(),
        )
        .unwrap();
        let _: &Option<zeroize::Zeroizing<String>> = &bundle.account_key;
        let _: &Option<zeroize::Zeroizing<String>> = &bundle.device_token;
        let _: zeroize::Zeroizing<String> = bundle.to_json();
    }
}

#[cfg(test)]
mod profile_tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[derive(Default)]
    struct RecordingStore(Mutex<Vec<&'static str>>);

    impl SecretStore for Arc<RecordingStore> {
        fn get(&self, _: &str) -> Result<Option<String>, SecretError> {
            self.0.lock().unwrap().push("read");
            Ok(None)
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

    #[test]
    fn isolated_sync_secrets_round_trip_without_accessing_the_system_store() {
        let system = Arc::new(RecordingStore::default());
        let isolated = for_profile(true, || BundledSecrets::new(system.clone()));
        let other_profile = for_profile(true, || BundledSecrets::new(system.clone()));
        assert_eq!(isolated.get(SECRET_ACCOUNT_KEY).unwrap(), None);
        isolated
            .set(SECRET_ACCOUNT_KEY, "test-account-key")
            .unwrap();
        isolated.set(SECRET_DEVICE_TOKEN, "test-token").unwrap();
        assert_eq!(
            isolated.get(SECRET_ACCOUNT_KEY).unwrap().as_deref(),
            Some("test-account-key")
        );
        assert_eq!(
            isolated.get(SECRET_DEVICE_TOKEN).unwrap().as_deref(),
            Some("test-token")
        );
        assert_eq!(other_profile.get(SECRET_ACCOUNT_KEY).unwrap(), None);
        isolated.delete(SECRET_ACCOUNT_KEY).unwrap();
        isolated.delete(SECRET_DEVICE_TOKEN).unwrap();
        assert_eq!(isolated.get(SECRET_ACCOUNT_KEY).unwrap(), None);
        assert_eq!(isolated.get(SECRET_DEVICE_TOKEN).unwrap(), None);
        assert!(system.0.lock().unwrap().is_empty());

        let normal = for_profile(false, || system.clone());
        normal.get(SECRET_ACCOUNT_KEY).unwrap();
        normal.set(SECRET_ACCOUNT_KEY, "normal-key").unwrap();
        normal.delete(SECRET_ACCOUNT_KEY).unwrap();
        assert_eq!(*system.0.lock().unwrap(), ["read", "write", "delete"]);
    }
}

#[cfg(test)]
pub(crate) mod store_contract_tests {
    use super::{MemorySecrets, SecretStore};

    /// What every store, including the Android Keystore one, must do. The Android store cannot run
    /// on the host; its behaviour is proved on an emulator against this same sequence.
    pub(crate) fn contract(store: &dyn SecretStore) {
        assert_eq!(store.get("c").unwrap(), None, "a missing entry is None");
        store.delete("c").unwrap();
        store.set("c", "one").unwrap();
        assert_eq!(store.get("c").unwrap().as_deref(), Some("one"));
        store.set("c", "two \u{1F512}\n\"quoted\"").unwrap();
        assert_eq!(
            store.get("c").unwrap().as_deref(),
            Some("two \u{1F512}\n\"quoted\"")
        );
        store.set("other", "x").unwrap();
        store.delete("c").unwrap();
        assert_eq!(store.get("c").unwrap(), None);
        assert_eq!(store.get("other").unwrap().as_deref(), Some("x"));
        store.delete("c").unwrap();
    }

    #[test]
    fn the_memory_store_meets_the_contract() {
        contract(&MemorySecrets::default());
    }
}
