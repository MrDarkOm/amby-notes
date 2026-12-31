//! Keys that plugins keep in the system key store (`api.secrets`), apart from the AI keys and the
//! sync secrets. An entry is named `<plugin id>:<name>`, so two plugins cannot collide.

use std::sync::Arc;

use crate::sync::secrets::{self, SecretStore};

/// The key store service of plugin entries.
pub const SERVICE_NAME: &str = "com.ambynotes.plugins";
/// Windows Credential Manager holds 2560 bytes of UTF-16.
const MAX_SECRET_CHARS: usize = 1280;

const INVALID: &str = "invalidSecret";
const UNAVAILABLE: &str = "secretsUnavailable";

/// Android has no plugins that need it yet, and its store would have to join "Reset secure storage".
#[cfg(target_os = "android")]
struct NoStore;

#[cfg(target_os = "android")]
impl SecretStore for NoStore {
    fn get(&self, _: &str) -> Result<Option<String>, secrets::SecretError> {
        Err(secrets::SecretError)
    }
    fn set(&self, _: &str, _: &str) -> Result<(), secrets::SecretError> {
        Err(secrets::SecretError)
    }
    fn delete(&self, _: &str) -> Result<(), secrets::SecretError> {
        Err(secrets::SecretError)
    }
}

pub struct PluginSecrets(Arc<dyn SecretStore>);

impl PluginSecrets {
    pub(crate) fn for_profile(isolated: bool) -> Self {
        #[cfg(not(target_os = "android"))]
        let system = || crate::credentials::KeyringCredentials::new(SERVICE_NAME);
        #[cfg(target_os = "android")]
        let system = || NoStore;
        Self(secrets::for_profile(isolated, system))
    }

    pub(crate) fn get(&self, plugin: &str, name: &str) -> Result<Option<String>, String> {
        let entry = entry_name(plugin, name)?;
        self.0.get(&entry).map_err(|_| UNAVAILABLE.to_string())
    }

    pub(crate) fn set(&self, plugin: &str, name: &str, value: &str) -> Result<(), String> {
        let entry = entry_name(plugin, name)?;
        if value.is_empty() || value.encode_utf16().count() > MAX_SECRET_CHARS {
            return Err(INVALID.into());
        }
        self.0
            .set(&entry, value)
            .map_err(|_| UNAVAILABLE.to_string())
    }

    pub(crate) fn remove(&self, plugin: &str, name: &str) -> Result<(), String> {
        let entry = entry_name(plugin, name)?;
        self.0.delete(&entry).map_err(|_| UNAVAILABLE.to_string())
    }
}

fn entry_name(plugin: &str, name: &str) -> Result<String, String> {
    let plain = |text: &str, limit: usize| {
        !text.is_empty()
            && text.len() <= limit
            && text
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    };
    if !plain(plugin, 128) || !plain(name, 64) {
        return Err(INVALID.into());
    }
    Ok(format!("{plugin}:{name}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_keys_of_plugins_apart_and_checks_names_and_sizes() {
        let secrets = PluginSecrets::for_profile(true);
        secrets.set("me.one", "token", "a").unwrap();
        secrets.set("me.two", "token", "b").unwrap();
        assert_eq!(
            secrets.get("me.one", "token").unwrap().as_deref(),
            Some("a")
        );
        secrets.remove("me.one", "token").unwrap();
        secrets.remove("me.one", "token").unwrap();
        assert_eq!(secrets.get("me.one", "token").unwrap(), None);
        assert_eq!(
            secrets.get("me.two", "token").unwrap().as_deref(),
            Some("b")
        );

        for (plugin, name) in [
            ("me.one:token", "x"),
            ("me.one", ""),
            ("", "x"),
            ("me.one", "a b"),
        ] {
            assert_eq!(secrets.get(plugin, name).unwrap_err(), INVALID);
        }
        assert_eq!(secrets.set("me.one", "token", "").unwrap_err(), INVALID);
        let long = "x".repeat(MAX_SECRET_CHARS + 1);
        assert_eq!(secrets.set("me.one", "token", &long).unwrap_err(), INVALID);
    }

    #[test]
    fn has_a_service_name_of_its_own() {
        assert_ne!(SERVICE_NAME, crate::credentials::SERVICE_NAME);
        assert_ne!(SERVICE_NAME, secrets::KEYRING_SERVICE);
    }
}
