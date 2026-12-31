//! IPC boundary of the creative workshop layer. Commands only check the vault
//! generation and the database module, then call `project::`; they hold the
//! mutation gate while a workshop, story or section is written.

use crate::database::history::DatabaseHistoryState;
use crate::database::model::ProjectionVersion;
use crate::database::mutation_run::active_generation;
use crate::database::runtime_state::DatabaseRuntimeState;
use crate::lock_util::LockExt;
use crate::project::complete;
use crate::project::create::{self, Env};
use crate::project::dossier_template;
use crate::project::index;
use crate::project::links;
use crate::project::model::{
    AddStoryLinksRequest, AddTextStatusRequest, AddedStoryLinks, AddedTextStatus,
    CompleteWorkshopRequest, CompletedWorkshop, CreateStoryRequest, CreateTextPageRequest,
    CreateWorkshopEntityRequest, CreateWorkshopSectionRequest, CreatedStory, CreatedTextPage,
    CreatedWorkshop, CreatedWorkshopEntity, CreatedWorkshopSectionResult, DossierTemplate,
    EnsurePlotLinksRequest, EnsuredPlotLinks, InitWorkshopRequest, MoveTextPageRequest,
    MovedTextPage, NotebookCatalog, ProjectCatalog, ProjectError, RemoveWorkshopSectionRequest,
    RemovedWorkshopSection, ReorderWorkshopSectionsRequest, ReorderedWorkshopSections,
    RestoreStoryFileRequest, RestoredStoryFile, StoryRestorePreview, UpdateDossierTemplateRequest,
    UpdateTextLevelsRequest, UpdateWorkshopRequest, UpdatedDossierTemplate, UpdatedTextLevels,
    UpdatedWorkshop,
};
use crate::project::notebooks;
use crate::project::references::{self, NoteReference};
use crate::project::settings;
use crate::project::story_restore;
use crate::project::text;
use crate::project::text_stats::{self, TextPageStat};
use crate::project::workshop_import::{self, WorkshopImportRequest, WorkshopImportResult};
use crate::vault_context::VaultContext;
use crate::watcher::WatcherState;

/// Creative workshops are made of databases, so they follow the database module: with
/// the module off the files stay readable as ordinary folders and notes.
fn require_enabled(runtime: &DatabaseRuntimeState, generation: u64) -> Result<(), ProjectError> {
    if runtime.state(Some(generation)).enabled {
        Ok(())
    } else {
        Err(ProjectError::ModuleDisabled)
    }
}

fn check_generation(context: &VaultContext, expected: u64) -> Result<u64, ProjectError> {
    let actual = active_generation(context).ok_or(ProjectError::VaultNotOpen)?;
    if actual != expected {
        return Err(ProjectError::VaultGenerationConflict {
            actual_generation: actual,
        });
    }
    Ok(actual)
}

async fn blocking_project<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, ProjectError> + Send + 'static,
) -> Result<T, ProjectError> {
    super::run_blocking(
        |detail| ProjectError::failed("projectCommandFailed", detail),
        work,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn list_projects(app: tauri::AppHandle) -> Result<ProjectCatalog, ProjectError> {
    blocking_project(move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let generation = active_generation(&context).ok_or(ProjectError::VaultNotOpen)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        index::load_catalog(&active.connection, &active.root, active.generation)
            .map_err(|message| ProjectError::failed("projectIndexFailed", message))
    })
    .await
}

/// Rebuilds the workshop projection from the files, then returns the catalog.
/// The interface calls this after a `project:changed` event.
#[tauri::command]
#[specta::specta]
pub async fn refresh_projects(
    app: tauri::AppHandle,
    expected_generation: u64,
) -> Result<ProjectCatalog, ProjectError> {
    super::mutation_queue::vault_mutation_project(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let generation = check_generation(&context, expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        index::rebuild_project_index(&active.connection, &active.root)
            .and_then(|_| index::load_catalog(&active.connection, &active.root, generation))
            .map_err(|message| ProjectError::failed("projectIndexFailed", message))
    })
    .await
}

/// Publishes what a write changed: the new databases first (sections resolve
/// through them), then the project index. A failure is a warning, never a loss.
fn refresh_after_write(
    active: &crate::vault_context::ActiveVault,
    runtime: &DatabaseRuntimeState,
    generation: u64,
    warnings: &mut Vec<String>,
) {
    match crate::database::projection::rebuild_database_projection(&active.connection, &active.root)
    {
        Ok(report) => {
            runtime.set_projection(
                generation,
                Some(ProjectionVersion {
                    epoch: report.epoch,
                    seq: report.seq,
                }),
            );
        }
        Err(error) => {
            tracing::warn!(event = "database_projection_rebuild_failed", %error);
            warnings.push("Projection rebuild required".to_owned());
        }
    }
    if let Err(error) = index::rebuild_project_index(&active.connection, &active.root) {
        tracing::warn!(event = "project_index_rebuild_failed", %error);
        warnings.push("Project index rebuild required".to_owned());
    }
}

/// Makes the workshop of the vault at one folder: the folder, its marker and all seven bases
/// with every link between them, as one journaled operation.
#[tauri::command]
#[specta::specta]
pub async fn init_workshop(
    app: tauri::AppHandle,
    request: InitWorkshopRequest,
) -> Result<CreatedWorkshop, ProjectError> {
    super::mutation_queue::vault_mutation_project(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        let generation = check_generation(&context, request.expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        let env = Env {
            vault: &active.root,
            watcher: &watcher.self_writes,
        };
        let mut created = create::init_workshop(&env, &request)?;
        if !created.replayed {
            refresh_after_write(active, &runtime, generation, &mut created.warnings);
        }
        Ok(created)
    })
    .await
}

/// Adds the bases and links a workshop of the earlier stages lacks (see `project::complete`).
#[tauri::command]
#[specta::specta]
pub async fn complete_workshop(
    app: tauri::AppHandle,
    request: CompleteWorkshopRequest,
) -> Result<CompletedWorkshop, ProjectError> {
    super::mutation_queue::vault_mutation_project(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        let generation = check_generation(&context, request.expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        let env = Env {
            vault: &active.root,
            watcher: &watcher.self_writes,
        };
        // Every step is written to the files; the index is read again once, at the end, and also
        // after a step that failed halfway, so the panel shows what is there.
        let outcome = complete::complete_workshop(&env, &request);
        let mut warnings = Vec::new();
        refresh_after_write(active, &runtime, generation, &mut warnings);
        let mut completed = outcome?;
        completed.warnings.extend(warnings);
        Ok(completed)
    })
    .await
}

/// The vault-relative form of a folder picked in a dialog, checked in Rust: it must exist, lie
/// inside the open vault and be usable as a workshop folder.
#[tauri::command]
#[specta::specta]
pub async fn resolve_workshop_folder(
    app: tauri::AppHandle,
    picked_path: String,
) -> Result<String, ProjectError> {
    blocking_project(move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        create::workshop_folder_of(&active.root, &picked_path)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn create_story(
    app: tauri::AppHandle,
    request: CreateStoryRequest,
) -> Result<CreatedStory, ProjectError> {
    super::mutation_queue::vault_mutation_project(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        let generation = check_generation(&context, request.expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        let env = Env {
            vault: &active.root,
            watcher: &watcher.self_writes,
        };
        let mut created = create::create_story(&env, &request)?;
        if !created.replayed {
            // Also index the card note into vault index
            let card_path = active.root.join(&created.card_path);
            if let Ok(source) = std::fs::read_to_string(&card_path) {
                let _ = crate::vault_index::index_update_note(
                    &active.connection,
                    &active.root,
                    &card_path,
                    &source,
                );
            }
            refresh_after_write(active, &runtime, generation, &mut created.warnings);
        }
        Ok(created)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn create_workshop_section(
    app: tauri::AppHandle,
    request: CreateWorkshopSectionRequest,
) -> Result<CreatedWorkshopSectionResult, ProjectError> {
    super::mutation_queue::vault_mutation_project(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        let generation = check_generation(&context, request.expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        let env = Env {
            vault: &active.root,
            watcher: &watcher.self_writes,
        };
        let mut created = create::create_workshop_section(&env, &request)?;
        if !created.replayed {
            refresh_after_write(active, &runtime, generation, &mut created.warnings);
        }
        Ok(created)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn create_text_page(
    app: tauri::AppHandle,
    request: CreateTextPageRequest,
) -> Result<CreatedTextPage, ProjectError> {
    super::mutation_queue::vault_mutation_project(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        let generation = check_generation(&context, request.expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        let env = Env {
            vault: &active.root,
            watcher: &watcher.self_writes,
        };
        let mut created = text::create_page(&env, &active.connection, &request)?;
        let note_path = std::path::Path::new(&created.note_path);
        let indexed = std::fs::read_to_string(note_path)
            .map_err(|error| error.to_string())
            .and_then(|source| {
                crate::vault_index::index_update_note(
                    &active.connection,
                    &active.root,
                    note_path,
                    &source,
                )
                .map_err(String::from)
            });
        if let Err(error) = indexed {
            tracing::warn!(event = "text_page_index_update_failed", %error);
            active
                .index_health
                .set(crate::model::IndexState::RebuildRequired);
            created
                .warnings
                .push("Note index rebuild required".to_owned());
        }
        match crate::database::projection::rebuild_database_projection(
            &active.connection,
            &active.root,
        ) {
            Ok(report) => {
                runtime.set_projection(
                    generation,
                    Some(ProjectionVersion {
                        epoch: report.epoch,
                        seq: report.seq,
                    }),
                );
            }
            Err(error) => {
                tracing::warn!(event = "database_projection_rebuild_failed", %error);
                created
                    .warnings
                    .push("Projection rebuild required".to_owned());
            }
        }
        Ok(created)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn move_text_page(
    app: tauri::AppHandle,
    request: MoveTextPageRequest,
) -> Result<MovedTextPage, ProjectError> {
    super::mutation_queue::vault_mutation_project(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        let history = app.state::<DatabaseHistoryState>();
        let generation = check_generation(&context, request.expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        let env = Env {
            vault: &active.root,
            watcher: &watcher.self_writes,
        };
        let mut moved = text::move_page(&env, &active.connection, Some(&history), &request)?;
        match crate::database::projection::update_database_values_incremental(
            &active.connection,
            &active.root,
            &moved.database_id,
            std::slice::from_ref(&moved.note_id),
        ) {
            Ok(report) => {
                runtime.set_projection(
                    generation,
                    Some(ProjectionVersion {
                        epoch: report.epoch,
                        seq: report.seq,
                    }),
                );
            }
            Err(error) => {
                tracing::warn!(event = "database_projection_rebuild_failed", %error);
                moved
                    .warnings
                    .push(format!("Incremental projection update required: {error}"));
            }
        }
        Ok(moved)
    })
    .await
}

/// The relations of one note in both directions, for the dossier. Read-only.
#[tauri::command]
#[specta::specta]
pub async fn list_note_references(
    app: tauri::AppHandle,
    note_id: String,
) -> Result<Vec<NoteReference>, ProjectError> {
    blocking_project(move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let generation = active_generation(&context).ok_or(ProjectError::VaultNotOpen)?;
        require_enabled(&runtime, generation)?;
        if ulid::Ulid::from_string(&note_id).is_err() {
            return Err(ProjectError::failed(
                "invalidNoteId",
                "noteId must be a canonical ULID",
            ));
        }
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        references::list_references(&active.connection, &note_id)
    })
    .await
}

/// Words and last-change time of every page of one database, from the note index. Read-only.
#[tauri::command]
#[specta::specta]
pub async fn list_text_stats(
    app: tauri::AppHandle,
    database_id: String,
) -> Result<Vec<TextPageStat>, ProjectError> {
    blocking_project(move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let generation = active_generation(&context).ok_or(ProjectError::VaultNotOpen)?;
        require_enabled(&runtime, generation)?;
        if database_id.is_empty() || database_id.len() > 128 {
            return Err(ProjectError::failed(
                "invalidDatabaseId",
                "databaseId must be a database ID",
            ));
        }
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        text_stats::list_text_stats(&active.connection, &database_id)
    })
    .await
}

/// The notebooks (folders) of one base, read from the disk. Read-only; empty ones are listed too.
#[tauri::command]
#[specta::specta]
pub async fn list_notebooks(
    app: tauri::AppHandle,
    database_id: String,
) -> Result<NotebookCatalog, ProjectError> {
    blocking_project(move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let generation = active_generation(&context).ok_or(ProjectError::VaultNotOpen)?;
        require_enabled(&runtime, generation)?;
        if database_id.is_empty() || database_id.len() > 128 {
            return Err(ProjectError::failed(
                "invalidDatabaseId",
                "databaseId must be a database ID",
            ));
        }
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        notebooks::list_notebooks_of(&active.connection, &active.root, &database_id)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn update_workshop(
    app: tauri::AppHandle,
    request: UpdateWorkshopRequest,
) -> Result<UpdatedWorkshop, ProjectError> {
    super::mutation_queue::vault_mutation_project(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        let generation = check_generation(&context, request.expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        let env = Env {
            vault: &active.root,
            watcher: &watcher.self_writes,
        };
        let mut updated = settings::update_workshop(&env, &request)?;
        if !updated.replayed {
            if let Err(error) = index::rebuild_project_index(&active.connection, &active.root) {
                tracing::warn!(event = "project_index_rebuild_failed", %error);
                updated
                    .warnings
                    .push("Project index rebuild required".to_owned());
            }
        }
        Ok(updated)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn remove_workshop_section(
    app: tauri::AppHandle,
    request: RemoveWorkshopSectionRequest,
) -> Result<RemovedWorkshopSection, ProjectError> {
    super::mutation_queue::vault_mutation_project(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        let generation = check_generation(&context, request.expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        let env = Env {
            vault: &active.root,
            watcher: &watcher.self_writes,
        };
        let mut removed = settings::remove_workshop_section(&env, &request)?;
        if !removed.replayed {
            if let Err(error) = index::rebuild_project_index(&active.connection, &active.root) {
                tracing::warn!(event = "project_index_rebuild_failed", %error);
                removed
                    .warnings
                    .push("Project index rebuild required".to_owned());
            }
        }
        Ok(removed)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn reorder_workshop_sections(
    app: tauri::AppHandle,
    request: ReorderWorkshopSectionsRequest,
) -> Result<ReorderedWorkshopSections, ProjectError> {
    super::mutation_queue::vault_mutation_project(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        let generation = check_generation(&context, request.expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        let env = Env {
            vault: &active.root,
            watcher: &watcher.self_writes,
        };
        let mut reordered = settings::reorder_workshop_sections(&env, &request)?;
        if !reordered.replayed {
            if let Err(error) = index::rebuild_project_index(&active.connection, &active.root) {
                tracing::warn!(event = "project_index_rebuild_failed", %error);
                reordered
                    .warnings
                    .push("Project index rebuild required".to_owned());
            }
        }
        Ok(reordered)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn update_text_levels(
    app: tauri::AppHandle,
    request: UpdateTextLevelsRequest,
) -> Result<UpdatedTextLevels, ProjectError> {
    super::mutation_queue::vault_mutation_project(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        let generation = check_generation(&context, request.expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        let env = Env {
            vault: &active.root,
            watcher: &watcher.self_writes,
        };
        let mut updated = settings::update_text_levels(&env, Some(&active.connection), &request)?;
        if !updated.replayed {
            refresh_after_write(active, &runtime, generation, &mut updated.warnings);
        }
        Ok(updated)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn add_text_status(
    app: tauri::AppHandle,
    request: AddTextStatusRequest,
) -> Result<AddedTextStatus, ProjectError> {
    super::mutation_queue::vault_mutation_project(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        let generation = check_generation(&context, request.expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        let env = Env {
            vault: &active.root,
            watcher: &watcher.self_writes,
        };
        let mut added = settings::add_text_status(&env, &request)?;
        if !added.replayed {
            refresh_after_write(active, &runtime, generation, &mut added.warnings);
        }
        Ok(added)
    })
    .await
}

/// What rebuilding the lost `amby-story.json` of a story folder would write, or why it is not safe.
/// Writes nothing.
#[tauri::command]
#[specta::specta]
pub async fn preview_story_restore(
    app: tauri::AppHandle,
    expected_generation: u64,
    folder_path: String,
) -> Result<StoryRestorePreview, ProjectError> {
    blocking_project(move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        let _mutation_guard = context.mutation_gate.lock_or_recover();
        let generation = check_generation(&context, expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        let env = Env {
            vault: &active.root,
            watcher: &watcher.self_writes,
        };
        story_restore::preview(&env, &active.connection, &folder_path)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn restore_story_file(
    app: tauri::AppHandle,
    request: RestoreStoryFileRequest,
) -> Result<RestoredStoryFile, ProjectError> {
    super::mutation_queue::vault_mutation_project(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        let generation = check_generation(&context, request.expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        let env = Env {
            vault: &active.root,
            watcher: &watcher.self_writes,
        };
        let mut restored = story_restore::restore(&env, &active.connection, &request)?;
        refresh_after_write(active, &runtime, generation, &mut restored.warnings);
        Ok(restored)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn add_story_links(
    app: tauri::AppHandle,
    request: AddStoryLinksRequest,
) -> Result<AddedStoryLinks, ProjectError> {
    super::mutation_queue::vault_mutation_project(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        let generation = check_generation(&context, request.expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        let env = Env {
            vault: &active.root,
            watcher: &watcher.self_writes,
        };
        let mut added = links::add_story_links(&env, &request)?;
        if !added.replayed {
            refresh_after_write(active, &runtime, generation, &mut added.warnings);
        }
        Ok(added)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn ensure_plot_links(
    app: tauri::AppHandle,
    request: EnsurePlotLinksRequest,
) -> Result<EnsuredPlotLinks, ProjectError> {
    super::mutation_queue::vault_mutation_project(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        let generation = check_generation(&context, request.expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        let env = Env {
            vault: &active.root,
            watcher: &watcher.self_writes,
        };
        let mut ensured = links::ensure_plot_links(&env, &request)?;
        if !ensured.replayed && ensured.changed {
            refresh_after_write(active, &runtime, generation, &mut ensured.warnings);
        }
        Ok(ensured)
    })
    .await
}

/// The page template of a section with its dossier layout, read from its manifest. Read-only.
#[tauri::command]
#[specta::specta]
pub async fn get_dossier_template(
    app: tauri::AppHandle,
    database_id: String,
) -> Result<DossierTemplate, ProjectError> {
    blocking_project(move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let generation = active_generation(&context).ok_or(ProjectError::VaultNotOpen)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        dossier_template::get_dossier_template(&active.root, &database_id)
    })
    .await
}

/// Writes the dossier layout (sections, hints, fields) of a section's template and its body.
#[tauri::command]
#[specta::specta]
pub async fn update_dossier_template(
    app: tauri::AppHandle,
    request: UpdateDossierTemplateRequest,
) -> Result<UpdatedDossierTemplate, ProjectError> {
    super::mutation_queue::vault_mutation_project(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        let generation = check_generation(&context, request.expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        let env = Env {
            vault: &active.root,
            watcher: &watcher.self_writes,
        };
        let mut updated = dossier_template::update_dossier_template(&env, &request)?;
        refresh_after_write(active, &runtime, generation, &mut updated.warnings);
        Ok(updated)
    })
    .await
}

/// A page of a world section, linked to a story in the same write when one is chosen.
#[tauri::command]
#[specta::specta]
pub async fn create_workshop_entity(
    app: tauri::AppHandle,
    request: CreateWorkshopEntityRequest,
) -> Result<CreatedWorkshopEntity, ProjectError> {
    super::mutation_queue::vault_mutation_project(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher = app.state::<WatcherState>();
        let generation = check_generation(&context, request.expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        let env = Env {
            vault: &active.root,
            watcher: &watcher.self_writes,
        };
        let mut created = links::create_entity(&env, &request)?;
        let note_path = std::path::Path::new(&created.note_path);
        let indexed = std::fs::read_to_string(note_path)
            .map_err(|error| error.to_string())
            .and_then(|source| {
                crate::vault_index::index_update_note(
                    &active.connection,
                    &active.root,
                    note_path,
                    &source,
                )
                .map_err(String::from)
            });
        if let Err(error) = indexed {
            tracing::warn!(event = "workshop_entity_index_update_failed", %error);
            active
                .index_health
                .set(crate::model::IndexState::RebuildRequired);
            created
                .warnings
                .push("Note index rebuild required".to_owned());
        }
        match crate::database::projection::rebuild_database_projection(
            &active.connection,
            &active.root,
        ) {
            Ok(report) => {
                runtime.set_projection(
                    generation,
                    Some(ProjectionVersion {
                        epoch: report.epoch,
                        seq: report.seq,
                    }),
                );
            }
            Err(error) => {
                tracing::warn!(event = "database_projection_rebuild_failed", %error);
                created
                    .warnings
                    .push("Projection rebuild required".to_owned());
            }
        }
        Ok(created)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn workshop_import(
    app: tauri::AppHandle,
    request: WorkshopImportRequest,
) -> Result<WorkshopImportResult, ProjectError> {
    super::mutation_queue::vault_mutation_project(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let generation = check_generation(&context, request.expected_generation)?;
        require_enabled(&runtime, generation)?;
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or(ProjectError::VaultNotOpen)?;
        workshop_import::run(&active.connection, &active.root, &request)
    })
    .await
}
