//! Properties of notes as the header plus a template plus groups of differences (appendix З):
//! the panel of a note, the sleeping records, the migration from `properties.json`, the
//! edits of an old version, the inspection. The id-based commands of `notes.rs` stay and work
//! on the groups through [`crate::property_groups::upsert_compat`].

use serde::{Deserialize, Serialize};

use crate::lock_util::LockExt;
use crate::property_groups::{
    self, legacy, migration, ActiveProperty, Panel, PanelWarning, PropertyError, RenameHint,
    StorageMode,
};
use crate::property_template;
use crate::storage_error::{StorageError, StorageErrorCode};
use crate::sync::runtime::SyncRuntime;
use crate::sync::vault_types::SyncPhase;
use crate::vault_context::VaultContext;

// ----- the template -----

/// A name of a basic property in one language of the interface, with its options (З45).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TemplateName {
    pub language: String,
    pub name: String,
    pub settings: String,
}

/// A basic property (З45).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TemplateEntry {
    pub property_type: String,
    pub icon: String,
    pub names: Vec<TemplateName>,
}

/// The template of basic properties and its number (З45, З48).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PropertyTemplate {
    pub version: u32,
    pub properties: Vec<TemplateEntry>,
}

#[tauri::command]
#[specta::specta]
pub fn list_property_template() -> PropertyTemplate {
    PropertyTemplate {
        version: property_template::TEMPLATE_VERSION,
        properties: property_template::all()
            .into_iter()
            .map(|(property, names)| TemplateEntry {
                property_type: property.property_type,
                icon: property.icon,
                names: names
                    .into_iter()
                    .map(|(language, name)| {
                        let settings = property_template::lookup(&name)
                            .map(|found| found.settings)
                            .unwrap_or_default();
                        TemplateName {
                            language,
                            name,
                            settings,
                        }
                    })
                    .collect(),
            })
            .collect(),
    }
}

// ----- the panel -----

/// A property of the panel (З46).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PanelProperty {
    pub name: String,
    pub key: String,
    pub value: String,
    pub property_type: String,
    pub icon: String,
    pub settings: String,
    pub from_template: bool,
    pub has_record: bool,
    pub items: Vec<String>,
    pub read_only: bool,
    pub type_mismatch: bool,
    pub outside_options: bool,
}

impl From<ActiveProperty> for PanelProperty {
    fn from(p: ActiveProperty) -> Self {
        Self {
            name: p.name,
            key: p.key,
            value: p.value,
            property_type: p.property_type,
            icon: p.icon,
            settings: p.settings,
            from_template: p.from_template,
            has_record: p.has_record,
            items: p.items,
            read_only: p.read_only,
            type_mismatch: p.type_mismatch,
            outside_options: p.outside_options,
        }
    }
}

/// A record without a key: grey, «нет в шапке» (З3).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DormantView {
    pub name: String,
    pub icon: String,
    pub property_type: String,
    pub settings: String,
}

/// «Похоже, «Статус» переименовали в «Состояние»» (З3а).
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RenameHintView {
    pub old_name: String,
    pub new_name: String,
}

/// What is wrong with the panel of a note.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PanelWarningView {
    AmbiguousKey { name: String },
    FormatNewer,
    BadLineInGroup,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PropertyPanel {
    pub unreadable: bool,
    pub active: Vec<PanelProperty>,
    pub dormant: Vec<DormantView>,
    pub rename_hint: Option<RenameHintView>,
    pub warnings: Vec<PanelWarningView>,
}

fn panel_view(panel: Panel) -> PropertyPanel {
    PropertyPanel {
        unreadable: panel.unreadable,
        active: panel.active.into_iter().map(Into::into).collect(),
        dormant: panel
            .dormant
            .into_iter()
            .map(|d| {
                let look = property_groups::look_for_view(&d.name, &d.diff);
                DormantView {
                    name: d.name,
                    icon: look.0,
                    property_type: look.1,
                    settings: look.2,
                }
            })
            .collect(),
        rename_hint: panel.rename_hint.map(|h| RenameHintView {
            old_name: h.old_name,
            new_name: h.new_name,
        }),
        warnings: panel
            .warnings
            .into_iter()
            .map(|w| match w {
                PanelWarning::AmbiguousKey { name } => PanelWarningView::AmbiguousKey { name },
                PanelWarning::FormatNewer => PanelWarningView::FormatNewer,
                PanelWarning::BadLineInGroup => PanelWarningView::BadLineInGroup,
            })
            .collect(),
    }
}

#[tauri::command]
#[specta::specta]
pub async fn get_property_panel(
    app: tauri::AppHandle,
    note_id: String,
) -> Result<PropertyPanel, StorageError> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let conn_guard = db.conn.lock_or_recover();
        let conn = conn_guard.as_ref().ok_or("No vault open")?;
        Ok(panel_view(property_groups::panel(
            conn, &conn.root, &note_id,
        )?))
    })
    .await
    .map_err(|error| StorageError::from(error.to_string()))?
}

pub(crate) fn notify_properties_written(app: &tauri::AppHandle, generation: u64) {
    use tauri::Emitter;
    if let Err(error) = app.emit("amby:properties-written", generation) {
        tracing::warn!(event = "properties_written_event_failed", %error);
    }
}

// A property edit can write only `.amby`, which the filesystem watcher excludes.
macro_rules! with_notified_property_mutation {
    ($app:expr, |$conn:ident| $body:expr) => {{
        super::mutation_queue::vault_mutation_storage($app, move |app, generation, gate| {
            use tauri::Manager;
            let db = app.state::<VaultContext>();
            let result = {
                let conn_guard = db.conn.lock_or_recover();
                let $conn = conn_guard.as_ref().ok_or("No vault open")?;
                $body.map_err(StorageError::from)
            };
            drop(gate);
            if result.is_ok() {
                notify_properties_written(app, generation);
            }
            result
        })
        .await
    }};
}

#[tauri::command]
#[specta::specta]
pub async fn restore_dormant_property(
    app: tauri::AppHandle,
    note_id: String,
    name: String,
) -> Result<(), StorageError> {
    with_notified_property_mutation!(app, |conn| property_groups::restore_dormant(
        conn, &conn.root, &note_id, &name
    ))
}

#[tauri::command]
#[specta::specta]
pub async fn purge_dormant_property(
    app: tauri::AppHandle,
    note_id: String,
    name: String,
) -> Result<(), StorageError> {
    with_notified_property_mutation!(app, |conn| property_groups::purge_dormant(
        conn, &conn.root, &note_id, &name
    ))
}

#[tauri::command]
#[specta::specta]
pub async fn accept_property_rename_hint(
    app: tauri::AppHandle,
    note_id: String,
    hint: RenameHintView,
) -> Result<(), StorageError> {
    let hint = RenameHint {
        old_name: hint.old_name,
        new_name: hint.new_name,
    };
    with_notified_property_mutation!(app, |conn| property_groups::accept_rename_hint(
        conn, &conn.root, &note_id, &hint
    ))
}

#[tauri::command]
#[specta::specta]
pub async fn dismiss_property_rename_hint(
    app: tauri::AppHandle,
    note_id: String,
    hint: RenameHintView,
) -> Result<(), StorageError> {
    let hint = RenameHint {
        old_name: hint.old_name,
        new_name: hint.new_name,
    };
    with_notified_property_mutation!(app, |conn| property_groups::dismiss_rename_hint(
        conn, &conn.root, &note_id, &hint
    ))
}

// ----- storage, migration, old versions -----

/// Where the properties of the open vault live (З6, З38) and whether an old version writes.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PropertyStorageStatus {
    /// `legacy`, `groups` or `newer`.
    pub mode: String,
    /// The sentence of З37 while an old version still writes `properties.json`.
    pub old_version_warning: Option<String>,
}

#[tauri::command]
#[specta::specta]
pub async fn property_storage_status(
    app: tauri::AppHandle,
) -> Result<PropertyStorageStatus, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let conn_guard = db.conn.lock_or_recover();
        let conn = conn_guard.as_ref().ok_or("No vault open")?;
        let mode = match property_groups::storage_mode(&conn.root)? {
            StorageMode::Legacy => "legacy",
            StorageMode::Groups => "groups",
            StorageMode::Newer => "newer",
        };
        let warning = if mode == "groups" {
            legacy::sync_screen_warning(&conn.root)?
        } else {
            None
        };
        Ok(PropertyStorageStatus {
            mode: mode.to_string(),
            old_version_warning: warning,
        })
    })
    .await
}

/// A value of the old file that differs from the header of the note (З58).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MismatchView {
    pub note_id: String,
    pub name: String,
    pub file_value: String,
    pub header_value: String,
}

/// What the opening of the vault did with the properties (З57): `alreadyGroups`, `migrated`,
/// `arrivedFromServer` or `readOnly` (with the reason `unreadableOldFile` or `waitingForSync`).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OpenPropertiesView {
    pub state: String,
    pub reason: Option<String>,
    pub migration_id: Option<String>,
    /// The notes whose value in the old file differed from the header's (З58).
    pub diverged: Vec<MismatchView>,
}

fn sync_context(runtime: &SyncRuntime) -> migration::Context {
    let status = runtime.status();
    migration::Context {
        sync_enabled: status.enabled,
        last_pass_ok: status.enabled
            && matches!(status.phase, SyncPhase::Idle)
            && status.error_code.is_none()
            && status.last_sync_ms.is_some(),
        layout_came_from_server: false,
        arrived_template: None,
    }
}

/// The first opening of the vault by the new version migrates the properties by itself, with no
/// question; asked again it has nothing to do (З57, З59). Nothing is written when it does not
/// migrate.
#[tauri::command]
#[specta::specta]
pub async fn open_vault_properties(
    app: tauri::AppHandle,
) -> Result<OpenPropertiesView, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, generation, gate| {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let runtime = app.state::<SyncRuntime>();
        let context = sync_context(&runtime);
        let outcome = {
            let conn_guard = db.conn.lock_or_recover();
            let conn = conn_guard.as_ref().ok_or("No vault open")?;
            let outcome = migration::open_vault(conn, &conn.root, &context)?;
            if matches!(outcome, migration::OpenOutcome::Migrated(_)) {
                let _ = property_groups::restore_cache_any(conn, &conn.root);
            }
            outcome
        };
        drop(gate);
        if matches!(outcome, migration::OpenOutcome::Migrated(_)) {
            notify_properties_written(app, generation);
        }
        let view = |state: &str, reason: Option<&str>| OpenPropertiesView {
            state: state.to_string(),
            reason: reason.map(str::to_string),
            migration_id: None,
            diverged: Vec::new(),
        };
        Ok(match outcome {
            migration::OpenOutcome::AlreadyGroups => view("alreadyGroups", None),
            migration::OpenOutcome::ArrivedFromServer => view("arrivedFromServer", None),
            migration::OpenOutcome::ReadOnly(reason) => view(
                "readOnly",
                Some(match reason {
                    migration::ReadOnlyReason::UnreadableOldFile => "unreadableOldFile",
                    migration::ReadOnlyReason::WaitingForSync => "waitingForSync",
                }),
            ),
            migration::OpenOutcome::Migrated(done) => OpenPropertiesView {
                migration_id: Some(done.migration_id),
                diverged: done
                    .diverged
                    .into_iter()
                    .map(|m| MismatchView {
                        note_id: m.note_id,
                        name: m.name,
                        file_value: m.file_value,
                        header_value: m.header_value,
                    })
                    .collect(),
                ..view("migrated", None)
            },
        })
    })
    .await
}

/// «Взять значение из старого файла»: an ordinary edit of the value (З58, З1).
#[tauri::command]
#[specta::specta]
pub async fn take_property_file_value(
    app: tauri::AppHandle,
    note_id: String,
    file_name: String,
    name: String,
) -> Result<(), StorageError> {
    with_notified_property_mutation!(app, |conn| migration::take_file_value_as(
        conn, &conn.root, &note_id, &file_name, &name
    ))
}

// ----- the edits by the name of the property (З60) -----

/// A new property with a taken name has its own code: the form of the property says it by the name.
/// A rename to a taken name is `alreadyExists` and is told by the card of the note.
fn creation_error(error: PropertyError) -> StorageError {
    if matches!(error, PropertyError::NameTaken(_)) {
        StorageError::new(StorageErrorCode::PropertyExists, error.to_string())
    } else {
        error.into()
    }
}

/// A new property: the key goes into the header, the look into the record if it differs. A name
/// the note has already is refused with the code `propertyExists` and nothing is written.
#[tauri::command]
#[specta::specta]
// IPC parameters remain separate for compatibility; AppHandle emits the change notification.
#[allow(clippy::too_many_arguments)]
pub async fn create_note_property(
    app: tauri::AppHandle,
    note_id: String,
    name: String,
    icon: String,
    property_type: String,
    settings: String,
    value: String,
) -> Result<String, StorageError> {
    with_notified_property_mutation!(app, |conn| property_groups::create_property(
        conn,
        &conn.root,
        &note_id,
        property_groups::Design {
            name,
            icon,
            property_type,
            settings
        },
        &value
    )
    .map_err(creation_error))
}

#[tauri::command]
#[specta::specta]
pub async fn rename_note_property(
    app: tauri::AppHandle,
    note_id: String,
    name: String,
    new_name: String,
) -> Result<(), StorageError> {
    with_notified_property_mutation!(app, |conn| property_groups::rename_property(
        conn, &conn.root, &note_id, &name, &new_name
    ))
}

#[tauri::command]
#[specta::specta]
pub async fn change_note_property_type(
    app: tauri::AppHandle,
    note_id: String,
    name: String,
    property_type: String,
) -> Result<(), StorageError> {
    with_notified_property_mutation!(app, |conn| property_groups::change_type(
        conn,
        &conn.root,
        &note_id,
        &name,
        &property_type
    ))
}

#[tauri::command]
#[specta::specta]
pub async fn set_note_property_appearance(
    app: tauri::AppHandle,
    note_id: String,
    name: String,
    icon: Option<String>,
    settings: Option<String>,
) -> Result<(), StorageError> {
    with_notified_property_mutation!(app, |conn| property_groups::set_appearance_fields(
        conn,
        &conn.root,
        &note_id,
        &name,
        icon.as_deref(),
        settings.as_deref()
    ))
}

#[tauri::command]
#[specta::specta]
pub async fn set_note_property_value(
    app: tauri::AppHandle,
    note_id: String,
    name: String,
    value: String,
) -> Result<(), StorageError> {
    with_notified_property_mutation!(app, |conn| property_groups::set_value(
        conn, &conn.root, &note_id, &name, &value
    ))
}

/// Writes the app-owned `amby-pages` flag, or removes it for `null` (note pages view).
#[tauri::command]
#[specta::specta]
pub async fn set_note_pages_flag(
    app: tauri::AppHandle,
    note_id: String,
    flag: Option<bool>,
) -> Result<(), StorageError> {
    with_notified_property_mutation!(app, |conn| property_groups::set_pages_flag(
        conn, &conn.root, &note_id, flag
    ))
}

#[tauri::command]
#[specta::specta]
pub async fn set_note_property_list(
    app: tauri::AppHandle,
    note_id: String,
    name: String,
    items: Vec<String>,
) -> Result<(), StorageError> {
    with_notified_property_mutation!(app, |conn| property_groups::set_list_value(
        conn, &conn.root, &note_id, &name, &items
    ))
}

#[tauri::command]
#[specta::specta]
pub async fn reorder_note_properties(
    app: tauri::AppHandle,
    note_id: String,
    names: Vec<String>,
) -> Result<(), StorageError> {
    with_notified_property_mutation!(app, |conn| property_groups::reorder(
        conn, &conn.root, &note_id, &names
    ))
}

#[tauri::command]
#[specta::specta]
pub async fn delete_note_property(
    app: tauri::AppHandle,
    note_id: String,
    name: String,
) -> Result<(), StorageError> {
    with_notified_property_mutation!(app, |conn| property_groups::delete_property(
        conn, &conn.root, &note_id, &name
    ))
}

/// What a rollback did (З42).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RollbackView {
    pub headers_restored: Vec<String>,
    pub not_restored: Vec<String>,
    pub groups_removed: u32,
}

#[tauri::command]
#[specta::specta]
pub async fn rollback_properties_migration(
    app: tauri::AppHandle,
    migration_id: String,
) -> Result<RollbackView, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, generation, gate| {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let report = {
            let conn_guard = db.conn.lock_or_recover();
            let conn = conn_guard.as_ref().ok_or("No vault open")?;
            let report = migration::rollback(conn, &conn.root, &migration_id)?;
            let _ = property_groups::restore_cache_any(conn, &conn.root);
            report
        };
        drop(gate);
        notify_properties_written(app, generation);
        Ok(RollbackView {
            headers_restored: report.headers_restored,
            not_restored: report.not_restored,
            groups_removed: report.groups_removed as u32,
        })
    })
    .await
}

/// The edits of an old version that were carried over, and the notes changed on both sides (З22).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OldVersionReport {
    pub transferred: Vec<String>,
    pub conflicts: Vec<String>,
    /// «Свойства, изменённые старой версией Amby на другом устройстве, перенесены: N заметок».
    pub hint_text: Option<String>,
}

#[tauri::command]
#[specta::specta]
pub async fn check_old_version_property_edits(
    app: tauri::AppHandle,
) -> Result<OldVersionReport, StorageError> {
    let mut report = with_notified_property_mutation!(
        app,
        |conn| legacy::check_old_version_edits(conn, &conn.root)
    )?;
    // What the opening of the vault found is told once, together with a fresh check.
    if let Some(earlier) = property_groups::take_pending_old_version_report() {
        report.transferred.extend(earlier.transferred);
        for conflict in earlier.conflicts {
            if !report.conflicts.contains(&conflict) {
                report.conflicts.push(conflict);
            }
        }
    }
    Ok(OldVersionReport {
        hint_text: report.hint_text(),
        transferred: report.transferred,
        conflicts: report.conflicts.into_iter().map(|c| c.note_id).collect(),
    })
}

/// «Понятно» on the card about an old version: the same check, and when it cannot run the
/// current `properties.json` is remembered anyway. Conflicts are returned, never hidden.
#[tauri::command]
#[specta::specta]
pub async fn acknowledge_old_version_properties(
    app: tauri::AppHandle,
) -> Result<OldVersionReport, StorageError> {
    let report = with_notified_property_mutation!(app, |conn| {
        legacy::acknowledge_old_version_edits(conn, &conn.root)
    })?;
    Ok(OldVersionReport {
        hint_text: report.hint_text(),
        transferred: report.transferred,
        conflicts: report.conflicts.into_iter().map(|c| c.note_id).collect(),
    })
}

#[tauri::command]
#[specta::specta]
pub async fn resolve_old_version_property_conflict(
    app: tauri::AppHandle,
    note_id: String,
    keep_here: bool,
) -> Result<(), StorageError> {
    let choice = if keep_here {
        legacy::LegacyChoice::KeepHere
    } else {
        legacy::LegacyChoice::TakeOld
    };
    with_notified_property_mutation!(app, |conn| legacy::resolve_conflict(
        conn, &conn.root, &note_id, choice
    ))
}

// ----- the inspection -----

/// A line of a group that cannot be used (З51).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BadLineView {
    pub file: String,
    pub number: u32,
    pub note_id: Option<String>,
}

/// A property of a note named in the inspection.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct NotePropertyRef {
    pub note_id: String,
    pub name: String,
}

/// The inspection of the properties of the vault (З10).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PropertyInspection {
    pub dormant: Vec<NotePropertyRef>,
    pub orphans: Vec<String>,
    pub ambiguous: Vec<NotePropertyRef>,
    pub reserved_names: Vec<NotePropertyRef>,
    pub unfinished_operations: Vec<String>,
    pub bad_lines: Vec<BadLineView>,
}

#[tauri::command]
#[specta::specta]
pub async fn inspect_properties(app: tauri::AppHandle) -> Result<PropertyInspection, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let conn_guard = db.conn.lock_or_recover();
        let conn = conn_guard.as_ref().ok_or("No vault open")?;
        let report = property_groups::inspect(conn, &conn.root)?;
        let refs = |pairs: Vec<(String, String)>| {
            pairs
                .into_iter()
                .map(|(note_id, name)| NotePropertyRef { note_id, name })
                .collect()
        };
        Ok(PropertyInspection {
            dormant: refs(report.dormant),
            orphans: report.orphans,
            ambiguous: refs(report.ambiguous),
            reserved_names: refs(report.reserved_names),
            unfinished_operations: report.unfinished_operations,
            bad_lines: report
                .bad_lines
                .into_iter()
                .map(|b| BadLineView {
                    file: b.file,
                    number: b.number as u32,
                    note_id: b.note_id,
                })
                .collect(),
        })
    })
    .await
}

/// «У заметки сменился идентификатор. Привязать к ней её прежние свойства?» (З11, З35).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RebindOfferView {
    pub old_id: String,
    pub new_id: String,
    pub path: String,
}

#[tauri::command]
#[specta::specta]
pub async fn list_property_rebind_offers(
    app: tauri::AppHandle,
) -> Result<Vec<RebindOfferView>, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let conn_guard = db.conn.lock_or_recover();
        let conn = conn_guard.as_ref().ok_or("No vault open")?;
        Ok(property_groups::rebind_offers(conn, &conn.root)?
            .into_iter()
            .map(|o| RebindOfferView {
                old_id: o.old_id,
                new_id: o.new_id,
                path: o.path,
            })
            .collect())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn rebind_note_properties(
    app: tauri::AppHandle,
    old_id: String,
    new_id: String,
) -> Result<(), StorageError> {
    with_notified_property_mutation!(app, |conn| property_groups::rebind(
        conn, &conn.root, &old_id, &new_id
    ))
}

#[tauri::command]
#[specta::specta]
pub async fn delete_orphan_properties(
    app: tauri::AppHandle,
    note_id: String,
) -> Result<(), StorageError> {
    with_notified_property_mutation!(app, |conn| property_groups::delete_orphan(
        conn, &conn.root, &note_id
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_taken_name_of_a_new_property_has_its_own_code() {
        let taken = || PropertyError::NameTaken("mood".into());
        assert_eq!(
            creation_error(taken()).code,
            StorageErrorCode::PropertyExists
        );
        // A rename: the card of the note tells it, not the form of a new property.
        assert_eq!(
            StorageError::from(taken()).code,
            StorageErrorCode::AlreadyExists
        );
        let missing = PropertyError::NotFound("No such property: mood".into());
        assert_eq!(creation_error(missing).code, StorageErrorCode::NotFound);
        let long = PropertyError::Header("Several keys match this name");
        assert_eq!(creation_error(long).code, StorageErrorCode::Failed);
    }
}
