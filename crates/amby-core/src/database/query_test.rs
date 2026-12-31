use super::*;
use crate::database::model::{DatabaseFilterNode, DatabasePageRequest, DatabaseQuerySpec};
use crate::index::schema::init_schema;
use rusqlite::params;

fn connection() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    conn.execute(
            "INSERT INTO db_databases (database_id, container_path, name, locked, format_version, manifest_revision, projection_state) VALUES ('01J00000000000000000000000', 'Database', 'Database', 0, 1, 'manifest', 'healthy')",
            [],
        )
        .unwrap();
    for (id, title) in [
        ("01J00000000000000000000001", "Alpha"),
        ("01J00000000000000000000002", "Beta"),
        ("01J00000000000000000000003", "Gamma"),
    ] {
        conn.execute(
                "INSERT INTO notes (id, path, title, mtime, size, content, word_count, created_at, updated_at) VALUES (?1, ?2, ?3, 0, 0, '', 0, 0, 0)",
                params![id, format!("{title}.md"), title],
            )
            .unwrap();
        conn.execute(
                "INSERT INTO db_members (database_id, note_id, relative_path, category_path, depth, title_sort_key) VALUES ('01J00000000000000000000000', ?1, ?2, '[]', 0, ?3)",
                params![id, format!("{title}.md"), title.to_lowercase().into_bytes()],
            )
            .unwrap();
    }
    conn.execute(
            "INSERT INTO index_metadata (key, value) VALUES ('database_projection_epoch', '01J00000000000000000000009'), ('database_projection_seq', '0')",
            [],
        )
        .unwrap();
    conn
}

fn request(filter: Option<DatabaseFilterNode>, page: DatabasePageRequest) -> DatabaseQueryRequest {
    DatabaseQueryRequest {
        expected_generation: 1,
        database_id: "01J00000000000000000000000".to_owned(),
        source: DatabaseQuerySource::Inline {
            spec: DatabaseQuerySpec {
                filter,
                sorts: Vec::new(),
            },
        },
        page,
        context_page_id: None,
        manual_order: None,
        property_ids: None,
        search: None,
        sorts: None,
        filter: None,
    }
}

#[test]
fn aggregate_min_and_max_compare_numbers_numerically() {
    let conn = connection();
    property(
        &conn,
        "number",
        &[
            Some(serde_json::json!({ "type": "number", "decimal": "2" })),
            Some(serde_json::json!({ "type": "number", "decimal": "10" })),
            Some(serde_json::json!({ "type": "number", "decimal": "-5" })),
        ],
    );
    let agg = |op: &str| {
        aggregate_database(
            &conn,
            &DatabaseAggregateRequest {
                expected_generation: 1,
                database_id: "01J00000000000000000000000".to_owned(),
                source: DatabaseQuerySource::Inline {
                    spec: DatabaseQuerySpec {
                        filter: None,
                        sorts: Vec::new(),
                    },
                },
                category: None,
                measure: Some(DatabaseFieldRef::Property {
                    property_id: "number".to_owned(),
                }),
                aggregation: op.to_owned(),
                search: None,
                limit: 10,
                context_page_id: None,
            },
        )
        .unwrap()
        .groups[0]
            .value
            .clone()
            .unwrap()
    };
    let min_val: f64 = agg("min").parse().unwrap();
    let max_val: f64 = agg("max").parse().unwrap();
    assert_eq!(min_val, -5.0, "min was {}", agg("min"));
    assert_eq!(max_val, 10.0, "max was {}", agg("max"));
}

#[test]
fn aggregate_count_is_calculated_before_pagination() {
    let conn = connection();
    let result = aggregate_database(
        &conn,
        &DatabaseAggregateRequest {
            expected_generation: 1,
            database_id: "01J00000000000000000000000".to_owned(),
            source: DatabaseQuerySource::Inline {
                spec: DatabaseQuerySpec {
                    filter: None,
                    sorts: Vec::new(),
                },
            },
            category: None,
            measure: None,
            aggregation: "count".to_owned(),
            search: None,
            limit: 1,
            context_page_id: None,
        },
    )
    .unwrap();
    assert_eq!(result.total_count, 3);
    assert_eq!(result.groups.len(), 1);
    assert_eq!(result.groups[0].count, 3);
}

#[test]
fn temporary_filter_is_combined_with_inline_view_filter() {
    let conn = connection();
    let mut request = request(
        Some(DatabaseFilterNode::Condition {
            field: DatabaseFieldRef::System {
                field: "title".to_owned(),
            },
            operator: "startsWith".to_owned(),
            value: Some(serde_json::json!("A").to_string()),
        }),
        DatabasePageRequest {
            limit: 10,
            cursor: None,
        },
    );
    request.filter = Some(DatabaseFilterNode::Condition {
        field: DatabaseFieldRef::System {
            field: "title".to_owned(),
        },
        operator: "equals".to_owned(),
        value: Some(serde_json::json!("Beta").to_string()),
    });

    let result = query_database(&conn, &request).unwrap();

    assert!(result.rows.is_empty());
    assert_eq!(result.total_count, 0);
}

fn property(conn: &Connection, kind: &str, values: &[Option<JsonValue>]) {
    conn.execute(
            "INSERT INTO db_properties (database_id, property_id, position, name, property_type, page_visibility, config_json) VALUES ('01J00000000000000000000000', ?1, 0, ?1, ?1, 'alwaysShow', '{}')",
            [kind],
        ).unwrap();
    for (index, value) in values.iter().enumerate() {
        let Some(value) = value else { continue };
        let decimal = value.get("decimal").and_then(JsonValue::as_str);
        conn.execute(
                "INSERT INTO db_values (database_id, note_id, property_id, value_type, canonical_json, text_value, text_sort_key, decimal_value, decimal_sort_key, bool_value, date_start_key, source_revision) VALUES ('01J00000000000000000000000', ?1, ?2, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'record')",
                params![
                    format!("01J0000000000000000000000{}", index + 1), kind,
                    value.to_string(), value.get("value").and_then(JsonValue::as_str),
                    value.get("value").and_then(JsonValue::as_str).map(|value| value.to_lowercase().into_bytes()),
                    decimal, decimal.and_then(decimal_sort_key),
                    value.get("checked").and_then(JsonValue::as_bool).map(i64::from),
                    value.get("dateKey").and_then(JsonValue::as_i64),
                ],
            ).unwrap();
    }
}

#[test]
fn temporary_search_preserves_literal_matches_paging_and_board_counts() {
    let conn = connection();
    conn.execute(
        "UPDATE notes SET title = 'Cyrillic Акт 100%_\\' WHERE title IN ('Alpha', 'Beta')",
        [],
    )
    .unwrap();
    conn.execute(
        "UPDATE db_members SET title_sort_key = ?1 WHERE note_id IN (SELECT id FROM notes WHERE title LIKE 'Cyrillic%')",
        ["cyrillic акт 100%_\\".as_bytes()],
    )
    .unwrap();
    let ids = [
        "01J00000000000000000000001",
        "01J00000000000000000000002",
        "01J00000000000000000000003",
    ];
    let database = "01J00000000000000000000000";
    for (db, id, prop, text) in [
        (database, ids[0], "text", "100%_\\ duplicate match"),
        (
            database,
            ids[2],
            "text",
            "Property needle Акт 100%_\\ O'Reilly",
        ),
        (database, ids[2], "url", "Second 100%_\\ hit"),
        ("other-database", ids[1], "text", "Property needle"),
        (database, "nonmember", "text", "Property needle"),
    ] {
        conn.execute(
            "INSERT INTO db_values_fts VALUES (?1, ?2, ?3, ?4)",
            params![db, id, prop, text],
        )
        .unwrap();
    }

    let mut request = request(
        None,
        DatabasePageRequest {
            limit: 1,
            cursor: None,
        },
    );
    for (search, expected) in [
        ("  cYRILLIC  ", &ids[..2]),
        ("Акт", &ids[..]),
        ("акт", &ids[..0]),
        ("100%_\\", &ids[..]),
        ("%", &ids[..]),
        ("_", &ids[..]),
        ("\\", &ids[..]),
        ("ty NEED", &ids[2..]),
        ("O'Reilly", &ids[2..]),
        ("   ", &ids[..]),
        ("100%_\\x", &ids[..0]),
    ] {
        request.search = Some(search.to_owned());
        request.page.cursor = None;
        let mut actual = Vec::new();
        loop {
            let result = query_database(&conn, &request).unwrap();
            assert_eq!(result.total_count, expected.len() as u64, "{search}");
            assert!(result.rows.len() <= 1, "{search}");
            actual.extend(result.rows.into_iter().map(|row| row.note_id));
            request.page.cursor = result.next_cursor;
            if request.page.cursor.is_none() {
                break;
            }
            assert!(actual.len() < expected.len(), "extra cursor for {search}");
        }
        assert_eq!(actual, expected, "{search}");
    }

    property(
        &conn,
        "text",
        &[
            Some(serde_json::json!({"value": "Lane A"})),
            Some(serde_json::json!({"value": "Lane B"})),
            Some(serde_json::json!({"value": "Lane A"})),
        ],
    );
    let field = DatabaseFieldRef::Property {
        property_id: "text".to_owned(),
    };
    request.search = Some("100%_\\".to_owned());
    let groups = aggregate_database(
        &conn,
        &DatabaseAggregateRequest {
            expected_generation: 1,
            database_id: database.to_owned(),
            source: request.source.clone(),
            category: Some(field.clone()),
            measure: None,
            aggregation: "count".to_owned(),
            search: request.search.clone(),
            limit: 1,
            context_page_id: None,
        },
    )
    .unwrap();
    assert_eq!(groups.total_count, 3);
    assert_eq!(groups.groups.len(), 1);
    assert_eq!(groups.groups[0].key, "Lane A");
    assert_eq!(groups.groups[0].count, 2);

    request.filter = Some(DatabaseFilterNode::Condition {
        field: field.clone(),
        operator: "equals".to_owned(),
        value: Some(serde_json::json!("Lane A").to_string()),
    });
    request.sorts = Some(vec![DatabaseSortSpec {
        field,
        direction: "desc".to_owned(),
        nulls: "last".to_owned(),
    }]);
    let first = query_database(&conn, &request).unwrap();
    assert_eq!(first.total_count, 2);
    assert_eq!(first.rows[0].note_id, ids[0]);
    request.page.cursor = Some(first.next_cursor.unwrap());
    let second = query_database(&conn, &request).unwrap();
    assert_eq!(second.total_count, 2);
    assert_eq!(second.rows[0].note_id, ids[2]);
    assert!(second.next_cursor.is_none());
    request.search = Some("needle".to_owned());
    assert_eq!(
        query_database(&conn, &request).unwrap_err().code,
        "staleCursor"
    );
}

fn sorted_request(kind: &str, direction: &str, nulls: &str) -> DatabaseQueryRequest {
    let mut request = request(
        None,
        DatabasePageRequest {
            limit: 1,
            cursor: None,
        },
    );
    request.source = DatabaseQuerySource::Inline {
        spec: DatabaseQuerySpec {
            filter: None,
            sorts: vec![DatabaseSortSpec {
                field: DatabaseFieldRef::Property {
                    property_id: kind.to_owned(),
                },
                direction: direction.to_owned(),
                nulls: nulls.to_owned(),
            }],
        },
    };
    request
}

fn all_pages(conn: &Connection, mut request: DatabaseQueryRequest) -> Vec<String> {
    let mut titles = Vec::new();
    for _ in 0..10 {
        let page = query_database(conn, &request).unwrap();
        titles.extend(page.rows.into_iter().map(|row| row.title));
        request.page.cursor = page.next_cursor;
        if request.page.cursor.is_none() {
            return titles;
        }
    }
    panic!("pagination did not terminate");
}

#[test]
fn typed_pagination_preserves_nulls_and_every_row_in_both_directions() {
    for (kind, low, high) in [
        (
            "number",
            serde_json::json!({"decimal":"-1.23"}),
            serde_json::json!({"decimal":"-1.2"}),
        ),
        (
            "text",
            serde_json::json!({"value":""}),
            serde_json::json!({"value":"z"}),
        ),
        (
            "checkbox",
            serde_json::json!({"checked":false}),
            serde_json::json!({"checked":true}),
        ),
        (
            "date",
            serde_json::json!({"dateKey":-200}),
            serde_json::json!({"dateKey":-100}),
        ),
    ] {
        let conn = connection();
        property(&conn, kind, &[None, Some(high), Some(low)]);
        for (direction, nulls, expected) in [
            ("asc", "first", vec!["Alpha", "Gamma", "Beta"]),
            ("asc", "last", vec!["Gamma", "Beta", "Alpha"]),
            ("desc", "first", vec!["Alpha", "Beta", "Gamma"]),
            ("desc", "last", vec!["Beta", "Gamma", "Alpha"]),
        ] {
            assert_eq!(
                all_pages(&conn, sorted_request(kind, direction, nulls)),
                expected,
                "{kind} {direction} nulls {nulls}"
            );
        }
    }
}

#[test]
fn pagination_applies_secondary_sorts_before_the_note_id_tie_breaker() {
    for values in [vec![], vec![Some(serde_json::json!({"value":"same"})); 3]] {
        let conn = connection();
        property(&conn, "text", &values);
        let mut request = sorted_request("text", "asc", "last");
        let DatabaseQuerySource::Inline { spec } = &mut request.source else {
            unreachable!()
        };
        spec.sorts.push(DatabaseSortSpec {
            field: DatabaseFieldRef::System {
                field: "title".to_owned(),
            },
            direction: "desc".to_owned(),
            nulls: "last".to_owned(),
        });
        assert_eq!(all_pages(&conn, request), ["Gamma", "Beta", "Alpha"]);
    }
}

#[test]
fn number_filters_use_exact_normalized_values() {
    let conn = connection();
    property(
        &conn,
        "number",
        &[
            Some(serde_json::json!({"decimal":"-1.200"})),
            Some(serde_json::json!({"decimal":"-1.23"})),
            Some(serde_json::json!({"decimal":"90071992547409931234567890.125"})),
        ],
    );
    for (operator, operand, expected) in [
        ("equals", "-12e-1", vec!["Alpha"]),
        ("notEquals", "-1.2", vec!["Beta", "Gamma"]),
        ("lessThan", "-1.2", vec!["Beta"]),
        (
            "greaterThan",
            "90071992547409931234567890.12",
            vec!["Gamma"],
        ),
    ] {
        let request = request(
            Some(DatabaseFilterNode::Condition {
                field: DatabaseFieldRef::Property {
                    property_id: "number".to_owned(),
                },
                operator: operator.to_owned(),
                value: Some(serde_json::json!(operand).to_string()),
            }),
            DatabasePageRequest {
                limit: 1,
                cursor: None,
            },
        );
        assert_eq!(all_pages(&conn, request), expected);
    }
    let invalid = request(
        Some(DatabaseFilterNode::Condition {
            field: DatabaseFieldRef::Property {
                property_id: "number".to_owned(),
            },
            operator: "equals".to_owned(),
            value: Some(serde_json::json!("not a number").to_string()),
        }),
        DatabasePageRequest {
            limit: 1,
            cursor: None,
        },
    );
    assert_eq!(
        query_database(&conn, &invalid).unwrap_err().code,
        "invalidOperand"
    );
}

#[test]
fn malformed_cursor_keys_are_rejected_instead_of_silently_truncated() {
    let conn = connection();
    let mut request = request(
        None,
        DatabasePageRequest {
            limit: 1,
            cursor: None,
        },
    );
    let first = query_database(&conn, &request).unwrap();
    let projection = projection_version(&conn).unwrap();
    let DatabaseQuerySource::Inline { spec } = &request.source else {
        unreachable!()
    };
    let hash = query_hash(&request, spec).unwrap();
    let cursor = decode_cursor(&first.next_cursor.unwrap(), &projection, &hash).unwrap();
    for keys in [
        serde_json::json!([]),
        serde_json::json!([{"Blob":[256]}]),
        serde_json::json!([{"Blob":[-1]}]),
    ] {
        let mut value = serde_json::to_value(&cursor).unwrap();
        value["lastSortKeys"] = keys;
        request.page.cursor = Some(
            serde_json::to_vec(&value)
                .unwrap()
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect(),
        );
        assert_eq!(
            query_database(&conn, &request).unwrap_err().code,
            "staleCursor"
        );
    }
}

#[test]
fn text_filters_treat_like_metacharacters_as_literal_text() {
    let conn = connection();
    property(
        &conn,
        "text",
        &[
            Some(serde_json::json!({"value":"100%_\\done"})),
            Some(serde_json::json!({"value":"100xxdone"})),
        ],
    );
    conn.execute(
        "UPDATE notes SET title = '100%_\\done' WHERE title = 'Alpha'",
        [],
    )
    .unwrap();
    for field in [
        DatabaseFieldRef::System {
            field: "title".to_owned(),
        },
        DatabaseFieldRef::Property {
            property_id: "text".to_owned(),
        },
    ] {
        for (operator, operand) in [("contains", "%_\\"), ("startsWith", "100%_\\")] {
            let page = query_database(
                &conn,
                &request(
                    Some(DatabaseFilterNode::Condition {
                        field: field.clone(),
                        operator: operator.to_owned(),
                        value: Some(serde_json::json!(operand).to_string()),
                    }),
                    DatabasePageRequest {
                        limit: 20,
                        cursor: None,
                    },
                ),
            )
            .unwrap();
            assert_eq!(page.rows.len(), 1);
            assert_eq!(page.rows[0].title, "100%_\\done");
        }
    }
}

#[test]
fn diagnostics_retain_their_source_path_and_message() {
    let conn = connection();
    conn.execute("INSERT INTO db_diagnostics (diagnostic_id, scope_kind, scope_key, code, severity, details_json, first_seen_at, last_seen_at) VALUES ('diagnostic', 'vault', 'Database/ambd.json', 'brokenManifest', 'error', ?1, 0, 0)",
            [serde_json::json!({"path":"Database/ambd.json", "message":"Invalid JSON"}).to_string()]).unwrap();
    let page = query_database(
        &conn,
        &request(
            None,
            DatabasePageRequest {
                limit: 20,
                cursor: None,
            },
        ),
    )
    .unwrap();
    assert_eq!(page.diagnostics[0].path, "Database/ambd.json");
    assert_eq!(page.diagnostics[0].message, "Invalid JSON");
}

#[test]
fn keyset_pagination_has_no_duplicates() {
    let conn = connection();
    let first = query_database(
        &conn,
        &request(
            None,
            DatabasePageRequest {
                limit: 2,
                cursor: None,
            },
        ),
    )
    .unwrap();
    assert_eq!(
        first
            .rows
            .iter()
            .map(|row| row.title.as_str())
            .collect::<Vec<_>>(),
        ["Alpha", "Beta"]
    );
    let second = query_database(
        &conn,
        &request(
            None,
            DatabasePageRequest {
                limit: 2,
                cursor: first.next_cursor,
            },
        ),
    )
    .unwrap();
    assert_eq!(
        second
            .rows
            .iter()
            .map(|row| row.title.as_str())
            .collect::<Vec<_>>(),
        ["Gamma"]
    );
}

#[test]
fn filter_operands_are_bound_and_fts_or_sql_syntax_is_not_executed() {
    let conn = connection();
    let filter = DatabaseFilterNode::Condition {
        field: DatabaseFieldRef::System {
            field: "title".to_owned(),
        },
        operator: "equals".to_owned(),
        value: Some("\"Alpha' OR 1=1 --\"".to_owned()),
    };
    let result = query_database(
        &conn,
        &request(
            Some(filter),
            DatabasePageRequest {
                limit: 20,
                cursor: None,
            },
        ),
    )
    .unwrap();
    assert!(result.rows.is_empty());
}

#[test]
fn cursor_is_invalidated_by_projection_epoch() {
    let conn = connection();
    let first = query_database(
        &conn,
        &request(
            None,
            DatabasePageRequest {
                limit: 1,
                cursor: None,
            },
        ),
    )
    .unwrap();
    conn.execute(
            "UPDATE index_metadata SET value = '01J0000000000000000000000A' WHERE key = 'database_projection_epoch'",
            [],
        )
        .unwrap();
    let error = query_database(
        &conn,
        &request(
            None,
            DatabasePageRequest {
                limit: 1,
                cursor: first.next_cursor,
            },
        ),
    )
    .unwrap_err();
    assert_eq!(error.code, "staleCursor");
}

#[test]
fn st09_date_multiselect_relation_filters() {
    let conn = connection();

    // 1. Test date filters
    let (d1, _) = crate::database::projection::date_key("2026-01-01");
    let (d2, _) = crate::database::projection::date_key("2026-06-01");
    let (d3, _) = crate::database::projection::date_key("2026-12-01");
    property(
        &conn,
        "date",
        &[
            Some(serde_json::json!({ "dateKey": d1.unwrap() })),
            Some(serde_json::json!({ "dateKey": d2.unwrap() })),
            Some(serde_json::json!({ "dateKey": d3.unwrap() })),
        ],
    );

    for (operator, operand, expected) in [
        ("equals", "2026-06-01", vec!["Beta"]),
        ("notEquals", "2026-06-01", vec!["Alpha", "Gamma"]),
        ("greaterThan", "2026-05-01", vec!["Beta", "Gamma"]),
        ("lessThan", "2026-05-01", vec!["Alpha"]),
    ] {
        let req = request(
            Some(DatabaseFilterNode::Condition {
                field: DatabaseFieldRef::Property {
                    property_id: "date".to_owned(),
                },
                operator: operator.to_owned(),
                value: Some(serde_json::json!(operand).to_string()),
            }),
            DatabasePageRequest {
                limit: 10,
                cursor: None,
            },
        );
        assert_eq!(all_pages(&conn, req), expected, "date operator {operator}");
    }

    // 2. Test multiselect filter (contains)
    conn.execute(
            "INSERT INTO db_properties (database_id, property_id, position, name, property_type, page_visibility, config_json) VALUES ('01J00000000000000000000000', 'tags', 1, 'tags', 'multiselect', 'alwaysShow', '{}')",
            [],
        ).unwrap();
    // Alpha: opt_a, opt_b
    // Beta: opt_b, opt_c
    // Gamma: opt_c
    for (note_id, opt_id) in [
        ("01J00000000000000000000001", "opt_a"),
        ("01J00000000000000000000001", "opt_b"),
        ("01J00000000000000000000002", "opt_b"),
        ("01J00000000000000000000002", "opt_c"),
        ("01J00000000000000000000003", "opt_c"),
    ] {
        conn.execute(
                "INSERT INTO db_values (database_id, note_id, property_id, value_type, canonical_json, source_revision) VALUES ('01J00000000000000000000000', ?1, 'tags', 'multiselect', '[]', 'record')",
                params![note_id],
            ).ok();
        conn.execute(
                "INSERT INTO db_value_options (database_id, note_id, property_id, option_id, position) VALUES ('01J00000000000000000000000', ?1, 'tags', ?2, 0)",
                params![note_id, opt_id],
            ).unwrap();
    }

    for (operand, expected) in [
        ("opt_a", vec!["Alpha"]),
        ("opt_b", vec!["Alpha", "Beta"]),
        ("opt_c", vec!["Beta", "Gamma"]),
    ] {
        let req = request(
            Some(DatabaseFilterNode::Condition {
                field: DatabaseFieldRef::Property {
                    property_id: "tags".to_owned(),
                },
                operator: "contains".to_owned(),
                value: Some(serde_json::json!(operand).to_string()),
            }),
            DatabasePageRequest {
                limit: 10,
                cursor: None,
            },
        );
        assert_eq!(
            all_pages(&conn, req),
            expected,
            "multiselect contains {operand}"
        );
    }

    // 3. Test relation filter (contains)
    conn.execute(
            "INSERT INTO db_properties (database_id, property_id, position, name, property_type, page_visibility, config_json) VALUES ('01J00000000000000000000000', 'rel', 2, 'rel', 'relation', 'alwaysShow', '{}')",
            [],
        ).unwrap();
    // Alpha -> Beta (01J00000000000000000000002)
    // Gamma -> Beta (01J00000000000000000000002)
    for note_id in ["01J00000000000000000000001", "01J00000000000000000000003"] {
        conn.execute(
                "INSERT INTO db_values (database_id, note_id, property_id, value_type, canonical_json, source_revision) VALUES ('01J00000000000000000000000', ?1, 'rel', 'relation', '[]', 'record')",
                params![note_id],
            ).ok();
        conn.execute(
                "INSERT INTO db_relation_edges (source_database_id, source_note_id, property_id, target_note_id, position, target_state) VALUES ('01J00000000000000000000000', ?1, 'rel', '01J00000000000000000000002', 0, 'linked')",
                params![note_id],
            ).unwrap();
    }

    let req = request(
        Some(DatabaseFilterNode::Condition {
            field: DatabaseFieldRef::Property {
                property_id: "rel".to_owned(),
            },
            operator: "contains".to_owned(),
            value: Some(serde_json::json!("01J00000000000000000000002").to_string()),
        }),
        DatabasePageRequest {
            limit: 10,
            cursor: None,
        },
    );
    assert_eq!(
        all_pages(&conn, req),
        vec!["Alpha", "Gamma"],
        "relation contains target"
    );
}
#[test]
fn review_select_filter_sent_by_frontend_is_accepted() {
    let mut bindings = Vec::new();
    let result = compile_property_condition(
        "select",
        "p",
        "contains",
        Some(serde_json::json!("option-id")),
        &mut bindings,
    );
    assert!(result.is_ok(), "frontend operator rejected: {result:?}");
}

#[test]
fn every_registered_operator_compiles_for_its_field_kind() {
    for (kind, operators) in crate::database::filter_operators::REGISTRY {
        if *kind == "system" {
            continue;
        }
        let operand = match *kind {
            "number" => serde_json::json!("1"),
            "date" => serde_json::json!("2026-01-01"),
            "checkbox" => serde_json::json!("true"),
            _ => serde_json::json!("x"),
        };
        for operator in *operators {
            let mut bindings = Vec::new();
            let result = compile_property_condition(
                kind,
                "p",
                operator,
                Some(operand.clone()),
                &mut bindings,
            );
            assert!(result.is_ok(), "{kind} {operator}: {result:?}");
        }
    }
}

#[test]
fn inclusive_bounds_and_is_not_cover_equal_and_empty_rows() {
    let conn = connection();
    property(
        &conn,
        "number",
        &[
            Some(serde_json::json!({"decimal":"1"})),
            Some(serde_json::json!({"decimal":"2"})),
            None,
        ],
    );
    let ask = |operator: &str, operand: &str| {
        all_pages(
            &conn,
            request(
                Some(DatabaseFilterNode::Condition {
                    field: DatabaseFieldRef::Property {
                        property_id: "number".to_owned(),
                    },
                    operator: operator.to_owned(),
                    value: Some(serde_json::json!(operand).to_string()),
                }),
                DatabasePageRequest {
                    limit: 10,
                    cursor: None,
                },
            ),
        )
    };
    assert_eq!(ask("greaterOrEqual", "2"), ["Beta"]);
    assert_eq!(ask("lessOrEqual", "1"), ["Alpha"]);
    // "Is not 1" keeps the row that has no value at all.
    assert_eq!(ask("notEquals", "1"), ["Beta", "Gamma"]);
    // Legacy spellings keep working.
    assert_eq!(ask("gte", "2"), ["Beta"]);
    assert_eq!(ask("isNot", "1"), ["Beta", "Gamma"]);
}

#[test]
fn a_current_page_filter_matches_only_the_given_page_and_never_everything() {
    let conn = connection();
    // Alpha is linked to page ...9 through a relation edge.
    conn.execute(
        "INSERT INTO db_properties (database_id, property_id, position, name, property_type, page_visibility, config_json) VALUES ('01J00000000000000000000000', 'rel', 2, 'rel', 'relation', 'alwaysShow', '{}')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO db_relation_edges (source_database_id, source_note_id, property_id, target_note_id, position, target_state) VALUES ('01J00000000000000000000000', '01J00000000000000000000001', 'rel', '01J00000000000000000000009', 0, 'linked')",
        [],
    )
    .unwrap();
    let filter = DatabaseFilterNode::Condition {
        field: DatabaseFieldRef::Property {
            property_id: "rel".to_owned(),
        },
        operator: "contains".to_owned(),
        value: Some(serde_json::json!(CURRENT_PAGE_OPERAND).to_string()),
    };
    let ask = |context: Option<&str>| {
        let mut req = request(
            Some(filter.clone()),
            DatabasePageRequest {
                limit: 10,
                cursor: None,
            },
        );
        req.context_page_id = context.map(str::to_owned);
        query_database(&conn, &req)
    };
    let page = ask(Some("01J00000000000000000000009")).unwrap();
    assert_eq!(
        page.rows
            .iter()
            .map(|row| row.title.as_str())
            .collect::<Vec<_>>(),
        ["Alpha"]
    );
    // Another page: nothing links to it.
    assert!(ask(Some("01J00000000000000000000008"))
        .unwrap()
        .rows
        .is_empty());
    // No page: an error, not every record.
    assert_eq!(ask(None).unwrap_err().code, "missingPageContext");
    assert_eq!(
        ask(Some("not-an-id")).unwrap_err().code,
        "invalidContextPage"
    );
}

fn manual_request(order: &[&str], sorts: Option<Vec<DatabaseSortSpec>>) -> DatabaseQueryRequest {
    let mut request = request(
        None,
        DatabasePageRequest {
            limit: 1,
            cursor: None,
        },
    );
    request.manual_order = Some(order.iter().map(|id| (*id).to_owned()).collect());
    request.sorts = sorts;
    request
}

#[test]
fn manual_order_comes_first_across_pages_and_unplaced_rows_follow_by_title() {
    let conn = connection();
    // Gamma first, Beta second; Alpha was never placed and keeps the title order after them.
    let order = ["01J00000000000000000000003", "01J00000000000000000000002"];
    assert_eq!(
        all_pages(&conn, manual_request(&order, None)),
        vec!["Gamma", "Beta", "Alpha"]
    );
    // An ID of a row that no longer exists is skipped without a trace.
    let order = ["01J000000000000000000000ZZ", "01J00000000000000000000002"];
    assert_eq!(
        all_pages(&conn, manual_request(&order, None)),
        vec!["Beta", "Alpha", "Gamma"]
    );
}

#[test]
fn an_active_sort_overrides_the_manual_order_without_dropping_it() {
    let conn = connection();
    let order = ["01J00000000000000000000003", "01J00000000000000000000002"];
    let by_title = vec![DatabaseSortSpec {
        field: DatabaseFieldRef::System {
            field: "title".to_owned(),
        },
        direction: "asc".to_owned(),
        nulls: "last".to_owned(),
    }];
    assert_eq!(
        all_pages(&conn, manual_request(&order, Some(by_title))),
        vec!["Alpha", "Beta", "Gamma"]
    );
}

struct DisposableVault(std::path::PathBuf);

impl DisposableVault {
    fn new(prefix: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("{prefix}-{}", ulid::Ulid::generate()));
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn path(&self) -> &std::path::Path {
        &self.0
    }
}

impl Drop for DisposableVault {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

const PROJECTS_DB_ID: &str = "01J00000000000000000000010";
const TASKS_DB_ID: &str = "01J00000000000000000000020";
const PROJECT_TASKS_PROP_ID: &str = "01J00000000000000000000030";
const TASK_PROJECT_PROP_ID: &str = "01J00000000000000000000040";
const PROJECT_ONE_WAY_PROP_ID: &str = "01J00000000000000000000050";
const PROJECT_A_ID: &str = "01J00000000000000000000101";
const PROJECT_B_ID: &str = "01J00000000000000000000102";
const TASK_1_ID: &str = "01J00000000000000000000201";
const TASK_2_ID: &str = "01J00000000000000000000202";
const TASK_MISSING_ID: &str = "01J00000000000000000000203";

// Use identical property definitions for the projected and file-backed fixtures.
fn project_relations() -> [(&'static str, &'static str, JsonValue); 2] {
    [
        (
            PROJECTS_DB_ID,
            "Projects",
            serde_json::json!({
                "type": "relation", "id": PROJECT_TASKS_PROP_ID, "name": "Tasks",
                "pageVisibility": "alwaysShow", "yamlBinding": {"key": "tasks", "direction": "twoWay"},
                "config": {"targetDatabaseId": TASKS_DB_ID, "maxItems": null, "inversePropertyId": TASK_PROJECT_PROP_ID}
            }),
        ),
        (
            TASKS_DB_ID,
            "Tasks",
            serde_json::json!({
                "type": "relation", "id": TASK_PROJECT_PROP_ID, "name": "Project",
                "pageVisibility": "alwaysShow", "yamlBinding": {"key": "project", "direction": "twoWay"},
                "config": {"targetDatabaseId": PROJECTS_DB_ID, "maxItems": 1, "inversePropertyId": PROJECT_TASKS_PROP_ID}
            }),
        ),
    ]
}

fn two_way_relation_connection() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    for (db_id, name, property) in project_relations() {
        conn.execute(
            "INSERT INTO db_databases (database_id, container_path, name, locked, format_version, manifest_revision, projection_state) VALUES (?1, ?2, ?2, 0, 1, 'manifest', 'healthy')",
            params![db_id, name],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO db_properties (database_id, property_id, position, name, property_type, page_visibility, config_json) VALUES (?1, ?2, 0, ?3, 'relation', 'alwaysShow', ?4)",
            params![db_id, property["id"].as_str().unwrap(), property["name"].as_str().unwrap(), property["config"].to_string()],
        ).unwrap();
    }
    for (db_id, note_id, title) in [
        (PROJECTS_DB_ID, PROJECT_A_ID, "Project A"),
        (PROJECTS_DB_ID, PROJECT_B_ID, "Project B"),
        (TASKS_DB_ID, TASK_1_ID, "Task 1"),
        (TASKS_DB_ID, TASK_2_ID, "Task 2"),
        (TASKS_DB_ID, TASK_MISSING_ID, "Task Missing"),
    ] {
        conn.execute(
            "INSERT INTO notes (id, path, title, mtime, size, content, word_count, created_at, updated_at) VALUES (?1, ?2, ?3, 0, 0, '', 0, 0, 0)",
            params![note_id, format!("{title}.md"), title],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO db_members (database_id, note_id, relative_path, category_path, depth, title_sort_key) VALUES (?1, ?2, ?3, '[]', 0, ?4)",
            params![
                db_id,
                note_id,
                format!("{title}.md"),
                title.to_lowercase().into_bytes()
            ],
        )
        .unwrap();
    }
    conn.execute(
        "INSERT INTO index_metadata (key, value) VALUES ('database_projection_epoch', '01J00000000000000000000009'), ('database_projection_seq', '0')",
        [],
    )
    .unwrap();
    conn
}

fn db_request(database_id: &str, filter: Option<DatabaseFilterNode>) -> DatabaseQueryRequest {
    DatabaseQueryRequest {
        database_id: database_id.to_owned(),
        ..request(
            filter,
            DatabasePageRequest {
                limit: 20,
                cursor: None,
            },
        )
    }
}

fn row_relation_targets(
    result: &DatabaseQueryResult,
    note_id: &str,
    property_id: &str,
) -> Option<Vec<String>> {
    let row = result.rows.iter().find(|row| row.note_id == note_id)?;
    let values: JsonValue = serde_json::from_str(&row.values_json).unwrap();
    let targets = values.get(property_id)?.get("targetNoteIds")?.as_array()?;
    Some(
        targets
            .iter()
            .map(|item| item.as_str().unwrap().to_owned())
            .collect(),
    )
}

#[test]
fn reciprocal_relation_reads_pin_ordering_missing_filter_one_way_none_and_empty_page() {
    let conn = two_way_relation_connection();
    // Insert Task 1 with position 2 and Task 2 with position 0, plus a missing edge at position 1.
    // Reciprocal ordering must follow `ORDER BY position` (Task 2 before Task 1) and skip `missing`.
    for (source_note_id, position, target_state) in [
        (TASK_1_ID, 2_i64, "resolved"),
        (TASK_MISSING_ID, 1_i64, "missing"),
        (TASK_2_ID, 0_i64, "resolved"),
    ] {
        conn.execute(
            "INSERT INTO db_relation_edges (source_database_id, source_note_id, property_id, target_note_id, position, target_state) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                TASKS_DB_ID,
                source_note_id,
                TASK_PROJECT_PROP_ID,
                PROJECT_A_ID,
                position,
                target_state
            ],
        )
        .unwrap();
    }
    // Also add a valid one-way relation property without inversePropertyId.
    conn.execute(
        "INSERT INTO db_properties (database_id, property_id, position, name, property_type, page_visibility, config_json) VALUES (?1, ?2, 1, 'Reference', 'relation', 'alwaysShow', ?3)",
        params![
            PROJECTS_DB_ID,
            PROJECT_ONE_WAY_PROP_ID,
            serde_json::json!({
                "targetDatabaseId": TASKS_DB_ID,
                "maxItems": null,
                "inversePropertyId": null
            })
            .to_string(),
        ],
    )
    .unwrap();

    let result = query_database(&conn, &db_request(PROJECTS_DB_ID, None)).unwrap();
    assert_eq!(result.rows.len(), 2);
    assert_eq!(
        row_relation_targets(&result, PROJECT_A_ID, PROJECT_TASKS_PROP_ID),
        Some(vec![TASK_2_ID.to_owned(), TASK_1_ID.to_owned()])
    );
    // Project B has no reciprocal edges; the one-way property adds no reciprocal entries either.
    assert_eq!(
        row_relation_targets(&result, PROJECT_B_ID, PROJECT_TASKS_PROP_ID),
        None
    );
    assert_eq!(
        row_relation_targets(&result, PROJECT_A_ID, PROJECT_ONE_WAY_PROP_ID),
        None
    );

    // A mirrored value keeps its order. Append only missing reciprocal targets.
    conn.execute(
        "INSERT INTO db_values (database_id, note_id, property_id, value_type, canonical_json, source_revision) VALUES (?1, ?2, ?3, 'relation', ?4, 'record')",
        params![PROJECTS_DB_ID, PROJECT_A_ID, PROJECT_TASKS_PROP_ID,
            serde_json::json!({"type": "relation", "targetNoteIds": [TASK_1_ID]}).to_string()],
    ).unwrap();
    let merged = query_database(&conn, &db_request(PROJECTS_DB_ID, None)).unwrap();
    assert_eq!(
        row_relation_targets(&merged, PROJECT_A_ID, PROJECT_TASKS_PROP_ID),
        Some(vec![TASK_1_ID.to_owned(), TASK_2_ID.to_owned()])
    );

    // Empty result page succeeds without issuing an empty IN() clause.
    let empty_filter = DatabaseFilterNode::Condition {
        field: DatabaseFieldRef::System {
            field: "title".to_owned(),
        },
        operator: "equals".to_owned(),
        value: Some(serde_json::json!("No Such Project").to_string()),
    };
    let empty = query_database(&conn, &db_request(PROJECTS_DB_ID, Some(empty_filter))).unwrap();
    assert!(empty.rows.is_empty());
    assert_eq!(empty.total_count, 0);

    // A database with no relation properties at all succeeds cleanly.
    let plain_conn = connection();
    let plain =
        query_database(&plain_conn, &db_request("01J00000000000000000000000", None)).unwrap();
    assert_eq!(plain.rows.len(), 3);
}

#[test]
fn reciprocal_relation_projection_failures_surface_and_recover_without_mutating_durable_files() {
    use crate::database::failure::FailureReason;
    use crate::database::projection::rebuild_database_projection;
    use crate::index::{open_connection, sync_vault};

    let vault = DisposableVault::new("amby-f3-reciprocal");
    let projects_dir = vault.path().join("Projects");
    let tasks_dir = vault.path().join("Tasks");
    std::fs::create_dir_all(&projects_dir).unwrap();
    std::fs::create_dir_all(&tasks_dir).unwrap();

    let projects_manifest = projects_dir.join("Projects.json");
    let tasks_manifest = tasks_dir.join("Tasks.json");
    let project_note = projects_dir.join("Project A.md");
    let task_note = tasks_dir.join("Task 1.md");

    for (database_id, name, property) in project_relations() {
        let manifest = serde_json::json!({
            "format": "amby-database",
            "formatVersion": 2,
            "databaseId": database_id,
            "name": name,
            "locked": false,
            "membership": { "kind": "filesystem-descendants", "recursive": true },
            "properties": [property],
            "viewOrder": [],
            "defaultViewId": null,
            "templateOrder": [],
            "defaultTemplateId": null
        });
        std::fs::write(
            vault.path().join(name).join(format!("{name}.json")),
            serde_json::to_vec_pretty(&manifest).unwrap(),
        )
        .unwrap();
    }
    // Project A has no stored forward list; its reciprocal relation comes from Task 1's edge.
    std::fs::write(
        &project_note,
        format!("---\namby-id: {PROJECT_A_ID}\n---\n# Project A\n"),
    )
    .unwrap();
    std::fs::write(
        &task_note,
        format!("---\namby-id: {TASK_1_ID}\nproject:\n  - {PROJECT_A_ID}\n---\n# Task 1\n"),
    )
    .unwrap();

    let durable_paths = [
        &projects_manifest,
        &tasks_manifest,
        &project_note,
        &task_note,
    ];
    let before_bytes: Vec<Vec<u8>> = durable_paths
        .iter()
        .map(|path| std::fs::read(path).unwrap())
        .collect();

    let conn = open_connection(vault.path()).unwrap();
    sync_vault(&conn, vault.path()).unwrap();
    rebuild_database_projection(&conn, vault.path()).unwrap();

    // Baseline healthy read succeeds and resolves Task 1 on Project A.
    let healthy = query_database(&conn, &db_request(PROJECTS_DB_ID, None)).unwrap();
    assert_eq!(
        row_relation_targets(&healthy, PROJECT_A_ID, PROJECT_TASKS_PROP_ID),
        Some(vec![TASK_1_ID.to_owned()])
    );

    // Deterministic projection failure: edge table becomes unavailable.
    conn.execute("DROP TABLE db_relation_edges", []).unwrap();
    let failure = query_database(&conn, &db_request(PROJECTS_DB_ID, None)).unwrap_err();
    assert_eq!(failure.code, "queryFailed");
    assert_eq!(failure.reason(), FailureReason::Failed);
    let ipc_error: DatabaseError = failure.into();
    assert!(matches!(
        ipc_error,
        DatabaseError::Failed {
            ref code,
            reason: FailureReason::Failed,
            ..
        } if code == "queryFailed"
    ));

    // Durable files must remain byte-for-byte untouched.
    let after_bytes: Vec<Vec<u8>> = durable_paths
        .iter()
        .map(|path| std::fs::read(path).unwrap())
        .collect();
    assert_eq!(after_bytes, before_bytes);

    // Projection recovery restores the schema and rebuilds from durable files; reload succeeds.
    init_schema(&conn).unwrap();
    rebuild_database_projection(&conn, vault.path()).unwrap();
    let recovered = query_database(&conn, &db_request(PROJECTS_DB_ID, None)).unwrap();
    assert_eq!(
        row_relation_targets(&recovered, PROJECT_A_ID, PROJECT_TASKS_PROP_ID),
        Some(vec![TASK_1_ID.to_owned()])
    );
}

#[test]
fn reciprocal_relation_failure_does_not_return_partial_relation_on_prepare_or_iteration_errors() {
    // 1. Unavailable edge table when row already has a partial value in db_values must fail, not return partial.
    let conn = two_way_relation_connection();
    conn.execute(
        "INSERT INTO db_values (database_id, note_id, property_id, value_type, canonical_json, source_revision) VALUES (?1, ?2, ?3, 'relation', ?4, 'record')",
        params![
            PROJECTS_DB_ID,
            PROJECT_A_ID,
            PROJECT_TASKS_PROP_ID,
            serde_json::json!({ "type": "relation", "targetNoteIds": [TASK_1_ID] }).to_string(),
        ],
    )
    .unwrap();
    conn.execute("DROP TABLE db_relation_edges", []).unwrap();
    let err = query_database(&conn, &db_request(PROJECTS_DB_ID, None)).unwrap_err();
    assert_eq!(err.code, "queryFailed");
    assert!(err.message.contains("db_relation_edges"), "{}", err.message);

    // 2. Unavailable db_properties table on an unfiltered default-sorted query must fail.
    let conn = two_way_relation_connection();
    conn.execute("DROP TABLE db_properties", []).unwrap();
    let err = query_database(&conn, &db_request(PROJECTS_DB_ID, None)).unwrap_err();
    assert_eq!(err.code, "queryFailed");
    assert!(err.message.contains("db_properties"), "{}", err.message);

    // 3. Mid-iteration error on db_relation_edges (1st row succeeds, 2nd row raises runtime SQLite error)
    // must fail instead of returning a partial relation with only the 1st row.
    let conn = two_way_relation_connection();
    conn.execute("DROP TABLE db_relation_edges", []).unwrap();
    conn.execute_batch(
        "CREATE TABLE edge_backing (
            property_id TEXT NOT NULL,
            target_note_id TEXT NOT NULL,
            source_note_id TEXT NOT NULL,
            position INTEGER NOT NULL,
            target_state TEXT NOT NULL,
            guard_json TEXT NOT NULL
        );
        CREATE VIEW db_relation_edges AS
            SELECT
                property_id,
                target_note_id,
                CASE WHEN json(guard_json) IS NOT NULL THEN source_note_id END AS source_note_id,
                position,
                target_state
            FROM edge_backing;",
    )
    .unwrap();
    conn.execute(
        "INSERT INTO edge_backing VALUES (?1, ?2, ?3, 0, 'resolved', '{}')",
        params![TASK_PROJECT_PROP_ID, PROJECT_A_ID, TASK_1_ID],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO edge_backing VALUES (?1, ?2, ?3, 1, 'resolved', '{malformed')",
        params![TASK_PROJECT_PROP_ID, PROJECT_A_ID, TASK_2_ID],
    )
    .unwrap();
    let err = query_database(&conn, &db_request(PROJECTS_DB_ID, None)).unwrap_err();
    assert_eq!(err.code, "queryFailed");
    assert!(err.message.contains("malformed JSON"), "{}", err.message);

    // 4. Mid-iteration error on db_properties must also fail.
    let conn = two_way_relation_connection();
    conn.execute("DROP TABLE db_properties", []).unwrap();
    conn.execute_batch(
        "CREATE TABLE prop_backing (
            database_id TEXT NOT NULL,
            property_id TEXT NOT NULL,
            property_type TEXT NOT NULL,
            config_json TEXT NOT NULL,
            guard_json TEXT NOT NULL
        );
        CREATE VIEW db_properties AS
            SELECT
                database_id,
                property_id,
                property_type,
                CASE WHEN json(guard_json) IS NOT NULL THEN config_json END AS config_json
            FROM prop_backing;",
    )
    .unwrap();
    conn.execute(
        "INSERT INTO prop_backing VALUES (?1, ?2, 'relation', '{}', '{}')",
        params![PROJECTS_DB_ID, PROJECT_ONE_WAY_PROP_ID],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO prop_backing VALUES (?1, ?2, 'relation', '{}', '{malformed')",
        params![PROJECTS_DB_ID, PROJECT_TASKS_PROP_ID],
    )
    .unwrap();
    let err = query_database(&conn, &db_request(PROJECTS_DB_ID, None)).unwrap_err();
    assert_eq!(err.code, "queryFailed");
    assert!(err.message.contains("malformed JSON"), "{}", err.message);
}

#[test]
fn reciprocal_relation_malformed_row_values_fail() {
    // 1. Non-TEXT (BLOB) source_note_id in db_relation_edges fails decoding instead of unwrap_or_default().
    let conn = two_way_relation_connection();
    conn.execute("PRAGMA foreign_keys = OFF", []).unwrap();
    conn.execute(
        "INSERT INTO db_relation_edges (source_database_id, source_note_id, property_id, target_note_id, position, target_state) VALUES (?1, X'DEADBEEF', ?2, ?3, 0, 'resolved')",
        params![TASKS_DB_ID, TASK_PROJECT_PROP_ID, PROJECT_A_ID],
    )
    .unwrap();
    let err = query_database(&conn, &db_request(PROJECTS_DB_ID, None)).unwrap_err();
    assert_eq!(err.code, "queryFailed");

    // 2. Empty string source_note_id in db_relation_edges fails instead of being silently dropped.
    let conn = two_way_relation_connection();
    conn.execute("PRAGMA foreign_keys = OFF", []).unwrap();
    conn.execute(
        "INSERT INTO db_relation_edges (source_database_id, source_note_id, property_id, target_note_id, position, target_state) VALUES (?1, '', ?2, ?3, 0, 'resolved')",
        params![TASKS_DB_ID, TASK_PROJECT_PROP_ID, PROJECT_A_ID],
    )
    .unwrap();
    let err = query_database(&conn, &db_request(PROJECTS_DB_ID, None)).unwrap_err();
    assert_eq!(err.code, "queryFailed");

    // 3. Non-TEXT (BLOB) config_json in db_properties fails decoding instead of being skipped.
    let conn = two_way_relation_connection();
    conn.execute(
        "UPDATE db_properties SET config_json = X'DEADBEEF' WHERE database_id = ?1 AND property_id = ?2",
        params![PROJECTS_DB_ID, PROJECT_TASKS_PROP_ID],
    )
    .unwrap();
    let err = query_database(&conn, &db_request(PROJECTS_DB_ID, None)).unwrap_err();
    assert_eq!(err.code, "queryFailed");

    // 4. Malformed existing relation value in db_values when merging a reciprocal edge must fail.
    let conn = two_way_relation_connection();
    conn.execute(
        "INSERT INTO db_values (database_id, note_id, property_id, value_type, canonical_json, source_revision) VALUES (?1, ?2, ?3, 'relation', '{\"type\":\"relation\",\"targetNoteIds\":\"bad\"}', 'record')",
        params![PROJECTS_DB_ID, PROJECT_A_ID, PROJECT_TASKS_PROP_ID],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO db_relation_edges (source_database_id, source_note_id, property_id, target_note_id, position, target_state) VALUES (?1, ?2, ?3, ?4, 0, 'resolved')",
        params![TASKS_DB_ID, TASK_1_ID, TASK_PROJECT_PROP_ID, PROJECT_A_ID],
    )
    .unwrap();
    let err = query_database(&conn, &db_request(PROJECTS_DB_ID, None)).unwrap_err();
    assert_eq!(err.code, "queryFailed");
}

#[test]
fn reciprocal_relation_malformed_config_fails_while_optional_absence_stays_valid() {
    use crate::database::failure::FailureReason;

    // Valid optional absence cases (absent key, explicit null).
    for valid_config in [
        "{}",
        r#"{"targetDatabaseId":"01J00000000000000000000020","maxItems":null}"#,
        r#"{"targetDatabaseId":"01J00000000000000000000020","maxItems":null,"inversePropertyId":null}"#,
    ] {
        let conn = two_way_relation_connection();
        conn.execute(
            "UPDATE db_properties SET config_json = ?1 WHERE database_id = ?2 AND property_id = ?3",
            params![valid_config, PROJECTS_DB_ID, PROJECT_TASKS_PROP_ID],
        )
        .unwrap();
        let result = query_database(&conn, &db_request(PROJECTS_DB_ID, None)).unwrap();
        assert_eq!(result.rows.len(), 2, "valid config: {valid_config}");
    }

    // Malformed relation configurations violate docs/database-format.md and must fail.
    for malformed_config in [
        "{not-json",
        "[]",
        "null",
        "42",
        r#"{"targetDatabaseId":"01J00000000000000000000020","inversePropertyId":123}"#,
        r#"{"targetDatabaseId":"01J00000000000000000000020","inversePropertyId":true}"#,
        r#"{"targetDatabaseId":"01J00000000000000000000020","inversePropertyId":[]}"#,
        r#"{"targetDatabaseId":"01J00000000000000000000020","inversePropertyId":""}"#,
        r#"{"targetDatabaseId":"01J00000000000000000000020","inversePropertyId":"   "}"#,
    ] {
        let conn = two_way_relation_connection();
        conn.execute(
            "UPDATE db_properties SET config_json = ?1 WHERE database_id = ?2 AND property_id = ?3",
            params![malformed_config, PROJECTS_DB_ID, PROJECT_TASKS_PROP_ID],
        )
        .unwrap();
        let err = query_database(&conn, &db_request(PROJECTS_DB_ID, None)).unwrap_err();
        assert_eq!(
            err.code, "invalidRelationConfig",
            "malformed config: {malformed_config}"
        );
        assert_eq!(
            err.reason(),
            FailureReason::RelationInvalid,
            "malformed config: {malformed_config}"
        );
    }
}

fn counts() -> (u32, u32) {
    (
        COUNT_STATEMENTS.with(std::cell::Cell::get),
        RECIPROCAL_STATEMENTS.with(std::cell::Cell::get),
    )
}

fn page_request(conn: &Connection, search: Option<&str>) -> DatabaseQueryRequest {
    let _ = conn;
    let mut request = request(
        None,
        DatabasePageRequest {
            limit: 1,
            cursor: None,
        },
    );
    request.search = search.map(str::to_owned);
    request
}

fn recode_cursor(encoded: &str, edit: impl FnOnce(&mut JsonValue)) -> String {
    let bytes = (0..encoded.len() / 2)
        .map(|index| u8::from_str_radix(&encoded[index * 2..index * 2 + 2], 16).unwrap())
        .collect::<Vec<_>>();
    let mut value: JsonValue = serde_json::from_slice(&bytes).unwrap();
    edit(&mut value);
    serde_json::to_vec(&value)
        .unwrap()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[test]
fn next_pages_reuse_the_count_carried_by_the_cursor() {
    for search in [None, Some("a")] {
        let conn = connection();
        let mut request = page_request(&conn, search);
        let before = counts().0;
        let first = query_database(&conn, &request).unwrap();
        assert_eq!(first.total_count, 3);
        if search.is_none() {
            assert_eq!(counts().0, before + 1, "first page computes the count");
        }

        request.page.cursor = first.next_cursor.clone();
        let second = query_database(&conn, &request).unwrap();
        assert_eq!(second.total_count, 3);
        assert_eq!(second.rows.len(), 1);
        if search.is_none() {
            assert_eq!(counts().0, before + 1, "next page must not run the COUNT");
        }

        // An older cursor without the field still pages and recomputes the count.
        request.page.cursor = Some(recode_cursor(
            first.next_cursor.as_ref().unwrap(),
            |value| {
                value.as_object_mut().unwrap().remove("totalCount").unwrap();
            },
        ));
        let legacy = query_database(&conn, &request).unwrap();
        assert_eq!(legacy.total_count, 3);
        assert_eq!(legacy.rows[0].note_id, second.rows[0].note_id);
        if search.is_none() {
            assert_eq!(
                counts().0,
                before + 2,
                "a cursor without a count recomputes it"
            );
        }

        // A projection change still rejects the cursor, count or not.
        conn.execute(
            "UPDATE index_metadata SET value = '1' WHERE key = 'database_projection_seq'",
            [],
        )
        .unwrap();
        request.page.cursor = first.next_cursor;
        assert_eq!(
            query_database(&conn, &request).unwrap_err().code,
            "staleCursor"
        );
    }
}

#[test]
fn two_way_relation_properties_share_one_edge_statement_per_page() {
    let conn = two_way_relation_connection();
    const REVIEWS_PROP_ID: &str = "01J00000000000000000000060";
    const TASK_REVIEW_PROP_ID: &str = "01J00000000000000000000070";
    for (db_id, prop_id, name, config) in [
        (
            PROJECTS_DB_ID,
            REVIEWS_PROP_ID,
            "Reviews",
            serde_json::json!({"targetDatabaseId": TASKS_DB_ID, "maxItems": null, "inversePropertyId": TASK_REVIEW_PROP_ID}),
        ),
        (
            TASKS_DB_ID,
            TASK_REVIEW_PROP_ID,
            "Reviewed",
            serde_json::json!({"targetDatabaseId": PROJECTS_DB_ID, "maxItems": 1, "inversePropertyId": REVIEWS_PROP_ID}),
        ),
    ] {
        conn.execute(
            "INSERT INTO db_properties (database_id, property_id, position, name, property_type, page_visibility, config_json) VALUES (?1, ?2, 1, ?3, 'relation', 'alwaysShow', ?4)",
            params![db_id, prop_id, name, config.to_string()],
        )
        .unwrap();
    }
    // Edges of both properties interleave by position and mix in missing targets.
    for (property_id, source, target, position, state) in [
        (
            TASK_PROJECT_PROP_ID,
            TASK_1_ID,
            PROJECT_A_ID,
            2_i64,
            "resolved",
        ),
        (TASK_REVIEW_PROP_ID, TASK_2_ID, PROJECT_A_ID, 1, "resolved"),
        (TASK_PROJECT_PROP_ID, TASK_2_ID, PROJECT_A_ID, 0, "resolved"),
        (TASK_REVIEW_PROP_ID, TASK_1_ID, PROJECT_A_ID, 0, "resolved"),
        (
            TASK_PROJECT_PROP_ID,
            TASK_MISSING_ID,
            PROJECT_A_ID,
            1,
            "missing",
        ),
        (TASK_REVIEW_PROP_ID, TASK_1_ID, PROJECT_B_ID, 0, "resolved"),
        (
            TASK_REVIEW_PROP_ID,
            TASK_MISSING_ID,
            PROJECT_B_ID,
            1,
            "missing",
        ),
    ] {
        conn.execute(
            "INSERT INTO db_relation_edges (source_database_id, source_note_id, property_id, target_note_id, position, target_state) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![TASKS_DB_ID, source, property_id, target, position, state],
        )
        .unwrap();
    }
    let before = counts().1;
    let result = query_database(&conn, &db_request(PROJECTS_DB_ID, None)).unwrap();
    assert_eq!(counts().1, before + 1, "one reciprocal statement per page");
    let ids = |values: &[&str]| Some(values.iter().map(|id| (*id).to_owned()).collect::<Vec<_>>());
    assert_eq!(
        row_relation_targets(&result, PROJECT_A_ID, PROJECT_TASKS_PROP_ID),
        ids(&[TASK_2_ID, TASK_1_ID])
    );
    assert_eq!(
        row_relation_targets(&result, PROJECT_A_ID, REVIEWS_PROP_ID),
        ids(&[TASK_1_ID, TASK_2_ID])
    );
    assert_eq!(
        row_relation_targets(&result, PROJECT_B_ID, PROJECT_TASKS_PROP_ID),
        None
    );
    assert_eq!(
        row_relation_targets(&result, PROJECT_B_ID, REVIEWS_PROP_ID),
        ids(&[TASK_1_ID])
    );
}

#[test]
fn property_ids_absent_empty_and_subset_project_values_and_preserve_revision() {
    let conn = connection();
    property(
        &conn,
        "text",
        &[
            Some(serde_json::json!({"value": "Alpha text"})),
            Some(serde_json::json!({"value": "Beta text"})),
            Some(serde_json::json!({"value": "Gamma text"})),
        ],
    );
    property(
        &conn,
        "number",
        &[
            Some(serde_json::json!({"decimal": "10"})),
            Some(serde_json::json!({"decimal": "20"})),
            Some(serde_json::json!({"decimal": "30"})),
        ],
    );
    property(
        &conn,
        "checkbox",
        &[
            Some(serde_json::json!({"checked": true})),
            Some(serde_json::json!({"checked": false})),
            Some(serde_json::json!({"checked": true})),
        ],
    );
    for (id, rev) in [
        ("01J00000000000000000000001", "rev-1"),
        ("01J00000000000000000000002", "rev-2"),
        ("01J00000000000000000000003", "rev-3"),
    ] {
        conn.execute(
            "INSERT INTO db_record_revisions (database_id, note_id, revision) VALUES ('01J00000000000000000000000', ?1, ?2)",
            params![id, rev],
        )
        .unwrap();
    }

    // Serde round-trip: absent -> None, [] -> Some([]), ["text"] -> Some(["text"]).
    let base_json = serde_json::json!({
        "expectedGeneration": 1,
        "databaseId": "01J00000000000000000000000",
        "search": null,
        "sorts": null,
        "filter": null,
        "source": { "kind": "inline", "spec": { "filter": null, "sorts": [] } },
        "page": { "limit": 20, "cursor": null }
    });
    let parsed_absent: DatabaseQueryRequest = serde_json::from_value(base_json.clone()).unwrap();
    assert_eq!(parsed_absent.property_ids, None);
    let mut empty_json = base_json.clone();
    empty_json["propertyIds"] = serde_json::json!([]);
    let parsed_empty: DatabaseQueryRequest = serde_json::from_value(empty_json).unwrap();
    assert_eq!(parsed_empty.property_ids, Some(Vec::new()));
    let mut subset_json = base_json;
    subset_json["propertyIds"] = serde_json::json!(["text"]);
    let parsed_subset: DatabaseQueryRequest = serde_json::from_value(subset_json).unwrap();
    assert_eq!(parsed_subset.property_ids, Some(vec!["text".to_owned()]));

    // Absent (None): full values and full row revision.
    let mut req = request(
        None,
        DatabasePageRequest {
            limit: 20,
            cursor: None,
        },
    );
    let full = query_database(&conn, &req).unwrap();
    assert_eq!(full.total_count, 3);
    assert_eq!(full.rows[0].row_revision, "rev-1");
    let full_vals: JsonValue = serde_json::from_str(&full.rows[0].values_json).unwrap();
    assert_eq!(full_vals.as_object().unwrap().len(), 3);

    // Empty (Some([])): metadata only, valuesJson is "{}", row revision preserved.
    req.property_ids = Some(Vec::new());
    let metadata_only = query_database(&conn, &req).unwrap();
    assert_eq!(metadata_only.total_count, 3);
    assert_eq!(metadata_only.rows.len(), 3);
    for (row, expected_rev) in metadata_only.rows.iter().zip(["rev-1", "rev-2", "rev-3"]) {
        assert_eq!(row.values_json, "{}");
        assert_eq!(row.row_revision, expected_rev);
        assert!(!row.title.is_empty());
    }

    // Subset (with duplicate): only requested property returned, row revision preserved.
    req.property_ids = Some(vec!["text".to_owned(), "text".to_owned()]);
    let subset = query_database(&conn, &req).unwrap();
    assert_eq!(subset.total_count, 3);
    assert_eq!(subset.rows[0].row_revision, "rev-1");
    let subset_vals: JsonValue = serde_json::from_str(&subset.rows[0].values_json).unwrap();
    let obj = subset_vals.as_object().unwrap();
    assert_eq!(obj.len(), 1);
    assert_eq!(obj["text"]["value"], "Alpha text");
    assert!(!obj.contains_key("number"));
    assert!(!obj.contains_key("checkbox"));
}

#[test]
fn property_ids_restricts_reciprocal_relation_values() {
    let conn = two_way_relation_connection();
    const REVIEWS_PROP_ID: &str = "01J00000000000000000000060";
    const TASK_REVIEW_PROP_ID: &str = "01J00000000000000000000070";
    const NOTES_PROP_ID: &str = "01J00000000000000000000080";
    for (db_id, prop_id, name, config) in [
        (
            PROJECTS_DB_ID,
            REVIEWS_PROP_ID,
            "Reviews",
            serde_json::json!({"targetDatabaseId": TASKS_DB_ID, "maxItems": null, "inversePropertyId": TASK_REVIEW_PROP_ID}),
        ),
        (
            TASKS_DB_ID,
            TASK_REVIEW_PROP_ID,
            "Reviewed",
            serde_json::json!({"targetDatabaseId": PROJECTS_DB_ID, "maxItems": 1, "inversePropertyId": REVIEWS_PROP_ID}),
        ),
    ] {
        conn.execute(
            "INSERT INTO db_properties (database_id, property_id, position, name, property_type, page_visibility, config_json) VALUES (?1, ?2, 1, ?3, 'relation', 'alwaysShow', ?4)",
            params![db_id, prop_id, name, config.to_string()],
        )
        .unwrap();
    }
    conn.execute(
        "INSERT INTO db_properties (database_id, property_id, position, name, property_type, page_visibility, config_json) VALUES (?1, ?2, 2, 'Notes', 'text', 'alwaysShow', '{}')",
        params![PROJECTS_DB_ID, NOTES_PROP_ID],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO db_values (database_id, note_id, property_id, value_type, canonical_json, text_value, text_sort_key, source_revision) VALUES (?1, ?2, ?3, 'text', '{\"value\":\"Launch\"}', 'Launch', X'6c61756e6368', 'rev')",
        params![PROJECTS_DB_ID, PROJECT_A_ID, NOTES_PROP_ID],
    )
    .unwrap();
    for (property_id, source, target, position) in [
        (TASK_PROJECT_PROP_ID, TASK_1_ID, PROJECT_A_ID, 0_i64),
        (TASK_REVIEW_PROP_ID, TASK_2_ID, PROJECT_A_ID, 0_i64),
    ] {
        conn.execute(
            "INSERT INTO db_relation_edges (source_database_id, source_note_id, property_id, target_note_id, position, target_state) VALUES (?1, ?2, ?3, ?4, ?5, 'resolved')",
            params![TASKS_DB_ID, source, property_id, target, position],
        )
        .unwrap();
    }

    // Empty property_ids skips reciprocal queries entirely.
    let mut req = db_request(PROJECTS_DB_ID, None);
    req.property_ids = Some(Vec::new());
    let before = counts().1;
    let empty = query_database(&conn, &req).unwrap();
    assert_eq!(
        counts().1,
        before,
        "empty property_ids skips reciprocal edges"
    );
    assert_eq!(
        row_relation_targets(&empty, PROJECT_A_ID, PROJECT_TASKS_PROP_ID),
        None
    );
    assert_eq!(
        row_relation_targets(&empty, PROJECT_A_ID, REVIEWS_PROP_ID),
        None
    );

    // Non-relation subset skips reciprocal queries and returns only the text property.
    req.property_ids = Some(vec![NOTES_PROP_ID.to_owned()]);
    let before = counts().1;
    let text_only = query_database(&conn, &req).unwrap();
    assert_eq!(
        counts().1,
        before,
        "non-relation subset skips reciprocal edges"
    );
    assert_eq!(
        row_relation_targets(&text_only, PROJECT_A_ID, PROJECT_TASKS_PROP_ID),
        None
    );
    assert_eq!(
        row_relation_targets(&text_only, PROJECT_A_ID, REVIEWS_PROP_ID),
        None
    );
    let row_a = text_only
        .rows
        .iter()
        .find(|r| r.note_id == PROJECT_A_ID)
        .unwrap();
    let vals: JsonValue = serde_json::from_str(&row_a.values_json).unwrap();
    assert_eq!(vals[NOTES_PROP_ID]["value"], "Launch");

    // Requesting only one reciprocal relation omits the other reciprocal relation and text.
    req.property_ids = Some(vec![PROJECT_TASKS_PROP_ID.to_owned()]);
    let before = counts().1;
    let one_rel = query_database(&conn, &req).unwrap();
    assert_eq!(counts().1, before + 1);
    assert_eq!(
        row_relation_targets(&one_rel, PROJECT_A_ID, PROJECT_TASKS_PROP_ID),
        Some(vec![TASK_1_ID.to_owned()])
    );
    assert_eq!(
        row_relation_targets(&one_rel, PROJECT_A_ID, REVIEWS_PROP_ID),
        None
    );
    let row_a = one_rel
        .rows
        .iter()
        .find(|r| r.note_id == PROJECT_A_ID)
        .unwrap();
    let vals: JsonValue = serde_json::from_str(&row_a.values_json).unwrap();
    assert!(vals.get(NOTES_PROP_ID).is_none());
}

#[test]
fn property_ids_preserves_filter_and_sort_on_hidden_field() {
    let conn = connection();
    property(
        &conn,
        "text",
        &[
            Some(serde_json::json!({"value": "Alpha"})),
            Some(serde_json::json!({"value": "Beta"})),
            Some(serde_json::json!({"value": "Gamma"})),
        ],
    );
    property(
        &conn,
        "number",
        &[
            Some(serde_json::json!({"decimal": "5"})),
            Some(serde_json::json!({"decimal": "15"})),
            Some(serde_json::json!({"decimal": "25"})),
        ],
    );

    let mut req = request(
        Some(DatabaseFilterNode::Condition {
            field: DatabaseFieldRef::Property {
                property_id: "number".to_owned(),
            },
            operator: "gt".to_owned(),
            value: Some("\"10\"".to_owned()),
        }),
        DatabasePageRequest {
            limit: 20,
            cursor: None,
        },
    );
    req.sorts = Some(vec![DatabaseSortSpec {
        field: DatabaseFieldRef::Property {
            property_id: "number".to_owned(),
        },
        direction: "desc".to_owned(),
        nulls: "last".to_owned(),
    }]);
    req.property_ids = Some(vec!["text".to_owned()]);

    let result = query_database(&conn, &req).unwrap();
    assert_eq!(result.total_count, 2);
    let ids = result
        .rows
        .iter()
        .map(|row| row.note_id.as_str())
        .collect::<Vec<_>>();
    assert_eq!(
        ids,
        vec!["01J00000000000000000000003", "01J00000000000000000000002",]
    );
    for row in &result.rows {
        let vals: JsonValue = serde_json::from_str(&row.values_json).unwrap();
        let obj = vals.as_object().unwrap();
        assert!(obj.contains_key("text"));
        assert!(
            !obj.contains_key("number"),
            "hidden sort/filter field must not be projected"
        );
    }

    // Metadata-only projection also preserves hidden filter and sort.
    req.property_ids = Some(Vec::new());
    let meta = query_database(&conn, &req).unwrap();
    assert_eq!(meta.total_count, 2);
    assert_eq!(
        meta.rows
            .iter()
            .map(|r| r.note_id.as_str())
            .collect::<Vec<_>>(),
        ids
    );
    assert!(meta.rows.iter().all(|r| r.values_json == "{}"));
}

#[test]
fn property_ids_is_part_of_query_hash_and_cursor_shape() {
    let conn = connection();
    property(
        &conn,
        "text",
        &[
            Some(serde_json::json!({"value": "Alpha"})),
            Some(serde_json::json!({"value": "Beta"})),
            Some(serde_json::json!({"value": "Gamma"})),
        ],
    );
    property(
        &conn,
        "number",
        &[
            Some(serde_json::json!({"decimal": "1"})),
            Some(serde_json::json!({"decimal": "2"})),
            Some(serde_json::json!({"decimal": "3"})),
        ],
    );

    let mut req = request(
        None,
        DatabasePageRequest {
            limit: 1,
            cursor: None,
        },
    );
    let DatabaseQuerySource::Inline { spec } = req.source.clone() else {
        unreachable!()
    };

    let hash_none = query_hash(&req, &spec).unwrap();
    req.property_ids = Some(Vec::new());
    let hash_empty = query_hash(&req, &spec).unwrap();
    req.property_ids = Some(vec!["text".to_owned()]);
    let hash_text = query_hash(&req, &spec).unwrap();
    req.property_ids = Some(vec!["text".to_owned(), "number".to_owned()]);
    let hash_both = query_hash(&req, &spec).unwrap();
    req.property_ids = Some(vec![
        "number".to_owned(),
        "text".to_owned(),
        "text".to_owned(),
    ]);
    let hash_both_reordered = query_hash(&req, &spec).unwrap();

    assert_ne!(hash_none, hash_empty);
    assert_ne!(hash_none, hash_text);
    assert_ne!(hash_empty, hash_text);
    assert_ne!(hash_text, hash_both);
    assert_eq!(hash_both, hash_both_reordered);

    // Cursor from a subset page continues with the same shape and rejects a different shape.
    req.property_ids = Some(vec!["text".to_owned()]);
    let first = query_database(&conn, &req).unwrap();
    let cursor = first.next_cursor.clone().unwrap();

    req.page.cursor = Some(cursor.clone());
    let second = query_database(&conn, &req).unwrap();
    assert_eq!(second.rows.len(), 1);
    let vals: JsonValue = serde_json::from_str(&second.rows[0].values_json).unwrap();
    assert!(vals.get("text").is_some());
    assert!(vals.get("number").is_none());

    for different in [
        None,
        Some(Vec::new()),
        Some(vec!["text".to_owned(), "number".to_owned()]),
    ] {
        req.property_ids = different;
        req.page.cursor = Some(cursor.clone());
        assert_eq!(query_database(&conn, &req).unwrap_err().code, "staleCursor");
    }
}

#[test]
fn property_ids_handles_more_than_sqlite_variable_limit() {
    let conn = connection();
    property(
        &conn,
        "text",
        &[
            Some(serde_json::json!({"value": "Alpha"})),
            Some(serde_json::json!({"value": "Beta"})),
            Some(serde_json::json!({"value": "Gamma"})),
        ],
    );
    property(
        &conn,
        "number",
        &[
            Some(serde_json::json!({"decimal": "1"})),
            Some(serde_json::json!({"decimal": "2"})),
            Some(serde_json::json!({"decimal": "3"})),
        ],
    );
    let mut ids = (0..33_000)
        .map(|index| format!("prop_{index:04}"))
        .collect::<Vec<_>>();
    ids.push("text".to_owned());

    let mut req = request(
        None,
        DatabasePageRequest {
            limit: 20,
            cursor: None,
        },
    );
    req.property_ids = Some(ids);
    let result = query_database(&conn, &req).unwrap();
    assert_eq!(result.total_count, 3);
    let vals: JsonValue = serde_json::from_str(&result.rows[0].values_json).unwrap();
    assert_eq!(vals["text"]["value"], "Alpha");
    assert!(vals.get("number").is_none());
}

#[test]
fn system_path_equals_returns_exactly_the_one_row_even_beside_case_and_prefix_variants() {
    let conn = connection();
    for (id, path) in [
        ("01J00000000000000000000004", "alpha.md"),
        ("01J00000000000000000000005", "Alpha copy.md"),
    ] {
        conn.execute(
            "INSERT INTO notes (id, path, title, mtime, size, content, word_count, created_at, updated_at) VALUES (?1, ?2, ?2, 0, 0, '', 0, 0, 0)",
            params![id, path],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO db_members (database_id, note_id, relative_path, category_path, depth, title_sort_key) VALUES ('01J00000000000000000000000', ?1, ?2, '[]', 0, ?3)",
            params![id, path, path.to_lowercase().into_bytes()],
        )
        .unwrap();
    }
    property(
        &conn,
        "text",
        &[
            Some(serde_json::json!({"value": "Alpha text"})),
            Some(serde_json::json!({"value": "Beta text"})),
            Some(serde_json::json!({"value": "Gamma text"})),
            Some(serde_json::json!({"value": "alpha lower"})),
            Some(serde_json::json!({"value": "Alpha copy text"})),
        ],
    );
    property(
        &conn,
        "number",
        &[
            Some(serde_json::json!({"decimal": "10"})),
            Some(serde_json::json!({"decimal": "20"})),
            Some(serde_json::json!({"decimal": "30"})),
            Some(serde_json::json!({"decimal": "40"})),
            Some(serde_json::json!({"decimal": "50"})),
        ],
    );
    for (index, id) in [
        "01J00000000000000000000001",
        "01J00000000000000000000002",
        "01J00000000000000000000003",
        "01J00000000000000000000004",
        "01J00000000000000000000005",
    ]
    .iter()
    .enumerate()
    {
        conn.execute(
            "INSERT INTO db_record_revisions (database_id, note_id, revision) VALUES ('01J00000000000000000000000', ?1, ?2)",
            params![id, format!("rev-{}", index + 1)],
        )
        .unwrap();
    }
    let page = |limit| DatabasePageRequest {
        limit,
        cursor: None,
    };
    let by_path = |path: &str| {
        let mut req = request(None, page(1));
        req.filter = Some(DatabaseFilterNode::Condition {
            field: DatabaseFieldRef::System {
                field: "path".to_owned(),
            },
            operator: "equals".to_owned(),
            value: Some(serde_json::json!(path).to_string()),
        });
        query_database(&conn, &req).unwrap()
    };

    let full = query_database(&conn, &request(None, page(10))).unwrap();
    let expected = full
        .rows
        .iter()
        .find(|row| row.note_id == "01J00000000000000000000001")
        .unwrap();

    let hit = by_path("Alpha.md");
    assert_eq!(hit.rows.len(), 1);
    assert_eq!(hit.rows[0].note_id, "01J00000000000000000000001");
    assert_eq!(hit.rows[0].row_revision, expected.row_revision);
    assert_eq!(hit.rows[0].row_revision, "rev-1");
    let values: JsonValue = serde_json::from_str(&hit.rows[0].values_json).unwrap();
    assert_eq!(values.as_object().unwrap().len(), 2);
    assert_eq!(values["text"]["value"], "Alpha text");
    assert_eq!(hit.rows[0].values_json, expected.values_json);

    let lower = by_path("alpha.md");
    assert_eq!(lower.rows.len(), 1);
    assert_eq!(lower.rows[0].note_id, "01J00000000000000000000004");
    assert!(by_path("ALPHA.md").rows.is_empty());
    assert!(by_path("Alpha").rows.is_empty());
    assert!(by_path("Alpha.m").rows.is_empty());
}
