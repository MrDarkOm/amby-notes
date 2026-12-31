//! Typed, parameterized read/query engine for the database projection.
//!
//! The renderer supplies field/operator enums and JSON-encoded operands only.
//! Every SQL fragment below is selected from a closed Rust match; user values
//! are always SQLite bind parameters.

use std::collections::{BTreeSet, HashMap};

use rusqlite::types::Value;
use rusqlite::{params_from_iter, Connection, OptionalExtension};
use serde_json::Value as JsonValue;
use sha2::{Digest, Sha256};

use super::model::{
    DatabaseAggregateGroup, DatabaseAggregateRequest, DatabaseAggregateResult, DatabaseDiagnostic,
    DatabaseError, DatabaseFieldRef, DatabaseFilterNode, DatabaseQueryRequest, DatabaseQueryResult,
    DatabaseQuerySource, DatabaseRow, DatabaseSortSpec, DatabaseSummary, ProjectionVersion,
};
use crate::database::format::{
    DatabaseViewFile, FieldRef as DurableFieldRef, FilterNode as DurableFilterNode,
};
use crate::database::projection::decimal_sort_key;
use crate::database::validation::canonical_decimal;

const MAX_PAGE_SIZE: u32 = 200;
/// Inverse relation properties per reciprocal edge statement.
const RECIPROCAL_PROPERTY_CHUNK: usize = 500;
const MAX_FILTER_DEPTH: usize = 32;
const MAX_FILTER_CONDITIONS: usize = 256;
const MAX_OPERAND_BYTES: usize = 64 * 1024;
const MAX_MANUAL_ORDER: usize = 100_000;
/// Rank of a row nobody placed: after every placed row.
const MANUAL_RANK_LAST: i64 = i64::MAX;

#[derive(Debug)]
pub struct QueryFailure {
    pub code: &'static str,
    pub message: String,
}

impl QueryFailure {
    /// The reason a person is told: the query's own codes are already specific.
    pub fn reason(&self) -> crate::database::failure::FailureReason {
        use crate::database::failure::FailureReason;
        match self.code {
            "staleCursor" => FailureReason::StaleCursor,
            "databaseNotFound" | "missingReference" => FailureReason::NotFound,
            "invalidFilter" | "invalidOperand" | "invalidSort" | "filterTooDeep" => {
                FailureReason::InvalidConfig
            }
            "invalidRelationConfig" => FailureReason::RelationInvalid,
            _ => FailureReason::Failed,
        }
    }

    #[cfg(test)]
    pub fn for_test(code: &'static str, message: impl Into<String>) -> Self {
        Self::new(code, message)
    }

    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
enum SortKey {
    Null,
    Blob(Vec<u8>),
    Integer(i64),
}

impl SortKey {
    fn binding(&self) -> Value {
        match self {
            Self::Null => Value::Null,
            Self::Blob(value) => Value::Blob(value.clone()),
            Self::Integer(value) => Value::Integer(*value),
        }
    }
}

struct SortPlan {
    expression: String,
    join_sql: String,
    /// The one bind parameter of `join_sql`, in join order.
    binding: Option<Value>,
    direction: &'static str,
    nulls: &'static str,
}

type AggregateFieldPlan = (
    Option<String>,
    Option<String>,
    Vec<Value>,
    Option<String>,
    Vec<Value>,
);

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Cursor {
    epoch: String,
    seq: u64,
    query_hash: String,
    last_sort_keys: Vec<SortKey>,
    last_note_id: String,
    /// Row count of the whole filtered result, taken when the first page ran.
    /// Epoch, seq and query hash already pin the inputs of the count, so a
    /// valid cursor lets later pages skip the COUNT. Older cursors omit it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    total_count: Option<u64>,
}

// Test-only statement counters; the production build carries no counting.
#[cfg(test)]
thread_local! {
    static COUNT_STATEMENTS: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
    static RECIPROCAL_STATEMENTS: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

struct RawRow {
    note_id: String,
    title: String,
    relative_path: String,
    parent_note_id: Option<String>,
    depth: usize,
    category_path: Vec<String>,
    sort_keys: Vec<SortKey>,
    row_revision: String,
}

pub fn query_database(
    conn: &Connection,
    request: &DatabaseQueryRequest,
) -> Result<DatabaseQueryResult, QueryFailure> {
    if request.page.limit == 0 || request.page.limit > MAX_PAGE_SIZE {
        return Err(QueryFailure::new(
            "invalidPage",
            format!("page limit must be between 1 and {MAX_PAGE_SIZE}"),
        ));
    }
    if ulid::Ulid::from_string(&request.database_id).is_err() {
        return Err(QueryFailure::new(
            "invalidDatabaseId",
            "databaseId must be a canonical ULID",
        ));
    }
    let projection = projection_version(conn)?;
    let (database_title, mut view_spec) = match &request.source {
        DatabaseQuerySource::Inline { spec } => {
            (database_name(conn, &request.database_id)?, spec.clone())
        }
        DatabaseQuerySource::SavedView {
            view_id,
            expected_revision,
        } => {
            let row = conn
                .query_row(
                    "SELECT name, revision, query_json FROM db_views WHERE database_id = ?1 AND view_id = ?2",
                    [request.database_id.as_str(), view_id.as_str()],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?,
                        ))
                    },
                )
                .map_err(sql_failure)?;
            if let Some(expected_revision) = expected_revision {
                if expected_revision != &row.1 {
                    return Err(QueryFailure::new(
                        "viewRevisionConflict",
                        "saved view changed before query execution",
                    ));
                }
            }
            let view = serde_json::from_str::<DatabaseViewFile>(&row.2).map_err(|error| {
                QueryFailure::new(
                    "brokenView",
                    format!("saved view is not queryable: {error}"),
                )
            })?;
            (Some(row.0), query_spec_from_view(view))
        }
    };
    if let Some(sorts) = &request.sorts {
        view_spec.sorts = sorts.clone();
    }
    if let Some(filter) = &request.filter {
        view_spec.filter = Some(match view_spec.filter.take() {
            Some(saved_filter) => DatabaseFilterNode::Group {
                operator: "and".to_owned(),
                children: vec![saved_filter, filter.clone()],
            },
            None => filter.clone(),
        });
    }
    apply_page_context(&mut view_spec.filter, request.context_page_id.as_deref())?;
    let database_name = database_title
        .or_else(|| database_name(conn, &request.database_id).ok().flatten())
        .ok_or_else(|| QueryFailure::new("databaseNotFound", "database was not found"))?;
    let query_hash = query_hash(request, &view_spec)?;
    let cursor = request
        .page
        .cursor
        .as_deref()
        .map(|value| decode_cursor(value, &projection, &query_hash))
        .transpose()?;
    let mut sorts = sort_plans(conn, &request.database_id, &view_spec.sorts)?;
    let ordered_by_hand = match &request.source {
        DatabaseQuerySource::Inline { .. } => {
            request.sorts.as_ref().is_none_or(|sorts| sorts.is_empty())
        }
        DatabaseQuerySource::SavedView { .. } => view_spec.sorts.is_empty(),
    };
    if ordered_by_hand {
        if let Some(plan) = manual_order_plan(request.manual_order.as_deref())? {
            sorts.insert(0, plan);
        }
    }
    if cursor
        .as_ref()
        .is_some_and(|cursor| cursor.last_sort_keys.len() != sorts.len())
    {
        return Err(QueryFailure::new(
            "staleCursor",
            "cursor sort keys are incomplete",
        ));
    }

    let mut bindings = sorts
        .iter()
        .filter_map(|sort| sort.binding.clone())
        .collect::<Vec<_>>();
    bindings.push(Value::Text(request.database_id.clone()));
    let filter_sql = if let Some(filter) = &view_spec.filter {
        compile_filter(conn, &request.database_id, filter, 0, &mut 0, &mut bindings)?
    } else {
        "1 = 1".to_owned()
    };
    let mut search_bindings = Vec::new();
    let (search_cte, search_join) = compile_search(
        request.search.as_deref(),
        &request.database_id,
        &mut search_bindings,
    );
    let known_count = cursor.as_ref().and_then(|cursor| cursor.total_count);
    let count_bindings = bindings.clone();
    let cursor_sql = cursor
        .as_ref()
        .map(|cursor| format!(" AND ({})", cursor_predicate(&sorts, cursor, &mut bindings)))
        .unwrap_or_default();
    bindings.push(Value::Integer(i64::from(request.page.limit) + 1));
    let sort_keys = sorts
        .iter()
        .enumerate()
        .map(|(index, sort)| format!("{} AS sort_key_{index}", sort.expression))
        .collect::<Vec<_>>();
    let sort_keys = sort_keys.join(", ");
    let joins = sorts
        .iter()
        .map(|sort| sort.join_sql.as_str())
        .collect::<Vec<_>>()
        .join(" ");
    let order = sorts
        .iter()
        .map(|sort| {
            format!(
                "{} {} NULLS {}",
                sort.expression, sort.direction, sort.nulls
            )
        })
        .collect::<Vec<_>>()
        .join(", ");
    let page_sql = format!(
        "SELECT m.note_id, n.title, m.relative_path, m.parent_note_id, m.depth, m.category_path, COALESCE(r.revision, ''), {sort_keys} FROM db_members m JOIN notes n ON n.id = m.note_id LEFT JOIN db_record_revisions r ON r.database_id = m.database_id AND r.note_id = m.note_id {joins} {search_join} WHERE m.database_id = ? AND ({filter_sql}) {cursor_sql} ORDER BY {order}, m.note_id ASC LIMIT ?"
    );
    let count_sql = format!(
        "SELECT COUNT(*) AS row_count FROM db_members m JOIN notes n ON n.id = m.note_id {joins} {search_join} WHERE m.database_id = ? AND ({filter_sql})"
    );
    let searching = !search_cte.is_empty();
    let sql = if searching {
        search_bindings.extend(bindings);
        if known_count.is_none() {
            search_bindings.extend(count_bindings.iter().cloned());
        }
        bindings = search_bindings;
        let page_order = sorts
            .iter()
            .enumerate()
            .map(|(index, sort)| {
                format!(
                    "page.sort_key_{index} {} NULLS {}",
                    sort.direction, sort.nulls
                )
            })
            .collect::<Vec<_>>()
            .join(", ");
        if known_count.is_some() {
            // The cursor carries the count; the placeholder keeps the column layout.
            format!(
                "WITH {search_cte} page AS ({page_sql})
                     SELECT page.*, 0 AS row_count FROM page
                     ORDER BY {page_order}, page.note_id ASC"
            )
        } else {
            // The count is available even when a cursor returns no rows.
            format!(
                "WITH {search_cte} page AS ({page_sql}), total AS ({count_sql})
                     SELECT page.*, total.row_count FROM total LEFT JOIN page ON 1
                     ORDER BY {page_order}, page.note_id ASC"
            )
        }
    } else {
        page_sql
    };
    let mut statement = conn.prepare(&sql).map_err(sql_failure)?;
    let mut rows = statement
        .query(params_from_iter(bindings))
        .map_err(sql_failure)?;
    let mut raw_rows = Vec::new();
    let mut search_count = 0;
    while let Some(row) = rows.next().map_err(sql_failure)? {
        if searching {
            search_count = row.get::<_, i64>(7 + sorts.len()).map_err(sql_failure)?;
        }
        let Some(note_id) = row.get::<_, Option<String>>(0).map_err(sql_failure)? else {
            break;
        };
        let sort_keys = (0..sorts.len())
            .map(
                |index| match row.get::<_, Value>(7 + index).map_err(sql_failure)? {
                    Value::Null => Ok(SortKey::Null),
                    Value::Blob(value) => Ok(SortKey::Blob(value)),
                    Value::Integer(value) => Ok(SortKey::Integer(value)),
                    _ => Err(QueryFailure::new("queryFailed", "unexpected sort key type")),
                },
            )
            .collect::<Result<Vec<_>, _>>()?;
        raw_rows.push(RawRow {
            note_id,
            title: row.get(1).map_err(sql_failure)?,
            relative_path: row.get(2).map_err(sql_failure)?,
            parent_note_id: row.get(3).map_err(sql_failure)?,
            depth: row.get::<_, i64>(4).map_err(sql_failure)?.max(0) as usize,
            category_path: serde_json::from_str(&row.get::<_, String>(5).map_err(sql_failure)?)
                .unwrap_or_default(),
            sort_keys,
            row_revision: row.get(6).map_err(sql_failure)?,
        });
    }
    let has_next = raw_rows.len() > request.page.limit as usize;
    raw_rows.truncate(request.page.limit as usize);
    let note_ids = raw_rows
        .iter()
        .map(|row| row.note_id.as_str())
        .collect::<Vec<_>>();
    let values = load_values(
        conn,
        &request.database_id,
        &note_ids,
        request.property_ids.as_deref(),
    )?;
    let rows = raw_rows
        .iter()
        .map(|row| DatabaseRow {
            note_id: row.note_id.clone(),
            title: row.title.clone(),
            relative_path: row.relative_path.clone(),
            parent_note_id: row.parent_note_id.clone(),
            depth: row.depth,
            category_path: row.category_path.clone(),
            values_json: values
                .get(&row.note_id)
                .cloned()
                .unwrap_or_else(|| "{}".to_owned()),
            row_revision: row.row_revision.clone(),
        })
        .collect::<Vec<_>>();
    let total_count = if let Some(count) = known_count {
        count
    } else {
        if searching {
            search_count
        } else {
            #[cfg(test)]
            COUNT_STATEMENTS.with(|count| count.set(count.get() + 1));
            conn.prepare(&count_sql)
                .and_then(|mut statement| {
                    statement
                        .query_row(params_from_iter(count_bindings), |row| row.get::<_, i64>(0))
                })
                .map_err(sql_failure)?
        }
        .max(0) as u64
    };
    let next_cursor = has_next
        .then(|| {
            rows.last().map(|row| {
                encode_cursor(&Cursor {
                    epoch: projection.epoch.clone(),
                    seq: projection.seq,
                    query_hash: query_hash.clone(),
                    last_sort_keys: raw_rows
                        .last()
                        .map(|raw| raw.sort_keys.clone())
                        .unwrap_or_default(),
                    last_note_id: row.note_id.clone(),
                    total_count: Some(total_count),
                })
            })
        })
        .flatten();
    Ok(DatabaseQueryResult {
        database: DatabaseSummary {
            database_id: request.database_id.clone(),
            title: database_name,
            icon: None,
            attached_note_id: None,
            manifest_revision: String::new(),
            locked: false,
            properties: Vec::new(),
            views: Vec::new(),
            templates: Vec::new(),
            diagnostics: Vec::new(),
        },
        projection,
        rows,
        next_cursor,
        diagnostics: load_diagnostics(conn, &request.database_id)?,
        total_count,
    })
}

/// Run an aggregate against the filtered projection. The query returns one
/// row per group and never transfers the source rows to the renderer.
pub fn aggregate_database(
    conn: &Connection,
    request: &DatabaseAggregateRequest,
) -> Result<DatabaseAggregateResult, QueryFailure> {
    if request.limit == 0 || request.limit > 256 {
        return Err(QueryFailure::new(
            "invalidAggregateLimit",
            "aggregate limit must be between 1 and 256",
        ));
    }
    let (mut spec, database_title) = match &request.source {
        DatabaseQuerySource::Inline { spec } => (spec.clone(), None),
        DatabaseQuerySource::SavedView {
            view_id,
            expected_revision,
        } => {
            let row = conn
                .query_row(
                    "SELECT name, revision, query_json FROM db_views WHERE database_id = ?1 AND view_id = ?2",
                    [request.database_id.as_str(), view_id.as_str()],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?,
                        ))
                    },
                )
                .map_err(sql_failure)?;
            if expected_revision
                .as_deref()
                .is_some_and(|revision| revision != row.1)
            {
                return Err(QueryFailure::new(
                    "viewRevisionConflict",
                    "saved view changed before aggregation",
                ));
            }
            let view = serde_json::from_str::<DatabaseViewFile>(&row.2).map_err(|error| {
                QueryFailure::new(
                    "brokenView",
                    format!("saved view is not queryable: {error}"),
                )
            })?;
            (query_spec_from_view(view), Some(row.0))
        }
    };
    apply_page_context(&mut spec.filter, request.context_page_id.as_deref())?;
    let _database_name = database_title
        .or_else(|| database_name(conn, &request.database_id).ok().flatten())
        .ok_or_else(|| QueryFailure::new("databaseNotFound", "database was not found"))?;
    let mut bindings = Vec::new();
    let (search_cte, search_join) = compile_search(
        request.search.as_deref(),
        &request.database_id,
        &mut bindings,
    );
    let (category_type, category_expr, category_bindings, label_expr, label_bindings) =
        aggregate_field_plan(conn, &request.database_id, request.category.as_ref())?;
    bindings.extend(category_bindings);
    let (measure_expr, measure_bindings) = aggregate_measure_plan(
        conn,
        &request.database_id,
        request.measure.as_ref(),
        &request.aggregation,
    )?;
    bindings.extend(measure_bindings);
    bindings.push(Value::Text(request.database_id.clone()));
    let filter_sql = if let Some(filter) = &spec.filter {
        compile_filter(conn, &request.database_id, filter, 0, &mut 0, &mut bindings)?
    } else {
        "1 = 1".to_owned()
    };
    bindings.extend(label_bindings);
    let label_expression = label_expr.unwrap_or_else(|| "base.category_key".to_owned());
    let category_expression = category_expr.unwrap_or_else(|| "NULL".to_owned());
    let value_expression = match request.aggregation.as_str() {
        "count" => "NULL".to_owned(),
        "sum" => "CAST(SUM(CAST(base.measure_value AS REAL)) AS TEXT)".to_owned(),
        "average" => "CAST(AVG(CAST(base.measure_value AS REAL)) AS TEXT)".to_owned(),
        "min" => "CAST(MIN(CAST(base.measure_value AS NUMERIC)) AS TEXT)".to_owned(),
        "max" => "CAST(MAX(CAST(base.measure_value AS NUMERIC)) AS TEXT)".to_owned(),
        _ => unreachable!("aggregate_measure_plan validates the measure"),
    };
    let sql = format!(
        "WITH {search_cte} base AS (SELECT m.note_id, {category_expression} AS category_key, {measure_expr} AS measure_value FROM db_members m JOIN notes n ON n.id = m.note_id {search_join} WHERE m.database_id = ? AND ({filter_sql})) SELECT COALESCE(base.category_key, '__empty__') AS category_key, COALESCE({label_expression}, '') AS category_label, COUNT(DISTINCT base.note_id), {value_expression}, SUM(COUNT(DISTINCT base.note_id)) OVER () FROM base GROUP BY base.category_key ORDER BY COUNT(DISTINCT base.note_id) DESC, category_key ASC LIMIT ?"
    );
    bindings.push(Value::Integer(i64::from(request.limit)));
    let mut statement = conn.prepare(&sql).map_err(sql_failure)?;
    let mut rows = statement
        .query(params_from_iter(bindings))
        .map_err(sql_failure)?;
    let mut groups = Vec::new();
    let mut complete_count = 0;
    while let Some(row) = rows.next().map_err(sql_failure)? {
        groups.push(DatabaseAggregateGroup {
            key: row.get(0).map_err(sql_failure)?,
            label: row.get(1).map_err(sql_failure)?,
            count: row.get::<_, i64>(2).map_err(sql_failure)?.max(0) as u64,
            value: row.get(3).map_err(sql_failure)?,
        });
        complete_count = row.get::<_, i64>(4).map_err(sql_failure)?.max(0) as u64;
    }
    let total_count = complete_count;
    let mut warnings = Vec::new();
    if category_type.as_deref() == Some("multiSelect") {
        warnings.push("Multi-select groups are limited to the first projected option".to_owned());
    }
    Ok(DatabaseAggregateResult {
        database_id: request.database_id.clone(),
        groups,
        total_count,
        warnings,
    })
}

fn aggregate_field_plan(
    conn: &Connection,
    database_id: &str,
    field: Option<&DatabaseFieldRef>,
) -> Result<AggregateFieldPlan, QueryFailure> {
    let Some(field) = field else {
        return Ok((None, None, Vec::new(), None, Vec::new()));
    };
    match field {
        DatabaseFieldRef::System { field } => {
            let expression = match field.as_str() {
                "title" => "n.title".to_owned(),
                "path" => "m.relative_path".to_owned(),
                "depth" => "CAST(m.depth AS TEXT)".to_owned(),
                "parent" => "m.parent_note_id".to_owned(),
                _ => {
                    return Err(QueryFailure::new(
                        "invalidAggregateField",
                        "unknown category field",
                    ));
                }
            };
            Ok((
                Some("system".to_owned()),
                Some(expression),
                Vec::new(),
                None,
                Vec::new(),
            ))
        }
        DatabaseFieldRef::Property { property_id } => {
            let property_type = conn
                .query_row(
                    "SELECT property_type FROM db_properties WHERE database_id = ?1 AND property_id = ?2",
                    [database_id, property_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .map_err(sql_failure)?
                .ok_or_else(|| QueryFailure::new("missingReference", "aggregate property is missing"))?;
            if property_type == "multiSelect" {
                return Err(QueryFailure::new(
                    "unsupportedAggregateField",
                    "multi-select grouping requires a dedicated group query",
                ));
            }
            let column = match property_type.as_str() {
                "number" => "decimal_value",
                "checkbox" => "CAST(bool_value AS TEXT)",
                "date" => "date_start",
                "select" | "status" => "option_id",
                "text" | "url" => "text_value",
                _ => {
                    return Err(QueryFailure::new(
                        "invalidAggregateField",
                        "property cannot be a category",
                    ));
                }
            };
            let expression = format!(
                "(SELECT {column} FROM db_values cv WHERE cv.database_id = m.database_id AND cv.note_id = m.note_id AND cv.property_id = ?)"
            );
            let (label_expr, label_bindings) = if matches!(
                property_type.as_str(),
                "select" | "status"
            ) {
                (
                    Some("(SELECT o.name FROM db_options o WHERE o.database_id = ? AND o.property_id = ? AND o.option_id = base.category_key)".to_owned()),
                    vec![Value::Text(database_id.to_owned()), Value::Text(property_id.clone())],
                )
            } else {
                (None, Vec::new())
            };
            Ok((
                Some(property_type),
                Some(expression),
                vec![Value::Text(property_id.clone())],
                label_expr,
                label_bindings,
            ))
        }
    }
}

fn aggregate_measure_plan(
    conn: &Connection,
    database_id: &str,
    field: Option<&DatabaseFieldRef>,
    aggregation: &str,
) -> Result<(String, Vec<Value>), QueryFailure> {
    if aggregation == "count" {
        return Ok(("NULL".to_owned(), Vec::new()));
    }
    if !matches!(aggregation, "sum" | "average" | "min" | "max") {
        return Err(QueryFailure::new(
            "invalidAggregateMeasure",
            "measure must be count, sum, average, min, or max",
        ));
    }
    let Some(DatabaseFieldRef::Property { property_id }) = field else {
        return Err(QueryFailure::new(
            "invalidAggregateMeasure",
            "numeric aggregation requires a number property field",
        ));
    };
    let property_type = conn
        .query_row(
            "SELECT property_type FROM db_properties WHERE database_id = ?1 AND property_id = ?2",
            [database_id, property_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(sql_failure)?
        .ok_or_else(|| QueryFailure::new("missingReference", "measure property is missing"))?;
    if property_type != "number" {
        return Err(QueryFailure::new(
            "invalidAggregateMeasure",
            "numeric aggregation requires a number property",
        ));
    }
    Ok((
        "(SELECT decimal_value FROM db_values mv WHERE mv.database_id = m.database_id AND mv.note_id = m.note_id AND mv.property_id = ?)".to_owned(),
        vec![Value::Text(property_id.clone())],
    ))
}

fn compile_search(
    search: Option<&str>,
    database_id: &str,
    bindings: &mut Vec<Value>,
) -> (&'static str, &'static str) {
    let Some(value) = search.map(str::trim).filter(|value| !value.is_empty()) else {
        return ("", "");
    };
    let pattern = format!("%{}%", like_escape(value));
    bindings.extend([
        Value::Text(database_id.to_owned()),
        Value::Text(pattern.clone()),
        Value::Text(database_id.to_owned()),
        Value::Text(pattern),
    ]);
    // UNION collapses multiple matching properties and title/property overlap.
    // The page and its count share one scan of the property text.
    (
        "search_matches(note_id) AS MATERIALIZED (
            SELECT s.note_id FROM db_members s JOIN notes t ON t.id = s.note_id
            WHERE s.database_id = ? AND t.title LIKE ? ESCAPE '\\' COLLATE NOCASE
            UNION
            SELECT f.note_id FROM db_values_fts f
            WHERE f.database_id = ? AND f.searchable_text LIKE ? ESCAPE '\\' COLLATE NOCASE
        ),",
        "JOIN search_matches sm ON sm.note_id = m.note_id",
    )
}

fn database_name(conn: &Connection, database_id: &str) -> Result<Option<String>, QueryFailure> {
    conn.query_row(
        "SELECT name FROM db_databases WHERE database_id = ?1",
        [database_id],
        |row| row.get(0),
    )
    .optional()
    .map_err(sql_failure)
}

fn projection_version(conn: &Connection) -> Result<ProjectionVersion, QueryFailure> {
    let epoch = metadata(conn, "database_projection_epoch")?.ok_or_else(|| {
        QueryFailure::new("projectionUnavailable", "database projection is not built")
    })?;
    let seq = metadata(conn, "database_projection_seq")?
        .and_then(|value| value.parse::<u64>().ok())
        .ok_or_else(|| {
            QueryFailure::new(
                "projectionUnavailable",
                "database projection sequence is invalid",
            )
        })?;
    Ok(ProjectionVersion { epoch, seq })
}

fn metadata(conn: &Connection, key: &str) -> Result<Option<String>, QueryFailure> {
    conn.query_row(
        "SELECT value FROM index_metadata WHERE key = ?1",
        [key],
        |row| row.get(0),
    )
    .optional()
    .map_err(sql_failure)
}

/// Compare each key only after all earlier keys are equal. `IS` deliberately
/// treats two NULL keys as equal; their placement is independent of direction.
fn cursor_predicate(sorts: &[SortPlan], cursor: &Cursor, bindings: &mut Vec<Value>) -> String {
    let mut branches = Vec::new();
    for index in 0..=sorts.len() {
        let mut terms = Vec::new();
        for (sort, key) in sorts.iter().zip(&cursor.last_sort_keys).take(index) {
            terms.push(format!("{} IS ?", sort.expression));
            bindings.push(key.binding());
        }
        if let Some(sort) = sorts.get(index) {
            let key = &cursor.last_sort_keys[index];
            if matches!(key, SortKey::Null) {
                terms.push(if sort.nulls == "first" {
                    format!("{} IS NOT NULL", sort.expression)
                } else {
                    "0".to_owned()
                });
            } else {
                let comparator = if sort.direction == "asc" { ">" } else { "<" };
                let comparison = format!("{} {comparator} ?", sort.expression);
                bindings.push(key.binding());
                terms.push(if sort.nulls == "last" {
                    format!("({comparison} OR {} IS NULL)", sort.expression)
                } else {
                    comparison
                });
            }
        } else {
            terms.push("m.note_id > ?".to_owned());
            bindings.push(Value::Text(cursor.last_note_id.clone()));
        }
        branches.push(format!("({})", terms.join(" AND ")));
    }
    branches.join(" OR ")
}

fn sort_plans(
    conn: &Connection,
    database_id: &str,
    sorts: &[DatabaseSortSpec],
) -> Result<Vec<SortPlan>, QueryFailure> {
    if sorts.len() > 32 {
        return Err(QueryFailure::new(
            "invalidSort",
            "at most 32 sort rules are allowed",
        ));
    }
    if sorts.is_empty() {
        return Ok(vec![SortPlan {
            expression: "m.title_sort_key".to_owned(),
            join_sql: String::new(),
            binding: None,
            direction: "asc",
            nulls: "last",
        }]);
    }
    sorts
        .iter()
        .enumerate()
        .map(|(index, sort)| sort_plan(conn, database_id, sort, index))
        .collect()
}

/// Rows the user placed by hand come first, in that order; every other row keeps the
/// ordinary sort after them. Only meant for a view without sorts.
fn manual_order_plan(order: Option<&[String]>) -> Result<Option<SortPlan>, QueryFailure> {
    let Some(order) = order.filter(|order| !order.is_empty()) else {
        return Ok(None);
    };
    if order.len() > MAX_MANUAL_ORDER {
        return Err(QueryFailure::new(
            "invalidSort",
            format!("manual order holds at most {MAX_MANUAL_ORDER} rows"),
        ));
    }
    let encoded = serde_json::to_string(order)
        .map_err(|error| QueryFailure::new("invalidSort", error.to_string()))?;
    Ok(Some(SortPlan {
        expression: format!("COALESCE(manual_rank.pos, {MANUAL_RANK_LAST})"),
        join_sql: "LEFT JOIN (SELECT CAST(value AS TEXT) AS note_id, key AS pos FROM json_each(?)) manual_rank ON manual_rank.note_id = m.note_id".to_owned(),
        binding: Some(Value::Text(encoded)),
        direction: "asc",
        nulls: "last",
    }))
}

/// Sorts a stored value that is no option of its property after every option.
const UNKNOWN_OPTION_RANK: i64 = 1_000_000;

fn sort_plan(
    conn: &Connection,
    database_id: &str,
    sort: &DatabaseSortSpec,
    index: usize,
) -> Result<SortPlan, QueryFailure> {
    let direction = match sort.direction.as_str() {
        "asc" => "asc",
        "desc" => "desc",
        _ => {
            return Err(QueryFailure::new(
                "invalidSort",
                "sort direction must be asc or desc",
            ));
        }
    };
    let nulls = match sort.nulls.as_str() {
        "first" => "first",
        "last" => "last",
        _ => {
            return Err(QueryFailure::new(
                "invalidSort",
                "null placement must be first or last",
            ));
        }
    };
    let (expression, join_sql, property_id) = match &sort.field {
        DatabaseFieldRef::System { field } => {
            let expression = match field.as_str() {
                "title" => "m.title_sort_key",
                "path" => "CAST(m.relative_path AS BLOB)",
                "depth" => "m.depth",
                "parent" => "CAST(m.parent_note_id AS BLOB)",
                _ => {
                    return Err(QueryFailure::new(
                        "invalidSortField",
                        "unknown system sort field",
                    ));
                }
            };
            (expression.to_owned(), String::new(), None)
        }
        DatabaseFieldRef::Property { property_id } => {
            let property_type = conn.query_row(
                "SELECT property_type FROM db_properties WHERE database_id = ?1 AND property_id = ?2",
                [database_id, property_id], |row| row.get::<_, String>(0),
            ).optional().map_err(sql_failure)?
                .ok_or_else(|| QueryFailure::new("missingReference", "sort property is missing"))?;
            let alias = format!("sort_value_{index}");
            let column = match property_type.as_str() {
                "number" => "decimal_sort_key",
                "date" => "date_start_key",
                "checkbox" => "bool_value",
                "select" | "status" => "option_id",
                "text" | "url" => "text_sort_key",
                _ => {
                    return Err(QueryFailure::new(
                        "invalidSortField",
                        "property type does not support sorting",
                    ));
                }
            };
            let value_join = format!(
                "LEFT JOIN db_values {alias} ON {alias}.database_id = m.database_id AND {alias}.note_id = m.note_id AND {alias}.property_id = ?"
            );
            let (expression, join_sql) = if matches!(property_type.as_str(), "select" | "status") {
                // The order the options have in the property, not that of their random IDs.
                // A value that is no option comes after them, before the empty cells.
                let rank = format!("{alias}_rank");
                (
                        format!(
                            "CASE WHEN {alias}.{column} IS NULL THEN NULL ELSE COALESCE({rank}.pos, {UNKNOWN_OPTION_RANK}) END"
                        ),
                        format!(
                            "{value_join} LEFT JOIN (SELECT p.database_id, p.property_id, json_extract(o.value, '$.id') AS option_id, MIN(o.key) AS pos FROM db_properties p, json_each(p.config_json, '$.options') o WHERE p.property_type IN ('select', 'status') GROUP BY 1, 2, 3) {rank} ON {rank}.database_id = {alias}.database_id AND {rank}.property_id = {alias}.property_id AND {rank}.option_id = {alias}.{column}"
                        ),
                    )
            } else {
                (format!("{alias}.{column}"), value_join)
            };
            (expression, join_sql, Some(property_id.clone()))
        }
    };
    Ok(SortPlan {
        expression,
        join_sql,
        binding: property_id.map(Value::Text),
        direction,
        nulls,
    })
}

/// The operand that stands for "the page this view is shown on".
pub const CURRENT_PAGE_OPERAND: &str = "@currentPage";

/// Replaces every `@currentPage` operand with the request's page ID. Asking for a
/// page-relative filter without a page is an error: silently dropping the
/// condition would show every record in a view meant to show one page's own.
fn apply_page_context(
    filter: &mut Option<DatabaseFilterNode>,
    context_page_id: Option<&str>,
) -> Result<(), QueryFailure> {
    if let Some(id) = context_page_id {
        if ulid::Ulid::from_string(id).is_err() {
            return Err(QueryFailure::new(
                "invalidContextPage",
                "contextPageId must be a canonical ULID",
            ));
        }
    }
    fn walk(node: &mut DatabaseFilterNode, context: Option<&str>) -> Result<(), QueryFailure> {
        match node {
            DatabaseFilterNode::Group { children, .. } => {
                for child in children {
                    walk(child, context)?;
                }
                Ok(())
            }
            DatabaseFilterNode::Condition { value, .. } => {
                let is_token = value
                    .as_deref()
                    .and_then(|raw| serde_json::from_str::<JsonValue>(raw).ok())
                    .is_some_and(|operand| operand.as_str() == Some(CURRENT_PAGE_OPERAND));
                if is_token {
                    let id = context.ok_or_else(|| {
                        QueryFailure::new(
                            "missingPageContext",
                            "this filter refers to the current page, but no page was given",
                        )
                    })?;
                    *value = Some(JsonValue::String(id.to_owned()).to_string());
                }
                Ok(())
            }
        }
    }
    match filter {
        Some(node) => walk(node, context_page_id),
        None => Ok(()),
    }
}

fn compile_filter(
    conn: &Connection,
    database_id: &str,
    filter: &DatabaseFilterNode,
    depth: usize,
    conditions: &mut usize,
    bindings: &mut Vec<Value>,
) -> Result<String, QueryFailure> {
    if depth > MAX_FILTER_DEPTH {
        return Err(QueryFailure::new("filterTooDeep", "filter AST is too deep"));
    }
    match filter {
        DatabaseFilterNode::Group { operator, children } => {
            let join = match operator.as_str() {
                "and" => " AND ",
                "or" => " OR ",
                _ => return Err(QueryFailure::new("invalidFilter", "unknown group operator")),
            };
            if children.is_empty() || children.len() > MAX_FILTER_CONDITIONS {
                return Err(QueryFailure::new(
                    "invalidFilter",
                    "filter group width is invalid",
                ));
            }
            let mut compiled = Vec::with_capacity(children.len());
            for child in children {
                compiled.push(compile_filter(
                    conn,
                    database_id,
                    child,
                    depth + 1,
                    conditions,
                    bindings,
                )?);
            }
            Ok(format!("({})", compiled.join(join)))
        }
        DatabaseFilterNode::Condition {
            field,
            operator,
            value,
        } => {
            *conditions += 1;
            if *conditions > MAX_FILTER_CONDITIONS {
                return Err(QueryFailure::new(
                    "filterTooWide",
                    "filter has too many conditions",
                ));
            }
            let operand = value.as_deref().map(parse_operand).transpose()?;
            compile_condition(conn, database_id, field, operator, operand, bindings)
        }
    }
}

fn compile_condition(
    conn: &Connection,
    database_id: &str,
    field: &DatabaseFieldRef,
    operator: &str,
    operand: Option<JsonValue>,
    bindings: &mut Vec<Value>,
) -> Result<String, QueryFailure> {
    let operator = super::filter_operators::canonical(operator).ok_or_else(|| {
        QueryFailure::new(
            "invalidOperator",
            format!("operator {operator} is not supported"),
        )
    })?;
    match field {
        DatabaseFieldRef::System { field } => {
            compile_system_condition(field, operator, operand, bindings)
        }
        DatabaseFieldRef::Property { property_id } => {
            let property_type = conn
                .query_row(
                    "SELECT property_type FROM db_properties WHERE database_id = ?1 AND property_id = ?2",
                    [database_id, property_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .map_err(sql_failure)?
                .ok_or_else(|| QueryFailure::new("missingReference", "filter property is missing"))?;
            compile_property_condition(
                property_type.as_str(),
                property_id,
                operator,
                operand,
                bindings,
            )
        }
    }
}

fn compile_system_condition(
    field: &str,
    operator: &str,
    operand: Option<JsonValue>,
    bindings: &mut Vec<Value>,
) -> Result<String, QueryFailure> {
    let column = match field {
        "title" => "n.title",
        "path" => "m.relative_path",
        "depth" => "m.depth",
        "parent" => "m.parent_note_id",
        _ => {
            return Err(QueryFailure::new(
                "invalidFilterField",
                "unknown system filter field",
            ));
        }
    };
    match operator {
        "isEmpty" => Ok(format!("({column} IS NULL OR {column} = '')")),
        "isNotEmpty" => Ok(format!("({column} IS NOT NULL AND {column} <> '')")),
        "equals" | "notEquals" | "contains" | "startsWith" => {
            let value = operand_string(operand)?;
            let (expression, bind_value) = match operator {
                "contains" => (
                    format!("{column} LIKE ? ESCAPE '\\'"),
                    format!("%{}%", like_escape(&value)),
                ),
                "startsWith" => (
                    format!("{column} LIKE ? ESCAPE '\\'"),
                    format!("{}%", like_escape(&value)),
                ),
                _ => (
                    format!(
                        "{column} {} ?",
                        if operator == "equals" { "=" } else { "<>" }
                    ),
                    value,
                ),
            };
            bindings.push(Value::Text(bind_value));
            Ok(expression)
        }
        "greaterThan" | "greaterOrEqual" | "lessThan" | "lessOrEqual" => {
            let value = operand_i64(operand)?;
            bindings.push(Value::Integer(value));
            Ok(format!("{column} {} ?", comparator(operator)))
        }
        _ => Err(QueryFailure::new(
            "invalidOperator",
            "operator is not supported for system field",
        )),
    }
}

fn compile_property_condition(
    property_type: &str,
    property_id: &str,
    operator: &str,
    operand: Option<JsonValue>,
    bindings: &mut Vec<Value>,
) -> Result<String, QueryFailure> {
    let value_column = match property_type {
        "text" | "url" => "text_value",
        "number" => "decimal_sort_key",
        "checkbox" => "bool_value",
        "date" => "date_start_key",
        "select" | "status" => "option_id",
        _ => "canonical_json",
    };
    let exists = format!(
        "EXISTS (SELECT 1 FROM db_values v WHERE v.database_id = m.database_id AND v.note_id = m.note_id AND v.property_id = ? AND v.{value_column}"
    );
    match operator {
        "isEmpty" => {
            bindings.push(Value::Text(property_id.to_owned()));
            Ok("NOT EXISTS (SELECT 1 FROM db_values v WHERE v.database_id = m.database_id AND v.note_id = m.note_id AND v.property_id = ?)".to_owned())
        }
        "isNotEmpty" => {
            bindings.push(Value::Text(property_id.to_owned()));
            Ok("EXISTS (SELECT 1 FROM db_values v WHERE v.database_id = m.database_id AND v.note_id = m.note_id AND v.property_id = ?)".to_owned())
        }
        "equals" => {
            bindings.push(Value::Text(property_id.to_owned()));
            bindings.push(property_operand(property_type, operand)?);
            Ok(format!("{exists} = ?)"))
        }
        // "Is not" includes rows without a value, like an empty cell is not the operand.
        "notEquals" => {
            bindings.push(Value::Text(property_id.to_owned()));
            bindings.push(property_operand(property_type, operand)?);
            Ok(format!("NOT {exists} = ?)"))
        }
        "contains" | "startsWith" if matches!(property_type, "text" | "url") => {
            bindings.push(Value::Text(property_id.to_owned()));
            let operand = operand_string(operand)?;
            bindings.push(Value::Text(if operator == "contains" {
                format!("%{}%", like_escape(&operand))
            } else {
                format!("{}%", like_escape(&operand))
            }));
            Ok(format!("{exists} LIKE ? ESCAPE '\\')"))
        }
        "contains" if matches!(property_type, "select" | "status") => {
            bindings.push(Value::Text(property_id.to_owned()));
            let operand = operand_string(operand)?;
            bindings.push(Value::Text(operand));
            Ok(format!("{exists} = ?)"))
        }
        "contains" if matches!(property_type, "multiSelect" | "multiselect") => {
            bindings.push(Value::Text(property_id.to_owned()));
            let operand = operand_string(operand)?;
            bindings.push(Value::Text(operand));
            Ok("EXISTS (SELECT 1 FROM db_value_options vo WHERE vo.database_id = m.database_id AND vo.note_id = m.note_id AND vo.property_id = ? AND vo.option_id = ?)".to_owned())
        }
        "contains" if property_type == "relation" => {
            bindings.push(Value::Text(property_id.to_owned()));
            let operand = operand_string(operand)?;
            bindings.push(Value::Text(operand));
            Ok("EXISTS (SELECT 1 FROM db_relation_edges re WHERE re.source_database_id = m.database_id AND re.source_note_id = m.note_id AND re.property_id = ? AND re.target_note_id = ?)".to_owned())
        }
        "greaterThan" | "greaterOrEqual" | "lessThan" | "lessOrEqual"
            if property_type == "number" =>
        {
            let operand = operand_string(operand)?;
            let decimal = canonical_decimal(&operand).map_err(|_| {
                QueryFailure::new("invalidOperand", "number operand is not exact decimal")
            })?;
            let Some(key) = decimal_sort_key(&decimal) else {
                return Err(QueryFailure::new(
                    "invalidOperand",
                    "number operand has no sort key",
                ));
            };
            bindings.push(Value::Text(property_id.to_owned()));
            bindings.push(Value::Blob(key));
            let comparator = comparator(operator);
            Ok(format!(
                "EXISTS (SELECT 1 FROM db_values v WHERE v.database_id = m.database_id AND v.note_id = m.note_id AND v.property_id = ? AND v.decimal_sort_key {comparator} ?)"
            ))
        }
        "greaterThan" | "greaterOrEqual" | "lessThan" | "lessOrEqual"
            if property_type == "date" =>
        {
            let operand = operand_string(operand)?;
            let (key, _) = super::projection::date_key(&operand);
            let Some(key) = key else {
                return Err(QueryFailure::new(
                    "invalidOperand",
                    "date operand is not valid date",
                ));
            };
            bindings.push(Value::Text(property_id.to_owned()));
            bindings.push(Value::Integer(key));
            let comparator = comparator(operator);
            Ok(format!(
                "EXISTS (SELECT 1 FROM db_values v WHERE v.database_id = m.database_id AND v.note_id = m.note_id AND v.property_id = ? AND v.date_start_key {comparator} ?)"
            ))
        }
        _ => Err(QueryFailure::new(
            "invalidOperator",
            format!("operator {operator} is not supported for property type {property_type}"),
        )),
    }
}

fn comparator(operator: &str) -> &'static str {
    match operator {
        "greaterThan" => ">",
        "greaterOrEqual" => ">=",
        "lessThan" => "<",
        _ => "<=",
    }
}

fn property_operand(
    property_type: &str,
    operand: Option<JsonValue>,
) -> Result<Value, QueryFailure> {
    match property_type {
        "number" => decimal_sort_key(&operand_string(operand)?)
            .map(Value::Blob)
            .ok_or_else(|| {
                QueryFailure::new("invalidOperand", "number operand is not exact decimal")
            }),
        "checkbox" => operand
            .and_then(|value| match value {
                JsonValue::Bool(b) => Some(b),
                JsonValue::String(s) => match s.trim().to_lowercase().as_str() {
                    "true" | "1" => Some(true),
                    "false" | "0" => Some(false),
                    _ => None,
                },
                JsonValue::Number(n) => n.as_i64().map(|v| v != 0),
                _ => None,
            })
            .map(|value| Value::Integer(value as i64))
            .ok_or_else(|| QueryFailure::new("invalidOperand", "checkbox operand must be boolean")),
        "date" => {
            let (key, _) = super::projection::date_key(&operand_string(operand)?);
            key.map(Value::Integer).ok_or_else(|| {
                QueryFailure::new("invalidOperand", "date operand is not valid date")
            })
        }
        _ => Ok(Value::Text(operand_string(operand)?)),
    }
}

fn parse_operand(raw: &str) -> Result<JsonValue, QueryFailure> {
    if raw.len() > MAX_OPERAND_BYTES {
        return Err(QueryFailure::new(
            "operandTooLarge",
            "filter operand is too large",
        ));
    }
    serde_json::from_str(raw).map_err(|error| {
        QueryFailure::new("invalidOperand", format!("operand is not JSON: {error}"))
    })
}

fn operand_string(operand: Option<JsonValue>) -> Result<String, QueryFailure> {
    let value =
        operand.ok_or_else(|| QueryFailure::new("invalidOperand", "operator needs a value"))?;
    value
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| QueryFailure::new("invalidOperand", "operand must be a JSON string"))
}

fn operand_i64(operand: Option<JsonValue>) -> Result<i64, QueryFailure> {
    let value =
        operand.ok_or_else(|| QueryFailure::new("invalidOperand", "operator needs a value"))?;
    value
        .as_i64()
        .ok_or_else(|| QueryFailure::new("invalidOperand", "operand must be an integer"))
}

fn like_escape(value: &str) -> String {
    value
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

fn query_hash(
    request: &DatabaseQueryRequest,
    spec: &super::model::DatabaseQuerySpec,
) -> Result<String, QueryFailure> {
    let property_ids = request
        .property_ids
        .as_ref()
        .map(|ids| ids.iter().collect::<BTreeSet<_>>());
    let encoded = serde_json::to_vec(&(
        request.database_id.as_str(),
        request.search.as_deref().unwrap_or_default(),
        spec,
        // A cursor of the old order must not continue a re-ordered list.
        request.manual_order.as_deref().unwrap_or_default(),
        // A cursor of one projected page shape must not continue a different shape.
        property_ids,
    ))
    .map_err(|error| QueryFailure::new("queryHash", error.to_string()))?;
    let digest = Sha256::digest(encoded);
    Ok(digest.iter().map(|byte| format!("{byte:02x}")).collect())
}

fn encode_cursor(cursor: &Cursor) -> String {
    let bytes = serde_json::to_vec(cursor).unwrap_or_default();
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn decode_cursor(
    encoded: &str,
    projection: &ProjectionVersion,
    query_hash: &str,
) -> Result<Cursor, QueryFailure> {
    if !encoded.len().is_multiple_of(2) || encoded.len() > 64 * 1024 {
        return Err(QueryFailure::new("staleCursor", "cursor is malformed"));
    }
    let mut bytes = Vec::with_capacity(encoded.len() / 2);
    let (pairs, remainder) = encoded.as_bytes().as_chunks::<2>();
    debug_assert!(remainder.is_empty());
    for pair in pairs {
        let text = std::str::from_utf8(pair)
            .map_err(|_| QueryFailure::new("staleCursor", "cursor is not hexadecimal"))?;
        bytes.push(
            u8::from_str_radix(text, 16)
                .map_err(|_| QueryFailure::new("staleCursor", "cursor is not hexadecimal"))?,
        );
    }
    let cursor: Cursor = serde_json::from_slice(&bytes)
        .map_err(|_| QueryFailure::new("staleCursor", "cursor JSON is invalid"))?;
    if cursor.epoch != projection.epoch
        || cursor.seq != projection.seq
        || cursor.query_hash != query_hash
    {
        return Err(QueryFailure::new(
            "staleCursor",
            "cursor belongs to another projection or query",
        ));
    }
    if cursor.last_note_id.is_empty() || cursor.last_sort_keys.is_empty() {
        return Err(QueryFailure::new("staleCursor", "cursor is incomplete"));
    }
    Ok(cursor)
}

fn query_spec_from_view(view: DatabaseViewFile) -> super::model::DatabaseQuerySpec {
    super::model::DatabaseQuerySpec {
        filter: view.filter.map(filter_from_durable),
        sorts: view
            .sorts
            .into_iter()
            .map(|sort| DatabaseSortSpec {
                field: field_from_durable(sort.field),
                direction: sort.direction,
                nulls: sort.nulls,
            })
            .collect(),
    }
}

fn field_from_durable(field: DurableFieldRef) -> DatabaseFieldRef {
    match field {
        DurableFieldRef::System { field, .. } => DatabaseFieldRef::System { field },
        DurableFieldRef::Property { property_id, .. } => DatabaseFieldRef::Property { property_id },
        DurableFieldRef::Opaque(_) => DatabaseFieldRef::System {
            field: "invalid".to_owned(),
        },
    }
}

fn filter_from_durable(filter: DurableFilterNode) -> DatabaseFilterNode {
    match filter {
        DurableFilterNode::Group {
            operator, children, ..
        } => DatabaseFilterNode::Group {
            operator,
            children: children.into_iter().map(filter_from_durable).collect(),
        },
        DurableFilterNode::Condition {
            field,
            operator,
            value,
            ..
        } => DatabaseFilterNode::Condition {
            field: field_from_durable(field),
            operator,
            value: value.map(|value| value.to_string()),
        },
        DurableFilterNode::Opaque(_) => DatabaseFilterNode::Condition {
            field: DatabaseFieldRef::System {
                field: "invalid".to_owned(),
            },
            operator: "invalid".to_owned(),
            value: None,
        },
    }
}

/// Loads canonical values (including dynamically resolved reciprocal relation edges) for exact
/// note IDs already resolved within `database_id`.
pub(super) fn load_row_values(
    conn: &Connection,
    database_id: &str,
    note_ids: &[&str],
) -> Result<HashMap<String, String>, QueryFailure> {
    load_values(conn, database_id, note_ids, None)
}

fn load_values(
    conn: &Connection,
    database_id: &str,
    note_ids: &[&str],
    property_ids: Option<&[String]>,
) -> Result<HashMap<String, String>, QueryFailure> {
    if note_ids.is_empty() {
        return Ok(HashMap::new());
    }
    if property_ids == Some(&[]) {
        return Ok(HashMap::new());
    }
    // A single bound JSON array keeps the parameter count independent of table width.
    let selection = property_ids
        .map(serde_json::to_string)
        .transpose()
        .map_err(|error| QueryFailure::new("serialization", error.to_string()))?;
    let projection = if selection.is_some() {
        " AND property_id IN (SELECT value FROM json_each(?))"
    } else {
        ""
    };
    let placeholders = (0..note_ids.len())
        .map(|_| "?")
        .collect::<Vec<_>>()
        .join(",");
    let sql = format!(
        "SELECT note_id, property_id, canonical_json FROM db_values WHERE database_id = ? AND note_id IN ({placeholders}){projection}"
    );
    let bindings = std::iter::once(database_id)
        .chain(note_ids.iter().copied())
        .chain(selection.as_deref());
    let mut statement = conn.prepare(&sql).map_err(sql_failure)?;
    let mut query = statement
        .query(params_from_iter(bindings))
        .map_err(sql_failure)?;
    let mut values = HashMap::<String, serde_json::Map<String, JsonValue>>::new();
    while let Some(row) = query.next().map_err(sql_failure)? {
        let note_id: String = row.get(0).map_err(sql_failure)?;
        let property_id: String = row.get(1).map_err(sql_failure)?;
        let canonical: String = row.get(2).map_err(sql_failure)?;
        let value = serde_json::from_str(&canonical).unwrap_or(JsonValue::String(canonical));
        values
            .entry(note_id)
            .or_default()
            .insert(property_id, value);
    }

    // Dynamically resolve reciprocal relation edges for two-way relations.
    let prop_sql = format!(
        "SELECT property_id, config_json FROM db_properties WHERE database_id = ? AND property_type = 'relation'{projection}"
    );
    let mut stmt = conn.prepare(&prop_sql).map_err(sql_failure)?;
    let prop_bindings = std::iter::once(database_id).chain(selection.as_deref());
    let mut prop_rows = stmt
        .query(params_from_iter(prop_bindings))
        .map_err(sql_failure)?;
    let mut relation_props = Vec::new();
    while let Some(prop_row) = prop_rows.next().map_err(sql_failure)? {
        let prop_id: String = prop_row.get(0).map_err(sql_failure)?;
        if prop_id.trim().is_empty() {
            return Err(QueryFailure::new(
                "queryFailed",
                "relation property row has empty property_id",
            ));
        }
        let config_json: String = prop_row.get(1).map_err(sql_failure)?;
        if let Some(inverse_id) = parse_inverse_relation_property_id(&config_json)? {
            relation_props.push((prop_id, inverse_id));
        }
    }

    // One statement per chunk of inverse properties instead of one per property.
    // A chunk plus the page rows stays far below SQLite's bound-parameter limit.
    let mut properties_by_inverse = HashMap::<&str, Vec<&str>>::new();
    let mut inverse_ids = Vec::<&str>::new();
    for (prop_id, inverse_id) in &relation_props {
        let owners = properties_by_inverse
            .entry(inverse_id.as_str())
            .or_default();
        if owners.is_empty() {
            inverse_ids.push(inverse_id.as_str());
        }
        owners.push(prop_id.as_str());
    }
    for chunk in inverse_ids.chunks(RECIPROCAL_PROPERTY_CHUNK) {
        let property_placeholders = chunk.iter().map(|_| "?").collect::<Vec<_>>().join(",");
        let edge_sql = format!(
            "SELECT property_id, target_note_id, source_note_id FROM db_relation_edges WHERE property_id IN ({property_placeholders}) AND target_note_id IN ({placeholders}) AND target_state != 'missing' ORDER BY position"
        );
        let mut edge_bindings = chunk
            .iter()
            .map(|inverse_id| Value::Text((*inverse_id).to_owned()))
            .collect::<Vec<_>>();
        edge_bindings.extend(
            note_ids
                .iter()
                .map(|note_id| Value::Text((*note_id).to_owned())),
        );
        #[cfg(test)]
        RECIPROCAL_STATEMENTS.with(|count| count.set(count.get() + 1));
        let mut edge_stmt = conn.prepare(&edge_sql).map_err(sql_failure)?;
        let mut edge_rows = edge_stmt
            .query(params_from_iter(edge_bindings))
            .map_err(sql_failure)?;
        while let Some(edge_row) = edge_rows.next().map_err(sql_failure)? {
            let inverse_id: String = edge_row.get(0).map_err(sql_failure)?;
            let target_note_id: String = edge_row.get(1).map_err(sql_failure)?;
            let source_note_id: String = edge_row.get(2).map_err(sql_failure)?;
            if target_note_id.trim().is_empty() || source_note_id.trim().is_empty() {
                return Err(QueryFailure::new(
                    "queryFailed",
                    "reciprocal relation edge has empty note id",
                ));
            }
            let Some(owners) = properties_by_inverse.get(inverse_id.as_str()) else {
                continue;
            };
            for prop_id in owners {
                let row_vals = values.entry(target_note_id.clone()).or_default();
                let entry = row_vals.entry((*prop_id).to_owned()).or_insert_with(|| {
                    serde_json::json!({
                        "type": "relation",
                        "targetNoteIds": []
                    })
                });
                let targets = entry
                    .get_mut("targetNoteIds")
                    .and_then(JsonValue::as_array_mut)
                    .ok_or_else(|| {
                        QueryFailure::new(
                            "queryFailed",
                            "projected relation value is missing targetNoteIds array",
                        )
                    })?;
                let val = JsonValue::String(source_note_id.clone());
                if !targets.contains(&val) {
                    targets.push(val);
                }
            }
        }
    }

    values
        .into_iter()
        .map(|(note_id, values)| {
            serde_json::to_string(&values)
                .map(|value| (note_id, value))
                .map_err(|error| QueryFailure::new("serialization", error.to_string()))
        })
        .collect()
}

fn parse_inverse_relation_property_id(config_json: &str) -> Result<Option<String>, QueryFailure> {
    let config: JsonValue = serde_json::from_str(config_json).map_err(|error| {
        QueryFailure::new(
            "invalidRelationConfig",
            format!("relation property config is not valid JSON: {error}"),
        )
    })?;
    let object = config.as_object().ok_or_else(|| {
        QueryFailure::new(
            "invalidRelationConfig",
            "relation property config must be a JSON object",
        )
    })?;
    match object.get("inversePropertyId") {
        None | Some(JsonValue::Null) => Ok(None),
        Some(JsonValue::String(id)) if !id.trim().is_empty() => Ok(Some(id.clone())),
        Some(_) => Err(QueryFailure::new(
            "invalidRelationConfig",
            "relation inversePropertyId must be null or a non-empty string",
        )),
    }
}

fn load_diagnostics(
    conn: &Connection,
    database_id: &str,
) -> Result<Vec<DatabaseDiagnostic>, QueryFailure> {
    let mut statement = conn
        .prepare(
            "SELECT code, severity, details_json FROM db_diagnostics WHERE scope_key = ?1 OR scope_kind = 'vault' ORDER BY diagnostic_id",
        )
        .map_err(sql_failure)?;
    let rows = statement
        .query_map([database_id], |row| {
            let details: JsonValue = serde_json::from_str(&row.get::<_, String>(2)?)
                .ok()
                .unwrap_or(JsonValue::Null);
            Ok(DatabaseDiagnostic {
                code: row.get(0)?,
                severity: row.get(1)?,
                path: details
                    .get("path")
                    .and_then(JsonValue::as_str)
                    .unwrap_or_default()
                    .to_owned(),
                message: details
                    .get("message")
                    .and_then(JsonValue::as_str)
                    .unwrap_or_default()
                    .to_owned(),
            })
        })
        .map_err(sql_failure)?;
    rows.map(|row| row.map_err(sql_failure)).collect()
}

fn sql_failure(error: rusqlite::Error) -> QueryFailure {
    QueryFailure::new("queryFailed", error.to_string())
}

impl From<QueryFailure> for DatabaseError {
    fn from(error: QueryFailure) -> Self {
        DatabaseError::Failed {
            code: error.code.to_owned(),
            reason: error.reason(),
            message: error.message,
        }
    }
}

#[cfg(test)]
#[path = "query_test.rs"]
mod tests;
