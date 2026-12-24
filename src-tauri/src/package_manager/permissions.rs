use std::path::Path;

use super::*;

/// Permissions the host checks today, so the only ones a third-party plugin can be granted. The
/// same list stands in `COMMUNITY_PERMISSIONS` of `src/lib/modules/types.ts`.
pub(super) const COMMUNITY_PERMISSIONS: [&str; 5] = [
    "vault.read",
    "vault.write",
    "editor.insert",
    "ai.chat",
    "dictation",
];

const MAX_DECLARED_PERMISSIONS: usize = 64;
const MAX_PERMISSION_LENGTH: usize = 64;

/// The declared permissions this version knows, once each and in a stable order. An unknown name is
/// left out, not refused: a plugin may name a permission of a newer Amby and work without it here.
pub(super) fn community_permissions(
    declared: &[String],
) -> Result<Vec<String>, PluginPackageError> {
    if declared.len() > MAX_DECLARED_PERMISSIONS
        || declared
            .iter()
            .any(|name| name.is_empty() || name.len() > MAX_PERMISSION_LENGTH)
    {
        return Err(PluginPackageError::new(
            "INVALID_PACKAGE",
            "The permissions list is too long or has an invalid name",
        ));
    }
    Ok(COMMUNITY_PERMISSIONS
        .iter()
        .filter(|known| declared.iter().any(|name| name == *known))
        .map(|known| known.to_string())
        .collect())
}

/// Permissions of the active installed version. Anything unreadable counts as none, so the person is
/// asked again instead of a right being assumed.
fn installed_permissions(root: &Path, module_id: &str) -> Vec<String> {
    let read = || {
        let version = existing_active_version(root, module_id)?;
        let path = crate::paths::confine_rel_no_symlinks(
            root,
            &format!("{module_id}/{version}/manifest.json"),
        )
        .ok()?;
        let manifest: ModuleManifest =
            serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
        Some(manifest.permissions)
    };
    read().unwrap_or_default()
}

/// Refuses a third-party package that asks for more than its installed version has and the person
/// has just approved. The error names what is missing.
pub(super) fn require_approved_permissions(
    root: &Path,
    prepared: &PreparedPluginPackage,
    approved: &[String],
) -> Result<(), PluginPackageError> {
    if prepared.trust != "community" {
        return Ok(());
    }
    let installed = installed_permissions(root, &prepared.manifest.id);
    let missing: Vec<String> = prepared
        .manifest
        .permissions
        .iter()
        .filter(|name| !installed.contains(name) && !approved.contains(name))
        .cloned()
        .collect();
    if missing.is_empty() {
        return Ok(());
    }
    Err(PluginPackageError {
        permissions: missing,
        plugin_name: Some(prepared.manifest.name.clone()),
        ..PluginPackageError::new(
            "PERMISSIONS_NOT_APPROVED",
            "The plugin asks for permissions that were not approved",
        )
    })
}
