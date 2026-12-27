use std::collections::{BTreeMap, BTreeSet};

use super::*;

/// Fixed HTTPS URLs for the official and community plugin registries.
pub const PLUGIN_REGISTRY_URL: &str =
    "https://raw.githubusercontent.com/MrDarkOm/AmbyNotes-Plugins/HEAD/plugins.json";
pub const PLUGIN_COMMUNITY_REGISTRY_URL: &str =
    "https://raw.githubusercontent.com/MrDarkOm/AmbyNotes-Plugins/HEAD/community-plugins.json";
const MAX_REGISTRY_BYTES: usize = 2 * 1024 * 1024;
pub(crate) const MAX_PLUGIN_META_BYTES: usize = 512 * 1024;
const METADATA_FETCH_TIMEOUT_SECS: u64 = 15;
pub(super) const METADATA_CONNECT_TIMEOUT_SECS: u64 = 10;
const METADATA_TOO_LARGE: &str = "Plugin metadata response exceeds maximum allowed size";

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct RawPackagePayload {
    #[serde(default, rename = "formatVersion")]
    pub format_version: Option<u32>,
    pub manifest: ModuleManifest,
    pub files: BTreeMap<String, String>,
}

pub(crate) const MAX_PACKAGE_BYTES: usize = 50 * 1024 * 1024;
pub(super) const PACKAGE_TOO_LARGE: &str = "Package archive exceeds maximum allowed size (50MB)";

/// A source of body chunks; a seam so the size limit is testable without a network.
pub(super) trait ChunkSource {
    async fn next_chunk(&mut self) -> Result<Option<Vec<u8>>, PackageError>;
}

pub(super) struct ResponseChunks(pub(super) reqwest::Response);

impl ChunkSource for ResponseChunks {
    async fn next_chunk(&mut self) -> Result<Option<Vec<u8>>, PackageError> {
        self.0
            .chunk()
            .await
            .map(|chunk| chunk.map(|bytes| bytes.to_vec()))
            .map_err(|e| PackageError::Download(format!("Failed to read response body: {e}")))
    }
}

async fn read_body_limited_with_error(
    source: &mut impl ChunkSource,
    limit: usize,
    too_large_error: &'static str,
) -> Result<Vec<u8>, PackageError> {
    let mut body = Vec::new();
    while let Some(chunk) = source.next_chunk().await? {
        if body.len().saturating_add(chunk.len()) > limit {
            return Err(PackageError::TooLarge(too_large_error));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

pub(super) async fn read_body_limited(
    source: &mut impl ChunkSource,
    limit: usize,
) -> Result<Vec<u8>, PackageError> {
    read_body_limited_with_error(source, limit, PACKAGE_TOO_LARGE).await
}

pub(super) fn validate_github_repo(repo: &str) -> Result<(&str, &str), PackageError> {
    if repo.is_empty() || repo.len() > 200 {
        return Err(PackageError::Address(
            "Invalid GitHub repository identifier".into(),
        ));
    }
    let mut parts = repo.split('/');
    let owner = parts
        .next()
        .ok_or_else(|| PackageError::Address("Invalid GitHub repository identifier".into()))?;
    let name = parts
        .next()
        .ok_or_else(|| PackageError::Address("Invalid GitHub repository identifier".into()))?;
    if parts.next().is_some() || owner.is_empty() || name.is_empty() {
        return Err(PackageError::Address(
            "Invalid GitHub repository identifier".into(),
        ));
    }
    if !owner.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(PackageError::Address(
            "Invalid GitHub repository owner".into(),
        ));
    }
    if name == "."
        || name == ".."
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    {
        return Err(PackageError::Address(
            "Invalid GitHub repository name".into(),
        ));
    }
    Ok((owner, name))
}

pub(super) fn plugin_manifest_url(repo: &str) -> Result<reqwest::Url, PackageError> {
    let (owner, name) = validate_github_repo(repo)?;
    reqwest::Url::parse(&format!(
        "https://raw.githubusercontent.com/{owner}/{name}/HEAD/manifest.json"
    ))
    .map_err(|e| PackageError::Address(format!("Invalid plugin manifest URL: {e}")))
}

pub(super) fn plugin_versions_url(repo: &str) -> Result<reqwest::Url, PackageError> {
    let (owner, name) = validate_github_repo(repo)?;
    reqwest::Url::parse(&format!(
        "https://raw.githubusercontent.com/{owner}/{name}/HEAD/versions.json"
    ))
    .map_err(|e| PackageError::Address(format!("Invalid plugin versions URL: {e}")))
}

/// README size cap for the plugin store's details pane.
const MAX_PLUGIN_README_BYTES: usize = 512 * 1024;
/// Size cap for one README image (animated GIFs included).
const MAX_README_IMAGE_BYTES: usize = 8 * 1024 * 1024;

/// What the plugin store shows next to a registry entry. Both parts are best-effort.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginStoreDetails {
    /// The repository README as GitHub renders and sanitizes it (HTML fragment).
    pub readme_html: Option<String>,
    /// `published_at` of the latest GitHub release (RFC 3339).
    pub updated_at: Option<String>,
    /// Download size of the latest release in bytes: its `.amby-pkg`, or else
    /// `manifest.json` + `main.js` + `styles.css`.
    pub package_size: Option<u32>,
}

pub(super) fn plugin_readme_url(repo: &str) -> Result<reqwest::Url, PackageError> {
    let (owner, name) = validate_github_repo(repo)?;
    reqwest::Url::parse(&format!(
        "https://api.github.com/repos/{owner}/{name}/readme"
    ))
    .map_err(|e| PackageError::Address(format!("Invalid plugin README URL: {e}")))
}

pub(super) fn plugin_latest_release_url(repo: &str) -> Result<reqwest::Url, PackageError> {
    let (owner, name) = validate_github_repo(repo)?;
    reqwest::Url::parse(&format!(
        "https://api.github.com/repos/{owner}/{name}/releases/latest"
    ))
    .map_err(|e| PackageError::Address(format!("Invalid plugin release URL: {e}")))
}

pub(super) fn decode_plugin_readme(bytes: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(bytes).ok()?;
    Some(text.strip_prefix('\u{feff}').unwrap_or(text).to_string())
}

fn release_asset_size(asset: &serde_json::Value) -> Option<(&str, u64)> {
    Some((asset.get("name")?.as_str()?, asset.get("size")?.as_u64()?))
}

pub(super) fn parse_release_package_size(bytes: &[u8]) -> Option<u32> {
    let value: serde_json::Value = serde_json::from_slice(bytes).ok()?;
    let assets = value.get("assets")?.as_array()?;
    let packaged = assets
        .iter()
        .filter_map(release_asset_size)
        .find(|(name, _)| name.ends_with(".amby-pkg"))
        .map(|(_, size)| size);
    let size = packaged.unwrap_or_else(|| {
        assets
            .iter()
            .filter_map(release_asset_size)
            .filter(|(name, _)| matches!(*name, "manifest.json" | "main.js" | "styles.css"))
            .map(|(_, size)| size)
            .sum()
    });
    u32::try_from(size).ok().filter(|size| *size > 0)
}

pub(super) fn parse_release_published_at(bytes: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(bytes).ok()?;
    let date = value.get("published_at")?.as_str()?;
    let looks_like_date = date.len() <= 40
        && date.as_bytes().first().is_some_and(u8::is_ascii_digit)
        && date
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | ':' | '.' | '+'));
    looks_like_date.then(|| date.to_string())
}

/// Image hosts a GitHub-rendered README points at. `github.com` only for raw files and
/// attachments, which redirect to `*.githubusercontent.com`.
pub(super) fn validate_readme_image_url(raw: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(raw).map_err(|_| "InvalidImageUrl".to_string())?;
    let host = url.host_str().unwrap_or("");
    let content_host = matches!(
        host,
        "camo.githubusercontent.com"
            | "raw.githubusercontent.com"
            | "user-images.githubusercontent.com"
            | "private-user-images.githubusercontent.com"
            | "avatars.githubusercontent.com"
    );
    let path = url.path();
    let github_file = host == "github.com"
        && (path.starts_with("/user-attachments/assets/") || path.split('/').nth(3) == Some("raw"));
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || !(content_host || github_file)
    {
        return Err("InvalidImageUrl".to_string());
    }
    Ok(url)
}

pub(super) fn readme_image_data_url(content_type: Option<&str>, bytes: &[u8]) -> Option<String> {
    use base64::Engine as _;
    let mime = content_type?.split(';').next()?.trim().to_ascii_lowercase();
    let image = mime.starts_with("image/")
        && mime.len() <= 40
        && mime
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '+' | '-' | '.'));
    image.then(|| {
        format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        )
    })
}

/// Downloads one README image from a GitHub image host and returns it as a `data:` URL, so the
/// app's CSP stays closed to remote images.
pub async fn fetch_plugin_readme_image(url: String) -> Result<String, String> {
    let url = validate_readme_image_url(&url)?;
    let client = crate::tls::client_builder()
        .timeout(std::time::Duration::from_secs(METADATA_FETCH_TIMEOUT_SECS))
        .connect_timeout(std::time::Duration::from_secs(
            METADATA_CONNECT_TIMEOUT_SECS,
        ))
        .redirect(github_https_redirect_policy())
        .build()
        .map_err(|_| "ImageUnavailable".to_string())?;
    let response = client
        .get(url)
        .header("User-Agent", "Amby-Notes-Package-Manager")
        .header("Accept", "image/*")
        .send()
        .await
        .map_err(|_| "ImageUnavailable".to_string())?;
    if !response.status().is_success()
        || response
            .content_length()
            .is_some_and(|length| length > MAX_README_IMAGE_BYTES as u64)
    {
        return Err("ImageUnavailable".to_string());
    }
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(str::to_string);
    let bytes = read_body_limited_with_error(
        &mut ResponseChunks(response),
        MAX_README_IMAGE_BYTES,
        "README image is too large",
    )
    .await
    .map_err(|error| match error {
        PackageError::TooLarge(_) => "ImageTooLarge".to_string(),
        _ => "ImageUnavailable".to_string(),
    })?;
    readme_image_data_url(content_type.as_deref(), &bytes)
        .ok_or_else(|| "ImageUnavailable".to_string())
}

/// Fetches the README and the latest release date for the store. Fails only when both are
/// unreachable, so the store can still show what it has.
pub async fn fetch_plugin_store_details(repo: String) -> Result<PluginStoreDetails, PackageError> {
    let readme_url = plugin_readme_url(&repo)?;
    let release_url = plugin_latest_release_url(&repo)?;
    let (readme, release) = tokio::join!(
        // GitHub's own rendering: the README looks as it does on github.com, already sanitized.
        fetch_allowed_bytes_with(
            readme_url,
            MAX_PLUGIN_README_BYTES,
            true,
            "application/vnd.github.html"
        ),
        fetch_allowed_json_bytes_with(release_url, MAX_PLUGIN_META_BYTES, true),
    );
    if readme.is_err() && release.is_err() {
        return Err(PackageError::Download(
            "Neither the README nor the release answered".into(),
        ));
    }
    Ok(PluginStoreDetails {
        readme_html: readme
            .ok()
            .flatten()
            .as_deref()
            .and_then(decode_plugin_readme),
        updated_at: release
            .as_ref()
            .ok()
            .and_then(Option::as_deref)
            .and_then(parse_release_published_at),
        package_size: release
            .as_ref()
            .ok()
            .and_then(Option::as_deref)
            .and_then(parse_release_package_size),
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct ValidatedReleaseUrl {
    pub(super) url: reqwest::Url,
    pub(super) repo: String,
    pub(super) id: String,
    pub(super) version: String,
}

pub(super) fn validate_release_download_url(
    raw_url: &str,
) -> Result<ValidatedReleaseUrl, PackageError> {
    let parsed = reqwest::Url::parse(raw_url)
        .map_err(|e| PackageError::Address(format!("Invalid URL: {e}")))?;
    if parsed.scheme() != "https"
        || parsed.host_str() != Some("github.com")
        || parsed.port().is_some()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return Err(PackageError::Address(
            "Only HTTPS github.com release asset URLs are allowed for plugin downloads".into(),
        ));
    }
    let path = parsed
        .path()
        .strip_prefix('/')
        .ok_or_else(|| PackageError::Address("Invalid release URL path".into()))?;
    let segments: Vec<&str> = path.split('/').collect();
    if segments.len() != 6 || segments[2] != "releases" || segments[3] != "download" {
        return Err(
            PackageError::Address("Download URL must match https://github.com/<owner>/<repo>/releases/download/<version>/<id>-<version>.amby-pkg".into()),
        );
    }
    let owner = segments[0];
    let name = segments[1];
    let version = segments[4];
    let filename = segments[5];

    let repo = format!("{owner}/{name}");
    validate_github_repo(&repo)?;
    validate_module_version(version)?;

    let stem = filename.strip_suffix(".amby-pkg").ok_or_else(|| {
        PackageError::Address("Release asset filename must end with .amby-pkg".into())
    })?;
    let suffix = format!("-{version}");
    let id = stem.strip_suffix(&suffix).ok_or_else(|| {
        PackageError::Address("Release asset filename must match <id>-<version>.amby-pkg".into())
    })?;
    validate_module_id(id)?;
    ensure_not_builtin_module(id)?;

    let canonical = format!(
        "https://github.com/{owner}/{name}/releases/download/{version}/{id}-{version}.amby-pkg"
    );
    if parsed.as_str() != canonical {
        return Err(PackageError::Address(
            "Download URL must be canonical without encoded or extra segments".into(),
        ));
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

pub(super) fn github_https_redirect_policy() -> reqwest::redirect::Policy {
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

pub(super) fn parse_plugin_registry_json(
    bytes: &[u8],
) -> Result<Vec<PluginRegistryEntry>, PackageError> {
    let entries: Vec<PluginRegistryEntry> = serde_json::from_slice(bytes)
        .map_err(|e| PackageError::Invalid(format!("Invalid plugin registry JSON: {e}")))?;
    let mut seen_ids = BTreeSet::new();
    for entry in &entries {
        validate_module_id(&entry.id)?;
        ensure_not_builtin_module(&entry.id)?;
        validate_github_repo(&entry.repo)?;
        if entry.name.trim().is_empty() {
            return Err(PackageError::Invalid(format!(
                "Registry entry {} is missing a name",
                entry.id
            )));
        }
        if !seen_ids.insert(entry.id.clone()) {
            return Err(PackageError::Invalid(format!(
                "Duplicate plugin registry entry: {}",
                entry.id
            )));
        }
    }
    Ok(entries)
}

pub(super) fn parse_community_plugin_registry_json(
    bytes: &[u8],
) -> Result<Vec<PluginRegistryEntry>, PackageError> {
    let entries = parse_plugin_registry_json(bytes)?;
    for entry in &entries {
        if is_reserved_community_id(&entry.id) {
            return Err(PackageError::Invalid(format!(
                "Community registry entry {} uses a reserved Amby id",
                entry.id
            )));
        }
    }
    Ok(entries)
}

pub(super) fn parse_plugin_repo_manifest_json(
    bytes: &[u8],
) -> Result<PluginRepoManifest, PackageError> {
    let manifest: PluginRepoManifest = serde_json::from_slice(bytes)
        .map_err(|e| PackageError::Invalid(format!("Invalid plugin manifest JSON: {e}")))?;
    validate_module_id(&manifest.id)?;
    ensure_not_builtin_module(&manifest.id)?;
    if manifest.name.trim().is_empty() {
        return Err(PackageError::Invalid(
            "Plugin manifest must specify a name".into(),
        ));
    }
    validate_module_version(&manifest.version)?;
    let min_app = parse_strict_version(&manifest.min_app_version).map_err(|e| {
        PackageError::Invalid(format!("Invalid plugin manifest minAppVersion: {e}"))
    })?;
    if let Some(max_raw) = &manifest.max_app_version {
        let max_app = parse_strict_version(max_raw).map_err(|e| {
            PackageError::Invalid(format!("Invalid plugin manifest maxAppVersion: {e}"))
        })?;
        if min_app.cmp_precedence(&max_app).is_gt() {
            return Err(PackageError::Invalid(
                "Plugin manifest minAppVersion cannot exceed maxAppVersion".into(),
            ));
        }
    }
    if manifest.api_version == Some(0) {
        return Err(PackageError::Invalid(
            "Plugin manifest apiVersion must be a positive integer".into(),
        ));
    }
    Ok(manifest)
}

pub(super) fn parse_plugin_versions_json(
    bytes: &[u8],
) -> Result<BTreeMap<String, String>, PackageError> {
    let versions: BTreeMap<String, String> = serde_json::from_slice(bytes)
        .map_err(|e| PackageError::Invalid(format!("Invalid plugin versions JSON: {e}")))?;
    for (plugin_version, min_app_version) in &versions {
        parse_strict_version(plugin_version).map_err(|e| {
            PackageError::Invalid(format!("Invalid plugin version '{plugin_version}': {e}"))
        })?;
        parse_strict_version(min_app_version).map_err(|e| {
            PackageError::Invalid(format!("Invalid minAppVersion '{min_app_version}': {e}"))
        })?;
    }
    Ok(versions)
}

pub(super) fn check_metadata_response_status(
    status: reqwest::StatusCode,
    allow_not_found: bool,
) -> Result<bool, PackageError> {
    if allow_not_found && status == reqwest::StatusCode::NOT_FOUND {
        return Ok(false);
    }
    if !status.is_success() {
        return Err(PackageError::Download(format!(
            "Plugin metadata request failed with HTTP status {status}"
        )));
    }
    Ok(true)
}

async fn fetch_allowed_json_bytes_with(
    url: reqwest::Url,
    limit: usize,
    allow_not_found: bool,
) -> Result<Option<Vec<u8>>, PackageError> {
    fetch_allowed_bytes_with(url, limit, allow_not_found, "application/json").await
}

async fn fetch_allowed_bytes_with(
    url: reqwest::Url,
    limit: usize,
    allow_not_found: bool,
    accept: &str,
) -> Result<Option<Vec<u8>>, PackageError> {
    let client = crate::tls::client_builder()
        .timeout(std::time::Duration::from_secs(METADATA_FETCH_TIMEOUT_SECS))
        .connect_timeout(std::time::Duration::from_secs(
            METADATA_CONNECT_TIMEOUT_SECS,
        ))
        .redirect(github_https_redirect_policy())
        .build()
        .map_err(|error| PackageError::Refused(format!("Cannot start a download: {error}")))?;

    let response = client
        .get(url)
        .header("User-Agent", "Amby-Notes-Package-Manager")
        .header("Accept", accept)
        .send()
        .await
        .map_err(|e| {
            PackageError::Download(format!("Network error while fetching plugin metadata: {e}"))
        })?;

    if !check_metadata_response_status(response.status(), allow_not_found)? {
        return Ok(None);
    }

    if response
        .content_length()
        .is_some_and(|length| length > limit as u64)
    {
        return Err(PackageError::TooLarge(METADATA_TOO_LARGE));
    }

    read_body_limited_with_error(&mut ResponseChunks(response), limit, METADATA_TOO_LARGE)
        .await
        .map(Some)
}

async fn fetch_allowed_json_bytes(
    url: reqwest::Url,
    limit: usize,
) -> Result<Vec<u8>, PackageError> {
    fetch_allowed_json_bytes_with(url, limit, false)
        .await?
        .ok_or_else(|| PackageError::Download("Plugin metadata request returned no content".into()))
}

pub async fn fetch_plugin_registry() -> Result<Vec<PluginRegistryEntry>, PackageError> {
    let url = reqwest::Url::parse(PLUGIN_REGISTRY_URL)
        .map_err(|e| PackageError::Address(format!("Invalid registry URL: {e}")))?;
    let bytes = fetch_allowed_json_bytes(url, MAX_REGISTRY_BYTES).await?;
    parse_plugin_registry_json(&bytes)
}

#[cfg(test)]
pub(super) fn decode_community_registry_response(
    status: reqwest::StatusCode,
    bytes: &[u8],
) -> Result<Vec<PluginRegistryEntry>, PackageError> {
    if !check_metadata_response_status(status, true)? {
        return Ok(Vec::new());
    }
    parse_community_plugin_registry_json(bytes)
}

pub async fn fetch_community_plugin_registry() -> Result<Vec<PluginRegistryEntry>, PackageError> {
    let url = reqwest::Url::parse(PLUGIN_COMMUNITY_REGISTRY_URL)
        .map_err(|e| PackageError::Address(format!("Invalid community registry URL: {e}")))?;
    match fetch_allowed_json_bytes_with(url, MAX_REGISTRY_BYTES, true).await? {
        None => Ok(Vec::new()),
        Some(bytes) => parse_community_plugin_registry_json(&bytes),
    }
}

pub async fn fetch_plugin_manifest(repo: String) -> Result<PluginRepoManifest, PackageError> {
    let url = plugin_manifest_url(&repo)?;
    let bytes = fetch_allowed_json_bytes(url, MAX_PLUGIN_META_BYTES).await?;
    parse_plugin_repo_manifest_json(&bytes)
}

pub async fn fetch_plugin_versions(repo: String) -> Result<BTreeMap<String, String>, PackageError> {
    let url = plugin_versions_url(&repo)?;
    let bytes = fetch_allowed_json_bytes(url, MAX_PLUGIN_META_BYTES).await?;
    parse_plugin_versions_json(&bytes)
}

pub(super) fn check_package_response(status: reqwest::StatusCode) -> Result<(), PackageError> {
    if status.is_success() {
        return Ok(());
    }
    let sentence = format!("Download failed with HTTP status {status}");
    Err(if status == reqwest::StatusCode::NOT_FOUND {
        PackageError::NotFound(sentence)
    } else {
        PackageError::Download(sentence)
    })
}

pub async fn download_remote_package(
    app: &tauri::AppHandle,
    url: String,
) -> Result<StagedPackageInfo, PackageError> {
    let validated = validate_release_download_url(&url)?;

    let client = crate::tls::client_builder()
        .timeout(std::time::Duration::from_secs(60))
        .connect_timeout(std::time::Duration::from_secs(
            METADATA_CONNECT_TIMEOUT_SECS,
        ))
        .redirect(github_https_redirect_policy())
        .build()
        .map_err(|error| PackageError::Refused(format!("Cannot start a download: {error}")))?;

    let response = client
        .get(validated.url)
        .header("User-Agent", "Amby-Notes-Package-Manager")
        .send()
        .await
        .map_err(|e| {
            PackageError::Download(format!("Network error while fetching package: {e}"))
        })?;

    check_package_response(response.status())?;

    if response
        .content_length()
        .is_some_and(|length| length > MAX_PACKAGE_BYTES as u64)
    {
        return Err(PackageError::TooLarge(PACKAGE_TOO_LARGE));
    }
    let bytes = read_body_limited(&mut ResponseChunks(response), MAX_PACKAGE_BYTES).await?;

    let payload: RawPackagePayload = serde_json::from_slice(&bytes)
        .map_err(|e| PackageError::Invalid(format!("Failed to parse .amby-pkg archive: {e}")))?;

    if payload.manifest.id != validated.id || payload.manifest.version != validated.version {
        return Err(PackageError::Invalid(
            "Downloaded package manifest does not match release asset URL".into(),
        ));
    }

    stage_module(app, "remote".into(), payload.manifest, payload.files)
}
