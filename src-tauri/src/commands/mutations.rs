use crate::lock_util::LockExt;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use crate::bundle::*;
use crate::database::runtime_state::DatabaseRuntimeState;
use crate::frontmatter;
use crate::model::*;
use crate::paths;
use crate::storage_error::{StorageError, StorageErrorCode};
use crate::vault_context::VaultContext;
use crate::vault_index;
use crate::watcher::{self, PathFingerprint, WatcherState};
use amby_core::icons_favorites::MovedFolderMetadata;
use amby_core::vault_tools::modules::{Module, Modules};

mod removal;

pub use removal::*;

pub fn mutation_paths(result: &FsMutationResult) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Some(primary) = &result.primary_path {
        paths.push(PathBuf::from(primary));
    }
    for change in &result.path_changes {
        if !change.old_path.is_empty() {
            paths.push(PathBuf::from(&change.old_path));
        }
        if !change.new_path.is_empty() {
            paths.push(PathBuf::from(&change.new_path));
        }
    }
    for deleted in &result.deleted_paths {
        paths.push(PathBuf::from(deleted));
    }
    paths.extend(result.also_touched.iter().cloned());
    paths
}

fn inspect_note_layers(path: &Path) -> Result<NoteLayers, StorageError> {
    let mut layers = NoteLayers::default();
    if path.is_dir() {
        let stem = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
        layers.note = path.join(format!("{stem}.md")).is_file();
        layers.canvas = path.join(format!("{stem}.canvas")).is_file();
        layers.sketch = path.join(format!("{stem}.excalidraw")).is_file();
        layers.database = path.join(format!("{stem}.json")).is_file()
            || path.join(format!("{stem}.database")).is_file()
            || path.join("ambd.json").is_file()
            || path.join("Metadata.md").is_file();
        return Ok(layers);
    }
    if !path.is_file() {
        return Ok(layers);
    }
    layers.note = path.extension().is_some_and(|ext| ext == "md");
    layers.canvas = path.extension().is_some_and(|ext| ext == "canvas");
    layers.sketch = path.extension().is_some_and(|ext| ext == "excalidraw");
    layers.database = path
        .extension()
        .is_some_and(|ext| ext == "json" || ext == "database")
        || path
            .file_name()
            .is_some_and(|n| n == "ambd.json" || n == "Metadata.md");

    let Some(parent) = path.parent() else {
        return Ok(layers);
    };
    let Some(parent_name) = parent.file_name().map(|s| s.to_string_lossy().to_string()) else {
        return Ok(layers);
    };
    let stem = if path.file_name().is_some_and(|n| n == "ambd.json") {
        parent_name.clone()
    } else {
        file_stem(path)?
    };
    if parent_name != stem {
        return Ok(layers);
    }
    layers.note = parent.join(format!("{stem}.md")).is_file();
    layers.canvas = parent.join(format!("{stem}.canvas")).is_file();
    layers.sketch = parent.join(format!("{stem}.excalidraw")).is_file();
    // Database layer: <stem>.json, <stem>.database, ambd.json, or legacy Metadata.md.
    layers.database = parent.join(format!("{stem}.json")).is_file()
        || parent.join(format!("{stem}.database")).is_file()
        || parent.join("ambd.json").is_file()
        || parent.join("Metadata.md").is_file();
    Ok(layers)
}

/// Register a rename/move plan before it publishes filesystem events. Each old
/// path must become missing and each new path must retain the old path's exact
/// fingerprint; no directory-wide marker is ever used.
pub(crate) fn prepare_path_changes(
    watcher_state: &WatcherState,
    changes: &[PathChange],
) -> crate::watcher::PreparedSelfWrite {
    let mut writes = Vec::new();
    for change in changes {
        if change.old_path.is_empty() || change.new_path.is_empty() {
            continue;
        }
        let old_path = PathBuf::from(&change.old_path);
        writes.push((old_path.clone(), PathFingerprint::Missing));
        writes.push((
            PathBuf::from(&change.new_path),
            watcher::path_fingerprint_for_move(&old_path),
        ));
    }
    watcher_state.self_writes.prepare_write(writes)
}

/// Register every exact result of note creation before the first directory or
/// file becomes visible to the platform watcher. This closes the notify race
/// that otherwise reports Amby's own freshly-created note as an external edit.
fn prepare_note_creation(
    watcher_state: &WatcherState,
    plan: &CreateNotePlan,
) -> crate::watcher::PreparedSelfWrite {
    let mut writes = vec![(
        plan.planned_note().to_path_buf(),
        watcher::fingerprint_for_bytes(plan.initial_source().as_bytes()),
    )];
    if let Some((original_note, bundle_dir, promoted_main)) = plan.promotion_paths() {
        writes.push((
            promoted_main,
            watcher::path_fingerprint_for_move(original_note),
        ));
        writes.push((original_note.to_path_buf(), PathFingerprint::Missing));
        writes.push((bundle_dir.to_path_buf(), PathFingerprint::Directory));
    }
    watcher_state.self_writes.prepare_write(writes)
}

/// A directory move produces notify events for the moved root and for the
/// directories that lose, gain, or contain that root. Register those exact
/// directories as part of the move plan so the watcher does not trigger a
/// second full tree refresh while the optimistic tree is already in place.
fn prepare_move_paths(
    watcher_state: &WatcherState,
    vault: &Path,
    source_path: &Path,
    target_path: &Path,
    changes: &[PathChange],
) -> Result<crate::watcher::PreparedSelfWrite, StorageError> {
    let mut writes = Vec::new();
    let mut seen = HashSet::new();
    let mut add = |path: PathBuf, expected: PathFingerprint| {
        if seen.insert(path.clone()) {
            writes.push((path, expected));
        }
    };

    for change in changes {
        if change.old_path.is_empty() || change.new_path.is_empty() {
            continue;
        }
        let old_path = PathBuf::from(&change.old_path);
        add(old_path.clone(), PathFingerprint::Missing);
        add(
            PathBuf::from(&change.new_path),
            watcher::path_fingerprint_for_move(&old_path),
        );
    }

    let source_root = resolve_item_root(vault, source_path);
    let target_dir = if target_path.is_file() {
        if is_bundle_main_note(target_path) {
            target_path
                .parent()
                .ok_or_else(|| StorageError::from("Bundle note has no parent".to_string()))?
                .to_path_buf()
        } else {
            target_path
                .parent()
                .ok_or_else(|| StorageError::from("Note has no parent".to_string()))?
                .join(file_stem(target_path)?)
        }
    } else {
        target_path.to_path_buf()
    };

    if source_root.is_dir() {
        add(source_root.clone(), PathFingerprint::Missing);
        let source_name = source_root.file_name().ok_or_else(|| {
            StorageError::from(format!("Invalid path: {}", path_string(&source_root)))
        })?;
        add(target_dir.join(source_name), PathFingerprint::Directory);
    }
    if let Some(parent) = source_root.parent() {
        add(parent.to_path_buf(), PathFingerprint::Directory);
    }
    add(target_dir.clone(), PathFingerprint::Directory);
    if let Some(parent) = target_dir.parent() {
        add(parent.to_path_buf(), PathFingerprint::Directory);
    }

    Ok(watcher_state.self_writes.prepare_write(writes))
}

pub fn sync_mutation_result(
    context: &VaultContext,
    vault_path: &Path,
    mut result: FsMutationResult,
) -> MutationOutcome {
    let index_result = (|| -> Result<(), String> {
        let (identities, deleted_ids) = {
            let conn_guard = context.conn.lock_or_recover();
            let conn = conn_guard.as_ref().ok_or("No vault open")?;
            vault_index::collect_index_mutation_inputs(
                conn,
                vault_path,
                &result.path_changes,
                &result.deleted_paths,
            )?
        };
        let prepared = vault_index::prepare_index_mutation(
            vault_path,
            &result.path_changes,
            &identities,
            deleted_ids,
        )?;
        let conn_guard = context.conn.lock_or_recover();
        let conn = conn_guard.as_ref().ok_or("No vault open")?;
        // A renamed note whose key was made from its path (a broken header, a duplicate id)
        // gets a new key: the row under the old one must go, without being reported as a delete.
        let mut removed = prepared.deleted_ids.clone();
        removed.extend(vault_index::stale_path_identities(
            vault_path,
            &identities,
            &result.path_changes,
            &prepared.notes,
        ));
        vault_index::apply_prepared_index_updates(conn, &prepared.notes, &removed)?;
        result.deleted_ids = prepared.deleted_ids;
        result.primary_id = result
            .primary_path
            .as_ref()
            .map(|path| vault_index::note_id_for_path(conn, vault_path, Path::new(path)))
            .transpose()?
            .flatten();
        Ok(())
    })();

    match index_result {
        Ok(()) => {
            let action = action_of(&result);
            result.tree_patch =
                tree_patch_for(context, vault_path, action, &mutation_paths(&result), &[]);
            MutationOutcome {
                mutation: result,
                index_state: IndexState::Healthy,
                warnings: Vec::new(),
                rewritten_notes: None,
            }
        }
        Err(error) => {
            tracing::warn!(event = "index_update_failed", error = %error);
            if let Ok(active) = context.conn.lock() {
                if let Some(active) = active.as_ref() {
                    active.index_health.set(IndexState::RebuildRequired);
                }
            }
            MutationOutcome {
                mutation: result,
                index_state: IndexState::RebuildRequired,
                warnings: vec![OperationWarning::IndexRebuildRequired],
                rewritten_notes: None,
            }
        }
    }
}

/// A short name for what a mutation did, for the shadow check's report.
fn action_of(result: &FsMutationResult) -> &'static str {
    if !result.deleted_paths.is_empty() {
        "delete"
    } else if result
        .path_changes
        .iter()
        .any(|change| !change.old_path.is_empty() && !change.new_path.is_empty())
    {
        "rename_move_or_layer"
    } else if result
        .path_changes
        .iter()
        .any(|change| change.old_path.is_empty())
    {
        "create"
    } else {
        "mutation"
    }
}

/// The tree patch for `paths` (and `extra`, files rewritten along the way), or `None` when the
/// renderer has to reload the whole tree. A failure here never fails the mutation.
pub(crate) fn tree_patch_for(
    context: &VaultContext,
    vault: &Path,
    action: &str,
    paths: &[PathBuf],
    extra: &[PathBuf],
) -> Option<crate::vault::tree_patch::TreePatch> {
    let conn_guard = context.conn.lock_or_recover();
    let active = conn_guard.as_ref()?;
    let all = paths.iter().chain(extra).cloned().collect::<Vec<_>>();
    match crate::vault::tree_patch::patch_for_paths(&active.connection, vault, &all) {
        Ok(patch) => {
            if let Some(patch) = &patch {
                crate::shadow_check::note_patch(
                    &active.root,
                    active.generation,
                    action,
                    all.len(),
                    patch,
                );
            }
            patch
        }
        Err(error) => {
            tracing::warn!(event = "tree_patch_failed", %error);
            None
        }
    }
}

/// Does any of `paths` lie inside a database folder (one with a manifest), or is it one?
fn touches_database(vault: &Path, paths: &[PathBuf]) -> bool {
    let mut checked = HashSet::new();
    for path in paths {
        for ancestor in path.ancestors() {
            if ancestor == vault || !ancestor.starts_with(vault) {
                break;
            }
            // Already examined, with everything above it.
            if !checked.insert(ancestor.to_path_buf()) {
                break;
            }
            if crate::vault::scan::is_database_dir(ancestor) {
                return true;
            }
        }
    }
    false
}

#[cfg(test)]
pub(crate) fn touches_database_for_tests(vault: &Path, paths: &[PathBuf]) -> bool {
    touches_database(vault, paths)
}

pub fn sync_path_changes(
    context: &VaultContext,
    vault_path: &Path,
    changes: &[PathChange],
) -> Result<(), StorageError> {
    let identities = {
        let conn_guard = context.conn.lock_or_recover();
        let conn = conn_guard.as_ref().ok_or("No vault open")?;
        vault_index::collect_note_index_identities(conn)?
    };
    let prepared =
        vault_index::prepare_path_changes_with_identities(vault_path, changes, &identities)?;
    let conn_guard = context.conn.lock_or_recover();
    let conn = conn_guard.as_ref().ok_or("No vault open")?;
    Ok(vault_index::apply_prepared_index_updates(
        conn,
        &prepared,
        &[],
    )?)
}

#[cfg(test)]
mod failure_tests {
    use super::*;

    fn scratch_vault(label: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("amby-{label}-{}", ulid::Ulid::generate()));
        fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn a_renamed_page_keeps_its_explicit_title_in_step_and_nothing_else() {
        let vault = scratch_vault("retitle");
        let note = vault.join("Дмитрий.md");
        fs::write(
            &note,
            "---\namby-id: 01M4QNH4T7BJ3BNBMPAD63TZQ9\namby-title: \"Без названия\"\nx-other: keep\n---\n## Основное\n",
        )
        .unwrap();

        let changed = retitle_renamed_note(&vault, &note, "Дмитрий").unwrap();
        assert_eq!(
            changed
                .map(|changed| PathBuf::from(changed.path))
                .as_deref(),
            Some(note.as_path())
        );
        let after = fs::read_to_string(&note).unwrap();
        assert!(after.contains("amby-title: Дмитрий"), "{after}");
        assert!(after.contains("amby-id: 01M4QNH4T7BJ3BNBMPAD63TZQ9"));
        assert!(after.contains("x-other: keep"));
        assert!(after.ends_with("## Основное\n"));

        // Already in step: nothing is written again.
        assert!(retitle_renamed_note(&vault, &note, "Дмитрий")
            .unwrap()
            .is_none());
    }

    #[test]
    fn a_page_without_an_explicit_title_or_with_a_broken_header_is_left_alone() {
        let vault = scratch_vault("retitle-none");
        let plain = vault.join("Plain.md");
        fs::write(
            &plain,
            "---\namby-id: 01M4QNH4T7BJ3BNBMPAD63TZQ9\n---\nbody\n",
        )
        .unwrap();
        assert!(retitle_renamed_note(&vault, &plain, "Other")
            .unwrap()
            .is_none());
        assert_eq!(
            fs::read_to_string(&plain).unwrap(),
            "---\namby-id: 01M4QNH4T7BJ3BNBMPAD63TZQ9\n---\nbody\n"
        );

        let broken = vault.join("Broken.md");
        fs::write(&broken, "---\namby-title: \"Old\"\nno closing fence\n").unwrap();
        assert!(retitle_renamed_note(&vault, &broken, "New")
            .unwrap()
            .is_none());

        let folder = vault.join("Folder");
        fs::create_dir_all(&folder).unwrap();
        assert!(retitle_renamed_note(&vault, &folder, "New")
            .unwrap()
            .is_none());
    }

    #[test]
    fn child_note_creation_is_registered_before_every_watcher_visible_change() {
        let root = std::env::temp_dir().join(format!(
            "amby-create-note-watcher-{}",
            ulid::Ulid::generate()
        ));
        fs::create_dir_all(&root).unwrap();
        let parent = root.join("Parent.md");
        fs::write(&parent, "parent body").unwrap();

        let watcher_state = WatcherState::new();
        let plan = prepare_create_note_impl(&parent, "Child").unwrap();
        let child = plan.planned_note().to_path_buf();
        let (_, bundle_dir, promoted_main) = plan.promotion_paths().unwrap();
        let bundle_dir = bundle_dir.to_path_buf();
        let prepared = prepare_note_creation(&watcher_state, &plan);

        plan.commit().unwrap();
        watcher_state.self_writes.confirm_prepared_write(&prepared);

        assert!(watcher::reconcile_self_write(
            &watcher_state.self_writes.own_writes,
            &child,
            "create",
            0
        ));
        assert!(watcher::reconcile_self_write(
            &watcher_state.self_writes.own_writes,
            &parent,
            "remove",
            0
        ));
        assert!(watcher::reconcile_self_write(
            &watcher_state.self_writes.own_writes,
            &promoted_main,
            "create",
            0
        ));
        assert!(watcher::reconcile_self_write(
            &watcher_state.self_writes.own_writes,
            &bundle_dir,
            "create",
            0
        ));

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_note_made_into_a_super_note_is_noted_as_a_move_before_it_moves() {
        // Д70а: the hint goes first, so a pass cannot read the move as a deletion and a new file.
        let root =
            std::env::temp_dir().join(format!("amby-ensure-bundle-{}", ulid::Ulid::generate()));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("Idea.md"), "text of the idea").unwrap();
        let context = VaultContext::new();
        context
            .activate(root.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();
        let root = context.root().unwrap();
        let old = root.join("Idea.md");
        let new = root.join("Idea").join("Idea.md");
        let seen = std::cell::RefCell::new(Vec::new());
        let record = |vault: &Path, changes: &[PathChange]| {
            seen.borrow_mut().push((
                vault.to_path_buf(),
                old.is_file() && !new.exists(),
                changes
                    .iter()
                    .map(|change| (change.old_path.clone(), change.new_path.clone()))
                    .collect::<Vec<_>>(),
            ));
        };
        let outcome =
            ensure_bundle_inner(&context, &WatcherState::new(), &record, path_string(&old))
                .unwrap();
        assert_eq!(outcome.mutation.primary_path, Some(path_string(&new)));
        assert!(new.is_file() && !old.exists());
        let seen = seen.into_inner();
        assert_eq!(seen.len(), 1, "one call with the one change");
        assert_eq!(seen[0].0, root);
        assert!(seen[0].1, "the hint is recorded before the file moves");
        assert_eq!(seen[0].2, vec![(path_string(&old), path_string(&new))]);
        drop(context);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_note_that_is_already_a_super_note_records_no_hint() {
        let root =
            std::env::temp_dir().join(format!("amby-ensure-bundle-{}", ulid::Ulid::generate()));
        fs::create_dir_all(root.join("Idea")).unwrap();
        fs::write(root.join("Idea/Idea.md"), "text").unwrap();
        let context = VaultContext::new();
        context
            .activate(root.to_str().unwrap(), |_| Ok(()), |_, _| ())
            .unwrap();
        let root = context.root().unwrap();
        let calls = std::cell::Cell::new(0);
        let record = |_: &Path, changes: &[PathChange]| {
            if !changes.is_empty() {
                calls.set(calls.get() + 1);
            }
        };
        ensure_bundle_inner(
            &context,
            &WatcherState::new(),
            &record,
            path_string(&root.join("Idea/Idea.md")),
        )
        .unwrap();
        assert_eq!(calls.get(), 0);
        drop(context);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn failed_index_after_filesystem_success_does_not_relock_vault() {
        let (sender, receiver) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let root = std::env::temp_dir()
                .join(format!("amby-mutation-failure-{}", ulid::Ulid::generate()));
            fs::create_dir_all(&root).unwrap();
            let context = VaultContext::new();
            context
                .activate(root.to_str().unwrap(), |_| Ok(()), |_, _| ())
                .unwrap();
            let root = context.root().unwrap();
            let result = crate::bundle::create_note_impl(&root, "Survivor").unwrap();
            let path = result.primary_path.clone().unwrap();
            vault_index::fail_next_index_stage(1);
            let outcome = sync_mutation_result(&context, &root, result);
            assert_eq!(outcome.index_state, IndexState::RebuildRequired);
            assert!(Path::new(&path).is_file());
            assert!(!outcome.warnings.is_empty());
            drop(context);
            fs::remove_dir_all(root).unwrap();
            sender.send(()).unwrap();
        });
        // A deadlock never returns; the limit only has to outlast a slow, loaded CI runner,
        // where activating the vault alone once took longer than five seconds.
        receiver
            .recv_timeout(std::time::Duration::from_secs(30))
            .expect("index failure must return without deadlocking on the held vault mutex");
    }
}

#[tauri::command]
#[specta::specta]
pub async fn ensure_bundle(
    app: tauri::AppHandle,
    path: String,
) -> Result<MutationOutcome, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, gate| {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let watcher_state = app.state::<WatcherState>();
        let sync_runtime = app.state::<crate::sync::runtime::SyncRuntime>();
        let outcome = ensure_bundle_locked(
            &db,
            &watcher_state,
            &|root, changes| sync_runtime.note_renames(root, changes),
            path,
        )?;
        drop(gate);
        notify_structural_mutation(app, &db, &outcome);
        Ok(outcome)
    })
    .await
}

/// The body of `ensure_bundle` without the Tauri state wrappers (see `rename_item_inner`).
#[cfg(test)]
pub(crate) fn ensure_bundle_inner(
    db: &VaultContext,
    watcher_state: &WatcherState,
    note_renames: &dyn Fn(&Path, &[PathChange]),
    path: String,
) -> Result<MutationOutcome, StorageError> {
    let _mutation_guard = db.mutation_gate.lock_or_recover();
    ensure_bundle_locked(db, watcher_state, note_renames, path)
}

fn ensure_bundle_locked(
    db: &VaultContext,
    watcher_state: &WatcherState,
    note_renames: &dyn Fn(&Path, &[PathChange]),
    path: String,
) -> Result<MutationOutcome, StorageError> {
    Modules::require(&db.root()?, Module::Supernotes)?;
    let path = paths::guard(db, &path)?;
    // Synchronisation learns that this is a move, before the file moves (Д70а): a pass that starts
    // between the move and a later hint would read it as a deletion and a new file.
    let expected = preview_ensure_bundle_path(&path);
    if !expected.is_empty() {
        if let Ok(root) = db.root() {
            note_renames(&root, &expected);
        }
    }
    let (primary, path_changes) = ensure_bundle_path(&path)?;
    let result = FsMutationResult {
        tree_patch: None,
        also_touched: Vec::new(),
        undo: None,
        primary_id: None,
        primary_path: Some(path_string(&primary)),
        path_changes,
        deleted_paths: Vec::new(),
        deleted_ids: Vec::new(),
    };
    watcher_state
        .self_writes
        .mark_write(mutation_paths(&result));
    let vault = db.root()?;
    let mut outcome = sync_mutation_result(db, &vault, result);
    outcome.rewritten_notes = Some((db.generation()?, Vec::new()));
    Ok(outcome)
}

/// Publish structural changes to every window after the durable mutation succeeded.
/// The watcher ignores our own writes, so a window showing the workshops is told here that a
/// removed folder may have held one: it refreshes its catalog from the rebuilt index.
fn notify_project_removal(app: &tauri::AppHandle, db: &VaultContext, outcome: &MutationOutcome) {
    use tauri::Emitter;
    let (Ok(vault), Ok(generation)) = (db.root(), db.generation()) else {
        return;
    };
    for root in &outcome.mutation.also_touched {
        if let Some(change) =
            crate::project::events::classify_path(&vault, root, "remove", generation)
        {
            let _ = app.emit("project:changed", change);
        }
    }
}

pub(crate) fn notify_structural_mutation(
    app: &tauri::AppHandle,
    db: &VaultContext,
    outcome: &MutationOutcome,
) {
    if let Some((generation, rewritten)) = &outcome.rewritten_notes {
        if let Ok(vault) = db.root() {
            let mut paths = mutation_paths(&outcome.mutation);
            paths.extend(rewritten.iter().cloned());
            paths.sort();
            paths.dedup();
            watcher::notify_published_files(app, &vault, *generation, &paths, None);
        }
    }
}

#[tauri::command]
#[specta::specta]
pub async fn create_note(
    app: tauri::AppHandle,
    parent_path: String,
    name: String,
) -> Result<MutationOutcome, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, gate| {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let watcher_state = app.state::<WatcherState>();
        let outcome = create_note_with_body_locked(&db, &watcher_state, parent_path, name, None)?;
        drop(gate);
        notify_structural_mutation(app, &db, &outcome);
        Ok(outcome)
    })
    .await
}

/// The body of `create_note` without the Tauri state wrappers (see `rename_item_inner`).
#[cfg(test)]
pub(crate) fn create_note_inner(
    db: &VaultContext,
    watcher_state: &WatcherState,
    parent_path: String,
    name: String,
) -> Result<MutationOutcome, StorageError> {
    create_note_with_body(db, watcher_state, parent_path, name, None)
}

/// `create_note_inner` with the new note's text (Markdown without an `amby-id`, such as a
/// rendered template); `None` creates an empty note.
#[cfg(test)]
pub(crate) fn create_note_with_body(
    db: &VaultContext,
    watcher_state: &WatcherState,
    parent_path: String,
    name: String,
    body: Option<&str>,
) -> Result<MutationOutcome, StorageError> {
    let _mutation_guard = db.mutation_gate.lock_or_recover();
    create_note_with_body_locked(db, watcher_state, parent_path, name, body)
}

/// Caller holds the vault mutation gate.
pub(crate) fn create_note_with_body_locked(
    db: &VaultContext,
    watcher_state: &WatcherState,
    parent_path: String,
    name: String,
    body: Option<&str>,
) -> Result<MutationOutcome, StorageError> {
    let parent_path = paths::guard(db, &parent_path)?;
    if parent_path.is_file() {
        Modules::require(&db.root()?, Module::Supernotes)?;
    }
    let mut plan = crate::bundle::prepare_create_note_impl(&parent_path, &name)?;
    if let Some(body) = body {
        plan = plan.with_body(body)?;
    }
    let prepared = prepare_note_creation(watcher_state, &plan);
    let result = match plan.commit() {
        Ok(result) => {
            watcher_state.self_writes.confirm_prepared_write(&prepared);
            result
        }
        Err(error) => {
            watcher_state.self_writes.cancel_prepared_write(&prepared);
            return Err(error.into());
        }
    };
    let vault = db.root()?;
    let mut outcome = sync_mutation_result(db, &vault, result);
    outcome.rewritten_notes = Some((db.generation()?, Vec::new()));
    tracing::info!(
        event = "create_note",
        parent = %parent_path.display(),
        name = %name,
        primary_path = ?outcome.mutation.primary_path,
    );
    Ok(outcome)
}

#[tauri::command]
#[specta::specta]
pub async fn create_layer(
    app: tauri::AppHandle,
    note_path: String,
    kind: String,
) -> Result<LayerResult, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, generation, gate| {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        let db = app.state::<VaultContext>();
        let watcher_state = app.state::<WatcherState>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let note_path = paths::guard(&scope, &note_path)?;
        let (result, paths) =
            create_layer_locked(&db, &watcher_state, &runtime, &note_path, &kind)?;
        let root = scope.get()?;
        drop(gate);
        watcher::notify_published_files(app, &root, generation, &paths, None);
        Ok(result)
    })
    .await
}

#[cfg(test)]
pub(crate) fn create_layer_inner(
    db: &VaultContext,
    watcher_state: &WatcherState,
    runtime: &DatabaseRuntimeState,
    note_path: &Path,
    kind: &str,
) -> Result<(LayerResult, Vec<PathBuf>), StorageError> {
    let _mutation_guard = db.mutation_gate.lock_or_recover();
    create_layer_locked(db, watcher_state, runtime, note_path, kind)
}

fn create_layer_locked(
    db: &VaultContext,
    watcher_state: &WatcherState,
    runtime: &DatabaseRuntimeState,
    note_path: &Path,
    kind: &str,
) -> Result<(LayerResult, Vec<PathBuf>), StorageError> {
    let vault = db.root()?;
    let note_path = paths::confine(&vault, note_path)?;
    Modules::require(&vault, Module::Supernotes)?;
    reject_blocked_layer_paths(&vault, &note_path)?;
    let result = create_layer_impl(&note_path, kind)?;
    let mut paths = vec![PathBuf::from(&result.layer_path)];
    for change in &result.path_changes {
        if !change.old_path.is_empty() {
            paths.push(PathBuf::from(&change.old_path));
        }
        if !change.new_path.is_empty() {
            paths.push(PathBuf::from(&change.new_path));
        }
    }
    watcher_state.self_writes.mark_write(&paths);
    let mut changes = result.path_changes.clone();
    let creates_text = crate::vault::scan::is_markdown(Path::new(&result.layer_path));
    if creates_text {
        changes.push(PathChange {
            old_path: String::new(),
            new_path: result.layer_path.clone(),
        });
    }
    sync_path_changes(db, &vault, &changes)?;
    if creates_text && touches_database(&vault, &paths) {
        let guard = db.conn.lock_or_recover();
        if let Some(active) = guard.as_ref() {
            if runtime.state(Some(active.generation)).enabled {
                match crate::database::projection::rebuild_database_projection(
                    &active.connection,
                    &active.root,
                ) {
                    Ok(report) => {
                        runtime.set_projection(
                            active.generation,
                            Some(crate::database::model::ProjectionVersion {
                                epoch: report.epoch,
                                seq: report.seq,
                            }),
                        );
                    }
                    Err(error) => {
                        tracing::warn!(event = "database_projection_rebuild_failed", %error);
                    }
                }
            }
        }
    }
    Ok((result, paths))
}

/// The body of `create_canvas` and `create_sketch`. Caller holds `VaultContext::mutation_gate`.
fn create_drawing_file_locked(
    app: &tauri::AppHandle,
    generation: u64,
    gate: std::sync::MutexGuard<'_, ()>,
    parent_path: &str,
    name: &str,
    create: impl FnOnce(&Path, &str) -> Result<PathBuf, ItemError>,
) -> Result<String, StorageError> {
    use tauri::Manager;
    let db = app.state::<VaultContext>();
    let watcher_state = app.state::<WatcherState>();
    let parent_path = paths::guard(&db, parent_path)?;
    let path = create(&parent_path, name)?;
    watcher_state.self_writes.mark_write([path.as_path()]);
    let root = db.root()?;
    drop(gate);
    watcher::notify_published_files(app, &root, generation, std::slice::from_ref(&path), None);
    Ok(path_string(&path))
}

/// The body of `attach_canvas_to_note` and `attach_sketch_to_note`; `title` names the drawing in
/// the refusal of one that is already a layer. Caller holds `VaultContext::mutation_gate`.
fn attach_drawing_to_note_locked(
    app: &tauri::AppHandle,
    db: &VaultContext,
    watcher_state: &WatcherState,
    gate: std::sync::MutexGuard<'_, ()>,
    drawing_path: &str,
    title: &str,
    attach: impl FnOnce(&Path) -> Result<FsMutationResult, ItemError>,
) -> Result<MutationOutcome, StorageError> {
    let outcome = attach_drawing_locked(db, watcher_state, drawing_path, title, attach)?;
    drop(gate);
    notify_structural_mutation(app, db, &outcome);
    Ok(outcome)
}

/// `attach_drawing_to_note` for a caller that holds the mutation gate.
fn attach_drawing_locked(
    db: &VaultContext,
    watcher_state: &WatcherState,
    drawing_path: &str,
    title: &str,
    attach: impl FnOnce(&Path) -> Result<FsMutationResult, ItemError>,
) -> Result<MutationOutcome, StorageError> {
    let drawing_path = paths::guard(db, drawing_path)?;
    let vault = db.root()?;
    Modules::require(&vault, Module::Supernotes)?;
    if resolve_item_root(&vault, &drawing_path) != drawing_path {
        return Err(format!("{title} already belongs to a bundle").into());
    }
    reject_blocked_database_paths(&vault, [drawing_path.as_path()])?;
    let result = attach(&drawing_path)?;
    watcher_state
        .self_writes
        .mark_write(mutation_paths(&result));
    let mut outcome = sync_mutation_result(db, &vault, result);
    outcome.rewritten_notes = Some((db.generation()?, Vec::new()));
    Ok(outcome)
}

#[tauri::command]
#[specta::specta]
pub async fn create_canvas(
    app: tauri::AppHandle,
    parent_path: String,
    name: String,
) -> Result<String, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, generation, gate| {
        create_drawing_file_locked(
            app,
            generation,
            gate,
            &parent_path,
            &name,
            create_canvas_impl,
        )
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn attach_canvas_to_note(
    app: tauri::AppHandle,
    canvas_path: String,
) -> Result<MutationOutcome, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, gate| {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let watcher_state = app.state::<WatcherState>();
        attach_drawing_to_note_locked(
            app,
            &db,
            &watcher_state,
            gate,
            &canvas_path,
            "Canvas",
            attach_canvas_impl,
        )
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn create_sketch(
    app: tauri::AppHandle,
    parent_path: String,
    name: String,
) -> Result<String, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, generation, gate| {
        create_drawing_file_locked(
            app,
            generation,
            gate,
            &parent_path,
            &name,
            create_sketch_impl,
        )
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn attach_sketch_to_note(
    app: tauri::AppHandle,
    sketch_path: String,
) -> Result<MutationOutcome, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, gate| {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let watcher_state = app.state::<WatcherState>();
        attach_drawing_to_note_locked(
            app,
            &db,
            &watcher_state,
            gate,
            &sketch_path,
            "Sketch",
            attach_sketch_impl,
        )
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn unlink_layer(
    app: tauri::AppHandle,
    note_path: String,
    kind: String,
) -> Result<MutationOutcome, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, gate| {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let watcher_state = app.state::<WatcherState>();
        let outcome = unlink_layer_locked(&db, &watcher_state, &note_path, &kind)?;
        drop(gate);
        notify_structural_mutation(app, &db, &outcome);
        Ok(outcome)
    })
    .await
}

/// The body of `unlink_layer`, for a caller that holds the mutation gate.
fn unlink_layer_locked(
    db: &VaultContext,
    watcher_state: &WatcherState,
    note_path: &str,
    kind: &str,
) -> Result<MutationOutcome, StorageError> {
    let note_path = paths::guard(db, note_path)?;
    Modules::require(&db.root()?, Module::Supernotes)?;
    reject_blocked_layer_paths(&db.root()?, &note_path)?;
    let result = unlink_layer_impl(&note_path, kind)?;
    watcher_state
        .self_writes
        .mark_write(mutation_paths(&result));
    let vault = db.root()?;
    let mut outcome = sync_mutation_result(db, &vault, result);
    outcome.rewritten_notes = Some((db.generation()?, Vec::new()));
    Ok(outcome)
}

#[tauri::command]
#[specta::specta]
pub async fn delete_layer(
    app: tauri::AppHandle,
    note_path: String,
    kind: String,
) -> Result<MutationOutcome, StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, gate| {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let watcher_state = app.state::<WatcherState>();
        let outcome =
            delete_layer_locked(&db, &watcher_state, &note_path, &kind, delete_layer_impl)?;
        drop(gate);
        notify_structural_mutation(app, &db, &outcome);
        Ok(outcome)
    })
    .await
}

/// The body of `delete_layer`, for a caller that holds the mutation gate. `delete` moves the file to
/// the system trash; tests give their own.
fn delete_layer_locked(
    db: &VaultContext,
    watcher_state: &WatcherState,
    note_path: &str,
    kind: &str,
    delete: impl FnOnce(&Path, &Path, &str) -> Result<FsMutationResult, ItemError>,
) -> Result<MutationOutcome, StorageError> {
    let note_path = paths::guard(db, note_path)?;
    let vault = db.root()?;
    Modules::require(&vault, Module::Supernotes)?;
    reject_blocked_layer_paths(&vault, &note_path)?;
    let result = delete(&vault, &note_path, kind)?;
    watcher_state
        .self_writes
        .mark_write(mutation_paths(&result));
    let vault = db.root()?;
    let mut outcome = sync_mutation_result(db, &vault, result);
    outcome.rewritten_notes = Some((db.generation()?, Vec::new()));
    Ok(outcome)
}

#[tauri::command]
#[specta::specta]
pub async fn note_layers(
    app: tauri::AppHandle,
    note_path: String,
) -> Result<NoteLayers, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        let path = paths::guard(&scope, &note_path)?;
        inspect_note_layers(&path)
    })
    .await
}

#[cfg(test)]
mod layer_tests {
    use super::*;

    #[test]
    fn note_layers_detects_the_durable_database_manifest() {
        let root =
            std::env::temp_dir().join(format!("amby-note-layers-{}", ulid::Ulid::generate()));
        let bundle = root.join("Meeting");
        fs::create_dir_all(&bundle).unwrap();
        let note = bundle.join("Meeting.md");
        fs::write(&note, "# Meeting\n").unwrap();
        fs::write(bundle.join("ambd.json"), "{}\n").unwrap();

        let layers = inspect_note_layers(&note).unwrap();
        assert!(layers.database);
        assert!(!layers.canvas);
        assert!(!layers.sketch);
        assert!(layers.note);

        let canvas_file = bundle.join("Meeting.canvas");
        fs::write(&canvas_file, "{}\n").unwrap();
        let canvas_layers = inspect_note_layers(&canvas_file).unwrap();
        assert!(canvas_layers.canvas);
        assert!(canvas_layers.note);
        assert!(canvas_layers.database);

        let db_dir = root.join("Projects");
        fs::create_dir_all(&db_dir).unwrap();
        fs::write(db_dir.join("Projects.json"), "{}\n").unwrap();
        let db_layers = inspect_note_layers(&db_dir).unwrap();
        assert!(db_layers.database);
        assert!(!db_layers.note);
        assert!(!db_layers.canvas);
        assert!(!db_layers.sketch);

        fs::write(db_dir.join("Projects.md"), "# Projects\n").unwrap();
        let db_layers_with_note = inspect_note_layers(&db_dir).unwrap();
        assert!(db_layers_with_note.database);
        assert!(db_layers_with_note.note);

        fs::remove_dir_all(root).unwrap();
    }
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct MovedPathsEvent {
    generation: u64,
    origin_window: String,
    path_changes: Vec<PathChange>,
}

pub(crate) fn notify_moved_paths(
    app: &tauri::AppHandle,
    origin_window: &str,
    outcome: &MutationOutcome,
) {
    let Some((generation, _)) = &outcome.rewritten_notes else {
        return;
    };
    let path_changes: Vec<_> = outcome
        .mutation
        .path_changes
        .iter()
        .filter(|change| !change.old_path.is_empty() && !change.new_path.is_empty())
        .cloned()
        .collect();
    emit_paths_moved(app, origin_window, *generation, path_changes);
}

pub(crate) fn emit_paths_moved(
    app: &tauri::AppHandle,
    origin_window: &str,
    generation: u64,
    path_changes: Vec<PathChange>,
) {
    use tauri::Emitter;
    if path_changes.is_empty() {
        return;
    }
    if let Err(error) = app.emit(
        "amby:paths-moved",
        MovedPathsEvent {
            generation,
            origin_window: origin_window.to_owned(),
            path_changes,
        },
    ) {
        tracing::warn!(event = "moved_paths_event_failed", %error);
    }
}

#[tauri::command]
#[specta::specta]
pub async fn move_item(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    source_path: String,
    target_path: String,
) -> Result<MutationOutcome, StorageError> {
    let origin_label = window.label().to_owned();
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, gate| {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher_state = app.state::<WatcherState>();
        let sync_runtime = app.state::<crate::sync::runtime::SyncRuntime>();
        let outcome = move_item_locked(
            &db,
            &runtime,
            &watcher_state,
            &|root, changes| sync_runtime.note_renames(root, changes),
            source_path,
            target_path,
        )?;
        drop(gate);
        notify_moved_paths(app, &origin_label, &outcome);
        notify_structural_mutation(app, &db, &outcome);
        Ok(outcome)
    })
    .await
}

pub(crate) fn require_supernotes_move_target(
    vault: &Path,
    target: &Path,
) -> Result<(), StorageError> {
    if target.is_file() && !crate::database::discovery::is_manifest_file_candidate(target) {
        Modules::require(vault, Module::Supernotes)?;
    }
    Ok(())
}

/// When Supernotes is disabled a file row must not silently operate on its parent folder.
/// Explicit folder operations continue to use the existing bundle-aware behavior.
pub(crate) fn require_supernotes_item_root(vault: &Path, path: &Path) -> Result<(), StorageError> {
    if resolve_item_root(vault, path) != path {
        Modules::require(vault, Module::Supernotes)?;
    }
    Ok(())
}

/// The tree projects a disabled Supernote as a folder. Keep its group intact when
/// that explicit folder is renamed, using the same main-document precedence as the tree.
pub(crate) fn rename_operation_path(vault: &Path, path: &Path) -> Result<PathBuf, StorageError> {
    if path.is_dir() && path != vault && !Modules::read(vault)?.includes(Module::Supernotes) {
        if let Some(name) = path.file_name() {
            for ext in ["md", "canvas", "excalidraw"] {
                let candidate = path.join(format!("{}.{ext}", name.to_string_lossy()));
                match std::fs::symlink_metadata(&candidate) {
                    Ok(metadata) if metadata.file_type().is_symlink() => {
                        return Err("Refusing to rename a bundle through a symbolic link".into());
                    }
                    Ok(metadata) if metadata.is_file() => return Ok(candidate),
                    Ok(_) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                    Err(error) => return Err(StorageError::from_io(&error)),
                }
            }
        }
    }
    Ok(path.to_path_buf())
}

/// Refuse desktop structural operations that touch a blocked database or a path
/// named by an unfinished database recovery journal, using the same error code
/// as `amby_core::structural`.
fn reject_blocked_database_paths<'a>(
    vault: &Path,
    paths: impl IntoIterator<Item = &'a Path>,
) -> Result<(), StorageError> {
    let Some(guard) = amby_core::structural::StructuralGuard::load(vault) else {
        return Ok(());
    };
    if paths.into_iter().any(|path| guard.blocks_path(path)) {
        return Err("recoveryRequired".into());
    }
    Ok(())
}

/// A layer command changes the note and the folder that moves with it, like a rename does.
fn reject_blocked_layer_paths(vault: &Path, note_path: &Path) -> Result<(), StorageError> {
    let item_root = resolve_item_root(vault, note_path);
    reject_blocked_database_paths(vault, [note_path, item_root.as_path()])
}

/// The body of `move_item` without the Tauri state wrappers (see `rename_item_inner`).
#[cfg(test)]
pub(crate) fn move_item_inner(
    db: &VaultContext,
    runtime: &DatabaseRuntimeState,
    watcher_state: &WatcherState,
    note_renames: &dyn Fn(&Path, &[PathChange]),
    source_path: String,
    target_path: String,
) -> Result<MutationOutcome, StorageError> {
    let _mutation_guard = db.mutation_gate.lock_or_recover();
    move_item_locked(
        db,
        runtime,
        watcher_state,
        note_renames,
        source_path,
        target_path,
    )
}

fn move_item_locked(
    db: &VaultContext,
    runtime: &DatabaseRuntimeState,
    watcher_state: &WatcherState,
    note_renames: &dyn Fn(&Path, &[PathChange]),
    source_path: String,
    target_path: String,
) -> Result<MutationOutcome, StorageError> {
    let source_path = paths::guard(db, &source_path)?;
    let target_path = paths::guard(db, &target_path)?;
    let vault = db.root()?;
    require_supernotes_move_target(&vault, &target_path)?;
    require_supernotes_item_root(&vault, &source_path)?;
    let preview = preview_move_item(&vault, &source_path, &target_path)?;
    reject_blocked_database_paths(
        &vault,
        [source_path.as_path(), target_path.as_path()]
            .into_iter()
            .chain(
                preview
                    .path_changes
                    .iter()
                    .flat_map(|change| [Path::new(&change.old_path), Path::new(&change.new_path)]),
            ),
    )?;
    // Synchronisation learns that this is a move, before the change reaches the disk (Д70).
    if let Ok(root) = db.root() {
        note_renames(&root, &preview.path_changes);
    }
    let (vault_root, generation, inputs) = {
        let conn_guard = db.conn.lock_or_recover();
        let conn = conn_guard.as_ref().ok_or("No vault open")?;
        let inputs = vault_index::collect_inbound_wiki_rewrite_inputs(
            conn,
            &conn.root,
            &preview.path_changes,
        )?;
        (conn.root.clone(), conn.generation, inputs)
    };
    let plan =
        vault_index::build_inbound_wiki_rewrites(&vault_root, &preview.path_changes, inputs)?;
    if db.generation()? != generation {
        return Err("Vault changed before move".into());
    }
    let prepared_move = prepare_move_paths(
        watcher_state,
        &vault,
        &source_path,
        &target_path,
        &preview.path_changes,
    )?;
    let mut moved_metadata = MovedFolderMetadata::default();
    let result =
        match move_item_recording_metadata(&vault, &source_path, &target_path, &mut moved_metadata)
        {
            Ok(result) => {
                watcher_state
                    .self_writes
                    .confirm_prepared_write(&prepared_move);
                result
            }
            Err(error) => {
                watcher_state
                    .self_writes
                    .cancel_prepared_write(&prepared_move);
                return Err(error.into());
            }
        };
    let recorded = apply_rewrites_or_roll_back(
        watcher_state,
        &prepared_move,
        &vault_root,
        &plan,
        "move",
        || {
            rollback_move_with_metadata(
                &vault,
                &source_path,
                &target_path,
                &result,
                Some(&moved_metadata),
            )
        },
    )?;
    let rewritten = recorded.iter().map(|note| note.path.clone()).collect();
    // Every move can be undone exactly: the notes whose links it rewrote get their bytes back
    // (docs/notices.md, section 9). A move with no rewrites still carries its record, so a move of
    // several items is undone as a whole when any of them changed links.
    let undo = Some(UndoRecord::Move {
        source_path: path_string(&source_path),
        target_path: path_string(&target_path),
        primary_path: result.primary_path.clone().unwrap_or_default(),
        path_changes: result.path_changes.clone(),
        rewritten: rewritten_notes(recorded),
        moved_metadata,
    });
    // Move paths were registered before their rename. Link-refactor paths are
    // currently produced by the rewrite plan after the move and retain their
    // narrow per-file post-write records.
    let mut outcome = finish_path_mutation(
        db,
        runtime,
        watcher_state,
        &vault_root,
        generation,
        result,
        rewritten,
        "move",
    )?;
    outcome.mutation.undo = undo;
    Ok(outcome)
}

fn rewritten_notes(recorded: Vec<vault_index::RecordedRewrite>) -> Vec<RewrittenNote> {
    recorded
        .into_iter()
        .map(|note| RewrittenNote {
            path: path_string(&note.path),
            snapshot_id: note.snapshot_id,
            digest: note.digest,
        })
        .collect()
}

/// The description files of a database folder that a rename may rewrite or rename (see
/// `rename_item_impl`), as they are before the rename: each is kept as a version first, so the
/// undo can put its bytes back.
struct KeptDescription {
    before: PathBuf,
    bytes: Vec<u8>,
    snapshot_id: String,
}

fn keep_descriptions(vault: &Path, dir: &Path, plain_folder: bool) -> Vec<KeptDescription> {
    let name = dir
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let names = if plain_folder {
        vec![
            format!("{name}.json"),
            format!("{name}.database"),
            "ambd.json".to_string(),
        ]
    } else {
        vec!["ambd.json".to_string()]
    };
    names
        .into_iter()
        .map(|name| dir.join(name))
        .filter(|path| path.is_file())
        .filter_map(|before| {
            let bytes = fs::read(&before).ok()?;
            let snapshot_id =
                crate::history::snapshot_current(vault, &before, crate::history::RENAME_REASON)
                    .map_err(
                        |error| tracing::warn!(event = "rename_description_keep_failed", %error),
                    )
                    .ok()?;
            Some(KeptDescription {
                before,
                bytes,
                snapshot_id,
            })
        })
        .collect()
}

/// After the rename: where each kept description is now, the ones the rename changed (to put
/// back), and the ones it renamed beside the folder. An unchanged one gives its version back.
fn settle_descriptions(
    vault: &Path,
    kept: Vec<KeptDescription>,
    old_dir: &Path,
    new_dir: &Path,
    old_name: &str,
    new_name: &str,
) -> (Vec<RewrittenNote>, Vec<PathChange>) {
    let mut rewritten = Vec::new();
    let mut renamed = Vec::new();
    for description in kept {
        let Ok(relative) = description.before.strip_prefix(old_dir) else {
            continue;
        };
        let moved = new_dir.join(relative);
        let file_name = relative.to_string_lossy();
        let renamed_to = file_name
            .strip_prefix(old_name)
            .filter(|rest| *rest == ".json" || *rest == ".database")
            .map(|rest| new_dir.join(format!("{new_name}{rest}")));
        let now = match renamed_to {
            Some(target) if target != moved && target.is_file() && !moved.exists() => {
                renamed.push(PathChange {
                    old_path: path_string(&description.before),
                    new_path: path_string(&target),
                });
                target
            }
            _ => moved,
        };
        match fs::read(&now) {
            Ok(bytes) if bytes != description.bytes => rewritten.push(RewrittenNote {
                path: path_string(&now),
                snapshot_id: description.snapshot_id,
                digest: amby_core::undo::digest(&bytes),
            }),
            _ => {
                if let Err(error) = crate::history::delete_snapshot(vault, &description.snapshot_id)
                {
                    tracing::warn!(event = "rename_description_release_failed", %error);
                }
            }
        }
    }
    (rewritten, renamed)
}

/// The part of a rename or a move that comes after the files have moved and the links were
/// rewritten: marks the writes as the app's own, brings the index, the tree patch, the note
/// history and the database projection in step, and reports the notes whose sources changed.
/// `what` is "rename" or "move", for messages only.
#[allow(clippy::too_many_arguments)]
pub(crate) fn finish_path_mutation(
    db: &VaultContext,
    runtime: &DatabaseRuntimeState,
    watcher_state: &WatcherState,
    vault_root: &Path,
    generation: u64,
    result: FsMutationResult,
    rewritten: Vec<PathBuf>,
    what: &str,
) -> Result<MutationOutcome, StorageError> {
    watcher_state.self_writes.mark_write(rewritten.iter());
    let rewritten_paths = rewritten.clone();
    let rewritten_changes = rewritten
        .into_iter()
        .map(|path| PathChange {
            old_path: path_string(&path),
            new_path: path_string(&path),
        })
        .collect::<Vec<_>>();
    let mut outcome = sync_mutation_result(db, vault_root, result);
    if let Err(error) = sync_path_changes(db, vault_root, &rewritten_changes) {
        tracing::warn!(event = "index_update_failed", error = %error.detail);
        if let Ok(conn_guard) = db.conn.lock() {
            if let Some(active) = conn_guard.as_ref() {
                active.index_health.set(IndexState::RebuildRequired);
            }
        }
        outcome.index_state = IndexState::RebuildRequired;
        outcome
            .warnings
            .push(OperationWarning::IndexRebuildRequired);
        outcome.mutation.tree_patch = None;
    } else if !rewritten_changes.is_empty() {
        // The notes whose links were rewritten have new times in the tree.
        let rewritten = rewritten_changes
            .iter()
            .map(|change| PathBuf::from(&change.new_path))
            .collect::<Vec<_>>();
        outcome.mutation.tree_patch = tree_patch_for(
            db,
            vault_root,
            "rename_or_move",
            &mutation_paths(&outcome.mutation),
            &rewritten,
        );
    }
    // The note's versions follow it; a failure leaves history by the old path, never the files.
    if let Err(error) =
        crate::history::move_snapshot_sources(vault_root, &outcome.mutation.path_changes)
    {
        tracing::warn!(event = "history_move_failed", error = %error);
    }
    let conn_guard = db.conn.lock_or_recover();
    let conn = conn_guard.as_ref().ok_or("No vault open")?;
    if conn.generation != generation {
        return Err(format!("Vault changed while applying {what}").into());
    }
    refresh_database_projection(runtime, conn, &mut outcome, &rewritten_paths);
    outcome.rewritten_notes = Some((generation, rewritten_paths));
    Ok(outcome)
}

/// Applies the planned link rewrites after a rename or a move; when they fail, puts the files
/// back with `rollback` and says so. `what` is "rename" or "move", for messages only.
fn apply_rewrites_or_roll_back(
    watcher_state: &WatcherState,
    prepared: &crate::watcher::PreparedSelfWrite,
    vault_root: &Path,
    plan: &[vault_index::PlannedWikiRewrite],
    what: &str,
    rollback: impl FnOnce() -> Result<(), ItemError>,
) -> Result<Vec<vault_index::RecordedRewrite>, StorageError> {
    match vault_index::apply_planned_wiki_rewrites_recorded(vault_root, plan) {
        Ok(rewritten) => Ok(rewritten),
        Err(error) => {
            watcher_state.self_writes.cancel_prepared_write(prepared);
            if let Err(rollback_error) = rollback() {
                return Err(format!(
                    "Reference update failed: {error}; filesystem rollback also failed: {rollback_error}"
                ).into());
            }
            Err(format!("Reference update failed; {what} was rolled back: {error}").into())
        }
    }
}

/// A move or a rename changes the title or the place of pages that databases list, and the
/// projection they read is not rebuilt by the filesystem watcher for writes the app made itself.
/// Without this the lists would keep showing the old name until the next full refresh.
///
/// A page outside every database, whether it moves, is renamed or has its links rewritten, is in no
/// projection, so the projection is rebuilt only when `paths` reach into a database or are one.
fn refresh_database_projection(
    runtime: &DatabaseRuntimeState,
    conn: &crate::vault_context::ActiveVault,
    outcome: &mut MutationOutcome,
    rewritten: &[PathBuf],
) {
    if !runtime.state(Some(conn.generation)).enabled {
        return;
    }
    let mut paths = mutation_paths(&outcome.mutation);
    paths.extend(rewritten.iter().cloned());
    if !touches_database(&conn.root, &paths) {
        return;
    }
    match crate::database::projection::rebuild_database_projection(&conn.connection, &conn.root) {
        Ok(report) => {
            runtime.set_projection(
                conn.generation,
                Some(crate::database::model::ProjectionVersion {
                    epoch: report.epoch,
                    seq: report.seq,
                }),
            );
        }
        Err(error) => {
            tracing::warn!(event = "database_projection_rebuild_failed", %error);
            outcome
                .warnings
                .push(OperationWarning::IndexRebuildRequired);
        }
    }
}

#[tauri::command]
#[specta::specta]
pub async fn create_file(app: tauri::AppHandle, path: String) -> Result<(), StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, generation, gate| {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        let db = app.state::<VaultContext>();
        let watcher_state = app.state::<WatcherState>();
        let path = paths::guard(&scope, &path)?;
        if path.exists() {
            return Err(StorageError::new(
                StorageErrorCode::AlreadyExists,
                format!("File already exists: {}", path.display()),
            ));
        }
        let prepared = watcher_state
            .self_writes
            .prepare_write([(&path, watcher::fingerprint_for_bytes(b""))]);
        match frontmatter::atomic_write_new(&path, "") {
            Ok(()) => watcher_state.self_writes.confirm_prepared_write(&prepared),
            Err(frontmatter::AtomicCreateError::AlreadyExists) => {
                watcher_state.self_writes.cancel_prepared_write(&prepared);
                return Err(StorageError::new(
                    StorageErrorCode::AlreadyExists,
                    format!("File already exists: {}", path.display()),
                ));
            }
            Err(frontmatter::AtomicCreateError::Other(error)) => {
                watcher_state.self_writes.cancel_prepared_write(&prepared);
                return Err(error.into());
            }
        }
        let root = db.root()?;
        drop(gate);
        watcher::notify_published_files(app, &root, generation, std::slice::from_ref(&path), None);
        Ok(())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn create_folder(app: tauri::AppHandle, path: String) -> Result<(), StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, generation, gate| {
        use tauri::Manager;
        let scope = app.state::<paths::VaultScope>();
        let db = app.state::<VaultContext>();
        let watcher_state = app.state::<WatcherState>();
        let path = paths::guard(&scope, &path)?;
        if let Some(name) = path.file_name() {
            let name = name.to_string_lossy();
            // The caller names the full path, so a name that would be trimmed is refused here.
            if crate::bundle::validate_item_name("folder", &name)? != name {
                return Err("Invalid folder name: spaces at the edge".to_owned().into());
            }
        }
        if path.exists() {
            return Err(StorageError::new(
                StorageErrorCode::AlreadyExists,
                format!("Folder already exists: {}", path.display()),
            ));
        }
        let prepared = watcher_state
            .self_writes
            .prepare_write([(&path, PathFingerprint::Directory)]);
        // Like a note, a folder is not created in a parent that is gone.
        match fs::create_dir(&path) {
            Ok(()) => {
                watcher_state.self_writes.confirm_prepared_write(&prepared);
                tracing::info!(event = "create_folder", path = %path.display());
                let root = db.root()?;
                drop(gate);
                watcher::notify_published_files(
                    app,
                    &root,
                    generation,
                    std::slice::from_ref(&path),
                    None,
                );
                Ok(())
            }
            Err(error) => {
                watcher_state.self_writes.cancel_prepared_write(&prepared);
                Err(StorageError::from_io(&error))
            }
        }
    })
    .await
}

/// A page renamed from the tree is renamed as a page. A note's explicit display title
/// (`amby-title`) wins over its file name, so when it has one the title follows the new name;
/// otherwise a database would keep listing the old title while the file and the editor show the
/// new one. Nothing else in the file is touched, and a note with no explicit title, a malformed
/// frontmatter or a title that already matches is left as it is.
fn retitle_renamed_note(
    vault: &Path,
    note_path: &Path,
    new_name: &str,
) -> Result<Option<RewrittenNote>, StorageError> {
    if !crate::vault::scan::is_markdown(note_path) || !note_path.is_file() {
        return Ok(None);
    }
    let original = fs::read_to_string(note_path).map_err(|error| StorageError::from_io(&error))?;
    let parsed = frontmatter::parse_markdown(&original);
    if parsed.frontmatter_status.is_malformed() {
        return Ok(None);
    }
    match parsed.display_title.as_deref() {
        None => return Ok(None),
        Some(title) if title == new_name => return Ok(None),
        Some(_) => {}
    }
    let next = frontmatter::replace_yaml_binding_lossless(
        &original,
        frontmatter::AMBY_TITLE_FIELD,
        &serde_yaml::Value::String(new_name.to_owned()),
    )?;
    if next == original {
        return Ok(None);
    }
    let snapshot_id = crate::history::snapshot_before_write(
        vault,
        note_path,
        next.as_bytes(),
        crate::history::RENAME_REASON,
    )?
    .ok_or("The retitle kept no version")?;
    amby_core::atomic_fs::replace_bytes(vault, note_path, original.as_bytes(), next.as_bytes())
        .map_err(ItemError::from)?;
    Ok(Some(RewrittenNote {
        path: path_string(note_path),
        snapshot_id,
        digest: amby_core::undo::digest(next.as_bytes()),
    }))
}

#[tauri::command]
#[specta::specta]
pub async fn rename_item(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    path: String,
    new_name: String,
) -> Result<MutationOutcome, StorageError> {
    let origin_label = window.label().to_owned();
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, gate| {
        use tauri::Manager;
        let db = app.state::<VaultContext>();
        let runtime = app.state::<DatabaseRuntimeState>();
        let watcher_state = app.state::<WatcherState>();
        let sync_runtime = app.state::<crate::sync::runtime::SyncRuntime>();
        let outcome = rename_item_locked(
            &db,
            &runtime,
            &watcher_state,
            &|root, changes| sync_runtime.note_renames(root, changes),
            path,
            new_name,
        )?;
        drop(gate);
        notify_moved_paths(app, &origin_label, &outcome);
        notify_structural_mutation(app, &db, &outcome);
        Ok(outcome)
    })
    .await
}

/// The body of `rename_item` without the Tauri state wrappers, so the large-vault
/// benchmark and the equivalence tests run the same code as the command.
#[cfg(test)]
pub(crate) fn rename_item_inner(
    db: &VaultContext,
    runtime: &DatabaseRuntimeState,
    watcher_state: &WatcherState,
    note_renames: &dyn Fn(&Path, &[PathChange]),
    path: String,
    new_name: String,
) -> Result<MutationOutcome, StorageError> {
    let _mutation_guard = db.mutation_gate.lock_or_recover();
    rename_item_locked(db, runtime, watcher_state, note_renames, path, new_name)
}

/// Caller holds `VaultContext::mutation_gate`.
pub(crate) fn rename_item_locked(
    db: &VaultContext,
    runtime: &DatabaseRuntimeState,
    watcher_state: &WatcherState,
    note_renames: &dyn Fn(&Path, &[PathChange]),
    path: String,
    new_name: String,
) -> Result<MutationOutcome, StorageError> {
    let path = paths::guard(db, &path)?;
    let vault = db.root()?;
    require_supernotes_item_root(&vault, &path)?;
    let operation_path = rename_operation_path(&vault, &path)?;
    let preview = preview_rename_item(&vault, &operation_path, &new_name)?;
    reject_blocked_database_paths(
        &vault,
        [path.as_path(), operation_path.as_path()]
            .into_iter()
            .chain(
                preview
                    .path_changes
                    .iter()
                    .flat_map(|change| [Path::new(&change.old_path), Path::new(&change.new_path)]),
            ),
    )?;
    // Synchronisation learns that this is a rename, before the change reaches the disk (Д70).
    if let Ok(root) = db.root() {
        note_renames(&root, &preview.path_changes);
    }
    let (vault_root, generation, inputs) = {
        let conn_guard = db.conn.lock_or_recover();
        let conn = conn_guard.as_ref().ok_or("No vault open")?;
        let inputs = vault_index::collect_inbound_wiki_rewrite_inputs(
            conn,
            &conn.root,
            &preview.path_changes,
        )?;
        (conn.root.clone(), conn.generation, inputs)
    };
    let plan =
        vault_index::build_inbound_wiki_rewrites(&vault_root, &preview.path_changes, inputs)?;
    if db.generation()? != generation {
        return Err("Vault changed before rename".into());
    }
    // A database folder's description may be renamed or retitled with the folder: keep it first.
    let renamed_folder = operation_path.is_dir();
    let description_dir = if renamed_folder {
        Some(operation_path.clone())
    } else {
        operation_path
            .parent()
            .filter(|dir| *dir != vault.as_path() && dir.file_name() == operation_path.file_stem())
            .map(Path::to_path_buf)
    };
    let kept_descriptions = description_dir
        .as_deref()
        .map(|dir| keep_descriptions(&vault, dir, renamed_folder))
        .unwrap_or_default();
    let prepared_rename = prepare_path_changes(watcher_state, &preview.path_changes);
    let mut moved_metadata = MovedFolderMetadata::default();
    let mut result = match rename_item_recording_metadata(
        &vault,
        &operation_path,
        &new_name,
        &mut moved_metadata,
    ) {
        Ok(result) => {
            watcher_state
                .self_writes
                .confirm_prepared_write(&prepared_rename);
            result
        }
        Err(error) => {
            watcher_state
                .self_writes
                .cancel_prepared_write(&prepared_rename);
            return Err(error.into());
        }
    };
    let recorded = apply_rewrites_or_roll_back(
        watcher_state,
        &prepared_rename,
        &vault_root,
        &plan,
        "rename",
        || rollback_rename_with_metadata(&vault, &operation_path, &result, Some(&moved_metadata)),
    )?;
    let mut rewritten: Vec<PathBuf> = recorded.iter().map(|note| note.path.clone()).collect();
    let mut undo_notes = rewritten_notes(recorded);
    // The rename itself is done. Keeping the page's own title in step is best effort: a failure
    // here leaves the old title, which is what the page showed before.
    if let Some(note_path) = result.primary_path.as_deref().map(PathBuf::from) {
        match retitle_renamed_note(&vault_root, &note_path, &new_name) {
            Ok(Some(changed)) => {
                rewritten.push(PathBuf::from(&changed.path));
                undo_notes.push(changed);
            }
            Ok(None) => {}
            Err(error) => tracing::warn!(event = "rename_retitle_failed", error = %error.detail),
        }
    }
    let (descriptions, extra_renames) = match (&description_dir, result.primary_path.as_deref()) {
        (Some(old_dir), Some(primary)) => {
            let primary = Path::new(primary);
            let new_dir = if renamed_folder {
                primary
            } else {
                primary.parent().unwrap_or(primary)
            };
            settle_descriptions(
                &vault_root,
                kept_descriptions,
                old_dir,
                new_dir,
                &old_dir
                    .file_name()
                    .map(|name| name.to_string_lossy().into_owned())
                    .unwrap_or_default(),
                new_name.trim(),
            )
        }
        _ => (Vec::new(), Vec::new()),
    };
    undo_notes.extend(descriptions);
    // Every rename carries its undo record so workspace Ctrl+Z can revert it even when no links
    // changed; notes whose links it rewrote get their previous bytes back (docs/notices.md, section 9).
    let undo = Some(UndoRecord::Rename {
        original_path: path_string(&operation_path),
        primary_path: result.primary_path.clone().unwrap_or_default(),
        path_changes: result.path_changes.clone(),
        extra_renames,
        rewritten: undo_notes,
        moved_metadata,
    });
    if operation_path != path {
        result.primary_path = result
            .primary_path
            .as_deref()
            .and_then(|primary| Path::new(primary).parent())
            .map(path_string);
    }
    let mut outcome = finish_path_mutation(
        db,
        runtime,
        watcher_state,
        &vault_root,
        generation,
        result,
        rewritten,
        "rename",
    )?;
    outcome.mutation.undo = undo;
    tracing::info!(
        event = "rename_item",
        path = %path.display(),
        new_name = %new_name,
    );
    Ok(outcome)
}

#[cfg(test)]
mod watcher_fingerprint_tests {
    use super::*;

    const FILES: usize = 12;

    struct Moved {
        root: PathBuf,
        new_paths: Vec<PathBuf>,
        state: WatcherState,
    }

    /// Moves a folder of `FILES` files the way a rename does: registers the plan,
    /// renames, confirms. Returns the reads of file contents it took.
    fn move_folder(name: &str) -> (Moved, usize) {
        let root =
            std::env::temp_dir().join(format!("amby-core09-{name}-{}", ulid::Ulid::generate()));
        let old_dir = root.join("Old");
        fs::create_dir_all(&old_dir).unwrap();
        let mut changes = Vec::new();
        for index in 0..FILES {
            let old = old_dir.join(format!("file{index}.bin"));
            fs::write(&old, format!("payload number {index}")).unwrap();
            changes.push(PathChange {
                old_path: path_string(&old),
                new_path: path_string(&root.join("New").join(format!("file{index}.bin"))),
            });
        }
        let state = WatcherState::new();
        state
            .self_writes
            .active_generation
            .store(1, std::sync::atomic::Ordering::Release);
        let before = watcher::content_reads_for_test();
        let prepared = prepare_path_changes(&state, &changes);
        fs::rename(&old_dir, root.join("New")).unwrap();
        state.self_writes.confirm_prepared_write(&prepared);
        let new_paths: Vec<_> = changes.iter().map(|c| PathBuf::from(&c.new_path)).collect();
        for path in &new_paths {
            assert!(watcher::reconcile_self_write(
                &state.self_writes.own_writes,
                path,
                "rename",
                1
            ));
        }
        let reads = watcher::content_reads_for_test() - before;
        (
            Moved {
                root,
                new_paths,
                state,
            },
            reads,
        )
    }

    #[test]
    fn moving_a_folder_does_not_read_unchanged_file_contents() {
        let (moved, reads) = move_folder("no-reads");
        assert_eq!(reads, 0, "a pure move must not hash file contents");
        fs::remove_dir_all(moved.root).unwrap();
    }

    #[test]
    fn an_external_edit_after_a_move_is_still_noticed() {
        let (moved, _) = move_folder("external");
        let edited = &moved.new_paths[3];
        // Same size, different bytes, written after the move.
        std::thread::sleep(std::time::Duration::from_millis(20));
        fs::write(edited, "PAYLOAD NUMBER 3").unwrap();
        assert!(!watcher::reconcile_self_write(
            &moved.state.self_writes.own_writes,
            edited,
            "modify",
            1
        ));
        // Untouched siblings stay recognised as Amby's own.
        assert!(watcher::reconcile_self_write(
            &moved.state.self_writes.own_writes,
            &moved.new_paths[4],
            "rename",
            1
        ));
        fs::remove_dir_all(moved.root).unwrap();
    }

    #[test]
    fn a_file_rewritten_by_amby_is_fingerprinted_by_content() {
        let (moved, _) = move_folder("rewritten");
        let note = &moved.new_paths[0];
        fs::write(note, "links rewritten by Amby").unwrap();
        let before = watcher::content_reads_for_test();
        moved.state.self_writes.mark_write([note]);
        assert!(watcher::content_reads_for_test() > before);
        assert!(watcher::reconcile_self_write(
            &moved.state.self_writes.own_writes,
            note,
            "modify",
            1
        ));
        std::thread::sleep(std::time::Duration::from_millis(20));
        fs::write(note, "LINKS REWRITTEN BY AMBY").unwrap();
        assert!(!watcher::reconcile_self_write(
            &moved.state.self_writes.own_writes,
            note,
            "modify",
            1
        ));
        fs::remove_dir_all(moved.root).unwrap();
    }
}

#[cfg(test)]
mod blocked_database_guard_tests {
    use super::*;
    use amby_core::database::mutations::{
        create_database, CreateDatabaseRequest, DatabaseCreateMode,
    };
    use amby_core::database::rows::{
        create_database_row, CreateDatabaseRowRequest, DatabaseRowTemplate,
    };
    use amby_core::self_write::SelfWriteTracker;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct GuardVault {
        root: PathBuf,
        row_path: PathBuf,
        outside_path: PathBuf,
        dest_dir: PathBuf,
        context: VaultContext,
    }

    impl GuardVault {
        fn new() -> Self {
            let root =
                std::env::temp_dir().join(format!("amby-desktop-guard-{}", ulid::Ulid::generate()));
            fs::create_dir_all(&root).unwrap();
            let root = root.canonicalize().unwrap();
            let tracker = SelfWriteTracker::new();
            let created = create_database(
                &root,
                &tracker,
                &CreateDatabaseRequest {
                    expected_generation: 1,
                    mode: DatabaseCreateMode::Standalone,
                    parent_path: Some(root.to_string_lossy().into_owned()),
                    note_path: None,
                    name: "Alpha".to_owned(),
                },
            )
            .unwrap();
            let row = create_database_row(
                &root,
                &tracker,
                &CreateDatabaseRowRequest {
                    expected_generation: 1,
                    database_id: created.database_id,
                    title: "Alpha Row".to_owned(),
                    template: DatabaseRowTemplate::Empty,
                    lane: None,
                },
            )
            .unwrap();
            let row_path = PathBuf::from(&row.note_path);
            let outside_path = root.join("Outside.md");
            fs::write(&outside_path, "---\namby-id: outside-note\n---\nOutside\n").unwrap();
            let dest_dir = root.join("Dest");
            fs::create_dir_all(&dest_dir).unwrap();
            // Layers and loose drawings, inside the database and outside every database.
            for base in [row_path.parent().unwrap(), dest_dir.as_path()] {
                let bundle = base.join("Bundle");
                fs::create_dir_all(&bundle).unwrap();
                fs::write(bundle.join("Bundle.md"), "---\namby-id: b\n---\nText\n").unwrap();
                fs::write(bundle.join("Bundle.canvas"), "{}").unwrap();
                fs::write(base.join("Plain.md"), "---\namby-id: p\n---\nPlain\n").unwrap();
                fs::write(base.join("Loose.canvas"), "{}").unwrap();
                fs::write(base.join("Loose.excalidraw"), "{}").unwrap();
            }
            let recovery_dir = root.join(".amby/recovery/database_relations");
            fs::create_dir_all(&recovery_dir).unwrap();
            fs::write(recovery_dir.join("broken.json"), b"{ not json").unwrap();

            let context = VaultContext::new();
            context
                .activate(root.to_str().unwrap(), |_| Ok(()), |_, _| ())
                .unwrap();
            Self {
                root,
                row_path,
                outside_path,
                dest_dir,
                context,
            }
        }
    }

    impl Drop for GuardVault {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn desktop_commands_refuse_blocked_row_note_and_allow_outside_note() {
        let vault = GuardVault::new();
        let runtime = DatabaseRuntimeState::default();
        let watcher = WatcherState::new();
        let sync_calls = AtomicUsize::new(0);
        let note_renames = |_root: &Path, _changes: &[PathChange]| {
            sync_calls.fetch_add(1, Ordering::SeqCst);
        };

        let row = vault.row_path.to_string_lossy().into_owned();
        let dest = vault.dest_dir.to_string_lossy().into_owned();

        // The interface gets the typed code, not a general failure.
        let refused = [
            move_item_inner(
                &vault.context,
                &runtime,
                &watcher,
                &note_renames,
                row.clone(),
                dest.clone(),
            )
            .err(),
            rename_item_inner(
                &vault.context,
                &runtime,
                &watcher,
                &note_renames,
                row.clone(),
                "Renamed".to_owned(),
            )
            .err(),
            delete_item_inner(
                &vault.context,
                &watcher,
                Some(&runtime),
                row.clone(),
                crate::recycle_bin::DeleteMode::Permanent,
            )
            .err(),
            archive_item_inner(&vault.context, &watcher, Some(&runtime), row).err(),
        ];
        for refusal in refused {
            let refusal = refusal.unwrap();
            assert_eq!(refusal.detail, "recoveryRequired");
            assert_eq!(refusal.code, StorageErrorCode::RecoveryRequired);
        }
        assert_eq!(
            sync_calls.load(Ordering::SeqCst),
            0,
            "sync must not be notified for refused moves or renames"
        );
        assert!(vault.row_path.exists());

        let outside = vault.outside_path.to_string_lossy().into_owned();
        let moved = move_item_inner(
            &vault.context,
            &runtime,
            &watcher,
            &note_renames,
            outside,
            dest,
        )
        .unwrap();
        let moved_path = moved.mutation.primary_path.unwrap();
        let renamed = rename_item_inner(
            &vault.context,
            &runtime,
            &watcher,
            &note_renames,
            moved_path,
            "OutsideRenamed".to_owned(),
        )
        .unwrap();
        let renamed_path = renamed.mutation.primary_path.unwrap();
        archive_item_inner(
            &vault.context,
            &watcher,
            Some(&runtime),
            renamed_path.clone(),
        )
        .unwrap();
        assert!(!Path::new(&renamed_path).exists());
    }

    /// Every file and folder of the vault with its bytes. The lock files are left out: Windows
    /// refuses to read one while it is held.
    fn snapshot(root: &Path) -> std::collections::BTreeMap<PathBuf, Option<Vec<u8>>> {
        let mut found = std::collections::BTreeMap::new();
        let mut folders = vec![root.to_path_buf()];
        while let Some(folder) = folders.pop() {
            for entry in fs::read_dir(&folder).unwrap() {
                let path = entry.unwrap().path();
                if path.ends_with(".amby/operation.lock") || path.ends_with(".amby/text-write.lock")
                {
                    continue;
                }
                if path.is_dir() {
                    folders.push(path.clone());
                    found.insert(path, None);
                } else {
                    let bytes = fs::read(&path).unwrap();
                    found.insert(path, Some(bytes));
                }
            }
        }
        found
    }

    fn fake_trash(
        _vault: &Path,
        note_path: &Path,
        _kind: &str,
    ) -> Result<FsMutationResult, ItemError> {
        // Gone already when an earlier command of the test was not refused.
        let _ = fs::remove_file(note_path.with_extension("canvas"));
        Ok(FsMutationResult {
            tree_patch: None,
            also_touched: Vec::new(),
            undo: None,
            primary_id: None,
            primary_path: Some(path_string(note_path)),
            path_changes: Vec::new(),
            deleted_paths: Vec::new(),
            deleted_ids: Vec::new(),
        })
    }

    #[test]
    fn layer_commands_refuse_a_held_database_and_change_nothing() {
        let vault = GuardVault::new();
        let runtime = DatabaseRuntimeState::default();
        let watcher = WatcherState::new();
        let held = vault.row_path.parent().unwrap().to_path_buf();
        let text = |path: PathBuf| path.to_string_lossy().into_owned();
        let before = snapshot(&vault.root);

        let bundle = held.join("Bundle/Bundle.md");
        let refused = [
            (
                "create on a plain note",
                create_layer_inner(
                    &vault.context,
                    &watcher,
                    &runtime,
                    &held.join("Plain.md"),
                    "canvas",
                )
                .err(),
            ),
            (
                "create on a bundle",
                create_layer_inner(&vault.context, &watcher, &runtime, &bundle, "sketch").err(),
            ),
            (
                "unlink",
                unlink_layer_locked(&vault.context, &watcher, &text(bundle.clone()), "canvas")
                    .err(),
            ),
            (
                "delete",
                delete_layer_locked(
                    &vault.context,
                    &watcher,
                    &text(bundle),
                    "canvas",
                    fake_trash,
                )
                .err(),
            ),
            (
                "attach canvas",
                attach_drawing_locked(
                    &vault.context,
                    &watcher,
                    &text(held.join("Loose.canvas")),
                    "Canvas",
                    attach_canvas_impl,
                )
                .err(),
            ),
            (
                "attach sketch",
                attach_drawing_locked(
                    &vault.context,
                    &watcher,
                    &text(held.join("Loose.excalidraw")),
                    "Sketch",
                    attach_sketch_impl,
                )
                .err(),
            ),
        ];
        for (what, refusal) in refused {
            let refusal = refusal.unwrap_or_else(|| panic!("{what} was not refused"));
            assert_eq!(refusal.code, StorageErrorCode::RecoveryRequired, "{what}");
            assert_eq!(refusal.detail, "recoveryRequired", "{what}");
        }
        assert_eq!(snapshot(&vault.root), before);
    }

    #[test]
    fn layer_commands_work_outside_a_held_database() {
        let vault = GuardVault::new();
        let runtime = DatabaseRuntimeState::default();
        let watcher = WatcherState::new();
        let free = vault.dest_dir.clone();
        let text = |path: PathBuf| path.to_string_lossy().into_owned();
        let bundle = free.join("Bundle/Bundle.md");

        create_layer_inner(&vault.context, &watcher, &runtime, &bundle, "sketch").unwrap();
        unlink_layer_locked(&vault.context, &watcher, &text(bundle.clone()), "sketch").unwrap();
        delete_layer_locked(
            &vault.context,
            &watcher,
            &text(bundle),
            "canvas",
            fake_trash,
        )
        .unwrap();
        attach_drawing_locked(
            &vault.context,
            &watcher,
            &text(free.join("Loose.canvas")),
            "Canvas",
            attach_canvas_impl,
        )
        .unwrap();
    }
}
