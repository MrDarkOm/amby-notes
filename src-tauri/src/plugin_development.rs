use crate::{
    app_data, frontmatter,
    package_manager::{
        compute_sha256, parse_development_manifest, ModuleManifest, PluginPackageError,
        VerifiedCommunityModuleBundle, MAX_PACKAGE_BYTES, MAX_PLUGIN_META_BYTES,
    },
    paths,
};
use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{ErrorKind, Read},
    path::{Path, PathBuf},
    sync::{mpsc, Arc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

pub(crate) const LIST_FILE: &str = "plugin-development.json";
const MANIFEST: &str = "manifest.json";
const CHANGED: &str = "amby:development-plugins-changed";
const DEBOUNCE: Duration = Duration::from_millis(180);
type PluginResult<T> = Result<T, PluginPackageError>;

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct DevelopmentPlugin {
    id: String,
    path: String,
    name: String,
    author: String,
}

#[derive(serde::Serialize, specta::Type)]
pub struct DevelopmentPluginSelection {
    plugin: DevelopmentPlugin,
    token: String,
}

#[derive(serde::Serialize, specta::Type)]
pub struct DevelopmentPluginSnapshot {
    enabled: bool,
    plugins: Vec<DevelopmentPlugin>,
}

#[derive(Default)]
pub(crate) struct DevelopmentPluginState {
    pending: Mutex<HashMap<String, DevelopmentPluginSelection>>,
    watching: Mutex<WatchState>,
}

#[derive(Default)]
struct WatchState {
    enabled: bool,
    third_party: bool,
    folders: HashMap<String, (String, FolderWatch)>,
}

fn invalid(error: impl ToString) -> PluginPackageError {
    PluginPackageError::new("INVALID_ARCHIVE", error.to_string())
}

fn staging(error: impl ToString) -> PluginPackageError {
    PluginPackageError::new("STAGING_FAILED", error.to_string())
}

fn canonical_folder(path: &Path) -> PluginResult<PathBuf> {
    let path = path.canonicalize().map_err(invalid)?;
    if !path.is_dir() {
        return Err(invalid("Expected a plugin folder"));
    }
    Ok(path)
}

fn approved_folder(path: &str) -> PluginResult<PathBuf> {
    let approved = Path::new(path);
    let canonical = canonical_folder(approved)?;
    if canonical != approved {
        return Err(PluginPackageError::new(
            "PATH_TRAVERSAL",
            "Plugin folder moved",
        ));
    }
    Ok(canonical)
}

fn read_text(root: &Path, relative: &str, max_bytes: usize) -> PluginResult<String> {
    let path = paths::confine_rel_no_symlinks(root, relative)
        .map_err(|error| PluginPackageError::new("PATH_TRAVERSAL", error))?;
    let metadata = fs::symlink_metadata(&path).map_err(invalid)?;
    if !metadata.is_file() {
        return Err(invalid("Expected a regular plugin file"));
    }
    let too_large = || PluginPackageError::new("SIZE_LIMIT", "Plugin exceeds the size limit");
    if metadata.len() > max_bytes as u64 {
        return Err(too_large());
    }
    let mut bytes = Vec::new();
    File::open(path)
        .map_err(invalid)?
        .take(max_bytes as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(invalid)?;
    if bytes.len() > max_bytes {
        return Err(too_large());
    }
    String::from_utf8(bytes).map_err(invalid)
}

fn read_manifest(root: &Path) -> PluginResult<ModuleManifest> {
    parse_development_manifest(&read_text(root, MANIFEST, MAX_PLUGIN_META_BYTES)?)
}

fn read_folder(root: &Path) -> PluginResult<VerifiedCommunityModuleBundle> {
    let mut manifest = read_manifest(root)?;
    let entry_source = read_text(root, &manifest.entry, MAX_PACKAGE_BYTES)?;
    let style_source = manifest
        .style
        .as_ref()
        .map(|style| read_text(root, style, MAX_PACKAGE_BYTES - entry_source.len()))
        .transpose()?;

    // Hash this snapshot for the existing renderer policy. The folder has no checksum file.
    manifest.checksums.insert(
        manifest.entry.clone(),
        compute_sha256(entry_source.as_bytes()),
    );
    if let Some((style, contents)) = manifest.style.as_ref().zip(style_source.as_ref()) {
        manifest
            .checksums
            .insert(style.clone(), compute_sha256(contents.as_bytes()));
    }
    Ok(VerifiedCommunityModuleBundle {
        manifest,
        entry_source,
        style_source,
        trust: "community".into(),
        source: None,
    })
}

pub(crate) fn snapshot(app: &AppHandle) -> PluginResult<DevelopmentPluginSnapshot> {
    let root = app_data::app_root(app).map_err(staging)?;
    Ok(DevelopmentPluginSnapshot {
        enabled: app_data::plugin_pref(&root, "pluginDeveloperMode"),
        plugins: read_list(&root)?,
    })
}

fn read_list(root: &Path) -> PluginResult<Vec<DevelopmentPlugin>> {
    let path = paths::confine_rel_no_symlinks(root, LIST_FILE).map_err(staging)?;
    match fs::read_to_string(path) {
        Ok(contents) => serde_json::from_str(&contents).map_err(staging),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(staging(error)),
    }
}

fn update_list(
    app: &AppHandle,
    update: impl FnOnce(&mut Vec<DevelopmentPlugin>, &Path) -> PluginResult<()>,
) -> PluginResult<()> {
    {
        let _guard = app_data::lock_app_data_writes().map_err(staging)?;
        let root = app_data::app_root(app).map_err(staging)?;
        let mut plugins = read_list(&root)?;
        update(&mut plugins, &root)?;
        let path = paths::confine_rel_no_symlinks(&root, LIST_FILE).map_err(staging)?;
        let contents = serde_json::to_string_pretty(&plugins).map_err(staging)?;
        frontmatter::atomic_write(&path, &contents).map_err(staging)?;
    }
    refresh_watchers(app);
    let _ = app.emit(CHANGED, Option::<String>::None);
    Ok(())
}

pub(crate) fn pick(
    app: &AppHandle,
    window: String,
    path: PathBuf,
) -> PluginResult<DevelopmentPluginSelection> {
    let root = app_data::app_root(app).map_err(staging)?;
    require_developer_mode(&root)?;
    let path = canonical_folder(&path)?;
    let path_str = path
        .to_str()
        .ok_or_else(|| invalid("Unsupported plugin folder path"))?;
    let manifest = read_folder(&path)?.manifest;
    let plugin = DevelopmentPlugin {
        id: manifest.id,
        path: path_str.to_owned(),
        name: manifest.name,
        author: manifest.publisher,
    };
    let token = ulid::Ulid::generate().to_string();
    let state = app.state::<DevelopmentPluginState>();
    state.pending.lock().map_err(staging)?.insert(
        window,
        DevelopmentPluginSelection {
            plugin: plugin.clone(),
            token: token.clone(),
        },
    );
    Ok(DevelopmentPluginSelection { plugin, token })
}

pub(crate) fn connect(app: &AppHandle, window: &str, token: &str) -> PluginResult<()> {
    let state = app.state::<DevelopmentPluginState>();
    let pending = {
        let mut pending = state.pending.lock().map_err(staging)?;
        if pending.get(window).is_none_or(|pick| pick.token != token) {
            return Err(invalid("Select the folder in the native picker first"));
        }
        pending
            .remove(window)
            .ok_or_else(|| invalid("Folder selection expired"))?
    };
    let plugin = pending.plugin;
    let root = approved_folder(&plugin.path)?;
    read_approved(&plugin, &root)?;
    update_list(app, |plugins, root| {
        require_developer_mode(root)?;
        if plugins
            .iter()
            .any(|entry| entry.id == plugin.id || entry.path == plugin.path)
        {
            return Err(PluginPackageError::new(
                "ALREADY_CONNECTED",
                "Plugin ID or folder is already connected",
            ));
        }
        plugins.push(plugin);
        Ok(())
    })
}

pub(crate) fn disconnect(app: &AppHandle, id: &str) -> PluginResult<()> {
    update_list(app, |plugins, _| {
        plugins.retain(|entry| entry.id != id);
        Ok(())
    })
}

fn require_developer_mode(root: &Path) -> PluginResult<()> {
    if !app_data::plugin_pref(root, "pluginDeveloperMode") {
        return Err(PluginPackageError::new(
            "DEVELOPER_MODE_DISABLED",
            "Developer mode is off",
        ));
    }
    Ok(())
}

fn connected_plugin(root: &Path, id: &str) -> PluginResult<DevelopmentPlugin> {
    require_developer_mode(root)?;
    read_list(root)?
        .into_iter()
        .find(|entry| entry.id == id)
        .ok_or_else(|| invalid("Plugin folder is disconnected"))
}

fn read_approved(
    plugin: &DevelopmentPlugin,
    path: &Path,
) -> PluginResult<VerifiedCommunityModuleBundle> {
    let bundle = read_folder(path)?;
    if bundle.manifest.id != plugin.id {
        return Err(invalid(
            "Plugin ID changed. Disconnect and select the folder again.",
        ));
    }
    Ok(bundle)
}

pub(crate) fn read(app: &AppHandle, id: &str) -> PluginResult<VerifiedCommunityModuleBundle> {
    let root = app_data::app_root(app).map_err(staging)?;
    if !crate::package_manager::is_third_party_plugins_enabled(&root) {
        return Err(PluginPackageError::new(
            "THIRD_PARTY_DISABLED",
            "Third-party plugins are off",
        ));
    }
    let plugin = connected_plugin(&root, id)?;
    read_approved(&plugin, &approved_folder(&plugin.path)?)
}

pub(crate) fn reload(app: &AppHandle, id: String) -> PluginResult<()> {
    connected_plugin(&app_data::app_root(app).map_err(staging)?, &id)?;
    app.emit(CHANGED, Some(id)).map_err(staging)
}

pub(crate) fn refresh_watchers(app: &AppHandle) {
    let Some(state) = app.try_state::<DevelopmentPluginState>() else {
        return;
    };
    let Ok(mut watching) = state.watching.lock() else {
        return;
    };
    let Ok(root) = app_data::app_root(app) else {
        return;
    };
    let enabled = app_data::plugin_pref(&root, "pluginDeveloperMode");
    let third_party = crate::package_manager::is_third_party_plugins_enabled(&root);
    let plugins = if enabled {
        read_list(&root).unwrap_or_default()
    } else {
        Vec::new()
    };

    watching.folders.retain(|id, (path, _)| {
        plugins
            .iter()
            .any(|entry| entry.id == *id && entry.path == *path)
    });
    for plugin in plugins {
        watching
            .folders
            .entry(plugin.id.clone())
            .or_insert_with(|| {
                let handle = app.clone();
                let id = plugin.id;
                let path = plugin.path;
                let watcher = FolderWatch::start(PathBuf::from(&path), move || {
                    let _ = handle.emit(CHANGED, Some(&id));
                });
                (path, watcher)
            });
    }
    let preferences_changed = watching.enabled != enabled || watching.third_party != third_party;
    watching.enabled = enabled;
    watching.third_party = third_party;
    drop(watching);
    if preferences_changed {
        let _ = app.emit(CHANGED, Option::<String>::None);
    }
}

enum WatchSignal {
    Change { root_changed: bool },
    Stop,
}

struct FolderWatch(mpsc::Sender<WatchSignal>);

impl Drop for FolderWatch {
    fn drop(&mut self) {
        let _ = self.0.send(WatchSignal::Stop);
    }
}

fn set_folder_watch(watcher: &mut RecommendedWatcher, path: &Path) {
    if !path
        .to_str()
        .is_some_and(|path| approved_folder(path).is_ok())
    {
        return;
    }
    log_watch_error(watcher.watch(path, RecursiveMode::Recursive));
}

fn log_watch_error(result: notify::Result<()>) {
    if let Err(error) = result {
        tracing::warn!(%error, "Could not watch development plugin path");
    }
}

fn update_source_paths(root: &Path, targets: &Mutex<Vec<PathBuf>>) {
    if let (Some(paths), Ok(mut targets)) = (source_paths(root), targets.lock()) {
        *targets = paths;
    }
}

fn source_paths(root: &Path) -> Option<Vec<PathBuf>> {
    let root = approved_folder(root.to_str()?).ok()?;
    let manifest = read_manifest(&root).ok()?;
    Some(
        std::iter::once(manifest.entry)
            .chain(manifest.style)
            .map(|path| root.join(path))
            .collect(),
    )
}

fn affects_source(event: &Event, root: &Path, sources: &[PathBuf]) -> bool {
    if matches!(event.kind, EventKind::Access(_)) {
        return false;
    }
    event.paths.is_empty()
        || event.paths.iter().any(|path| {
            path == root
                || path == &root.join(MANIFEST)
                || sources
                    .iter()
                    .any(|source| source.starts_with(path) && path.starts_with(root))
        })
}

impl FolderWatch {
    fn start(root: PathBuf, on_change: impl Fn() + Send + 'static) -> Self {
        let (sender, receiver) = mpsc::channel();
        let signals = sender.clone();
        let watched_root = root.clone();
        let sources = Arc::new(Mutex::new(Vec::new()));
        let watched_sources = sources.clone();
        let handler = move |event: notify::Result<Event>| {
            let root_changed = match event {
                Ok(event) => {
                    let Ok(sources) = watched_sources.lock() else {
                        return;
                    };
                    if !affects_source(&event, &watched_root, &sources) {
                        return;
                    }
                    event.paths.contains(&watched_root)
                }
                Err(error) => {
                    tracing::warn!(%error, "Development plugin watcher lost events");
                    false
                }
            };
            let _ = signals.send(WatchSignal::Change { root_changed });
        };
        let config = Config::default().with_follow_symlinks(false);
        let mut watcher = match RecommendedWatcher::new(handler, config) {
            Ok(watcher) => watcher,
            Err(error) => {
                tracing::warn!(%error, "Could not start development plugin watcher");
                return Self(sender);
            }
        };
        // Watch the parent as well so builds that replace dist/ can be picked up.
        if let Some(parent) = root.parent() {
            log_watch_error(watcher.watch(parent, RecursiveMode::NonRecursive));
        }
        set_folder_watch(&mut watcher, &root);
        update_source_paths(&root, &sources);

        std::thread::spawn(move || {
            while let Ok(WatchSignal::Change { mut root_changed }) = receiver.recv() {
                loop {
                    match receiver.recv_timeout(DEBOUNCE) {
                        Ok(WatchSignal::Change {
                            root_changed: changed,
                        }) => root_changed |= changed,
                        Ok(WatchSignal::Stop) | Err(mpsc::RecvTimeoutError::Disconnected) => return,
                        Err(mpsc::RecvTimeoutError::Timeout) => break,
                    }
                }
                if root_changed {
                    let _ = watcher.unwatch(&root);
                    set_folder_watch(&mut watcher, &root);
                }
                update_source_paths(&root, &sources);
                on_change();
            }
        });
        Self(sender)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let path =
                std::env::temp_dir().join(format!("amby-dev-plugin-{}", ulid::Ulid::generate()));
            fs::create_dir(&path).unwrap();
            let fixture = Self(path.canonicalize().unwrap());
            fixture.manifest("example.preview", "community", "index.js");
            fs::write(fixture.0.join("index.js"), "export default {};").unwrap();
            fixture
        }

        fn manifest(&self, id: &str, kind: &str, entry: &str) {
            let json = serde_json::json!({
                "formatVersion": 1, "id": id, "kind": kind, "entry": entry,
                "name": "Preview", "publisher": "Example", "version": "1.0.0",
                "apiVersion": 1, "minAppVersion": "0.1.0"
            });
            fs::write(self.0.join("manifest.json"), json.to_string()).unwrap();
        }

        fn read(&self) -> Result<VerifiedCommunityModuleBundle, PluginPackageError> {
            read_folder(&self.0)
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn reads_unsigned_folder_and_rejects_missing_entry() {
        let fixture = Fixture::new();
        assert_eq!(fixture.read().unwrap().entry_source, "export default {};");
        fs::remove_file(fixture.0.join("index.js")).unwrap();
        assert_eq!(fixture.read().unwrap_err().code, "INVALID_ARCHIVE");
    }

    #[test]
    fn rejects_traversal_and_non_community_manifests() {
        let fixture = Fixture::new();
        fixture.manifest("example.preview", "community", "../index.js");
        assert_eq!(fixture.read().unwrap_err().code, "PATH_TRAVERSAL");
        fixture.manifest("example.preview", "official", "index.js");
        assert_eq!(fixture.read().unwrap_err().code, "INVALID_PACKAGE");
    }

    #[test]
    fn rejects_builtin_and_reserved_ids() {
        let fixture = Fixture::new();
        for id in ["tags", "amby.example"] {
            fixture.manifest(id, "community", "index.js");
            assert_eq!(fixture.read().unwrap_err().code, "RESERVED_ID");
        }
    }

    #[test]
    fn rejects_oversized_manifest_and_bundle() {
        let fixture = Fixture::new();
        fs::File::options()
            .write(true)
            .open(fixture.0.join("index.js"))
            .unwrap()
            .set_len(MAX_PACKAGE_BYTES as u64 + 1)
            .unwrap();
        assert_eq!(fixture.read().unwrap_err().code, "SIZE_LIMIT");
        fs::File::options()
            .write(true)
            .open(fixture.0.join("manifest.json"))
            .unwrap()
            .set_len(MAX_PLUGIN_META_BYTES as u64 + 1)
            .unwrap();
        assert_eq!(fixture.read().unwrap_err().code, "SIZE_LIMIT");
    }

    #[test]
    fn watches_the_declared_source_and_picks_up_an_atomic_rebuild() {
        let fixture = Fixture::new();
        let (sender, receiver) = mpsc::channel();
        let _watch = FolderWatch::start(fixture.0.clone(), move || {
            let _ = sender.send(());
        });

        let temporary = fixture.0.join(".index.js.tmp");
        fs::write(&temporary, "export default { rebuilt: true };").unwrap();
        fs::rename(temporary, fixture.0.join("index.js")).unwrap();
        receiver
            .recv_timeout(Duration::from_secs(8))
            .expect("source change notification");
        assert_eq!(
            fixture.read().unwrap().entry_source,
            "export default { rebuilt: true };"
        );
    }

    #[test]
    fn reads_the_separate_app_data_list_and_rejects_malformed_records() {
        let fixture = Fixture::new();
        assert!(read_list(&fixture.0).unwrap().is_empty());
        let plugin = DevelopmentPlugin {
            id: "example.preview".into(),
            path: fixture.0.to_string_lossy().into_owned(),
            name: "Preview".into(),
            author: "Example".into(),
        };
        let list = fixture.0.join(LIST_FILE);
        fs::write(&list, serde_json::to_string(&[&plugin]).unwrap()).unwrap();
        assert_eq!(read_list(&fixture.0).unwrap(), [plugin]);
        fs::write(&list, "[").unwrap();
        assert!(read_list(&fixture.0).is_err());
        assert_eq!(fs::read_to_string(list).unwrap(), "[");
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinks_outside_the_selected_folder() {
        let fixture = Fixture::new();
        let outside = Fixture::new();
        fs::remove_file(fixture.0.join("index.js")).unwrap();
        std::os::unix::fs::symlink(outside.0.join("index.js"), fixture.0.join("index.js")).unwrap();
        assert_eq!(fixture.read().unwrap_err().code, "PATH_TRAVERSAL");
    }
}
