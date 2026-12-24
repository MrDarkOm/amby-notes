//! Rebuilding a lost `amby-story.json` (`docs/creative-format.md` §5).
//!
//! The card still names the story (`amby-story-id`) and the text database still holds the levels,
//! formats and properties; the lost file only said which is which. [`preview`] works that out and
//! writes nothing. It starts from the newest saved version of the file when history has one, so
//! icons and unknown fields come back, and otherwise finds the properties the story was created
//! with. Whatever is not certain is a blocker, never a guess. [`restore`] writes exactly the
//! previewed bytes as a new file and never replaces one: that single write is the whole
//! operation, so an interruption leaves either no file or the finished one.

use std::collections::HashMap;
use std::fs;
use std::path::Path;

use rusqlite::{params, Connection};
use serde_json::{json, Value};
use walkdir::WalkDir;

use super::create::{guarded, io_failure, Env};
use super::discovery::{discover_projects, relative, DiscoveredWorkshop};
use super::format::{
    document_bytes, parse_story_file, valid_identifier, with_text_levels_updated,
    with_text_plot_properties, StoryDoc,
};
use super::journal::ensure_databases_writable;
use super::model::{
    ProjectError, RestoreStoryFileRequest, RestoredStoryFile, StoryRestoreBlocker,
    StoryRestoreName, StoryRestorePreview, StoryRestoreSource, KNOWN_FORMAT_VERSION, ROLE_ANCHORS,
    ROLE_ARCS, ROLE_CHARACTERS, ROLE_LOCATIONS, STORY_FILE_NAME,
};
use super::text_schema::{FORMAT_KINDS, MAX_TEXT_LEVELS};
use crate::database::discovery::should_visit;
use crate::database::format::{
    parse_manifest, raw_revision, DatabaseManifest, PropertyDefinition, SelectOption,
};
use crate::frontmatter::frontmatter_yaml_mapping;
use crate::self_write;

const CARD_KEY: &str = "amby-story-id";
/// A story's system properties are made in one operation, so their ULIDs are this close.
const SAME_OPERATION_MS: u64 = 2_000;

struct Planned {
    preview: StoryRestorePreview,
    /// Absent when there is a blocker.
    bytes: Option<Vec<u8>>,
}

fn blocker(code: &str, paths: Vec<String>) -> StoryRestoreBlocker {
    StoryRestoreBlocker {
        code: code.to_owned(),
        paths,
    }
}

/// What a restore would write for the story folder `folder_path`, and what stands in its way.
pub fn preview(
    env: &Env,
    connection: &Connection,
    folder_path: &str,
) -> Result<StoryRestorePreview, ProjectError> {
    plan(env, connection, folder_path).map(|planned| planned.preview)
}

pub fn restore(
    env: &Env,
    connection: &Connection,
    request: &RestoreStoryFileRequest,
) -> Result<RestoredStoryFile, ProjectError> {
    let story_path = format!("{}/{STORY_FILE_NAME}", request.folder_path);
    let target = guarded(env.vault, &story_path)?;
    let done = |story_id: String, replayed: bool| RestoredStoryFile {
        story_id,
        story_revision: request.expected_revision.clone(),
        replayed,
        warnings: Vec::new(),
    };
    // The same request again, after an answer that never arrived.
    if let Ok(bytes) = fs::read(&target) {
        if raw_revision(&bytes) == request.expected_revision {
            if let Ok(document) = parse_story_file(&bytes) {
                return Ok(done(document.story_id, true));
            }
        }
    }
    let planned = plan(env, connection, &request.folder_path)?;
    if let Some(blocked) = planned.preview.blockers.first() {
        return Err(ProjectError::failed(
            &blocked.code,
            "The story is not safe to rebuild",
        ));
    }
    let (Some(bytes), Some(revision), Some(story_id)) = (
        planned.bytes,
        planned.preview.revision,
        planned.preview.story_id,
    ) else {
        return Err(ProjectError::failed(
            "storySchemaUnclear",
            "Nothing to write",
        ));
    };
    if revision != request.expected_revision {
        return Err(ProjectError::RevisionConflict {
            actual_revision: revision,
        });
    }
    let prepared = env
        .watcher
        .prepare_write([(&target, self_write::fingerprint_for_bytes(&bytes))]);
    if let Err(error) = crate::durable::create_new(&target, &bytes, "Story") {
        env.watcher.cancel_prepared_write(&prepared);
        if !fs::read(&target).is_ok_and(|now| now == bytes) {
            return Err(if fs::symlink_metadata(&target).is_ok() {
                ProjectError::PathCollision { path: story_path }
            } else {
                io_failure("write", error)
            });
        }
    } else {
        env.watcher.confirm_prepared_write(&prepared);
    }
    Ok(done(story_id, false))
}

fn plan(env: &Env, connection: &Connection, folder_path: &str) -> Result<Planned, ProjectError> {
    let discovery = discover_projects(env.vault).map_err(|e| io_failure("discovery", e))?;
    let folder = guarded(env.vault, folder_path)?;
    let name = folder
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default()
        .to_owned();
    let mut found = StoryRestorePreview {
        folder_path: folder_path.to_owned(),
        name: name.clone(),
        story_id: None,
        source: StoryRestoreSource::Database,
        levels: Vec::new(),
        formats: Vec::new(),
        properties: Vec::new(),
        other_properties: Vec::new(),
        revision: None,
        blockers: Vec::new(),
    };
    let blocked = |mut found: StoryRestorePreview, code: &str, paths: Vec<String>| {
        found.blockers.push(blocker(code, paths));
        Ok(Planned {
            preview: found,
            bytes: None,
        })
    };

    let story_path = format!("{folder_path}/{STORY_FILE_NAME}");
    if fs::symlink_metadata(folder.join(STORY_FILE_NAME)).is_ok() {
        return blocked(found, "storyFileExists", vec![story_path.clone()]);
    }
    let workshop = discovery
        .diagnostics
        .iter()
        .find(|entry| entry.code == "storyMissingConfigFile" && entry.path == folder_path)
        .and_then(|entry| entry.workshop_id.as_deref())
        .and_then(|id| {
            discovery
                .workshops
                .iter()
                .find(|workshop| workshop.doc.workshop_id == id)
        });
    let Some(workshop) = workshop else {
        return blocked(found, "storyFolderNotFound", vec![folder_path.to_owned()]);
    };
    if !workshop.doc.is_known_version() {
        return Err(ProjectError::WorkshopReadOnly {
            format_version: workshop.doc.format_version,
        });
    }

    let card_path = format!("{folder_path}/{name}.md");
    let card = fs::read_to_string(guarded(env.vault, &card_path)?)
        .map_err(|error| io_failure("readCard", error))?;
    let Some(story_id) = story_id_of(&card).filter(|id| valid_identifier(id)) else {
        return blocked(found, "storyIdMissing", vec![card_path]);
    };
    found.story_id = Some(story_id.clone());
    let claims = other_claims(env.vault, &story_id, &card_path)?;
    if !claims.is_empty() {
        return blocked(found, "storyIdCollision", claims);
    }

    let manifest_path = format!("{folder_path}/{name}.json");
    let manifest = guarded(env.vault, &manifest_path)
        .ok()
        .and_then(|path| fs::read(path).ok())
        .and_then(|bytes| parse_manifest(&bytes).ok());
    let Some(manifest) = manifest.map(|parsed| parsed.value) else {
        return blocked(found, "storyDatabaseUnreadable", vec![manifest_path]);
    };
    ensure_databases_writable(env.vault, "", &[manifest.database_id.as_str()])?;

    let saved = saved_version(env.vault, &story_path, &story_id, &manifest);
    let (raw, has_bom) = match saved {
        Some(saved) => {
            found.source = StoryRestoreSource::History;
            (saved.raw, saved.has_bom)
        }
        None => match from_database(&manifest, &story_id) {
            Some(raw) => (raw, false),
            None => return blocked(found, "storySchemaUnclear", vec![manifest_path]),
        },
    };
    let raw = complete(raw, &manifest, workshop).map_err(|e| io_failure("storyFormat", e))?;
    describe(&mut found, &raw, &manifest);
    if found.levels.is_empty() || found.levels.len() > MAX_TEXT_LEVELS {
        return blocked(found, "storySchemaUnclear", vec![manifest_path]);
    }
    if levels_contradict_pages(connection, &manifest.database_id, &raw)? {
        return blocked(found, "storyLevelsUnclear", vec![manifest_path]);
    }
    let bytes = document_bytes(&raw, has_bom).map_err(|e| io_failure("serialize", e))?;
    found.revision = Some(raw_revision(&bytes));
    Ok(Planned {
        preview: found,
        bytes: Some(bytes),
    })
}

fn story_id_of(content: &str) -> Option<String> {
    frontmatter_yaml_mapping(content)
        .ok()??
        .get(CARD_KEY)?
        .as_str()
        .map(str::to_owned)
}

/// Whether a note says it is this story. A header that is not YAML is read line by line: an
/// `amby-story-id` line there still counts, so that a damaged copy is not taken for no copy.
fn claims_story(content: &str, story_id: &str) -> bool {
    if let Ok(Some(mapping)) = frontmatter_yaml_mapping(content) {
        return mapping.get(CARD_KEY).and_then(|value| value.as_str()) == Some(story_id);
    }
    let content = content.strip_prefix('\u{feff}').unwrap_or(content);
    let mut lines = content.lines();
    lines.next() == Some("---")
        && lines.take_while(|line| *line != "---").any(|line| {
            line.strip_prefix(CARD_KEY)
                .and_then(|rest| rest.trim_start().strip_prefix(':'))
                .is_some_and(|value| {
                    let value = value.trim_start().trim_start_matches(['"', '\'']);
                    value
                        .split(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '#'))
                        .next()
                        == Some(story_id)
                })
        })
}

/// Every other card or settings file in the vault that says it is this story.
fn other_claims(
    vault: &Path,
    story_id: &str,
    card_path: &str,
) -> Result<Vec<String>, ProjectError> {
    let vault = vault
        .canonicalize()
        .map_err(|error| io_failure("discovery", error))?;
    let mut claims = Vec::new();
    for entry in WalkDir::new(&vault)
        .follow_links(false)
        .sort_by_file_name()
        .into_iter()
        .filter_entry(should_visit)
    {
        // A folder that cannot be read may hold another claim, so it is not skipped quietly.
        let entry = entry.map_err(|error| io_failure("discovery", error))?;
        if !entry.file_type().is_file() {
            continue;
        }
        let path = relative(&vault, entry.path());
        let is_settings = entry.file_name() == STORY_FILE_NAME;
        let is_note = entry
            .path()
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("md"));
        if path == card_path || !(is_settings || is_note) {
            continue;
        }
        let bytes = fs::read(entry.path()).map_err(|error| io_failure("discovery", error))?;
        let claimed = if is_settings {
            parse_story_file(&bytes).is_ok_and(|document| document.story_id == story_id)
        } else {
            // The text check keeps a large vault from parsing the YAML of every note.
            let text = String::from_utf8_lossy(&bytes);
            text.contains(CARD_KEY) && claims_story(&text, story_id)
        };
        if claimed {
            claims.push(path);
        }
    }
    Ok(claims)
}

fn property_id<'a>(raw: &'a Value, key: &str) -> Option<&'a str> {
    raw.pointer(&format!("/text/properties/{key}"))?.as_str()
}

fn property<'a>(manifest: &'a DatabaseManifest, id: &str) -> Option<&'a PropertyDefinition> {
    manifest
        .properties
        .iter()
        .find(|candidate| candidate.id() == Some(id))
}

fn select_options(definition: Option<&PropertyDefinition>) -> &[SelectOption] {
    match definition {
        Some(PropertyDefinition::Select(fields)) => &fields.config.options,
        _ => &[],
    }
}

/// The newest saved version of the file that is this story and still fits its database.
fn saved_version(
    vault: &Path,
    story_file: &str,
    story_id: &str,
    manifest: &DatabaseManifest,
) -> Option<StoryDoc> {
    crate::history::saved_versions_of_path(vault, story_file)
        .into_iter()
        .filter_map(|bytes| parse_story_file(&bytes).ok())
        .find(|document| {
            document.story_id == story_id
                && document.is_known_version()
                && [
                    ("level", "select"),
                    ("parent", "relation"),
                    ("order", "text"),
                    ("format", "select"),
                ]
                .iter()
                .all(|(key, kind)| {
                    property_id(&document.raw, key)
                        .and_then(|id| property(manifest, id))
                        .is_some_and(|definition| definition.kind() == *kind)
                })
        })
}

fn made_at(id: &str) -> Option<u64> {
    id.parse::<ulid::Ulid>().ok().map(|id| id.timestamp_ms())
}

fn is_parent_relation(definition: &PropertyDefinition, database_id: &str) -> bool {
    matches!(definition, PropertyDefinition::Relation(fields)
        if fields.config.target_database_id == database_id
            && fields.config.max_items == Some(1)
            && fields.config.inverse_property_id.is_none())
}

/// The settings as story creation wrote them, or nothing unless the database shows exactly one
/// set of system properties: level, parent, order and format made in one operation, in this order,
/// with the four format options made in it too.
fn from_database(manifest: &DatabaseManifest, story_id: &str) -> Option<Value> {
    let mut candidates = Vec::new();
    for parent in &manifest.properties {
        if !is_parent_relation(parent, &manifest.database_id) {
            continue;
        }
        let Some(at) = parent.id().and_then(made_at) else {
            continue;
        };
        let together =
            |id: &str| made_at(id).is_some_and(|time| time.abs_diff(at) <= SAME_OPERATION_MS);
        let made: Vec<&PropertyDefinition> = manifest
            .properties
            .iter()
            .filter(|definition| definition.id().is_some_and(together))
            .collect();
        let kinds: Vec<&str> = made.iter().map(|definition| definition.kind()).collect();
        if kinds.get(..4) != Some(&["select", "relation", "text", "select"][..])
            || made[1].id() != parent.id()
            || kinds[4..]
                .iter()
                .any(|kind| matches!(*kind, "select" | "text"))
        {
            continue;
        }
        let formats: Vec<&str> = select_options(Some(made[3]))
            .iter()
            .map(|option| option.id.as_str())
            .filter(|id| together(id))
            .collect();
        if formats.len() != FORMAT_KINDS.len() {
            continue;
        }
        let mut properties = json!({
            "level": made[0].id()?,
            "parent": made[1].id()?,
            "order": made[2].id()?,
            "format": made[3].id()?,
        });
        if let Some(status) = made[4..].iter().find(|entry| entry.kind() == "status") {
            properties["status"] = json!(status.id()?);
        }
        candidates.push(json!({
            "formatVersion": KNOWN_FORMAT_VERSION,
            "storyId": story_id,
            "text": {
                "levels": [],
                "formats": FORMAT_KINDS
                    .iter()
                    .zip(formats)
                    .map(|(kind, id)| json!({"id": id, "kind": kind}))
                    .collect::<Vec<_>>(),
                "properties": properties,
            },
        }));
    }
    let only = candidates.pop()?;
    candidates.is_empty().then_some(only)
}

/// Brings the settings up to the database: the levels in its order (a saved version is one edit
/// old), and the optional properties that only one property can be.
fn complete(
    raw: Value,
    manifest: &DatabaseManifest,
    workshop: &DiscoveredWorkshop,
) -> Result<Value, String> {
    let icons: HashMap<String, String> = raw
        .pointer("/text/levels")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|entry| {
            Some((
                entry.get("id")?.as_str()?.to_owned(),
                entry.get("icon")?.as_str()?.to_owned(),
            ))
        })
        .collect();
    let levels: Vec<(String, Option<String>)> =
        select_options(property_id(&raw, "level").and_then(|id| property(manifest, id)))
            .iter()
            .map(|option| (option.id.clone(), icons.get(&option.id).cloned()))
            .collect();
    let mut raw = with_text_levels_updated(&raw, &levels)?;

    let database_of = |role: &str| {
        workshop
            .doc
            .sections
            .iter()
            .find(|section| section.role == role)
            .map(|section| section.database_id.as_str())
    };
    let relation_to = |role: &str, max_items: Option<u8>| {
        let target = database_of(role)?;
        only_one(manifest, |definition| {
            matches!(definition, PropertyDefinition::Relation(fields)
                if fields.config.target_database_id == target
                    && fields.config.max_items == max_items
                    && fields.config.inverse_property_id.is_none())
        })
    };
    let found = [
        (
            "status",
            only_one(manifest, |entry| entry.kind() == "status"),
        ),
        ("anchors", relation_to(ROLE_ANCHORS, None)),
        ("arcs", relation_to(ROLE_ARCS, None)),
        ("characters", relation_to(ROLE_CHARACTERS, None)),
        ("pov", relation_to(ROLE_CHARACTERS, Some(1))),
        ("places", relation_to(ROLE_LOCATIONS, None)),
    ];
    for (key, id) in found {
        let recorded = property_id(&raw, key).is_some_and(|id| property(manifest, id).is_some());
        if !recorded {
            raw = with_text_plot_properties(&raw, &[(key, id)])?;
        }
    }
    Ok(raw)
}

fn only_one(
    manifest: &DatabaseManifest,
    fits: impl Fn(&PropertyDefinition) -> bool,
) -> Option<&str> {
    let mut fitting = manifest.properties.iter().filter(|entry| fits(entry));
    let first = fitting.next()?;
    fitting.next().is_none().then(|| first.id())?
}

fn describe(found: &mut StoryRestorePreview, raw: &Value, manifest: &DatabaseManifest) {
    let option_names = |key: &str| -> HashMap<&str, &str> {
        select_options(property_id(raw, key).and_then(|id| property(manifest, id)))
            .iter()
            .map(|option| (option.id.as_str(), option.name.as_str()))
            .collect()
    };
    let entries = |list: &str, names: HashMap<&str, &str>, label: &str| {
        raw.pointer(&format!("/text/{list}"))
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|entry| {
                Some(StoryRestoreName {
                    key: entry.get(label)?.as_str()?.to_owned(),
                    name: (*names.get(entry.get("id")?.as_str()?)?).to_owned(),
                })
            })
            .collect::<Vec<_>>()
    };
    found.levels = entries("levels", option_names("level"), "id");
    found.formats = entries("formats", option_names("format"), "kind");
    let recorded: HashMap<&str, &str> = raw
        .pointer("/text/properties")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter_map(|(key, id)| Some((id.as_str()?, key.as_str())))
        .collect();
    for definition in &manifest.properties {
        let (Some(id), Some(name)) = (definition.id(), definition.name()) else {
            continue;
        };
        match recorded.get(id) {
            Some(key) => found.properties.push(StoryRestoreName {
                key: (*key).to_owned(),
                name: name.to_owned(),
            }),
            None => found.other_properties.push(name.to_owned()),
        }
    }
}

/// A page always lies under a page of a shallower level. When the pages say otherwise, the order
/// of the levels in the database is not the order the story had.
fn levels_contradict_pages(
    connection: &Connection,
    database_id: &str,
    raw: &Value,
) -> Result<bool, ProjectError> {
    let (Some(level), Some(parent)) = (property_id(raw, "level"), property_id(raw, "parent"))
    else {
        return Ok(true);
    };
    let depth: HashMap<&str, usize> = raw
        .pointer("/text/levels")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .enumerate()
        .filter_map(|(index, entry)| Some((entry.get("id")?.as_str()?, index)))
        .collect();
    let failed = |error: rusqlite::Error| io_failure("projectIndexFailed", error);
    let mut statement = connection
        .prepare(
            "SELECT DISTINCT above.option_id, page.option_id FROM db_relation_edges edge
             JOIN db_values page ON page.database_id = ?1 AND page.property_id = ?2
              AND page.note_id = edge.source_note_id
             JOIN db_values above ON above.database_id = ?1 AND above.property_id = ?2
              AND above.note_id = edge.target_note_id
             WHERE edge.source_database_id = ?1 AND edge.property_id = ?3",
        )
        .map_err(failed)?;
    let pairs = statement
        .query_map(params![database_id, level, parent], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
            ))
        })
        .map_err(failed)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(failed)?;
    Ok(pairs.iter().any(|(above, page)| {
        let at = |id: &Option<String>| id.as_deref().and_then(|id| depth.get(id));
        matches!((at(above), at(page)), (Some(above), Some(page)) if above >= page)
    }))
}
