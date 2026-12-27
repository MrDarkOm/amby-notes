//! Explicit, backed-up conversion to the single-manifest database layout.
//! Scanning is read-only. Only the notification's action invokes `upgrade`.
use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use walkdir::WalkDir;

use super::discovery::{discover_databases, discover_vault, manifest_path_for_container};
use super::failure::{FailureReason, Refusal};
use super::format::{parse_manifest, parse_template, parse_view, raw_revision, MAX_JSON_BYTES};
use crate::atomic_fs::{self, ReplaceError};
use crate::{frontmatter, paths};

const JOURNALS: &str = ".amby/migrations/database-layout-v2";

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LayoutStatus {
    pub pending_databases: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct FileBackup {
    source: String,
    revision: String,
    destination: Option<String>,
    destination_existed: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Journal {
    version: u32,
    status: String,
    container: String,
    updated_revision: String,
    files: Vec<FileBackup>,
}

struct Plan {
    journal: Journal,
    originals: Vec<Option<Vec<u8>>>,
    updated: Vec<u8>,
}

fn relative(vault: &Path, path: &Path) -> Result<String, Refusal> {
    path.strip_prefix(vault)
        .map(|path| path.to_string_lossy().replace('\\', "/"))
        .map_err(|_| {
            Refusal::new(
                FailureReason::Failed,
                "Database layout path is outside the vault",
            )
        })
}

fn checked(vault: &Path, relative: &str) -> Result<PathBuf, Refusal> {
    let rel = Path::new(relative);
    if relative.is_empty()
        || rel.is_absolute()
        || rel
            .components()
            .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err(Refusal::new(
            FailureReason::Failed,
            "Unsafe database layout path",
        ));
    }
    let mut path = vault.to_path_buf();
    for part in rel.components() {
        path.push(part);
        if fs::symlink_metadata(&path).is_ok_and(|meta| meta.file_type().is_symlink()) {
            return Err(Refusal::new(
                FailureReason::Failed,
                "Database layout cannot traverse a symbolic link",
            ));
        }
    }
    paths::confine(vault, &path).map_err(Refusal::storage)
}

pub fn scan(vault: &Path) -> Result<LayoutStatus, Refusal> {
    let mut pending = 0;
    for database in discover_databases(vault)? {
        let parsed = parse_manifest(&fs::read(&database.manifest_path).map_err(Refusal::io)?)?;
        if parsed.value.format_version == 1 {
            pending += 1;
        }
    }
    let journals = checked(vault, JOURNALS)?;
    if journals.exists() {
        for entry in fs::read_dir(&journals).map_err(Refusal::io)? {
            let path = entry.map_err(Refusal::io)?.path().join("plan.json");
            let path = checked(vault, &relative(vault, &path)?)?;
            if !path.exists() {
                continue;
            }
            let journal: Journal = serde_json::from_slice(&fs::read(path).map_err(Refusal::io)?)?;
            if journal.version != 1 {
                return Err(Refusal::new(
                    FailureReason::InvalidConfig,
                    "Unsupported database layout journal",
                ));
            }
            if journal.status == "inProgress" {
                pending += 1;
            }
        }
    }
    Ok(LayoutStatus {
        pending_databases: pending,
    })
}

fn regular_files(root: &Path) -> Result<Vec<PathBuf>, Refusal> {
    if !root.exists() {
        return Ok(Vec::new());
    }
    let mut files = Vec::new();
    for entry in WalkDir::new(root).follow_links(false) {
        let entry = entry.map_err(|error| Refusal::storage(error.to_string()))?;
        if entry.file_type().is_symlink() {
            return Err(Refusal::new(
                FailureReason::Failed,
                "Legacy database files contain a symbolic link",
            ));
        }
        if crate::vault::scan::is_companion_file(entry.path()) {
            continue;
        }
        if entry.file_type().is_file() {
            files.push(entry.into_path());
        } else if !entry.file_type().is_dir() {
            return Err(Refusal::new(
                FailureReason::InvalidConfig,
                "Legacy database files contain an unsupported entry",
            ));
        }
    }
    files.sort();
    Ok(files)
}

// Unknown fields may contain decimals outside serde_json's exact numeric range. Refuse
// conversion instead of rounding such a value while embedding a legacy document.
fn ensure_lossless_numbers(bytes: &[u8]) -> Result<(), Refusal> {
    let mut index = 0;
    let mut quoted = false;
    while index < bytes.len() {
        match bytes[index] {
            b'\\' if quoted => {
                index += 2;
                continue;
            }
            b'"' => quoted = !quoted,
            b'-' | b'0'..=b'9' if !quoted => {
                let start = index;
                while index < bytes.len()
                    && matches!(bytes[index], b'0'..=b'9' | b'-' | b'+' | b'.' | b'e' | b'E')
                {
                    index += 1;
                }
                let raw = std::str::from_utf8(&bytes[start..index])?;
                let number: serde_json::Number = serde_json::from_str(raw)?;
                let original = super::validation::canonical_decimal(raw).map_err(|_| {
                    Refusal::new(
                        FailureReason::InvalidConfig,
                        "Unsupported numeric precision in database configuration",
                    )
                })?;
                let encoded =
                    super::validation::canonical_decimal(&number.to_string()).map_err(|_| {
                        Refusal::new(
                            FailureReason::InvalidConfig,
                            "Unsupported numeric precision in database configuration",
                        )
                    })?;
                if original != encoded {
                    return Err(Refusal::new(
                        FailureReason::InvalidConfig,
                        "Conversion would round an unknown numeric field",
                    ));
                }
                continue;
            }
            _ => {}
        }
        index += 1;
    }
    Ok(())
}

fn plan(vault: &Path, container: &Path) -> Result<Plan, Refusal> {
    let source = manifest_path_for_container(container);
    let source = checked(vault, &relative(vault, &source)?)?;
    let original = fs::read(&source).map_err(Refusal::io)?;
    ensure_lossless_numbers(&original)?;
    let parsed = parse_manifest(&original)?;
    if !parsed.is_writable() || parsed.value.format_version != 1 {
        return Err(Refusal::new(
            FailureReason::Failed,
            "Database layout is not eligible for conversion",
        ));
    }
    if !regular_files(&container.join(".ambd/records"))?.is_empty() {
        return Err(Refusal::new(
            FailureReason::Failed,
            "Legacy record values require a separate reviewed conversion",
        ));
    }
    let destination = container.join(format!(
        "{}.json",
        container
            .file_name()
            .ok_or_else(|| Refusal::new(FailureReason::Failed, "Database container has no name"))?
            .to_string_lossy()
    ));
    for candidate in [
        container.join("ambd.json"),
        container.join(format!(
            "{}.database",
            container
                .file_name()
                .ok_or_else(|| Refusal::new(
                    FailureReason::Failed,
                    "Database container has no name"
                ))?
                .to_string_lossy()
        )),
    ] {
        if candidate != source && candidate.exists() {
            return Err(Refusal::new(
                FailureReason::Failed,
                "Multiple database manifests require review before conversion",
            ));
        }
    }
    if destination != source && destination.exists() {
        return Err(Refusal::new(
            FailureReason::NameTaken,
            "Database manifest destination already exists",
        ));
    }
    let mut value: Value = serde_json::from_slice(&original)?;
    if let Some(path) = value.pointer("/cover/relativePath").and_then(Value::as_str) {
        if let Some(tail) = path.strip_prefix(".ambd/assets/") {
            value["cover"]["relativePath"] = json!(format!("assets/{tail}"));
        }
    }
    let mut templates = parsed.value.templates()?;
    let mut views = parsed.value.views.clone();
    let mut files = vec![FileBackup {
        source: relative(vault, &source)?,
        revision: raw_revision(&original),
        destination: Some(relative(vault, &destination)?),
        destination_existed: destination == source,
    }];
    let mut originals = vec![Some(original)];
    for (directory, template) in [("templates", true), ("views", false)] {
        for path in regular_files(&container.join(".ambd").join(directory))? {
            let path = checked(vault, &relative(vault, &path)?)?;
            let bytes = fs::read(&path).map_err(Refusal::io)?;
            ensure_lossless_numbers(&bytes)?;
            if template {
                let item = parse_template(&bytes)?;
                if !item.is_writable() || item.value.database_id != parsed.value.database_id {
                    return Err(Refusal::new(
                        FailureReason::Failed,
                        "Legacy template cannot be safely converted",
                    ));
                }
                if templates
                    .iter()
                    .any(|old| old.template_id == item.value.template_id)
                {
                    return Err(Refusal::new(
                        FailureReason::Failed,
                        "Duplicate legacy template identity",
                    ));
                }
                templates.push(item.value);
            } else {
                let item = parse_view(&bytes)?;
                if !item.is_writable() || item.value.database_id != parsed.value.database_id {
                    return Err(Refusal::new(
                        FailureReason::Failed,
                        "Legacy view cannot be safely converted",
                    ));
                }
                if views.iter().any(|old| old.view_id == item.value.view_id) {
                    return Err(Refusal::new(
                        FailureReason::Failed,
                        "Duplicate legacy view identity",
                    ));
                }
                views.push(item.value);
            }
            files.push(FileBackup {
                source: relative(vault, &path)?,
                revision: raw_revision(&bytes),
                destination: None,
                destination_existed: false,
            });
            originals.push(Some(bytes));
        }
    }
    for path in regular_files(&container.join(".ambd/assets"))? {
        let path = checked(vault, &relative(vault, &path)?)?;
        if fs::metadata(&path).map_err(Refusal::io)?.len() > crate::bundle::MAX_ATTACHMENT_FILE_SIZE
        {
            return Err(Refusal::new(
                FailureReason::TooLarge,
                "A legacy asset exceeds the supported size limit",
            ));
        }
        let bytes = fs::read(&path).map_err(Refusal::io)?;
        let tail = path
            .strip_prefix(container.join(".ambd/assets"))
            .map_err(|error| Refusal::new(FailureReason::Failed, error.to_string()))?;
        let target = checked(
            vault,
            &relative(vault, &container.join("assets").join(tail))?,
        )?;
        if target.exists() && fs::read(&target).map_err(Refusal::io)? != bytes {
            return Err(Refusal::new(
                FailureReason::Failed,
                "An asset destination contains different bytes",
            ));
        }
        files.push(FileBackup {
            source: relative(vault, &path)?,
            revision: raw_revision(&bytes),
            destination: Some(relative(vault, &target)?),
            destination_existed: target.exists(),
        });
        originals.push(None);
    }
    value["formatVersion"] = json!(2);
    value["views"] = json!(views);
    value["templates"] = json!(templates);
    if !regular_files(&container.join(".ambd/assets"))?.is_empty() {
        if serde_json::to_string(&value)?.contains(".ambd/assets/") {
            return Err(Refusal::new(
                FailureReason::Failed,
                "Custom configuration links to legacy assets require review",
            ));
        }
        for note in discover_vault(vault)?
            .notes
            .iter()
            .filter(|note| note.path.starts_with(container))
        {
            if fs::read_to_string(&note.path)
                .map_err(Refusal::io)?
                .contains(".ambd/assets/")
            {
                return Err(Refusal::new(
                    FailureReason::Failed,
                    "Custom Markdown links to legacy assets require review",
                ));
            }
        }
    }
    let mut updated = serde_json::to_vec_pretty(&value)?;
    updated.push(b'\n');
    if updated.len() > MAX_JSON_BYTES {
        return Err(Refusal::new(
            FailureReason::TooLarge,
            "Combined database configuration exceeds the size limit",
        ));
    }
    let manifest = parse_manifest(&updated)?;
    let validation = super::validation::validate_manifest(&manifest.value);
    if validation.read_only || !validation.errors.is_empty() {
        return Err(Refusal::new(
            FailureReason::InvalidConfig,
            "Combined database configuration is invalid",
        ));
    }
    Ok(Plan {
        journal: Journal {
            version: 1,
            status: "inProgress".to_owned(),
            container: relative(vault, container)?,
            updated_revision: raw_revision(&updated),
            files,
        },
        originals,
        updated,
    })
}

fn save_journal(directory: &Path, journal: &Journal) -> Result<(), Refusal> {
    let bytes = serde_json::to_vec_pretty(journal)?;
    frontmatter::atomic_write_bytes(&directory.join("plan.json"), &bytes).map_err(Refusal::storage)
}

fn read_optional(path: &Path) -> Result<Option<Vec<u8>>, Refusal> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(Refusal::io(error)),
    }
}

fn rollback(vault: &Path, directory: &Path, journal: &mut Journal) -> Result<(), Refusal> {
    // Held from the first comparison to the last write or removal. The upgrade that failed may
    // hold it on this thread already.
    let _text_write = paths::hold_text_write(vault).map_err(Refusal::storage)?;
    let mut manifest_now = None;
    if journal.version != 1 || journal.files.is_empty() {
        return Err(Refusal::new(
            FailureReason::InvalidConfig,
            "Unsupported database layout journal",
        ));
    }
    let container = checked(vault, &journal.container)?;
    // Validate every original and destination before restoring any of them.
    for (index, file) in journal.files.iter().enumerate() {
        let source = checked(vault, &file.source)?;
        if !source.starts_with(&container) {
            return Err(Refusal::new(
                FailureReason::Failed,
                "Layout journal source escapes its container",
            ));
        }
        if index == 0 {
            if source.parent() != Some(container.as_path())
                || !super::discovery::is_manifest_file_candidate(&source)
            {
                return Err(Refusal::new(
                    FailureReason::InvalidValue,
                    "Invalid manifest in layout journal",
                ));
            }
        } else if !["templates", "views", "assets"]
            .iter()
            .any(|name| source.starts_with(container.join(".ambd").join(name)))
        {
            return Err(Refusal::new(
                FailureReason::InvalidValue,
                "Invalid auxiliary source in layout journal",
            ));
        }
        let backup = checked(
            vault,
            &relative(vault, &directory.join(format!("{index}.backup")))?,
        )?;
        let bytes = fs::read(backup).map_err(Refusal::io)?;
        if raw_revision(&bytes) != file.revision {
            return Err(Refusal::new(
                FailureReason::Failed,
                "Database layout backup is damaged",
            ));
        }
        let current = read_optional(&source)?;
        if index == 0 {
            manifest_now.clone_from(&current);
        }
        if current.as_ref().is_some_and(|current| {
            raw_revision(current) != file.revision
                && !(index == 0
                    && file.destination.as_ref() == Some(&file.source)
                    && raw_revision(current) == journal.updated_revision)
        }) {
            return Err(Refusal::new(
                FailureReason::Failed,
                "Database changed after an interrupted conversion",
            ));
        }
        if let Some(destination) = &file.destination {
            let destination = checked(vault, destination)?;
            if !destination.starts_with(&container) {
                return Err(Refusal::new(
                    FailureReason::Failed,
                    "Layout journal destination escapes its container",
                ));
            }
            if (index == 0
                && (destination.parent() != Some(container.as_path())
                    || !super::discovery::is_manifest_file_candidate(&destination)))
                || (index > 0 && !destination.starts_with(container.join("assets")))
            {
                return Err(Refusal::new(
                    FailureReason::InvalidValue,
                    "Invalid destination in layout journal",
                ));
            }
            if destination != source {
                if let Some(current) = read_optional(&destination)? {
                    let expected = if index == 0 {
                        &journal.updated_revision
                    } else {
                        &file.revision
                    };
                    if raw_revision(&current) != *expected {
                        return Err(Refusal::new(
                            FailureReason::Failed,
                            "Database conversion destination was changed",
                        ));
                    }
                }
            }
        }
    }
    for (index, file) in journal.files.iter().enumerate() {
        let source = checked(vault, &file.source)?;
        let backup = checked(
            vault,
            &relative(vault, &directory.join(format!("{index}.backup")))?,
        )?;
        if index > 0 && file.destination.is_some() {
            if !source.exists() {
                frontmatter::atomic_copy_file_new(
                    &backup,
                    &source,
                    crate::bundle::MAX_ATTACHMENT_FILE_SIZE,
                )
                .map_err(|error| {
                    Refusal::storage(format!("Could not restore database asset: {error:?}"))
                })?;
            }
        } else if index == 0 {
            let bytes = fs::read(backup).map_err(Refusal::io)?;
            atomic_fs::write_bytes_over(vault, &source, manifest_now.as_deref(), &bytes).map_err(
                |error| match error {
                    ReplaceError::Changed => Refusal::new(
                        FailureReason::Failed,
                        "Database changed after an interrupted conversion",
                    ),
                    error => Refusal::storage(error),
                },
            )?;
        } else {
            let bytes = fs::read(backup).map_err(Refusal::io)?;
            frontmatter::atomic_write_bytes(&source, &bytes).map_err(Refusal::storage)?;
        }
        if !file.destination_existed {
            if let Some(destination) = &file.destination {
                let destination = checked(vault, destination)?;
                if destination != source && destination.exists() {
                    fs::remove_file(destination).map_err(Refusal::io)?;
                }
            }
        }
    }
    journal.status = "rolledBack".to_owned();
    save_journal(directory, journal)
}

/// Takes back a conversion that stopped before the manifest was written, when somebody else wrote
/// it meanwhile: only the asset copies are ours, and their writer's manifest stays as it is.
fn withdraw(vault: &Path, directory: &Path, journal: &mut Journal) -> Result<(), Refusal> {
    for file in journal.files.iter().skip(1) {
        let Some(destination) = &file.destination else {
            continue;
        };
        let destination = checked(vault, destination)?;
        if !file.destination_existed
            && read_optional(&destination)?.is_some_and(|now| raw_revision(&now) == file.revision)
        {
            fs::remove_file(destination).map_err(Refusal::io)?;
        }
    }
    journal.status = "rolledBack".to_owned();
    save_journal(directory, journal)
}

fn prune_empty_directories(root: &Path) -> Result<(), Refusal> {
    if !root.exists() {
        return Ok(());
    }
    for entry in WalkDir::new(root).follow_links(false).contents_first(true) {
        let entry = entry.map_err(|error| Refusal::storage(error.to_string()))?;
        if !entry.file_type().is_dir() {
            continue;
        }
        match fs::remove_dir(entry.path()) {
            Ok(()) => {}
            // Unrecognised user files remain in their directory; only empty directories go.
            Err(error)
                if matches!(
                    error.kind(),
                    std::io::ErrorKind::DirectoryNotEmpty | std::io::ErrorKind::NotFound
                ) => {}
            Err(error) => return Err(Refusal::io(error)),
        }
    }
    Ok(())
}

pub fn upgrade(vault: &Path) -> Result<LayoutStatus, Refusal> {
    super::recovery_scope::ensure_all_databases_writable(vault)?;
    let root = checked(vault, JOURNALS)?;
    if root.exists() {
        for entry in fs::read_dir(&root).map_err(Refusal::io)? {
            let directory = entry.map_err(Refusal::io)?.path();
            let journal_path = checked(vault, &relative(vault, &directory.join("plan.json"))?)?;
            if !journal_path.exists() {
                continue;
            }
            let mut journal: Journal =
                serde_json::from_slice(&fs::read(journal_path).map_err(Refusal::io)?)?;
            if journal.status == "inProgress" {
                rollback(vault, &directory, &mut journal)?;
            }
        }
    }
    let discovery = discover_vault(vault)?;
    let mut plans = Vec::new();
    for database in discovery.databases {
        let parsed = parse_manifest(&fs::read(&database.manifest_path).map_err(Refusal::io)?)?;
        if parsed.value.format_version == 1 {
            plans.push(plan(vault, &database.container_path)?);
        }
    }
    // No vault file has changed until every database passed preflight.
    for mut plan in plans {
        let directory = root.join(ulid::Ulid::generate().to_string());
        fs::create_dir_all(&directory).map_err(Refusal::io)?;
        for (index, bytes) in plan.originals.iter().enumerate() {
            let backup = directory.join(format!("{index}.backup"));
            if let Some(bytes) = bytes {
                frontmatter::atomic_write_bytes_new(&backup, bytes).map_err(|error| {
                    Refusal::storage(format!(
                        "Could not publish database layout backup: {error:?}"
                    ))
                })?;
            } else {
                let source = checked(vault, &plan.journal.files[index].source)?;
                frontmatter::atomic_copy_file_new(
                    &source,
                    &backup,
                    crate::bundle::MAX_ATTACHMENT_FILE_SIZE,
                )
                .map_err(|error| {
                    Refusal::storage(format!(
                        "Could not publish database asset backup: {error:?}"
                    ))
                })?;
            }
            let bytes = fs::read(&backup).map_err(Refusal::io)?;
            if raw_revision(&bytes) != plan.journal.files[index].revision {
                return Err(Refusal::new(
                    FailureReason::Failed,
                    "Database source changed while its backup was copied",
                ));
            }
        }
        save_journal(&directory, &plan.journal)?;
        let mut manifest_changed = false;
        let result = (|| {
            for file in &plan.journal.files {
                let bytes = fs::read(checked(vault, &file.source)?).map_err(Refusal::io)?;
                if raw_revision(&bytes) != file.revision {
                    return Err(Refusal::new(
                        FailureReason::Failed,
                        "Database changed during conversion preflight",
                    ));
                }
            }
            for (index, file) in plan.journal.files.iter().enumerate().skip(1) {
                if let Some(destination) = &file.destination {
                    let path = checked(vault, destination)?;
                    if !file.destination_existed {
                        frontmatter::atomic_copy_file_new(
                            &directory.join(format!("{index}.backup")),
                            &path,
                            crate::bundle::MAX_ATTACHMENT_FILE_SIZE,
                        )
                        .map_err(|error| {
                            Refusal::storage(format!("Could not copy database asset: {error:?}"))
                        })?;
                    } else if raw_revision(&fs::read(&path).map_err(Refusal::io)?) != file.revision
                    {
                        return Err(Refusal::new(
                            FailureReason::Failed,
                            "Database asset destination changed during conversion",
                        ));
                    }
                }
            }
            let file = &plan.journal.files[0];
            let destination = checked(
                vault,
                file.destination.as_ref().ok_or_else(|| {
                    Refusal::new(FailureReason::Failed, "Manifest destination is missing")
                })?,
            )?;
            // Held until the old sources are gone: the CLI, an agent or sync must not save
            // between the look at a file and its replacement or removal.
            let _text_write = paths::hold_text_write(vault).map_err(Refusal::storage)?;
            if file.destination_existed {
                let original = plan.originals[0].as_deref().ok_or_else(|| {
                    Refusal::new(FailureReason::Failed, "Manifest backup is missing")
                })?;
                atomic_fs::replace_bytes(vault, &destination, original, &plan.updated).map_err(
                    |error| {
                        manifest_changed = error == ReplaceError::Changed;
                        if manifest_changed {
                            Refusal::new(
                                FailureReason::Failed,
                                "Database changed during conversion preflight",
                            )
                        } else {
                            Refusal::storage(error)
                        }
                    },
                )?;
            } else {
                frontmatter::atomic_write_bytes_new(&destination, &plan.updated).map_err(
                    |error| {
                        Refusal::storage(format!("Could not publish converted manifest: {error:?}"))
                    },
                )?;
            }
            for (index, file) in plan.journal.files.iter().enumerate() {
                if index == 0 && file.destination.as_ref() == Some(&file.source) {
                    continue;
                }
                let source = checked(vault, &file.source)?;
                if raw_revision(&fs::read(&source).map_err(Refusal::io)?) != file.revision {
                    return Err(Refusal::new(
                        FailureReason::Failed,
                        "Database source changed during conversion",
                    ));
                }
                fs::remove_file(source).map_err(Refusal::io)?;
            }
            prune_empty_directories(&checked(
                vault,
                &format!("{}/.ambd", plan.journal.container),
            )?)?;
            plan.journal.status = "completed".to_owned();
            save_journal(&directory, &plan.journal)
        })();
        if let Err(error) = result {
            plan.journal.status = "inProgress".to_owned();
            let undone = if manifest_changed {
                withdraw(vault, &directory, &mut plan.journal)
            } else {
                rollback(vault, &directory, &mut plan.journal)
            };
            undone.map_err(|rollback_error| {
                Refusal::new(
                    error.reason.combine(rollback_error.reason),
                    format!("{error}; rollback retained for review: {rollback_error}"),
                )
            })?;
            return Err(error);
        }
    }
    scan(vault)
}

#[cfg(test)]
mod tests;
