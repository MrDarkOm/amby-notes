//! The write tools every Amby surface shares: the `amby mcp` server, the CLI and the desktop AI
//! panel (which previews them with `dryRun` and applies them once the user agrees). One
//! implementation per tool; who may write what, and how a request reaches the vault's lease or
//! the desktop's gate, is decided by the caller through [`WriteHost`].

use std::path::{Path, PathBuf};

use base64::Engine as _;
use serde_json::{json, Value};

use super::{
    argument, daily, edit, validate_fields, Failure, DOMAIN_WRITES, PROPERTY_WRITES, STRUCTURAL,
};
use crate::note_edit::{Edit, EditKind};
use crate::note_section_edit::SectionEdit;
use crate::vault_tools::attachments::Source;
use crate::vault_tools::modules::Modules;
use crate::vault_tools::{self, Mutation};

/// Where a write tool runs: the vault, the folder it may write in and how a change request
/// reaches the vault.
pub trait WriteHost {
    fn root(&self) -> &Path;
    /// The vault-relative folder the caller may write in; empty is the whole vault.
    fn grant(&self) -> &str;
    /// Runs one change request: under the vault's lease, or through the desktop's gate.
    fn execute(&self, request: Mutation) -> Result<Value, String>;
    /// Finishes an interrupted structural operation; `false` when there was none.
    fn recover(&self) -> Result<bool, String>;
    /// Whether to wait for a vault or note that is busy (the CLI does; the panel refuses).
    fn patient(&self) -> bool {
        false
    }
}

/// The write folder of a host, canonical.
fn write_scope(host: &dyn WriteHost) -> Result<PathBuf, &'static str> {
    if host.grant().is_empty() {
        return Ok(host.root().to_path_buf());
    }
    crate::index::read_only::visible_folder(host.root(), host.grant())
}

/// A change whose refusal says what there is to choose from.
pub fn execute_explained(host: &dyn WriteHost, request: Mutation) -> Result<Value, Failure> {
    let copy = serde_json::to_value(&request)
        .and_then(serde_json::from_value::<Mutation>)
        .map_err(|_| "invalidArguments")?;
    host.execute(request)
        .map_err(|code| Failure::explained(host.root(), code, &copy))
}

pub fn structural_call(
    host: &dyn WriteHost,
    name: &str,
    arguments: &Value,
) -> Result<Value, String> {
    let (root, grant) = (host.root(), host.grant());
    let (_, _, fields) = STRUCTURAL
        .iter()
        .find(|(tool, _, _)| *tool == name)
        .ok_or("unknownTool")?;
    validate_fields(arguments, fields, &["dryRun"])?;
    let path = argument(arguments, "path")?.to_owned();
    let request = match name {
        "rename_item" => Mutation::Rename {
            path,
            name: argument(arguments, "name")?.into(),
        },
        "move_item" => Mutation::Move {
            path,
            folder: argument(arguments, "folder")?.into(),
        },
        "archive_item" => Mutation::Archive { path },
        "restore_item" => Mutation::Restore { path },
        _ => return Err("unknownTool".into()),
    };
    if arguments
        .get("dryRun")
        .map_or(Ok(false), |v| v.as_bool().ok_or("invalidArguments"))?
    {
        return vault_tools::preview(root, grant, &request).map_err(str::to_owned);
    }
    host.execute(request)
}

pub fn domain_write(host: &dyn WriteHost, name: &str, arguments: &Value) -> Result<Value, Failure> {
    let (root, grant) = (host.root(), host.grant());
    let (_, _, fields, module) = DOMAIN_WRITES
        .iter()
        .find(|(tool, _, _, _)| *tool == name)
        .ok_or("unknownTool")?;
    if let Some(module) = module {
        Modules::require(root, *module)?;
    }
    let optional: &[&str] = match name {
        "add_database_property" => &["options", "dryRun"],
        "add_database_option" => &["color", "group", "dryRun"],
        "create_database" => &["kind", "labels", "dryRun"],
        "create_database_view" => &["group", "dryRun"],
        "create_database_row" => &["values", "template", "description", "duplicate", "dryRun"],
        "update_workshop" => &["name", "tags"],
        "create_text_page" => &["parentNoteId", "formatId"],
        "create_database_relation" => &["maxItems", "dryRun"],
        "rename_database" | "rename_database_property" => &["dryRun"],
        "set_database_value" => &[
            "expectedRevision",
            "expectedValue",
            "operationId",
            "also",
            "onlyIf",
            "dryRun",
        ],
        "set_database_relation" | "delete_database_row" => &["dryRun"],
        _ => &[],
    };
    validate_fields(arguments, fields, optional)?;
    if fields.contains(&"value") && arguments.get("value").is_none() {
        return Err("invalidArguments".into());
    }
    for field in fields
        .iter()
        .copied()
        .filter(|&field| !matches!(field, "value" | "targetNoteIds"))
    {
        argument(arguments, field)?;
    }
    for field in [
        "name",
        "parentNoteId",
        "formatId",
        "group",
        "color",
        "template",
        "expectedRevision",
        "operationId",
    ] {
        if optional.contains(&field) && arguments.get(field).is_some() {
            argument(arguments, field)?;
        }
    }
    for (field, max) in [("options", vault_tools::MAX_ITEMS), ("tags", 32)] {
        let Some(options) = arguments.get(field) else {
            continue;
        };
        if !options.as_array().is_some_and(|items| {
            items.len() <= max
                && items.iter().all(|item| {
                    item.as_str()
                        .is_some_and(|name| !name.is_empty() && name.len() <= 1024)
                })
        }) {
            return Err("invalidArguments".into());
        }
    }
    // Lists of `{property, value}` cells; their shape is checked when the request is read.
    for field in ["values", "also", "onlyIf"] {
        if let Some(cells) = arguments.get(field) {
            if !cells
                .as_array()
                .is_some_and(|items| items.len() <= vault_tools::MAX_ITEMS)
            {
                return Err("invalidArguments".into());
            }
        }
    }
    let kind = match name {
        "create_database" => "createDatabase",
        "create_database_view" => "createDatabaseView",
        // The one request `amby db new` sends: values, a template and the title check.
        "create_database_row" => "createDatabaseRowWith",
        "delete_database_row" => "deleteDatabaseRow",
        "rename_database" => "renameDatabase",
        "rename_database_property" => "renameDatabaseProperty",
        "add_database_property" => "addDatabaseProperty",
        "add_database_option" => "addDatabaseOption",
        "set_database_value" => set_value_kind(arguments)?,
        "create_database_relation" => "createDatabaseRelation",
        "set_database_relation" => "setDatabaseRelation",
        "create_workshop" => "createWorkshop",
        "create_story" => "createStory",
        "update_workshop" => "updateWorkshop",
        "create_text_page" => "createTextPage",
        "create_workshop_section" => "createWorkshopSection",
        _ => return Err("unknownTool".into()),
    };
    let mut request = arguments.clone();
    let dry_run = request
        .as_object_mut()
        .and_then(|object| object.remove("dryRun"))
        .map_or(Ok(false), |value| value.as_bool().ok_or("invalidArguments"))?;
    // The request is tagged with `kind`, so the kind of database travels as `databaseKind`.
    if name == "create_database" {
        if let Some(database_kind) = request
            .as_object_mut()
            .and_then(|object| object.remove("kind"))
        {
            request["databaseKind"] = database_kind;
        }
    }
    // A row is made unique by default, as by `amby db new`; `duplicate` allows a repeated title.
    if name == "create_database_row" {
        if arguments
            .get("description")
            .is_some_and(|text| !text.is_string())
        {
            return Err("invalidArguments".into());
        }
        let duplicate = request
            .as_object_mut()
            .and_then(|object| object.remove("duplicate"))
            .map_or(Ok(false), |value| value.as_bool().ok_or("invalidArguments"))?;
        request["unique"] = (!duplicate).into();
    }
    request["kind"] = kind.into();
    let request = serde_json::from_value(request).map_err(|_| "invalidArguments")?;
    if dry_run {
        vault_tools::preview(root, grant, &request)
            .map_err(|code| Failure::explained(root, code.to_owned(), &request))
    } else {
        execute_explained(host, request)
    }
}

/// `set_database_value` is a plain value change, or, with `also` or `onlyIf`, the several-cell
/// change of `amby db set --also/--only-if`, which is always guarded by the value of its first cell
/// (the kinds have different fields, so a guard can never be dropped on the way).
fn set_value_kind(arguments: &Value) -> Result<&'static str, Failure> {
    if arguments.get("also").is_none() && arguments.get("onlyIf").is_none() {
        return Ok("setDatabaseValue");
    }
    if arguments.get("expectedValue").is_none()
        || arguments.get("expectedRevision").is_some()
        || arguments.get("operationId").is_some()
    {
        return Err("invalidArguments".into());
    }
    Ok("setDatabaseCells")
}

pub fn property_call(
    host: &dyn WriteHost,
    name: &str,
    arguments: &Value,
) -> Result<Value, Failure> {
    let (root, grant) = (host.root(), host.grant());
    let (_, _, fields) = PROPERTY_WRITES
        .iter()
        .find(|(tool, _, _)| *tool == name)
        .ok_or("unknownTool")?;
    let optional: &[&str] = match name {
        "set_property" => &["type"],
        "set_property_appearance" => &["type", "icon", "settings"],
        "delete_item" => &["dryRun"],
        _ => &[],
    };
    validate_fields(arguments, fields, optional)?;
    for field in fields.iter().filter(|field| **field != "value") {
        argument(arguments, field)?;
    }
    if name == "set_property" && arguments.get("value").is_none() {
        return Err("invalidArguments".into());
    }
    let mut request = arguments.clone();
    let dry_run = request
        .as_object_mut()
        .and_then(|object| object.remove("dryRun"))
        .map_or(Ok(false), |value| value.as_bool().ok_or("invalidArguments"))?;
    request["kind"] = match name {
        "set_property" => "setProperty",
        "set_property_appearance" => "setPropertyAppearance",
        "rename_property" => "renameProperty",
        "delete_property" => "deleteProperty",
        "delete_item" => "delete",
        _ => return Err("unknownTool".into()),
    }
    .into();
    let request: Mutation = serde_json::from_value(request).map_err(|_| "invalidArguments")?;
    if dry_run {
        vault_tools::preview(root, grant, &request).map_err(Failure::from)
    } else {
        execute_explained(host, request)
    }
}

/// A change applied to every note a filter finds (docs/cli.md, «Bulk edits»).
pub enum BulkOp {
    Set {
        name: String,
        value: Value,
        property_type: Option<String>,
    },
    Move {
        folder: String,
    },
}

/// The most notes one bulk edit may touch.
pub const BULK_LIMIT: usize = 200;

/// Applies `op` to each note `filter` finds, one by one; a failed note does not stop the
/// others. A preview reports the notes and the ones the grant excludes.
pub fn bulk(
    host: &dyn WriteHost,
    mut filter: crate::index::NoteFilter,
    op: &BulkOp,
    dry_run: bool,
) -> Result<Value, String> {
    let (root, grant) = (host.root(), host.grant());
    if filter.is_empty() {
        return Err("invalidArguments".into());
    }
    let scope = crate::index::read_only::visible_folder(root, grant)?;
    if let BulkOp::Move { folder } = op {
        if folder != "." {
            crate::index::read_only::visible_folder(root, folder)?;
        }
    }
    filter.limit = BULK_LIMIT + 1;
    let vault = crate::index::read_only::ReadVault::open(root)?;
    let found = vault.find(&filter)?;
    if found.len() > BULK_LIMIT {
        return Err("tooManyNotes".into());
    }
    let mut notes = Vec::new();
    let mut failed = 0;
    // One note has waited for the vault; the others would only wait as long again.
    let mut busy = false;
    for hit in found {
        let Ok(relative) = Path::new(&hit.note.path).strip_prefix(root) else {
            continue;
        };
        let path = crate::vault::scan::normalize_rel_path(relative);
        let outcome = if !Path::new(&hit.note.path).starts_with(&scope) {
            Err("outsideWriteScope".to_owned())
        } else if dry_run {
            Ok(())
        } else if busy {
            Err("vaultBusy".to_owned())
        } else {
            let request = match op {
                BulkOp::Set {
                    name,
                    value,
                    property_type,
                } => Mutation::SetProperty(vault_tools::properties::SetProperty {
                    path: path.clone(),
                    name: name.clone(),
                    value: value.clone(),
                    property_type: property_type.clone(),
                }),
                BulkOp::Move { folder } => Mutation::Move {
                    path: path.clone(),
                    folder: folder.clone(),
                },
            };
            host.execute(request).map(|_| ())
        };
        match outcome {
            Ok(()) => notes.push(json!({"path": path, "title": hit.note.title, "ok": true})),
            Err(error) => {
                failed += 1;
                busy |= error == "vaultBusy";
                notes.push(
                    json!({"path": path, "title": hit.note.title, "ok": false, "error": error}),
                );
            }
        }
    }
    // Nobody can tell whether these match the filter, so they are never skipped in silence.
    let folder = Path::new(&filter.folder);
    for path in vault.unreadable() {
        let file = root.join(path);
        if Path::new(path).starts_with(folder) && file.starts_with(&scope) {
            failed += 1;
            let title = file.file_stem().unwrap_or_default().to_string_lossy();
            notes.push(
                json!({"path": path, "title": title, "ok": false, "error": "unreadableNote"}),
            );
        }
    }
    Ok(json!({"notes": notes, "total": notes.len(), "failed": failed, "dryRun": dry_run}))
}

/// Copies a new attachment next to a note inside `scope`, and links it from the note
/// unless `link` is false. Runs locally: the file is new and the note edit is an ordinary
/// append, which an open desktop sees as an external change.
#[allow(clippy::too_many_arguments)]
pub fn attach(
    root: &Path,
    scope: &Path,
    note: &str,
    name: &str,
    source: vault_tools::attachments::Source<'_>,
    link: bool,
    ai: bool,
    patient: bool,
) -> Result<Value, &'static str> {
    let note = note.replace('\\', "/");
    let file = crate::index::read_only::visible_note(root, &note)?;
    if !file.starts_with(scope) {
        return Err("outsideWriteScope");
    }
    let imported = vault_tools::attachments::import(root, &file, name, source)?;
    if link {
        let markdown = vault_tools::attachments::link_markdown(&imported);
        edit::execute(
            root,
            Some(scope),
            crate::note_edit::EditKind::Append,
            &note,
            &markdown,
            false,
            ai,
            patient,
        )?;
    }
    let mut result = json!(imported);
    result["note"] = json!(note);
    result["linked"] = json!(link);
    Ok(result)
}

/// The plain text-write tools: (name, description, kind).
pub const TEXT_WRITES: [(&str, &str, EditKind); 3] = [
    (
        "new_note",
        "Create a Markdown note at a vault-relative path.",
        EditKind::New,
    ),
    (
        "append_note",
        "Append Markdown to an existing note at a vault-relative path.",
        EditKind::Append,
    ),
    (
        "write_note",
        "Replace a note body at a vault-relative path, retaining frontmatter.",
        EditKind::Write,
    ),
];

/// Schemas of [`TEXT_WRITES`]. The CLI's MCP server adds the database guard to `append_note`.
pub fn text_write_definitions() -> Vec<Value> {
    TEXT_WRITES
        .iter()
        .map(|(name, description, kind)| {
            json!({
                "name": name,
                "description": description,
                "inputSchema": {"type": "object", "properties": {"path": {"type": "string"}, "content": {"type": "string"}, "dryRun": {"type": "boolean"}}, "required": ["path", "content"]},
                "annotations": {"readOnlyHint": false, "openWorldHint": false, "destructiveHint": *kind == EditKind::Write}
            })
        })
        .collect()
}

fn flag(arguments: &Value, name: &str) -> Result<bool, &'static str> {
    arguments
        .get(name)
        .map_or(Ok(false), |value| value.as_bool().ok_or("invalidArguments"))
}

fn text<'a>(arguments: &'a Value, name: &str) -> Result<&'a str, &'static str> {
    arguments
        .get(name)
        .and_then(Value::as_str)
        .ok_or("invalidArguments")
}

/// The arguments of a plain text write: path, content and `dryRun`.
pub fn text_args(arguments: &Value) -> Result<(&str, &str, bool), &'static str> {
    let path = arguments
        .get("path")
        .and_then(Value::as_str)
        .filter(|path| !path.is_empty() && path.len() <= 1024)
        .ok_or("invalidArguments")?;
    let content = arguments
        .get("content")
        .and_then(Value::as_str)
        .ok_or("invalidArguments")?;
    Ok((path, content, flag(arguments, "dryRun")?))
}

/// The positions of `check` / `uncheck`: a non-empty list of whole numbers from 1.
fn positions(arguments: &Value, name: &str) -> Result<Vec<usize>, &'static str> {
    let Some(value) = arguments.get(name) else {
        return Ok(Vec::new());
    };
    let list = value
        .as_array()
        .filter(|list| !list.is_empty() && list.len() <= 100)
        .ok_or("invalidArguments")?;
    list.iter()
        .map(|item| {
            item.as_u64()
                .filter(|&position| position >= 1)
                .and_then(|position| usize::try_from(position).ok())
                .ok_or("invalidArguments")
        })
        .collect()
}

/// `edit_section`: exactly one of `append` and `replace`, or `check` and/or `uncheck`, as in
/// `amby section`.
fn edit_section(
    host: &dyn WriteHost,
    scope: &Path,
    arguments: &Value,
) -> Result<Value, &'static str> {
    let root = host.root();
    validate_fields(
        arguments,
        &["path", "heading"],
        &[
            "occurrence",
            "append",
            "replace",
            "check",
            "uncheck",
            "dryRun",
        ],
    )?;
    let occurrence = match arguments.get("occurrence") {
        None => None,
        Some(value) => Some(
            value
                .as_u64()
                .filter(|&number| (1..=1000).contains(&number))
                .and_then(|number| usize::try_from(number).ok())
                .ok_or("invalidArguments")?,
        ),
    };
    let (check, uncheck) = (
        positions(arguments, "check")?,
        positions(arguments, "uncheck")?,
    );
    let has_items = !check.is_empty() || !uncheck.is_empty();
    let append = arguments
        .get("append")
        .map(|_| text(arguments, "append"))
        .transpose()?;
    let replace = arguments
        .get("replace")
        .map(|_| text(arguments, "replace"))
        .transpose()?;
    let section = match (append, replace, has_items) {
        (Some(text), None, false) => SectionEdit::Append(text),
        (None, Some(text), false) => SectionEdit::Replace(text),
        (None, None, true) => SectionEdit::Items {
            check: &check,
            uncheck: &uncheck,
        },
        _ => return Err("invalidArguments"),
    };
    let edit = Edit::prepare_section(
        root,
        argument(arguments, "path")?,
        Some(scope),
        argument(arguments, "heading")?,
        occurrence,
        &section,
    )?;
    let result = edit::finish(&edit, root, Some(scope), flag(arguments, "dryRun")?, true)?;
    Ok(json!(result))
}

/// Every write tool of the shared set, run by its name. A request that is not one of them is
/// `unknownTool`; the caller decides first whether it may write at all.
pub fn call_write(host: &dyn WriteHost, name: &str, arguments: &Value) -> Result<Value, Failure> {
    let (root, grant) = (host.root(), host.grant());
    if STRUCTURAL.iter().any(|(tool, _, _)| *tool == name) {
        return structural_call(host, name, arguments).map_err(Failure::from);
    }
    if PROPERTY_WRITES.iter().any(|(tool, _, _)| *tool == name) {
        return property_call(host, name, arguments);
    }
    if DOMAIN_WRITES.iter().any(|(tool, _, _, _)| *tool == name) {
        return domain_write(host, name, arguments);
    }
    let scope = write_scope(host)?;
    let dry_run = || flag(arguments, "dryRun");
    let optional = |field: &str| match arguments.get(field) {
        None => Ok(None),
        Some(value) => value.as_str().map(Some).ok_or("invalidArguments"),
    };
    match name {
        "new_note" | "append_note" | "write_note" => {
            let kind = TEXT_WRITES
                .iter()
                .find(|(tool, _, _)| *tool == name)
                .map(|(_, _, kind)| *kind)
                .ok_or("unknownTool")?;
            let (path, content, dry_run) = text_args(arguments)?;
            let result = edit::execute(
                root,
                Some(&scope),
                kind,
                path,
                content,
                dry_run,
                true,
                host.patient(),
            )?;
            Ok(json!(result))
        }
        "edit_note" => {
            validate_fields(
                arguments,
                &["path", "oldText", "newText"],
                &["replaceAll", "dryRun"],
            )?;
            let (edit, count) = Edit::prepare_replace(
                root,
                argument(arguments, "path")?,
                Some(&scope),
                text(arguments, "oldText")?,
                text(arguments, "newText")?,
                flag(arguments, "replaceAll")?,
            )?;
            let result = edit::finish(&edit, root, Some(&scope), dry_run()?, true)?;
            let mut value = json!(result);
            value["replacements"] = json!(count);
            Ok(value)
        }
        "edit_section" => Ok(edit_section(host, &scope, arguments)?),
        "restore_version" => {
            validate_fields(arguments, &["id"], &["dryRun"])?;
            Ok(crate::note_versions::restore(
                root,
                &scope,
                argument(arguments, "id")?,
                dry_run()?,
            )?)
        }
        "recover_operations" => {
            validate_fields(arguments, &[], &[])?;
            // A journal may name items anywhere in the vault: a folder grant is not enough.
            if !grant.is_empty() {
                return Err("outsideWriteScope".into());
            }
            let recovered = host.recover()?;
            Ok(json!({ "recovered": recovered }))
        }
        "new_note_from_template" => {
            validate_fields(arguments, &["path", "template"], &["dryRun"])?;
            let result = daily::new_from_template(
                root,
                Some(&scope),
                argument(arguments, "path")?,
                argument(arguments, "template")?,
                dry_run()?,
                true,
                host.patient(),
            )?;
            Ok(json!(result))
        }
        "daily_note" => {
            validate_fields(
                arguments,
                &[],
                &["date", "folder", "template", "append", "dryRun"],
            )?;
            let moment = match optional("date")? {
                Some(date) => daily::Moment::on(date).ok_or("invalidArguments")?,
                None => daily::Moment::now(),
            };
            let request = daily::Daily {
                moment,
                folder: optional("folder")?,
                template: optional("template")?,
                append: optional("append")?,
                dry_run: dry_run()?,
            };
            Ok(daily::daily(
                root,
                Some(&scope),
                request,
                true,
                host.patient(),
            )?)
        }
        "add_attachment" => {
            validate_fields(arguments, &["path", "name", "data"], &["link"])?;
            let data = arguments
                .get("data")
                .and_then(Value::as_str)
                .ok_or("invalidArguments")?;
            if data.len() > 36 * 1024 * 1024 {
                return Err("attachmentTooLarge".into());
            }
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(data.trim())
                .map_err(|_| "invalidArguments")?;
            let link = arguments
                .get("link")
                .map_or(Ok(true), |link| link.as_bool().ok_or("invalidArguments"))?;
            Ok(attach(
                root,
                &scope,
                argument(arguments, "path")?,
                argument(arguments, "name")?,
                Source::Bytes(&bytes),
                link,
                true,
                host.patient(),
            )?)
        }
        "reorder_properties" => {
            validate_fields(arguments, &["path", "names"], &[])?;
            let names: Vec<String> = serde_json::from_value(arguments["names"].clone())
                .map_err(|_| "invalidArguments")?;
            Ok(host.execute(Mutation::ReorderProperties {
                path: argument(arguments, "path")?.to_owned(),
                names,
            })?)
        }
        "bulk_set_property" | "bulk_move" => {
            let (required, optional): (&[&str], &[&str]) = if name == "bulk_move" {
                (&["filter", "folder"], &["dryRun"])
            } else {
                (&["filter", "name", "value"], &["type", "dryRun"])
            };
            validate_fields(arguments, required, optional)?;
            let filter = arguments
                .get("filter")
                .filter(|f| f.is_object())
                .ok_or("invalidArguments")?;
            if filter.get("limit").is_some() {
                return Err("invalidArguments".into());
            }
            let filter = crate::ai_tools::filter_from(filter, root)?;
            let op = if name == "bulk_move" {
                BulkOp::Move {
                    folder: argument(arguments, "folder")?
                        .replace('\\', "/")
                        .trim_matches('/')
                        .to_owned(),
                }
            } else {
                BulkOp::Set {
                    name: argument(arguments, "name")?.to_owned(),
                    value: arguments.get("value").cloned().ok_or("invalidArguments")?,
                    property_type: arguments
                        .get("type")
                        .map(|_| argument(arguments, "type").map(str::to_owned))
                        .transpose()?,
                }
            };
            Ok(bulk(host, filter, &op, dry_run()?)?)
        }
        _ => Err("unknownTool".into()),
    }
}

/// Whether `name` is one of the shared write tools ([`call_write`] runs it).
pub fn is_write_tool(name: &str) -> bool {
    STRUCTURAL.iter().any(|(tool, _, _)| *tool == name)
        || PROPERTY_WRITES.iter().any(|(tool, _, _)| *tool == name)
        || DOMAIN_WRITES.iter().any(|(tool, _, _, _)| *tool == name)
        || TEXT_WRITES.iter().any(|(tool, _, _)| *tool == name)
        || matches!(
            name,
            "edit_note"
                | "edit_section"
                | "restore_version"
                | "recover_operations"
                | "new_note_from_template"
                | "daily_note"
                | "add_attachment"
                | "reorder_properties"
                | "bulk_set_property"
                | "bulk_move"
        )
}
