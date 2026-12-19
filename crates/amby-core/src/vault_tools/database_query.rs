//! Reading rows for MCP, the CLI and the AI panel: filters and order by names, values as a person
//! reads them, and pages that hold between calls (docs/mcp.md).

use std::path::Path;

use rusqlite::{Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Map, Value};

use super::database::summary;
use super::database_values::{
    self as values, find_property, is_scalar, names, options, properties, shown, Found,
};
use crate::database::discovery::DiscoveredDatabase;
use crate::database::format::{PropertyDefinition, PropertyValue};
use crate::database::model::{
    DatabaseFieldRef, DatabaseFilterNode, DatabasePageRequest, DatabaseQueryRequest,
    DatabaseQuerySource, DatabaseQuerySpec, DatabaseSortSpec,
};

const MAX_CONDITIONS: usize = 20;
const MAX_SORTS: usize = 8;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Condition {
    property: String,
    #[serde(default)]
    operator: Operator,
    /// A plain value; `null` is an empty cell. Unlike an absent field, it must be given.
    #[serde(default, deserialize_with = "super::present")]
    value: Option<Value>,
}

#[derive(Clone, Copy, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum Operator {
    #[default]
    Equals,
    NotEquals,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Sort {
    property: String,
    #[serde(default)]
    direction: Direction,
}

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Direction {
    #[default]
    Asc,
    Desc,
}

/// What to read. `whole_vault` is whether titles of other databases' rows may be told.
pub struct Query {
    pub search: Option<String>,
    pub cursor: Option<String>,
    pub limit: u32,
    pub conditions: Vec<Condition>,
    pub sorts: Vec<Sort>,
    pub whole_vault: bool,
}

impl Query {
    /// Every row of a database, for callers without a filter.
    pub fn all(limit: u32) -> Self {
        Self {
            search: None,
            cursor: None,
            limit,
            conditions: Vec::new(),
            sorts: Vec::new(),
            whole_vault: true,
        }
    }

    /// The `where` and `sort` arguments of a tool call.
    pub fn with_arguments(mut self, arguments: &Value) -> Result<Self, &'static str> {
        self.conditions = list(arguments, "where", MAX_CONDITIONS)?;
        self.sorts = list(arguments, "sort", MAX_SORTS)?;
        if self
            .conditions
            .iter()
            .any(|condition| condition.value.is_none())
        {
            return Err("invalidArguments");
        }
        Ok(self)
    }
}

fn list<T: serde::de::DeserializeOwned>(
    arguments: &Value,
    key: &str,
    most: usize,
) -> Result<Vec<T>, &'static str> {
    let Some(value) = arguments.get(key) else {
        return Ok(Vec::new());
    };
    if value.as_array().is_none_or(|items| items.len() > most) {
        return Err("invalidArguments");
    }
    serde_json::from_value(value.clone()).map_err(|_| "invalidArguments")
}

fn condition(
    field: &PropertyDefinition,
    operator: &str,
    value: Option<Value>,
) -> DatabaseFilterNode {
    DatabaseFilterNode::Condition {
        field: DatabaseFieldRef::Property {
            property_id: field.id().unwrap_or_default().to_owned(),
        },
        operator: operator.to_owned(),
        value: value.map(|value| value.to_string()),
    }
}

fn all_of(children: Vec<DatabaseFilterNode>) -> Option<DatabaseFilterNode> {
    (!children.is_empty()).then(|| DatabaseFilterNode::Group {
        operator: "and".to_owned(),
        children,
    })
}

/// The row of the related database a filter names.
fn related_row(
    root: &Path,
    database: &DiscoveredDatabase,
    property: &PropertyDefinition,
    value: &Value,
    whole_vault: bool,
) -> Result<String, &'static str> {
    let PropertyDefinition::Relation(fields) = property else {
        return Err("unsupportedFilter");
    };
    let target = &fields.config.target_database_id;
    if !whole_vault && *target != database.database_id {
        return Err("accessDenied");
    }
    let name = value.as_str().ok_or("invalidValue")?;
    let target = values::database(root, target)?;
    Ok(values::row(root, &target, name)?.0)
}

fn filter(
    root: &Path,
    database: &DiscoveredDatabase,
    all: &[PropertyDefinition],
    wanted: &Condition,
    whole_vault: bool,
) -> Result<Vec<DatabaseFilterNode>, &'static str> {
    let property = find_property(all, &wanted.property)?;
    let relation = property.kind() == "relation";
    if !is_scalar(property) && !relation {
        return Err("unsupportedFilter");
    }
    let value = wanted.value.as_ref().ok_or("invalidArguments")?;
    let equals = wanted.operator == Operator::Equals;
    if value.is_null() {
        let operator = if equals { "isEmpty" } else { "isNotEmpty" };
        // A checkbox is stored or absent like any other value.
        return Ok(vec![condition(property, operator, None)]);
    }
    if relation {
        let row = related_row(root, database, property, value, whole_vault)?;
        return if equals {
            Ok(vec![condition(property, "contains", Some(json!(row)))])
        } else {
            Err("unsupportedFilter")
        };
    }
    let operand = match values::convert(property, value)?.ok_or("invalidValue")? {
        PropertyValue::MultiSelect { option_ids, .. } => {
            if !equals {
                return Err("unsupportedFilter");
            }
            return Ok(option_ids
                .into_iter()
                .map(|id| condition(property, "contains", Some(json!(id))))
                .collect());
        }
        PropertyValue::Text { value, .. } | PropertyValue::Url { value, .. } => json!(value),
        PropertyValue::Number { decimal, .. } => json!(decimal),
        PropertyValue::Checkbox { checked, .. } => json!(checked),
        PropertyValue::Select { option_id, .. } | PropertyValue::Status { option_id, .. } => {
            json!(option_id)
        }
        PropertyValue::Date {
            start, end: None, ..
        } => json!(start),
        _ => return Err("unsupportedFilter"),
    };
    let operator = if equals { "equals" } else { "notEquals" };
    Ok(vec![condition(property, operator, Some(operand))])
}

fn sort(all: &[PropertyDefinition], wanted: &Sort) -> Result<DatabaseSortSpec, &'static str> {
    let field = match find_property(all, &wanted.property) {
        Ok(property) => DatabaseFieldRef::Property {
            property_id: property.id().ok_or("invalidSortField")?.to_owned(),
        },
        Err("propertyNotFound") if wanted.property.trim().eq_ignore_ascii_case("title") => {
            DatabaseFieldRef::System {
                field: "title".to_owned(),
            }
        }
        Err(code) => return Err(code),
    };
    Ok(DatabaseSortSpec {
        field,
        direction: match wanted.direction {
            Direction::Asc => "asc",
            Direction::Desc => "desc",
        }
        .to_owned(),
        nulls: "last".to_owned(),
    })
}

/// The projection is built in memory for one call, with a new random identity each time. A cursor
/// must outlive the call, so its identity is the database and its manifest: it goes stale when
/// the properties change, and otherwise continues after the last row it has given.
fn keep_cursors(conn: &Connection, database: &DiscoveredDatabase) -> Result<(), &'static str> {
    let identity = format!("{}:{}", database.database_id, database.revision);
    let changed = conn
        .execute(
            "UPDATE index_metadata SET value = CASE key WHEN 'database_projection_epoch' THEN ?1 ELSE '0' END WHERE key IN ('database_projection_epoch', 'database_projection_seq')",
            [identity],
        )
        .map_err(|_| "unavailable")?;
    if changed == 2 {
        Ok(())
    } else {
        Err("unavailable")
    }
}

/// The titles of archived notes by ID, read from the archive once and only when a relation points
/// to a row that is not in the vault any more.
struct Archived<'a> {
    root: &'a Path,
    titles: Option<std::collections::HashMap<String, String>>,
}

impl<'a> Archived<'a> {
    fn new(root: &'a Path) -> Self {
        Self { root, titles: None }
    }

    fn title(&mut self, id: &str) -> Option<String> {
        let root = self.root;
        self.titles
            .get_or_insert_with(|| {
                let archive = crate::archive::archive_root(root);
                crate::archive::list(root)
                    .into_iter()
                    .filter(|entry| entry.original_path.ends_with(".md"))
                    .filter_map(|entry| {
                        let text =
                            std::fs::read_to_string(archive.join(&entry.original_path)).ok()?;
                        let id = crate::frontmatter::parse_markdown(&text)
                            .note_id()?
                            .to_owned();
                        let title = crate::vault::scan::title_for_markdown(
                            Path::new(&entry.original_path),
                            &text,
                        );
                        Some((id, title))
                    })
                    .collect()
            })
            .get(id)
            .cloned()
    }
}

/// The title of a related row; the title it had when it was archived; or its ID when it is gone
/// or out of reach.
fn title(
    conn: &Connection,
    database: &DiscoveredDatabase,
    id: &str,
    whole_vault: bool,
    archived: &mut Archived<'_>,
) -> Result<String, &'static str> {
    let found = conn
        .query_row(
            "SELECT n.title FROM notes n WHERE n.id = ?1 AND (?2 OR EXISTS (SELECT 1 FROM db_members m WHERE m.note_id = n.id AND m.database_id = ?3))",
            rusqlite::params![id, whole_vault, database.database_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|_| "unavailable")?;
    Ok(found
        .or_else(|| whole_vault.then(|| archived.title(id)).flatten())
        .unwrap_or_else(|| id.to_owned()))
}

/// The values of a row by property name, as a person reads them. Empty cells are left out.
fn display(
    conn: &Connection,
    database: &DiscoveredDatabase,
    all: &[PropertyDefinition],
    stored: &Value,
    whole_vault: bool,
    archived: &mut Archived<'_>,
) -> Result<Map<String, Value>, &'static str> {
    let mut display = Map::new();
    for property in all {
        let (Some(id), Some(name)) = (property.id(), property.name()) else {
            continue;
        };
        let Some(value) = stored.get(id).cloned() else {
            continue;
        };
        let Ok(value) = serde_json::from_value::<PropertyValue>(value) else {
            continue;
        };
        let text = match &value {
            PropertyValue::Relation {
                target_note_ids, ..
            } => {
                let titles = target_note_ids
                    .iter()
                    .map(|id| title(conn, database, id, whole_vault, archived))
                    .collect::<Result<Vec<_>, _>>()?;
                if titles.is_empty() {
                    Value::Null
                } else {
                    json!(titles)
                }
            }
            value => shown(property, Some(value)),
        };
        if !text.is_null() {
            display.insert(name.to_owned(), text);
        }
    }
    Ok(display)
}

/// One database read from one catalog: the filters and order are resolved and the projection is
/// built once, so every page of a long read comes from the same state.
struct Session {
    database: DiscoveredDatabase,
    all: Vec<PropertyDefinition>,
    conn: Connection,
    conditions: Vec<DatabaseFilterNode>,
    sorts: Vec<DatabaseSortSpec>,
}

fn open(root: &Path, input: &str, query: &Query) -> Result<Session, &'static str> {
    let database = values::database(root, input)?;
    let all = properties(&database)?;
    let mut conditions = Vec::new();
    for wanted in &query.conditions {
        conditions.extend(filter(root, &database, &all, wanted, query.whole_vault)?);
    }
    let sorts = query
        .sorts
        .iter()
        .map(|wanted| sort(&all, wanted))
        .collect::<Result<Vec<_>, _>>()?;
    let conn = crate::index::read_only::disk_catalog(root).map_err(|_| "unavailable")?;
    crate::database::projection::rebuild_database_projection(&conn, root)
        .map_err(|_| "unavailable")?;
    keep_cursors(&conn, &database)?;
    Ok(Session {
        database,
        all,
        conn,
        conditions,
        sorts,
    })
}

/// A cell the property cannot read is shown as it is written, not left out.
fn show_unreadable(
    root: &Path,
    all: &[PropertyDefinition],
    path: &str,
    display: &mut Map<String, Value>,
) {
    let Ok(text) = std::fs::read_to_string(root.join(path)) else {
        return;
    };
    for property in all.iter().filter(|property| is_scalar(property)) {
        if let (values::Stored::Unreadable(raw), Some(name)) =
            (values::stored(&text, property), property.name())
        {
            let shown = match raw {
                Value::Array(_) | Value::Object(_) => json!(raw.to_string()),
                raw => raw,
            };
            display.insert(name.to_owned(), shown);
        }
    }
}

fn page(
    root: &Path,
    session: &Session,
    query: &Query,
    cursor: Option<String>,
    limit: u32,
) -> Result<Value, &'static str> {
    let Session {
        database,
        all,
        conn,
        conditions,
        sorts,
    } = session;
    let request = DatabaseQueryRequest {
        expected_generation: 0,
        database_id: database.database_id.clone(),
        search: query.search.clone(),
        sorts: None,
        filter: None,
        source: DatabaseQuerySource::Inline {
            spec: DatabaseQuerySpec {
                filter: all_of(conditions.clone()),
                sorts: sorts.clone(),
            },
        },
        page: DatabasePageRequest { limit, cursor },
        context_page_id: None,
        manual_order: None,
        property_ids: None,
    };
    let result =
        crate::database::query::query_database(conn, &request).map_err(|error| error.code)?;
    let mut rows = Vec::with_capacity(result.rows.len());
    let mut archived = Archived::new(root);
    for row in result.rows {
        let stored = serde_json::from_str::<Value>(&row.values_json).unwrap_or(Value::Null);
        let mut display = display(
            conn,
            database,
            all,
            &stored,
            query.whole_vault,
            &mut archived,
        )?;
        show_unreadable(root, all, &row.relative_path, &mut display);
        rows.push(json!({
            "noteId": row.note_id,
            "handle": values::handle(&row.note_id),
            "title": row.title,
            "path": row.relative_path,
            "revision": row.row_revision,
            "display": display,
            "values": stored,
        }));
    }
    // The database is named in the reply, so a step line can say which one was read.
    Ok(json!({
        "database": summary(database), "rows": rows,
        "nextCursor": result.next_cursor, "totalCount": result.total_count
    }))
}

pub fn run(root: &Path, input: &str, query: &Query) -> Result<Value, &'static str> {
    let session = open(root, input, query)?;
    page(root, &session, query, query.cursor.clone(), query.limit)
}

/// The rows of the page size the engine serves at most; a longer read follows the cursor.
const PAGE: usize = 200;

/// Up to `limit` rows of one read, following the cursor across pages. The reply says whether more
/// rows were left (`truncated`) and has no cursor: this is for a caller that wants a list.
pub fn run_pages(
    root: &Path,
    input: &str,
    query: Query,
    limit: usize,
) -> Result<Value, &'static str> {
    let session = open(root, input, &query)?;
    let mut rows: Vec<Value> = Vec::new();
    let mut cursor = query.cursor.clone();
    loop {
        let want = (limit - rows.len()).clamp(1, PAGE) as u32;
        let mut page = page(root, &session, &query, cursor, want)?;
        if let Some(found) = page["rows"].as_array_mut() {
            rows.append(found);
        }
        let next = page["nextCursor"].as_str().map(str::to_owned);
        if next.is_none() || rows.len() >= limit {
            page["truncated"] = json!(next.is_some());
            page["rows"] = Value::Array(rows);
            if let Some(reply) = page.as_object_mut() {
                reply.remove("nextCursor");
            }
            return Ok(page);
        }
        cursor = next;
    }
}

/// What a refused read leaves to choose from.
pub fn explain(root: &Path, code: &str, input: &str, query: &Query) -> Map<String, Value> {
    explained(root, code, input, query).unwrap_or_default()
}

fn explained(root: &Path, code: &str, input: &str, query: &Query) -> Option<Map<String, Value>> {
    let detail = if code == "ambiguousDatabase" {
        let Found::Many(found) = values::find_database(root, input).ok()? else {
            return None;
        };
        values::database_candidates(found)
    } else {
        let database = values::database(root, input).ok()?;
        let all = properties(&database).ok()?;
        match code {
            "propertyNotFound" => json!({"properties": names(all.iter())}),
            "unknownOption" => {
                let wrong = query.conditions.iter().find(|wanted| {
                    filter(root, &database, &all, wanted, query.whole_vault) == Err("unknownOption")
                })?;
                options(find_property(&all, &wrong.property).ok()?)
            }
            _ => return None,
        }
    };
    match detail {
        Value::Object(detail) => Some(detail),
        _ => None,
    }
}
