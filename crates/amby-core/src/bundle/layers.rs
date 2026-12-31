use std::fs;
use std::path::{Path, PathBuf};

use super::error::ItemError;
use crate::frontmatter;
use crate::model::{FsMutationResult, LayerResult, PathChange};
use crate::recycle_bin::TrashError;

use super::notes::{ensure_bundle_path, rollback_bundle_promotion};
use super::path_ops::file_stem;
use super::path_string;
use super::scan::{is_canvas, is_markdown, is_sketch};

pub(crate) const DEFAULT_CANVAS_JSON: &str = "{\n  \"nodes\": [],\n  \"edges\": []\n}\n";
pub(crate) const DEFAULT_SKETCH_JSON: &str = "{\n  \"type\": \"excalidraw\",\n  \"version\": 2,\n  \"source\": \"amby-notes\",\n  \"elements\": [],\n  \"appState\": {\n    \"viewBackgroundColor\": \"#ffffff\",\n    \"gridSize\": null\n  },\n  \"files\": {}\n}\n";

pub fn create_layer_impl(note_path: &Path, kind: &str) -> Result<LayerResult, ItemError> {
    if !matches!(kind, "canvas" | "database" | "sketch" | "note" | "editor") {
        return Err(ItemError::Refused(format!("Unknown layer kind: {kind}")));
    }
    if kind == "database" {
        return Err(ItemError::Refused(
            "Database layer creation is unavailable until DB-10".to_string(),
        ));
    }
    let (main_note, path_changes) = ensure_bundle_path(note_path)?;
    let bundle_dir = main_note.parent().ok_or_else(|| {
        ItemError::Refused(format!(
            "Bundle note has no parent: {}",
            path_string(&main_note)
        ))
    })?;
    let stem = if main_note.file_name().is_some_and(|n| n == "ambd.json") {
        bundle_dir
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("database")
            .to_string()
    } else {
        file_stem(&main_note)?
    };

    let (layer_path, default_content) = match kind {
        "canvas" => (
            bundle_dir.join(format!("{stem}.canvas")),
            DEFAULT_CANVAS_JSON.to_string(),
        ),
        "sketch" => (
            bundle_dir.join(format!("{stem}.excalidraw")),
            DEFAULT_SKETCH_JSON.to_string(),
        ),
        "note" | "editor" => {
            let note_id = ulid::Ulid::generate().to_string();
            let initial_body = frontmatter::body_with_id("", &note_id)?;
            (bundle_dir.join(format!("{stem}.md")), initial_body)
        }
        _ => unreachable!("layer kind was validated before bundle promotion"),
    };

    if !layer_path.exists() {
        if let Err(error) = frontmatter::atomic_write_new(&layer_path, &default_content) {
            // Another process may have created the layer after the existence
            // check. Its file is now the authoritative layer; never replace it.
            if matches!(error, frontmatter::AtomicCreateError::AlreadyExists) {
                return Ok(LayerResult {
                    note_path: path_string(&main_note),
                    layer_path: path_string(&layer_path),
                    kind: kind.to_string(),
                    path_changes,
                });
            }
            let frontmatter::AtomicCreateError::Other(error) = error else {
                unreachable!("AlreadyExists was handled above");
            };
            if !path_changes.is_empty() {
                if let Err(rollback_error) = rollback_bundle_promotion(note_path, &main_note) {
                    return Err(ItemError::Unfinished(format!(
                        "Could not create layer: {error}; bundle rollback failed: {rollback_error}"
                    )));
                }
            }
            return Err(error.into());
        }
    }

    if crate::database::discovery::find_manifest_path(bundle_dir).as_deref()
        == Some(main_note.as_path())
    {
        if let Ok(bytes) = fs::read(&main_note) {
            if let Ok(mut value) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                if value.get("containerKind").is_none() {
                    value["containerKind"] = serde_json::Value::String("standalone".to_string());
                    if let Ok(new_bytes) = serde_json::to_vec_pretty(&value) {
                        if let Err(error) =
                            crate::atomic_fs::replace_unchanged(&main_note, &bytes, &new_bytes)
                        {
                            tracing::warn!(event = "database_container_kind_write_failed", error = %error);
                        }
                    }
                }
            }
        }
    }

    Ok(LayerResult {
        note_path: path_string(&main_note),
        layer_path: path_string(&layer_path),
        kind: kind.to_string(),
        path_changes,
    })
}

fn layer_file_path(note_path: &Path, kind: &str) -> Result<PathBuf, ItemError> {
    let (bundle_dir, stem) = if note_path.is_dir() {
        let stem = file_stem(note_path)?;
        (note_path.to_path_buf(), stem)
    } else {
        let bundle_dir = note_path
            .parent()
            .ok_or_else(|| ItemError::Refused("Bundle note has no parent".to_string()))?;
        let stem = if note_path.file_name().is_some_and(|n| n == "ambd.json") {
            bundle_dir
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("database")
                .to_string()
        } else {
            file_stem(note_path)?
        };
        let parent_name = bundle_dir
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        if parent_name != stem && !crate::database::discovery::is_manifest_file_candidate(note_path)
        {
            return Err(ItemError::Refused(format!(
                "Note is not a bundle: {}",
                path_string(note_path)
            )));
        }
        (bundle_dir.to_path_buf(), stem)
    };
    Ok(match kind {
        "canvas" => bundle_dir.join(format!("{stem}.canvas")),
        "sketch" => bundle_dir.join(format!("{stem}.excalidraw")),
        "database" => {
            if let Some(manifest) = crate::database::discovery::find_manifest_path(&bundle_dir) {
                manifest
            } else {
                let named_json = bundle_dir.join(format!("{stem}.json"));
                if named_json.is_file() {
                    named_json
                } else {
                    let manifest = bundle_dir.join("ambd.json");
                    if manifest.is_file() {
                        manifest
                    } else {
                        bundle_dir.join("Metadata.md")
                    }
                }
            }
        }
        "note" | "editor" => bundle_dir.join(format!("{stem}.md")),
        other => return Err(ItemError::Refused(format!("Unknown layer kind: {other}"))),
    })
}

fn unique_note_path(base_dir: &Path, stem: &str) -> PathBuf {
    let mut index = 1;
    loop {
        let candidate_stem = if index == 1 {
            stem.to_string()
        } else {
            format!("{stem}_{index}")
        };
        let note = base_dir.join(format!("{candidate_stem}.md"));
        let bundle = base_dir.join(&candidate_stem);
        if !note.exists() && !bundle.exists() {
            return note;
        }
        index += 1;
    }
}

/// What differs between the two kinds of drawings that can stand alone or be a layer of a note.
struct DrawingKind {
    name: &'static str,
    title: &'static str,
    extension: &'static str,
    empty: &'static str,
    matches: fn(&Path) -> bool,
}

const CANVAS: DrawingKind = DrawingKind {
    name: "canvas",
    title: "Canvas",
    extension: "canvas",
    empty: DEFAULT_CANVAS_JSON,
    matches: is_canvas,
};

const SKETCH: DrawingKind = DrawingKind {
    name: "sketch",
    title: "Sketch",
    extension: "excalidraw",
    empty: DEFAULT_SKETCH_JSON,
    matches: is_sketch,
};

/// Create a standalone `.canvas` file inside the given container (or next to a note).
pub fn create_canvas_impl(parent_path: &Path, name: &str) -> Result<PathBuf, ItemError> {
    create_drawing(&CANVAS, parent_path, name)
}

/// Promote a standalone `.canvas` into a freshly-created note's bundle as its canvas layer.
pub fn attach_canvas_impl(canvas_path: &Path) -> Result<FsMutationResult, ItemError> {
    attach_drawing(&CANVAS, canvas_path)
}

/// Create a standalone `.excalidraw` file inside the given container (or next to a note).
pub fn create_sketch_impl(parent_path: &Path, name: &str) -> Result<PathBuf, ItemError> {
    create_drawing(&SKETCH, parent_path, name)
}

/// Promote a standalone `.excalidraw` into a freshly-created note's bundle as its sketch layer.
pub fn attach_sketch_impl(sketch_path: &Path) -> Result<FsMutationResult, ItemError> {
    attach_drawing(&SKETCH, sketch_path)
}

fn unique_drawing_path(base_dir: &Path, stem: &str, extension: &str) -> PathBuf {
    let mut index = 1;
    loop {
        let candidate_stem = if index == 1 {
            stem.to_string()
        } else {
            format!("{stem}_{index}")
        };
        let drawing = base_dir.join(format!("{candidate_stem}.{extension}"));
        let note = base_dir.join(format!("{candidate_stem}.md"));
        let bundle = base_dir.join(&candidate_stem);
        if !drawing.exists() && !note.exists() && !bundle.exists() {
            return drawing;
        }
        index += 1;
    }
}

/// Create a standalone drawing file inside the given container (or next to a note).
fn create_drawing(
    kind: &DrawingKind,
    parent_path: &Path,
    name: &str,
) -> Result<PathBuf, ItemError> {
    let trimmed = super::path_ops::validate_item_name(kind.name, name)?;
    let container = if parent_path.is_dir() {
        parent_path.to_path_buf()
    } else if parent_path.is_file() {
        parent_path
            .parent()
            .ok_or_else(|| {
                ItemError::Refused(format!("Path has no parent: {}", path_string(parent_path)))
            })?
            .to_path_buf()
    } else {
        parent_path.to_path_buf()
    };
    if !container.is_dir() {
        return Err(ItemError::Refused(format!(
            "Not a directory: {}",
            path_string(&container)
        )));
    }
    let path = unique_drawing_path(&container, trimmed, kind.extension);
    match frontmatter::atomic_write_new(&path, kind.empty) {
        Ok(()) => {}
        Err(frontmatter::AtomicCreateError::AlreadyExists) => {
            return Err(ItemError::AlreadyExists(format!(
                "{} already exists: {}",
                kind.title,
                path_string(&path)
            )));
        }
        Err(frontmatter::AtomicCreateError::Other(error)) => return Err(error.into()),
    }
    Ok(path)
}

/// Promote a standalone drawing into a freshly-created note's bundle as its layer.
fn attach_drawing(kind: &DrawingKind, drawing_path: &Path) -> Result<FsMutationResult, ItemError> {
    if !drawing_path.is_file() || !(kind.matches)(drawing_path) {
        return Err(ItemError::Refused(format!(
            "Not a {} file: {}",
            kind.name,
            path_string(drawing_path)
        )));
    }
    let dir = drawing_path.parent().ok_or_else(|| {
        ItemError::Refused(format!(
            "{} has no parent: {}",
            kind.title,
            path_string(drawing_path)
        ))
    })?;
    let stem = file_stem(drawing_path)?;

    // Create a sibling note (unique name), then turn it into a bundle that owns the drawing.
    let note_path = unique_note_path(dir, &stem);
    match frontmatter::atomic_write_new(&note_path, "") {
        Ok(()) => {}
        Err(frontmatter::AtomicCreateError::AlreadyExists) => {
            return Err(ItemError::AlreadyExists(format!(
                "Note already exists: {}",
                path_string(&note_path)
            )));
        }
        Err(frontmatter::AtomicCreateError::Other(error)) => return Err(error.into()),
    }
    let (main_note, mut path_changes) = match ensure_bundle_path(&note_path) {
        Ok(result) => result,
        Err(error) => {
            let _ = fs::remove_file(&note_path);
            return Err(error);
        }
    };
    let bundle_dir = main_note
        .parent()
        .ok_or_else(|| ItemError::Refused("Bundle note has no parent".to_string()))?;
    let note_stem = file_stem(&main_note)?;
    let target = bundle_dir.join(format!("{note_stem}.{}", kind.extension));
    if let Err(error) = fs::rename(drawing_path, &target) {
        if let Err(rollback_error) = rollback_bundle_promotion(&note_path, &main_note) {
            return Err(ItemError::Unfinished(format!(
                "Could not attach {}: {error}; bundle rollback failed: {rollback_error}",
                kind.name
            )));
        }
        if let Err(cleanup_error) = fs::remove_file(&note_path) {
            return Err(ItemError::Unfinished(format!(
                "Could not attach {}: {error}; temporary note cleanup failed: {cleanup_error}",
                kind.name
            )));
        }
        return Err(error.into());
    }

    path_changes.push(PathChange {
        old_path: path_string(drawing_path),
        new_path: path_string(&target),
    });
    path_changes.push(PathChange {
        old_path: String::new(),
        new_path: path_string(&main_note),
    });

    Ok(FsMutationResult {
        tree_patch: None,
        also_touched: Vec::new(),
        undo: None,
        primary_id: None,
        primary_path: Some(path_string(&main_note)),
        path_changes,
        deleted_paths: Vec::new(),
        deleted_ids: Vec::new(),
    })
}

fn unique_path(base_dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let first = base_dir.join(format!("{stem}.{ext}"));
    if !first.exists() {
        return first;
    }
    let mut i = 2;
    loop {
        let candidate = base_dir.join(format!("{stem}_{i}.{ext}"));
        if !candidate.exists() {
            return candidate;
        }
        i += 1;
    }
}

pub fn unlink_layer_impl(note_path: &Path, kind: &str) -> Result<FsMutationResult, ItemError> {
    if kind == "database" {
        return Err(ItemError::Refused(
            "Legacy database layers are read-only until DB-10".to_string(),
        ));
    }
    let layer_path = layer_file_path(note_path, kind)?;
    if !layer_path.exists() {
        return Err(ItemError::NotFound(format!(
            "Layer file not found: {}",
            path_string(&layer_path)
        )));
    }
    let bundle_dir = layer_path
        .parent()
        .ok_or_else(|| ItemError::Refused("Layer file has no parent".to_string()))?;
    let target_dir = bundle_dir
        .parent()
        .ok_or_else(|| ItemError::Refused("Bundle has no parent dir".to_string()))?;
    let stem = file_stem(note_path)?;
    let ext = layer_path
        .extension()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let new_stem = match kind {
        "database" => format!("{stem}_metadata_ul"),
        _ => format!("{stem}_ul"),
    };
    let new_path = unique_path(target_dir, &new_stem, &ext);
    fs::rename(&layer_path, &new_path)?;

    let mut path_changes = Vec::new();
    if is_markdown(&layer_path) {
        path_changes.push(PathChange {
            old_path: path_string(&layer_path),
            new_path: path_string(&new_path),
        });
    }
    Ok(FsMutationResult {
        tree_patch: None,
        also_touched: vec![layer_path.clone(), new_path.clone()],
        undo: None,
        primary_id: None,
        primary_path: Some(path_string(note_path)),
        path_changes,
        deleted_paths: Vec::new(),
        deleted_ids: Vec::new(),
    })
}

/// Move a layer to the system recycle bin along with other deleted files.
pub fn delete_layer_impl(
    vault: &Path,
    note_path: &Path,
    kind: &str,
) -> Result<FsMutationResult, ItemError> {
    delete_layer_with(vault, note_path, kind, |vault, path, scope| {
        crate::system_recycle_bin::move_to_system_trash_scoped(vault, path, scope)
    })
}

pub(super) fn delete_layer_with(
    vault: &Path,
    note_path: &Path,
    kind: &str,
    trash: impl FnOnce(
        &Path,
        &Path,
        crate::recycle_bin::TrashScope,
    ) -> Result<FsMutationResult, TrashError>,
) -> Result<FsMutationResult, ItemError> {
    if kind == "database" {
        return Err(ItemError::Refused(
            "Legacy database layers are read-only until DB-10".to_string(),
        ));
    }
    let layer_path = layer_file_path(note_path, kind)?;
    if !layer_path.exists() {
        return Err(ItemError::NotFound(format!(
            "Layer file not found: {}",
            path_string(&layer_path)
        )));
    }
    let mut result = trash(
        vault,
        &layer_path,
        crate::recycle_bin::TrashScope::ExactFile,
    )?;
    let remaining = if layer_path == note_path {
        layer_path.parent().unwrap_or(note_path)
    } else {
        note_path
    };
    result.primary_path = Some(path_string(remaining));
    Ok(result)
}
