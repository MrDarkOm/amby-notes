use std::fs;
use std::path::Path;

use crate::app_data;
use crate::frontmatter;
use crate::paths;

use super::*;

/// Private, recoverable publication intent; never trusts paths from disk.
#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct PendingModulePublish {
    pub(super) format_version: u8,
    pub(super) staging_id: String,
    pub(super) manifest: ModuleManifest,
    pub(super) previous_meta: Option<ModuleVersionsMeta>,
    pub(super) next_meta: ModuleVersionsMeta,
}

pub(super) fn recover_pending_publish_with(
    root: &Path,
    module_id: &str,
    trusted_key_id: &str,
    trusted_public_key_hex: &str,
    allow_community: bool,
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
        trust: journal.next_meta.trust.clone(),
        source: journal.next_meta.source.clone(),
    });
    if expected_next.installed_versions.contains(version) {
        return Err("Publication journal attempts to replace an installed version".into());
    }
    expected_next.active_version = version.clone();
    expected_next.installed_versions.push(version.clone());
    expected_next.trust = journal.next_meta.trust.clone();
    expected_next.source = journal.next_meta.source.clone();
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
    if validate_staged_package_with(
        candidate,
        trusted_key_id,
        trusted_public_key_hex,
        allow_community,
    )? != journal.manifest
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

pub fn publish_module(
    app: &tauri::AppHandle,
    staging_id: String,
    module_id: String,
    version: String,
    automatic: bool,
) -> Result<PublishModuleResult, String> {
    let _guard = PACKAGE_GATE.lock().map_err(|error| error.to_string())?;
    let root = modules_root(app)?;
    if automatic {
        validate_module_id(&module_id)?;
        if !app_data::plugin_pref(&app_data::app_root(app)?, "pluginAutoUpdate")
            || existing_active_version(&root, &module_id).is_none()
        {
            return Err("The automatic update no longer applies".to_string());
        }
    }
    publish_module_at(&root, staging_id, module_id, version)
}

pub(super) fn publish_module_at(
    root: &Path,
    staging_id: String,
    module_id: String,
    version: String,
) -> Result<PublishModuleResult, String> {
    publish_module_with_writer(root, staging_id, module_id, version, atomic_write_versions)
}

pub(super) fn publish_module_with_writer(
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

pub(super) fn publish_module_with_writer_and_trust(
    root: &Path,
    staging_id: String,
    module_id: String,
    version: String,
    trusted_key_id: &str,
    trusted_public_key_hex: &str,
    write_meta: impl FnOnce(&Path, &ModuleVersionsMeta) -> Result<(), String>,
) -> Result<PublishModuleResult, String> {
    publish_module_with_options(
        root,
        staging_id,
        module_id,
        version,
        trusted_key_id,
        trusted_public_key_hex,
        false,
        None,
        None,
        write_meta,
    )
}

#[allow(clippy::too_many_arguments)]
pub(super) fn publish_module_with_options(
    root: &Path,
    staging_id: String,
    module_id: String,
    version: String,
    trusted_key_id: &str,
    trusted_public_key_hex: &str,
    allow_community: bool,
    trust_override: Option<String>,
    source_override: Option<String>,
    write_meta: impl FnOnce(&Path, &ModuleVersionsMeta) -> Result<(), String>,
) -> Result<PublishModuleResult, String> {
    validate_staging_id(&staging_id)?;
    validate_module_id(&module_id)?;
    validate_module_version(&version)?;
    if let Some((recovered_staging_id, recovered)) = recover_pending_publish_with(
        root,
        &module_id,
        trusted_key_id,
        trusted_public_key_hex,
        allow_community,
    )? {
        if recovered_staging_id == staging_id && recovered.installed_version == version {
            return Ok(recovered);
        }
    }
    let staging_parent = paths::confine_rel_no_symlinks(root, ".staging")?;
    let staging_dir = paths::confine_rel_no_symlinks(&staging_parent, &staging_id)?;
    if !staging_dir.is_dir() {
        return Err(format!("Staging directory not found: {staging_id}"));
    }
    let staged_manifest = validate_staged_package_with(
        &staging_dir,
        trusted_key_id,
        trusted_public_key_hex,
        allow_community,
    )?;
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
        trust: None,
        source: None,
    });
    if let Some(trust) = trust_override {
        versions_meta.trust = Some(trust);
    } else if versions_meta.trust.is_none() {
        versions_meta.trust = Some(staged_manifest.kind.clone());
    }
    if let Some(source) = source_override {
        versions_meta.source = Some(source);
    }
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
