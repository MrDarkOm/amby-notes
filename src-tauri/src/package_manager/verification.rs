use std::collections::BTreeMap;

use super::plugin_tokens::PluginTokenDeclarations;
use super::*;

/// Key id of the official package-signing key. The previous key
/// `amby-official-2026` leaked (its private half was committed) and is revoked:
/// it is not accepted anywhere. See docs/security-advisories.md (MOD-01).
pub const OFFICIAL_ED25519_KEY_ID: &str = "amby-official-2026-11";
/// Public half of the official key `amby-official-2026-11` (created 2026-11-17 with
/// `npm run modules:new-key`; the private half lives only in the owner's macOS Keychain).
/// Must equal `OFFICIAL_ED25519_PUBLIC_KEY_HEX` in `src/lib/modules/package-manager/validator.ts`.
pub const OFFICIAL_ED25519_PUBLIC_KEY_HEX: &str =
    "84ea52d28bb574f90353409e5046c92000de6a5ecdc95daf983ac0dad26ffcd1";

/// Official installed packages explicitly allow-listed to load into the renderer via
/// `read_verified_official_module`. Must stay identical to `TRUSTED_OFFICIAL_RENDERER_MODULES`
/// in `src/lib/modules/host/execution-policy.ts`.
pub const TRUSTED_OFFICIAL_RENDERER_MODULES: &[&str] = &["amby.creative", "amby.excalidraw"];

pub fn hex_decode(s: &str) -> Result<Vec<u8>, PackageError> {
    let clean = s.trim();
    if !clean.is_ascii() {
        return Err(PackageError::Signature(
            "Hex string must contain only ASCII characters".into(),
        ));
    }
    if !clean.len().is_multiple_of(2) {
        return Err(PackageError::Signature(
            "Hex string length must be even".into(),
        ));
    }
    (0..clean.len())
        .step_by(2)
        .map(|i| {
            u8::from_str_radix(&clean[i..i + 2], 16)
                .map_err(|e| PackageError::Signature(e.to_string()))
        })
        .collect()
}

pub fn hex_encode(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

pub fn compute_sha256(data: &[u8]) -> String {
    let digest = ring::digest::digest(&ring::digest::SHA256, data);
    hex_encode(digest.as_ref())
}

pub fn verify_ed25519(
    public_key_hex: &str,
    message: &[u8],
    signature_str: &str,
) -> Result<bool, PackageError> {
    let sig_hex = signature_str
        .strip_prefix("ed25519:")
        .unwrap_or(signature_str);
    let sig_bytes = hex_decode(sig_hex)
        .map_err(|e| PackageError::Signature(format!("Invalid signature hex: {e}")))?;
    if sig_bytes.len() != 64 {
        return Ok(false);
    }

    let pubkey_bytes = hex_decode(public_key_hex)
        .map_err(|e| PackageError::Signature(format!("Invalid public key hex: {e}")))?;
    // The all-zero key is the "not provisioned" placeholder, never a real key.
    if pubkey_bytes.len() != 32 || pubkey_bytes.iter().all(|byte| *byte == 0) {
        return Ok(false);
    }

    let peer_public_key =
        ring::signature::UnparsedPublicKey::new(&ring::signature::ED25519, &pubkey_bytes);
    match peer_public_key.verify(message, &sig_bytes) {
        Ok(()) => Ok(true),
        Err(_) => Ok(false),
    }
}

pub fn canonical_manifest_bytes(manifest: &ModuleManifest) -> Result<Vec<u8>, PackageError> {
    #[derive(serde::Serialize)]
    struct CanonicalManifestPayload<'a> {
        #[serde(rename = "apiVersion", skip_serializing_if = "Option::is_none")]
        api_version: Option<u32>,
        checksums: &'a BTreeMap<String, String>,
        entry: &'a str,
        #[serde(rename = "formatVersion")]
        format_version: u32,
        id: &'a str,
        kind: &'a str,
        #[serde(rename = "maxAppVersion", skip_serializing_if = "Option::is_none")]
        max_app_version: Option<&'a str>,
        #[serde(rename = "minAppVersion")]
        min_app_version: &'a str,
        name: &'a str,
        permissions: &'a [String],
        publisher: &'a str,
        #[serde(skip_serializing_if = "Option::is_none")]
        style: Option<&'a str>,
        #[serde(skip_serializing_if = "Option::is_none")]
        tokens: Option<&'a PluginTokenDeclarations>,
        version: &'a str,
    }

    let payload = CanonicalManifestPayload {
        api_version: manifest.api_version,
        checksums: &manifest.checksums,
        entry: &manifest.entry,
        format_version: manifest.format_version,
        id: &manifest.id,
        kind: &manifest.kind,
        max_app_version: manifest.max_app_version.as_deref(),
        min_app_version: &manifest.min_app_version,
        name: &manifest.name,
        permissions: &manifest.permissions,
        publisher: &manifest.publisher,
        style: manifest.style.as_deref(),
        tokens: manifest.tokens.as_ref(),
        version: &manifest.version,
    };

    serde_json::to_vec(&payload)
        .map_err(|e| PackageError::Refused(format!("Failed to serialize canonical manifest: {e}")))
}

/// Third-party (`community`) packages carry no verifiable signature: the
/// manifest check below only authenticates `official` ones. Keep this `false`
/// until third-party modules are deliberately enabled, together with
/// `INSTALLED_MODULE_EXECUTION_ENABLED` in
/// `src/lib/modules/host/execution-policy.ts` and the package-signing-key
/// rotation (MOD-01), so Rust enforces the same invariant as the front end.
pub const THIRD_PARTY_PACKAGES_ENABLED: bool = false;

#[cfg(not(test))]
fn third_party_packages_allowed() -> bool {
    THIRD_PARTY_PACKAGES_ENABLED
}

// Lifecycle tests use `community` fixtures (they model the future, enabled
// state); the policy test turns the gate off for its own thread.
#[cfg(test)]
thread_local! {
    pub(super) static TEST_THIRD_PARTY_ALLOWED: std::cell::Cell<bool> = const { std::cell::Cell::new(true) };
}

#[cfg(test)]
fn third_party_packages_allowed() -> bool {
    TEST_THIRD_PARTY_ALLOWED.with(|value| value.get())
}

pub(super) fn ensure_package_kind_allowed(manifest: &ModuleManifest) -> Result<(), PackageError> {
    if manifest.kind != "official" && !third_party_packages_allowed() {
        return Err(PackageError::Refused(
            "Third-party module packages are not enabled".into(),
        ));
    }
    Ok(())
}

#[cfg(test)]
pub(super) fn verify_manifest_signature(manifest: &ModuleManifest) -> Result<bool, PackageError> {
    verify_manifest_signature_with(
        manifest,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )
}

/// Verification against an explicit trust anchor; production code passes the
/// official key, tests pass an ephemeral one.
pub(super) fn verify_manifest_signature_with(
    manifest: &ModuleManifest,
    trusted_key_id: &str,
    trusted_public_key_hex: &str,
) -> Result<bool, PackageError> {
    if manifest.kind != "official" {
        return Ok(true);
    }

    if manifest.signature.key_id != trusted_key_id {
        return Ok(false);
    }

    let canonical_bytes = canonical_manifest_bytes(manifest)?;
    verify_ed25519(
        trusted_public_key_hex,
        &canonical_bytes,
        &manifest.signature.sig,
    )
}
