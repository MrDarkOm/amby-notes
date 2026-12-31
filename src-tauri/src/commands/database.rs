//! Tauri entry points of the database module. Each command names what is written and how the
//! projection is refreshed; the sequence around it (gate, generation, module switch, lock,
//! notification) is `database::mutation_run`, and the SQL behind the lists is `database::summary`.
use super::whole_vault_reads;
use crate::database::assets::{
    ImportDatabaseAssetRequest, ImportedDatabaseAsset, ResolveDatabaseAssetPathsRequest,
    ResolvedDatabaseAssetPaths,
};
use crate::database::discovery;
use crate::database::events::DatabaseChangeKind;
use crate::database::failure::{FailureReason, Refusal};
use crate::database::history::{
    DatabaseHistoryState, DatabaseHistoryStatus, DatabaseUndoRedoResult, HistoryTop,
};
use crate::database::model::{
    CreateDatabaseViewRequest, DatabaseAggregateRequest, DatabaseAggregateResult,
    DatabaseChangedRequest, DatabaseError, DatabaseModuleState, DatabaseNoteContext,
    DatabaseQueryRequest, DatabaseQueryResult, DatabaseSummary, DatabaseViewDocument,
    DatabaseViewMutationResult, DatabaseViewRequest, DeleteDatabaseViewRequest, ProjectionVersion,
    RenameDatabaseViewRequest, ReorderDatabaseViewsRequest, UpdateDatabaseViewConfigRequest,
};
use crate::database::mutation_run::{
    active_generation, run_database_exclusive_under_gate, run_database_mutation_under_gate,
    run_database_read, ProjectionOutcome, ProjectionWarning,
};
use crate::database::mutation_state::DatabaseMutationState;
use crate::database::mutations::{
    ChangeDatabasePropertyTypeRequest, ChangedDatabasePropertyType, CreateDatabasePropertyRequest,
    CreateDatabaseRequest, CreatedDatabase, CreatedDatabaseProperty, DatabaseValueBatchRequest,
    DatabaseValueBatchResult, DeleteDatabasePropertyRequest, DeletedDatabaseProperty,
    RenameDatabasePropertyRequest, RenameDatabaseRequest, RenamedDatabase, RenamedDatabaseProperty,
    ReorderDatabasePropertiesRequest, ReorderedDatabaseProperties,
    UpdateDatabasePropertyConfigRequest, UpdateDatabasePropertyOptionsRequest,
    UpdateDatabaseRelationValueRequest, UpdateDatabaseRelationValueResult,
    UpdatedDatabasePropertyConfig, UpdatedDatabasePropertyOptions,
};
use crate::database::relation_lookup::{
    RelationCandidatePage, ResolveRecordReferencesRequest, ResolvedRecordReferences,
    SearchRelationCandidatesRequest,
};
use crate::database::rollup_config::{ConfigureDatabaseRollupRequest, ConfiguredDatabaseRollup};
use crate::database::rows::{
    CreateDatabaseRowRequest, CreatedDatabaseRow, DuplicateDatabaseRowRequest,
};
use crate::database::runtime_state::DatabaseRuntimeState;
use crate::database::summary;
use crate::database::yaml_sync::{
    DatabaseYamlResolveRequest, DatabaseYamlSyncRequest, DatabaseYamlSyncResult,
};
use crate::lock_util::LockExt;
use crate::vault_context::VaultContext;
use crate::watcher::WatcherState;

/// `.map_err(refused_file("code"))` for a path that was refused or a file that was not locked.
pub(super) fn refused_file(
    code: &'static str,
) -> impl Fn(amby_core::file_error::FileError) -> DatabaseError {
    move |error| DatabaseError::refused(code, error.into())
}

/// `.map_err(refused("code"))` for a refusal that carries its own reason.
fn refused(code: &'static str) -> impl Fn(Refusal) -> DatabaseError {
    move |refusal| DatabaseError::refused(code, refusal)
}

#[tauri::command]
#[specta::specta]
pub async fn database_layout_status(
    app: tauri::AppHandle,
    expected_generation: u64,
) -> Result<crate::database::layout::LayoutStatus, DatabaseError> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        whole_vault_reads::layout_status(
            &app.state::<VaultContext>(),
            expected_generation,
            crate::database::layout::scan,
        )
    })
    .await
    .map_err(|error| DatabaseError::failed("databaseLayoutFailed", error.to_string()))?
}

#[tauri::command]
#[specta::specta]
pub async fn upgrade_database_layout(
    app: tauri::AppHandle,
    expected_generation: u64,
) -> Result<crate::database::layout::LayoutStatus, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databaseLayoutFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let root = {
                let guard = context.conn.lock_or_recover();
                let active = guard.as_ref().ok_or(DatabaseError::VaultNotOpen)?;
                if active.generation != expected_generation {
                    return Err(DatabaseError::VaultGenerationConflict {
                        actual_generation: active.generation,
                    });
                }
                active.root.clone()
            };
            // Stop and join the sync writer before changing a multi-file layout. The link and
            // credentials remain intact; always resume the same vault after success or failure.
            if let Some(sync) = app.try_state::<crate::sync::runtime::SyncRuntime>() {
                sync.deactivate_vault();
            }
            let mut result =
                crate::database::layout::upgrade(&root).map_err(refused("databaseLayoutFailed"));
            if result.is_ok() {
                let guard = context.conn.lock_or_recover();
                if let Some(active) = guard.as_ref() {
                    match crate::database::projection::rebuild_database_projection(
                        &active.connection,
                        &root,
                    ) {
                        Ok(report) => {
                            app.state::<DatabaseRuntimeState>().set_projection(
                                expected_generation,
                                Some(ProjectionVersion::from(&report)),
                            );
                        }
                        Err(refusal) => {
                            result = Err(DatabaseError::refused("projectionRebuildFailed", refusal))
                        }
                    }
                }
            }
            if let Err(error) = &result {
                tracing::warn!(event = "database.layout_upgrade_failed", error = ?error);
            }
            drop(gate);
            use tauri::Emitter;
            let _ = app.emit(
                "amby:database-written",
                serde_json::json!({"generation": expected_generation, "paths": [root.to_string_lossy()], "noteIds": [], "allNotes": true}),
            );
            crate::watcher::notify_published_files(
                app,
                &root,
                expected_generation,
                std::slice::from_ref(&root),
                None,
            );
            crate::sync::activate_for_open_vault(app, root);
            result
        },
    )
    .await
}

fn projection_error(refusal: Refusal) -> DatabaseError {
    DatabaseError::refused("projectionRefreshFailed", refusal)
}

async fn blocking_db<T: Send + 'static>(
    code: &'static str,
    work: impl FnOnce() -> Result<T, DatabaseError> + Send + 'static,
) -> Result<T, DatabaseError> {
    super::run_blocking(|detail| DatabaseError::failed(code, detail), work).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_database_module_state(
    app: tauri::AppHandle,
) -> Result<DatabaseModuleState, DatabaseError> {
    blocking_db("projectionReadFailed", move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        Ok(runtime.state(active_generation(&context)))
    })
    .await
}

/// Enabling the module rebuilds only the derived SQLite projection. Durable
/// manifest, shard and template files remain untouched; the feature gate is a
/// frontend/app setting and must still be followed by an explicit enable.
#[tauri::command]
#[specta::specta]
pub async fn set_database_module_enabled(
    app: tauri::AppHandle,
    enabled: bool,
    expected_generation: u64,
) -> Result<DatabaseModuleState, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "projectionRebuildFailed",
        move |app, actual_generation, mutation_guard| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            if actual_generation != expected_generation {
                return Err(DatabaseError::VaultGenerationConflict { actual_generation });
            }
            if !enabled {
                return Ok(runtime.set_enabled(actual_generation, false));
            }

            runtime.set_enabled(actual_generation, true);
            let cached = {
                let active = context.conn.lock_or_recover();
                let active = active.as_ref().ok_or(DatabaseError::VaultNotOpen)?;
                crate::database::projection::cached_projection_version(
                    &active.connection,
                    &active.root,
                )
                .map_err(refused("projectionReadFailed"))?
            };
            if let Some(projection) = cached {
                return Ok(runtime.set_projection(actual_generation, Some(projection)));
            }
            let report = context
                .rebuild_database_projection_under_gate(&mutation_guard)
                .map_err(refused("projectionRebuildFailed"))?;
            Ok(runtime.set_projection(actual_generation, Some(ProjectionVersion::from(&report))))
        },
    )
    .await
}

/// Refresh only the projection slice affected by a watcher event. A manifest,
/// template, or unknown container change still takes the safe full rebuild
/// path; record and view changes avoid rereading every row in the vault.
#[tauri::command]
#[specta::specta]
pub async fn refresh_database_change(
    app: tauri::AppHandle,
    change: DatabaseChangedRequest,
) -> Result<DatabaseModuleState, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "projectionRefreshFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            run_database_exclusive_under_gate(
                &context,
                &gate,
                &runtime,
                Some(change.generation),
                |scope| {
                    let state = scope.state();
                    let kind = match change.kind.as_str() {
                        "manifest" => DatabaseChangeKind::Manifest,
                        "record" => DatabaseChangeKind::Record,
                        "view" => DatabaseChangeKind::View,
                        "template" => DatabaseChangeKind::Template,
                        "note" => DatabaseChangeKind::Note,
                        "container" => DatabaseChangeKind::Container,
                        _ => {
                            return Err(DatabaseError::refused(
                                "invalidDatabaseChange",
                                Refusal::new(
                                    FailureReason::InvalidConfig,
                                    "Unknown database watcher change kind",
                                ),
                            ));
                        }
                    };
                    let active = scope.active;
                    active.refresh_pending_index().map_err(|error| {
                        DatabaseError::refused("projectionRebuildFailed", error.into())
                    })?;
                    if matches!(kind, DatabaseChangeKind::Note) {
                        return Ok(state);
                    }
                    let database_id = || {
                        summary::database_id_for_container(
                            &active.connection,
                            &change.container_path,
                        )
                        .map_err(|error| projection_error(error.into()))
                    };
                    let rebuild = || {
                        crate::database::projection::rebuild_database_projection(
                            &active.connection,
                            &active.root,
                        )
                        .map_err(projection_error)
                    };
                    let report = match kind {
                        DatabaseChangeKind::Record => {
                            let note_id = std::path::Path::new(&change.path)
                                .file_stem()
                                .and_then(|stem| stem.to_str())
                                .filter(|value| !value.is_empty());
                            match (database_id()?, note_id) {
                                (Some(database_id), Some(note_id)) => {
                                    crate::database::projection::update_database_values_incremental(
                                        &active.connection,
                                        &active.root,
                                        &database_id,
                                        &[note_id.to_owned()],
                                    )
                                    .map_err(projection_error)?
                                }
                                _ => rebuild()?,
                            }
                        }
                        DatabaseChangeKind::View => match database_id()? {
                            Some(database_id) => {
                                crate::database::projection::refresh_database_views(
                                    &active.connection,
                                    &active.root,
                                    &database_id,
                                )
                                .map_err(projection_error)?
                            }
                            None => rebuild()?,
                        },
                        DatabaseChangeKind::Manifest
                        | DatabaseChangeKind::Template
                        | DatabaseChangeKind::Container => rebuild()?,
                        DatabaseChangeKind::Note => unreachable!(),
                    };
                    Ok(scope.set_projection(&report))
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn rebuild_database_projection(
    app: tauri::AppHandle,
) -> Result<DatabaseModuleState, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "projectionRebuildFailed",
        move |app, generation, mutation_guard| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            if !runtime.state(Some(generation)).enabled {
                return Err(DatabaseError::ModuleDisabled);
            }
            let report = context
                .rebuild_database_projection_under_gate(&mutation_guard)
                .map_err(refused("projectionRebuildFailed"))?;
            Ok(runtime.set_projection(generation, Some(ProjectionVersion::from(&report))))
        },
    )
    .await
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DatabaseWrittenPayload {
    generation: u64,
    paths: Vec<String>,
    note_ids: Vec<String>,
    all_notes: bool,
}

/// Notify windows after durable database publication, even if the initiating renderer closes.
fn notify_database_written<T: serde::Serialize>(
    app: &tauri::AppHandle,
    generation: u64,
    result: &T,
) {
    use tauri::Emitter;
    let value = serde_json::to_value(result).unwrap_or_default();
    let paths = ["notePath", "manifestPath"]
        .iter()
        .filter_map(|key| {
            value
                .get(key)
                .and_then(|item| item.as_str())
                .map(str::to_owned)
        })
        .collect();
    let mut note_ids: Vec<String> = Vec::new();
    if let Some(id) = value.get("noteId").and_then(|item| item.as_str()) {
        note_ids.push(id.to_owned());
    }
    for field in ["revisions", "affectedNotes"] {
        if let Some(items) = value.get(field).and_then(|item| item.as_array()) {
            for item in items {
                if let Some(id) = item
                    .as_str()
                    .or_else(|| item.get("noteId").and_then(|id| id.as_str()))
                {
                    note_ids.push(id.to_owned());
                }
            }
        }
    }
    note_ids.sort();
    note_ids.dedup();
    let all_notes = note_ids.is_empty()
        && value
            .get("changed")
            .and_then(|item| item.as_bool())
            .unwrap_or(false);
    if let Err(error) = app.emit(
        "amby:database-written",
        DatabaseWrittenPayload {
            generation,
            paths,
            note_ids,
            all_notes,
        },
    ) {
        tracing::warn!(event = "database_written_event_failed", %error);
    }
}

#[tauri::command]
#[specta::specta]
pub async fn create_database(
    app: tauri::AppHandle,
    request: CreateDatabaseRequest,
) -> Result<CreatedDatabase, DatabaseError> {
    super::mutation_queue::vault_mutation_db(app, "databaseCreateFailed", move |app, _gen, gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        run_database_mutation_under_gate(
            &context,
            gate,
            &runtime,
            Some(request.expected_generation),
            &|generation, result| notify_database_written(app, generation, result),
            |scope| {
                let mut request = request;
                let root = &scope.active.root;
                request.parent_path = request
                    .parent_path
                    .as_deref()
                    .map(|path| crate::paths::confine(root, std::path::Path::new(path)))
                    .transpose()
                    .map_err(refused_file("invalidParentPath"))?
                    .map(|path| path.to_string_lossy().to_string());
                request.note_path = request
                    .note_path
                    .as_deref()
                    .map(|path| crate::paths::confine(root, std::path::Path::new(path)))
                    .transpose()
                    .map_err(refused_file("invalidNotePath"))?
                    .map(|path| path.to_string_lossy().to_string());
                if request.mode == crate::database::mutations::DatabaseCreateMode::Attached {
                    use amby_core::vault_tools::modules::{Module, Modules};
                    Modules::require(root, Module::Supernotes).map_err(|code| {
                        DatabaseError::refused(
                            "databaseCreateFailed",
                            Refusal::new(FailureReason::Failed, code),
                        )
                    })?;
                }
                let mut created = crate::database::mutations::create_database(
                    root,
                    &watcher.self_writes,
                    &request,
                )
                .map_err(refused("databaseCreateFailed"))?;
                scope.rebuild_or_warn(&mut created.warnings);
                Ok(created)
            },
        )
    })
    .await
}

/// A standalone database that starts as a ready kind (the task board), made in one write.
#[tauri::command]
#[specta::specta]
pub async fn create_database_of_kind(
    app: tauri::AppHandle,
    request: crate::database::mutations::CreateDatabaseOfKindRequest,
) -> Result<CreatedDatabase, DatabaseError> {
    super::mutation_queue::vault_mutation_db(app, "databaseCreateFailed", move |app, _gen, gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        run_database_mutation_under_gate(
            &context,
            gate,
            &runtime,
            Some(request.expected_generation),
            &|generation, result| notify_database_written(app, generation, result),
            |scope| {
                let root = &scope.active.root;
                let parent =
                    crate::paths::confine(root, std::path::Path::new(&request.parent_path))
                        .map_err(refused_file("invalidParentPath"))?;
                let create = CreateDatabaseRequest {
                    expected_generation: request.expected_generation,
                    mode: crate::database::mutations::DatabaseCreateMode::Standalone,
                    parent_path: Some(parent.to_string_lossy().to_string()),
                    note_path: None,
                    name: request.name.clone(),
                };
                let mut created = crate::database::mutations::create_database_of_kind(
                    root,
                    &watcher.self_writes,
                    &create,
                    request.kind,
                    &request.labels,
                )
                .map_err(refused("databaseCreateFailed"))?;
                scope.rebuild_or_warn(&mut created.warnings);
                Ok(created)
            },
        )
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn create_database_property(
    app: tauri::AppHandle,
    request: CreateDatabasePropertyRequest,
) -> Result<CreatedDatabaseProperty, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databasePropertyCreateFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let mut created = crate::database::mutations::create_database_property(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                    )
                    .map_err(refused("databasePropertyCreateFailed"))?;
                    scope.rebuild_databases_or_warn(
                        &[request.database_id.as_str()],
                        &mut created.warnings,
                    );
                    tracing::info!(
                        event = "create_database_property",
                        database_id = %request.database_id,
                        property_id = %created.property_id,
                        property_name = %created.name,
                    );
                    Ok(created)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn change_database_property_type(
    app: tauri::AppHandle,
    request: ChangeDatabasePropertyTypeRequest,
) -> Result<ChangedDatabasePropertyType, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databasePropertyTypeChangeFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let mut changed = crate::database::mutations::change_database_property_type(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                    )
                    .map_err(refused("databasePropertyTypeChangeFailed"))?;
                    scope.rebuild_databases_or_warn(
                        &[request.database_id.as_str()],
                        &mut changed.warnings,
                    );
                    tracing::info!(
                        event = "change_database_property_type",
                        database_id = %request.database_id,
                        property_id = %request.property_id,
                        target_type = ?request.property_type,
                    );
                    Ok(changed)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_database_property(
    app: tauri::AppHandle,
    request: DeleteDatabasePropertyRequest,
) -> Result<DeletedDatabaseProperty, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databasePropertyDeleteFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let mut deleted = crate::database::mutations::delete_database_property(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                    )
                    .map_err(refused("databasePropertyDeleteFailed"))?;
                    scope.rebuild_databases_or_warn(
                        &[request.database_id.as_str()],
                        &mut deleted.warnings,
                    );
                    tracing::info!(
                        event = "delete_database_property",
                        database_id = %request.database_id,
                        property_id = %request.property_id,
                    );
                    Ok(deleted)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn reorder_database_properties(
    app: tauri::AppHandle,
    request: ReorderDatabasePropertiesRequest,
) -> Result<ReorderedDatabaseProperties, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databasePropertiesReorderFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let mut reordered = crate::database::mutations::reorder_database_properties(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                    )
                    .map_err(refused("databasePropertiesReorderFailed"))?;
                    scope.rebuild_databases_or_warn(
                        &[request.database_id.as_str()],
                        &mut reordered.warnings,
                    );
                    Ok(reordered)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn rename_database(
    app: tauri::AppHandle,
    request: RenameDatabaseRequest,
) -> Result<RenamedDatabase, DatabaseError> {
    super::mutation_queue::vault_mutation_db(app, "databaseRenameFailed", move |app, _gen, gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        run_database_mutation_under_gate(
            &context,
            gate,
            &runtime,
            Some(request.expected_generation),
            &|generation, result| notify_database_written(app, generation, result),
            |scope| {
                let mut renamed = crate::database::mutations::rename_database(
                    &scope.active.root,
                    &watcher.self_writes,
                    &request,
                )
                .map_err(refused("databaseRenameFailed"))?;
                scope.rebuild_or_warn(&mut renamed.warnings);
                Ok(renamed)
            },
        )
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn rename_database_property(
    app: tauri::AppHandle,
    request: RenameDatabasePropertyRequest,
) -> Result<RenamedDatabaseProperty, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databasePropertyRenameFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let mut renamed = crate::database::mutations::rename_database_property(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                    )
                    .map_err(refused("databasePropertyRenameFailed"))?;
                    scope.rebuild_databases_or_warn(
                        &[request.database_id.as_str()],
                        &mut renamed.warnings,
                    );
                    tracing::info!(
                        event = "rename_database_property",
                        database_id = %request.database_id,
                        property_id = %request.property_id,
                        new_name = %request.name,
                    );
                    Ok(renamed)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn update_database_property_config(
    app: tauri::AppHandle,
    request: UpdateDatabasePropertyConfigRequest,
) -> Result<UpdatedDatabasePropertyConfig, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databasePropertyConfigFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let mut updated = crate::database::mutations::update_database_property_config(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                    )
                    .map_err(refused("databasePropertyConfigFailed"))?;
                    scope.rebuild_databases_or_warn(
                        &[request.database_id.as_str()],
                        &mut updated.warnings,
                    );
                    tracing::info!(
                        event = "update_database_property_config",
                        database_id = %request.database_id,
                        property_id = %request.property_id,
                    );
                    Ok(updated)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn update_database_property_options(
    app: tauri::AppHandle,
    request: UpdateDatabasePropertyOptionsRequest,
) -> Result<UpdatedDatabasePropertyOptions, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databasePropertyOptionsFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let mut updated = crate::database::mutations::update_database_property_options(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                    )
                    .map_err(refused("databasePropertyOptionsFailed"))?;
                    scope.rebuild_databases_or_warn(
                        &[request.database_id.as_str()],
                        &mut updated.warnings,
                    );
                    tracing::info!(
                        event = "update_database_property_options",
                        database_id = %request.database_id,
                        property_id = %request.property_id,
                        option_count = updated.options.len(),
                    );
                    Ok(updated)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn configure_database_rollup(
    app: tauri::AppHandle,
    request: ConfigureDatabaseRollupRequest,
) -> Result<ConfiguredDatabaseRollup, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databaseRollupConfigureFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let mut configured = crate::database::rollup_config::configure_database_rollup(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                    )
                    .map_err(refused("databaseRollupConfigureFailed"))?;
                    scope.rebuild_databases_or_warn(
                        &[request.database_id.as_str()],
                        &mut configured.warnings,
                    );
                    Ok(configured)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn apply_database_value_batch(
    app: tauri::AppHandle,
    request: DatabaseValueBatchRequest,
) -> Result<DatabaseValueBatchResult, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databaseValueBatchFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let mutation_state = app.state::<DatabaseMutationState>();
            let watcher = app.state::<WatcherState>();
            let history = app.state::<DatabaseHistoryState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    mutation_state.reset_for_generation(scope.generation);
                    let cached = mutation_state
                        .get(scope.generation, &request)
                        .map_err(refused("databaseValueBatchFailed"))?;
                    let mut result = match cached {
                        Some(result) => result,
                        None => crate::database::mutations::apply_value_batch_typed(
                            &scope.active.root,
                            &watcher.self_writes,
                            &request,
                            Some(&history),
                        )
                        .map_err(|error| refused("databaseValueBatchFailed")(error.into()))?,
                    };
                    // A remembered result may carry the old full-rebuild warning; this call refreshes
                    // only the touched rows and reports its own outcome.
                    result
                        .warnings
                        .retain(|warning| !ProjectionWarning::ProjectionRebuild.is(warning));
                    let note_ids = request
                        .cells
                        .iter()
                        .map(|cell| cell.note_id.clone())
                        .collect::<std::collections::HashSet<_>>()
                        .into_iter()
                        .collect::<Vec<_>>();
                    if let ProjectionOutcome::Failed(error) =
                        scope.refresh_values(&request.database_id, &note_ids)
                    {
                        ProjectionWarning::IncrementalUpdate(error.message)
                            .push_into(&mut result.warnings);
                    }
                    tracing::info!(
                        event = "apply_database_value_batch",
                        database_id = %request.database_id,
                        updates_count = request.cells.len(),
                    );
                    mutation_state.remember(scope.generation, request, result.clone());
                    Ok(result)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn update_database_relation_value(
    app: tauri::AppHandle,
    request: UpdateDatabaseRelationValueRequest,
) -> Result<UpdateDatabaseRelationValueResult, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "updateDatabaseRelationValueFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            let history = app.state::<DatabaseHistoryState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let mut result = crate::database::mutations::update_database_relation_value(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                        Some(&history),
                    )
                    .map_err(refused("updateDatabaseRelationValueFailed"))?;
                    let projection =
                        crate::database::projection::update_relation_values_incremental(
                            &scope.active.connection,
                            &scope.active.root,
                            &result.affected_notes,
                        );
                    if let Some(report) = projection.projection {
                        scope.set_projection(&report);
                    }
                    result.warnings.extend(projection.warnings);
                    Ok(result)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn undo_database_mutation(
    app: tauri::AppHandle,
    database_id: String,
    delete_mode: crate::recycle_bin::DeleteMode,
    unsaved_paths: Vec<String>,
) -> Result<DatabaseUndoRedoResult, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "undoDatabaseMutationFailed",
        move |app, generation, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            let history = app.state::<DatabaseHistoryState>();
            if let HistoryTop::Created(row) = history.top_undo(&database_id) {
                // The creation of a row: removed through the app's own restorable deletion, or refused.
                let (result, removal) = super::database_row_history::undo_created_row_locked(
                    &context,
                    &runtime,
                    &watcher,
                    &history,
                    &database_id,
                    &row,
                    delete_mode,
                    &unsaved_paths,
                )?;
                if removal.is_some() {
                    run_database_exclusive_under_gate(
                        &context,
                        &gate,
                        &runtime,
                        Some(generation),
                        |scope| {
                            let mut warnings = Vec::new();
                            scope.rebuild_databases_or_warn(&[database_id.as_str()], &mut warnings);
                            Ok(())
                        },
                    )?;
                }
                drop(gate);
                if let Some(removal) = &removal {
                    super::mutations::notify_structural_mutation(app, &context, removal);
                    notify_database_written(app, generation, &result);
                }
                return Ok(result);
            }
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let result = history
                        .undo(&scope.active.root, &watcher.self_writes, &database_id)
                        .map_err(refused("undoDatabaseMutationFailed"))?;
                    scope.refresh_after_history(&database_id, &result);
                    Ok(result)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn redo_database_mutation(
    app: tauri::AppHandle,
    database_id: String,
) -> Result<DatabaseUndoRedoResult, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "redoDatabaseMutationFailed",
        move |app, generation, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            let history = app.state::<DatabaseHistoryState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    if let HistoryTop::Created(row) = history.top_redo(&database_id) {
                        return super::database_row_history::redo_created_row(
                            scope,
                            &watcher,
                            &history,
                            &database_id,
                            &row,
                        );
                    }
                    let result = history
                        .redo(&scope.active.root, &watcher.self_writes, &database_id)
                        .map_err(refused("redoDatabaseMutationFailed"))?;
                    scope.refresh_after_history(&database_id, &result);
                    Ok(result)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub fn get_database_history_status(
    history: tauri::State<'_, DatabaseHistoryState>,
    database_id: String,
) -> Result<DatabaseHistoryStatus, DatabaseError> {
    Ok(history.status(&database_id))
}

#[tauri::command]
#[specta::specta]
pub async fn create_database_row(
    app: tauri::AppHandle,
    request: CreateDatabaseRowRequest,
) -> Result<CreatedDatabaseRow, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databaseRowCreateFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            let history = app.state::<DatabaseHistoryState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    // The app's creation is a step of the database's undo history; the CLI, MCP and agents
                    // call the core directly and never enter it.
                    let mut created = crate::database::rows::create_database_row_recorded(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                        &history,
                    )
                    .map_err(refused("databaseRowCreateFailed"))?;
                    scope.index_created_row(&mut created);
                    scope.rebuild_databases_or_warn(
                        &[request.database_id.as_str()],
                        &mut created.warnings,
                    );
                    tracing::info!(
                        event = "create_database_row",
                        database_id = %request.database_id,
                        title = %request.title,
                        row_id = %created.note_id,
                    );
                    Ok(created)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn duplicate_database_row(
    app: tauri::AppHandle,
    request: DuplicateDatabaseRowRequest,
) -> Result<CreatedDatabaseRow, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databaseRowDuplicateFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            let history = app.state::<DatabaseHistoryState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let mut created = crate::database::rows::duplicate_database_row_recorded(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                        &history,
                    )
                    .map_err(refused("databaseRowDuplicateFailed"))?;
                    scope.index_created_row(&mut created);
                    scope.rebuild_databases_or_warn(
                        &[request.database_id.as_str()],
                        &mut created.warnings,
                    );
                    tracing::info!(
                        event = "duplicate_database_row",
                        database_id = %request.database_id,
                        source_row_id = %request.note_id,
                        row_id = %created.note_id,
                    );
                    Ok(created)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn import_database_asset(
    app: tauri::AppHandle,
    request: ImportDatabaseAssetRequest,
) -> Result<ImportedDatabaseAsset, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databaseAssetImportFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    crate::database::assets::import_database_asset(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                    )
                    .map_err(refused("databaseAssetImportFailed"))
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn resolve_database_asset_paths(
    app: tauri::AppHandle,
    request: ResolveDatabaseAssetPathsRequest,
) -> Result<ResolvedDatabaseAssetPaths, DatabaseError> {
    blocking_db("databaseAssetResolveFailed", move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        run_database_read(
            &context,
            &runtime,
            Some(request.expected_generation),
            |scope| {
                crate::database::assets::resolve_database_asset_paths(&scope.active.root, &request)
                    .map_err(refused("databaseAssetResolveFailed"))
            },
        )
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn search_relation_candidates(
    app: tauri::AppHandle,
    request: SearchRelationCandidatesRequest,
) -> Result<RelationCandidatePage, DatabaseError> {
    blocking_db("relationSearchFailed", move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        run_database_read(
            &context,
            &runtime,
            Some(request.expected_generation),
            |scope| {
                crate::database::relation_lookup::search_relation_candidates(
                    &scope.active.connection,
                    &request,
                )
                .map_err(refused("relationSearchFailed"))
            },
        )
    })
    .await
}

/// The instructions for an agent that works in a database, the text `amby db guide` prints: one
/// function of the core serves both. A read; it writes nothing.
#[tauri::command]
#[specta::specta]
pub async fn get_database_agent_guide(
    app: tauri::AppHandle,
    expected_generation: u64,
    database_id: String,
) -> Result<crate::database::agent_guide::AgentGuide, DatabaseError> {
    blocking_db("databaseGuideFailed", move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        run_database_read(&context, &runtime, Some(expected_generation), |scope| {
            amby_core::vault_tools::database_guide::read(&scope.active.root, &database_id).map_err(
                |code| {
                    DatabaseError::refused(
                        "databaseGuideFailed",
                        Refusal::new(FailureReason::Failed, code),
                    )
                },
            )
        })
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn resolve_record_references(
    app: tauri::AppHandle,
    request: ResolveRecordReferencesRequest,
) -> Result<ResolvedRecordReferences, DatabaseError> {
    blocking_db("recordReferenceResolveFailed", move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        run_database_read(
            &context,
            &runtime,
            Some(request.expected_generation),
            |scope| {
                crate::database::relation_lookup::resolve_record_references(
                    &scope.active.connection,
                    &request,
                )
                .map_err(refused("recordReferenceResolveFailed"))
            },
        )
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn sync_database_yaml(
    app: tauri::AppHandle,
    request: DatabaseYamlSyncRequest,
) -> Result<DatabaseYamlSyncResult, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databaseYamlSyncFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let result = crate::database::yaml_sync::sync_note(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                    )
                    .map_err(refused("databaseYamlSyncFailed"))?;
                    if result.changed {
                        scope.rebuild();
                    }
                    Ok(result)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn resolve_database_yaml_conflict(
    app: tauri::AppHandle,
    request: DatabaseYamlResolveRequest,
) -> Result<DatabaseYamlSyncResult, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databaseYamlConflictResolutionFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let result = crate::database::yaml_sync::resolve_yaml_conflict(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                    )
                    .map_err(refused("databaseYamlConflictResolutionFailed"))?;
                    if result.changed {
                        scope.rebuild();
                    }
                    Ok(result)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn get_database_view(
    app: tauri::AppHandle,
    request: DatabaseViewRequest,
) -> Result<DatabaseViewDocument, DatabaseError> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        run_database_read(
            &context,
            &runtime,
            Some(request.expected_generation),
            |scope| {
                crate::database::views::get_view(&scope.active.root, &request)
                    .map_err(refused("databaseViewReadFailed"))
            },
        )
    })
    .await
    .map_err(|error| DatabaseError::failed("databaseViewReadFailed", error.to_string()))?
}

#[tauri::command]
#[specta::specta]
pub async fn create_database_view(
    app: tauri::AppHandle,
    request: CreateDatabaseViewRequest,
) -> Result<DatabaseViewDocument, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databaseViewCreateFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let result = crate::database::views::create_view(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                    )
                    .map_err(refused("databaseViewCreateFailed"))?;
                    scope.refresh_views(&request.database_id);
                    Ok(result)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn rename_database_view(
    app: tauri::AppHandle,
    request: RenameDatabaseViewRequest,
) -> Result<DatabaseViewMutationResult, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databaseViewRenameFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let result = crate::database::views::rename_view(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                    )
                    .map_err(refused("databaseViewRenameFailed"))?;
                    scope.refresh_views(&request.database_id);
                    Ok(result)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn update_database_view_config(
    app: tauri::AppHandle,
    request: UpdateDatabaseViewConfigRequest,
) -> Result<DatabaseViewMutationResult, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databaseViewUpdateFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let result = crate::database::views::update_view_config(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                    )
                    .map_err(refused("databaseViewUpdateFailed"))?;
                    scope.refresh_views(&request.database_id);
                    Ok(result)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn duplicate_database_view(
    app: tauri::AppHandle,
    request: DatabaseViewRequest,
) -> Result<DatabaseViewDocument, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databaseViewDuplicateFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let result = crate::database::views::duplicate_view(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                    )
                    .map_err(refused("databaseViewDuplicateFailed"))?;
                    scope.refresh_views(&request.database_id);
                    Ok(result)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_database_view(
    app: tauri::AppHandle,
    request: DeleteDatabaseViewRequest,
) -> Result<DatabaseViewMutationResult, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databaseViewDeleteFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let result = crate::database::views::delete_view(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                    )
                    .map_err(refused("databaseViewDeleteFailed"))?;
                    scope.refresh_views(&request.database_id);
                    Ok(result)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn reorder_database_views(
    app: tauri::AppHandle,
    request: ReorderDatabaseViewsRequest,
) -> Result<DatabaseViewMutationResult, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databaseViewReorderFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let result = crate::database::views::reorder_views(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                    )
                    .map_err(refused("databaseViewReorderFailed"))?;
                    scope.refresh_views(&request.database_id);
                    Ok(result)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn set_default_database_view(
    app: tauri::AppHandle,
    request: DatabaseViewRequest,
) -> Result<DatabaseViewMutationResult, DatabaseError> {
    super::mutation_queue::vault_mutation_db(
        app,
        "databaseViewDefaultFailed",
        move |app, _gen, gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let runtime = app.state::<DatabaseRuntimeState>();
            let watcher = app.state::<WatcherState>();
            run_database_mutation_under_gate(
                &context,
                gate,
                &runtime,
                Some(request.expected_generation),
                &|generation, result| notify_database_written(app, generation, result),
                |scope| {
                    let result = crate::database::views::set_default_view(
                        &scope.active.root,
                        &watcher.self_writes,
                        &request,
                    )
                    .map_err(refused("databaseViewDefaultFailed"))?;
                    scope.refresh_views(&request.database_id);
                    Ok(result)
                },
            )
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn list_databases(app: tauri::AppHandle) -> Result<Vec<DatabaseSummary>, DatabaseError> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        whole_vault_reads::list(
            &app.state::<VaultContext>(),
            &app.state::<DatabaseRuntimeState>(),
            discovery::discover_database_listing,
        )
    })
    .await
    .map_err(|error| DatabaseError::failed("discoveryFailed", error.to_string()))?
}

#[tauri::command]
#[specta::specta]
pub async fn get_database_note_context(
    app: tauri::AppHandle,
    note_id: String,
) -> Result<Option<DatabaseNoteContext>, DatabaseError> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        database_note_context_inner(&context, &runtime, note_id)
    })
    .await
    .map_err(|error| DatabaseError::failed("queryFailed", error.to_string()))?
}

/// The body of `get_database_note_context` without the Tauri state wrappers, so a test can ask it
/// right after a real move.
pub(crate) fn database_note_context_inner(
    context: &VaultContext,
    runtime: &DatabaseRuntimeState,
    note_id: String,
) -> Result<Option<DatabaseNoteContext>, DatabaseError> {
    let state = runtime.state(active_generation(context));
    if !state.enabled {
        return Err(DatabaseError::ModuleDisabled);
    }
    let vault_generation = state.vault_generation.ok_or(DatabaseError::VaultNotOpen)?;
    if ulid::Ulid::from_string(&note_id).is_err() {
        return Err(DatabaseError::refused(
            "invalidNoteId",
            Refusal::new(
                FailureReason::InvalidValue,
                "noteId must be a canonical ULID",
            ),
        ));
    }
    let active = context.conn.lock_or_recover();
    let active = active.as_ref().ok_or(DatabaseError::VaultNotOpen)?;
    summary::database_note_context(&active.connection, vault_generation, &note_id)
}

#[tauri::command]
#[specta::specta]
pub async fn query_database(
    app: tauri::AppHandle,
    request: DatabaseQueryRequest,
) -> Result<DatabaseQueryResult, DatabaseError> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        run_database_read(
            &context,
            &runtime,
            Some(request.expected_generation),
            |scope| {
                crate::database::query::query_database(&scope.active.connection, &request)
                    .map_err(Into::into)
            },
        )
    })
    .await
    .map_err(|error| DatabaseError::failed("queryFailed", error.to_string()))?
}

#[tauri::command]
#[specta::specta]
pub async fn aggregate_database(
    app: tauri::AppHandle,
    request: DatabaseAggregateRequest,
) -> Result<DatabaseAggregateResult, DatabaseError> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        run_database_read(
            &context,
            &runtime,
            Some(request.expected_generation),
            |scope| {
                crate::database::query::aggregate_database(&scope.active.connection, &request)
                    .map_err(Into::into)
            },
        )
    })
    .await
    .map_err(|error| DatabaseError::failed("aggregateFailed", error.to_string()))?
}
