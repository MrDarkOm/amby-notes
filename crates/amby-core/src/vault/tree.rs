use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;

use super::scan::*;
use crate::index::IndexedNote;

#[derive(Serialize, Clone, Debug, PartialEq, Eq, specta::Type)]
pub struct TreeItem {
    pub id: String,
    pub path: String,
    pub name: String,
    #[serde(rename = "type")]
    pub item_type: String,
    pub icon: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modified: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<TreeItem>>,
    /// Physical siblings of the main document, projected as document rows when Supernotes is off.
    /// For a database container this also includes its manifest, even when it is the only file.
    #[serde(rename = "bundleMembers", skip_serializing_if = "Option::is_none")]
    pub bundle_members: Option<Vec<TreeItem>>,
}

pub fn filesystem_timestamps(path: &Path) -> (Option<u64>, Option<u64>) {
    let Ok(metadata) = fs::metadata(path) else {
        return (None, None);
    };
    let to_unix_seconds = |time: std::io::Result<std::time::SystemTime>| {
        time.ok()
            .and_then(|value| value.duration_since(UNIX_EPOCH).ok())
            .map(|value| value.as_secs())
    };
    (
        to_unix_seconds(metadata.created()),
        to_unix_seconds(metadata.modified()),
    )
}

/// What the tree needs to know about an indexed note. A full build reads every note from a map;
/// a patch asks the index for the few notes it touches.
pub trait NoteLookup {
    /// The id and the index modification time of the note at `rel_path`, if it is indexed.
    fn find(&self, rel_path: &str) -> Option<(String, Option<u64>)>;
    /// The path, id and time of every indexed note below the folder at `rel_dir`.
    fn below(&self, rel_dir: &str) -> Vec<(String, String, Option<u64>)>;
}

impl<T: std::borrow::Borrow<IndexedNote>> NoteLookup for HashMap<String, T> {
    fn find(&self, rel_path: &str) -> Option<(String, Option<u64>)> {
        self.get(rel_path).map(|value| {
            let note = value.borrow();
            (note.id.clone(), note.modified)
        })
    }

    fn below(&self, rel_dir: &str) -> Vec<(String, String, Option<u64>)> {
        self.iter()
            .filter(|(path, _)| path_below(path, rel_dir).is_some())
            .map(|(path, value)| {
                let note = value.borrow();
                (path.clone(), note.id.clone(), note.modified)
            })
            .collect()
    }
}

fn note_map<'a>(notes: &'a [IndexedNote], vault: &Path) -> HashMap<String, &'a IndexedNote> {
    notes
        .iter()
        .filter_map(|note| {
            let rel = Path::new(&note.path).strip_prefix(vault).ok()?;
            Some((normalize_rel_path(rel), note))
        })
        .collect()
}

/// A name the tree never lists: hidden entries and the attachments folder.
pub fn is_hidden_tree_name(name: &str) -> bool {
    name.starts_with('.') || name == "assets"
}

fn read_visible_entries(dir: &Path) -> std::io::Result<Vec<fs::DirEntry>> {
    let mut entries: Vec<_> = fs::read_dir(dir)?
        .filter_map(Result::ok)
        .filter(|e| !is_hidden_tree_name(&e.file_name().to_string_lossy()))
        .collect();
    // Directory listings normally carry the type. Follow links as the path-based
    // comparator does, including its treatment of dangling links.
    entries.sort_by_cached_key(|e| {
        let is_file = match e.file_type() {
            Ok(kind) if !kind.is_symlink() => kind.is_file(),
            _ => e.path().is_file(),
        };
        let name = e.file_name().to_string_lossy().to_lowercase();
        (is_file, name)
    });
    Ok(entries)
}

fn tree_item_for_note(
    path: &Path,
    note: (String, Option<u64>),
    children: Vec<TreeItem>,
) -> TreeItem {
    let (created, filesystem_modified) = filesystem_timestamps(path);
    TreeItem {
        id: note.0,
        path: path_string(path),
        name: file_stem(path),
        item_type: "file".to_string(),
        icon: "file".to_string(),
        created,
        modified: note.1.or(filesystem_modified),
        bundle_members: None,
        children: if children.is_empty() {
            None
        } else {
            Some(children)
        },
    }
}

pub fn is_standalone_database_dir(path: &Path) -> bool {
    if !is_database_dir(path) {
        return false;
    }
    let manifest_path = crate::database::discovery::manifest_path_for_container(path);
    if let Ok(bytes) = fs::read(&manifest_path) {
        if let Ok(value) = serde_json::from_slice::<serde_json::Value>(&bytes) {
            if let Some(kind) = value
                .get("containerKind")
                .or_else(|| value.get("kind"))
                .and_then(|v| v.as_str())
            {
                return kind == "standalone";
            }
            if value.get("format").and_then(|v| v.as_str()) == Some("amby-database")
                || value.get("databaseId").is_some()
            {
                return true;
            }
        }
    }
    let legacy_manifest = path.join("ambd.json");
    if legacy_manifest.is_file() {
        if let Ok(bytes) = fs::read(&legacy_manifest) {
            if let Ok(value) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                if let Some(kind) = value
                    .get("containerKind")
                    .or_else(|| value.get("kind"))
                    .and_then(|v| v.as_str())
                {
                    return kind == "standalone";
                }
                if value.get("format").and_then(|v| v.as_str()) == Some("amby-database")
                    || value.get("databaseId").is_some()
                {
                    return true;
                }
            }
        }
    }
    true
}

fn bundle_members(dir: &Path, primary: &Path) -> Vec<TreeItem> {
    let stem = file_name(dir);
    let mut members: Vec<_> = [("canvas", "canvas"), ("excalidraw", "sketch")]
        .into_iter()
        .filter_map(|(extension, kind)| {
            let path = dir.join(format!("{stem}.{extension}"));
            if path == primary || !path.is_file() {
                return None;
            }
            let (created, modified) = filesystem_timestamps(&path);
            Some(TreeItem {
                id: format!("{kind}:{}", path_string(&path)),
                path: path_string(&path),
                name: stem.clone(),
                item_type: kind.to_string(),
                icon: kind.to_string(),
                created,
                modified,
                children: None,
                bundle_members: None,
            })
        })
        .collect();

    members.extend(database_member(dir));
    members
}

fn database_member(dir: &Path) -> Option<TreeItem> {
    use crate::database::{discovery::find_manifest_path, format::parse_manifest};

    let path = find_manifest_path(dir)?;
    let metadata = fs::symlink_metadata(&path).ok()?;
    if !metadata.is_file() || metadata.len() > crate::database::format::MAX_JSON_BYTES as u64 {
        return None;
    }
    let bytes = fs::read(&path).ok()?;
    let manifest = parse_manifest(&bytes).ok()?.value;
    let (created, modified) = filesystem_timestamps(&path);
    Some(TreeItem {
        id: manifest.database_id,
        path: path_string(&path),
        name: manifest.name,
        item_type: "database".to_string(),
        icon: manifest.icon.unwrap_or_else(|| "database".to_string()),
        created,
        modified,
        children: None,
        bundle_members: None,
    })
}

fn path_below<'a>(path: &'a str, dir: &str) -> Option<&'a str> {
    path.strip_prefix(dir)?.strip_prefix('/')
}

fn folder_item(path: &Path, children: Vec<TreeItem>) -> TreeItem {
    let (created, modified) = filesystem_timestamps(path);
    TreeItem {
        id: format!("folder:{}", path_string(path)),
        path: path_string(path),
        name: file_name(path),
        item_type: "folder".to_string(),
        icon: "folder".to_string(),
        created,
        modified,
        bundle_members: None,
        children: Some(children),
    }
}

/// What a folder that cannot be entered shows: the notes the index knows in it, in plain folders. An
/// open note, a tab or a favorite of it must not look deleted.
fn known_items(vault: &Path, dir: &Path, notes: &dyn NoteLookup) -> Vec<TreeItem> {
    let Ok(relative) = dir.strip_prefix(vault).map(normalize_rel_path) else {
        return Vec::new();
    };
    let mut known = notes.below(&relative);
    known.sort_by_cached_key(|(path, _, _)| path.to_lowercase());
    items_below(vault, &relative, &known)
}

fn items_below(vault: &Path, dir: &str, known: &[(String, String, Option<u64>)]) -> Vec<TreeItem> {
    let mut folders = Vec::<String>::new();
    let mut files = Vec::new();
    for (path, id, modified) in known {
        match path_below(path, dir).map(|rest| rest.split_once('/')) {
            Some(Some((folder, _))) => {
                let folder = format!("{dir}/{folder}");
                if !folders.contains(&folder) {
                    folders.push(folder);
                }
            }
            Some(None) => files.push(tree_item_for_note(
                &abs_from_rel(vault, path),
                (id.clone(), *modified),
                Vec::new(),
            )),
            None => {}
        }
    }
    let mut items: Vec<_> = folders
        .iter()
        .map(|folder| {
            folder_item(
                &abs_from_rel(vault, folder),
                items_below(vault, folder, known),
            )
        })
        .collect();
    items.extend(files);
    items
}

fn scan_tree_dir(
    vault: &Path,
    dir: &Path,
    notes: &dyn NoteLookup,
    in_bundle: bool,
) -> std::io::Result<Vec<TreeItem>> {
    let mut items = Vec::new();
    for entry in read_visible_entries(dir)? {
        let path = entry.path();
        let is_dir = match entry.file_type() {
            Ok(kind) if !kind.is_symlink() => kind.is_dir(),
            _ => path.is_dir(),
        };
        if let Some(item) = build_entry(vault, dir, &path, notes, in_bundle, true, is_dir)? {
            items.push(item);
        }
    }
    Ok(items)
}

/// The tree item of one directory entry, or `None` when the tree does not list it. With
/// `with_children` off a folder, bundle or database comes back without its subtree (a patch that
/// only needs the item's own fields and its place in the tree).
pub fn tree_item_for_entry(
    vault: &Path,
    dir: &Path,
    path: &Path,
    notes: &dyn NoteLookup,
    in_bundle: bool,
    with_children: bool,
) -> std::io::Result<Option<TreeItem>> {
    build_entry(
        vault,
        dir,
        path,
        notes,
        in_bundle,
        with_children,
        path.is_dir(),
    )
}

fn build_entry(
    vault: &Path,
    dir: &Path,
    path: &Path,
    notes: &dyn NoteLookup,
    in_bundle: bool,
    with_children: bool,
    is_dir: bool,
) -> std::io::Result<Option<TreeItem>> {
    let scan_children =
        |child_dir: &Path, child_in_bundle: bool| -> std::io::Result<Vec<TreeItem>> {
            if with_children {
                match scan_tree_dir(vault, child_dir, notes, child_in_bundle) {
                    Err(error) if !says_gone(&error) => Ok(known_items(vault, child_dir, notes)),
                    listed => listed,
                }
            } else {
                Ok(Vec::new())
            }
        };
    let path = path.to_path_buf();
    let raw_name = file_name(&path);
    let mut items = Vec::new();
    {
        if in_bundle
            && (file_stem(&path) == file_name(dir)
                || raw_name == "Metadata.md"
                || raw_name == "ambd.json"
                || raw_name == ".ambd")
        {
            return Ok(None);
        }
        if is_dir {
            if is_standalone_database_dir(&path) {
                let manifest_path = crate::database::discovery::manifest_path_for_container(&path);
                let (database_id, database_name, database_icon) =
                    if let Ok(bytes) = fs::read(&manifest_path) {
                        if let Ok(value) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                            let id = value
                                .get("databaseId")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string())
                                .unwrap_or_else(|| format!("database:{}", path_string(&path)));
                            let name = value
                                .get("name")
                                .and_then(|v| v.as_str())
                                .filter(|s| !s.trim().is_empty())
                                .map(|s| s.to_string())
                                .unwrap_or_else(|| file_name(&path));
                            let icon = value
                                .get("icon")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string());
                            (id, name, icon)
                        } else {
                            (
                                format!("database:{}", path_string(&path)),
                                file_name(&path),
                                None,
                            )
                        }
                    } else {
                        (
                            format!("database:{}", path_string(&path)),
                            file_name(&path),
                            None,
                        )
                    };
                let children = scan_children(&path, true)?;
                let (created, modified) = filesystem_timestamps(&manifest_path);
                let (folder_created, folder_modified) = filesystem_timestamps(&path);
                let stem = file_name(&path);
                let note_path = path.join(format!("{stem}.md"));
                let has_layers = note_path.is_file()
                    || path.join(format!("{stem}.canvas")).is_file()
                    || path.join(format!("{stem}.excalidraw")).is_file();
                let mut bundle_members = bundle_members(&path, &manifest_path);
                if note_path.is_file() {
                    let relative = note_path
                        .strip_prefix(vault)
                        .map(normalize_rel_path)
                        .map_err(std::io::Error::other)?;
                    if let Some(note) = notes.find(&relative) {
                        bundle_members.push(tree_item_for_note(&note_path, note, Vec::new()));
                    }
                }
                items.push(TreeItem {
                    id: database_id,
                    path: path_string(&path),
                    name: database_name,
                    item_type: "database".to_string(),
                    icon: database_icon.unwrap_or_else(|| {
                        if has_layers {
                            "superdatabase".to_string()
                        } else {
                            "database".to_string()
                        }
                    }),
                    created: created.or(folder_created),
                    modified: modified.or(folder_modified),
                    bundle_members: Some(bundle_members),
                    children: if children.is_empty() {
                        None
                    } else {
                        Some(children)
                    },
                });
            } else if is_bundle_dir(&path) {
                let name = file_name(&path);
                let main_md = path.join(format!("{name}.md"));
                let main_canvas = path.join(format!("{name}.canvas"));
                let main_sketch = path.join(format!("{name}.excalidraw"));

                if main_md.is_file() {
                    let rel = main_md
                        .strip_prefix(vault)
                        .map(normalize_rel_path)
                        .map_err(std::io::Error::other)?;
                    if let Some(note) = notes.find(&rel) {
                        let children = scan_children(&path, true)?;
                        let mut item = tree_item_for_note(&main_md, note, children);
                        item.bundle_members = Some(bundle_members(&path, &main_md));
                        items.push(item);
                    }
                } else if main_canvas.is_file() {
                    let children = scan_children(&path, true)?;
                    let (created, modified) = filesystem_timestamps(&main_canvas);
                    items.push(TreeItem {
                        id: format!("canvas:{}", path_string(&main_canvas)),
                        path: path_string(&main_canvas),
                        name: file_stem(&main_canvas),
                        item_type: "canvas".to_string(),
                        icon: "supercanvas".to_string(),
                        created,
                        modified,
                        bundle_members: Some(bundle_members(&path, &main_canvas)),
                        children: if children.is_empty() {
                            None
                        } else {
                            Some(children)
                        },
                    });
                } else if main_sketch.is_file() {
                    let children = scan_children(&path, true)?;
                    let (created, modified) = filesystem_timestamps(&main_sketch);
                    items.push(TreeItem {
                        id: format!("sketch:{}", path_string(&main_sketch)),
                        path: path_string(&main_sketch),
                        name: file_stem(&main_sketch),
                        item_type: "sketch".to_string(),
                        icon: "supersketch".to_string(),
                        created,
                        modified,
                        bundle_members: Some(bundle_members(&path, &main_sketch)),
                        children: if children.is_empty() {
                            None
                        } else {
                            Some(children)
                        },
                    });
                }
            } else if is_database_dir(&path) {
                let manifest_path = crate::database::discovery::manifest_path_for_container(&path);
                let (database_id, database_name, database_icon) =
                    if let Ok(bytes) = fs::read(&manifest_path) {
                        if let Ok(value) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                            let id = value
                                .get("databaseId")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string())
                                .unwrap_or_else(|| format!("database:{}", path_string(&path)));
                            let name = value
                                .get("name")
                                .and_then(|v| v.as_str())
                                .filter(|s| !s.trim().is_empty())
                                .map(|s| s.to_string())
                                .unwrap_or_else(|| file_name(&path));
                            let icon = value
                                .get("icon")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string());
                            (id, name, icon)
                        } else {
                            (
                                format!("database:{}", path_string(&path)),
                                file_name(&path),
                                None,
                            )
                        }
                    } else {
                        (
                            format!("database:{}", path_string(&path)),
                            file_name(&path),
                            None,
                        )
                    };
                let children = scan_children(&path, true)?;
                let (created, modified) = filesystem_timestamps(&manifest_path);
                let (folder_created, folder_modified) = filesystem_timestamps(&path);
                items.push(TreeItem {
                    id: database_id,
                    path: path_string(&path),
                    name: database_name,
                    item_type: "database".to_string(),
                    icon: database_icon.unwrap_or_else(|| "database".to_string()),
                    created: created.or(folder_created),
                    modified: modified.or(folder_modified),
                    bundle_members: database_member(&path).map(|member| vec![member]),
                    children: if children.is_empty() {
                        None
                    } else {
                        Some(children)
                    },
                });
            } else {
                let children = scan_children(&path, false)?;
                items.push(folder_item(&path, children));
            }
        } else if is_markdown(&path) {
            let rel = path
                .strip_prefix(vault)
                .map(normalize_rel_path)
                .map_err(std::io::Error::other)?;
            if let Some(note) = notes.find(&rel) {
                items.push(tree_item_for_note(&path, note, Vec::new()));
            }
        } else if is_canvas(&path) {
            let is_layer_sidecar = in_bundle && file_stem(&path) == file_name(dir);
            if !is_layer_sidecar {
                let (created, modified) = filesystem_timestamps(&path);
                items.push(TreeItem {
                    id: format!("canvas:{}", path_string(&path)),
                    path: path_string(&path),
                    name: file_stem(&path),
                    item_type: "canvas".to_string(),
                    icon: "canvas".to_string(),
                    created,
                    modified,
                    bundle_members: None,
                    children: None,
                });
            }
        } else if is_sketch(&path) {
            let is_layer_sidecar = in_bundle && file_stem(&path) == file_name(dir);
            if !is_layer_sidecar {
                let (created, modified) = filesystem_timestamps(&path);
                items.push(TreeItem {
                    id: format!("sketch:{}", path_string(&path)),
                    path: path_string(&path),
                    name: file_stem(&path),
                    item_type: "sketch".to_string(),
                    icon: "sketch".to_string(),
                    created,
                    modified,
                    bundle_members: None,
                    children: None,
                });
            }
        }
    }
    Ok(items.pop())
}

pub fn build_tree(vault: &Path, notes: &[IndexedNote]) -> std::io::Result<Vec<TreeItem>> {
    scan_tree_dir(vault, vault, &note_map(notes, vault), false)
}

#[cfg(test)]
#[path = "tree_order_test.rs"]
mod order_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_vault(name: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("amby-tree-{name}-{nanos}"));
        std::fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn attached_database_keeps_its_main_note_identity() {
        let vault = temp_vault("attached-database-identity");
        let dir = vault.join("Note");
        fs::create_dir_all(&dir).unwrap();
        let note_path = dir.join("Note.md");
        fs::write(&note_path, "body").unwrap();
        let notes = vec![IndexedNote {
            id: "note-id".into(),
            path: path_string(&note_path),
            title: "Note".into(),
            modified: None,
            word_count: 1,
        }];
        for filename in ["Note.json", "ambd.json"] {
            let manifest = dir.join(filename);
            fs::write(
                &manifest,
                serde_json::to_vec(&serde_json::json!({
                    "format": "amby-database",
                    "formatVersion": 1,
                    "containerKind": "attached",
                    "databaseId": "database-id",
                    "name": "Note"
                }))
                .unwrap(),
            )
            .unwrap();
            let tree = build_tree(&vault, &notes).unwrap();
            assert_eq!(tree.len(), 1);
            assert_eq!(tree[0].id, "note-id");
            assert_eq!(tree[0].path, path_string(&note_path));
            assert_eq!(tree[0].item_type, "file");
            fs::remove_file(manifest).unwrap();
        }
        fs::remove_dir_all(vault).unwrap();
    }

    #[test]
    fn test_scan_standalone_database() {
        let vault = temp_vault("db-test");

        // 1. Create a standalone database directory with ambd.json
        let db_dir = vault.join("Projects");
        fs::create_dir_all(&db_dir).unwrap();
        let manifest = serde_json::json!({
            "format": "amby-database-manifest",
            "formatVersion": 1,
            "databaseId": "01JTESTDATABASEID00000000001",
            "name": "Projects",
            "icon": "database",
            "created": 1700000000,
            "modified": 1700000000,
            "properties": [],
            "views": []
        });
        fs::write(
            db_dir.join("ambd.json"),
            serde_json::to_vec(&manifest).unwrap(),
        )
        .unwrap();

        // 2. Add a child note inside the database directory
        let note_path = db_dir.join("Task 1.md");
        fs::write(
            &note_path,
            "---\namby-id: 01JNOTEID00000000000000001\n---\nTask content",
        )
        .unwrap();

        let notes = vec![IndexedNote {
            id: "01JNOTEID00000000000000001".to_string(),
            path: path_string(&note_path),
            title: "Task 1".to_string(),
            modified: Some(1700000000),
            word_count: 2,
        }];

        let tree = build_tree(&vault, &notes).unwrap();
        assert_eq!(tree.len(), 1);
        let db_item = &tree[0];
        assert_eq!(db_item.id, "01JTESTDATABASEID00000000001");
        assert_eq!(db_item.name, "Projects");
        assert_eq!(db_item.item_type, "database");
        assert_eq!(db_item.icon, "database");

        let children = db_item
            .children
            .as_ref()
            .expect("database should have children");
        assert_eq!(children.len(), 1);
        assert_eq!(children[0].id, "01JNOTEID00000000000000001");
        assert_eq!(children[0].name, "Task 1");
        assert_eq!(children[0].item_type, "file");

        let _ = fs::remove_dir_all(&vault);
    }

    #[test]
    fn test_scan_standalone_database_with_named_json() {
        let vault = temp_vault("db-named-json-test");

        // 1. Create a standalone database directory with Projects.json
        let db_dir = vault.join("Projects");
        fs::create_dir_all(&db_dir).unwrap();
        let manifest = serde_json::json!({
            "format": "amby-database",
            "formatVersion": 1,
            "databaseId": "01JTESTDATABASEID00000000002",
            "name": "Projects",
            "icon": "folder-kanban",
            "created": 1700000000,
            "modified": 1700000000,
            "properties": [],
            "views": []
        });
        fs::write(
            db_dir.join("Projects.json"),
            serde_json::to_vec(&manifest).unwrap(),
        )
        .unwrap();

        // 2. Add child notes
        let note_path = db_dir.join("Row Note.md");
        fs::write(
            &note_path,
            "---\namby-id: 01JNOTEID00000000000000002\n---\nRow content",
        )
        .unwrap();

        let notes = vec![IndexedNote {
            id: "01JNOTEID00000000000000002".to_string(),
            path: path_string(&note_path),
            title: "Row Note".to_string(),
            modified: Some(1700000000),
            word_count: 2,
        }];

        let tree = build_tree(&vault, &notes).unwrap();
        assert_eq!(tree.len(), 1);
        let db_item = &tree[0];
        assert_eq!(db_item.id, "01JTESTDATABASEID00000000002");
        assert_eq!(db_item.name, "Projects");
        assert_eq!(db_item.item_type, "database");
        assert_eq!(db_item.icon, "folder-kanban");

        // Children should only contain the row note, Projects.json must be excluded
        let children = db_item
            .children
            .as_ref()
            .expect("database should have children");
        assert_eq!(children.len(), 1);
        assert_eq!(children[0].id, "01JNOTEID00000000000000002");
        assert_eq!(children[0].name, "Row Note");

        let _ = fs::remove_dir_all(&vault);
    }

    #[test]
    fn test_scan_standalone_database_with_attached_note_layer() {
        let vault = temp_vault("db-attached-layer-test");

        let db_dir = vault.join("Tasks");
        fs::create_dir_all(&db_dir).unwrap();
        let manifest = serde_json::json!({
            "format": "amby-database",
            "formatVersion": 1,
            "containerKind": "standalone",
            "databaseId": "01JTESTDATABASEID00000000003",
            "name": "Tasks",
            "icon": null,
            "properties": [],
            "views": []
        });
        fs::write(
            db_dir.join("Tasks.json"),
            serde_json::to_vec(&manifest).unwrap(),
        )
        .unwrap();

        // Attach a note layer: Tasks.md
        let note_path = db_dir.join("Tasks.md");
        fs::write(
            &note_path,
            "---\namby-id: 01JNOTEID00000000000000003\n---\nTasks body",
        )
        .unwrap();

        let notes = vec![IndexedNote {
            id: "01JNOTEID00000000000000003".to_string(),
            path: path_string(&note_path),
            title: "Tasks".to_string(),
            modified: Some(1700000000),
            word_count: 2,
        }];

        let tree = build_tree(&vault, &notes).unwrap();
        assert_eq!(tree.len(), 1);
        let db_item = &tree[0];
        assert_eq!(db_item.id, "01JTESTDATABASEID00000000003");
        assert_eq!(db_item.name, "Tasks");
        assert_eq!(db_item.item_type, "database");
        assert_eq!(db_item.icon, "superdatabase");
        // Tasks.md is a layer of Tasks, so children should be None (empty)
        assert!(db_item.children.is_none());

        let _ = fs::remove_dir_all(&vault);
    }
}
