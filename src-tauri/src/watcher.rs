use crate::lock_util::LockExt;
#[cfg(test)]
pub use amby_core::self_write::content_reads_for_test;
use amby_core::self_write::SelfWriteTracker;
pub use amby_core::self_write::{
    fingerprint_for_bytes, is_amby_temporary_file, path_fingerprint, path_fingerprint_for_move,
    reconcile_self_write, PathFingerprint, PreparedSelfWrite, SelfWriteRecord,
};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

/// Payload emitted to the frontend when an external file-system change is
/// detected in the vault (creates, modifies, deletes).
#[derive(serde::Serialize, Clone, Debug, PartialEq, Eq)]
pub struct VaultFileChangedPayload {
    pub kind: String, // "create" | "modify" | "remove" | "rename"
    pub path: String,
    #[serde(skip)]
    pub generation: u64,
}

/// Explicit notifications for successful writes hidden by own-write suppression.
#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PublishedFiles {
    pub generation: u64,
    pub paths: Vec<String>,
    pub origin_window: Option<String>,
}

pub fn notify_published_files(
    app: &tauri::AppHandle,
    vault: &Path,
    generation: u64,
    paths: &[PathBuf],
    origin_window: Option<&str>,
) {
    use tauri::Emitter;
    if paths.is_empty() {
        return;
    }
    let payload = PublishedFiles {
        generation,
        paths: paths
            .iter()
            .map(|path| path.to_string_lossy().into_owned())
            .collect(),
        origin_window: origin_window.map(str::to_owned),
    };
    if let Err(error) = app.emit("amby:files-changed", payload) {
        tracing::warn!(event = "published_files_event_failed", %error);
    }
    for path in paths {
        if let Some(change) = crate::database::events::classify_path(vault, path, generation) {
            if let Err(error) = app.emit("database:changed", change) {
                tracing::warn!(event = "database_change_event_failed", %error);
            }
        }
        if let Some(change) =
            crate::project::events::classify_path(vault, path, "modify", generation)
        {
            if let Err(error) = app.emit("project:changed", change) {
                tracing::warn!(event = "project_change_event_failed", %error);
            }
        }
    }
}

pub(crate) fn emit_icons_favorites_changed(app: &tauri::AppHandle, generation: u64) {
    use tauri::Emitter;
    let _ = app.emit("amby:icons-favorites-changed", generation);
}

fn is_icons_favorites_path(vault: &Path, path: &Path) -> bool {
    path.strip_prefix(vault)
        .is_ok_and(amby_core::icons_favorites::is_watched_path)
}

/// Emit one watcher change and its database/project classifications together.
/// During a sync batch the caller invokes this only after the batch is released.
pub fn emit_external_change(
    app: &tauri::AppHandle,
    vault: &Path,
    generation: u64,
    change: VaultFileChangedPayload,
) {
    use tauri::Emitter;
    let path = Path::new(&change.path);
    if !path.starts_with(vault) {
        return;
    }
    if is_icons_favorites_path(vault, path) || path == vault.join(".amby") || path == vault {
        emit_icons_favorites_changed(app, generation);
        if path != vault {
            return;
        }
    }
    if let Some(database_change) = crate::database::events::classify_path(vault, path, generation) {
        let summary = crate::database::events::coalesce(std::iter::once(database_change.clone()));
        tracing::debug!(
            changed_paths = summary.changed_paths.len(),
            containers = summary.containers.len(),
            requires_full_rebuild = summary.requires_full_rebuild,
            "database watcher invalidation"
        );
        let _ = app.emit("database:changed", database_change);
    }
    if let Some(project_change) =
        crate::project::events::classify_path(vault, path, &change.kind, generation)
    {
        let _ = app.emit("project:changed", project_change);
    }
    let _ = app.emit("vault-file-changed", change);
}

pub(crate) fn emit_workspace_config_changed(app: &tauri::AppHandle, generation: u64) {
    use tauri::Emitter;
    let _ = app.emit("workspace:config-changed", generation);
}

pub(crate) fn workspace_config_changed(
    event: &notify::Result<notify::Event>,
    vault: &Path,
    own_writes: &Mutex<HashMap<PathBuf, SelfWriteRecord>>,
    generation: u64,
) -> bool {
    let workspace = vault.join(".amby/workspace.json");
    match event {
        Ok(event) if !event.need_rescan() => watched_event_kind(&event.kind).is_some_and(|kind| {
            event.paths.is_empty()
                || event.paths.iter().any(|path| {
                    path == &vault.join(".amby")
                        || (path == &workspace
                            && !reconcile_self_write(own_writes, path, kind, generation))
                })
        }),
        _ => true,
    }
}

pub fn watched_event_kind(kind: &notify::EventKind) -> Option<&'static str> {
    match kind {
        notify::EventKind::Create(_) => Some("create"),
        notify::EventKind::Modify(notify::event::ModifyKind::Name(_)) => Some("rename"),
        notify::EventKind::Modify(_) | notify::EventKind::Any => Some("modify"),
        notify::EventKind::Remove(_) => Some("remove"),
        _ => None,
    }
}

/// Queue invalidations before notifying renderers. Missing event detail or OS
/// overflow requires a content rescan, not a metadata-only refresh.
pub fn queue_external_changes(
    event: notify::Result<notify::Event>,
    vault: &Path,
    own_writes: &Mutex<HashMap<PathBuf, SelfWriteRecord>>,
    generation: u64,
    index_changes: &Mutex<HashSet<PathBuf>>,
) -> Vec<VaultFileChangedPayload> {
    let changes = match event {
        Ok(event) if !event.need_rescan() => {
            let Some(kind) = watched_event_kind(&event.kind) else {
                return Vec::new();
            };
            if event.paths.is_empty() {
                vec![VaultFileChangedPayload {
                    kind: "modify".into(),
                    path: vault.to_string_lossy().into(),
                    generation,
                }]
            } else {
                event
                    .paths
                    .iter()
                    .filter(|path| {
                        path.starts_with(vault)
                            && (is_icons_favorites_path(vault, path)
                                || *path == &vault.join(".amby")
                                || !path.components().any(|c| c.as_os_str() == ".amby"))
                            && !is_amby_temporary_file(path)
                            && !reconcile_self_write(own_writes, path, kind, generation)
                    })
                    .map(|path| VaultFileChangedPayload {
                        kind: kind.into(),
                        path: path.to_string_lossy().into(),
                        generation,
                    })
                    .collect()
            }
        }
        _ => vec![VaultFileChangedPayload {
            kind: "modify".into(),
            path: vault.to_string_lossy().into(),
            generation,
        }],
    };
    index_changes
        .lock_or_recover()
        .extend(changes.iter().filter_map(|change| {
            let path = PathBuf::from(&change.path);
            (!is_icons_favorites_path(vault, &path) && path != vault.join(".amby")).then_some(path)
        }));
    changes
}

/// Merges the events of the watcher while a batch of changes from synchronisation is applied
/// (docs/sync-plan.md, Р8): the renderer gets each path once, after the batch, instead of a storm
/// of events in the middle of it. Outside a batch events pass through at once.
#[derive(Debug, Default)]
pub struct EventBatch {
    state: Mutex<BatchState>,
}

#[derive(Debug, Default)]
struct BatchState {
    depth: u32,
    held: Vec<VaultFileChangedPayload>,
}

impl EventBatch {
    /// A batch begins (batches nest).
    pub fn begin(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.depth += 1;
        }
    }

    /// The events to send now: all of `events` outside a batch, none inside one (they are held).
    pub fn push(&self, events: Vec<VaultFileChangedPayload>) -> Vec<VaultFileChangedPayload> {
        let Ok(mut state) = self.state.lock() else {
            return events;
        };
        if state.depth == 0 {
            return events;
        }
        state.held.extend(events);
        Vec::new()
    }

    /// A batch ends; when the outermost one ends, the held events are returned, each path once
    /// with its latest kind in the order the paths first appeared.
    pub fn end(&self) -> Vec<VaultFileChangedPayload> {
        let Ok(mut state) = self.state.lock() else {
            return Vec::new();
        };
        if state.depth == 0 {
            return Vec::new();
        }
        state.depth -= 1;
        if state.depth > 0 {
            return Vec::new();
        }
        // Keep the lock for the merge so concurrent begin/push/end calls retain their
        // existing ordering around batch release.
        let mut held = std::mem::take(&mut state.held);
        let mut merged: Vec<VaultFileChangedPayload> = Vec::new();
        let mut positions: HashMap<(&str, u64), usize> = HashMap::new();
        for event in &mut held {
            let key = (event.path.as_str(), event.generation);
            let kind = std::mem::take(&mut event.kind);
            match positions.entry(key) {
                std::collections::hash_map::Entry::Occupied(entry) => {
                    merged[*entry.get()].kind = kind;
                }
                std::collections::hash_map::Entry::Vacant(entry) => {
                    entry.insert(merged.len());
                    merged.push(VaultFileChangedPayload {
                        path: event.path.clone(),
                        generation: event.generation,
                        kind,
                    });
                }
            }
        }
        merged
    }

    #[cfg(feature = "native-contract")]
    pub(crate) fn holds_path(&self, path: &Path) -> bool {
        self.state.lock().is_ok_and(|state| {
            state
                .held
                .iter()
                .any(|event| Path::new(&event.path) == path)
        })
    }
}

/// Owns the active OS watcher and the state shared with its callbacks.
pub struct WatcherState {
    /// Dropping the watcher unregisters the OS watch.
    pub watcher: Mutex<Option<notify::RecommendedWatcher>>,
    pub self_writes: SelfWriteTracker,
    pub batch: Arc<EventBatch>,
}

impl Default for WatcherState {
    fn default() -> Self {
        Self::new()
    }
}

impl WatcherState {
    /// Android can suspend delivery while another activity is in front. Invalidate the
    /// entire index before notifying the renderer, just as for an OS watcher overflow.
    #[cfg(any(test, target_os = "android"))]
    pub(crate) fn resume_changes(
        &self,
        vault: &Path,
        generation: u64,
        index_changes: &Mutex<HashSet<PathBuf>>,
    ) -> Option<Vec<VaultFileChangedPayload>> {
        if generation == 0
            || self
                .self_writes
                .active_generation
                .load(std::sync::atomic::Ordering::Acquire)
                != generation
        {
            return None;
        }
        let changes = queue_external_changes(
            Ok(notify::Event::new(notify::EventKind::Any)),
            vault,
            &self.self_writes.own_writes,
            generation,
            index_changes,
        );
        Some(self.batch.push(changes))
    }

    pub fn new() -> Self {
        Self {
            watcher: Mutex::new(None),
            self_writes: SelfWriteTracker::new(),
            batch: Arc::new(EventBatch::default()),
        }
    }
}

#[cfg(test)]
mod event_batch_tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn resume_invalidates_only_the_active_generation_and_obeys_sync_batches() {
        let state = WatcherState::new();
        let root = Path::new("vault");
        let index = Mutex::new(HashSet::new());
        assert!(state.resume_changes(root, 0, &index).is_none());
        state
            .self_writes
            .active_generation
            .store(7, std::sync::atomic::Ordering::Release);
        assert!(state.resume_changes(root, 6, &index).is_none());
        assert!(index.lock().unwrap().is_empty());
        state.batch.begin();
        for _ in 0..2 {
            assert!(state.resume_changes(root, 7, &index).unwrap().is_empty());
        }
        assert_eq!(*index.lock().unwrap(), HashSet::from([root.to_owned()]));
        assert_eq!(
            state.batch.end(),
            vec![event_with_generation("modify", "vault", 7)]
        );
        assert_eq!(state.resume_changes(root, 7, &index).unwrap().len(), 1);
    }

    fn event(kind: &str, path: &str) -> VaultFileChangedPayload {
        VaultFileChangedPayload {
            kind: kind.into(),
            path: path.into(),
            generation: 1,
        }
    }

    fn event_with_generation(kind: &str, path: &str, generation: u64) -> VaultFileChangedPayload {
        VaultFileChangedPayload {
            kind: kind.into(),
            path: path.into(),
            generation,
        }
    }

    fn old_merge(events: Vec<VaultFileChangedPayload>) -> Vec<VaultFileChangedPayload> {
        let mut merged: Vec<VaultFileChangedPayload> = Vec::new();
        for event in events {
            match merged
                .iter_mut()
                .find(|seen| seen.path == event.path && seen.generation == event.generation)
            {
                Some(seen) => seen.kind = event.kind,
                None => merged.push(event),
            }
        }
        merged
    }

    fn batched_merge(events: Vec<VaultFileChangedPayload>) -> Vec<VaultFileChangedPayload> {
        let batch = EventBatch::default();
        batch.begin();
        assert!(batch.push(events).is_empty());
        batch.end()
    }

    fn benchmark_batch_merge(events: &[VaultFileChangedPayload]) -> (Duration, Duration) {
        let expected = old_merge(events.to_vec());
        let warm = batched_merge(events.to_vec());
        assert_eq!(warm, expected);

        let mut samples = Vec::with_capacity(5);
        let mut baseline = Vec::with_capacity(5);
        for _ in 0..5 {
            let input = events.to_vec();
            let start = Instant::now();
            let original = old_merge(input);
            baseline.push(start.elapsed());
            assert_eq!(original, expected);
            let batch = EventBatch::default();
            batch.begin();
            assert!(batch.push(events.to_vec()).is_empty());
            let started = Instant::now();
            let merged = batch.end();
            let elapsed = started.elapsed();
            assert_eq!(merged, expected);
            std::hint::black_box(merged.len());
            samples.push(elapsed);
        }
        samples.sort_unstable();
        baseline.sort_unstable();
        (baseline[2], samples[2])
    }

    #[test]
    fn event_batch_matches_the_previous_algorithm_for_mixed_sequences() {
        let sequences = [
            vec![
                event_with_generation("create", "/v/a.md", 1),
                event_with_generation("modify", "/v/b.md", 1),
                event_with_generation("remove", "/v/a.md", 2),
                event_with_generation("rename", "/v/a.md", 1),
                event_with_generation("modify", "/v/b.md", 1),
            ],
            vec![
                event_with_generation("remove", "/v/c.md", 8),
                event_with_generation("create", "/v/a.md", 3),
                event_with_generation("modify", "/v/c.md", 8),
                event_with_generation("rename", "/v/a.md", 4),
                event_with_generation("create", "/v/a.md", 3),
                event_with_generation("modify", "/v/d.md", 4),
            ],
            vec![],
        ];

        for sequence in sequences {
            assert_eq!(batched_merge(sequence.clone()), old_merge(sequence));
        }
    }

    #[test]
    #[ignore = "manual event batch performance benchmark"]
    fn event_batch_merge_benchmark() {
        let unique = |count: usize| {
            (0..count)
                .map(|index| event_with_generation("modify", &format!("/v/{index}.md"), 1))
                .collect::<Vec<_>>()
        };
        let repeated = (0..10_000)
            .map(|index| {
                event_with_generation(
                    "modify",
                    &format!("/v/{}.md", index % 100),
                    (index % 2) as u64,
                )
            })
            .collect::<Vec<_>>();
        let duplicate_heavy = (0..10_000)
            .map(|index| {
                let path = format!("/v/{}.md", index % 100);
                let kind = ["create", "modify", "remove", "rename"][(index / 200) % 4];
                event_with_generation(kind, &path, ((index / 100) % 2) as u64)
            })
            .collect::<Vec<_>>();

        for (name, events) in [
            ("unique-1k", unique(1_000)),
            ("unique-10k", unique(10_000)),
            ("duplicates-10k-100-keys", repeated),
            ("duplicates-10k-200-keys", duplicate_heavy),
        ] {
            let (before, after) = benchmark_batch_merge(&events);
            eprintln!("{name}: five-run median {before:?} -> {after:?}");
        }
    }

    #[test]
    fn sidecar_and_image_replacements_invalidate_workspace_metadata_without_indexing() {
        let vault = Path::new("/vault");
        let tracker = SelfWriteTracker::new();
        let event = notify::Event::new(notify::EventKind::Modify(notify::event::ModifyKind::Name(
            notify::event::RenameMode::Both,
        )))
        .add_path(vault.join(".amby/.icons.jsonl.amby-tmp-1"))
        .add_path(vault.join(".amby/icons.jsonl"))
        .add_path(vault.join(".amby/icon-images/icon.png"))
        .add_path(vault.join(".amby/session.json"));
        let index = Mutex::new(HashSet::new());
        let changes = queue_external_changes(Ok(event), vault, &tracker.own_writes, 1, &index);
        assert_eq!(
            changes
                .iter()
                .map(|change| change.path.as_str())
                .collect::<Vec<_>>(),
            [
                vault.join(".amby/icons.jsonl").to_string_lossy(),
                vault.join(".amby/icon-images/icon.png").to_string_lossy()
            ]
        );
        assert!(index.lock_or_recover().is_empty());
    }

    #[test]
    fn recovered_staging_moves_are_neither_reported_nor_indexed() {
        let vault = Path::new("/vault");
        let tracker = SelfWriteTracker::new();
        let event = notify::Event::new(notify::EventKind::Modify(notify::event::ModifyKind::Name(
            notify::event::RenameMode::Both,
        )))
        .add_path(vault.join("Notes/.a.md.amby-tmp-1-2"))
        .add_path(vault.join(".amby/recovery/staging/01ARZ3NDEKTSV4RRFFQ69G5FAV.a.md.amby-tmp-1-2"))
        .add_path(vault.join(".amby/recovery/staging/01ARZ3NDEKTSV4RRFFQ69G5FAV.origin.txt"));
        let index = Mutex::new(HashSet::new());
        assert!(
            queue_external_changes(Ok(event), vault, &tracker.own_writes, 1, &index).is_empty()
        );
        assert!(index.lock_or_recover().is_empty());
    }

    #[test]
    fn a_workspace_config_replace_invalidates_settings_without_entering_the_note_index() {
        let vault = Path::new("/vault");
        let tracker = SelfWriteTracker::new();
        let event = notify::Event::new(notify::EventKind::Modify(notify::event::ModifyKind::Name(
            notify::event::RenameMode::Both,
        )))
        .add_path(vault.join(".amby/workspace.json.temporary"))
        .add_path(vault.join(".amby/workspace.json"));
        assert!(workspace_config_changed(
            &Ok(event.clone()),
            vault,
            &tracker.own_writes,
            1
        ));
        let index = Mutex::new(HashSet::new());
        assert!(
            queue_external_changes(Ok(event), vault, &tracker.own_writes, 1, &index).is_empty()
        );
        assert!(index.lock_or_recover().is_empty());
        let other_meta =
            notify::Event::new(notify::EventKind::Modify(notify::event::ModifyKind::Any))
                .add_path(vault.join(".amby/session.json"));
        assert!(!workspace_config_changed(
            &Ok(other_meta),
            vault,
            &tracker.own_writes,
            1
        ));
    }

    #[test]
    fn outside_a_batch_events_pass_at_once() {
        // Р8: only the batch of synchronisation holds events back
        let batch = EventBatch::default();
        let events = vec![event("modify", "/v/a.md"), event("create", "/v/b.md")];
        assert_eq!(batch.push(events.clone()), events);
        assert!(batch.end().is_empty(), "no batch was open");
    }

    #[test]
    fn inside_a_batch_events_are_held_and_sent_once_afterwards() {
        // Р8: the renderer gets each path once, after the batch
        let batch = EventBatch::default();
        batch.begin();
        assert!(batch
            .push(vec![event("create", "/v/a.md"), event("modify", "/v/b.md")])
            .is_empty());
        assert!(batch
            .push(vec![event("modify", "/v/a.md"), event("modify", "/v/c.md")])
            .is_empty());
        assert_eq!(
            batch.end(),
            vec![
                event("modify", "/v/a.md"),
                event("modify", "/v/b.md"),
                event("modify", "/v/c.md"),
            ],
            "each path once, the latest kind, in order of first appearance"
        );
        // And the batch is closed: events pass again.
        assert_eq!(
            batch.push(vec![event("modify", "/v/d.md")]),
            vec![event("modify", "/v/d.md")]
        );

        batch.begin();
        batch.push(vec![event("create", "/v/e.md")]);
        assert_eq!(batch.end(), vec![event("create", "/v/e.md")]);
    }

    #[test]
    fn empty_batch_releases_no_events() {
        let batch = EventBatch::default();
        batch.begin();
        assert!(batch.push(Vec::new()).is_empty());
        assert!(batch.end().is_empty());
    }

    #[test]
    fn batch_keeps_events_from_different_vault_generations_separate() {
        let batch = EventBatch::default();
        batch.begin();
        batch.push(vec![event("modify", "/v/a.md")]);
        let mut newer = event("remove", "/v/a.md");
        newer.generation = 2;
        batch.push(vec![newer.clone()]);
        assert_eq!(batch.end(), vec![event("modify", "/v/a.md"), newer]);
    }

    #[test]
    fn batches_nest_and_only_the_outermost_end_releases_the_events() {
        let batch = EventBatch::default();
        batch.begin();
        batch.begin();
        batch.push(vec![event("modify", "/v/a.md")]);
        assert!(batch.end().is_empty(), "the inner end releases nothing");
        assert!(batch.push(vec![event("modify", "/v/b.md")]).is_empty());
        assert_eq!(
            batch.end(),
            vec![event("modify", "/v/a.md"), event("modify", "/v/b.md")]
        );
    }

    #[test]
    fn an_end_without_a_begin_is_harmless() {
        let batch = EventBatch::default();
        assert!(batch.end().is_empty());
        batch.begin();
        batch.push(vec![event("remove", "/v/a.md")]);
        assert_eq!(batch.end().len(), 1);
    }

    #[test]
    fn watcher_keeps_rename_events() {
        let kind = notify::EventKind::Modify(notify::event::ModifyKind::Name(
            notify::event::RenameMode::Any,
        ));
        assert_eq!(watched_event_kind(&kind), Some("rename"));
    }
    #[test]
    fn queueing_changes_survives_an_index_queue_poisoned_by_a_panic() {
        let queue = std::sync::Arc::new(Mutex::new(HashSet::new()));
        let clone = std::sync::Arc::clone(&queue);
        let _ = std::thread::spawn(move || {
            let _guard = clone.lock().unwrap();
            panic!("poison the index queue");
        })
        .join();
        assert!(queue.is_poisoned());
        let own_writes = Mutex::new(HashMap::new());

        let changes = queue_external_changes(
            Err(notify::Error::generic("overflow")),
            Path::new("/vault"),
            &own_writes,
            1,
            &queue,
        );

        assert_eq!(changes.len(), 1);
        assert_eq!(queue.lock().unwrap().len(), 1);
    }

    /// macOS sends no event for the deletion of a file that was published as a hard link, so a
    /// file Amby created could vanish unnoticed.
    #[test]
    fn deleting_a_file_amby_created_is_reported() {
        use notify::Watcher;
        use std::time::Duration;
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("amby-watch-new-file-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let (sender, events) = std::sync::mpsc::channel();
        let mut watcher = notify::recommended_watcher(move |event| {
            let _ = sender.send(event);
        })
        .unwrap();
        watcher
            .watch(&root, notify::RecursiveMode::Recursive)
            .unwrap();
        let file = root.join("amby-story.json");
        amby_core::atomic_fs::atomic_write_bytes_new(&file, b"{}").unwrap();
        // The events of the creation come first; the deletion has to be a separate batch.
        while events.recv_timeout(Duration::from_millis(1500)).is_ok() {}

        std::fs::remove_file(&file).unwrap();

        let mut reported = false;
        while let Ok(event) = events.recv_timeout(Duration::from_secs(3)) {
            let event: notify::Event = event.unwrap();
            if event
                .paths
                .iter()
                .any(|path| path.ends_with("amby-story.json"))
                && watched_event_kind(&event.kind) == Some("remove")
            {
                reported = true;
                break;
            }
        }
        drop(watcher);
        std::fs::remove_dir_all(&root).unwrap();
        assert!(reported, "the deletion was not reported");
    }
}
