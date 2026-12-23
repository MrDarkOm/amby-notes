//! The native endpoint accepts only the currently active vault. The desktop
//! publication and its index refresh share the gate used by editor writes.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use amby_core::cli_ipc::{self, Action, Payload, Request};
use amby_core::structural;
use amby_core::vault_tools::modules::{Change, Snapshot};
use tauri::{Emitter, Manager};

use crate::lock_util::LockExt;
use crate::model::PathChange;
use crate::{app_data, vault_context::VaultContext, watcher};

pub fn start(app: &tauri::AppHandle) {
    let Ok(profile) = app_data::app_root(app) else {
        return;
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let Ok(mut listener) = cli_ipc::Listener::bind(&profile) else {
            return;
        };
        loop {
            let mut stream = match listener.accept().await {
                Ok(stream) => stream,
                Err(error)
                    if matches!(
                        error.kind(),
                        std::io::ErrorKind::PermissionDenied | std::io::ErrorKind::TimedOut
                    ) =>
                {
                    continue
                }
                Err(_) => break,
            };
            let Ok(request) = cli_ipc::read_request(&mut stream).await else {
                continue;
            };
            let result = match request {
                Ok(request) => {
                    let app = app.clone();
                    tauri::async_runtime::spawn_blocking(move || handle(&app, request))
                        .await
                        .unwrap_or(Err("desktopRequestInterrupted"))
                }
                Err(code) => Err(code),
            }
            .map_err(str::to_owned);
            let _ = cli_ipc::write_response(&mut stream, result).await;
        }
    });
}

pub(crate) fn handle(app: &tauri::AppHandle, request: Request) -> Result<Payload, &'static str> {
    let context = app.state::<VaultContext>();
    if matches!(request.action, Action::Status) {
        return Ok(Payload::Status {
            holds_lease: context.holds_desktop_lease(&request.vault),
        });
    }
    if let Action::SetModules { change } = &request.action {
        return set_modules(app, &context, &request.vault, change);
    }
    let _gate = context.mutation_gate.lock_or_recover();
    let active = context.conn.lock_or_recover();
    let active = active.as_ref().ok_or("vaultNotActive")?;
    if request.vault != active.root
        || active.root.canonicalize().ok().as_ref() != Some(&active.root)
    {
        return Err("vaultNotActive");
    }
    let root = &active.root;
    let generation = active.generation;
    let mut changed = HashSet::new();
    let mut moves = Vec::new();
    let mut archive_changed = false;
    let mut properties_changed = false;
    let result = if let Action::Tool {
        grant,
        request: tool,
    } = &request.action
    {
        if tool.required_module().is_some()
            && !app
                .state::<crate::database::runtime_state::DatabaseRuntimeState>()
                .state(Some(generation))
                .enabled
        {
            return Err("moduleDisabled");
        }
        let sync = app.state::<crate::sync::runtime::SyncRuntime>();
        let watcher = app.state::<watcher::WatcherState>();
        let index = Some(&active.connection);
        amby_core::vault_tools::execute(root, grant, tool, index, &watcher.self_writes, |changes| {
            sync.note_renames(root, changes);
            moves.extend_from_slice(changes);
        })
        .map(|published| {
            if let amby_core::vault_tools::Mutation::Delete { .. } = tool {
                // The removed root comes first; the notes inside it follow.
                if let Some(removed) = published.changed.first() {
                    crate::commands::mutations::forget_removed_workshops_in(
                        &active.connection,
                        root,
                        root,
                        removed,
                    );
                }
            }
            properties_changed = published.properties_changed;
            changed.extend(published.changed);
            archive_changed = published.archive_changed;
            Payload::Tool(published.output)
        })
    } else if let Action::RestoreVersion { path, id } = &request.action {
        amby_core::note_versions::restore_for_note(root, path, id, false).map(|output| {
            if output["restored"] == true {
                let restored_path = output["path"].as_str().unwrap_or(path);
                changed.insert(root.join(restored_path));
            }
            Payload::RestoreVersion(output)
        })
    } else {
        let recovered = structural::recover_desktop(root).map_err(|_| "recoveryRequired");
        if recovered != Ok(false) {
            changed.insert(root.clone());
        }
        recovered.and_then(|recovered| {
            let Some(operation) = request.action.operation() else {
                return Ok(Payload::Recovery(recovered));
            };
            let sync = app.state::<crate::sync::runtime::SyncRuntime>();
            let outcome = structural::execute_active(root, operation, |changes| {
                sync.note_renames(root, changes);
                moves.extend_from_slice(changes);
            });
            match &outcome {
                Ok(outcome) => {
                    if outcome.source != outcome.destination
                        || matches!(
                            request.action,
                            Action::Archive { .. } | Action::Restore { .. }
                        )
                    {
                        if !matches!(request.action, Action::Restore { .. }) {
                            changed.insert(root.join(&outcome.source));
                        }
                        if !matches!(request.action, Action::Archive { .. }) {
                            changed.insert(root.join(&outcome.destination));
                        }
                    }
                    changed.extend(outcome.rewritten_paths.iter().map(|path| root.join(path)));
                }
                Err("recoveryRequired") => {
                    changed.insert(root.clone());
                }
                Err(_) => {}
            }
            outcome.map(Payload::Mutation)
        })
    };
    // A tool never resumes a prior operation. Only its own partial
    // publication needs an immediate refresh.
    if matches!(result, Err("recoveryRequired")) && !moves.is_empty() {
        changed.insert(root.clone());
    }
    archive_changed |= matches!(
        request.action,
        Action::Archive { .. } | Action::Restore { .. } | Action::Recover
    );

    if !changed.is_empty() {
        active
            .index_changes
            .lock_or_recover()
            .extend(changed.iter().cloned());
        // Refresh before the gate opens to queued saves. The watcher keeps
        // the invalidation on failure so the renderer can retry the index.
        let refresh = if matches!(
            request.action,
            Action::Tool { .. } | Action::RestoreVersion { .. }
        ) {
            active.refresh_pending_index_without_assigning_ids()
        } else {
            active.refresh_pending_index()
        };
        if refresh.is_err() {
            active.index_changes.lock_or_recover().insert(root.clone());
        }
        publish_changes(
            app,
            root,
            generation,
            changed,
            &moves,
            archive_changed,
            &result,
        );
    }
    if properties_changed && result.is_ok() {
        // Property edits write `.amby`, which the file watcher does not report.
        crate::commands::properties::notify_properties_written(app, generation);
    }
    result
}

fn set_modules(
    app: &tauri::AppHandle,
    context: &VaultContext,
    vault: &Path,
    change: &Change,
) -> Result<Payload, &'static str> {
    let apply = |expected_generation: Option<u64>| {
        let _gate = context.mutation_gate.lock_or_recover();
        let active = context.conn.lock_or_recover();
        let active = active.as_ref().ok_or("vaultNotActive")?;
        if active.root != vault
            || vault.canonicalize().ok().as_deref() != Some(vault)
            || expected_generation.is_some_and(|generation| active.generation != generation)
        {
            return Err("vaultNotActive");
        }
        let snapshot = Snapshot::read(vault)?;
        // A migration publishes its workspace before finalizing the journal. Keep the
        // CLI change outside that rollback window.
        let outcome_path = amby_core::durable::guarded_path(
            vault,
            ".amby/migrations/preset-own-v1/outcome.json",
            "preset migration",
        )
        .map_err(|_| "moduleSettingsUnavailable")?;
        let migration_pending = std::fs::read(outcome_path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
            .is_some_and(|outcome| outcome["status"] == "in_progress");
        let result = if migration_pending {
            Err("presetMigrationRequired")
        } else {
            snapshot.apply(change)
        };
        Ok((active.generation, result))
    };
    if !context.holds_desktop_lease(vault) {
        return Err("vaultNotActive");
    }
    let (generation, mut result) = apply(None::<u64>)?;
    if matches!(result, Err("presetMigrationRequired")) && !change.dry_run {
        // The renderer owns preset migration. Request its normal open migration and
        // release the mutation gate so it can write its backup, outcome and workspace.
        let _ = app.emit_to("main", "workspace:preset-migration-requested", generation);
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while matches!(result, Err("presetMigrationRequired"))
            && std::time::Instant::now() < deadline
        {
            std::thread::sleep(std::time::Duration::from_millis(100));
            (_, result) = apply(Some(generation))?;
        }
    }
    let plan = result?;
    if !change.dry_run && plan.changed() {
        watcher::emit_workspace_config_changed(app, generation);
    }
    Ok(Payload::Modules(plan))
}

fn publish_changes(
    app: &tauri::AppHandle,
    root: &Path,
    generation: u64,
    changed: HashSet<PathBuf>,
    moves: &[PathChange],
    archive_changed: bool,
    result: &Result<Payload, &'static str>,
) {
    if result.is_ok() {
        crate::commands::mutations::emit_paths_moved(app, "cli", generation, moves.to_vec());
    }
    for path in changed {
        let kind = if path.exists() { "rename" } else { "remove" };
        watcher::emit_external_change(
            app,
            root,
            generation,
            watcher::VaultFileChangedPayload {
                kind: kind.to_owned(),
                path: crate::bundle::path_string(&path),
                generation,
            },
        );
    }
    // A moved directory may have contained a database or a workshop even
    // when the reported path itself does not look like a manifest.
    if let Some(change) = app.try_state::<crate::database::runtime_state::DatabaseRuntimeState>() {
        if change.state(Some(generation)).enabled {
            use crate::database::events::{DatabaseChangeKind, DatabaseChangedPayload};
            let _ = app.emit(
                "database:changed",
                DatabaseChangedPayload {
                    kind: DatabaseChangeKind::Container,
                    path: String::new(),
                    container_path: String::new(),
                    generation,
                    requires_full_rebuild: true,
                },
            );
        }
    }
    let _ = app.emit(
        "project:changed",
        crate::project::model::ProjectChangedPayload {
            kind: "folder",
            path: String::new(),
            generation,
        },
    );
    if archive_changed || result.is_err() {
        let _ = app.emit("amby:archive-changed", generation);
    }
}
