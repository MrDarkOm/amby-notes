use super::*;

pub(crate) fn parse_development_manifest(json: &str) -> Result<ModuleManifest, PluginPackageError> {
    let raw: LooseAmbyPkgManifest = serde_json::from_str(json.trim_start_matches('\u{feff}'))
        .map_err(|error| PluginPackageError::new("INVALID_PACKAGE", error.to_string()))?;
    if raw.format_version != 1 || raw.kind.as_deref() != Some("community") {
        return Err(PluginPackageError::new(
            "INVALID_PACKAGE",
            "Expected a version 1 community manifest",
        ));
    }
    let dependencies = raw.dependencies.clone();
    let mut manifest = normalize_community_manifest(raw, env!("CARGO_PKG_VERSION"))?;
    manifest.dependencies = dependencies;
    manifest
        .checksums
        .insert(manifest.entry.clone(), String::new());
    if let Some(style) = &manifest.style {
        manifest.checksums.insert(style.clone(), String::new());
    }
    validate_manifest_fields(&manifest)
        .map_err(|error| PluginPackageError::new("INVALID_PACKAGE", error))?;
    Ok(manifest)
}
