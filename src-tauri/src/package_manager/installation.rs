use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use crate::app_data;
use crate::frontmatter;
use crate::paths;

use super::*;

pub fn modules_root(app: &tauri::AppHandle) -> Result<PathBuf, PackageError> {
    // Read root via app_data's app_root helper
    let base = app_data::app_root(app)?;
    let root = base.join("modules");
    fs::create_dir_all(&root)?;
    if fs::symlink_metadata(&root)?.file_type().is_symlink() {
        return Err(PackageError::Refused(
            "Module root cannot be a symbolic link".into(),
        ));
    }
    Ok(root)
}

pub fn stage_module(
    app: &tauri::AppHandle,
    staging_id: String,
    manifest: ModuleManifest,
    files: BTreeMap<String, String>,
) -> Result<StagedPackageInfo, PackageError> {
    let _guard = lock_packages()?;
    stage_module_at(&modules_root(app)?, staging_id, manifest, files)
}

pub(super) fn stage_module_at(
    root: &Path,
    staging_id: String,
    manifest: ModuleManifest,
    files: BTreeMap<String, String>,
) -> Result<StagedPackageInfo, PackageError> {
    stage_module_at_with(
        root,
        staging_id,
        manifest,
        files,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
    )
}

pub(super) fn stage_module_at_with(
    root: &Path,
    staging_id: String,
    manifest: ModuleManifest,
    files: BTreeMap<String, String>,
    trusted_key_id: &str,
    trusted_public_key_hex: &str,
) -> Result<StagedPackageInfo, PackageError> {
    stage_module_at_with_policy(
        root,
        staging_id,
        manifest,
        files,
        trusted_key_id,
        trusted_public_key_hex,
        false,
    )
}

pub(super) fn stage_module_at_with_policy(
    root: &Path,
    staging_id: String,
    manifest: ModuleManifest,
    files: BTreeMap<String, String>,
    trusted_key_id: &str,
    trusted_public_key_hex: &str,
    allow_community: bool,
) -> Result<StagedPackageInfo, PackageError> {
    // Retain the legacy IPC argument, but never use it to select a directory.
    validate_staging_id(&staging_id)?;
    let staging_id = format!("stage-{}", ulid::Ulid::generate());
    validate_manifest_fields(&manifest)?;
    validate_manifest_files(&manifest, &files)?;
    if !allow_community {
        ensure_package_kind_allowed(&manifest)?;
    }

    // Validate Ed25519 signature before creating any filesystem state.
    let sig_valid =
        verify_manifest_signature_with(&manifest, trusted_key_id, trusted_public_key_hex)?;
    if !sig_valid {
        return Err(PackageError::Signature(
            "Invalid or untrusted Ed25519 package signature".into(),
        ));
    }

    let staging_parent = paths::confine_rel_no_symlinks(root, ".staging")?;
    fs::create_dir_all(&staging_parent)?;
    if fs::symlink_metadata(&staging_parent)?
        .file_type()
        .is_symlink()
    {
        return Err(PackageError::Refused(
            "Module staging root cannot be a symbolic link".into(),
        ));
    }
    let staging_dir = paths::confine_rel_no_symlinks(&staging_parent, &staging_id)?;
    if staging_dir.exists() {
        return Err(PackageError::Refused(format!(
            "Staging directory already exists: {staging_id}"
        )));
    }
    fs::create_dir(&staging_dir)?;

    let write_result = (|| -> Result<(), PackageError> {
        for (rel_path, content) in &files {
            let full_path = paths::confine_rel_no_symlinks(&staging_dir, rel_path)?;
            if let Some(parent) = full_path.parent() {
                fs::create_dir_all(parent)?;
            }
            frontmatter::atomic_write_bytes_new(&full_path, content.as_bytes()).map_err(
                |error| PackageError::Refused(format!("Cannot create package file: {error:?}")),
            )?;
        }

        let manifest_path = paths::confine_rel_no_symlinks(&staging_dir, "manifest.json")?;
        let manifest_bytes = serde_json::to_string_pretty(&manifest)?;
        Ok(frontmatter::atomic_write(&manifest_path, &manifest_bytes)?)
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

fn collect_package_files(
    root: &Path,
    current: &Path,
    files: &mut BTreeSet<String>,
) -> Result<(), PackageError> {
    let metadata = fs::symlink_metadata(current)?;
    if metadata.file_type().is_symlink() {
        return Err(PackageError::Invalid(format!(
            "Symbolic links are not allowed in staged packages: {}",
            current.display()
        )));
    }
    if metadata.is_dir() {
        for entry in fs::read_dir(current)? {
            let entry = entry?;
            collect_package_files(root, &entry.path(), files)?;
        }
        return Ok(());
    }
    if !metadata.is_file() {
        return Err(PackageError::Invalid(format!(
            "Unsupported staged package entry: {}",
            current.display()
        )));
    }

    let relative = current
        .strip_prefix(root)
        .map_err(|error| PackageError::Refused(error.to_string()))?
        .components()
        .map(|part| {
            part.as_os_str()
                .to_str()
                .ok_or_else(|| PackageError::Invalid("Package paths must be UTF-8".into()))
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

pub(super) fn validate_staged_package(staging_dir: &Path) -> Result<ModuleManifest, PackageError> {
    validate_staged_package_with(
        staging_dir,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
        false,
    )
}

pub(super) fn validate_staged_package_with(
    staging_dir: &Path,
    trusted_key_id: &str,
    trusted_public_key_hex: &str,
    allow_community: bool,
) -> Result<ModuleManifest, PackageError> {
    let manifest_path = paths::confine_rel_no_symlinks(staging_dir, "manifest.json")?;
    let manifest_metadata = fs::symlink_metadata(&manifest_path)?;
    if manifest_metadata.file_type().is_symlink() || !manifest_metadata.is_file() {
        return Err(PackageError::Invalid(
            "Staged package manifest.json must be a regular file".into(),
        ));
    }
    let manifest_content = fs::read_to_string(&manifest_path)?;
    let manifest: ModuleManifest = serde_json::from_str(&manifest_content)
        .map_err(|e| PackageError::Invalid(format!("Invalid staged package manifest: {e}")))?;
    validate_manifest_fields(&manifest)?;
    if !allow_community {
        ensure_package_kind_allowed(&manifest)?;
    }
    if !verify_manifest_signature_with(&manifest, trusted_key_id, trusted_public_key_hex)? {
        return Err(PackageError::Signature(
            "Invalid or untrusted Ed25519 package signature".into(),
        ));
    }

    let mut actual_files = BTreeSet::new();
    collect_package_files(staging_dir, staging_dir, &mut actual_files)?;
    let expected_files = manifest.checksums.keys().cloned().collect::<BTreeSet<_>>();
    if actual_files != expected_files {
        return Err(PackageError::Invalid(
            "Staged package file set does not match manifest checksums".into(),
        ));
    }
    if !expected_files.contains(&manifest.entry) {
        return Err(PackageError::Invalid(format!(
            "Manifest entry file is missing: {}",
            manifest.entry
        )));
    }
    if let Some(style) = &manifest.style {
        if !expected_files.contains(style) {
            return Err(PackageError::Invalid(format!(
                "Manifest style file is missing: {style}"
            )));
        }
    }

    for path in expected_files {
        let file_path = paths::confine_rel_no_symlinks(staging_dir, &path)?;
        let metadata = fs::symlink_metadata(&file_path)?;
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err(PackageError::Invalid(format!(
                "Package file is not a regular file: {path}"
            )));
        }
        let bytes = fs::read(&file_path)?;
        let expected_hash = manifest
            .checksums
            .get(&path)
            .expect("expected package file is present in manifest");
        let actual_hash = compute_sha256(&bytes);
        if !actual_hash.eq_ignore_ascii_case(expected_hash) {
            return Err(PackageError::Checksum(format!(
                "Checksum mismatch for staged file {path}: expected {expected_hash}, got {actual_hash}"
            )));
        }
    }
    Ok(manifest)
}
