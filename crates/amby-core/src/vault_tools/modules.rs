//! The persisted workspace switches for the domain tools. Match the Standard
//! defaults in the renderer's workspace module configuration.

use std::fs::File;
use std::io::{ErrorKind, Read};
use std::path::Path;

use serde_json::Value;

use crate::note_templates::NOTE_MODULES_REVISION;

const SUPERNOTES_REVISION: &str = "2026-11-21";

#[derive(Clone, Copy)]
pub enum Module {
    Databases,
    Creative,
    Templates,
    Supernotes,
    Daily,
}

#[derive(Clone, Copy)]
pub struct Modules {
    databases: bool,
    creative: bool,
    templates: bool,
    supernotes: bool,
    daily: bool,
}

/// `.amby/workspace.json` as JSON, or `None` when the vault has none yet.
pub fn read_workspace(root: &Path) -> Result<Option<Value>, &'static str> {
    const LIMIT: u64 = 8 * 1024 * 1024;
    let path = crate::durable::guarded_path(root, ".amby/workspace.json", "workspace modules")
        .map_err(|_| "moduleSettingsUnavailable")?;
    match std::fs::symlink_metadata(&path) {
        Ok(meta) if meta.is_file() => {}
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        _ => return Err("moduleSettingsUnavailable"),
    }
    let file = File::open(path).map_err(|_| "moduleSettingsUnavailable")?;
    let mut bytes = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "moduleSettingsUnavailable")?;
    if bytes.len() as u64 > LIMIT {
        return Err("moduleSettingsUnavailable");
    }
    let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&bytes);
    let workspace: Value =
        serde_json::from_slice(bytes).map_err(|_| "moduleSettingsUnavailable")?;
    if !workspace.is_object() {
        return Err("moduleSettingsUnavailable");
    }
    Ok(Some(workspace))
}

fn minimal(workspace: &Value) -> bool {
    matches!(
        workspace["layout"]["activePresetId"].as_str(),
        Some("minimal" | "simple")
    ) || workspace["profile"]["id"] == "minimal"
}

fn has_preset_migration_v1(workspace: &Value) -> bool {
    workspace
        .get("presetMigrationVersion")
        .and_then(Value::as_u64)
        .is_some_and(|version| version >= 1)
}

impl Modules {
    pub fn read(root: &Path) -> Result<Self, &'static str> {
        let Some(workspace) = read_workspace(root)? else {
            return Ok(Self::standard());
        };
        let migrated = has_preset_migration_v1(&workspace);
        if let Some(modules) = workspace.get("enabledModules") {
            let modules = modules.as_array().ok_or("moduleSettingsUnavailable")?;
            if !modules.iter().all(Value::is_string) {
                return Err("moduleSettingsUnavailable");
            }
            let has = |short: &str| {
                modules.iter().any(|id| {
                    id.as_str()
                        .is_some_and(|id| id == short || id.strip_prefix("amby.") == Some(short))
                })
            };
            if migrated {
                // Vaults on the own-preset schema always persist the exact enabled module list;
                // never inject legacy defaults back into Minimal, Writer, or user-edited presets.
                return Ok(Self {
                    databases: has("databases"),
                    creative: has("creative"),
                    templates: has("templates"),
                    supernotes: has("supernotes"),
                    daily: has("daily"),
                });
            }
            // A list saved before Templates existed gets it, as the renderer does when it reads
            // the file (`readWorkspaceModuleConfig`); a current one is as written. Daily notes
            // are opt-in: only a list that names them has them.
            let predates = |introduced| {
                !minimal(&workspace)
                    && workspace["profile"]["catalogRevision"]
                        .as_str()
                        .is_none_or(|revision| revision < introduced)
            };
            return Ok(Self {
                databases: has("databases"),
                creative: has("creative"),
                templates: predates(NOTE_MODULES_REVISION) || has("templates"),
                supernotes: workspace["profile"]["id"].as_str().is_none_or(|profile| {
                    has("supernotes")
                        || (profile != "minimal"
                            && workspace["profile"]["catalogRevision"]
                                .as_str()
                                .is_none_or(|revision| revision < SUPERNOTES_REVISION))
                }),
                daily: has("daily"),
            });
        }
        if migrated {
            return Err("moduleSettingsUnavailable");
        }
        Ok(if minimal(&workspace) {
            Self {
                databases: false,
                creative: false,
                templates: false,
                supernotes: true,
                daily: false,
            }
        } else {
            Self::standard()
        })
    }

    fn standard() -> Self {
        Self {
            databases: true,
            creative: false,
            templates: true,
            supernotes: true,
            daily: false,
        }
    }

    pub fn includes(self, module: Module) -> bool {
        match module {
            Module::Databases => self.databases,
            Module::Creative => self.databases && self.creative,
            Module::Templates => self.templates,
            Module::Supernotes => self.supernotes,
            Module::Daily => self.daily,
        }
    }

    pub fn require(root: &Path, module: Module) -> Result<(), &'static str> {
        if Self::read(root)?.includes(module) {
            Ok(())
        } else {
            Err("moduleDisabled")
        }
    }
}

/// With Supernotes off a file row stands for that file alone, even when it is a bundle's main
/// document: removing, archiving, renaming or moving it must not reach into the folder (the
/// folder row is the explicit way to act on the group). `true` for such a bundle file.
pub fn is_loose_bundle_file(root: &Path, path: &Path) -> Result<bool, &'static str> {
    Ok(path.is_file()
        && crate::bundle::resolve_item_root(root, path) != path
        && !Modules::read(root)?.includes(Module::Supernotes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    struct TempVault(PathBuf);

    impl Drop for TempVault {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn vault_with(workspace_json: &str) -> TempVault {
        let dir =
            std::env::temp_dir().join(format!("amby-modules-test-{}", ulid::Ulid::generate()));
        fs::create_dir_all(dir.join(".amby")).unwrap();
        let canonical = dir.canonicalize().unwrap();
        fs::write(canonical.join(".amby/workspace.json"), workspace_json).unwrap();
        TempVault(canonical)
    }

    #[test]
    fn reads_migrated_writer_minimal_and_standard_own_preset_vaults() {
        let writer = vault_with(
            r#"{
                "schemaVersion": 1,
                "presetMigrationVersion": 1,
                "profile": { "id": "custom", "catalogRevision": "2026-11-21" },
                "layout": { "activePresetId": "custom-1" },
                "customPresets": [{ "id": "custom-1", "label": "My preset", "activeModules": ["creative", "databases", "templates", "history", "tags", "links", "favorites"] }],
                "enabledModules": ["amby.creative", "amby.databases", "amby.templates", "amby.history", "amby.tags", "amby.links", "amby.favorites"]
            }"#,
        );
        let m = Modules::read(&writer.0).unwrap();
        assert!(m.includes(Module::Databases));
        assert!(m.includes(Module::Creative));
        assert!(m.includes(Module::Templates));
        assert!(!m.includes(Module::Supernotes));
        assert!(!m.includes(Module::Daily));

        let minimal = vault_with(
            r#"{
                "schemaVersion": 1,
                "presetMigrationVersion": 1,
                "layout": { "activePresetId": "custom-2" },
                "enabledModules": []
            }"#,
        );
        let m = Modules::read(&minimal.0).unwrap();
        assert!(!m.includes(Module::Databases));
        assert!(!m.includes(Module::Creative));
        assert!(!m.includes(Module::Templates));
        assert!(!m.includes(Module::Supernotes));
        assert!(!m.includes(Module::Daily));

        let standard = vault_with(
            r#"{
                "schemaVersion": 1,
                "presetMigrationVersion": 1,
                "profile": { "id": "standard", "catalogRevision": "2026-11-21" },
                "layout": { "activePresetId": "custom-3" },
                "enabledModules": ["amby.tags", "amby.favorites", "amby.databases", "amby.history", "amby.links", "amby.graph", "amby.ai", "amby.excalidraw", "amby.templates", "amby.supernotes"]
            }"#,
        );
        let m = Modules::read(&standard.0).unwrap();
        assert!(m.includes(Module::Databases));
        assert!(!m.includes(Module::Creative));
        assert!(m.includes(Module::Templates));
        assert!(m.includes(Module::Supernotes));
        assert!(!m.includes(Module::Daily));
    }

    #[test]
    fn migrated_vault_without_enabled_modules_is_rejected() {
        let broken = vault_with(r#"{"schemaVersion": 1, "presetMigrationVersion": 1}"#);
        assert_eq!(
            Modules::read(&broken.0).err(),
            Some("moduleSettingsUnavailable")
        );
    }
}
