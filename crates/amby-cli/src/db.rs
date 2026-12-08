//! `amby db`: any database by names (docs/cli.md, "Databases"). This file parses the command line
//! and prints; the lookup of databases, rows, properties, options and templates, and every check
//! of a value, are in `amby_core::vault_tools`, the same ones the MCP tools use.

use std::fs;
use std::io::Read;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use amby_core::index::read_only::ReadVault;
use amby_core::note_edit::EditKind;
use amby_core::vault_tools::database_guide;
use amby_core::vault_tools::database_query::{self, Query};
use amby_core::vault_tools::modules::{Module, Modules};
use amby_core::vault_tools::{self, database, database_values, Mutation};
use serde_json::{json, Map, Value};

use crate::args::{Command, Db, Options};
use crate::edit;
use crate::mcp_tools::{self, Failure};
use crate::terminal_field::stdout_field;
use crate::{known_code, Error, Output};

/// The rows `db rows` lists when `--limit` is not given.
const DEFAULT_LIMIT: usize = 50;

fn failed(failure: Failure) -> Error {
    let (code, detail) = failure.into_parts();
    Error {
        detail,
        ..Error::from(known_code(&code))
    }
}

/// A refusal of `request`, with what the vault leaves to choose from.
fn refused(root: &Path, code: &str, request: &Mutation) -> Error {
    failed(Failure::explained(root, code.to_owned(), request))
}

fn invalid_assignment(argument: &str) -> Error {
    let mut detail = Map::new();
    detail.insert("argument".into(), json!(argument));
    Error {
        detail,
        ..Error::from("invalidAssignment")
    }
}

/// A cell as the command line gives it: nothing is an empty cell, one value is a value and
/// several are a list.
fn cell(values: &[String]) -> Value {
    match values {
        [] => Value::Null,
        [one] => Value::String(one.clone()),
        many => json!(many),
    }
}

/// Splits `NAME=VALUE` at the first `=`; the value after it may hold any `=`. A name with an `=`
/// is given by its ID. `NAME=` is an empty cell.
fn assignment(text: &str) -> Result<(&str, Value), Error> {
    let (name, value) = text
        .split_once('=')
        .ok_or_else(|| invalid_assignment(text))?;
    if name.trim().is_empty() {
        return Err(invalid_assignment(text));
    }
    Ok((name, nothing_is_empty(value)))
}

fn nothing_is_empty(value: &str) -> Value {
    if value.is_empty() {
        Value::Null
    } else {
        json!(value)
    }
}

/// `NAME=VALUE` or `NAME!=VALUE`, split at the first `=`.
fn condition(text: &str) -> Result<Value, Error> {
    let (name, value) = text
        .split_once('=')
        .ok_or_else(|| invalid_assignment(text))?;
    let (name, operator) = match name.strip_suffix('!') {
        Some(name) => (name, "notEquals"),
        None => (name, "equals"),
    };
    if name.trim().is_empty() {
        return Err(invalid_assignment(text));
    }
    Ok(json!({"property": name, "operator": operator, "value": nothing_is_empty(value)}))
}

/// `NAME` or `NAME:desc` (`:asc` is the default).
fn order(text: &str) -> Result<Value, Error> {
    let lower = text.to_ascii_lowercase();
    let (name, direction) = if lower.ends_with(":desc") {
        (&text[..text.len() - 5], "desc")
    } else if lower.ends_with(":asc") {
        (&text[..text.len() - 4], "asc")
    } else {
        (text, "asc")
    };
    if name.trim().is_empty() {
        return Err(invalid_assignment(text));
    }
    Ok(json!({"property": name, "direction": direction}))
}

fn plain(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(text) => text.clone(),
        Value::Array(items) => items.iter().map(plain).collect::<Vec<_>>().join(", "),
        other => other.to_string(),
    }
}

/// One line: handle, title, then `NAME=value` for each filled cell, tab-separated and escaped.
fn line(handle: &str, title: &str, values: Option<&Map<String, Value>>) -> String {
    let mut fields = vec![handle.to_owned(), title.to_owned()];
    for (name, value) in values.into_iter().flatten() {
        fields.push(format!("{name}={}", plain(value)));
    }
    let fields: Vec<_> = fields.iter().map(|field| stdout_field(field)).collect();
    format!("{}\n", fields.join("\t"))
}

fn read_failed(root: &Path, code: &'static str, input: &str, query: &Query) -> Error {
    Error {
        detail: database_query::explain(root, code, input, query),
        ..Error::from(known_code(code))
    }
}

fn list(root: &Path, ru: bool) -> Result<Output, Error> {
    let data = database::list(root)?;
    let mut text = String::new();
    for found in data["databases"].as_array().into_iter().flatten() {
        text.push_str(&format!(
            "{}\t{}\t{}\n",
            stdout_field(found["name"].as_str().unwrap_or_default()),
            stdout_field(found["path"].as_str().unwrap_or_default()),
            found["databaseId"].as_str().unwrap_or_default()
        ));
    }
    if data["truncated"] == true {
        let (shown, total) = (
            data["databases"].as_array().map_or(0, Vec::len),
            data["total"].clone(),
        );
        text.push_str(&if ru {
            format!("# Показано баз данных: {shown} из {total}. Остальные называйте по папке (./Папка) или по ID.\n")
        } else {
            format!("# {shown} of {total} databases listed. Name the others by folder (./Folder) or ID.\n")
        });
    }
    Ok(Output::new(data, text))
}

fn show(root: &Path, name: &str) -> Result<Output, Error> {
    let data =
        database::read(root, name).map_err(|code| read_failed(root, code, name, &Query::all(1)))?;
    let mut text = format!(
        "{}\t{}{}\n",
        stdout_field(data["database"]["name"].as_str().unwrap_or_default()),
        stdout_field(data["database"]["path"].as_str().unwrap_or_default()),
        if data["locked"] == true {
            "\tlocked"
        } else {
            ""
        }
    );
    for property in data["properties"].as_array().into_iter().flatten() {
        let options: Vec<_> = property["config"]["options"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|option| option["name"].as_str())
            .collect();
        let mut fields = vec![
            property["name"].as_str().unwrap_or_default().to_owned(),
            property["type"].as_str().unwrap_or_default().to_owned(),
        ];
        if !options.is_empty() {
            fields.push(options.join(", "));
        }
        let fields: Vec<_> = fields.iter().map(|field| stdout_field(field)).collect();
        text.push_str(&format!("{}\n", fields.join("\t")));
    }
    Ok(Output::new(data, text))
}

/// The instructions for an agent, the text the desktop copies too.
fn guide(root: &Path, name: &str) -> Result<Output, Error> {
    let guide = database_guide::read(root, name)
        .map_err(|code| read_failed(root, code, name, &Query::all(1)))?;
    let data = serde_json::to_value(&guide).map_err(|_| "invalidArguments")?;
    Ok(Output::new(data, guide.text))
}

/// `NAME=VALUE` entries as the values of a request; `NAME=` is an empty cell.
fn named_values(entries: &[String]) -> Result<Vec<Value>, Error> {
    entries
        .iter()
        .map(|text| assignment(text).map(|(name, value)| json!({"property": name, "value": value})))
        .collect()
}

/// The guards of `--only-if` as pairs the core checks.
fn guards(entries: &[String]) -> Result<Vec<(String, Value)>, Error> {
    entries
        .iter()
        .map(|text| assignment(text).map(|(name, value)| (name.to_owned(), value)))
        .collect()
}

/// The note a row is, named as `db set` names it; the refusals and their candidates are those of `set`.
fn row_note(root: &Path, database: &str, row: &str) -> Result<database_values::RowNote, Error> {
    database_values::row_note(root, database, row).map_err(|code| {
        match set_request(database, row, "", &Value::Null, None) {
            Ok(request) => refused(root, code, &Mutation::SetDatabaseValue(request)),
            Err(error) => error,
        }
    })
}

/// Read the note of a row for `db cat` or `db view`. The row is resolved to its path once; the CLI reads that
/// path, and the note it finds must carry the ID the row has.
fn cat(root: &Path, database: &str, row: &str, options: &Options) -> Result<Output, Error> {
    let note = row_note(root, database, row)?;
    let vault = ReadVault::open(root)?;
    let output = crate::run_read(Command::Cat(note.path), &vault, options)?;
    if output.data["note"]["id"] != note.note_id.as_str() {
        return Err(Error::from("notFound"));
    }
    Ok(output)
}

/// `amby append` on the note of a row: the existing append, on the path and with the ID of the
/// resolved row, so it can never write into another note.
fn append(root: &Path, database: &str, row: &str, options: &Options) -> Result<Output, Error> {
    let only_if = guards(&options.only_if)?;
    // The row is looked up first, so a wrong database or row is named before the input is read.
    row_note(root, database, row)?;
    let content = edit::read_input(options.file.as_deref())?;
    let result = append_to_row(
        root,
        None,
        (database, row),
        &only_if,
        (&content, options.dry_run, false),
    )
    .map_err(failed)?;
    let text = result
        .diff
        .clone()
        .unwrap_or_else(|| format!("{}\n", stdout_field(&result.path)));
    Ok(Output::new(json!(result), text))
}

/// Appends `content` to the note of a row of a database, checking that every cell of `only_if`
/// holds its value in the very text the append is committed against. The one implementation of
/// `amby db append` and of `append_note` with `database` and `onlyIf`; `scope` is the folder the
/// caller may write in (the whole vault when `None`), and the last argument is the text, whether
/// to only preview it and whether an AI client asks. A refusal carries what it leaves to see.
pub fn append_to_row(
    root: &Path,
    scope: Option<&Path>,
    (database, row): (&str, &str),
    only_if: &[(String, Value)],
    (content, dry_run, ai): (&str, bool, bool),
) -> Result<edit::EditResult, Failure> {
    let database_values::RowNote {
        note_id: id, path, ..
    } = database_values::row_note(root, database, row).map_err(|code| {
        match set_request(database, row, "", &Value::Null, None) {
            Ok(request) => {
                Failure::explained(root, code.to_owned(), &Mutation::SetDatabaseValue(request))
            }
            Err(_) => Failure::from(code),
        }
    })?;
    let check = |text: &str| -> Result<(), &'static str> {
        database_values::guard_row(root, database, text, only_if).map_err(|refusal| refusal.code)
    };
    edit::execute_for(
        root,
        scope,
        EditKind::Append,
        &path,
        content,
        dry_run,
        ai,
        Some(&id),
        (!only_if.is_empty()).then_some(&check),
    )
    .map_err(|code| {
        // What the refusal leaves to see: the cell and what it holds, read again.
        let detail = fs::read_to_string(root.join(&path))
            .ok()
            .and_then(|text| database_values::guard_row(root, database, &text, only_if).err())
            .filter(|refusal| refusal.code == code)
            .map(|refusal| refusal.detail)
            .unwrap_or_default();
        Failure::with_detail(code.to_owned(), detail)
    })
}

fn rows(root: &Path, name: &str, options: &Options, ru: bool) -> Result<Output, Error> {
    let conditions = options
        .conditions
        .iter()
        .map(|text| condition(text))
        .collect::<Result<Vec<_>, _>>()?;
    let sorts = options
        .sorts
        .iter()
        .map(|text| order(text))
        .collect::<Result<Vec<_>, _>>()?;
    let limit = options.limit.unwrap_or(DEFAULT_LIMIT);
    let arguments = json!({"where": conditions, "sort": sorts});
    let query = || Query::all(1).with_arguments(&arguments);
    let again = query()?;
    let page = database_query::run_pages(root, name, query()?, limit)
        .map_err(|code| read_failed(root, code, name, &again))?;
    let mut text = String::new();
    let rows = page["rows"].as_array().map_or(&[][..], Vec::as_slice);
    for row in rows {
        text.push_str(&line(
            row["handle"].as_str().unwrap_or_default(),
            row["title"].as_str().unwrap_or_default(),
            row["display"].as_object(),
        ));
    }
    if page["truncated"] == true {
        let (shown, total) = (rows.len(), page["totalCount"].clone());
        text.push_str(&if ru {
            format!("# Показано строк: {shown} из {total}. Добавьте --limit N (до 1000) или --where, чтобы увидеть остальные.\n")
        } else {
            format!("# {shown} of {total} rows shown. Add --limit N (up to 1000) or --where to see the rest.\n")
        });
    }
    Ok(Output::new(page, text))
}

fn create(root: &Path, database: &str, title: &str, options: &Options) -> Result<Output, Error> {
    let values = options
        .sets
        .iter()
        .map(|text| assignment(text).map(|(name, value)| json!({"property": name, "value": value})))
        .collect::<Result<Vec<_>, _>>()?;
    let mut request = json!({
        "kind": "createDatabaseRowWith", "databaseId": database, "title": title,
        "values": values, "unique": !options.duplicate
    });
    if let Some(template) = &options.template {
        request["template"] = json!(template);
    }
    if let Some(path) = options.file.as_deref() {
        request["description"] = json!(edit::read_input(Some(path))?);
    }
    let request: Mutation = serde_json::from_value(request).map_err(|_| "invalidArguments")?;
    let data = if options.dry_run {
        vault_tools::preview(root, "", &request).map_err(|code| refused(root, code, &request))?
    } else {
        mcp_tools::execute_explained(root, "", request).map_err(failed)?
    };
    let mut text = line(
        data["handle"].as_str().unwrap_or("-"),
        data["title"].as_str().unwrap_or_default(),
        data["values"].as_object(),
    );
    if let Some(description) = data["description"].as_str() {
        text.push('\n');
        for line in description.lines() {
            text.push_str(&stdout_field(line));
            text.push('\n');
        }
    }
    Ok(Output::new(data, text))
}

fn set_request(
    database: &str,
    row: &str,
    property: &str,
    value: &Value,
    guard: Option<&Value>,
) -> Result<vault_tools::SetDatabaseValue, Error> {
    let mut request = json!({
        "databaseId": database, "noteId": row, "propertyId": property, "value": value
    });
    if let Some(guard) = guard {
        request["expectedValue"] = guard.clone();
    }
    Ok(serde_json::from_value(request).map_err(|_| "invalidArguments")?)
}

fn set(
    root: &Path,
    (database, row, name): (&str, &str, &str),
    values: &[String],
    options: &Options,
) -> Result<Output, Error> {
    let value = match options.file.as_deref() {
        Some(path) => set_file_value(path)?,
        None => cell(values),
    };
    // Read the cell, and refuse whatever is wrong with the row, the property and the value.
    let first = set_request(database, row, name, &value, None)?;
    let peeked = match database_values::peek_value(root, "", &first, options.expected.is_empty()) {
        Ok(peeked) => peeked,
        Err(code) => return Err(refused(root, code, &Mutation::SetDatabaseValue(first))),
    };
    // The write is guarded by what `--if` says, or else by the value that was just read.
    let guard = if options.expected.is_empty() {
        peeked["from"].clone()
    } else {
        cell(&options.expected)
    };
    let id = |key: &str| peeked[key].as_str().unwrap_or_default().to_owned();
    let also = named_values(&options.also)?;
    let only_if = named_values(&options.only_if)?;
    let request = if also.is_empty() && only_if.is_empty() {
        Mutation::SetDatabaseValue(set_request(
            &id("databaseId"),
            &id("noteId"),
            &id("propertyId"),
            &value,
            Some(&guard),
        )?)
    } else {
        // More cells, or guards on other cells: a kind of its own, which a desktop that does not
        // know the guards cannot read, so it can never write without them.
        serde_json::from_value(json!({
            "kind": "setDatabaseCells", "databaseId": id("databaseId"), "noteId": id("noteId"),
            "propertyId": id("propertyId"), "value": value, "expectedValue": guard,
            "also": also, "onlyIf": only_if
        }))
        .map_err(|_| "invalidArguments")?
    };
    let mut data = peeked;
    if options.dry_run {
        if options.file.is_some() {
            mcp_tools::encode_mutation(&request)?;
        }
        data = vault_tools::preview(root, "", &request)
            .map_err(|code| refused(root, code, &request))?;
    } else {
        let result = mcp_tools::execute_explained(root, "", request).map_err(failed)?;
        data["dryRun"] = json!(false);
        data["revisions"] = result["revisions"].clone();
        if result.get("cells").is_some() {
            data["cells"] = result["cells"].clone();
        }
    }
    let mut cells = Map::new();
    match data["cells"].as_array() {
        Some(written) => {
            for cell in written {
                cells.insert(
                    cell["property"].as_str().unwrap_or_default().to_owned(),
                    cell["to"].clone(),
                );
            }
        }
        None => {
            cells.insert(
                data["property"].as_str().unwrap_or(name).to_owned(),
                data["to"].clone(),
            );
        }
    }
    let text = line(
        data["handle"].as_str().unwrap_or("-"),
        data["title"].as_str().unwrap_or_default(),
        Some(&cells),
    );
    Ok(Output::new(data, text))
}

fn set_file_value(path: &Path) -> Result<Value, Error> {
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|file| {
            file.take(mcp_tools::MAX_MUTATION_BYTES as u64 + 1)
                .read_to_end(&mut bytes)
        })
        .map_err(|_| "unavailable")?;
    if bytes.len() > mcp_tools::MAX_MUTATION_BYTES {
        return Err("operationTooLarge".into());
    }
    let text = String::from_utf8(bytes).map_err(|_| "invalidEncoding")?;
    Ok(match text.strip_prefix('\u{feff}') {
        Some(text) => Value::String(text.to_owned()),
        None => Value::String(text),
    })
}

fn delete(
    root: &Path,
    database: &str,
    row: &str,
    options: &Options,
    ru: bool,
) -> Result<Output, Error> {
    let note = row_note(root, database, row)?;
    let request = Mutation::DeleteDatabaseRow {
        database_id: note.database_id,
        note_id: note.note_id,
    };
    let mut data = if options.dry_run {
        vault_tools::preview(root, "", &request).map_err(|code| refused(root, code, &request))?
    } else {
        mcp_tools::execute_explained(root, "", request).map_err(|failure| {
            let mut error = failed(failure);
            if matches!(error.code, "invalidArguments" | "desktopProtocolVersion") {
                error.detail.insert("olderDesktop".into(), json!(true));
                let hint = if ru {
                    "Открытый Amby, возможно, старше этой команды. Обновите или перезапустите его."
                } else {
                    "The open Amby may be older than this command. Update or restart it."
                };
                error.detail.insert("hint".into(), json!(hint));
            }
            error
        })?
    };
    data["dryRun"] = json!(options.dry_run);
    let description = match (options.dry_run, ru) {
        (true, false) => "Would move to the system trash",
        (false, false) => "Moved to the system trash",
        (true, true) => "Будет перемещено в системную корзину",
        (false, true) => "Перемещено в системную корзину",
    };
    let path = stdout_field(data["path"].as_str().unwrap_or(&note.path));
    let mut text = format!("{description}: {path}\n");
    for path in data["affectedPaths"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        text.push_str(&format!("  {}\n", stdout_field(path)));
    }
    Ok(Output::new(data, text))
}

/// A database in a folder: empty, or a ready kind.
fn create_database(
    root: &Path,
    parent: &str,
    name: &str,
    options: &Options,
    ru: bool,
) -> Result<Output, Error> {
    let mut request = json!({"kind": "createDatabase", "parent": parent, "name": name});
    if options.kind.as_deref() == Some("task-board") {
        request["databaseKind"] = json!("taskBoard");
        if ru {
            request["labels"] = Value::Object(
                crate::RUSSIAN_TASK_BOARD_LABELS
                    .into_iter()
                    .map(|(key, label)| (key.to_owned(), json!(label)))
                    .collect(),
            );
        }
    }
    let request: Mutation = serde_json::from_value(request).map_err(|_| "invalidArguments")?;
    let data = if options.dry_run {
        vault_tools::preview(root, "", &request).map_err(|code| refused(root, code, &request))?
    } else {
        mcp_tools::execute_explained(root, "", request).map_err(failed)?
    };
    let text = format!(
        "{}\t{}\t{}\n",
        stdout_field(data["name"].as_str().unwrap_or_default()),
        stdout_field(data["path"].as_str().unwrap_or_default()),
        data["databaseId"].as_str().unwrap_or("-")
    );
    Ok(Output::new(data, text))
}

/// A view of a database, grouped when `--group` names a Select or Status property.
fn add_view(root: &Path, database: &str, name: &str, options: &Options) -> Result<Output, Error> {
    let request = |revision: &str| -> Result<Mutation, Error> {
        let mut request = json!({
            "kind": "createDatabaseView", "databaseId": database, "name": name,
            "layout": options.layout.as_deref().unwrap_or("table"), "expectedRevision": revision
        });
        if let Some(group) = &options.group {
            request["group"] = json!(group);
        }
        Ok(serde_json::from_value(request).map_err(|_| "invalidArguments")?)
    };
    // The database as it is now: a change in between is refused, not overwritten.
    let skeleton = request("")?;
    let revision = database::read(root, database).map_err(|code| refused(root, code, &skeleton))?
        ["database"]["revision"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    let request = request(&revision)?;
    let data = if options.dry_run {
        vault_tools::preview(root, "", &request).map_err(|code| refused(root, code, &request))?
    } else {
        mcp_tools::execute_explained(root, "", request).map_err(failed)?
    };
    let text = format!(
        "{}\t{}\t{}\n",
        stdout_field(data["name"].as_str().unwrap_or_default()),
        data["layout"].as_str().unwrap_or_default(),
        data["viewId"].as_str().unwrap_or("-")
    );
    Ok(Output::new(data, text))
}

/// The type of a new field as the command line spells it (`multi-select`, `multiselect`, …).
fn field_type(text: &str, ru: bool) -> Result<&'static str, Error> {
    let compact: String = text
        .chars()
        .filter(|ch| !matches!(ch, '-' | '_' | ' '))
        .collect::<String>()
        .to_lowercase();
    Ok(match compact.as_str() {
        "text" => "text",
        "number" => "number",
        "checkbox" => "checkbox",
        "date" => "date",
        "url" => "url",
        "select" => "select",
        "multiselect" => "multiSelect",
        "status" => "status",
        _ => {
            let hint = if ru {
                "Типы: text, number, checkbox, date, url, select, multi-select, status."
            } else {
                "Types: text, number, checkbox, date, url, select, multi-select, status."
            };
            return Err(with_hint("unsupportedProperty", hint));
        }
    })
}

fn with_hint(code: &'static str, hint: &str) -> Error {
    let mut error = Error::from(code);
    error.detail.insert("hint".into(), json!(hint));
    error
}

/// The ID and the manifest revision of a database named by the command line; the schema change is
/// checked against that revision, so a change in between is refused, not overwritten.
fn schema_target(root: &Path, database: &str) -> Result<(String, String), Error> {
    let data = database::read(root, database)
        .map_err(|code| read_failed(root, code, database, &Query::all(1)))?;
    let text = |key: &str| {
        data["database"][key]
            .as_str()
            .unwrap_or_default()
            .to_owned()
    };
    Ok((text("databaseId"), text("revision")))
}

fn run_schema(root: &Path, request: &Mutation, options: &Options) -> Result<Value, Error> {
    if options.dry_run {
        vault_tools::preview(root, "", request).map_err(|code| refused(root, code, request))
    } else {
        mcp_tools::execute_explained(root, "", copy_of(request)?).map_err(failed)
    }
}

fn copy_of(request: &Mutation) -> Result<Mutation, Error> {
    serde_json::to_value(request)
        .and_then(serde_json::from_value)
        .map_err(|_| Error::from("invalidArguments"))
}

fn field_add(
    root: &Path,
    database: &str,
    name: &str,
    options: &Options,
    ru: bool,
) -> Result<Output, Error> {
    let kind = field_type(options.property_type.as_deref().unwrap_or_default(), ru)?;
    if !options.choices.is_empty() && !matches!(kind, "select" | "multiSelect" | "status") {
        let hint = if ru {
            "--option подходит только для select, multi-select и status."
        } else {
            "--option applies only to select, multi-select and status fields."
        };
        return Err(with_hint("unsupportedProperty", hint));
    }
    let (id, revision) = schema_target(root, database)?;
    let request: Mutation = serde_json::from_value(json!({
        "kind": "addDatabaseProperty", "databaseId": id, "name": name, "propertyType": kind,
        "expectedRevision": revision, "options": options.choices
    }))
    .map_err(|_| "invalidArguments")?;
    let data = run_schema(root, &request, options)?;
    let text = format!(
        "{}\t{}\t{}\n",
        stdout_field(data["name"].as_str().unwrap_or_default()),
        data["propertyType"].as_str().unwrap_or_default(),
        data["propertyId"].as_str().unwrap_or("-")
    );
    Ok(Output::new(data, text))
}

/// A database's title: `rename_database`, with the revision read now.
fn rename(root: &Path, database: &str, name: &str, options: &Options) -> Result<Output, Error> {
    let (id, revision) = schema_target(root, database)?;
    let request: Mutation = serde_json::from_value(json!({
        "kind": "renameDatabase", "databaseId": id, "name": name, "expectedRevision": revision
    }))
    .map_err(|_| "invalidArguments")?;
    let data = run_schema(root, &request, options)?;
    let text = format!(
        "{}\t{}\t{}\n",
        stdout_field(data["name"].as_str().unwrap_or_default()),
        stdout_field(data["path"].as_str().unwrap_or_default()),
        data["databaseId"].as_str().unwrap_or("-")
    );
    Ok(Output::new(data, text))
}

/// A field's label: `rename_database_property`, with the revision read now.
fn field_rename(
    root: &Path,
    (database, property, name): (&str, &str, &str),
    options: &Options,
) -> Result<Output, Error> {
    let (id, revision) = schema_target(root, database)?;
    let request: Mutation = serde_json::from_value(json!({
        "kind": "renameDatabaseProperty", "databaseId": id, "propertyId": property,
        "name": name, "expectedRevision": revision
    }))
    .map_err(|_| "invalidArguments")?;
    let data = run_schema(root, &request, options).map_err(|mut error| {
        if error.code == "propertyNotFound" {
            if let Ok(all) = database::read(root, database) {
                let names: Vec<_> = all["properties"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|property| property["name"].as_str())
                    .collect();
                error.detail.insert("properties".into(), json!(names));
            }
        }
        error
    })?;
    let text = format!(
        "{}\t{}\n",
        stdout_field(data["name"].as_str().unwrap_or_default()),
        data["propertyId"].as_str().unwrap_or("-")
    );
    Ok(Output::new(data, text))
}

/// A reciprocal relation: `create_database_relation`, with both revisions read now.
fn relation_add(
    root: &Path,
    (database, target, name, inverse): (&str, &str, &str, &str),
    options: &Options,
) -> Result<Output, Error> {
    let (id, revision) = schema_target(root, database)?;
    let (target_id, target_revision) = schema_target(root, target)?;
    let mut request = json!({
        "kind": "createDatabaseRelation", "databaseId": id, "targetDatabaseId": target_id,
        "name": name, "inverseName": inverse, "expectedRevision": revision,
        "expectedTargetRevision": target_revision, "operationId": operation_id()
    });
    if options.single {
        request["maxItems"] = json!(1);
    }
    let request: Mutation = serde_json::from_value(request).map_err(|_| "invalidArguments")?;
    let data = run_schema(root, &request, options)?;
    let text = format!(
        "{}\t{}\t{}\n",
        stdout_field(name),
        data["propertyId"].as_str().unwrap_or("-"),
        data["inversePropertyId"].as_str().unwrap_or("-")
    );
    Ok(Output::new(data, text))
}

fn option_add(
    root: &Path,
    (database, property, name): (&str, &str, &str),
    options: &Options,
) -> Result<Output, Error> {
    let (id, revision) = schema_target(root, database)?;
    let mut request = json!({
        "kind": "addDatabaseOption", "databaseId": id, "propertyId": property, "name": name,
        "expectedRevision": revision
    });
    if let Some(color) = &options.color {
        request["color"] = json!(color);
    }
    if let Some(group) = &options.group {
        request["group"] = json!(group);
    }
    let request: Mutation = serde_json::from_value(request).map_err(|_| "invalidArguments")?;
    let mut data = run_schema(root, &request, options).map_err(|mut error| {
        if error.code == "propertyNotFound" {
            if let Ok(all) = database::read(root, database) {
                let names: Vec<_> = all["properties"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|property| property["name"].as_str())
                    .collect();
                error.detail.insert("properties".into(), json!(names));
            }
        }
        error
    })?;
    data["property"] = json!(property);
    let option = &data["option"];
    let text = format!(
        "{}\t{}\t{}\n",
        stdout_field(property),
        stdout_field(option["name"].as_str().unwrap_or_default()),
        option["color"].as_str().unwrap_or_default()
    );
    Ok(Output::new(data, text))
}

/// An operation ID that differs between commands.
fn operation_id() -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_nanos());
    format!("cli-{}-{now}", std::process::id())
}

fn link(
    root: &Path,
    (database, row, name): (&str, &str, &str),
    targets: &[String],
    options: &Options,
) -> Result<Output, Error> {
    let request = |revision: &str| -> Result<Mutation, Error> {
        Ok(Mutation::SetDatabaseRelation(
            serde_json::from_value(json!({
                "databaseId": database, "noteId": row, "propertyId": name,
                "targetNoteIds": targets, "expectedRevision": revision,
                "operationId": operation_id()
            }))
            .map_err(|_| "invalidArguments")?,
        ))
    };
    // The row is replaced as it is now: a change in between is refused, not overwritten.
    let skeleton = request("")?;
    let revision = database_values::row_revision(root, database, row)
        .map_err(|code| refused(root, code, &skeleton))?;
    let request = request(&revision)?;
    let data = if options.dry_run {
        vault_tools::preview(root, "", &request).map_err(|code| refused(root, code, &request))?
    } else {
        mcp_tools::execute_explained(root, "", request).map_err(failed)?
    };
    let mut cells = Map::new();
    let titles: Vec<_> = data["targets"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|target| target["title"].as_str())
        .collect();
    cells.insert(
        data["property"].as_str().unwrap_or(name).to_owned(),
        json!(titles),
    );
    let text = line(
        data["row"]["handle"].as_str().unwrap_or("-"),
        data["row"]["title"].as_str().unwrap_or_default(),
        Some(&cells),
    );
    Ok(Output::new(data, text))
}

pub fn run(root: &Path, command: Db, options: &Options, ru: bool) -> Result<Output, Error> {
    dispatch(root, command, options, ru).map_err(|mut error| {
        // The one message of `notFound` serves every command; here it says where to look.
        if error.code == "notFound" {
            let hint = if ru {
                "Базы данных: amby db list. Строки: amby db rows БАЗА."
            } else {
                "Databases: amby db list. Rows: amby db rows DATABASE."
            };
            error.detail.insert("hint".into(), json!(hint));
        }
        error
    })
}

fn dispatch(root: &Path, command: Db, options: &Options, ru: bool) -> Result<Output, Error> {
    Modules::require(root, Module::Databases)?;
    match command {
        Db::List => list(root, ru),
        Db::Show(name) => show(root, &name),
        Db::Guide(name) => guide(root, &name),
        Db::Cat { database, row } | Db::View { database, row } => {
            cat(root, &database, &row, options)
        }
        Db::Append { database, row } => append(root, &database, &row, options),
        Db::Rows(name) => rows(root, &name, options, ru),
        Db::New { database, title } => create(root, &database, &title, options),
        Db::Create { parent, name } => create_database(root, &parent, &name, options, ru),
        Db::ViewAdd { database, name } => add_view(root, &database, &name, options),
        Db::Rename { database, name } => rename(root, &database, &name, options),
        Db::FieldRename {
            database,
            property,
            name,
        } => field_rename(root, (&database, &property, &name), options),
        Db::RelationAdd {
            database,
            target,
            name,
            inverse,
        } => relation_add(root, (&database, &target, &name, &inverse), options),
        Db::FieldAdd { database, name } => field_add(root, &database, &name, options, ru),
        Db::OptionAdd {
            database,
            property,
            name,
        } => option_add(root, (&database, &property, &name), options),
        Db::Set {
            database,
            row,
            name,
            values,
        } => set(root, (&database, &row, &name), &values, options),
        Db::Delete { database, row } => delete(root, &database, &row, options, ru),
        Db::Link {
            database,
            row,
            name,
            targets,
        } => link(root, (&database, &row, &name), &targets, options),
    }
}
