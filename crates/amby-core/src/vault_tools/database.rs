use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::{allowed, relative, Published};
use crate::database::discovery::{discover_vault, DiscoveredDatabase};
use crate::database::failure::{classify, FailureReason};
use crate::database::format::{parse_manifest, PropertyDefinition};
use crate::database::mutations::{
    create_database_of_kind, create_database_property, preview_database_of_kind,
    CreateDatabasePropertyRequest, CreateDatabaseRequest, DatabaseCreateMode, DatabaseKind,
    KindLabels,
};
use crate::database::rows::{create_database_row, CreateDatabaseRowRequest, DatabaseRowTemplate};
use crate::self_write::SelfWriteTracker;

pub fn list(root: &Path) -> Result<Value, &'static str> {
    let discovery = discover_vault(root).map_err(|_| "unavailable")?;
    let summaries: Vec<_> = discovery
        .databases
        .iter()
        .take(super::MAX_ITEMS)
        .map(summary)
        .collect();
    Ok(
        json!({"databases": summaries, "truncated": discovery.databases.len() > summaries.len(),
        "total": discovery.databases.len()}),
    )
}

pub(super) fn summary(database: &DiscoveredDatabase) -> Value {
    json!({
        "databaseId": database.database_id, "name": database.name,
        "path": database.relative_container_path, "revision": database.revision,
        "readOnly": database.read_only
    })
}

fn database(root: &Path, id: &str) -> Result<DiscoveredDatabase, &'static str> {
    let discovery = discover_vault(root).map_err(|_| "unavailable")?;
    let mut matches = discovery
        .databases
        .into_iter()
        .filter(|db| db.database_id == id);
    let database = matches.next().ok_or("notFound")?;
    if matches.next().is_some() {
        return Err("ambiguousDatabase");
    }
    let rel = relative(root, &database.manifest_path)?;
    crate::durable::guarded_path(root, &rel, "database tool").map_err(|_| "accessDenied")?;
    Ok(database)
}

/// The properties of a database given by its ID, title or folder.
pub fn read(root: &Path, input: &str) -> Result<Value, &'static str> {
    let database = super::database_values::database(root, input)?;
    let bytes = fs::read(&database.manifest_path).map_err(|_| "unavailable")?;
    let manifest = parse_manifest(&bytes).map_err(|_| "invalidDatabase")?;
    Ok(
        json!({"database": summary(&database), "properties": manifest.value.properties, "locked": manifest.value.locked}),
    )
}

/// Rows without a filter; see [`super::database_query`].
pub fn query(
    root: &Path,
    input: &str,
    search: Option<String>,
    cursor: Option<String>,
    limit: u32,
) -> Result<Value, &'static str> {
    let query = super::database_query::Query {
        search,
        cursor,
        ..super::database_query::Query::all(limit)
    };
    super::database_query::run(root, input, &query)
}

/// The vault-relative folder that holds a database.
pub fn container(root: &Path, id: &str) -> Result<String, &'static str> {
    relative(root, &database(root, id)?.container_path)
}

pub(super) fn writable_database(
    root: &Path,
    scope: &Path,
    id: &str,
) -> Result<DiscoveredDatabase, &'static str> {
    let database = database(root, id)?;
    allowed(scope, &database.container_path)?;
    if database.read_only {
        return Err("readOnly");
    }
    let bytes = fs::read(&database.manifest_path).map_err(|_| "unavailable")?;
    if parse_manifest(&bytes)
        .map_err(|_| "invalidDatabase")?
        .value
        .locked
    {
        return Err("locked");
    }
    Ok(database)
}

/// The folder of a new database, checked: visible, inside the grant, free.
fn new_container(
    root: &Path,
    scope: &Path,
    parent: &str,
    name: &str,
) -> Result<(std::path::PathBuf, String, String), &'static str> {
    let parent = crate::index::read_only::visible_folder(root, super::root_folder(parent))?;
    allowed(scope, &parent)?;
    let name = crate::project::names::normalize_entry_name("name", name)
        .map_err(|_| "invalidArguments")?;
    let container = parent.join(&name);
    let path = relative(root, &container)?;
    crate::durable::guarded_path(root, &path, "new database").map_err(|_| "accessDenied")?;
    if fs::symlink_metadata(&container).is_ok() {
        return Err("mutationConflict");
    }
    Ok((parent, name, path))
}

fn create_request(parent: &Path, name: &str) -> Result<CreateDatabaseRequest, &'static str> {
    Ok(CreateDatabaseRequest {
        expected_generation: 0,
        mode: DatabaseCreateMode::Standalone,
        parent_path: Some(parent.to_str().ok_or("invalidArguments")?.into()),
        note_path: None,
        name: name.to_owned(),
    })
}

pub fn create(
    root: &Path,
    scope: &Path,
    watcher: &SelfWriteTracker,
    parent: &str,
    name: &str,
    kind: Option<DatabaseKind>,
    labels: &KindLabels,
) -> Result<Published, &'static str> {
    let (parent, name, path) = new_container(root, scope, parent, name)?;
    let kind = kind.unwrap_or_default();
    let result = create_database_of_kind(
        root,
        watcher,
        &create_request(&parent, &name)?,
        kind,
        labels,
    )
    .map_err(domain_error)?;
    let mut output = json!({
        "databaseId": result.database_id, "name": result.title,
        "revision": result.manifest_revision, "viewId": result.view_id,
        "path": path
    });
    if kind != DatabaseKind::Empty {
        output["kind"] = json!(kind);
    }
    Ok(Published::one(output, result.manifest_path.into()))
}

/// What [`create`] would make, checked the same way and written nowhere.
pub fn preview_create(
    root: &Path,
    scope: &Path,
    parent: &str,
    name: &str,
    kind: Option<DatabaseKind>,
    labels: &KindLabels,
) -> Result<Value, &'static str> {
    let (parent, name, path) = new_container(root, scope, parent, name)?;
    let kind = kind.unwrap_or_default();
    let plan = preview_database_of_kind(root, &create_request(&parent, &name)?, kind, labels)
        .map_err(domain_error)?;
    Ok(json!({
        "dryRun": true, "name": name, "path": path, "kind": kind,
        "properties": plan["properties"], "views": plan["views"], "templates": plan["templates"],
        "affectedPaths": [format!("{path}/{name}.json")]
    }))
}

/// A new view of a database, by the database's ID, name or folder and the group property's name or
/// ID. The group is a Select or Status property; the view is written already grouped.
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewView {
    pub database_id: String,
    pub name: String,
    pub layout: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    pub expected_revision: String,
}

/// The ID of the property `group` names, if it can group a view.
fn group_property(database: &DiscoveredDatabase, group: &str) -> Result<String, &'static str> {
    let all = super::database_values::properties(database)?;
    let property = super::database_values::find_property(&all, group)?;
    if !matches!(property.kind(), "select" | "status") {
        return Err("invalidGroup");
    }
    property.id().map(str::to_owned).ok_or("invalidGroup")
}

/// The properties that can group a view, for a refusal to list.
pub(super) fn groupable(root: &Path, input: &str) -> Option<Vec<String>> {
    let database = super::database_values::database(root, input).ok()?;
    let all = super::database_values::properties(&database).ok()?;
    Some(
        all.iter()
            .filter(|property| matches!(property.kind(), "select" | "status"))
            .filter_map(|property| property.name().map(str::to_owned))
            .collect(),
    )
}

fn view_request(
    database: &DiscoveredDatabase,
    request: &NewView,
) -> crate::database::model::CreateDatabaseViewRequest {
    crate::database::model::CreateDatabaseViewRequest {
        expected_generation: 0,
        database_id: database.database_id.clone(),
        expected_manifest_revision: request.expected_revision.clone(),
        name: request.name.clone(),
        layout: request.layout.clone(),
    }
}

pub fn create_view(
    root: &Path,
    scope: &Path,
    watcher: &SelfWriteTracker,
    request: &NewView,
) -> Result<Published, &'static str> {
    let found = super::database_values::database(root, &request.database_id)?;
    let database = writable_database(root, scope, &found.database_id)?;
    let group = request
        .group
        .as_deref()
        .map(|group| group_property(&database, group))
        .transpose()?;
    let view = crate::database::views::create_view_grouped(
        root,
        watcher,
        &view_request(&database, request),
        group.as_deref(),
    )
    .map_err(domain_error)?;
    let revision = crate::database::format::raw_revision(
        &fs::read(&database.manifest_path).map_err(|_| "unavailable")?,
    );
    Ok(Published::one(
        json!({
            "databaseId": database.database_id, "viewId": view.view_id, "name": view.title,
            "layout": view.layout, "groupPropertyId": group, "revision": revision,
            "path": database.relative_container_path
        }),
        database.manifest_path,
    ))
}

/// What [`create_view`] would make, checked the same way and written nowhere.
pub fn preview_create_view(
    root: &Path,
    scope: &Path,
    request: &NewView,
) -> Result<Value, &'static str> {
    let found = super::database_values::database(root, &request.database_id)?;
    let database = writable_database(root, scope, &found.database_id)?;
    let group = request
        .group
        .as_deref()
        .map(|group| group_property(&database, group))
        .transpose()?;
    let view = crate::database::views::preview_view_grouped(
        root,
        &view_request(&database, request),
        group.as_deref(),
    )
    .map_err(domain_error)?;
    Ok(json!({
        "dryRun": true, "databaseId": database.database_id, "name": view.title,
        "layout": view.layout, "groupPropertyId": group,
        "path": database.relative_container_path,
        "affectedPaths": [relative(root, &database.manifest_path)?]
    }))
}

pub fn create_row(
    root: &Path,
    scope: &Path,
    watcher: &SelfWriteTracker,
    id: &str,
    title: &str,
) -> Result<Published, &'static str> {
    writable_database(root, scope, id)?;
    let title = crate::project::names::normalize_entry_name("title", title)
        .map_err(|_| "invalidArguments")?;
    let result = create_database_row(
        root,
        watcher,
        &CreateDatabaseRowRequest {
            expected_generation: 0,
            database_id: id.into(),
            title,
            template: DatabaseRowTemplate::Empty,

            lane: None,
        },
    )
    .map_err(domain_error)?;
    let path = std::path::PathBuf::from(result.note_path);
    // The legacy record-shard revision can be empty for a Markdown row.
    let revision =
        crate::database::format::raw_revision(&fs::read(&path).map_err(|_| "unavailable")?);
    Ok(Published::one(
        json!({
            "databaseId": id, "noteId": result.note_id, "title": result.title,
            "revision": revision, "path": relative(root, &path)?
        }),
        path,
    ))
}

/// The manifest of a writable database and its revision, for a schema change.
fn schema(
    root: &Path,
    scope: &Path,
    id: &str,
) -> Result<
    (
        DiscoveredDatabase,
        crate::database::format::ParsedJson<crate::database::format::DatabaseManifest>,
        String,
    ),
    &'static str,
> {
    let database = writable_database(root, scope, id)?;
    let bytes = fs::read(&database.manifest_path).map_err(|_| "unavailable")?;
    let parsed = parse_manifest(&bytes).map_err(|_| "invalidDatabase")?;
    let revision = parsed.revision.clone();
    Ok((database, parsed, revision))
}

/// The checks of a new property that do not need to write anything: the type, a free name (in any
/// case) and the manifest revision the caller read.
fn check_new_property(
    request: &CreateDatabasePropertyRequest,
    manifest: &crate::database::format::DatabaseManifest,
    revision: &str,
) -> Result<(), &'static str> {
    if !matches!(
        request.property_type.as_str(),
        "text" | "number" | "checkbox" | "date" | "url" | "select" | "multiSelect" | "status"
    ) {
        return Err("unsupportedProperty");
    }
    let name = request.name.trim();
    if name.is_empty() {
        return Err("invalidArguments");
    }
    if request.expected_manifest_revision != revision {
        return Err("revisionConflict");
    }
    let taken = manifest.properties.iter().any(|property| {
        property
            .name()
            .is_some_and(|existing| existing.trim().to_lowercase() == name.to_lowercase())
    });
    if taken {
        return Err("propertyExists");
    }
    Ok(())
}

pub fn add_property(
    root: &Path,
    scope: &Path,
    watcher: &SelfWriteTracker,
    request: &CreateDatabasePropertyRequest,
) -> Result<Published, &'static str> {
    let (database, parsed, revision) = schema(root, scope, &request.database_id)?;
    check_new_property(request, &parsed.value, &revision)?;
    let request = CreateDatabasePropertyRequest {
        database_id: database.database_id.clone(),
        ..request.clone()
    };
    let result = create_database_property(root, watcher, &request).map_err(domain_error)?;
    Ok(Published::one(
        json!({
            "databaseId": result.database_id, "propertyId": result.property_id,
            "name": result.name, "propertyType": result.property_type, "revision": result.manifest_revision
        }),
        database.manifest_path,
    ))
}

/// What [`add_property`] would make, checked as far as it can be without writing.
pub fn preview_add_property(
    root: &Path,
    scope: &Path,
    request: &CreateDatabasePropertyRequest,
) -> Result<Value, &'static str> {
    let (database, parsed, revision) = schema(root, scope, &request.database_id)?;
    check_new_property(request, &parsed.value, &revision)?;
    Ok(json!({
        "dryRun": true, "databaseId": database.database_id, "name": request.name.trim(),
        "propertyType": request.property_type, "options": request.options,
        "path": database.relative_container_path,
        "affectedPaths": [relative(root, &database.manifest_path)?]
    }))
}

/// A new option of a Select, Multi-select or Status property, by the database's ID, name or
/// folder and the property's name or ID. The color is optional; a Status option may name its group.
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewOption {
    pub database_id: String,
    pub property_id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    pub expected_revision: String,
}

/// The code of a refused option change, from the engine's message.
fn option_error(message: String) -> &'static str {
    match message.as_str() {
        "An option with this name already exists" => "optionExists",
        "This property has no options" | "Only a Status option has a group" => {
            "unsupportedProperty"
        }
        "Option color must be a #rrggbb value" | "Unknown status group" => "invalidValue",
        "Option name is required" | "Too many options" => "invalidArguments",
        "Property not found" => "propertyNotFound",
        _ => domain_error(message),
    }
}

fn option_target(
    root: &Path,
    scope: &Path,
    request: &NewOption,
) -> Result<
    (
        DiscoveredDatabase,
        String,
        crate::database::mutations::DatabaseOptionInput,
    ),
    &'static str,
> {
    let (database, parsed, revision) = schema(root, scope, &request.database_id)?;
    if request.expected_revision != revision {
        return Err("revisionConflict");
    }
    let property =
        super::database_values::find_property(&parsed.value.properties, &request.property_id)?;
    let (_, added) = crate::database::mutations::plan_added_option(
        property,
        &request.name,
        request.color.as_deref(),
        request.group.as_deref(),
    )
    .map_err(option_error)?;
    let id = property.id().ok_or("unsupportedProperty")?.to_owned();
    Ok((database, id, added))
}

pub fn add_option(
    root: &Path,
    scope: &Path,
    watcher: &SelfWriteTracker,
    request: &NewOption,
) -> Result<Published, &'static str> {
    let (database, property_id, planned) = option_target(root, scope, request)?;
    let added = crate::database::mutations::add_database_property_option(
        root,
        watcher,
        &database.database_id,
        &property_id,
        &request.expected_revision,
        &planned.name,
        Some(&planned.color),
        planned.group.as_deref(),
    )
    .map_err(option_error)?;
    let revision = crate::database::format::raw_revision(
        &fs::read(&database.manifest_path).map_err(|_| "unavailable")?,
    );
    Ok(Published::one(
        json!({
            "databaseId": database.database_id, "propertyId": property_id,
            "option": {"id": added.id, "name": added.name, "color": added.color, "group": added.group},
            "revision": revision, "path": database.relative_container_path
        }),
        database.manifest_path,
    ))
}

/// What [`add_option`] would add, checked the same way and written nowhere.
pub fn preview_add_option(
    root: &Path,
    scope: &Path,
    request: &NewOption,
) -> Result<Value, &'static str> {
    let (database, property_id, planned) = option_target(root, scope, request)?;
    Ok(json!({
        "dryRun": true, "databaseId": database.database_id, "propertyId": property_id,
        "option": {"name": planned.name, "color": planned.color, "group": planned.group},
        "path": database.relative_container_path,
        "affectedPaths": [relative(root, &database.manifest_path)?]
    }))
}

pub fn rename(
    root: &Path,
    scope: &Path,
    watcher: &SelfWriteTracker,
    request: &crate::database::mutations::RenameDatabaseRequest,
) -> Result<Published, &'static str> {
    let database = writable_database(root, scope, &request.database_id)?;
    // The database was given by ID or by name; the engine takes the ID.
    let request = crate::database::mutations::RenameDatabaseRequest {
        database_id: database.database_id.clone(),
        ..request.clone()
    };
    let result = crate::database::mutations::rename_database(root, watcher, &request)
        .map_err(domain_error)?;
    Ok(Published::one(
        json!({
            "databaseId":result.database_id, "name":result.title,
            "path":database.relative_container_path, "revision":result.manifest_revision
        }),
        database.manifest_path,
    ))
}

/// What [`rename`] would do, checked as far as that goes without writing: the database, its
/// revision and the new name.
pub fn preview_rename(
    root: &Path,
    scope: &Path,
    request: &crate::database::mutations::RenameDatabaseRequest,
) -> Result<Value, &'static str> {
    let (database, _, revision) = schema(root, scope, &request.database_id)?;
    if request.expected_manifest_revision != revision {
        return Err("revisionConflict");
    }
    let name = request.name.trim();
    if name.is_empty() || name.len() > 1024 {
        return Err("invalidArguments");
    }
    Ok(json!({
        "dryRun": true, "databaseId": database.database_id, "name": name,
        "path": database.relative_container_path,
        "affectedPaths": [relative(root, &database.manifest_path)?]
    }))
}

/// What [`rename_property`] would do, checked as far as that goes without writing.
pub fn preview_rename_property(
    root: &Path,
    scope: &Path,
    request: &crate::database::mutations::RenameDatabasePropertyRequest,
) -> Result<Value, &'static str> {
    let (database, parsed, revision) = schema(root, scope, &request.database_id)?;
    if request.expected_manifest_revision != revision {
        return Err("revisionConflict");
    }
    let property =
        super::database_values::find_property(&parsed.value.properties, &request.property_id)?;
    let name = request.name.trim();
    if name.is_empty() || name.len() > 1024 {
        return Err("invalidArguments");
    }
    Ok(json!({
        "dryRun": true, "databaseId": database.database_id,
        "propertyId": property.id().ok_or("unsupportedProperty")?, "name": name,
        "path": database.relative_container_path,
        "affectedPaths": [relative(root, &database.manifest_path)?]
    }))
}

pub fn rename_property(
    root: &Path,
    scope: &Path,
    watcher: &SelfWriteTracker,
    request: &crate::database::mutations::RenameDatabasePropertyRequest,
) -> Result<Published, &'static str> {
    let (database, parsed, _) = schema(root, scope, &request.database_id)?;
    // The database and the property were given by ID or by name; the engine takes the IDs.
    let property =
        super::database_values::find_property(&parsed.value.properties, &request.property_id)?;
    let request = crate::database::mutations::RenameDatabasePropertyRequest {
        database_id: database.database_id.clone(),
        property_id: property.id().ok_or("unsupportedProperty")?.to_owned(),
        ..request.clone()
    };
    let result = crate::database::mutations::rename_database_property(root, watcher, &request)
        .map_err(refusal_error)?;
    Ok(Published::one(
        json!({
            "databaseId":result.database_id, "propertyId":result.property_id,
            "name":result.name, "revision":result.manifest_revision
        }),
        database.manifest_path,
    ))
}

/// The vault-relative path of a row of a writable database in the scope; deleting it is deleting the
/// row's note, which goes to the system trash like any other note.
pub fn row_path(
    root: &Path,
    scope: &Path,
    database_id: &str,
    note_id: &str,
) -> Result<String, &'static str> {
    let database = writable_database(root, scope, database_id)?;
    let path = crate::database::mutations::resolve_note_path_for_id(
        root,
        &database.container_path,
        note_id,
    )
    .map_err(domain_error)?;
    allowed(scope, &path)?;
    super::relative(root, &path)
}

pub fn create_relation(
    root: &Path,
    scope: &Path,
    watcher: &SelfWriteTracker,
    request: &super::RelationSchema,
) -> Result<Published, &'static str> {
    let source = writable_database(root, scope, &request.database_id)?;
    let target = writable_database(root, scope, &request.target_database_id)?;
    if !matches!(request.max_items, None | Some(1)) {
        return Err("invalidArguments");
    }
    let id = super::operation_id(root, scope, "relation-schema", &request.operation_id)?;
    let result = create_database_property(
        root,
        watcher,
        &CreateDatabasePropertyRequest {
            database_id: request.database_id.clone(),
            expected_manifest_revision: request.expected_revision.clone(),
            name: request.name.clone(),
            property_type: "relation".into(),
            relation_target_database_id: Some(request.target_database_id.clone()),
            relation_max_items: request.max_items,
            relation_two_way: Some(true),
            relation_inverse_property_name: Some(request.inverse_name.clone()),
            operation_id: Some(id),
            expected_target_manifest_revision: Some(request.expected_target_revision.clone()),
            ..Default::default()
        },
    )
    .map_err(domain_error)?;
    let mut changed = vec![source.manifest_path];
    if request.database_id != request.target_database_id {
        changed.push(target.manifest_path);
    }
    Ok(Published {
        output: json!({
            "databaseId":result.database_id, "propertyId":result.property_id,
            "inversePropertyId":result.inverse_property_id, "revisions":result.manifest_revisions,
            "operationId":request.operation_id
        }),
        changed,
        archive_changed: false,
        properties_changed: false,
    })
}

/// What [`create_relation`] would do, checked as far as that goes without writing: both
/// databases, their revisions and the names.
pub fn preview_create_relation(
    root: &Path,
    scope: &Path,
    request: &super::RelationSchema,
) -> Result<Value, &'static str> {
    let (source, _, revision) = schema(root, scope, &request.database_id)?;
    let (target, _, target_revision) = schema(root, scope, &request.target_database_id)?;
    if !matches!(request.max_items, None | Some(1)) {
        return Err("invalidArguments");
    }
    if request.expected_revision != revision || request.expected_target_revision != target_revision
    {
        return Err("revisionConflict");
    }
    for name in [&request.name, &request.inverse_name] {
        if name.trim().is_empty() || name.len() > 1024 {
            return Err("invalidArguments");
        }
    }
    let mut affected = vec![relative(root, &source.manifest_path)?];
    if request.database_id != request.target_database_id {
        affected.push(relative(root, &target.manifest_path)?);
    }
    Ok(json!({
        "dryRun": true, "databaseId": source.database_id, "targetDatabaseId": target.database_id,
        "name": request.name.trim(), "inverseName": request.inverse_name.trim(),
        "affectedPaths": affected
    }))
}

/// Replaces the targets of a relation. The database, the row, the property and the targets may be
/// named as for a value: the targets are rows of the database the relation points at.
pub fn set_relation(
    root: &Path,
    scope: &Path,
    watcher: &SelfWriteTracker,
    request: &super::RelationValue,
    dry_run: bool,
) -> Result<Published, &'static str> {
    use super::database_values as values;
    let database = values::database(root, &request.database_id)?;
    writable_database(root, scope, &database.database_id)?;
    if request.target_note_ids.len() > super::MAX_ITEMS {
        return Err("invalidArguments");
    }
    // An ID is passed on as it is, which keeps a completed request answerable after its rows
    // were deleted; only a name is looked up.
    let is_id = |input: &str| crate::frontmatter::is_amby_id(input);
    let note_id = if is_id(&request.note_id) {
        request.note_id.clone()
    } else {
        let (id, path) = values::row(root, &database, &request.note_id)?;
        allowed(scope, &path)?;
        id
    };
    let all = values::properties(&database)?;
    let named = if is_id(&request.property_id) {
        None
    } else {
        Some(values::find_property(&all, &request.property_id)?)
    };
    let property_id = match named {
        Some(property) => property.id().ok_or("unsupportedProperty")?.to_owned(),
        None => request.property_id.clone(),
    };
    let relation = all.iter().find_map(|property| match property {
        PropertyDefinition::Relation(fields) if fields.id == property_id => Some(fields),
        _ => None,
    });
    if named.is_some() && relation.is_none() {
        return Err("unsupportedProperty");
    }
    let target_database =
        relation.and_then(|fields| values::database(root, &fields.config.target_database_id).ok());
    let mut targets = Vec::new();
    for input in &request.target_note_ids {
        let id = if is_id(input) {
            input.clone()
        } else {
            let target = target_database.as_ref().ok_or("notFound")?;
            values::row(root, target, input)?.0
        };
        if !targets.contains(&id) {
            targets.push(id);
        }
    }
    // What decorates the reply is read before the write and may be missing: once both notes are
    // written nothing can turn the answer into an error.
    let row = values::describe(root, &database, &note_id)
        .map(|row| row.describe())
        .unwrap_or_else(|_| json!({"noteId": note_id}));
    let target_rows = target_database
        .as_ref()
        .and_then(|target| values::rows(root, target).ok())
        .unwrap_or_default();
    let linked = targets
        .iter()
        .map(|id| {
            target_rows
                .iter()
                .find(|row| row.id == *id)
                .map_or_else(|| json!({"noteId": id}), |row| row.describe())
        })
        .collect::<Vec<_>>();
    let id = super::operation_id(root, scope, "relation-value", &request.operation_id)?;
    let outcome = crate::database::mutations::update_scoped_relation_value(
        root,
        watcher,
        &crate::database::mutations::UpdateDatabaseRelationValueRequest {
            expected_generation: 0,
            operation_id: id,
            expected_revision: request.expected_revision.clone(),
            database_id: database.database_id.clone(),
            note_id,
            property_id,
            target_note_ids: targets,
        },
        scope,
        dry_run,
    )
    .map_err(domain_error)?;
    let paths = outcome
        .paths
        .iter()
        .map(|path| relative(root, path).unwrap_or_else(|_| path.display().to_string()))
        .collect::<Vec<_>>();
    Ok(Published {
        output: json!({
            "databaseId":outcome.value.database_id, "noteId":outcome.value.note_id,
            "targetNoteIds":outcome.value.target_note_ids, "affectedNotes":outcome.value.affected_notes,
            "affectedPaths":paths, "revisions":outcome.value.revisions,
            "operationId":request.operation_id, "dryRun":dry_run, "replayed":outcome.replayed,
            "warningCount":outcome.value.warnings.len(),
            "property": relation.map(|fields| fields.name.as_str()), "row": row, "targets": linked
        }),
        changed: if dry_run { Vec::new() } else { outcome.paths },
        archive_changed: false,
        properties_changed: false,
    })
}

pub(super) fn domain_error(message: String) -> &'static str {
    match message.as_str() {
        "outsideWriteScope" => return "outsideWriteScope",
        "accessDenied" => return "accessDenied",
        "invalidRelation" => return "invalidRelation",
        "operationTooLarge" => return "operationTooLarge",
        "tooManyRelationTargets" => return "tooManyRelationTargets",
        "MCP operation ID reused" => return "operationIdReused",
        _ if message.contains("operationId was already used") => return "operationIdReused",
        _ => {}
    }
    reason_code(classify(&message))
}

/// The code of a refusal that carries its own reason: the sentence is not read.
pub fn refusal_error(refusal: crate::database::failure::Refusal) -> &'static str {
    reason_code(refusal.reason)
}

fn reason_code(reason: FailureReason) -> &'static str {
    match reason {
        FailureReason::RevisionConflict => "revisionConflict",
        FailureReason::Locked => "locked",
        FailureReason::ReadOnly => "readOnly",
        FailureReason::NotFound => "notFound",
        FailureReason::NameTaken => "mutationConflict",
        FailureReason::InvalidName | FailureReason::InvalidConfig => "invalidArguments",
        FailureReason::InvalidValue => "invalidValue",
        FailureReason::RelationInvalid => "invalidRelation",
        FailureReason::StatusRequired => "statusRequired",
        FailureReason::RecoveryRequired => "recoveryRequired",
        FailureReason::RolledBack => "rolledBack",
        _ => "unavailable",
    }
}
