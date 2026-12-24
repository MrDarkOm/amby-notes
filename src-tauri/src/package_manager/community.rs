use std::collections::BTreeMap;

use super::plugin_tokens::{deserialize_tokens, validate_plugin_tokens, PluginTokenDeclarations};
use super::*;

// ── Community plugins (Obsidian trust model: unsigned, gated by global switch) ──────────────

pub(super) const ALLOWED_COMMUNITY_GITHUB_ASSETS: &[&str] =
    &["manifest.json", "main.js", "styles.css"];

#[derive(Debug, Clone, serde::Deserialize)]
struct CommunityManifestJson {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) version: String,
    #[serde(rename = "minAppVersion")]
    pub(super) min_app_version: String,
    #[serde(default, rename = "maxAppVersion")]
    pub(super) max_app_version: Option<String>,
    #[serde(default, rename = "apiVersion")]
    pub(super) api_version: Option<u32>,
    #[serde(default, deserialize_with = "deserialize_tokens")]
    pub(super) tokens: Option<PluginTokenDeclarations>,
    pub(super) author: String,
    pub(super) description: String,
    #[serde(default, rename = "authorUrl")]
    pub(super) author_url: Option<String>,
    #[serde(default)]
    pub(super) permissions: Vec<String>,
}

#[derive(Debug, Clone)]
pub(super) struct PreparedPluginPackage {
    pub(super) manifest: ModuleManifest,
    pub(super) files: BTreeMap<String, String>,
    pub(super) trust: String,
    pub(super) source: String,
}

fn validate_optional_author_url(
    url_opt: &Option<String>,
) -> Result<Option<String>, PluginPackageError> {
    let Some(raw) = url_opt.as_deref().map(str::trim) else {
        return Ok(None);
    };
    if raw.is_empty() {
        return Ok(None);
    }
    if raw.len() > 512 {
        return Err(PluginPackageError::new(
            "INVALID_PACKAGE",
            "authorUrl exceeds maximum allowed length",
        ));
    }
    let parsed = reqwest::Url::parse(raw).map_err(|e| {
        PluginPackageError::new("INVALID_PACKAGE", format!("Invalid authorUrl: {e}"))
    })?;
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return Err(PluginPackageError::new(
            "INVALID_PACKAGE",
            "authorUrl must use http:// or https://",
        ));
    }
    Ok(Some(parsed.to_string()))
}

pub(super) fn validate_community_app_range(
    api_version: Option<u32>,
    min_app_version: &str,
    max_app_version: Option<&str>,
    app_version: &str,
) -> Result<(), PluginPackageError> {
    let Some(api) = api_version else {
        return Err(PluginPackageError::new(
            "NOT_FOR_AMBY",
            "Manifest is missing apiVersion (not made for Amby)",
        ));
    };
    if api != PLUGIN_API_VERSION {
        return Err(PluginPackageError::new(
            "INCOMPATIBLE_VERSION",
            format!("Unsupported plugin apiVersion {api} (supported: {PLUGIN_API_VERSION})"),
        ));
    }
    let current = parse_strict_version(app_version).map_err(|e| {
        PluginPackageError::new("INCOMPATIBLE_VERSION", format!("Invalid app version: {e}"))
    })?;
    let min_ver = parse_strict_version(min_app_version).map_err(|e| {
        PluginPackageError::new("INVALID_PACKAGE", format!("Invalid minAppVersion: {e}"))
    })?;
    if let Some(max_raw) = max_app_version {
        let max_ver = parse_strict_version(max_raw).map_err(|e| {
            PluginPackageError::new("INVALID_PACKAGE", format!("Invalid maxAppVersion: {e}"))
        })?;
        if min_ver.cmp_precedence(&max_ver).is_gt() {
            return Err(PluginPackageError::new(
                "INVALID_PACKAGE",
                "minAppVersion cannot exceed maxAppVersion",
            ));
        }
        if current.cmp_precedence(&max_ver).is_gt() {
            return Err(PluginPackageError::new(
                "INCOMPATIBLE_VERSION",
                format!("Plugin supports Amby through {max_raw} (current {app_version})"),
            ));
        }
    }
    if current.cmp_precedence(&min_ver).is_lt() {
        return Err(PluginPackageError::new(
            "INCOMPATIBLE_VERSION",
            format!("Plugin requires Amby {min_app_version} or newer (current {app_version})"),
        ));
    }
    Ok(())
}

pub(super) fn build_community_package_from_obsidian_files(
    manifest_json: &str,
    main_js: String,
    styles_css: Option<String>,
    source: String,
    app_version: &str,
    expected_version: Option<&str>,
) -> Result<PreparedPluginPackage, PluginPackageError> {
    let raw_manifest: CommunityManifestJson =
        serde_json::from_str(manifest_json.trim_start_matches('\u{feff}')).map_err(|e| {
            PluginPackageError::new("INVALID_PACKAGE", format!("Invalid manifest.json: {e}"))
        })?;

    if raw_manifest.api_version.is_none() {
        return Err(PluginPackageError::new(
            "NOT_FOR_AMBY",
            "Manifest is missing apiVersion (not made for Amby)",
        ));
    }

    validate_module_id(&raw_manifest.id).map_err(|e| {
        PluginPackageError::new("INVALID_PACKAGE", format!("Invalid plugin id: {e}"))
    })?;
    if is_reserved_community_id(&raw_manifest.id) {
        return Err(PluginPackageError::new(
            "RESERVED_ID",
            format!("Plugin id {} is reserved by Amby", raw_manifest.id),
        ));
    }

    let name = raw_manifest.name.trim().to_string();
    if name.is_empty() || name.len() > 200 {
        return Err(PluginPackageError::new(
            "INVALID_PACKAGE",
            "Plugin manifest must specify a non-empty name",
        ));
    }
    let author = raw_manifest.author.trim().to_string();
    if author.is_empty() || author.len() > 200 {
        return Err(PluginPackageError::new(
            "INVALID_PACKAGE",
            "Plugin manifest must specify a non-empty author",
        ));
    }
    let description = raw_manifest.description.trim().to_string();
    if description.len() > 2000 {
        return Err(PluginPackageError::new(
            "INVALID_PACKAGE",
            "Plugin description exceeds maximum allowed length",
        ));
    }
    let author_url = validate_optional_author_url(&raw_manifest.author_url)?;

    validate_module_version(&raw_manifest.version)
        .map_err(|e| PluginPackageError::new("INVALID_PACKAGE", format!("Invalid version: {e}")))?;
    if let Some(expected) = expected_version {
        if raw_manifest.version != expected {
            return Err(PluginPackageError::new(
                "INVALID_PACKAGE",
                format!(
                    "Release manifest version {} does not match requested version {expected}",
                    raw_manifest.version
                ),
            ));
        }
    }

    validate_community_app_range(
        raw_manifest.api_version,
        &raw_manifest.min_app_version,
        raw_manifest.max_app_version.as_deref(),
        app_version,
    )?;

    validate_plugin_tokens(raw_manifest.tokens.as_ref())
        .map_err(|error| PluginPackageError::new("INVALID_PACKAGE", error))?;
    let permissions = community_permissions(&raw_manifest.permissions)?;

    let mut files = BTreeMap::new();
    let mut checksums = BTreeMap::new();
    checksums.insert("main.js".to_string(), compute_sha256(main_js.as_bytes()));
    files.insert("main.js".to_string(), main_js);

    let style_field = if let Some(css) = styles_css {
        checksums.insert("styles.css".to_string(), compute_sha256(css.as_bytes()));
        files.insert("styles.css".to_string(), css);
        Some("styles.css".to_string())
    } else {
        None
    };

    let manifest = ModuleManifest {
        format_version: 1,
        id: raw_manifest.id,
        name,
        version: raw_manifest.version,
        publisher: author,
        kind: "community".to_string(),
        api_version: raw_manifest.api_version,
        min_app_version: raw_manifest.min_app_version,
        max_app_version: raw_manifest.max_app_version,
        entry: "main.js".to_string(),
        style: style_field,
        tokens: raw_manifest.tokens,
        permissions,
        checksums,
        signature: ModuleSignature {
            key_id: String::new(),
            sig: String::new(),
        },
        dependencies: None,
        description: Some(description),
        author_url,
    };

    Ok(PreparedPluginPackage {
        manifest,
        files,
        trust: "community".to_string(),
        source,
    })
}

#[derive(serde::Deserialize)]
pub(super) struct LooseSignature {
    #[serde(default, rename = "keyId")]
    pub(super) key_id: String,
    #[serde(default)]
    pub(super) sig: String,
}

#[derive(serde::Deserialize)]
pub(super) struct LooseAmbyPkgManifest {
    #[serde(rename = "formatVersion")]
    pub(super) format_version: u32,
    pub(super) id: String,
    pub(super) name: String,
    pub(super) version: String,
    #[serde(default)]
    pub(super) publisher: Option<String>,
    #[serde(default)]
    pub(super) author: Option<String>,
    #[serde(default)]
    pub(super) description: Option<String>,
    #[serde(default, rename = "authorUrl")]
    pub(super) author_url: Option<String>,
    #[serde(default)]
    pub(super) kind: Option<String>,
    #[serde(default, rename = "apiVersion")]
    pub(super) api_version: Option<u32>,
    #[serde(rename = "minAppVersion")]
    pub(super) min_app_version: String,
    #[serde(default, rename = "maxAppVersion")]
    pub(super) max_app_version: Option<String>,
    pub(super) entry: String,
    #[serde(default)]
    pub(super) style: Option<String>,
    #[serde(default, deserialize_with = "deserialize_tokens")]
    pub(super) tokens: Option<PluginTokenDeclarations>,
    #[serde(default)]
    pub(super) permissions: Vec<String>,
    #[serde(default)]
    pub(super) checksums: BTreeMap<String, String>,
    #[serde(default)]
    pub(super) signature: Option<LooseSignature>,
    #[serde(default)]
    pub(super) dependencies: Option<BTreeMap<String, String>>,
}

fn parse_amby_pkg_for_community_or_official(
    bytes: &[u8],
    app_version: &str,
    trusted_key_id: &str,
    trusted_public_key_hex: &str,
) -> Result<PreparedPluginPackage, PluginPackageError> {
    #[derive(serde::Deserialize)]
    struct LooseAmbyPkg {
        #[serde(default, rename = "formatVersion")]
        format_version: Option<u32>,
        manifest: LooseAmbyPkgManifest,
        files: BTreeMap<String, String>,
    }

    let parsed: LooseAmbyPkg = serde_json::from_slice(bytes).map_err(|e| {
        PluginPackageError::new("INVALID_PACKAGE", format!("Invalid .amby-pkg archive: {e}"))
    })?;

    if parsed.format_version.is_some_and(|v| v != 1) || parsed.manifest.format_version != 1 {
        return Err(PluginPackageError::new(
            "INVALID_PACKAGE",
            "Unsupported .amby-pkg formatVersion",
        ));
    }

    let raw_author = parsed.manifest.author_name();

    // Check if this .amby-pkg is a validly officially signed allow-listed package.
    if parsed.manifest.kind.as_deref() == Some("official")
        && TRUSTED_OFFICIAL_RENDERER_MODULES.contains(&parsed.manifest.id.as_str())
    {
        if let Some(sig) = &parsed.manifest.signature {
            let candidate = ModuleManifest {
                format_version: parsed.manifest.format_version,
                id: parsed.manifest.id.clone(),
                name: parsed.manifest.name.clone(),
                version: parsed.manifest.version.clone(),
                publisher: parsed
                    .manifest
                    .publisher
                    .clone()
                    .unwrap_or_else(|| raw_author.clone()),
                kind: "official".to_string(),
                api_version: parsed.manifest.api_version,
                min_app_version: parsed.manifest.min_app_version.clone(),
                max_app_version: parsed.manifest.max_app_version.clone(),
                entry: parsed.manifest.entry.clone(),
                style: parsed.manifest.style.clone(),
                tokens: parsed.manifest.tokens.clone(),
                permissions: parsed.manifest.permissions.clone(),
                checksums: parsed.manifest.checksums.clone(),
                signature: ModuleSignature {
                    key_id: sig.key_id.clone(),
                    sig: sig.sig.clone(),
                },
                dependencies: parsed.manifest.dependencies.clone(),
                description: parsed.manifest.description.clone(),
                author_url: parsed.manifest.author_url.clone(),
            };
            if verify_manifest_signature_with(&candidate, trusted_key_id, trusted_public_key_hex)
                .unwrap_or(false)
            {
                validate_manifest_fields(&candidate)
                    .map_err(|e| PluginPackageError::new("INVALID_PACKAGE", e))?;
                validate_manifest_files(&candidate, &parsed.files)
                    .map_err(|e| PluginPackageError::new("CHECKSUM_MISMATCH", e))?;
                // Check app version compatibility without requiring dependency resolution yet.
                validate_community_app_range(
                    candidate.api_version,
                    &candidate.min_app_version,
                    candidate.max_app_version.as_deref(),
                    app_version,
                )?;
                return Ok(PreparedPluginPackage {
                    manifest: candidate,
                    files: parsed.files,
                    trust: "official".to_string(),
                    source: "amby-pkg".to_string(),
                });
            }
        }
    }

    // Otherwise treat strictly as a community package: reserved IDs are refused, signature is not required.
    let mut manifest = normalize_community_manifest(parsed.manifest, app_version)?;

    let file_keys: Vec<String> = parsed.files.keys().cloned().collect();
    validate_path_confinement(&file_keys)
        .map_err(|e| PluginPackageError::new("PATH_TRAVERSAL", e))?;
    if parsed.files.contains_key("manifest.json") {
        return Err(PluginPackageError::new(
            "INVALID_PACKAGE",
            "manifest.json is reserved by the package manager",
        ));
    }
    if !parsed.files.contains_key(&manifest.entry) {
        return Err(PluginPackageError::new(
            "INVALID_ARCHIVE",
            format!("Package entry file missing: {}", manifest.entry),
        ));
    }
    if let Some(style) = &manifest.style {
        if !parsed.files.contains_key(style) {
            return Err(PluginPackageError::new(
                "INVALID_ARCHIVE",
                format!("Package style file missing: {style}"),
            ));
        }
    }

    // Recompute local SHA-256 checksums for every file in the community package.
    manifest.checksums = parsed
        .files
        .iter()
        .map(|(path, content)| (path.clone(), compute_sha256(content.as_bytes())))
        .collect();

    Ok(PreparedPluginPackage {
        manifest,
        files: parsed.files,
        trust: "community".to_string(),
        source: "amby-pkg".to_string(),
    })
}

impl LooseAmbyPkgManifest {
    fn author_name(&self) -> String {
        self.author
            .as_deref()
            .or(self.publisher.as_deref())
            .unwrap_or("")
            .trim()
            .to_string()
    }
}

pub(super) fn normalize_community_manifest(
    raw: LooseAmbyPkgManifest,
    app_version: &str,
) -> Result<ModuleManifest, PluginPackageError> {
    let raw_author = raw.author_name();
    if raw.api_version.is_none() {
        return Err(PluginPackageError::new(
            "NOT_FOR_AMBY",
            "Package manifest is missing apiVersion (not made for Amby)",
        ));
    }
    validate_module_id(&raw.id).map_err(|e| PluginPackageError::new("INVALID_PACKAGE", e))?;
    if is_reserved_community_id(&raw.id) {
        return Err(PluginPackageError::new(
            "RESERVED_ID",
            format!("Plugin id {} is reserved by Amby", raw.id),
        ));
    }
    let name = raw.name.trim().to_string();
    if name.is_empty() || name.len() > 200 {
        return Err(PluginPackageError::new(
            "INVALID_PACKAGE",
            "Package manifest must specify a non-empty name",
        ));
    }
    if raw_author.is_empty() || raw_author.len() > 200 {
        return Err(PluginPackageError::new(
            "INVALID_PACKAGE",
            "Package manifest must specify a non-empty author",
        ));
    }
    let description = raw.description.unwrap_or_default().trim().to_string();
    if description.len() > 2000 {
        return Err(PluginPackageError::new(
            "INVALID_PACKAGE",
            "Plugin description exceeds maximum allowed length",
        ));
    }
    let author_url = validate_optional_author_url(&raw.author_url)?;

    validate_module_version(&raw.version)
        .map_err(|e| PluginPackageError::new("INVALID_PACKAGE", e))?;
    validate_community_app_range(
        raw.api_version,
        &raw.min_app_version,
        raw.max_app_version.as_deref(),
        app_version,
    )?;

    validate_relative_package_path(&raw.entry)
        .map_err(|e| PluginPackageError::new("PATH_TRAVERSAL", e))?;
    if raw.entry == "manifest.json" {
        return Err(PluginPackageError::new(
            "INVALID_PACKAGE",
            "Manifest entry cannot be manifest.json",
        ));
    }
    if let Some(style) = &raw.style {
        validate_relative_package_path(style)
            .map_err(|e| PluginPackageError::new("PATH_TRAVERSAL", e))?;
        if style == "manifest.json" {
            return Err(PluginPackageError::new(
                "INVALID_PACKAGE",
                "Manifest style cannot be manifest.json",
            ));
        }
    }

    validate_plugin_tokens(raw.tokens.as_ref())
        .map_err(|error| PluginPackageError::new("INVALID_PACKAGE", error))?;
    let permissions = community_permissions(&raw.permissions)?;

    Ok(ModuleManifest {
        format_version: 1,
        id: raw.id,
        name,
        version: raw.version,
        publisher: raw_author,
        kind: "community".to_string(),
        api_version: raw.api_version,
        min_app_version: raw.min_app_version,
        max_app_version: raw.max_app_version,
        entry: raw.entry,
        style: raw.style,
        tokens: raw.tokens,
        permissions,
        checksums: BTreeMap::new(),
        signature: ModuleSignature {
            key_id: String::new(),
            sig: String::new(),
        },
        dependencies: None,
        description: Some(description),
        author_url,
    })
}

pub(super) fn parse_local_plugin_package_bytes(
    filename: &str,
    bytes: &[u8],
    app_version: &str,
    trusted_key_id: &str,
    trusted_public_key_hex: &str,
) -> Result<PreparedPluginPackage, PluginPackageError> {
    if bytes.len() > MAX_PACKAGE_BYTES {
        return Err(PluginPackageError::new(
            "INVALID_ARCHIVE",
            PACKAGE_TOO_LARGE,
        ));
    }
    let lower = filename.to_ascii_lowercase();
    let looks_like_zip = lower.ends_with(".zip")
        || bytes.starts_with(b"PK\x03\x04")
        || bytes.starts_with(b"PK\x05\x06");

    if looks_like_zip {
        let extracted = crate::plugin_zip::parse_community_plugin_zip(bytes)
            .map_err(|e| PluginPackageError::new(e.code, e.detail))?;
        return build_community_package_from_obsidian_files(
            &extracted.manifest_json,
            extracted.main_js,
            extracted.styles_css,
            "zip".to_string(),
            app_version,
            None,
        );
    }

    if lower.ends_with(".amby-pkg")
        || bytes.iter().copied().find(|b| !b.is_ascii_whitespace()) == Some(b'{')
    {
        return parse_amby_pkg_for_community_or_official(
            bytes,
            app_version,
            trusted_key_id,
            trusted_public_key_hex,
        );
    }

    Err(PluginPackageError::new(
        "INVALID_ARCHIVE",
        "Unsupported plugin package format (expected .zip or .amby-pkg)",
    ))
}
