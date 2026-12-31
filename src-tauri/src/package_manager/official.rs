use std::fs;
use std::path::Path;

use crate::paths;

use super::*;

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
    "amby.canvas",
    "amby.supernotes",
    "amby.templates",
    "amby.daily",
    "amby.browser",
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

/// Built-in module IDs and the `amby.` namespace are reserved and cannot be used by
/// third-party (community) plugins.
pub fn is_reserved_community_id(module_id: &str) -> bool {
    if is_builtin_module_id(module_id) {
        return true;
    }
    let lower = module_id.to_ascii_lowercase();
    lower == "amby" || lower.starts_with("amby.")
}

pub(super) fn ensure_not_builtin_module(module_id: &str) -> Result<(), PackageError> {
    if is_builtin_module_id(module_id) {
        return Err(PackageError::Reserved(format!(
            "Built-in module {module_id} ships inside Amby and cannot be staged as a package"
        )));
    }
    Ok(())
}

pub(super) fn read_verified_package_text(
    active_dir: &Path,
    rel_path: &str,
    expected_hash: &str,
) -> Result<String, PackageError> {
    let full_path = paths::confine_rel_no_symlinks(active_dir, rel_path)?;
    let metadata = fs::symlink_metadata(&full_path)?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(PackageError::Refused(format!(
            "Package file is not a regular file: {rel_path}"
        )));
    }
    let bytes = fs::read(&full_path)?;
    let actual_hash = compute_sha256(&bytes);
    if !actual_hash.eq_ignore_ascii_case(expected_hash) {
        return Err(PackageError::Checksum(format!(
            "Checksum mismatch for verified file {rel_path}: expected {expected_hash}, got {actual_hash}"
        )));
    }
    String::from_utf8(bytes).map_err(|e| {
        PackageError::Refused(format!("Package file {rel_path} is not valid UTF-8: {e}"))
    })
}

/// Reads an allow-listed, officially signed installed module bundle directly from the package store.
/// Never accepts a renderer-supplied path or URL, and never executes community or unlisted modules.
pub fn read_verified_official_module(
    app: &tauri::AppHandle,
    module_id: String,
) -> Result<VerifiedOfficialModuleBundle, PackageError> {
    let _guard = lock_packages()?;
    read_verified_official_module_at(
        &modules_root(app)?,
        &module_id,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )
}

pub(super) fn read_verified_official_module_at(
    root: &Path,
    module_id: &str,
    trusted_key_id: &str,
    trusted_public_key_hex: &str,
) -> Result<VerifiedOfficialModuleBundle, PackageError> {
    validate_module_id(module_id)?;
    if !TRUSTED_OFFICIAL_RENDERER_MODULES.contains(&module_id) {
        return Err(PackageError::Refused(format!(
            "Module {module_id} is not allow-listed for renderer execution"
        )));
    }
    recover_pending_publish_with(
        root,
        module_id,
        trusted_key_id,
        trusted_public_key_hex,
        false,
    )?;
    let module_dir = paths::confine_rel_no_symlinks(root, module_id)?;
    let versions_file = paths::confine_rel_no_symlinks(&module_dir, "versions.json")?;
    let meta = read_versions_meta(&versions_file, &module_dir)?.ok_or_else(|| {
        PackageError::NotInstalled(format!("Module {module_id} is not installed"))
    })?;
    let active_dir = paths::confine_rel_no_symlinks(&module_dir, &meta.active_version)?;
    let manifest =
        validate_staged_package_with(&active_dir, trusted_key_id, trusted_public_key_hex, false)?;
    if manifest.kind != "official" {
        return Err(PackageError::Refused(format!(
            "Only official packages may load into the renderer: {module_id}"
        )));
    }
    if manifest.id != module_id || manifest.version != meta.active_version {
        return Err(PackageError::Refused(
            "Installed manifest does not match its module and version".into(),
        ));
    }
    validate_manifest_compatibility(root, &manifest)?;

    let entry_hash = manifest.checksums.get(&manifest.entry).ok_or_else(|| {
        PackageError::Refused(format!(
            "Manifest checksum missing for entry: {}",
            manifest.entry
        ))
    })?;
    let entry_source = read_verified_package_text(&active_dir, &manifest.entry, entry_hash)?;

    let style_source = match &manifest.style {
        Some(style_rel) => {
            let style_hash = manifest.checksums.get(style_rel).ok_or_else(|| {
                PackageError::Refused(format!("Manifest checksum missing for style: {style_rel}"))
            })?;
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
