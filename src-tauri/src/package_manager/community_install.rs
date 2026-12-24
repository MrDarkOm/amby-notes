use std::fs;
use std::path::Path;

use crate::app_data;
use crate::paths;

use super::*;

fn existing_versions(root: &Path, module_id: &str) -> Option<ModuleVersionsMeta> {
    let module_dir = paths::confine_rel_no_symlinks(root, module_id).ok()?;
    let versions_file = paths::confine_rel_no_symlinks(&module_dir, "versions.json").ok()?;
    read_versions_meta(&versions_file, &module_dir)
        .ok()
        .flatten()
}

pub(super) fn existing_active_version(root: &Path, module_id: &str) -> Option<String> {
    existing_versions(root, module_id).map(|meta| meta.active_version)
}

fn build_preview(root: &Path, prepared: &PreparedPluginPackage) -> CommunityPluginPreview {
    CommunityPluginPreview {
        id: prepared.manifest.id.clone(),
        name: prepared.manifest.name.clone(),
        version: prepared.manifest.version.clone(),
        author: prepared.manifest.publisher.clone(),
        description: prepared.manifest.description.clone().unwrap_or_default(),
        author_url: prepared.manifest.author_url.clone(),
        trust: prepared.trust.clone(),
        source: prepared.source.clone(),
        has_styles: prepared.manifest.style.is_some(),
        already_installed_version: existing_active_version(root, &prepared.manifest.id),
    }
}

pub(super) fn publish_prepared_package_at(
    root: &Path,
    prepared: PreparedPluginPackage,
    trusted_key_id: &str,
    trusted_public_key_hex: &str,
) -> Result<CommunityInstallResult, PluginPackageError> {
    let is_community = prepared.trust == "community";
    if is_community && is_reserved_community_id(&prepared.manifest.id) {
        return Err(PluginPackageError::new(
            "RESERVED_ID",
            format!("Plugin id {} is reserved by Amby", prepared.manifest.id),
        ));
    }

    recover_pending_publish_with(
        root,
        &prepared.manifest.id,
        trusted_key_id,
        trusted_public_key_hex,
        is_community,
    )
    .map_err(|error| PluginPackageError::new("PUBLISH_FAILED", error))?;

    // Reject retained, same or older versions before allocating a staging directory.
    if let Some(meta) = existing_versions(root, &prepared.manifest.id) {
        let version = &prepared.manifest.version;
        let active = &meta.active_version;
        if meta.installed_versions.contains(version) {
            return Err(PluginPackageError::new(
                "VERSION_NOT_NEWER",
                format!("Version {version} is already installed"),
            ));
        }
        if let (Ok(active_v), Ok(next_v)) =
            (parse_strict_version(active), parse_strict_version(version))
        {
            if next_v <= active_v {
                return Err(PluginPackageError::new(
                    "VERSION_NOT_NEWER",
                    format!("Version {version} is not newer than installed version {active}"),
                ));
            }
        }
    }

    let staged = stage_module_at_with_policy(
        root,
        "community".to_string(),
        prepared.manifest.clone(),
        prepared.files,
        trusted_key_id,
        trusted_public_key_hex,
        is_community,
    )
    .map_err(|e| PluginPackageError::new("STAGING_FAILED", e))?;

    let staging_path = root.join(".staging").join(&staged.staging_id);
    let published = publish_module_with_options(
        root,
        staged.staging_id,
        prepared.manifest.id.clone(),
        prepared.manifest.version.clone(),
        trusted_key_id,
        trusted_public_key_hex,
        is_community,
        Some(prepared.trust.clone()),
        Some(prepared.source.clone()),
        atomic_write_versions,
    )
    .map_err(|e| {
        // Once the journal exists, recovery owns both staging and publication.
        let journal = format!("{}/pending-publish.json", prepared.manifest.id);
        if paths::confine_rel_no_symlinks(root, &journal).is_ok_and(|path| {
            fs::symlink_metadata(path)
                .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
        }) {
            if let Err(error) = fs::remove_dir_all(&staging_path) {
                if error.kind() != std::io::ErrorKind::NotFound {
                    tracing::warn!(%error, "Could not remove unpublished plugin stage");
                }
            }
        }
        if e.contains("not newer than the active version") || e.contains("already installed") {
            PluginPackageError::new("VERSION_NOT_NEWER", e)
        } else {
            PluginPackageError::new("PUBLISH_FAILED", e)
        }
    })?;

    Ok(CommunityInstallResult {
        module_id: published.module_id,
        name: prepared.manifest.name,
        version: published.installed_version,
        author: prepared.manifest.publisher,
        description: prepared.manifest.description.unwrap_or_default(),
        author_url: prepared.manifest.author_url,
        trust: prepared.trust,
        source: prepared.source,
        previous_version: published.previous_version,
        install_path: published.install_path,
        has_styles: prepared.manifest.style.is_some(),
    })
}

fn read_granted_package_file(
    grants: &crate::path_grants::PathGrants,
    path: &str,
) -> Result<(String, Vec<u8>), PluginPackageError> {
    let source = Path::new(path);
    if !grants.source_granted(source) {
        return Err(PluginPackageError::new(
            "STAGING_FAILED",
            crate::path_grants::ERR_PATH_NOT_GRANTED,
        ));
    }
    let meta = fs::metadata(source).map_err(|e| {
        PluginPackageError::new("INVALID_ARCHIVE", format!("Cannot read file metadata: {e}"))
    })?;
    if !meta.is_file() {
        return Err(PluginPackageError::new(
            "INVALID_ARCHIVE",
            "Selected path is not a regular file",
        ));
    }
    if meta.len() > MAX_PACKAGE_BYTES as u64 {
        return Err(PluginPackageError::new(
            "INVALID_ARCHIVE",
            PACKAGE_TOO_LARGE,
        ));
    }
    let filename = source
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let bytes = fs::read(source).map_err(|e| {
        PluginPackageError::new(
            "INVALID_ARCHIVE",
            format!("Failed to read package file: {e}"),
        )
    })?;
    Ok((filename, bytes))
}

pub fn inspect_community_plugin_file(
    app: &tauri::AppHandle,
    grants: &crate::path_grants::PathGrants,
    path: String,
) -> Result<CommunityPluginPreview, PluginPackageError> {
    let (filename, bytes) = read_granted_package_file(grants, &path)?;
    let prepared = parse_local_plugin_package_bytes(
        &filename,
        &bytes,
        env!("CARGO_PKG_VERSION"),
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )?;
    let _guard = PACKAGE_GATE
        .lock()
        .map_err(|e| PluginPackageError::new("STAGING_FAILED", e.to_string()))?;
    let root = modules_root(app).map_err(|e| PluginPackageError::new("STAGING_FAILED", e))?;
    Ok(build_preview(&root, &prepared))
}

pub fn install_community_plugin_file(
    app: &tauri::AppHandle,
    grants: &crate::path_grants::PathGrants,
    path: String,
    approved_permissions: Vec<String>,
) -> Result<CommunityInstallResult, PluginPackageError> {
    let (filename, bytes) = read_granted_package_file(grants, &path)?;
    let prepared = parse_local_plugin_package_bytes(
        &filename,
        &bytes,
        env!("CARGO_PKG_VERSION"),
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )?;
    let _guard = PACKAGE_GATE
        .lock()
        .map_err(|e| PluginPackageError::new("STAGING_FAILED", e.to_string()))?;
    let root = modules_root(app).map_err(|e| PluginPackageError::new("STAGING_FAILED", e))?;
    require_approved_permissions(&root, &prepared, &approved_permissions)?;
    publish_prepared_package_at(
        &root,
        prepared,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )
}

/// Validates and builds the fixed HTTPS GitHub release asset URL for a community plugin file
/// (`manifest.json`, `main.js`, or `styles.css`).
pub fn validate_community_release_asset_url(
    repo: &str,
    version: &str,
    asset: &str,
) -> Result<reqwest::Url, PluginPackageError> {
    let (owner, name) = validate_github_repo(repo)
        .map_err(|e| PluginPackageError::new("INVALID_GITHUB_REPO", e))?;
    validate_module_version(version).map_err(|e| PluginPackageError::new("INVALID_PACKAGE", e))?;
    if !ALLOWED_COMMUNITY_GITHUB_ASSETS.contains(&asset) {
        return Err(PluginPackageError::new(
            "INVALID_ARCHIVE",
            format!("Disallowed GitHub release asset: {asset}"),
        ));
    }
    let canonical =
        format!("https://github.com/{owner}/{name}/releases/download/{version}/{asset}");
    let parsed = reqwest::Url::parse(&canonical).map_err(|e| {
        PluginPackageError::new("INVALID_GITHUB_REPO", format!("Invalid release URL: {e}"))
    })?;
    if parsed.scheme() != "https"
        || parsed.host_str() != Some("github.com")
        || parsed.port().is_some()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
        || parsed.as_str() != canonical
    {
        return Err(PluginPackageError::new(
            "INVALID_GITHUB_REPO",
            "Release asset URL did not stay canonical",
        ));
    }
    Ok(parsed)
}

async fn download_github_release_asset(
    client: &reqwest::Client,
    url: reqwest::Url,
    limit: usize,
    optional: bool,
) -> Result<Option<String>, PluginPackageError> {
    let response = client
        .get(url)
        .header("User-Agent", "Amby-Notes-Package-Manager")
        .send()
        .await
        .map_err(|e| {
            PluginPackageError::new(
                "RELEASE_NOT_FOUND",
                format!("Network error while fetching GitHub release asset: {e}"),
            )
        })?;

    if optional && response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(PluginPackageError::new(
            "RELEASE_NOT_FOUND",
            "Required release asset not found (HTTP 404)",
        ));
    }
    if !response.status().is_success() {
        return Err(PluginPackageError::new(
            "RELEASE_NOT_FOUND",
            format!(
                "GitHub asset download failed with HTTP {}",
                response.status()
            ),
        ));
    }
    if response
        .content_length()
        .is_some_and(|length| length > limit as u64)
    {
        return Err(PluginPackageError::new(
            "INVALID_ARCHIVE",
            PACKAGE_TOO_LARGE,
        ));
    }
    let bytes = read_body_limited(&mut ResponseChunks(response), limit)
        .await
        .map_err(|e| PluginPackageError::new("INVALID_ARCHIVE", e))?;
    let text = String::from_utf8(bytes).map_err(|e| {
        PluginPackageError::new(
            "INVALID_ARCHIVE",
            format!("Downloaded plugin asset is not valid UTF-8: {e}"),
        )
    })?;
    Ok(Some(text))
}

pub(super) fn validate_github_update_target(
    release_id: &str,
    expected_id: Option<&str>,
    automatic: bool,
) -> Result<(), PluginPackageError> {
    if expected_id.map_or(automatic, |id| id != release_id) {
        return Err(PluginPackageError::new(
            "INVALID_PACKAGE",
            "The GitHub release is for a different plugin",
        ));
    }
    Ok(())
}

pub async fn install_community_plugin_from_github(
    app: &tauri::AppHandle,
    repo: String,
    version: String,
    expected_module_id: Option<String>,
    automatic: bool,
    approved_permissions: Vec<String>,
) -> Result<CommunityInstallResult, PluginPackageError> {
    let (owner, name) = validate_github_repo(&repo)
        .map_err(|e| PluginPackageError::new("INVALID_GITHUB_REPO", e))?;
    let canonical_repo = format!("{owner}/{name}");
    let manifest_url =
        validate_community_release_asset_url(&canonical_repo, &version, "manifest.json")?;
    let main_url = validate_community_release_asset_url(&canonical_repo, &version, "main.js")?;
    let styles_url = validate_community_release_asset_url(&canonical_repo, &version, "styles.css")?;

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .connect_timeout(std::time::Duration::from_secs(
            METADATA_CONNECT_TIMEOUT_SECS,
        ))
        .redirect(github_https_redirect_policy())
        .build()
        .map_err(|e| PluginPackageError::new("STAGING_FAILED", e.to_string()))?;

    let manifest_json =
        download_github_release_asset(&client, manifest_url, MAX_PLUGIN_META_BYTES, false)
            .await?
            .ok_or_else(|| {
                PluginPackageError::new("RELEASE_NOT_FOUND", "Release manifest.json is missing")
            })?;
    let main_js = download_github_release_asset(&client, main_url, MAX_PACKAGE_BYTES, false)
        .await?
        .ok_or_else(|| {
            PluginPackageError::new("RELEASE_NOT_FOUND", "Release main.js is missing")
        })?;
    let styles_css =
        download_github_release_asset(&client, styles_url, MAX_PACKAGE_BYTES, true).await?;

    let prepared = build_community_package_from_obsidian_files(
        &manifest_json,
        main_js,
        styles_css,
        format!("github:{canonical_repo}"),
        env!("CARGO_PKG_VERSION"),
        Some(&version),
    )?;

    let _guard = PACKAGE_GATE
        .lock()
        .map_err(|e| PluginPackageError::new("STAGING_FAILED", e.to_string()))?;
    let root = modules_root(app).map_err(|e| PluginPackageError::new("STAGING_FAILED", e))?;
    validate_github_update_target(
        &prepared.manifest.id,
        expected_module_id.as_deref(),
        automatic,
    )?;
    if automatic {
        let app_root =
            app_data::app_root(app).map_err(|e| PluginPackageError::new("STAGING_FAILED", e))?;
        if !is_third_party_plugins_enabled(&app_root) {
            return Err(PluginPackageError::new(
                "THIRD_PARTY_DISABLED",
                "Third-party plugins are disabled",
            ));
        }
        if !app_data::plugin_pref(&app_root, "pluginAutoUpdate")
            || existing_active_version(&root, &prepared.manifest.id).is_none()
        {
            return Err(PluginPackageError::new(
                "PUBLISH_FAILED",
                "The automatic update no longer applies",
            ));
        }
    }
    require_approved_permissions(&root, &prepared, &approved_permissions)?;
    publish_prepared_package_at(
        &root,
        prepared,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )
}

/// Reads the persisted global switch (`prefs.thirdPartyPluginsEnabled`) from `{app_root}/settings.json`.
/// Fail-closed: returns `false` when the file is missing, unreadable, or the flag is not `true`.
pub fn is_third_party_plugins_enabled(app_root: &Path) -> bool {
    app_data::plugin_pref(app_root, "thirdPartyPluginsEnabled")
}

/// Reads an installed community plugin bundle (no Ed25519 signature required), refusing whenever
/// the global "Third-party plugins" switch is off or any local checksum/manifest check fails.
pub fn read_community_module(
    app: &tauri::AppHandle,
    module_id: String,
) -> Result<VerifiedCommunityModuleBundle, PluginPackageError> {
    let _guard = PACKAGE_GATE
        .lock()
        .map_err(|e| PluginPackageError::new("STAGING_FAILED", e.to_string()))?;
    let app_root =
        app_data::app_root(app).map_err(|e| PluginPackageError::new("STAGING_FAILED", e))?;
    let enabled = is_third_party_plugins_enabled(&app_root);
    let root = modules_root(app).map_err(|e| PluginPackageError::new("STAGING_FAILED", e))?;
    read_community_module_at(&root, &module_id, enabled)
}

pub(super) fn read_community_module_at(
    root: &Path,
    module_id: &str,
    third_party_enabled: bool,
) -> Result<VerifiedCommunityModuleBundle, PluginPackageError> {
    if !third_party_enabled {
        return Err(PluginPackageError::new(
            "THIRD_PARTY_DISABLED",
            "Third-party plugins are disabled",
        ));
    }
    validate_module_id(module_id).map_err(|e| PluginPackageError::new("INVALID_PACKAGE", e))?;
    if is_reserved_community_id(module_id) {
        return Err(PluginPackageError::new(
            "RESERVED_ID",
            format!("Module {module_id} is reserved and cannot load via community loader"),
        ));
    }
    recover_pending_publish_with(
        root,
        module_id,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
        true,
    )
    .map_err(|e| PluginPackageError::new("STAGING_FAILED", e))?;

    let module_dir = paths::confine_rel_no_symlinks(root, module_id)
        .map_err(|e| PluginPackageError::new("PATH_TRAVERSAL", e))?;
    let versions_file = paths::confine_rel_no_symlinks(&module_dir, "versions.json")
        .map_err(|e| PluginPackageError::new("PATH_TRAVERSAL", e))?;
    let meta = read_versions_meta(&versions_file, &module_dir)
        .map_err(|e| PluginPackageError::new("INVALID_PACKAGE", e))?
        .ok_or_else(|| {
            PluginPackageError::new(
                "CATALOG_ERROR",
                format!("Plugin {module_id} is not installed"),
            )
        })?;
    if meta.trust.as_deref() != Some("community") {
        return Err(PluginPackageError::new(
            "INVALID_PACKAGE",
            format!("Plugin {module_id} is not registered with community trust"),
        ));
    }

    let active_dir = paths::confine_rel_no_symlinks(&module_dir, &meta.active_version)
        .map_err(|e| PluginPackageError::new("PATH_TRAVERSAL", e))?;
    let manifest = validate_staged_package_with(
        &active_dir,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
        true,
    )
    .map_err(|e| {
        if e.contains("Checksum mismatch") {
            PluginPackageError::new("CHECKSUM_MISMATCH", e)
        } else {
            PluginPackageError::new("INVALID_PACKAGE", e)
        }
    })?;

    if manifest.kind != "community" {
        return Err(PluginPackageError::new(
            "INVALID_PACKAGE",
            format!("Only community plugins may load through the community loader: {module_id}"),
        ));
    }
    if manifest.id != module_id || manifest.version != meta.active_version {
        return Err(PluginPackageError::new(
            "INVALID_PACKAGE",
            "Installed manifest does not match its module and version",
        ));
    }
    validate_community_app_range(
        manifest.api_version,
        &manifest.min_app_version,
        manifest.max_app_version.as_deref(),
        env!("CARGO_PKG_VERSION"),
    )?;

    let entry_hash = manifest.checksums.get(&manifest.entry).ok_or_else(|| {
        PluginPackageError::new(
            "CHECKSUM_MISMATCH",
            format!("Manifest checksum missing for entry: {}", manifest.entry),
        )
    })?;
    let entry_source = read_verified_package_text(&active_dir, &manifest.entry, entry_hash)
        .map_err(|e| PluginPackageError::new("CHECKSUM_MISMATCH", e))?;

    let style_source = match &manifest.style {
        Some(style_rel) => {
            let style_hash = manifest.checksums.get(style_rel).ok_or_else(|| {
                PluginPackageError::new(
                    "CHECKSUM_MISMATCH",
                    format!("Manifest checksum missing for style: {style_rel}"),
                )
            })?;
            Some(
                read_verified_package_text(&active_dir, style_rel, style_hash)
                    .map_err(|e| PluginPackageError::new("CHECKSUM_MISMATCH", e))?,
            )
        }
        None => None,
    };

    Ok(VerifiedCommunityModuleBundle {
        manifest,
        entry_source,
        style_source,
        trust: "community".to_string(),
        source: meta.source,
    })
}
