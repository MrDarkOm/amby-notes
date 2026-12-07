//! Package Manager backend for module lifecycle, staging, signature verification,
//! atomic publishing, version tracking, rollback, and uninstallation.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use crate::app_data;
use crate::frontmatter;

// Serialize lifecycle operations so two windows cannot lose version history.
static PACKAGE_GATE: std::sync::Mutex<()> = std::sync::Mutex::new(());
use crate::paths;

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
pub const TRUSTED_OFFICIAL_RENDERER_MODULES: &[&str] = &["amby.creative"];

/// Supported plugin API version. Must stay identical to `PLUGIN_API_VERSION` in
/// `src/lib/modules/package-manager/validator.ts`.
pub const PLUGIN_API_VERSION: u32 = 1;

/// Official plugin registry GitHub repository (`owner/name`) and fixed HTTPS URL.
pub const PLUGIN_REGISTRY_REPO: &str = "MrDarkOm/AmbyNotes-Plugins";
pub const PLUGIN_REGISTRY_URL: &str =
    "https://raw.githubusercontent.com/MrDarkOm/AmbyNotes-Plugins/HEAD/plugins.json";
const MAX_REGISTRY_BYTES: usize = 2 * 1024 * 1024;
const MAX_PLUGIN_META_BYTES: usize = 512 * 1024;
const METADATA_FETCH_TIMEOUT_SECS: u64 = 15;
const METADATA_CONNECT_TIMEOUT_SECS: u64 = 10;
const METADATA_TOO_LARGE: &str = "Plugin metadata response exceeds maximum allowed size";

/// Built-in app modules that ship inside Amby and can never be staged or installed as packages.
/// Must include every built-in module in `BUILTIN_MODULE_IDS` (`src/lib/modules/types.ts`)
/// plus retired built-in IDs like `amby.sync`.
pub const BUILTIN_MODULE_IDS: &[&str] = &[
    "amby.tags",
    "amby.favorites",
    "amby.databases",
    "amby.history",
    "amby.links",
    "amby.graph",
    "amby.sync",
    "amby.ai",
    "amby.excalidraw",
    "amby.canvas",
    "amby.supernotes",
    "amby.templates",
    "amby.daily",
];

pub fn is_builtin_module_id(module_id: &str) -> bool {
    if BUILTIN_MODULE_IDS.contains(&module_id) {
        return true;
    }
    if !module_id.contains('.') {
        let canonical = format!("amby.{module_id}");
        return BUILTIN_MODULE_IDS.contains(&canonical.as_str());
    }
    false
}

fn ensure_not_builtin_module(module_id: &str) -> Result<(), String> {
    if is_builtin_module_id(module_id) {
        return Err(format!(
            "Built-in module {module_id} ships inside Amby and cannot be staged as a package"
        ));
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct ModuleSignature {
    #[serde(rename = "keyId")]
    pub key_id: String,
    pub sig: String,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct ModuleManifest {
    #[serde(rename = "formatVersion")]
    pub format_version: u32,
    pub id: String,
    pub name: String,
    pub version: String,
    pub publisher: String,
    pub kind: String, // "official" | "community"
    #[serde(
        default,
        rename = "apiVersion",
        skip_serializing_if = "Option::is_none"
    )]
    pub api_version: Option<u32>,
    #[serde(rename = "minAppVersion")]
    pub min_app_version: String,
    #[serde(rename = "maxAppVersion")]
    pub max_app_version: Option<String>,
    pub entry: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<String>,
    pub permissions: Vec<String>,
    pub checksums: BTreeMap<String, String>,
    pub signature: ModuleSignature,
    pub dependencies: Option<BTreeMap<String, String>>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct PluginRegistryEntry {
    pub id: String,
    pub name: String,
    pub author: String,
    pub description: String,
    pub repo: String,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct PluginRepoManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(rename = "minAppVersion")]
    pub min_app_version: String,
    #[serde(
        default,
        rename = "maxAppVersion",
        skip_serializing_if = "Option::is_none"
    )]
    pub max_app_version: Option<String>,
    #[serde(rename = "apiVersion")]
    pub api_version: u32,
    pub author: String,
    pub description: String,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct VerifiedOfficialModuleBundle {
    pub manifest: ModuleManifest,
    #[serde(rename = "entrySource")]
    pub entry_source: String,
    #[serde(rename = "styleSource")]
    pub style_source: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct StagedPackageInfo {
    #[serde(rename = "stagingId")]
    pub staging_id: String,
    pub manifest: ModuleManifest,
    #[serde(rename = "stagingPath")]
    pub staging_path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct InstalledModuleInfo {
    #[serde(rename = "moduleId")]
    pub module_id: String,
    #[serde(rename = "activeVersion")]
    pub active_version: String,
    #[serde(rename = "installedVersions")]
    pub installed_versions: Vec<String>,
    #[serde(rename = "installPath")]
    pub install_path: String,
    #[serde(rename = "entryPath")]
    pub entry_path: String,
    #[serde(rename = "sizeBytes")]
    pub size_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct PublishModuleResult {
    pub success: bool,
    #[serde(rename = "moduleId")]
    pub module_id: String,
    #[serde(rename = "installedVersion")]
    pub installed_version: String,
    #[serde(rename = "previousVersion")]
    pub previous_version: Option<String>,
    #[serde(rename = "installPath")]
    pub install_path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct RollbackModuleResult {
    pub success: bool,
    #[serde(rename = "moduleId")]
    pub module_id: String,
    #[serde(rename = "rolledBackToVersion")]
    pub rolled_back_to_version: String,
    #[serde(rename = "previousVersion")]
    pub previous_version: String,
    #[serde(rename = "activeInstallPath")]
    pub active_install_path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct ModuleVersionsMeta {
    #[serde(rename = "activeVersion")]
    pub active_version: String,
    #[serde(rename = "installedVersions")]
    pub installed_versions: Vec<String>,
}

/// Private, recoverable publication intent; never trusts paths from disk.
#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct PendingModulePublish {
    format_version: u8,
    staging_id: String,
    manifest: ModuleManifest,
    previous_meta: Option<ModuleVersionsMeta>,
    next_meta: ModuleVersionsMeta,
}

fn recover_pending_publish(
    root: &Path,
    module_id: &str,
) -> Result<Option<(String, PublishModuleResult)>, String> {
    recover_pending_publish_with(
        root,
        module_id,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )
}

fn recover_pending_publish_with(
    root: &Path,
    module_id: &str,
    trusted_key_id: &str,
    trusted_public_key_hex: &str,
) -> Result<Option<(String, PublishModuleResult)>, String> {
    validate_module_id(module_id)?;
    let module_dir = paths::confine_rel_no_symlinks(root, module_id)?;
    if !module_dir.exists() {
        return Ok(None);
    }
    let journal_path = paths::confine_rel_no_symlinks(&module_dir, "pending-publish.json")?;
    if !journal_path.exists() {
        return Ok(None);
    }
    let journal: PendingModulePublish =
        serde_json::from_slice(&fs::read(&journal_path).map_err(|e| e.to_string())?)
            .map_err(|e| format!("Invalid module publication journal: {e}"))?;
    validate_manifest_fields(&journal.manifest)?;
    validate_manifest_compatibility(root, &journal.manifest)?;
    validate_staging_id(&journal.staging_id)?;
    if journal.format_version != 1 || journal.manifest.id != module_id {
        return Err("Publication journal does not match its module".into());
    }
    if let Some(previous) = &journal.previous_meta {
        validate_versions_fields(previous)?;
    }
    validate_versions_fields(&journal.next_meta)?;
    let version = &journal.manifest.version;
    let mut expected_next = journal.previous_meta.clone().unwrap_or(ModuleVersionsMeta {
        active_version: version.clone(),
        installed_versions: vec![],
    });
    if expected_next.installed_versions.contains(version) {
        return Err("Publication journal attempts to replace an installed version".into());
    }
    expected_next.active_version = version.clone();
    expected_next.installed_versions.push(version.clone());
    if expected_next != journal.next_meta {
        return Err("Invalid version history in publication journal".into());
    }
    // Resolve every journal-derived path before writing or moving anything.
    for old_version in &expected_next.installed_versions {
        validate_module_version(old_version)?;
        paths::confine_rel_no_symlinks(&module_dir, old_version)?;
    }
    let versions_file = paths::confine_rel_no_symlinks(&module_dir, "versions.json")?;
    let current_meta = read_versions_meta(&versions_file, &module_dir)?;
    if current_meta != journal.previous_meta && current_meta.as_ref() != Some(&journal.next_meta) {
        return Err("Version history changed after publication was prepared".into());
    }
    let target = paths::confine_rel_no_symlinks(&module_dir, version)?;
    let staging =
        paths::confine_rel_no_symlinks(root, &format!(".staging/{}", journal.staging_id))?;
    if target.exists() && staging.exists() {
        return Err("Publication target collided with a staged package".into());
    }
    let candidate = if target.exists() { &target } else { &staging };
    if validate_staged_package_with(candidate, trusted_key_id, trusted_public_key_hex)?
        != journal.manifest
    {
        return Err("Publication files do not match their journal".into());
    }
    if !target.exists() {
        fs::rename(&staging, &target).map_err(|e| e.to_string())?;
    }
    atomic_write_versions(&versions_file, &journal.next_meta)?;
    fs::remove_file(&journal_path).map_err(|e| e.to_string())?;
    Ok(Some((
        journal.staging_id,
        PublishModuleResult {
            success: true,
            module_id: module_id.into(),
            installed_version: version.clone(),
            previous_version: journal.previous_meta.map(|meta| meta.active_version),
            install_path: target.to_string_lossy().into(),
        },
    )))
}

const MAX_PACKAGE_COMPONENT_LENGTH: usize = 128;

fn validate_package_component(value: &str, field: &str) -> Result<(), String> {
    if value.is_empty() || value.len() > MAX_PACKAGE_COMPONENT_LENGTH {
        return Err(format!("Invalid {field}"));
    }
    if !value.starts_with(|c: char| c.is_ascii_alphanumeric()) || value.ends_with('.') {
        return Err(format!("Invalid {field}"));
    }
    if !value
        .chars()
        .all(|character| character.is_ascii_alphanumeric() || ".-_+".contains(character))
    {
        return Err(format!("Invalid {field}"));
    }
    Ok(())
}

fn validate_module_id(module_id: &str) -> Result<(), String> {
    validate_package_component(module_id, "module id")?;
    validate_relative_package_path(module_id)?;
    if module_id == ".staging" {
        return Err("Invalid module id".to_string());
    }
    Ok(())
}

fn validate_module_version(version: &str) -> Result<(), String> {
    validate_package_component(version, "module version")?;
    parse_strict_version(version)
        .map(|_| ())
        .map_err(|error| format!("Invalid module version: {error}"))
}

fn parse_strict_version(value: &str) -> Result<semver::Version, String> {
    const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;
    if value.len() > 128 {
        return Err("Version is too long".into());
    }
    let version = semver::Version::parse(value).map_err(|error| error.to_string())?;
    if [version.major, version.minor, version.patch]
        .into_iter()
        .any(|part| part > MAX_SAFE_INTEGER)
        || version.pre.as_str().split('.').any(|part| {
            !part.is_empty()
                && part.bytes().all(|byte| byte.is_ascii_digit())
                && part
                    .parse::<u64>()
                    .map_or(true, |value| value > MAX_SAFE_INTEGER)
        })
    {
        return Err("Version number exceeds the shared SemVer integer range".into());
    }
    Ok(version)
}

fn parse_dependency_requirement(value: &str) -> Result<semver::VersionReq, String> {
    // Preserve the existing manifest contract: `"1.2.3"` means at least
    // 1.2.3. Explicit comparators use a shared, deliberately narrow grammar.
    if let Ok(exact) = parse_strict_version(value) {
        return semver::VersionReq::parse(&format!(">={exact}"))
            .map_err(|error| format!("Invalid dependency version: {error}"));
    }
    if value == "*" {
        return Ok(semver::VersionReq::STAR);
    }
    if value.is_empty() || value.len() > 1024 || value != value.trim() {
        return Err("Invalid dependency version range".into());
    }
    for part in value.split(' ') {
        let version = [">=", "<=", ">", "<", "=", "^", "~"]
            .into_iter()
            .find_map(|operator| part.strip_prefix(operator))
            .ok_or_else(|| {
                "Dependency comparators require an operator and full version".to_owned()
            })?;
        parse_strict_version(version)?;
    }
    let normalized = value.split(' ').collect::<Vec<_>>().join(", ");
    semver::VersionReq::parse(&normalized)
        .map_err(|error| format!("Invalid dependency version range '{value}': {error}"))
}

fn validate_staging_id(staging_id: &str) -> Result<(), String> {
    validate_package_component(staging_id, "staging id")
}

fn validate_relative_package_path(path: &str) -> Result<(), String> {
    if path.is_empty() || path.contains(['\\', '\0', ':', '<', '>', '"', '|', '?', '*']) {
        return Err(format!("Invalid package path: {path}"));
    }
    for name in path.split('/') {
        let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
        let device = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
            || ((stem.starts_with("COM") || stem.starts_with("LPT"))
                && stem.len() == 4
                && matches!(stem.as_bytes()[3], b'1'..=b'9'));
        if name.is_empty() || name == "." || name == ".." || name.ends_with(['.', ' ']) || device {
            return Err(format!("Invalid package path component: {path}"));
        }
    }
    Ok(())
}

fn validate_manifest_fields(manifest: &ModuleManifest) -> Result<(), String> {
    if manifest.format_version != 1 {
        return Err(format!(
            "Unsupported formatVersion: {}",
            manifest.format_version
        ));
    }
    validate_module_id(&manifest.id)?;
    ensure_not_builtin_module(&manifest.id)?;
    validate_module_version(&manifest.version)?;
    if manifest.kind != "official" && manifest.kind != "community" {
        return Err("Manifest kind must be 'official' or 'community'".to_string());
    }
    if let Some(api_version) = manifest.api_version {
        if api_version == 0 {
            return Err("Manifest apiVersion must be a positive integer".to_string());
        }
    }
    validate_relative_package_path(&manifest.entry)?;
    if manifest.entry == "manifest.json" {
        return Err("Manifest entry cannot be manifest.json".to_string());
    }
    if let Some(style) = &manifest.style {
        validate_relative_package_path(style)?;
        if style == "manifest.json" {
            return Err("Manifest style cannot be manifest.json".to_string());
        }
    }
    if manifest.checksums.is_empty() {
        return Err("Manifest must contain file checksums".to_string());
    }
    validate_path_confinement(&manifest.checksums.keys().cloned().collect::<Vec<_>>())?;
    if manifest.checksums.contains_key("manifest.json") {
        return Err("manifest.json cannot be a package file".to_string());
    }
    let min_app_version = parse_strict_version(&manifest.min_app_version)
        .map_err(|error| format!("Invalid minAppVersion: {error}"))?;
    if let Some(max_app_version) = &manifest.max_app_version {
        let max_app_version = parse_strict_version(max_app_version)
            .map_err(|error| format!("Invalid maxAppVersion: {error}"))?;
        if min_app_version.cmp_precedence(&max_app_version).is_gt() {
            return Err("minAppVersion cannot exceed maxAppVersion".to_string());
        }
    }
    if let Some(dependencies) = &manifest.dependencies {
        for (dependency_id, requirement) in dependencies {
            validate_module_id(dependency_id)?;
            if dependency_id == &manifest.id {
                return Err("A module cannot depend on itself".into());
            }
            parse_dependency_requirement(requirement)?;
        }
    }
    Ok(())
}

fn validate_manifest_files(
    manifest: &ModuleManifest,
    files: &BTreeMap<String, String>,
) -> Result<(), String> {
    let file_paths = files.keys().cloned().collect::<Vec<_>>();
    validate_path_confinement(&file_paths)?;
    if files.contains_key("manifest.json") {
        return Err("manifest.json is reserved by the package manager".to_string());
    }
    let checksums = manifest.checksums.keys().collect::<BTreeSet<_>>();
    let actual = files.keys().collect::<BTreeSet<_>>();
    if checksums != actual {
        return Err("Manifest checksums must exactly match package files".to_string());
    }
    if !files.contains_key(&manifest.entry) {
        return Err(format!(
            "Manifest entry file is missing: {}",
            manifest.entry
        ));
    }
    if let Some(style) = &manifest.style {
        if !files.contains_key(style) {
            return Err(format!("Manifest style file is missing: {style}"));
        }
    }
    for (path, declared_hash) in &manifest.checksums {
        let file_content = files
            .get(path)
            .ok_or_else(|| format!("Declared file missing from package: {path}"))?;
        let computed = compute_sha256(file_content.as_bytes());
        if computed.to_lowercase() != declared_hash.to_lowercase() {
            return Err(format!(
                "Checksum mismatch for file {path}: expected {declared_hash}, got {computed}"
            ));
        }
    }
    Ok(())
}

pub fn hex_decode(s: &str) -> Result<Vec<u8>, String> {
    let clean = s.trim();
    if !clean.is_ascii() {
        return Err("Hex string must contain only ASCII characters".to_string());
    }
    if !clean.len().is_multiple_of(2) {
        return Err("Hex string length must be even".to_string());
    }
    (0..clean.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&clean[i..i + 2], 16).map_err(|e| e.to_string()))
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
) -> Result<bool, String> {
    let sig_hex = signature_str
        .strip_prefix("ed25519:")
        .unwrap_or(signature_str);
    let sig_bytes = hex_decode(sig_hex).map_err(|e| format!("Invalid signature hex: {e}"))?;
    if sig_bytes.len() != 64 {
        return Ok(false);
    }

    let pubkey_bytes =
        hex_decode(public_key_hex).map_err(|e| format!("Invalid public key hex: {e}"))?;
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

pub fn canonical_manifest_bytes(manifest: &ModuleManifest) -> Result<Vec<u8>, String> {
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
        version: &manifest.version,
    };

    serde_json::to_vec(&payload).map_err(|e| format!("Failed to serialize canonical manifest: {e}"))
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
    static TEST_THIRD_PARTY_ALLOWED: std::cell::Cell<bool> = const { std::cell::Cell::new(true) };
}

#[cfg(test)]
fn third_party_packages_allowed() -> bool {
    TEST_THIRD_PARTY_ALLOWED.with(|value| value.get())
}

fn ensure_package_kind_allowed(manifest: &ModuleManifest) -> Result<(), String> {
    if manifest.kind != "official" && !third_party_packages_allowed() {
        return Err("Third-party module packages are not enabled".to_string());
    }
    Ok(())
}

pub fn verify_manifest_signature(manifest: &ModuleManifest) -> Result<bool, String> {
    verify_manifest_signature_with(
        manifest,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )
}

/// Verification against an explicit trust anchor; production code passes the
/// official key, tests pass an ephemeral one.
fn verify_manifest_signature_with(
    manifest: &ModuleManifest,
    trusted_key_id: &str,
    trusted_public_key_hex: &str,
) -> Result<bool, String> {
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

pub fn validate_path_confinement(paths: &[String]) -> Result<(), String> {
    for p in paths {
        validate_relative_package_path(p)?;
    }
    Ok(())
}

pub fn modules_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    // Read root via app_data's app_root helper
    let base = app_data::app_root(app)?;
    let root = base.join("modules");
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    if fs::symlink_metadata(&root)
        .map_err(|e| e.to_string())?
        .file_type()
        .is_symlink()
    {
        return Err("Module root cannot be a symbolic link".to_string());
    }
    Ok(root)
}

pub fn stage_module(
    app: &tauri::AppHandle,
    staging_id: String,
    manifest: ModuleManifest,
    files: BTreeMap<String, String>,
) -> Result<StagedPackageInfo, String> {
    let _guard = PACKAGE_GATE.lock().map_err(|error| error.to_string())?;
    stage_module_at(&modules_root(app)?, staging_id, manifest, files)
}

fn stage_module_at(
    root: &Path,
    staging_id: String,
    manifest: ModuleManifest,
    files: BTreeMap<String, String>,
) -> Result<StagedPackageInfo, String> {
    stage_module_at_with(
        root,
        staging_id,
        manifest,
        files,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )
}

fn stage_module_at_with(
    root: &Path,
    staging_id: String,
    manifest: ModuleManifest,
    files: BTreeMap<String, String>,
    trusted_key_id: &str,
    trusted_public_key_hex: &str,
) -> Result<StagedPackageInfo, String> {
    // Retain the legacy IPC argument, but never use it to select a directory.
    validate_staging_id(&staging_id)?;
    let staging_id = format!("stage-{}", ulid::Ulid::generate());
    validate_manifest_fields(&manifest)?;
    validate_manifest_files(&manifest, &files)?;
    ensure_package_kind_allowed(&manifest)?;

    // Validate Ed25519 signature before creating any filesystem state.
    let sig_valid =
        verify_manifest_signature_with(&manifest, trusted_key_id, trusted_public_key_hex)?;
    if !sig_valid {
        return Err("Invalid or untrusted Ed25519 package signature".to_string());
    }

    let staging_parent = paths::confine_rel_no_symlinks(root, ".staging")?;
    fs::create_dir_all(&staging_parent).map_err(|e| e.to_string())?;
    if fs::symlink_metadata(&staging_parent)
        .map_err(|e| e.to_string())?
        .file_type()
        .is_symlink()
    {
        return Err("Module staging root cannot be a symbolic link".to_string());
    }
    let staging_dir = paths::confine_rel_no_symlinks(&staging_parent, &staging_id)?;
    if staging_dir.exists() {
        return Err(format!("Staging directory already exists: {staging_id}"));
    }
    fs::create_dir(&staging_dir).map_err(|e| e.to_string())?;

    let write_result = (|| -> Result<(), String> {
        for (rel_path, content) in &files {
            let full_path = paths::confine_rel_no_symlinks(&staging_dir, rel_path)?;
            if let Some(parent) = full_path.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            frontmatter::atomic_write_bytes_new(&full_path, content.as_bytes())
                .map_err(|error| format!("Cannot create package file: {error:?}"))?;
        }

        let manifest_path = paths::confine_rel_no_symlinks(&staging_dir, "manifest.json")?;
        let manifest_bytes = serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?;
        frontmatter::atomic_write(&manifest_path, &manifest_bytes)
    })();
    if let Err(error) = write_result {
        let _ = fs::remove_dir_all(&staging_dir);
        return Err(error);
    }

    Ok(StagedPackageInfo {
        staging_id,
        manifest,
        staging_path: staging_dir.to_string_lossy().to_string(),
    })
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct RawPackagePayload {
    #[serde(default, rename = "formatVersion")]
    pub format_version: Option<u32>,
    pub manifest: ModuleManifest,
    pub files: BTreeMap<String, String>,
}

const MAX_PACKAGE_BYTES: usize = 50 * 1024 * 1024;
const PACKAGE_TOO_LARGE: &str = "Package archive exceeds maximum allowed size (50MB)";

/// A source of body chunks; a seam so the size limit is testable without a network.
trait ChunkSource {
    async fn next_chunk(&mut self) -> Result<Option<Vec<u8>>, String>;
}

struct ResponseChunks(reqwest::Response);

impl ChunkSource for ResponseChunks {
    async fn next_chunk(&mut self) -> Result<Option<Vec<u8>>, String> {
        self.0
            .chunk()
            .await
            .map(|chunk| chunk.map(|bytes| bytes.to_vec()))
            .map_err(|e| format!("Failed to read response body: {e}"))
    }
}

async fn read_body_limited_with_error(
    source: &mut impl ChunkSource,
    limit: usize,
    too_large_error: &str,
) -> Result<Vec<u8>, String> {
    let mut body = Vec::new();
    while let Some(chunk) = source.next_chunk().await? {
        if body.len().saturating_add(chunk.len()) > limit {
            return Err(too_large_error.to_string());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

async fn read_body_limited(source: &mut impl ChunkSource, limit: usize) -> Result<Vec<u8>, String> {
    read_body_limited_with_error(source, limit, PACKAGE_TOO_LARGE).await
}

fn validate_github_repo(repo: &str) -> Result<(&str, &str), String> {
    if repo.is_empty() || repo.len() > 200 {
        return Err("Invalid GitHub repository identifier".to_string());
    }
    let mut parts = repo.split('/');
    let owner = parts
        .next()
        .ok_or_else(|| "Invalid GitHub repository identifier".to_string())?;
    let name = parts
        .next()
        .ok_or_else(|| "Invalid GitHub repository identifier".to_string())?;
    if parts.next().is_some() || owner.is_empty() || name.is_empty() {
        return Err("Invalid GitHub repository identifier".to_string());
    }
    if !owner.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("Invalid GitHub repository owner".to_string());
    }
    if name == "."
        || name == ".."
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    {
        return Err("Invalid GitHub repository name".to_string());
    }
    Ok((owner, name))
}

fn plugin_manifest_url(repo: &str) -> Result<reqwest::Url, String> {
    let (owner, name) = validate_github_repo(repo)?;
    reqwest::Url::parse(&format!(
        "https://raw.githubusercontent.com/{owner}/{name}/HEAD/manifest.json"
    ))
    .map_err(|e| format!("Invalid plugin manifest URL: {e}"))
}

fn plugin_versions_url(repo: &str) -> Result<reqwest::Url, String> {
    let (owner, name) = validate_github_repo(repo)?;
    reqwest::Url::parse(&format!(
        "https://raw.githubusercontent.com/{owner}/{name}/HEAD/versions.json"
    ))
    .map_err(|e| format!("Invalid plugin versions URL: {e}"))
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ValidatedReleaseUrl {
    url: reqwest::Url,
    repo: String,
    id: String,
    version: String,
}

fn validate_release_download_url(raw_url: &str) -> Result<ValidatedReleaseUrl, String> {
    let parsed = reqwest::Url::parse(raw_url).map_err(|e| format!("Invalid URL: {e}"))?;
    if parsed.scheme() != "https"
        || parsed.host_str() != Some("github.com")
        || parsed.port().is_some()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return Err(
            "Only HTTPS github.com release asset URLs are allowed for plugin downloads".to_string(),
        );
    }
    let path = parsed
        .path()
        .strip_prefix('/')
        .ok_or_else(|| "Invalid release URL path".to_string())?;
    let segments: Vec<&str> = path.split('/').collect();
    if segments.len() != 6 || segments[2] != "releases" || segments[3] != "download" {
        return Err(
            "Download URL must match https://github.com/<owner>/<repo>/releases/download/<version>/<id>-<version>.amby-pkg"
                .to_string(),
        );
    }
    let owner = segments[0];
    let name = segments[1];
    let version = segments[4];
    let filename = segments[5];

    let repo = format!("{owner}/{name}");
    validate_github_repo(&repo)?;
    validate_module_version(version)?;

    let stem = filename
        .strip_suffix(".amby-pkg")
        .ok_or_else(|| "Release asset filename must end with .amby-pkg".to_string())?;
    let suffix = format!("-{version}");
    let id = stem
        .strip_suffix(&suffix)
        .ok_or_else(|| "Release asset filename must match <id>-<version>.amby-pkg".to_string())?;
    validate_module_id(id)?;
    ensure_not_builtin_module(id)?;

    let canonical = format!(
        "https://github.com/{owner}/{name}/releases/download/{version}/{id}-{version}.amby-pkg"
    );
    if parsed.as_str() != canonical {
        return Err("Download URL must be canonical without encoded or extra segments".to_string());
    }

    let id = id.to_string();
    let version = version.to_string();

    Ok(ValidatedReleaseUrl {
        url: parsed,
        repo,
        id,
        version,
    })
}

fn github_https_redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("Too many redirects");
        }
        let url = attempt.url();
        let host = url.host_str().unwrap_or("");
        let allowed_host = host == "github.com"
            || host == "raw.githubusercontent.com"
            || host.ends_with(".githubusercontent.com");
        if url.scheme() != "https" || !allowed_host {
            return attempt.error("Redirect target is outside allowed HTTPS GitHub hosts");
        }
        attempt.follow()
    })
}

fn parse_plugin_registry_json(bytes: &[u8]) -> Result<Vec<PluginRegistryEntry>, String> {
    let entries: Vec<PluginRegistryEntry> =
        serde_json::from_slice(bytes).map_err(|e| format!("Invalid plugin registry JSON: {e}"))?;
    let mut seen_ids = BTreeSet::new();
    for entry in &entries {
        validate_module_id(&entry.id)?;
        ensure_not_builtin_module(&entry.id)?;
        validate_github_repo(&entry.repo)?;
        if entry.name.trim().is_empty() {
            return Err(format!("Registry entry {} is missing a name", entry.id));
        }
        if !seen_ids.insert(entry.id.clone()) {
            return Err(format!("Duplicate plugin registry entry: {}", entry.id));
        }
    }
    Ok(entries)
}

fn parse_plugin_repo_manifest_json(bytes: &[u8]) -> Result<PluginRepoManifest, String> {
    let manifest: PluginRepoManifest =
        serde_json::from_slice(bytes).map_err(|e| format!("Invalid plugin manifest JSON: {e}"))?;
    validate_module_id(&manifest.id)?;
    ensure_not_builtin_module(&manifest.id)?;
    if manifest.name.trim().is_empty() {
        return Err("Plugin manifest must specify a name".to_string());
    }
    validate_module_version(&manifest.version)?;
    let min_app = parse_strict_version(&manifest.min_app_version)
        .map_err(|e| format!("Invalid plugin manifest minAppVersion: {e}"))?;
    if let Some(max_raw) = &manifest.max_app_version {
        let max_app = parse_strict_version(max_raw)
            .map_err(|e| format!("Invalid plugin manifest maxAppVersion: {e}"))?;
        if min_app.cmp_precedence(&max_app).is_gt() {
            return Err("Plugin manifest minAppVersion cannot exceed maxAppVersion".to_string());
        }
    }
    if manifest.api_version == 0 {
        return Err("Plugin manifest apiVersion must be a positive integer".to_string());
    }
    Ok(manifest)
}

fn parse_plugin_versions_json(bytes: &[u8]) -> Result<BTreeMap<String, String>, String> {
    let versions: BTreeMap<String, String> =
        serde_json::from_slice(bytes).map_err(|e| format!("Invalid plugin versions JSON: {e}"))?;
    for (plugin_version, min_app_version) in &versions {
        parse_strict_version(plugin_version)
            .map_err(|e| format!("Invalid plugin version '{plugin_version}': {e}"))?;
        parse_strict_version(min_app_version)
            .map_err(|e| format!("Invalid minAppVersion '{min_app_version}': {e}"))?;
    }
    Ok(versions)
}

async fn fetch_allowed_json_bytes(url: reqwest::Url, limit: usize) -> Result<Vec<u8>, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(METADATA_FETCH_TIMEOUT_SECS))
        .connect_timeout(std::time::Duration::from_secs(
            METADATA_CONNECT_TIMEOUT_SECS,
        ))
        .redirect(github_https_redirect_policy())
        .build()
        .map_err(|e| e.to_string())?;

    let response = client
        .get(url)
        .header("User-Agent", "Amby-Notes-Package-Manager")
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|e| format!("Network error while fetching plugin metadata: {e}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "Plugin metadata request failed with HTTP status {}",
            response.status()
        ));
    }

    if response
        .content_length()
        .is_some_and(|length| length > limit as u64)
    {
        return Err(METADATA_TOO_LARGE.to_string());
    }

    read_body_limited_with_error(&mut ResponseChunks(response), limit, METADATA_TOO_LARGE).await
}

pub async fn fetch_plugin_registry() -> Result<Vec<PluginRegistryEntry>, String> {
    let url = reqwest::Url::parse(PLUGIN_REGISTRY_URL)
        .map_err(|e| format!("Invalid registry URL: {e}"))?;
    let bytes = fetch_allowed_json_bytes(url, MAX_REGISTRY_BYTES).await?;
    parse_plugin_registry_json(&bytes)
}

pub async fn fetch_plugin_manifest(repo: String) -> Result<PluginRepoManifest, String> {
    let url = plugin_manifest_url(&repo)?;
    let bytes = fetch_allowed_json_bytes(url, MAX_PLUGIN_META_BYTES).await?;
    parse_plugin_repo_manifest_json(&bytes)
}

pub async fn fetch_plugin_versions(repo: String) -> Result<BTreeMap<String, String>, String> {
    let url = plugin_versions_url(&repo)?;
    let bytes = fetch_allowed_json_bytes(url, MAX_PLUGIN_META_BYTES).await?;
    parse_plugin_versions_json(&bytes)
}

pub async fn download_remote_package(
    app: &tauri::AppHandle,
    url: String,
) -> Result<StagedPackageInfo, String> {
    let validated = validate_release_download_url(&url)?;

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .connect_timeout(std::time::Duration::from_secs(
            METADATA_CONNECT_TIMEOUT_SECS,
        ))
        .redirect(github_https_redirect_policy())
        .build()
        .map_err(|e| e.to_string())?;

    let response = client
        .get(validated.url)
        .header("User-Agent", "Amby-Notes-Package-Manager")
        .send()
        .await
        .map_err(|e| format!("Network error while fetching package: {e}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "Download failed with HTTP status {}",
            response.status()
        ));
    }

    if response
        .content_length()
        .is_some_and(|length| length > MAX_PACKAGE_BYTES as u64)
    {
        return Err(PACKAGE_TOO_LARGE.to_string());
    }
    let bytes = read_body_limited(&mut ResponseChunks(response), MAX_PACKAGE_BYTES).await?;

    let payload: RawPackagePayload = serde_json::from_slice(&bytes)
        .map_err(|e| format!("Failed to parse .amby-pkg archive: {e}"))?;

    if payload.manifest.id != validated.id || payload.manifest.version != validated.version {
        return Err("Downloaded package manifest does not match release asset URL".to_string());
    }

    stage_module(app, "remote".into(), payload.manifest, payload.files)
}

fn collect_package_files(
    root: &Path,
    current: &Path,
    files: &mut BTreeSet<String>,
) -> Result<(), String> {
    let metadata = fs::symlink_metadata(current).map_err(|e| e.to_string())?;
    if metadata.file_type().is_symlink() {
        return Err(format!(
            "Symbolic links are not allowed in staged packages: {}",
            current.display()
        ));
    }
    if metadata.is_dir() {
        for entry in fs::read_dir(current).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            collect_package_files(root, &entry.path(), files)?;
        }
        return Ok(());
    }
    if !metadata.is_file() {
        return Err(format!(
            "Unsupported staged package entry: {}",
            current.display()
        ));
    }

    let relative = current
        .strip_prefix(root)
        .map_err(|e| e.to_string())?
        .components()
        .map(|part| {
            part.as_os_str()
                .to_str()
                .ok_or_else(|| "Package paths must be UTF-8".to_string())
        })
        .collect::<Result<Vec<_>, _>>()?
        .join("/");
    if relative == "manifest.json" {
        return Ok(());
    }
    validate_relative_package_path(&relative)?;
    files.insert(relative);
    Ok(())
}

fn validate_staged_package(staging_dir: &Path) -> Result<ModuleManifest, String> {
    validate_staged_package_with(
        staging_dir,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )
}

fn validate_staged_package_with(
    staging_dir: &Path,
    trusted_key_id: &str,
    trusted_public_key_hex: &str,
) -> Result<ModuleManifest, String> {
    let manifest_path = paths::confine_rel_no_symlinks(staging_dir, "manifest.json")?;
    let manifest_metadata = fs::symlink_metadata(&manifest_path).map_err(|e| e.to_string())?;
    if manifest_metadata.file_type().is_symlink() || !manifest_metadata.is_file() {
        return Err("Staged package manifest.json must be a regular file".to_string());
    }
    let manifest_content = fs::read_to_string(&manifest_path).map_err(|e| e.to_string())?;
    let manifest: ModuleManifest = serde_json::from_str(&manifest_content)
        .map_err(|e| format!("Invalid staged package manifest: {e}"))?;
    validate_manifest_fields(&manifest)?;
    ensure_package_kind_allowed(&manifest)?;
    if !verify_manifest_signature_with(&manifest, trusted_key_id, trusted_public_key_hex)? {
        return Err("Invalid or untrusted Ed25519 package signature".to_string());
    }

    let mut actual_files = BTreeSet::new();
    collect_package_files(staging_dir, staging_dir, &mut actual_files)?;
    let expected_files = manifest.checksums.keys().cloned().collect::<BTreeSet<_>>();
    if actual_files != expected_files {
        return Err("Staged package file set does not match manifest checksums".to_string());
    }
    if !expected_files.contains(&manifest.entry) {
        return Err(format!(
            "Manifest entry file is missing: {}",
            manifest.entry
        ));
    }
    if let Some(style) = &manifest.style {
        if !expected_files.contains(style) {
            return Err(format!("Manifest style file is missing: {style}"));
        }
    }

    for path in expected_files {
        let file_path = paths::confine_rel_no_symlinks(staging_dir, &path)?;
        let metadata = fs::symlink_metadata(&file_path).map_err(|e| e.to_string())?;
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err(format!("Package file is not a regular file: {path}"));
        }
        let bytes = fs::read(&file_path).map_err(|e| e.to_string())?;
        let expected_hash = manifest
            .checksums
            .get(&path)
            .expect("expected package file is present in manifest");
        let actual_hash = compute_sha256(&bytes);
        if !actual_hash.eq_ignore_ascii_case(expected_hash) {
            return Err(format!(
                "Checksum mismatch for staged file {path}: expected {expected_hash}, got {actual_hash}"
            ));
        }
    }
    Ok(manifest)
}

fn validate_manifest_compatibility(root: &Path, manifest: &ModuleManifest) -> Result<(), String> {
    validate_manifest_compatibility_for_app(root, manifest, env!("CARGO_PKG_VERSION"))
}

fn validate_manifest_compatibility_for_app(
    root: &Path,
    manifest: &ModuleManifest,
    app_version_str: &str,
) -> Result<(), String> {
    let current_app_version = parse_strict_version(app_version_str)
        .map_err(|error| format!("Invalid application version: {error}"))?;
    let min_app_version = parse_strict_version(&manifest.min_app_version)
        .map_err(|error| format!("Invalid minAppVersion: {error}"))?;
    let max_app_version = manifest
        .max_app_version
        .as_deref()
        .map(parse_strict_version)
        .transpose()
        .map_err(|error| format!("Invalid maxAppVersion: {error}"))?;

    match manifest.api_version {
        Some(api_version) => {
            if api_version != PLUGIN_API_VERSION {
                return Err(format!(
                    "Module {} requires unsupported plugin apiVersion {} (supported: {})",
                    manifest.id, api_version, PLUGIN_API_VERSION
                ));
            }
            if current_app_version.cmp_precedence(&min_app_version).is_lt() {
                return Err(format!(
                    "Module {} requires Amby {} or newer (current {})",
                    manifest.id, manifest.min_app_version, current_app_version
                ));
            }
            if let Some(max_ver) = &max_app_version {
                if current_app_version.cmp_precedence(max_ver).is_gt() {
                    return Err(format!(
                        "Module {} supports Amby through {} (current {})",
                        manifest.id, max_ver, current_app_version
                    ));
                }
            }
        }
        None => {
            // Legacy packages without apiVersion must exactly pin the current app version.
            let Some(max_ver) = &max_app_version else {
                return Err(format!(
                    "Legacy module {} without apiVersion must pin an exact Amby version",
                    manifest.id
                ));
            };
            if current_app_version.cmp_precedence(&min_app_version).is_ne()
                || current_app_version.cmp_precedence(max_ver).is_ne()
            {
                return Err(format!(
                    "Legacy module {} without apiVersion must exactly match Amby {}",
                    manifest.id, current_app_version
                ));
            }
        }
    }

    if let Some(dependencies) = &manifest.dependencies {
        for (dependency_id, requirement) in dependencies {
            let module_dir = paths::confine_rel_no_symlinks(root, dependency_id)?;
            let versions_file = paths::confine_rel_no_symlinks(&module_dir, "versions.json")?;
            let meta = read_versions_meta(&versions_file, &module_dir)?.ok_or_else(|| {
                format!("Missing module dependency {dependency_id}@{requirement}")
            })?;
            let active_version = parse_strict_version(&meta.active_version)
                .map_err(|error| format!("Invalid active dependency version: {error}"))?;
            let active_dir = paths::confine_rel_no_symlinks(&module_dir, &meta.active_version)?;
            let dependency_manifest = validate_staged_package(&active_dir)?;
            if dependency_manifest.id != *dependency_id
                || dependency_manifest.version != meta.active_version
            {
                return Err("Dependency manifest does not match its installed identity".into());
            }
            let version_req = parse_dependency_requirement(requirement)?;
            if !version_req.matches(&active_version) {
                return Err(format!(
                    "Unsatisfied module dependency {dependency_id}@{requirement} (installed {})",
                    meta.active_version
                ));
            }
        }
    }
    Ok(())
}

fn read_versions_meta(
    versions_file: &Path,
    module_dir: &Path,
) -> Result<Option<ModuleVersionsMeta>, String> {
    let metadata = match fs::symlink_metadata(versions_file) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err("Module versions metadata cannot be a symbolic link".to_string());
    }
    let content = fs::read_to_string(versions_file).map_err(|e| e.to_string())?;
    let meta = serde_json::from_str::<ModuleVersionsMeta>(&content)
        .map_err(|e| format!("Corrupt version history: {e}"))?;
    validate_versions_fields(&meta)?;
    for version in &meta.installed_versions {
        let version_dir = paths::confine_rel_no_symlinks(module_dir, version)?;
        if !version_dir.is_dir() {
            return Err(format!(
                "Installed module version directory does not exist: {version}"
            ));
        }
    }
    Ok(Some(meta))
}

fn validate_versions_fields(meta: &ModuleVersionsMeta) -> Result<(), String> {
    validate_module_version(&meta.active_version)?;
    if meta.installed_versions.is_empty() || !meta.installed_versions.contains(&meta.active_version)
    {
        return Err("Version history has no active installed version".into());
    }
    let mut unique = BTreeSet::new();
    for version in &meta.installed_versions {
        validate_module_version(version)?;
        if !unique.insert(version) {
            return Err("Duplicate installed module version".into());
        }
    }
    Ok(())
}

fn atomic_write_versions(versions_file: &Path, meta: &ModuleVersionsMeta) -> Result<(), String> {
    let meta_json = serde_json::to_string_pretty(meta).map_err(|e| e.to_string())?;
    frontmatter::atomic_write(versions_file, &meta_json)
}

pub fn publish_module(
    app: &tauri::AppHandle,
    staging_id: String,
    module_id: String,
    version: String,
) -> Result<PublishModuleResult, String> {
    let _guard = PACKAGE_GATE.lock().map_err(|error| error.to_string())?;
    publish_module_at(&modules_root(app)?, staging_id, module_id, version)
}

fn publish_module_at(
    root: &Path,
    staging_id: String,
    module_id: String,
    version: String,
) -> Result<PublishModuleResult, String> {
    publish_module_with_writer(root, staging_id, module_id, version, atomic_write_versions)
}

fn publish_module_with_writer(
    root: &Path,
    staging_id: String,
    module_id: String,
    version: String,
    write_meta: impl FnOnce(&Path, &ModuleVersionsMeta) -> Result<(), String>,
) -> Result<PublishModuleResult, String> {
    publish_module_with_writer_and_trust(
        root,
        staging_id,
        module_id,
        version,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
        write_meta,
    )
}

fn publish_module_with_writer_and_trust(
    root: &Path,
    staging_id: String,
    module_id: String,
    version: String,
    trusted_key_id: &str,
    trusted_public_key_hex: &str,
    write_meta: impl FnOnce(&Path, &ModuleVersionsMeta) -> Result<(), String>,
) -> Result<PublishModuleResult, String> {
    validate_staging_id(&staging_id)?;
    validate_module_id(&module_id)?;
    validate_module_version(&version)?;
    if let Some((recovered_staging_id, recovered)) =
        recover_pending_publish_with(root, &module_id, trusted_key_id, trusted_public_key_hex)?
    {
        if recovered_staging_id == staging_id && recovered.installed_version == version {
            return Ok(recovered);
        }
    }
    let staging_parent = paths::confine_rel_no_symlinks(root, ".staging")?;
    let staging_dir = paths::confine_rel_no_symlinks(&staging_parent, &staging_id)?;
    if !staging_dir.is_dir() {
        return Err(format!("Staging directory not found: {staging_id}"));
    }
    let staged_manifest =
        validate_staged_package_with(&staging_dir, trusted_key_id, trusted_public_key_hex)?;
    if staged_manifest.id != module_id || staged_manifest.version != version {
        return Err("Publish arguments do not match the staged package manifest".to_string());
    }
    validate_manifest_compatibility(root, &staged_manifest)?;

    let module_dir = paths::confine_rel_no_symlinks(root, &module_id)?;
    if module_dir.exists() {
        let metadata = fs::symlink_metadata(&module_dir).map_err(|e| e.to_string())?;
        if metadata.file_type().is_symlink() || !metadata.is_dir() {
            return Err(format!("Module path is not a directory: {module_id}"));
        }
    } else {
        fs::create_dir(&module_dir).map_err(|e| e.to_string())?;
    }
    let versions_file = paths::confine_rel_no_symlinks(&module_dir, "versions.json")?;
    let existing_meta = read_versions_meta(&versions_file, &module_dir)?;
    if existing_meta.is_none()
        && fs::read_dir(&module_dir)
            .map_err(|e| e.to_string())?
            .next()
            .is_some()
    {
        return Err(format!(
            "Module directory has no valid version history: {module_id}"
        ));
    }
    let target_dir = paths::confine_rel_no_symlinks(&module_dir, &version)?;
    if target_dir.exists() {
        return Err(format!(
            "Module version is already installed: {module_id}@{version}"
        ));
    }
    // Never move the active version backwards by publishing: that is what an
    // explicit rollback is for. (The same version is already refused above.)
    if let Some(meta) = &existing_meta {
        let active = parse_strict_version(&meta.active_version)?;
        if parse_strict_version(&version)? <= active {
            return Err(format!(
                "Module version is not newer than the active version: {module_id}@{version} (active {})",
                meta.active_version
            ));
        }
    }

    let mut versions_meta = existing_meta.clone().unwrap_or(ModuleVersionsMeta {
        active_version: version.clone(),
        installed_versions: Vec::new(),
    });
    let previous_version = if versions_meta.installed_versions.is_empty() {
        None
    } else if versions_meta.active_version != version {
        Some(versions_meta.active_version.clone())
    } else {
        None
    };
    if !versions_meta.installed_versions.contains(&version) {
        versions_meta.installed_versions.push(version.clone());
    }
    versions_meta.active_version = version.clone();

    let journal_path = paths::confine_rel_no_symlinks(&module_dir, "pending-publish.json")?;
    let journal = PendingModulePublish {
        format_version: 1,
        staging_id: staging_id.clone(),
        manifest: staged_manifest,
        previous_meta: existing_meta,
        next_meta: versions_meta.clone(),
    };
    frontmatter::atomic_write(
        &journal_path,
        &serde_json::to_string_pretty(&journal).map_err(|e| e.to_string())?,
    )?;
    // Both paths live on the same filesystem; do not fall back to a partially
    // visible recursive copy. PACKAGE_GATE serializes app callers and we reject
    // existing versions above, but pathname checks cannot exclude an external
    // process creating/swapping the target after that check (see paths.rs).
    fs::rename(&staging_dir, &target_dir).map_err(|error| error.to_string())?;
    if let Err(error) = write_meta(&versions_file, &versions_meta) {
        // Atomic writes can fail while syncing *after* publication. Retain the
        // complete version either way: deleting it could break active metadata.
        // Old versions remain available; report the ambiguous outcome honestly.
        return Err(format!(
            "Version files retained at {} after metadata write failure: {error}",
            target_dir.display()
        ));
    }

    fs::remove_file(&journal_path).map_err(|e| e.to_string())?;
    Ok(PublishModuleResult {
        success: true,
        module_id,
        installed_version: version,
        previous_version,
        install_path: target_dir.to_string_lossy().to_string(),
    })
}

pub fn rollback_module(
    app: &tauri::AppHandle,
    module_id: String,
) -> Result<RollbackModuleResult, String> {
    let _guard = PACKAGE_GATE.lock().map_err(|error| error.to_string())?;
    rollback_module_at(&modules_root(app)?, module_id)
}

fn rollback_module_at(root: &Path, module_id: String) -> Result<RollbackModuleResult, String> {
    validate_module_id(&module_id)?;
    recover_pending_publish(root, &module_id)?;
    let module_dir = paths::confine_rel_no_symlinks(root, &module_id)?;
    let versions_file = paths::confine_rel_no_symlinks(&module_dir, "versions.json")?;

    if !versions_file.is_file() {
        return Err(format!("Module {module_id} has no version history"));
    }

    let mut meta = read_versions_meta(&versions_file, &module_dir)?
        .ok_or_else(|| format!("Module {module_id} has no version history"))?;

    let current = meta.active_version.clone();
    let prev = meta
        .installed_versions
        .iter()
        .rev()
        .find(|v| **v != current)
        .cloned()
        .ok_or_else(|| format!("No previous version available for rollback of {module_id}"))?;

    let target_dir = paths::confine_rel_no_symlinks(&module_dir, &prev)?;
    if !target_dir.is_dir() {
        return Err(format!(
            "Rollback target version directory does not exist: {}",
            target_dir.display()
        ));
    }

    let manifest = validate_staged_package(&target_dir)?;
    if manifest.id != module_id || manifest.version != prev {
        return Err("Rollback target manifest does not match its installed path".to_string());
    }
    validate_manifest_compatibility(root, &manifest)?;
    meta.active_version = prev.clone();
    atomic_write_versions(&versions_file, &meta)?;

    Ok(RollbackModuleResult {
        success: true,
        module_id,
        rolled_back_to_version: prev,
        previous_version: current,
        active_install_path: target_dir.to_string_lossy().to_string(),
    })
}

pub fn uninstall_module(app: &tauri::AppHandle, module_id: String) -> Result<(), String> {
    let _guard = PACKAGE_GATE.lock().map_err(|error| error.to_string())?;
    uninstall_module_at(&modules_root(app)?, module_id)
}

fn uninstall_module_at(root: &Path, module_id: String) -> Result<(), String> {
    validate_module_id(&module_id)?;
    let module_dir = paths::confine_rel_no_symlinks(root, &module_id)?;
    if module_dir.exists() {
        let metadata = fs::symlink_metadata(&module_dir).map_err(|e| e.to_string())?;
        if metadata.file_type().is_symlink() {
            return Err("Refusing to uninstall a symbolic-link module directory".to_string());
        }
        fs::remove_dir_all(&module_dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn list_installed_modules(app: &tauri::AppHandle) -> Result<Vec<InstalledModuleInfo>, String> {
    let _guard = PACKAGE_GATE.lock().map_err(|error| error.to_string())?;
    list_installed_modules_at(&modules_root(app)?)
}

fn list_installed_modules_at(root: &Path) -> Result<Vec<InstalledModuleInfo>, String> {
    let mut result = Vec::new();
    for entry in fs::read_dir(root).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name == ".staging"
            || entry
                .file_type()
                .map_err(|error| error.to_string())?
                .is_file()
        {
            continue;
        }
        // Corrupt installations must not yield executable paths or recurse
        // through attacker-controlled aliases during size calculation.
        let info = installed_module_at(root, &name)?;
        result.push(info);
    }
    Ok(result)
}

pub fn get_module_entry_path(app: &tauri::AppHandle, module_id: String) -> Result<String, String> {
    let _guard = PACKAGE_GATE.lock().map_err(|error| error.to_string())?;
    get_module_entry_path_at(&modules_root(app)?, module_id)
}

fn get_module_entry_path_at(root: &Path, module_id: String) -> Result<String, String> {
    Ok(installed_module_at(root, &module_id)?.entry_path)
}

fn read_verified_package_text(
    active_dir: &Path,
    rel_path: &str,
    expected_hash: &str,
) -> Result<String, String> {
    let full_path = paths::confine_rel_no_symlinks(active_dir, rel_path)?;
    let metadata = fs::symlink_metadata(&full_path).map_err(|e| e.to_string())?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(format!("Package file is not a regular file: {rel_path}"));
    }
    let bytes = fs::read(&full_path).map_err(|e| e.to_string())?;
    let actual_hash = compute_sha256(&bytes);
    if !actual_hash.eq_ignore_ascii_case(expected_hash) {
        return Err(format!(
            "Checksum mismatch for verified file {rel_path}: expected {expected_hash}, got {actual_hash}"
        ));
    }
    String::from_utf8(bytes).map_err(|e| format!("Package file {rel_path} is not valid UTF-8: {e}"))
}

/// Reads an allow-listed, officially signed installed module bundle directly from the package store.
/// Never accepts a renderer-supplied path or URL, and never executes community or unlisted modules.
pub fn read_verified_official_module(
    app: &tauri::AppHandle,
    module_id: String,
) -> Result<VerifiedOfficialModuleBundle, String> {
    let _guard = PACKAGE_GATE.lock().map_err(|error| error.to_string())?;
    read_verified_official_module_at(
        &modules_root(app)?,
        &module_id,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )
}

fn read_verified_official_module_at(
    root: &Path,
    module_id: &str,
    trusted_key_id: &str,
    trusted_public_key_hex: &str,
) -> Result<VerifiedOfficialModuleBundle, String> {
    validate_module_id(module_id)?;
    if !TRUSTED_OFFICIAL_RENDERER_MODULES.contains(&module_id) {
        return Err(format!(
            "Module {module_id} is not allow-listed for renderer execution"
        ));
    }
    recover_pending_publish_with(root, module_id, trusted_key_id, trusted_public_key_hex)?;
    let module_dir = paths::confine_rel_no_symlinks(root, module_id)?;
    let versions_file = paths::confine_rel_no_symlinks(&module_dir, "versions.json")?;
    let meta = read_versions_meta(&versions_file, &module_dir)?
        .ok_or_else(|| format!("Module {module_id} is not installed"))?;
    let active_dir = paths::confine_rel_no_symlinks(&module_dir, &meta.active_version)?;
    let manifest =
        validate_staged_package_with(&active_dir, trusted_key_id, trusted_public_key_hex)?;
    if manifest.kind != "official" {
        return Err(format!(
            "Only official packages may load into the renderer: {module_id}"
        ));
    }
    if manifest.id != module_id || manifest.version != meta.active_version {
        return Err("Installed manifest does not match its module and version".into());
    }
    validate_manifest_compatibility(root, &manifest)?;

    let entry_hash = manifest
        .checksums
        .get(&manifest.entry)
        .ok_or_else(|| format!("Manifest checksum missing for entry: {}", manifest.entry))?;
    let entry_source = read_verified_package_text(&active_dir, &manifest.entry, entry_hash)?;

    let style_source = match &manifest.style {
        Some(style_rel) => {
            let style_hash = manifest
                .checksums
                .get(style_rel)
                .ok_or_else(|| format!("Manifest checksum missing for style: {style_rel}"))?;
            Some(read_verified_package_text(
                &active_dir,
                style_rel,
                style_hash,
            )?)
        }
        None => None,
    };

    Ok(VerifiedOfficialModuleBundle {
        manifest,
        entry_source,
        style_source,
    })
}

fn installed_module_at(root: &Path, module_id: &str) -> Result<InstalledModuleInfo, String> {
    validate_module_id(module_id)?;
    recover_pending_publish(root, module_id)?;
    let module_dir = paths::confine_rel_no_symlinks(root, module_id)?;
    let versions_file = paths::confine_rel_no_symlinks(&module_dir, "versions.json")?;
    let meta = read_versions_meta(&versions_file, &module_dir)?
        .ok_or_else(|| format!("Module {module_id} is not installed"))?;
    let active_dir = paths::confine_rel_no_symlinks(&module_dir, &meta.active_version)?;
    let manifest = validate_staged_package(&active_dir)?;
    if manifest.id != module_id || manifest.version != meta.active_version {
        return Err("Installed manifest does not match its module and version".into());
    }
    validate_manifest_compatibility(root, &manifest)?;
    let entry_path = paths::confine_rel_no_symlinks(&active_dir, &manifest.entry)?;
    Ok(InstalledModuleInfo {
        module_id: module_id.into(),
        active_version: meta.active_version,
        installed_versions: meta.installed_versions,
        install_path: active_dir.to_string_lossy().into(),
        entry_path: entry_path.to_string_lossy().into(),
        size_bytes: dir_size(&module_dir),
    })
}

fn dir_size(path: &Path) -> u64 {
    let mut size = 0;
    if let Ok(entries) = fs::read_dir(path) {
        for entry in entries.flatten() {
            let p = entry.path();
            if let Ok(meta) = fs::symlink_metadata(&p) {
                if meta.is_dir() {
                    size += dir_size(&p);
                } else if meta.is_file() {
                    size += meta.len();
                }
            }
        }
    }
    size
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let root =
                std::env::temp_dir().join(format!("amby-package-test-{}", ulid::Ulid::generate()));
            fs::create_dir(&root).unwrap();
            Self(root.canonicalize().unwrap())
        }
        fn stage(&self, version: &str) -> StagedPackageInfo {
            let (manifest, files) = payload(version);
            stage_module_at(&self.0, "client-hint".into(), manifest, files).unwrap()
        }
        fn publish(&self, version: &str) {
            let stage = self.stage(version);
            publish_module_at(
                &self.0,
                stage.staging_id,
                "example.plugin".into(),
                version.into(),
            )
            .unwrap();
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn payload(version: &str) -> (ModuleManifest, BTreeMap<String, String>) {
        let files: BTreeMap<String, String> = BTreeMap::from([(
            "lib/index.js".into(),
            format!("export const version = '{version}';"),
        )]);
        let manifest = ModuleManifest {
            format_version: 1,
            id: "example.plugin".into(),
            name: "Example".into(),
            version: version.into(),
            publisher: "Example".into(),
            kind: "community".into(),
            api_version: Some(PLUGIN_API_VERSION),
            min_app_version: "0.1.5".into(),
            max_app_version: None,
            entry: "lib/index.js".into(),
            style: None,
            permissions: vec![],
            checksums: files
                .iter()
                .map(|(path, content)| (path.clone(), compute_sha256(content.as_bytes())))
                .collect(),
            signature: ModuleSignature {
                key_id: "".into(),
                sig: "".into(),
            },
            dependencies: None,
        };
        (manifest, files)
    }

    #[test]
    fn package_lifecycle_preserves_versions_and_resolves_verified_entry() {
        let root = Fixture::new();
        let first = root.stage("1.0.0");
        let second = root.stage("1.0.0");
        assert_ne!(first.staging_id, "client-hint");
        assert_ne!(first.staging_id, second.staging_id);
        publish_module_at(
            &root.0,
            first.staging_id,
            "example.plugin".into(),
            "1.0.0".into(),
        )
        .unwrap();
        let original =
            fs::read(get_module_entry_path_at(&root.0, "example.plugin".into()).unwrap()).unwrap();
        assert!(publish_module_at(
            &root.0,
            second.staging_id,
            "example.plugin".into(),
            "1.0.0".into()
        )
        .is_err());
        assert_eq!(
            fs::read(get_module_entry_path_at(&root.0, "example.plugin".into()).unwrap()).unwrap(),
            original
        );
        root.publish("1.1.0-beta.1+build");
        let info = list_installed_modules_at(&root.0).unwrap().remove(0);
        assert_eq!(info.installed_versions, ["1.0.0", "1.1.0-beta.1+build"]);
        assert_eq!(info.active_version, "1.1.0-beta.1+build");
        rollback_module_at(&root.0, "example.plugin".into()).unwrap();
        assert_eq!(
            fs::read(get_module_entry_path_at(&root.0, "example.plugin".into()).unwrap()).unwrap(),
            original
        );
        uninstall_module_at(&root.0, "example.plugin".into()).unwrap();
        assert!(list_installed_modules_at(&root.0).unwrap().is_empty());
    }

    #[test]
    fn community_packages_are_rejected_while_third_party_modules_are_disabled() {
        let root = Fixture::new();
        // A package staged while the gate was open must not be publishable once closed.
        let staged = root.stage("1.0.0");
        TEST_THIRD_PARTY_ALLOWED.with(|value| value.set(false));
        let (manifest, files) = payload("1.0.0");
        assert_eq!(manifest.kind, "community");
        let rejected = stage_module_at(&root.0, "hint".into(), manifest, files);
        assert!(rejected.is_err());
        assert!(publish_module_at(
            &root.0,
            staged.staging_id,
            "example.plugin".into(),
            "1.0.0".into()
        )
        .is_err());
        assert!(list_installed_modules_at(&root.0).unwrap().is_empty());
        // Official packages are not affected by the gate.
        let (mut official, _) = payload("1.0.0");
        official.kind = "official".into();
        assert!(ensure_package_kind_allowed(&official).is_ok());
    }

    struct CountingChunks {
        remaining: usize,
        pulled: usize,
    }
    impl ChunkSource for CountingChunks {
        async fn next_chunk(&mut self) -> Result<Option<Vec<u8>>, String> {
            if self.remaining == 0 {
                return Ok(None);
            }
            self.remaining -= 1;
            self.pulled += 1;
            Ok(Some(vec![0; 10]))
        }
    }

    #[test]
    fn oversized_body_is_refused_before_it_is_read_in_full() {
        let mut source = CountingChunks {
            remaining: 1000,
            pulled: 0,
        };
        let result = tauri::async_runtime::block_on(read_body_limited(&mut source, 95));
        assert_eq!(result.unwrap_err(), PACKAGE_TOO_LARGE);
        assert!(source.pulled <= 10, "pulled {} chunks", source.pulled);

        let mut fits = CountingChunks {
            remaining: 9,
            pulled: 0,
        };
        let body = tauri::async_runtime::block_on(read_body_limited(&mut fits, 95)).unwrap();
        assert_eq!(body.len(), 90);
    }

    #[test]
    fn publishing_an_older_version_than_the_active_one_is_refused() {
        let root = Fixture::new();
        root.publish("2.0.0");
        let history = root.0.join("example.plugin/versions.json");
        let original = fs::read(&history).unwrap();
        let older = root.stage("1.5.0");
        let result = publish_module_at(
            &root.0,
            older.staging_id,
            "example.plugin".into(),
            "1.5.0".into(),
        );
        assert!(result.is_err(), "downgrade was published");
        assert_eq!(fs::read(&history).unwrap(), original);
        let info = list_installed_modules_at(&root.0).unwrap().remove(0);
        assert_eq!(info.active_version, "2.0.0");
        assert_eq!(info.installed_versions, ["2.0.0"]);
    }

    #[test]
    fn invalid_identifiers_and_aliased_package_paths_are_rejected() {
        let root = Fixture::new();
        for bad in [
            "",
            "..",
            "../escape",
            "/absolute",
            "C:\\escape",
            "x/y",
            ".staging",
        ] {
            assert!(uninstall_module_at(&root.0, bad.into()).is_err(), "{bad}");
            assert!(rollback_module_at(&root.0, bad.into()).is_err(), "{bad}");
            assert!(
                get_module_entry_path_at(&root.0, bad.into()).is_err(),
                "{bad}"
            );
        }
        for bad in ["", "1", "1.2", "01.2.3", "../1.0.0", "1.0.0/child"] {
            assert!(validate_module_version(bad).is_err(), "{bad}");
        }
        for bad in [
            "a//b", "a/./b", "a/../b", "a/", "C:stream", "a\\b", "a/NUL.js", "a/file.", "a/file ",
        ] {
            assert!(validate_relative_package_path(bad).is_err(), "{bad}");
        }
        for invalid in ["éé", "0é0", "💥", "0g"] {
            assert!(hex_decode(invalid).is_err());
        }
    }

    #[test]
    fn staging_requires_exact_file_set_and_a_declared_entry() {
        let root = Fixture::new();
        let (manifest, mut files) = payload("1.0.0");
        files.insert("extra.js".into(), "extra".into());
        assert!(stage_module_at(&root.0, "hint".into(), manifest.clone(), files).is_err());
        let (_, files) = payload("1.0.0");
        let mut bad = manifest;
        bad.entry = "missing.js".into();
        assert!(stage_module_at(&root.0, "hint".into(), bad, files).is_err());
        assert!(fs::read_dir(&root.0).unwrap().next().is_none());
    }

    #[test]
    fn publish_revalidates_identity_and_staged_bytes_before_switching_version() {
        let root = Fixture::new();
        root.publish("1.0.0");
        let history = root.0.join("example.plugin/versions.json");
        let original = fs::read(&history).unwrap();
        let staged = root.stage("2.0.0");
        assert!(publish_module_at(
            &root.0,
            staged.staging_id.clone(),
            "different.plugin".into(),
            "2.0.0".into()
        )
        .is_err());
        fs::write(
            Path::new(&staged.staging_path).join("lib/index.js"),
            "changed",
        )
        .unwrap();
        assert!(publish_module_at(
            &root.0,
            staged.staging_id,
            "example.plugin".into(),
            "2.0.0".into()
        )
        .is_err());
        assert_eq!(fs::read(&history).unwrap(), original);
        assert!(!root.0.join("example.plugin/2.0.0").exists());
    }

    #[test]
    fn corrupted_history_and_entry_are_never_exposed_as_executable_paths() {
        let root = Fixture::new();
        root.publish("1.0.0");
        let entry = get_module_entry_path_at(&root.0, "example.plugin".into()).unwrap();
        fs::write(&entry, "tampered").unwrap();
        assert!(get_module_entry_path_at(&root.0, "example.plugin".into()).is_err());
        assert!(list_installed_modules_at(&root.0).is_err());
        let history = root.0.join("example.plugin/versions.json");
        let corrupt = br#"{"activeVersion":"../../outside","installedVersions":["../../outside"]}"#;
        fs::write(&history, corrupt).unwrap();
        assert!(get_module_entry_path_at(&root.0, "example.plugin".into()).is_err());
        assert!(rollback_module_at(&root.0, "example.plugin".into()).is_err());
        let stage = root.stage("2.0.0");
        assert!(publish_module_at(
            &root.0,
            stage.staging_id,
            "example.plugin".into(),
            "2.0.0".into()
        )
        .is_err());
        assert_eq!(fs::read(&history).unwrap(), corrupt);
    }

    #[test]
    fn first_install_can_retry_the_consumed_staging_handle_after_metadata_failure() {
        let root = Fixture::new();
        let stage = root.stage("1.0.0");
        assert!(publish_module_with_writer(
            &root.0,
            stage.staging_id.clone(),
            "example.plugin".into(),
            "1.0.0".into(),
            |_, _| Err("injected failure".into())
        )
        .is_err());
        assert!(!Path::new(&stage.staging_path).exists());
        publish_module_at(
            &root.0,
            stage.staging_id,
            "example.plugin".into(),
            "1.0.0".into(),
        )
        .unwrap();
        let info = list_installed_modules_at(&root.0).unwrap().remove(0);
        assert_eq!(info.active_version, "1.0.0");
        assert!(!root.0.join("example.plugin/pending-publish.json").exists());
    }

    #[test]
    fn recovery_rejects_a_tampered_publication_journal_without_rewriting_history() {
        let root = Fixture::new();
        root.publish("1.0.0");
        let history = root.0.join("example.plugin/versions.json");
        let before = fs::read(&history).unwrap();
        let stage = root.stage("2.0.0");
        assert!(publish_module_with_writer(
            &root.0,
            stage.staging_id,
            "example.plugin".into(),
            "2.0.0".into(),
            |_, _| Err("injected failure".into())
        )
        .is_err());
        let journal_path = root.0.join("example.plugin/pending-publish.json");
        let mut journal: PendingModulePublish =
            serde_json::from_slice(&fs::read(&journal_path).unwrap()).unwrap();
        journal.manifest.version = "../../outside".into();
        fs::write(&journal_path, serde_json::to_vec(&journal).unwrap()).unwrap();
        assert!(get_module_entry_path_at(&root.0, "example.plugin".into()).is_err());
        assert_eq!(fs::read(&history).unwrap(), before);
    }

    #[test]
    fn recovery_validates_previous_history_even_after_next_metadata_was_published() {
        let root = Fixture::new();
        root.publish("1.0.0");
        let stage = root.stage("2.0.0");
        assert!(publish_module_with_writer(
            &root.0,
            stage.staging_id,
            "example.plugin".into(),
            "2.0.0".into(),
            |path, meta| {
                atomic_write_versions(path, meta)?;
                Err("injected failure after metadata publication".into())
            }
        )
        .is_err());
        let history = root.0.join("example.plugin/versions.json");
        let before = fs::read(&history).unwrap();
        let path = root.0.join("example.plugin/pending-publish.json");
        let mut journal: PendingModulePublish =
            serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        journal.previous_meta.as_mut().unwrap().active_version = "../../outside".into();
        fs::write(&path, serde_json::to_vec(&journal).unwrap()).unwrap();
        let before_journal = fs::read(&path).unwrap();
        assert!(get_module_entry_path_at(&root.0, "example.plugin".into()).is_err());
        assert_eq!(fs::read(&history).unwrap(), before);
        assert_eq!(fs::read(&path).unwrap(), before_journal);
    }

    #[test]
    fn failed_metadata_publication_retains_old_and_new_version_files() {
        for published in [false, true] {
            let root = Fixture::new();
            root.publish("1.0.0");
            let stage = root.stage("2.0.0");
            let result = publish_module_with_writer(
                &root.0,
                stage.staging_id,
                "example.plugin".into(),
                "2.0.0".into(),
                |path, meta| {
                    if published {
                        atomic_write_versions(path, meta)?;
                    }
                    Err("injected metadata write/sync failure".into())
                },
            );
            assert!(result.unwrap_err().contains("retained"));
            assert!(root.0.join("example.plugin/1.0.0/lib/index.js").is_file());
            assert!(root.0.join("example.plugin/2.0.0/lib/index.js").is_file());
            let entry = get_module_entry_path_at(&root.0, "example.plugin".into()).unwrap();
            assert!(entry.contains("2.0.0"));
            assert!(!root.0.join("example.plugin/pending-publish.json").exists());
        }
    }

    #[cfg(unix)]
    #[test]
    fn symlink_aliases_cannot_publish_read_rollback_or_delete_another_package() {
        use std::os::unix::fs::symlink;
        let root = Fixture::new();
        root.publish("1.0.0");
        let target = root.0.join("example.plugin");
        symlink(&target, root.0.join("alias.plugin")).unwrap();
        assert!(uninstall_module_at(&root.0, "alias.plugin".into()).is_err());
        assert!(get_module_entry_path_at(&root.0, "alias.plugin".into()).is_err());
        assert!(rollback_module_at(&root.0, "alias.plugin".into()).is_err());
        assert!(list_installed_modules_at(&root.0).is_err());
        assert!(target.join("1.0.0/lib/index.js").is_file());
        let stage = root.stage("2.0.0");
        let staging = root.0.join(".staging");
        symlink(&stage.staging_path, staging.join("alias")).unwrap();
        assert!(publish_module_at(
            &root.0,
            "alias".into(),
            "example.plugin".into(),
            "2.0.0".into()
        )
        .is_err());
        let entry = Path::new(&stage.staging_path).join("lib/index.js");
        fs::remove_file(&entry).unwrap();
        symlink(target.join("1.0.0/lib/index.js"), &entry).unwrap();
        assert!(publish_module_at(
            &root.0,
            stage.staging_id,
            "example.plugin".into(),
            "2.0.0".into()
        )
        .is_err());
    }

    /// Public half of the leaked key `amby-official-2026` (revoked, MOD-01).
    /// Only the public half is kept, to prove it is no longer trusted.
    const REVOKED_PUBLIC_KEY_HEX: &str =
        "540caa0bdc9a519b774ad2ee4fb3e2278d149ee0ecfaa0d54ba75e6ad66c9dda";
    const REVOKED_KEY_ID: &str = "amby-official-2026";
    const PLACEHOLDER_PUBLIC_KEY_HEX: &str =
        "0000000000000000000000000000000000000000000000000000000000000000";

    /// Test-only ephemeral signing key; never trusted in production builds.
    struct TestSigner {
        pair: ring::signature::Ed25519KeyPair,
        public_hex: String,
    }

    impl TestSigner {
        fn new() -> Self {
            use ring::signature::KeyPair;
            let rng = ring::rand::SystemRandom::new();
            let pkcs8 = ring::signature::Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
            let pair = ring::signature::Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
            let public_hex = pair
                .public_key()
                .as_ref()
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect();
            Self { pair, public_hex }
        }

        fn sign(&self, message: &[u8]) -> String {
            let sig: String = self
                .pair
                .sign(message)
                .as_ref()
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect();
            format!("ed25519:{sig}")
        }

        fn official_manifest(&self, key_id: &str) -> ModuleManifest {
            let (mut manifest, _) = payload("1.0.0");
            manifest.kind = "official".into();
            manifest.signature.key_id = key_id.into();
            let bytes = canonical_manifest_bytes(&manifest).unwrap();
            manifest.signature.sig = self.sign(&bytes);
            manifest
        }
    }

    #[test]
    fn test_ed25519_verification_rejects_fake_signature() {
        let signer = TestSigner::new();
        let msg = b"amby-package-manifest-test-payload";
        let res = verify_ed25519(&signer.public_hex, msg, "ed25519:anything");
        assert!(res.is_err() || !res.unwrap());

        let random_hex_sig = format!("ed25519:{}", "00112233".repeat(16));
        assert!(!verify_ed25519(&signer.public_hex, msg, &random_hex_sig).unwrap());
    }

    #[test]
    fn test_ed25519_verification_accepts_valid_signature() {
        let signer = TestSigner::new();
        let msg = b"amby-package-manifest-test-payload";
        let sig = signer.sign(msg);
        assert!(verify_ed25519(&signer.public_hex, msg, &sig).unwrap());
        assert!(!verify_ed25519(&signer.public_hex, b"other", &sig).unwrap());
    }

    #[test]
    fn all_zero_public_key_never_verifies() {
        let signer = TestSigner::new();
        let msg = b"amby-package-manifest-test-payload";
        let sig = signer.sign(msg);
        assert!(!verify_ed25519(PLACEHOLDER_PUBLIC_KEY_HEX, msg, &sig).unwrap());
        assert!(!verify_ed25519(PLACEHOLDER_PUBLIC_KEY_HEX, msg, &"0".repeat(128)).unwrap());
    }

    #[test]
    fn signed_official_manifest_verifies_only_against_its_own_trust_anchor() {
        let signer = TestSigner::new();
        let other = TestSigner::new();
        let manifest = signer.official_manifest("test-key");
        assert!(verify_manifest_signature_with(&manifest, "test-key", &signer.public_hex).unwrap());
        assert!(!verify_manifest_signature_with(&manifest, "test-key", &other.public_hex).unwrap());
        assert!(
            !verify_manifest_signature_with(&manifest, "other-id", &signer.public_hex).unwrap()
        );
    }

    #[test]
    fn production_trust_rejects_test_signed_and_revoked_key_packages() {
        let signer = TestSigner::new();
        // A package signed with a test key never passes the production trust.
        assert_ne!(OFFICIAL_ED25519_PUBLIC_KEY_HEX, signer.public_hex);
        let manifest = signer.official_manifest(OFFICIAL_ED25519_KEY_ID);
        assert!(!verify_manifest_signature(&manifest).unwrap());
        // The revoked key id is refused even with a signature that is valid for it.
        let revoked = signer.official_manifest(REVOKED_KEY_ID);
        assert!(!verify_manifest_signature(&revoked).unwrap());
        assert!(!verify_manifest_signature_with(
            &revoked,
            OFFICIAL_ED25519_KEY_ID,
            &signer.public_hex
        )
        .unwrap());
    }

    #[test]
    fn revoked_public_key_is_not_trusted_anywhere() {
        assert_ne!(OFFICIAL_ED25519_PUBLIC_KEY_HEX, REVOKED_PUBLIC_KEY_HEX);
        assert_ne!(OFFICIAL_ED25519_KEY_ID, REVOKED_KEY_ID);
        let source = include_str!("package_manager.rs").replace("\r\n", "\n");
        let (production, _) = source
            .split_once("#[cfg(test)]\nmod tests")
            .expect("package manager test boundary exists");
        assert!(!production.contains(REVOKED_PUBLIC_KEY_HEX));
        let frontend = include_str!("../../src/lib/modules/package-manager/validator.ts");
        assert!(!frontend.contains(REVOKED_PUBLIC_KEY_HEX));
        assert!(!frontend.contains("amby-official-2026\""));
    }

    #[test]
    fn untrusted_official_key_keeps_third_party_and_execution_disabled() {
        let provisioned = OFFICIAL_ED25519_PUBLIC_KEY_HEX != PLACEHOLDER_PUBLIC_KEY_HEX
            && OFFICIAL_ED25519_PUBLIC_KEY_HEX != REVOKED_PUBLIC_KEY_HEX;
        let execution_enabled = include_str!("../../src/lib/modules/host/execution-policy.ts")
            .contains("INSTALLED_MODULE_EXECUTION_ENABLED = true");
        if !provisioned {
            assert!(
                !std::hint::black_box(THIRD_PARTY_PACKAGES_ENABLED),
                "third-party packages enabled while the official key is not provisioned (MOD-01)"
            );
            assert!(
                !execution_enabled,
                "installed-module execution enabled while the official key is not provisioned (MOD-01)"
            );
        }
    }

    #[test]
    fn test_path_confinement_rejects_traversals() {
        assert!(validate_path_confinement(&["../outside.js".to_string()]).is_err());
        assert!(validate_path_confinement(&["/root.js".to_string()]).is_err());
        assert!(validate_path_confinement(&["sub/../../escape.js".to_string()]).is_err());
        assert!(validate_path_confinement(&["clean/nested/file.js".to_string()]).is_ok());
    }

    #[test]
    fn test_compute_sha256() {
        let data = b"hello world";
        let hash = compute_sha256(data);
        assert_eq!(
            hash,
            "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9"
        );
    }

    #[derive(serde::Deserialize)]
    struct VersionCorpus {
        #[serde(rename = "validVersions")]
        valid_versions: Vec<String>,
        #[serde(rename = "invalidVersions")]
        invalid_versions: Vec<String>,
        comparisons: Vec<VersionComparison>,
        #[serde(rename = "minimumRequirements")]
        minimum_requirements: Vec<VersionRequirementCase>,
        ranges: Vec<VersionRequirementCase>,
        #[serde(rename = "invalidRequirements")]
        invalid_requirements: Vec<String>,
        #[serde(rename = "validModuleIds")]
        valid_module_ids: Vec<String>,
        #[serde(rename = "invalidModuleIds")]
        invalid_module_ids: Vec<String>,
    }

    #[derive(serde::Deserialize)]
    struct VersionComparison {
        left: String,
        right: String,
        order: i8,
    }

    #[derive(serde::Deserialize)]
    struct VersionRequirementCase {
        requirement: String,
        #[serde(rename = "satisfiedBy")]
        satisfied_by: Vec<String>,
        #[serde(rename = "rejectedBy")]
        rejected_by: Vec<String>,
    }

    #[test]
    fn semver_matches_shared_version_corpus() {
        let corpus: VersionCorpus =
            serde_json::from_str(include_str!("../../tests/fixtures/package-versions.json"))
                .unwrap();
        for id in corpus.valid_module_ids {
            assert!(validate_module_id(&id).is_ok(), "{id}");
        }
        for id in corpus.invalid_module_ids {
            assert!(validate_module_id(&id).is_err(), "{id}");
        }
        for version in corpus.valid_versions {
            assert!(parse_strict_version(&version).is_ok(), "{version}");
        }
        for version in corpus.invalid_versions {
            assert!(parse_strict_version(&version).is_err(), "{version}");
        }
        for comparison in corpus.comparisons {
            let left = semver::Version::parse(&comparison.left).unwrap();
            let right = semver::Version::parse(&comparison.right).unwrap();
            assert_eq!(left.cmp_precedence(&right) as i8, comparison.order);
        }
        for requirement_case in corpus.minimum_requirements.into_iter().chain(corpus.ranges) {
            let requirement = parse_dependency_requirement(&requirement_case.requirement).unwrap();
            for version in requirement_case.satisfied_by {
                assert!(requirement.matches(&semver::Version::parse(&version).unwrap()));
            }
            for version in requirement_case.rejected_by {
                assert!(!requirement.matches(&semver::Version::parse(&version).unwrap()));
            }
        }
        for requirement in corpus.invalid_requirements {
            assert!(
                parse_dependency_requirement(&requirement).is_err(),
                "{requirement}"
            );
        }
    }

    #[test]
    fn manifest_requirements_are_checked_at_the_backend_boundary() {
        let mut manifest = payload("1.0.0").0;
        manifest.min_app_version = "99.0.0".into();
        assert!(validate_manifest_compatibility(&Fixture::new().0, &manifest).is_err());

        let root = Fixture::new();
        root.publish("1.0.0");
        let mut dependent = payload("2.0.0").0;
        dependent.dependencies = Some(BTreeMap::from([("missing.module".into(), "1.0.0".into())]));
        assert!(validate_manifest_compatibility(&root.0, &dependent).is_err());
    }

    #[test]
    fn app_compatibility_ignores_build_metadata() {
        let root = Fixture::new();
        let mut manifest = payload("1.0.0").0;
        manifest.min_app_version = format!("{}+zzz", env!("CARGO_PKG_VERSION"));
        manifest.max_app_version = Some(format!("{}+aaa", env!("CARGO_PKG_VERSION")));
        validate_manifest_fields(&manifest).unwrap();
        validate_manifest_compatibility(&root.0, &manifest).unwrap();
    }

    #[test]
    fn compatibility_and_dependencies_guard_publication_rollback_and_entry() {
        let root = Fixture::new();
        let publish = |manifest: ModuleManifest, files: BTreeMap<String, String>| {
            let id = manifest.id.clone();
            let version = manifest.version.clone();
            let staged = stage_module_at(&root.0, "client".into(), manifest, files).unwrap();
            publish_module_at(&root.0, staged.staging_id, id, version)
        };
        let (mut incompatible, files) = payload("1.0.0");
        incompatible.min_app_version = "99.0.0".into();
        assert!(publish(incompatible, files).is_err());
        assert!(!root.0.join("example.plugin/versions.json").exists());

        root.publish("1.0.0");
        let (mut dependent, files) = payload("1.0.0");
        dependent.id = "dependent.plugin".into();
        dependent.dependencies = Some(BTreeMap::from([(
            "example.plugin".into(),
            ">=2.0.0 <3.0.0".into(),
        )]));
        assert!(publish(dependent.clone(), files.clone()).is_err());
        root.publish("2.0.0");
        publish(dependent, files).unwrap();
        assert!(get_module_entry_path_at(&root.0, "dependent.plugin".into()).is_ok());

        let (mut next, files) = payload("2.0.0");
        next.id = "dependent.plugin".into();
        publish(next, files).unwrap();
        rollback_module_at(&root.0, "example.plugin".into()).unwrap();
        // Rolling back the dependent would reactivate an unsatisfied requirement.
        assert!(rollback_module_at(&root.0, "dependent.plugin".into()).is_err());
        assert_eq!(
            installed_module_at(&root.0, "dependent.plugin")
                .unwrap()
                .active_version,
            "2.0.0"
        );

        root.publish("2.1.0");
        rollback_module_at(&root.0, "dependent.plugin".into()).unwrap();
        uninstall_module_at(&root.0, "example.plugin".into()).unwrap();
        assert!(get_module_entry_path_at(&root.0, "dependent.plugin".into()).is_err());
    }

    #[test]
    fn verified_official_module_reader_enforces_allowlist_kind_signature_checksums_and_version() {
        let root = Fixture::new();
        let signer = TestSigner::new();
        let other = TestSigner::new();
        let app_version = env!("CARGO_PKG_VERSION").to_string();

        let make_official =
            |id: &str, min_ver: &str, max_ver: Option<&str>, style: Option<&str>| {
                let mut files = BTreeMap::from([(
                    "index.js".to_string(),
                    "export default { manifest: { id: 'amby.creative' }, activate() {} };"
                        .to_string(),
                )]);
                if let Some(css) = style {
                    files.insert("style.css".to_string(), css.to_string());
                }
                let checksums = files
                    .iter()
                    .map(|(path, content)| (path.clone(), compute_sha256(content.as_bytes())))
                    .collect();
                let mut manifest = ModuleManifest {
                    format_version: 1,
                    id: id.into(),
                    name: "Creative Studio".into(),
                    version: app_version.clone(),
                    publisher: "Amby".into(),
                    kind: "official".into(),
                    api_version: Some(PLUGIN_API_VERSION),
                    min_app_version: min_ver.into(),
                    max_app_version: max_ver.map(str::to_string),
                    entry: "index.js".into(),
                    style: style.map(|_| "style.css".to_string()),
                    permissions: vec!["vault.read".into(), "vault.write".into()],
                    checksums,
                    signature: ModuleSignature {
                        key_id: "test-key".into(),
                        sig: String::new(),
                    },
                    dependencies: None,
                };
                let bytes = canonical_manifest_bytes(&manifest).unwrap();
                manifest.signature.sig = signer.sign(&bytes);
                (manifest, files)
            };

        let install_with_signer = |manifest: ModuleManifest, files: BTreeMap<String, String>| {
            let id = manifest.id.clone();
            let version = manifest.version.clone();
            let staged = stage_module_at_with(
                &root.0,
                "test".into(),
                manifest,
                files,
                "test-key",
                &signer.public_hex,
            )
            .unwrap();
            publish_module_with_writer_and_trust(
                &root.0,
                staged.staging_id,
                id,
                version,
                "test-key",
                &signer.public_hex,
                atomic_write_versions,
            )
            .unwrap()
        };

        // 1. Valid signed official amby.creative with style.css succeeds with its trust anchor
        let (manifest, files) = make_official(
            "amby.creative",
            &app_version,
            Some(&app_version),
            Some(".creative { color: inherit; }"),
        );
        install_with_signer(manifest, files);

        let bundle = read_verified_official_module_at(
            &root.0,
            "amby.creative",
            "test-key",
            &signer.public_hex,
        )
        .unwrap();
        assert_eq!(bundle.manifest.id, "amby.creative");
        assert!(bundle.entry_source.contains("amby.creative"));
        assert_eq!(
            bundle.style_source.as_deref(),
            Some(".creative { color: inherit; }")
        );

        // 2. Same package is refused against a different key or production trust anchor
        assert!(read_verified_official_module_at(
            &root.0,
            "amby.creative",
            "test-key",
            &other.public_hex
        )
        .is_err());
        assert!(read_verified_official_module_at(
            &root.0,
            "amby.creative",
            OFFICIAL_ED25519_KEY_ID,
            OFFICIAL_ED25519_PUBLIC_KEY_HEX
        )
        .is_err());

        // 3. Non-allowlisted official plugin is refused even with a valid signature
        let (other_manifest, other_files) =
            make_official("amby.other-plugin", &app_version, Some(&app_version), None);
        install_with_signer(other_manifest, other_files);
        assert!(read_verified_official_module_at(
            &root.0,
            "amby.other-plugin",
            "test-key",
            &signer.public_hex
        )
        .is_err());

        // 4. Tampered entry file is refused (checksum mismatch)
        let entry_path = root
            .0
            .join("amby.creative")
            .join(&app_version)
            .join("index.js");
        let orig_entry = fs::read_to_string(&entry_path).unwrap();
        fs::write(&entry_path, "tampered()").unwrap();
        assert!(read_verified_official_module_at(
            &root.0,
            "amby.creative",
            "test-key",
            &signer.public_hex
        )
        .is_err());
        fs::write(&entry_path, orig_entry).unwrap();

        // 5. Community package masquerading as amby.creative is refused even when third-party flag is open in tests
        let community_root = Fixture::new();
        let (mut comm_manifest, comm_files) = payload("1.0.0");
        comm_manifest.id = "amby.creative".into();
        let staged =
            stage_module_at(&community_root.0, "c".into(), comm_manifest, comm_files).unwrap();
        publish_module_at(
            &community_root.0,
            staged.staging_id,
            "amby.creative".into(),
            "1.0.0".into(),
        )
        .unwrap();
        assert!(read_verified_official_module_at(
            &community_root.0,
            "amby.creative",
            "test-key",
            &signer.public_hex
        )
        .is_err());

        // 6. Incompatible app version range is refused on read
        let bad_ver_manifest_path = root
            .0
            .join("amby.creative")
            .join(&app_version)
            .join("manifest.json");
        let (mut bad_ver, _) = make_official(
            "amby.creative",
            "99.0.0",
            Some("99.0.0"),
            Some(".creative { color: inherit; }"),
        );
        let bad_bytes = canonical_manifest_bytes(&bad_ver).unwrap();
        bad_ver.signature.sig = signer.sign(&bad_bytes);
        fs::write(
            &bad_ver_manifest_path,
            serde_json::to_string_pretty(&bad_ver).unwrap(),
        )
        .unwrap();
        assert!(read_verified_official_module_at(
            &root.0,
            "amby.creative",
            "test-key",
            &signer.public_hex
        )
        .is_err());
    }

    #[test]
    fn staging_refuses_builtin_module_ids() {
        let root = Fixture::new();
        let signer = TestSigner::new();
        let app_version = env!("CARGO_PKG_VERSION").to_string();

        for id in BUILTIN_MODULE_IDS
            .iter()
            .copied()
            .chain(["tags", "canvas", "excalidraw", "sync"])
        {
            let mut files = BTreeMap::new();
            let entry_js = format!("export const id = {id:?};");
            files.insert("index.js".into(), entry_js.clone());
            let mut checksums = BTreeMap::new();
            checksums.insert("index.js".into(), compute_sha256(entry_js.as_bytes()));
            let mut manifest = ModuleManifest {
                format_version: 1,
                id: id.into(),
                name: format!("Built-in {id}"),
                version: app_version.clone(),
                publisher: "Amby".into(),
                kind: "official".into(),
                api_version: Some(PLUGIN_API_VERSION),
                min_app_version: app_version.clone(),
                max_app_version: Some(app_version.clone()),
                entry: "index.js".into(),
                style: None,
                permissions: vec!["vault.read".into()],
                checksums,
                signature: ModuleSignature {
                    key_id: "test-key".into(),
                    sig: String::new(),
                },
                dependencies: None,
            };
            let bytes = canonical_manifest_bytes(&manifest).unwrap();
            manifest.signature.sig = signer.sign(&bytes);

            let err = stage_module_at_with(
                &root.0,
                "builtin-attempt".into(),
                manifest,
                files,
                "test-key",
                &signer.public_hex,
            )
            .expect_err(&format!(
                "expected staging to refuse built-in module id {id}"
            ));
            assert!(
                err.to_lowercase().contains("built-in"),
                "unexpected error for {id}: {err}"
            );
        }

        // No staging directory should have been created for refused built-in packages.
        assert!(!root.0.join(".staging").exists());
    }

    #[test]
    fn github_repo_and_allowlisted_urls_are_strictly_validated() {
        assert_eq!(
            validate_github_repo("MrDarkOm/AmbyNotes-Plugins").unwrap(),
            ("MrDarkOm", "AmbyNotes-Plugins")
        );
        assert_eq!(
            validate_github_repo("MrDarkOm/AmbyNotes-CreativeWorkshop").unwrap(),
            ("MrDarkOm", "AmbyNotes-CreativeWorkshop")
        );
        assert_eq!(
            plugin_manifest_url("MrDarkOm/AmbyNotes-CreativeWorkshop")
                .unwrap()
                .as_str(),
            "https://raw.githubusercontent.com/MrDarkOm/AmbyNotes-CreativeWorkshop/HEAD/manifest.json"
        );
        assert_eq!(
            plugin_versions_url("MrDarkOm/AmbyNotes-CreativeWorkshop")
                .unwrap()
                .as_str(),
            "https://raw.githubusercontent.com/MrDarkOm/AmbyNotes-CreativeWorkshop/HEAD/versions.json"
        );

        for bad in [
            "",
            "owner",
            "owner/a/b",
            "owner/.",
            "owner/..",
            "../evil",
            "bad_owner/repo",
            "owner/repo?x=1",
            "https://github.com/owner/repo",
        ] {
            assert!(validate_github_repo(bad).is_err(), "{bad}");
            assert!(plugin_manifest_url(bad).is_err(), "{bad}");
            assert!(plugin_versions_url(bad).is_err(), "{bad}");
        }

        let valid = validate_release_download_url(
            "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10-beta.2/amby.creative-0.1.10-beta.2.amby-pkg",
        )
        .unwrap();
        assert_eq!(valid.repo, "MrDarkOm/AmbyNotes-CreativeWorkshop");
        assert_eq!(valid.id, "amby.creative");
        assert_eq!(valid.version, "0.1.10-beta.2");

        for bad_url in [
            "http://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10/amby.creative-0.1.10.amby-pkg",
            "https://evil.example/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10/amby.creative-0.1.10.amby-pkg",
            "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10/amby.creative-0.1.11.amby-pkg",
            "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/v0.1.10/amby.creative-0.1.10.amby-pkg",
            "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10/amby.tags-0.1.10.amby-pkg",
            "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10/amby.creative-0.1.10.amby-pkg?token=1",
            "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10/amby.creative-0.1.10.zip",
            "http://127.0.0.1:8080/amby.creative-0.1.10.amby-pkg",
        ] {
            assert!(validate_release_download_url(bad_url).is_err(), "{bad_url}");
        }
    }

    #[test]
    fn registry_manifest_and_versions_parsers_tolerate_unknown_fields_and_reject_invalid_data() {
        let registry_bytes = br#"[
            {
                "id": "amby.creative",
                "name": "Creative Studio",
                "author": "Amby",
                "description": "Workshop",
                "repo": "MrDarkOm/AmbyNotes-CreativeWorkshop",
                "extraFutureField": { "nested": true }
            }
        ]"#;
        let entries = parse_plugin_registry_json(registry_bytes).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].id, "amby.creative");
        assert_eq!(entries[0].repo, "MrDarkOm/AmbyNotes-CreativeWorkshop");

        // Built-in ID or bad repo rejected
        assert!(parse_plugin_registry_json(
            br#"[{"id":"amby.tags","name":"Tags","author":"Amby","description":"","repo":"MrDarkOm/repo"}]"#
        )
        .is_err());
        assert!(parse_plugin_registry_json(
            br#"[{"id":"amby.creative","name":"Creative","author":"Amby","description":"","repo":"../evil"}]"#
        )
        .is_err());

        let manifest_bytes = br#"{
            "id": "amby.creative",
            "name": "Creative Studio",
            "version": "0.1.10-beta.2",
            "minAppVersion": "0.1.10-beta.1",
            "maxAppVersion": "0.1.10",
            "apiVersion": 1,
            "author": "Amby",
            "description": "Workshop",
            "unknownFlag": 42
        }"#;
        let repo_manifest = parse_plugin_repo_manifest_json(manifest_bytes).unwrap();
        assert_eq!(repo_manifest.version, "0.1.10-beta.2");
        assert_eq!(repo_manifest.api_version, 1);
        assert_eq!(repo_manifest.max_app_version.as_deref(), Some("0.1.10"));

        assert!(parse_plugin_repo_manifest_json(
            br#"{"id":"amby.creative","name":"X","version":"1.0.0","minAppVersion":"0.2.0","maxAppVersion":"0.1.0","apiVersion":1,"author":"A","description":""}"#
        )
        .is_err());

        let versions =
            parse_plugin_versions_json(br#"{"0.1.9":"0.1.9","0.1.10-beta.2":"0.1.10-beta.1"}"#)
                .unwrap();
        assert_eq!(
            versions.get("0.1.10-beta.2").map(String::as_str),
            Some("0.1.10-beta.1")
        );
        assert!(parse_plugin_versions_json(br#"{"not-semver":"0.1.10"}"#).is_err());
    }

    #[test]
    fn official_verification_accepts_ranges_with_supported_api_version_and_legacy_exact_pin_only() {
        let root = Fixture::new();
        let signer = TestSigner::new();
        let app_version = env!("CARGO_PKG_VERSION").to_string();

        let make_signed = |api_version: Option<u32>, min_ver: &str, max_ver: Option<&str>| {
            let files = BTreeMap::from([(
                "index.js".to_string(),
                "export default { manifest: { id: 'amby.creative' }, activate() {} };".to_string(),
            )]);
            let checksums = files
                .iter()
                .map(|(path, content)| (path.clone(), compute_sha256(content.as_bytes())))
                .collect();
            let mut manifest = ModuleManifest {
                format_version: 1,
                id: "amby.creative".into(),
                name: "Creative Studio".into(),
                version: "1.0.0".into(),
                publisher: "Amby".into(),
                kind: "official".into(),
                api_version,
                min_app_version: min_ver.into(),
                max_app_version: max_ver.map(str::to_string),
                entry: "index.js".into(),
                style: None,
                permissions: vec!["vault.read".into()],
                checksums,
                signature: ModuleSignature {
                    key_id: "test-key".into(),
                    sig: String::new(),
                },
                dependencies: None,
            };
            let bytes = canonical_manifest_bytes(&manifest).unwrap();
            manifest.signature.sig = signer.sign(&bytes);
            (manifest, files)
        };

        // Range with apiVersion=1 and open upper bound succeeds in read_verified_official_module_at
        let (range_manifest, range_files) = make_signed(Some(PLUGIN_API_VERSION), "0.1.5", None);
        let staged = stage_module_at_with(
            &root.0,
            "range".into(),
            range_manifest.clone(),
            range_files,
            "test-key",
            &signer.public_hex,
        )
        .unwrap();
        publish_module_with_writer_and_trust(
            &root.0,
            staged.staging_id,
            "amby.creative".into(),
            "1.0.0".into(),
            "test-key",
            &signer.public_hex,
            atomic_write_versions,
        )
        .unwrap();
        let bundle = read_verified_official_module_at(
            &root.0,
            "amby.creative",
            "test-key",
            &signer.public_hex,
        )
        .unwrap();
        assert_eq!(bundle.manifest.api_version, Some(PLUGIN_API_VERSION));

        // Tampering apiVersion breaks signature verification
        let mut tampered = range_manifest.clone();
        tampered.api_version = None;
        assert!(
            !verify_manifest_signature_with(&tampered, "test-key", &signer.public_hex).unwrap()
        );

        // Unsupported apiVersion=2 is rejected even if app version matches
        let (bad_api, _) = make_signed(Some(2), &app_version, Some(&app_version));
        assert!(validate_manifest_compatibility(&root.0, &bad_api).is_err());

        // Legacy missing apiVersion: exact pin accepted, range rejected
        let (legacy_exact, _) = make_signed(None, &app_version, Some(&app_version));
        let legacy_canonical =
            String::from_utf8(canonical_manifest_bytes(&legacy_exact).unwrap()).unwrap();
        assert!(!legacy_canonical.contains("\"apiVersion\""));
        validate_manifest_compatibility(&root.0, &legacy_exact).unwrap();

        let (legacy_open, _) = make_signed(None, "0.1.5", None);
        assert!(validate_manifest_compatibility(&root.0, &legacy_open).is_err());

        let (legacy_range, _) = make_signed(None, "0.1.5", Some("99.0.0"));
        assert!(validate_manifest_compatibility(&root.0, &legacy_range).is_err());

        // Prerelease SemVer compatibility check
        let (pre_manifest, _) =
            make_signed(Some(PLUGIN_API_VERSION), "0.1.10-beta.1", Some("0.1.10"));
        validate_manifest_compatibility_for_app(&root.0, &pre_manifest, "0.1.10-beta.2").unwrap();
        assert!(
            validate_manifest_compatibility_for_app(&root.0, &pre_manifest, "0.1.10-beta.0")
                .is_err()
        );
    }
}
