use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

use crate::frontmatter;
use crate::paths;

use super::*;

pub(super) fn read_versions_meta(
    versions_file: &Path,
    module_dir: &Path,
) -> Result<Option<ModuleVersionsMeta>, PackageError> {
    let metadata = match fs::symlink_metadata(versions_file) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(PackageError::Refused(
            "Module versions metadata cannot be a symbolic link".into(),
        ));
    }
    let content = fs::read_to_string(versions_file)?;
    let meta = serde_json::from_str::<ModuleVersionsMeta>(&content)
        .map_err(|e| PackageError::Refused(format!("Corrupt version history: {e}")))?;
    validate_versions_fields(&meta).map_err(PackageError::in_installed)?;
    for version in &meta.installed_versions {
        let version_dir = paths::confine_rel_no_symlinks(module_dir, version)?;
        if !version_dir.is_dir() {
            return Err(PackageError::Refused(format!(
                "Installed module version directory does not exist: {version}"
            )));
        }
    }
    Ok(Some(meta))
}

pub(super) fn validate_versions_fields(meta: &ModuleVersionsMeta) -> Result<(), PackageError> {
    validate_module_version(&meta.active_version)?;
    if meta.installed_versions.is_empty() || !meta.installed_versions.contains(&meta.active_version)
    {
        return Err(PackageError::Refused(
            "Version history has no active installed version".into(),
        ));
    }
    if let Some(trust) = &meta.trust {
        if trust != "official" && trust != "community" {
            return Err(PackageError::Refused(
                "Invalid trust value in version history".into(),
            ));
        }
    }
    let mut unique = BTreeSet::new();
    for version in &meta.installed_versions {
        validate_module_version(version)?;
        if !unique.insert(version) {
            return Err(PackageError::Refused(
                "Duplicate installed module version".into(),
            ));
        }
    }
    Ok(())
}

pub(super) fn atomic_write_versions(
    versions_file: &Path,
    meta: &ModuleVersionsMeta,
) -> Result<(), PackageError> {
    let meta_json = serde_json::to_string_pretty(meta)?;
    Ok(frontmatter::atomic_write(versions_file, &meta_json)?)
}

pub fn rollback_module(
    app: &tauri::AppHandle,
    module_id: String,
) -> Result<RollbackModuleResult, PackageError> {
    let _guard = lock_packages()?;
    rollback_module_at(&modules_root(app)?, module_id)
}

pub(super) fn rollback_module_at(
    root: &Path,
    module_id: String,
) -> Result<RollbackModuleResult, PackageError> {
    validate_module_id(&module_id)?;
    recover_pending_publish_with(
        root,
        &module_id,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
        true,
    )?;
    let module_dir = paths::confine_rel_no_symlinks(root, &module_id)?;
    if !module_dir.exists() {
        return Err(PackageError::NotInstalled(format!(
            "Module {module_id} is not installed"
        )));
    }
    let versions_file = paths::confine_rel_no_symlinks(&module_dir, "versions.json")?;

    if !versions_file.is_file() {
        return Err(PackageError::NotInstalled(format!(
            "Module {module_id} has no version history"
        )));
    }

    let mut meta = read_versions_meta(&versions_file, &module_dir)?.ok_or_else(|| {
        PackageError::NotInstalled(format!("Module {module_id} has no version history"))
    })?;

    let current = meta.active_version.clone();
    let prev = meta
        .installed_versions
        .iter()
        .rev()
        .find(|v| **v != current)
        .cloned()
        .ok_or_else(|| {
            PackageError::NotInstalled(format!(
                "No previous version available for rollback of {module_id}"
            ))
        })?;

    let target_dir = paths::confine_rel_no_symlinks(&module_dir, &prev)?;
    if !target_dir.is_dir() {
        return Err(PackageError::Refused(format!(
            "Rollback target version directory does not exist: {}",
            target_dir.display()
        )));
    }

    let manifest = validate_staged_package_with(
        &target_dir,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
        true,
    )?;
    if manifest.id != module_id || manifest.version != prev {
        return Err(PackageError::Refused(
            "Rollback target manifest does not match its installed path".into(),
        ));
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

pub fn uninstall_module(app: &tauri::AppHandle, module_id: String) -> Result<(), PackageError> {
    let _guard = lock_packages()?;
    uninstall_module_at(&modules_root(app)?, module_id)
}

pub(super) fn uninstall_module_at(root: &Path, module_id: String) -> Result<(), PackageError> {
    validate_module_id(&module_id)?;
    let module_dir = paths::confine_rel_no_symlinks(root, &module_id)?;
    if module_dir.exists() {
        let metadata = fs::symlink_metadata(&module_dir)?;
        if metadata.file_type().is_symlink() {
            return Err(PackageError::Refused(
                "Refusing to uninstall a symbolic-link module directory".into(),
            ));
        }
        fs::remove_dir_all(&module_dir)?;
    }
    Ok(())
}

pub fn list_installed_modules(
    app: &tauri::AppHandle,
) -> Result<Vec<InstalledModuleInfo>, PackageError> {
    let _guard = lock_packages()?;
    list_installed_modules_at(&modules_root(app)?)
}

pub(super) fn list_installed_modules_at(
    root: &Path,
) -> Result<Vec<InstalledModuleInfo>, PackageError> {
    let mut result = Vec::new();
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name == ".staging" || entry.file_type()?.is_file() {
            continue;
        }
        // Corrupt installations must not yield executable paths or recurse
        // through attacker-controlled aliases during size calculation.
        let info = installed_module_at(root, &name)?;
        result.push(info);
    }
    Ok(result)
}

pub fn get_module_entry_path(
    app: &tauri::AppHandle,
    module_id: String,
) -> Result<String, PackageError> {
    let _guard = lock_packages()?;
    get_module_entry_path_at(&modules_root(app)?, module_id)
}

pub(super) fn get_module_entry_path_at(
    root: &Path,
    module_id: String,
) -> Result<String, PackageError> {
    Ok(installed_module_at(root, &module_id)?.entry_path)
}

pub(super) fn installed_module_at(
    root: &Path,
    module_id: &str,
) -> Result<InstalledModuleInfo, PackageError> {
    validate_module_id(module_id)?;
    recover_pending_publish_with(
        root,
        module_id,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
        true,
    )?;
    let module_dir = paths::confine_rel_no_symlinks(root, module_id)?;
    let versions_file = paths::confine_rel_no_symlinks(&module_dir, "versions.json")?;
    let meta = read_versions_meta(&versions_file, &module_dir)?.ok_or_else(|| {
        PackageError::NotInstalled(format!("Module {module_id} is not installed"))
    })?;
    let active_dir = paths::confine_rel_no_symlinks(&module_dir, &meta.active_version)?;
    let manifest = validate_staged_package_with(
        &active_dir,
        OFFICIAL_ED25519_KEY_ID,
        OFFICIAL_ED25519_PUBLIC_KEY_HEX,
        true,
    )?;
    if manifest.id != module_id || manifest.version != meta.active_version {
        return Err(PackageError::Refused(
            "Installed manifest does not match its module and version".into(),
        ));
    }
    validate_manifest_compatibility(root, &manifest)?;
    let entry_path = paths::confine_rel_no_symlinks(&active_dir, &manifest.entry)?;
    let trust = meta.trust.unwrap_or_else(|| manifest.kind.clone());
    Ok(InstalledModuleInfo {
        module_id: module_id.into(),
        active_version: meta.active_version,
        installed_versions: meta.installed_versions,
        install_path: active_dir.to_string_lossy().into(),
        entry_path: entry_path.to_string_lossy().into(),
        size_bytes: dir_size(&module_dir),
        trust,
        source: meta.source,
        name: manifest.name,
        author: manifest.publisher,
        description: manifest.description,
        author_url: manifest.author_url,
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
