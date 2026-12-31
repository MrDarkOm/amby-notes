//! Workspace module catalog, compatibility reader and atomic own-preset updates.

use std::collections::BTreeSet;
use std::fs::File;
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::note_templates::NOTE_MODULES_REVISION;

const WORKSPACE: &str = ".amby/workspace.json";
const MAX_BYTES: u64 = 8 * 1024 * 1024;
const UNAVAILABLE: &str = "moduleSettingsUnavailable";
const CONFLICT: &str = "mutationConflict";
const MIGRATION_REQUIRED: &str = "presetMigrationRequired";
const SUPERNOTES_REVISION: &str = "2026-11-21";

#[derive(Deserialize)]
pub struct ModuleText {
    pub name: String,
    pub description: String,
}

#[derive(Deserialize)]
pub struct CatalogEntry {
    pub id: String,
    pub requires: Vec<String>,
    en: ModuleText,
    ru: ModuleText,
}

impl CatalogEntry {
    pub fn short_id(&self) -> &str {
        short_id(&self.id)
    }

    pub fn text(&self, russian: bool) -> &ModuleText {
        if russian {
            &self.ru
        } else {
            &self.en
        }
    }
}

pub static CATALOG: LazyLock<Vec<CatalogEntry>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("module-catalog.json")).expect("built-in module catalog")
});

pub fn find_module(input: &str) -> Option<&'static CatalogEntry> {
    let input = input.to_lowercase();
    CATALOG.iter().find(|entry| {
        input == entry.id
            || input == entry.short_id()
            || input == entry.en.name.to_lowercase()
            || input == entry.ru.name.to_lowercase()
    })
}

fn short_id(id: &str) -> &str {
    id.strip_prefix("amby.").unwrap_or(id)
}

fn canonical_id(id: &str) -> &str {
    CATALOG
        .iter()
        .find(|entry| entry.short_id() == id)
        .map_or(id, |entry| &entry.id)
}

#[derive(Clone, Copy)]
pub enum Module {
    Databases,
    Creative,
    Templates,
    Supernotes,
    Daily,
    Browser,
}

pub struct Modules(BTreeSet<String>);

fn workspace_path(root: &Path) -> Result<PathBuf, &'static str> {
    crate::durable::guarded_path(root, WORKSPACE, "workspace modules").map_err(|_| UNAVAILABLE)
}

fn read_bytes(path: &Path) -> Result<Option<Vec<u8>>, &'static str> {
    match std::fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() => {}
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        _ => return Err(UNAVAILABLE),
    }
    let file = File::open(path).map_err(|_| UNAVAILABLE)?;
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| UNAVAILABLE)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(UNAVAILABLE);
    }
    Ok(Some(bytes))
}

fn parse_workspace(bytes: &[u8]) -> Result<Value, &'static str> {
    let workspace: Value =
        serde_json::from_slice(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes))
            .map_err(|_| UNAVAILABLE)?;
    if !workspace.is_object() {
        return Err(UNAVAILABLE);
    }
    Ok(workspace)
}

/// `.amby/workspace.json` as JSON, or `None` when the vault has none yet.
pub fn read_workspace(root: &Path) -> Result<Option<Value>, &'static str> {
    read_bytes(&workspace_path(root)?)?
        .as_deref()
        .map(parse_workspace)
        .transpose()
}

fn minimal(workspace: &Value) -> bool {
    matches!(
        workspace["layout"]["activePresetId"].as_str(),
        Some("minimal" | "simple")
    ) || workspace["profile"]["id"] == "minimal"
}

fn migrated(workspace: &Value) -> bool {
    workspace["presetMigrationVersion"]
        .as_f64()
        .is_some_and(|version| version >= 1.0)
}

fn string_ids(value: &Value) -> Result<Vec<String>, &'static str> {
    value
        .as_array()
        .ok_or(UNAVAILABLE)?
        .iter()
        .map(|id| {
            id.as_str()
                .map(|id| canonical_id(id).to_owned())
                .ok_or(UNAVAILABLE)
        })
        .collect()
}

const STANDARD: &[&str] = &[
    "amby.tags",
    "amby.favorites",
    "amby.databases",
    "amby.history",
    "amby.links",
    "amby.graph",
    "amby.ai",
    "amby.templates",
    "amby.supernotes",
];

impl Modules {
    pub fn read(root: &Path) -> Result<Self, &'static str> {
        Self::from_workspace(&read_workspace(root)?.unwrap_or(Value::Null))
    }

    fn from_workspace(workspace: &Value) -> Result<Self, &'static str> {
        let ids = if let Some(modules) = workspace.get("enabledModules") {
            let mut ids = string_ids(modules)?;
            if !migrated(workspace) {
                let profile = workspace["profile"]["id"].as_str();
                let revision = workspace["profile"]["catalogRevision"].as_str();
                let predates = |introduced| revision.is_none_or(|value| value < introduced);
                if !minimal(workspace) && predates(NOTE_MODULES_REVISION) {
                    ids.push("amby.templates".into());
                }
                if profile.is_none_or(|id| id != "minimal" && predates(SUPERNOTES_REVISION)) {
                    ids.push("amby.supernotes".into());
                }
            }
            ids
        } else if migrated(workspace) {
            return Err(UNAVAILABLE);
        } else if minimal(workspace) {
            vec!["amby.supernotes".into()]
        } else {
            STANDARD.iter().map(|id| (*id).into()).collect()
        };
        Ok(Self(ids.into_iter().collect()))
    }

    fn enabled(&self, id: &str) -> bool {
        self.0.contains(id)
            && CATALOG
                .iter()
                .find(|entry| entry.id == id)
                .is_none_or(|entry| entry.requires.iter().all(|required| self.enabled(required)))
    }

    pub fn includes(&self, module: Module) -> bool {
        self.enabled(match module {
            Module::Databases => "amby.databases",
            Module::Creative => "amby.creative",
            Module::Templates => "amby.templates",
            Module::Supernotes => "amby.supernotes",
            Module::Daily => "amby.daily",
            Module::Browser => "amby.browser",
        })
    }

    pub fn require(root: &Path, module: Module) -> Result<(), &'static str> {
        if Self::read(root)?.includes(module) {
            Ok(())
        } else {
            Err("moduleDisabled")
        }
    }

    pub fn list(&self) -> Value {
        let modules: Vec<_> = CATALOG.iter().map(|entry| {
            let required_by: Vec<_> = CATALOG.iter().filter(|other| other.requires.contains(&entry.id))
                .map(|other| &other.id).collect();
            json!({
                "id": entry.id, "name": entry.en.name, "description": entry.en.description,
                "enabled": self.enabled(&entry.id), "requires": entry.requires, "requiredBy": required_by,
            })
        }).collect();
        json!({ "modules": modules })
    }

    pub fn plan(&self, change: &Change) -> Result<Plan, &'static str> {
        let mut plan = Plan {
            dry_run: change.dry_run,
            ..Plan::default()
        };
        let mut off = BTreeSet::new();
        for id in &change.disable {
            let entry = exact_module(id)?;
            disable(entry, self, change, &mut off, &mut plan);
        }
        if !plan.dependents.is_empty() {
            plan.disabled.clear();
            return Ok(plan);
        }
        let mut on = BTreeSet::new();
        for id in &change.enable {
            enable(exact_module(id)?, self, &mut on, &mut plan.enabled);
        }
        if !on.is_disjoint(&off) {
            return Err("invalidArguments");
        }
        Ok(plan)
    }

    pub fn apply_preview(&mut self, plan: &Plan) {
        for id in &plan.disabled {
            self.0.remove(id);
        }
        self.0.extend(plan.enabled.iter().cloned());
    }

    /// The stored switch can be on even when its dependency is missing.
    pub fn selected(&self, id: &str) -> bool {
        self.0.contains(id)
    }
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Change {
    pub enable: Vec<String>,
    pub disable: Vec<String>,
    pub with_dependents: bool,
    pub dry_run: bool,
    /// The interactive editor confirms one exact workspace revision.
    pub expected_revision: Option<String>,
}

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub enabled: Vec<String>,
    pub disabled: Vec<String>,
    pub dependents: Vec<String>,
    pub dry_run: bool,
}

impl Plan {
    pub fn changed(&self) -> bool {
        !self.enabled.is_empty() || !self.disabled.is_empty()
    }
}

pub struct Snapshot {
    path: PathBuf,
    bytes: Option<Vec<u8>>,
    workspace: Value,
}

impl Snapshot {
    pub fn read(root: &Path) -> Result<Self, &'static str> {
        let path = workspace_path(root)?;
        let bytes = read_bytes(&path)?;
        let workspace = bytes
            .as_deref()
            .map(parse_workspace)
            .transpose()?
            .unwrap_or(Value::Null);
        Ok(Self {
            path,
            bytes,
            workspace,
        })
    }

    pub fn revision(&self) -> String {
        match &self.bytes {
            Some(bytes) => format!("{:x}", Sha256::digest(bytes)),
            None => "missing".into(),
        }
    }

    pub fn modules(&self) -> Result<Modules, &'static str> {
        Modules::from_workspace(&self.workspace)
    }

    pub fn plan(&self, change: &Change) -> Result<Plan, &'static str> {
        if change
            .expected_revision
            .as_ref()
            .is_some_and(|expected| expected != &self.revision())
        {
            return Err(CONFLICT);
        }
        self.modules()?.plan(change)
    }

    pub fn apply(mut self, change: &Change) -> Result<Plan, &'static str> {
        if !migrated(&self.workspace) {
            return Err(MIGRATION_REQUIRED);
        }
        if self.workspace["presetMigrationVersion"].as_f64() != Some(1.0) {
            return Err(UNAVAILABLE);
        }
        let plan = self.plan(change)?;
        if !plan.changed() {
            return Ok(plan);
        }

        let mut ids = string_ids(&self.workspace["enabledModules"])?;
        ids.retain(|id| !plan.disabled.contains(id));
        ids.extend(plan.enabled.iter().cloned());
        let preset_id = self.workspace["layout"]["activePresetId"]
            .as_str()
            .ok_or(UNAVAILABLE)?
            .to_owned();
        let presets = self.workspace["customPresets"]
            .as_array_mut()
            .ok_or(UNAVAILABLE)?;
        let preset = presets
            .iter_mut()
            .find(|preset| preset["id"] == preset_id)
            .ok_or(UNAVAILABLE)?;
        if change.dry_run {
            return Ok(plan);
        }
        preset["activeModules"] = json!(ids
            .iter()
            .map(|id| {
                CATALOG
                    .iter()
                    .find(|entry| entry.id == *id)
                    .map_or(id.as_str(), CatalogEntry::short_id)
            })
            .collect::<Vec<_>>());
        self.workspace["layout"]["activeModules"] = json!(ids);
        self.workspace["enabledModules"] = json!(ids);

        let previous = self.bytes.as_deref().ok_or(UNAVAILABLE)?;
        let text = serde_json::to_string_pretty(&self.workspace).map_err(|_| UNAVAILABLE)?;
        let mut output = Vec::new();
        if previous.starts_with(b"\xef\xbb\xbf") {
            output.extend(b"\xef\xbb\xbf");
        }
        let crlf = previous.windows(2).filter(|pair| *pair == b"\r\n").count();
        let lf = previous.iter().filter(|byte| **byte == b'\n').count();
        if crlf > lf / 2 {
            output.extend(text.replace('\n', "\r\n").bytes());
        } else {
            output.extend(text.bytes());
        }
        if previous.ends_with(b"\n") {
            output.extend(if crlf > lf / 2 {
                b"\r\n".as_slice()
            } else {
                b"\n"
            });
        }
        if output.len() as u64 > MAX_BYTES {
            return Err(UNAVAILABLE);
        }
        publish(&self.path, previous, &output)?;
        Ok(plan)
    }
}

fn exact_module(id: &str) -> Result<&'static CatalogEntry, &'static str> {
    CATALOG
        .iter()
        .find(|entry| entry.id == id)
        .ok_or("unknownModule")
}

fn enable(
    entry: &CatalogEntry,
    modules: &Modules,
    seen: &mut BTreeSet<String>,
    enabled: &mut Vec<String>,
) {
    if !seen.insert(entry.id.clone()) {
        return;
    }
    for required in &entry.requires {
        if let Ok(required) = exact_module(required) {
            enable(required, modules, seen, enabled);
        }
    }
    if !modules.selected(&entry.id) {
        enabled.push(entry.id.clone());
    }
}

fn disable(
    entry: &CatalogEntry,
    modules: &Modules,
    change: &Change,
    seen: &mut BTreeSet<String>,
    plan: &mut Plan,
) {
    if !seen.insert(entry.id.clone()) {
        return;
    }
    for dependent in CATALOG
        .iter()
        .filter(|other| modules.selected(&other.id) && other.requires.contains(&entry.id))
    {
        if change.with_dependents || change.disable.contains(&dependent.id) {
            disable(dependent, modules, change, seen, plan);
        } else if !plan.dependents.contains(&dependent.id) {
            plan.dependents.push(dependent.id.clone());
        }
    }
    if modules.selected(&entry.id) {
        plan.disabled.push(entry.id.clone());
    }
}

/// Called under the vault lease (CLI) or the mutation gate (desktop). The last read also
/// detects uncoordinated external edits while the replacement was being prepared.
pub fn compare_write_workspace(
    root: &Path,
    expected: Option<&str>,
    contents: &str,
) -> Result<bool, &'static str> {
    let path = workspace_path(root)?;
    if contents.len() as u64 > MAX_BYTES {
        return Err(UNAVAILABLE);
    }
    parse_workspace(contents.as_bytes())?;
    if let Some(expected) = expected {
        match publish(&path, expected.as_bytes(), contents.as_bytes()) {
            Ok(()) => Ok(true),
            Err(CONFLICT) => Ok(false),
            Err(code) => Err(code),
        }
    } else if read_bytes(&path)?.is_some() {
        Ok(false)
    } else {
        match crate::atomic_fs::atomic_write_new(&path, contents) {
            Ok(()) => Ok(true),
            Err(_) if read_bytes(&path)?.is_some() => Ok(false),
            Err(_) => Err(UNAVAILABLE),
        }
    }
}

fn publish(path: &Path, expected: &[u8], output: &[u8]) -> Result<(), &'static str> {
    crate::atomic_fs::atomic_write_bytes_checked(path, output, || {
        if read_bytes(path).ok().flatten().as_deref() == Some(expected) {
            Ok(())
        } else {
            Err(crate::file_error::FileError::failed(CONFLICT))
        }
    })
    .map_err(|error| {
        if error.message == CONFLICT {
            CONFLICT
        } else {
            UNAVAILABLE
        }
    })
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
                "enabledModules": ["amby.tags", "amby.favorites", "amby.databases", "amby.history", "amby.links", "amby.graph", "amby.ai", "amby.templates", "amby.supernotes"]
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
    fn reads_profile_snapshots_with_or_without_the_legacy_signature() {
        let mut workspace = json!({
            "profile": {
                "id": "standard",
                "catalogRevision": "2026-11-19",
                "snapshot": {
                    "version": "1.0.0",
                    "catalogRevision": "2026-11-19",
                    "appliedAt": "2026-11-19T00:00:00.000Z",
                    "modules": ["amby.databases"]
                }
            },
            "enabledModules": ["databases"]
        });
        let unsigned = vault_with(&workspace.to_string());
        workspace["profile"]["snapshot"]["signature"] = json!({
            "keyId": "amby-official-2026-11",
            "sig": "ed25519:6c9bf88d5e87a2d9c0e2a3456789abcdef0123456789abcdef0123456789abcdef"
        });
        let legacy = vault_with(&workspace.to_string());
        let unsigned_modules = Modules::read(&unsigned.0).unwrap();
        let legacy_modules = Modules::read(&legacy.0).unwrap();
        assert_eq!(legacy_modules.0, unsigned_modules.0);
        assert!(legacy_modules.includes(Module::Databases));
        assert!(legacy_modules.includes(Module::Templates));
        assert!(legacy_modules.includes(Module::Supernotes));
        assert!(!legacy_modules.includes(Module::Creative));
        assert_eq!(read_workspace(&legacy.0).unwrap(), Some(workspace));
    }

    #[test]
    fn legacy_reader_keeps_the_catalog_revision_and_minimal_rules() {
        let old = vault_with(
            r#"{"profile":{"id":"standard","catalogRevision":"2026-11-19"},"enabledModules":["databases","creative"]}"#,
        );
        let modules = Modules::read(&old.0).unwrap();
        assert!(modules.includes(Module::Templates));
        assert!(modules.includes(Module::Supernotes));
        assert!(modules.includes(Module::Creative));
        assert!(!modules.includes(Module::Daily));
        let current = vault_with(
            r#"{"profile":{"id":"standard","catalogRevision":"2026-11-21"},"enabledModules":["creative"]}"#,
        );
        let modules = Modules::read(&current.0).unwrap();
        assert!(!modules.includes(Module::Creative));
        assert!(!modules.includes(Module::Templates));
        assert!(!modules.includes(Module::Supernotes));
        let minimal = vault_with(r#"{"profile":{"id":"minimal"},"enabledModules":[]}"#);
        assert!(Modules::read(&minimal.0).unwrap().0.is_empty());
    }

    #[test]
    fn plans_dependencies_and_changes_only_the_active_presets_switches() {
        let workspace = "\u{feff}{\r\n  \"presetMigrationVersion\": 1,\r\n  \"enabledModules\": [\"other.module\"],\r\n  \"layout\": {\"activePresetId\": \"mine\", \"keep\": 42},\r\n  \"customPresets\": [{\"id\": \"mine\", \"activeModules\": [\"other.module\"], \"keep\": true}, {\"id\": \"backup\", \"activeModules\": [\"tags\"]}]\r\n}\r\n";
        let vault = vault_with(workspace);
        let change = Change {
            enable: vec!["amby.creative".into()],
            ..Change::default()
        };
        let snapshot = Snapshot::read(&vault.0).unwrap();
        assert_eq!(
            snapshot.plan(&change).unwrap().enabled,
            ["amby.databases", "amby.creative"]
        );
        assert_eq!(fs::read_to_string(&snapshot.path).unwrap(), workspace);
        snapshot.apply(&change).unwrap();
        let snapshot = Snapshot::read(&vault.0).unwrap();
        assert_eq!(
            snapshot.workspace["customPresets"][0]["activeModules"],
            json!(["other.module", "databases", "creative"])
        );
        assert_eq!(snapshot.workspace["customPresets"][0]["keep"], true);
        assert_eq!(
            snapshot.workspace["customPresets"][1]["activeModules"],
            json!(["tags"])
        );
        assert_eq!(snapshot.workspace["layout"]["keep"], 42);
        let text = fs::read_to_string(&snapshot.path).unwrap();
        assert!(text.starts_with('\u{feff}'));
        assert!(text.ends_with("\r\n"));
        assert!(!text.replace("\r\n", "").contains('\n'));

        let mut change = Change {
            disable: vec!["amby.databases".into()],
            ..Change::default()
        };
        assert_eq!(
            snapshot.plan(&change).unwrap().dependents,
            ["amby.creative"]
        );
        change.with_dependents = true;
        assert_eq!(
            snapshot.apply(&change).unwrap().disabled,
            ["amby.creative", "amby.databases"]
        );
        assert_eq!(
            Modules::read(&vault.0).unwrap().0,
            BTreeSet::from(["other.module".into()])
        );
    }

    #[test]
    fn a_replacement_between_read_and_publish_is_preserved() {
        let vault = vault_with(
            r#"{"presetMigrationVersion":1,"enabledModules":[],"layout":{"activePresetId":"mine"},"customPresets":[{"id":"mine"}]}"#,
        );
        let snapshot = Snapshot::read(&vault.0).unwrap();
        let external = b"{ \"presetMigrationVersion\": 1, \"enabledModules\": [], \"layout\": { \"activePresetId\": \"mine\" }, \"customPresets\": [{\"id\":\"mine\"}] }";
        fs::write(&snapshot.path, external).unwrap();
        let change = Change {
            enable: vec!["amby.daily".into()],
            ..Change::default()
        };
        assert_eq!(snapshot.apply(&change).unwrap_err(), CONFLICT);
        assert_eq!(fs::read(vault.0.join(WORKSPACE)).unwrap(), external);
    }

    #[test]
    fn migrated_vault_without_enabled_modules_is_rejected() {
        let broken = vault_with(r#"{"schemaVersion": 1, "presetMigrationVersion": 1}"#);
        assert_eq!(
            Modules::read(&broken.0).err(),
            Some("moduleSettingsUnavailable")
        );
    }

    #[test]
    fn browser_module_is_opt_in_in_catalog_and_required_when_enabled() {
        assert!(find_module("amby.browser").is_some());
        assert!(find_module("browser").is_some());

        let default_vault = vault_with(r#"{"schemaVersion": 1}"#);
        assert!(!Modules::read(&default_vault.0)
            .unwrap()
            .includes(Module::Browser));
        assert_eq!(
            Modules::require(&default_vault.0, Module::Browser),
            Err("moduleDisabled")
        );

        let enabled = vault_with(
            r#"{"schemaVersion": 1, "presetMigrationVersion": 1, "enabledModules": ["amby.browser"]}"#,
        );
        assert!(Modules::read(&enabled.0).unwrap().includes(Module::Browser));
        assert_eq!(Modules::require(&enabled.0, Module::Browser), Ok(()));

        let short_enabled = vault_with(
            r#"{"schemaVersion": 1, "presetMigrationVersion": 1, "enabledModules": ["browser"]}"#,
        );
        assert_eq!(Modules::require(&short_enabled.0, Module::Browser), Ok(()));
    }
}
