use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use crate::paths;

use super::plugin_tokens::{deserialize_tokens, validate_plugin_tokens, PluginTokenDeclarations};
use super::*;

/// Supported plugin API version. Must stay identical to `PLUGIN_API_VERSION` in
/// `src/lib/modules/package-manager/validator.ts`.
pub const PLUGIN_API_VERSION: u32 = 1;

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
    #[serde(
        default,
        deserialize_with = "deserialize_tokens",
        skip_serializing_if = "Option::is_none"
    )]
    #[specta(type = PluginTokenDeclarations)]
    pub tokens: Option<PluginTokenDeclarations>,
    pub permissions: Vec<String>,
    pub checksums: BTreeMap<String, String>,
    pub signature: ModuleSignature,
    pub dependencies: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, rename = "authorUrl", skip_serializing_if = "Option::is_none")]
    pub author_url: Option<String>,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(rename = "minAppVersion")]
    pub min_app_version: String,
    #[serde(
        default,
        rename = "maxAppVersion",
        skip_serializing_if = "Option::is_none"
    )]
    pub max_app_version: Option<String>,
    #[serde(
        default,
        rename = "apiVersion",
        skip_serializing_if = "Option::is_none"
    )]
    pub api_version: Option<u32>,
    pub author: String,
    pub description: String,
    #[serde(default, rename = "authorUrl", skip_serializing_if = "Option::is_none")]
    pub author_url: Option<String>,
}

/// Structured, localized-code error returned by community plugin commands.
/// `code` is a stable `InstallErrorCode` mapped in the frontend dictionary;
/// `detail` is for diagnostic logs only and never shown to the user.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct PluginPackageError {
    pub code: String,
    pub detail: String,
    /// Permissions still to be approved; only with `PERMISSIONS_NOT_APPROVED`.
    #[serde(default)]
    pub permissions: Vec<String>,
    /// The name in the refused package; only with `PERMISSIONS_NOT_APPROVED`.
    #[serde(default, rename = "pluginName")]
    pub plugin_name: Option<String>,
}

impl PluginPackageError {
    pub fn new(code: impl Into<String>, detail: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            detail: detail.into(),
            permissions: Vec::new(),
            plugin_name: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct CommunityPluginPreview {
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub description: String,
    #[serde(rename = "authorUrl")]
    pub author_url: Option<String>,
    pub trust: String, // "official" | "community"
    pub source: String,
    #[serde(rename = "hasStyles")]
    pub has_styles: bool,
    #[serde(rename = "alreadyInstalledVersion")]
    pub already_installed_version: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct CommunityInstallResult {
    #[serde(rename = "moduleId")]
    pub module_id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub description: String,
    #[serde(rename = "authorUrl")]
    pub author_url: Option<String>,
    pub trust: String, // "official" | "community"
    pub source: String,
    #[serde(rename = "previousVersion")]
    pub previous_version: Option<String>,
    #[serde(rename = "installPath")]
    pub install_path: String,
    #[serde(rename = "hasStyles")]
    pub has_styles: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct VerifiedCommunityModuleBundle {
    pub manifest: ModuleManifest,
    #[serde(rename = "entrySource")]
    pub entry_source: String,
    #[serde(rename = "styleSource")]
    pub style_source: Option<String>,
    pub trust: String,
    pub source: Option<String>,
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
    pub trust: String,
    pub source: Option<String>,
    pub name: String,
    pub author: String,
    pub description: Option<String>,
    #[serde(rename = "authorUrl")]
    pub author_url: Option<String>,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trust: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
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

pub(super) fn validate_module_id(module_id: &str) -> Result<(), String> {
    validate_package_component(module_id, "module id")?;
    validate_relative_package_path(module_id)?;
    if module_id == ".staging" {
        return Err("Invalid module id".to_string());
    }
    Ok(())
}

pub(super) fn validate_module_version(version: &str) -> Result<(), String> {
    validate_package_component(version, "module version")?;
    parse_strict_version(version)
        .map(|_| ())
        .map_err(|error| format!("Invalid module version: {error}"))
}

pub(super) fn parse_strict_version(value: &str) -> Result<semver::Version, String> {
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

pub(super) fn parse_dependency_requirement(value: &str) -> Result<semver::VersionReq, String> {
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

pub(super) fn validate_staging_id(staging_id: &str) -> Result<(), String> {
    validate_package_component(staging_id, "staging id")
}

pub(super) fn validate_relative_package_path(path: &str) -> Result<(), String> {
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

pub(super) fn validate_manifest_fields(manifest: &ModuleManifest) -> Result<(), String> {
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
    validate_plugin_tokens(manifest.tokens.as_ref())?;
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

pub(super) fn validate_manifest_files(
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

pub fn validate_path_confinement(paths: &[String]) -> Result<(), String> {
    for p in paths {
        validate_relative_package_path(p)?;
    }
    Ok(())
}

pub(super) fn validate_manifest_compatibility(
    root: &Path,
    manifest: &ModuleManifest,
) -> Result<(), String> {
    validate_manifest_compatibility_for_app(root, manifest, env!("CARGO_PKG_VERSION"))
}

pub(super) fn validate_manifest_compatibility_for_app(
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
