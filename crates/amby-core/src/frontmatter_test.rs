use super::*;
use crate::atomic_fs::TEMP_FILE_COUNTER;
use std::sync::atomic::Ordering;

#[test]
fn parses_existing_id_and_body() {
    let parsed = parse_markdown("---\namby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\n---\nHello");
    assert_eq!(parsed.id.as_deref(), Some("01ARZ3NDEKTSV4RRFFQ69G5FAV"));
    assert_eq!(parsed.body, "Hello");
}

#[test]
fn parses_crlf_frontmatter_without_treating_it_as_note_body() {
    let parsed = parse_markdown(
        "---\r\namby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\r\ntags:\r\n  - Finnish\r\n---\r\nHello\r\n",
    );

    assert_eq!(parsed.id.as_deref(), Some("01ARZ3NDEKTSV4RRFFQ69G5FAV"));
    assert_eq!(parsed.frontmatter_tags, vec!["Finnish"]);
    assert_eq!(parsed.body, "Hello\r\n");
}

#[test]
fn parses_bom_prefixed_crlf_frontmatter() {
    let parsed =
        parse_markdown("\u{feff}---\r\namby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\r\n---\r\nHello\r\n");

    assert_eq!(parsed.id.as_deref(), Some("01ARZ3NDEKTSV4RRFFQ69G5FAV"));
    assert_eq!(parsed.body, "Hello\r\n");
}

#[test]
fn parses_independent_display_title_without_claiming_generic_title() {
    let parsed = parse_markdown(
        "---\r\namby-title:  Алекс из YAML  \r\ntitle: Generic\r\n---\r\n# Алекс из body\r\n",
    );
    assert_eq!(parsed.display_title.as_deref(), Some("Алекс из YAML"));

    let empty = parse_markdown("---\namby-title: \"\"\n---\n# Body\n");
    assert_eq!(empty.display_title, None);
}

#[test]
fn reads_properties_without_normalizing_yaml() {
    let properties = note_properties(
        "---\n# keep comment\ntitle: Project\ndone: true\ntags: [work, amby]\n---\nBody",
    );
    assert!(properties.has_frontmatter);
    assert_eq!(properties.parse_error, None);
    assert_eq!(properties.properties.len(), 3);
    assert_eq!(properties.properties[0].key, "title");
    assert_eq!(properties.properties[0].value, "Project");
    assert_eq!(properties.properties[1].value_kind, "checkbox");
    assert_eq!(properties.properties[2].value_kind, "list");
}

#[test]
fn inserts_id_without_frontmatter() {
    let content = body_with_id("Hello", "01ARZ3NDEKTSV4RRFFQ69G5FAV").unwrap();
    assert!(content.starts_with("---\namby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\n---\n"));
    assert!(content.ends_with("Hello"));
}

#[test]
fn inserts_id_before_a_bom_prefixed_body_without_duplicating_the_bom() {
    let content = body_with_id("\u{feff}Hello", "01ARZ3NDEKTSV4RRFFQ69G5FAV").unwrap();

    assert!(content.starts_with("\u{feff}---\namby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\n---\n"));
    assert_eq!(content.matches('\u{feff}').count(), 1);
    assert_eq!(parse_markdown(&content).body, "Hello");
}

#[test]
fn refuses_to_replace_an_existing_id() {
    let result = body_with_id(
        "---\namby-id: user-managed\n---\nHello",
        "01ARZ3NDEKTSV4RRFFQ69G5FAV",
    );
    assert!(result.is_err());
}

#[test]
fn id_insertion_preserves_yaml_presentation_and_envelope_bytes() {
    for bom in ["", "\u{feff}"] {
        for eol in ["\n", "\r\n"] {
            for suffix in ["", "\nBody\n\n"] {
                let yaml = concat!(
                    "# before first property\n",
                    "title: 'Single quoted'  # inline comment\n",
                    "double: \"Double quoted\"\n",
                    "inline: [a, b]\n",
                    "\n",
                    "nested: &nested\n",
                    "  value: 1\n",
                    "alias: *nested\n",
                    "literal: |\n",
                    "  keep these lines\n",
                    "  and their indentation\n",
                    "# after last property\n",
                )
                .replace('\n', eol);
                let tail = format!("{yaml}---{}", suffix.replace('\n', eol));
                let original = format!("{bom}---{eol}{tail}");
                let inserted = body_with_id(&original, "01ARZ3NDEKTSV4RRFFQ69G5FAV").unwrap();

                assert_eq!(
                    inserted,
                    format!("{bom}---{eol}amby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV{eol}{tail}")
                );
                assert_eq!(
                    parse_markdown(&inserted).id.as_deref(),
                    Some("01ARZ3NDEKTSV4RRFFQ69G5FAV")
                );
                assert_eq!(
                    parse_markdown(&inserted).body,
                    parse_markdown(&original).body
                );
            }
        }
    }
}

#[test]
fn id_insertion_accepts_empty_and_comment_only_frontmatter() {
    for yaml in ["", "\n", "# comment\n", "  # comment\n\n"] {
        let original = format!("---\n{yaml}---\nBody");
        assert!(parse_markdown(&original).yaml_is_map);
        assert_eq!(
            body_with_id(&original, "01ARZ3NDEKTSV4RRFFQ69G5FAV").unwrap(),
            format!("---\namby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\n{yaml}---\nBody")
        );
    }
}

#[test]
fn id_insertion_without_frontmatter_uses_source_line_ending() {
    for bom in ["", "\u{feff}"] {
        for body in ["", "# Hello", "# Hello\nBody\n", "# Hello\r\nBody\r\n"] {
            let eol = if body.contains("\r\n") { "\r\n" } else { "\n" };
            assert_eq!(
                body_with_id(&format!("{bom}{body}"), "01ARZ3NDEKTSV4RRFFQ69G5FAV").unwrap(),
                format!("{bom}---{eol}amby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV{eol}---{eol}{body}")
            );
        }
    }
}

#[test]
fn id_insertion_refuses_every_existing_id_value() {
    for value in [
        "external", "''", "null", "", "42", "false", "[a, b]", "{a: b}",
    ] {
        let original = format!("---\n'amby-id': {value}\n---\nBody");
        assert!(
            body_with_id(&original, "01ARZ3NDEKTSV4RRFFQ69G5FAV").is_err(),
            "{original}"
        );
    }
}

#[test]
fn id_insertion_refuses_yaml_that_cannot_be_extended_losslessly() {
    for yaml in [
        "tags: [one,\n",
        "title: one\n  other: two\n",
        "null\n",
        "~\n",
        "scalar\n",
        "[one, two]\n",
        "{title: 'flow mapping'}\n",
        "{}\n",
        "  title: indented\n",
    ] {
        let original = format!("---\n{yaml}---\nBody");
        assert!(
            body_with_id(&original, "01ARZ3NDEKTSV4RRFFQ69G5FAV").is_err(),
            "{original}"
        );
    }
}

#[test]
fn id_insertion_refuses_unterminated_frontmatter() {
    for original in ["---\ntitle: open\nBody", "\u{feff}---\r\ntags: [one,\r\n"] {
        assert!(body_with_id(original, "01ARZ3NDEKTSV4RRFFQ69G5FAV").is_err());
    }
}

#[test]
fn body_replacement_keeps_frontmatter_bytes_exact() {
    let original = concat!(
        "---\n",
        "# User-owned comment\n",
        "title: Example\n",
        "custom: [one, two]\n",
        "amby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\n",
        "---\n",
        "Original body\n",
    );

    let replaced =
        replace_body_preserving_id(original, "Edited body\n", "01ARZ3NDEKTSV4RRFFQ69G5FAV")
            .unwrap();

    assert_eq!(
        replaced,
        concat!(
            "---\n",
            "# User-owned comment\n",
            "title: Example\n",
            "custom: [one, two]\n",
            "amby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\n",
            "---\n",
            "Edited body\n",
        )
    );
}

#[test]
fn body_replacement_keeps_bom_and_crlf_frontmatter_bytes_exact() {
    let original = concat!(
        "\u{feff}---\r\n",
        "# User-owned comment\r\n",
        "title: Example\r\n",
        "amby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\r\n",
        "---\r\n",
        "Original body\r\n",
    );

    let replaced =
        replace_body_preserving_id(original, "Edited body\r\n", "01ARZ3NDEKTSV4RRFFQ69G5FAV")
            .unwrap();

    assert_eq!(
        replaced,
        concat!(
            "\u{feff}---\r\n",
            "# User-owned comment\r\n",
            "title: Example\r\n",
            "amby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\r\n",
            "---\r\n",
            "Edited body\r\n",
        )
    );
}

#[test]
fn deleted_note_restore_template_preserves_opaque_yaml_bom_and_crlf() {
    let template = concat!(
        "\u{feff}---\r\n",
        "# User-owned comment\r\n",
        "custom: [one, two]\r\n",
        "amby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\r\n",
        "---\r\n",
        "Original body\r\n",
    );
    let next =
        replace_body_preserving_id(template, "Restored\nbody\n", "01ARZ3NDEKTSV4RRFFQ69G5FAV")
            .unwrap();
    let bytes = text_bytes_from_template(template, &next).unwrap();

    assert_eq!(
        bytes,
        concat!(
            "\u{feff}---\r\n",
            "# User-owned comment\r\n",
            "custom: [one, two]\r\n",
            "amby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\r\n",
            "---\r\n",
            "Restored\r\n",
            "body\r\n",
        )
        .as_bytes()
    );
}

#[test]
fn body_replacement_refuses_an_unexpected_frontmatter_id() {
    let original = "---\namby-id: user-managed\n---\nOriginal body";
    assert!(
        replace_body_preserving_id(original, "Edited body", "01ARZ3NDEKTSV4RRFFQ69G5FAV").is_err()
    );
}

#[test]
fn atomic_write_replaces_existing_content_without_leaving_a_temp_file() {
    let dir = std::env::temp_dir().join(format!(
        "amby-atomic-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("note.md");
    fs::write(&path, "old").unwrap();

    atomic_write(&path, "new").unwrap();

    assert_eq!(fs::read_to_string(&path).unwrap(), "new");
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn atomic_write_preserves_utf8_bom_and_crlf() {
    let dir = std::env::temp_dir().join(format!(
        "amby-text-format-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("note.md");
    fs::write(&path, b"\xEF\xBB\xBFbefore\r\ntext\r\n").unwrap();

    atomic_write(&path, "after\ntext\n").unwrap();

    assert_eq!(fs::read(&path).unwrap(), b"\xEF\xBB\xBFafter\r\ntext\r\n");
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn id_insertion_preserves_one_bom_crlf_and_terminal_line_breaks() {
    let dir = std::env::temp_dir().join(format!(
        "amby-frontmatter-format-{}-{}",
        std::process::id(),
        TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("note.md");
    fs::write(&path, b"\xEF\xBB\xBFbody\r\n\r\n\r\n").unwrap();

    let source = fs::read_to_string(&path).unwrap();
    let next = body_with_id(&source, "01ARZ3NDEKTSV4RRFFQ69G5FAV").unwrap();
    atomic_write(&path, &next).unwrap();

    let persisted = fs::read(&path).unwrap();
    assert!(persisted.starts_with(b"\xEF\xBB\xBF---\r\n"));
    assert_eq!(
        persisted
            .windows(3)
            .filter(|bytes| *bytes == b"\xEF\xBB\xBF")
            .count(),
        1
    );
    assert!(!persisted.windows(2).any(|bytes| bytes == b"\n\n"));
    assert!(persisted.ends_with(b"body\r\n\r\n\r\n"));
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn reads_yaml_tag_lists_without_changing_frontmatter() {
    let source = "---\namby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\ntags:\n  - Project\n  - inbox/to-read\n---\nBody";
    let parsed = parse_markdown(source);
    assert_eq!(
        parsed.frontmatter_tags,
        vec!["Project".to_string(), "inbox/to-read".to_string()]
    );
    assert_eq!(parsed.body, "Body");
}

#[test]
fn yaml_binding_splice_preserves_bom_crlf_comments_and_unknown_keys() {
    let source = "\u{feff}---\r\namby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\r\n# keep\r\nstatus: old\r\nunknown: keep\r\n---\r\nBody";
    let next =
        replace_yaml_binding_lossless(source, "status", &Value::String("done".into())).unwrap();
    assert!(next.starts_with("\u{feff}---\r\n"));
    assert!(next.contains("# keep\r\n"));
    assert!(next.contains("status: done\r\n"));
    assert!(next.contains("unknown: keep\r\n"));
}

#[test]
fn yaml_binding_splice_writes_line_breaks_escaped_and_refuses_malformed_envelopes() {
    let source = "---\namby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\n---\nBody";
    assert_eq!(
        replace_yaml_binding_lossless(source, "status", &Value::String("a\nb".into())).unwrap(),
        "---\namby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\nstatus: \"a\\nb\"\n---\nBody"
    );
    assert!(replace_yaml_binding_lossless(
        "---\nstatus: [\nBody",
        "status",
        &Value::String("done".into())
    )
    .is_err());
    let sequence = replace_yaml_binding_lossless(
        source,
        "labels",
        &Value::Sequence(vec![
            Value::String("one".into()),
            Value::String("two".into()),
        ]),
    )
    .unwrap();
    assert!(sequence.contains("labels: [one, two]"));

    let mut mapping = serde_yaml::Mapping::new();
    mapping.insert(
        Value::String("start".into()),
        Value::String("2026-09-20".into()),
    );
    mapping.insert(
        Value::String("end".into()),
        Value::String("2026-09-21".into()),
    );
    let with_mapping =
        replace_yaml_binding_lossless(source, "due", &Value::Mapping(mapping)).unwrap();
    assert!(with_mapping.contains("due: {start: 2026-09-20, end: 2026-09-21}"));
    let parsed = parse_markdown(&with_mapping);
    assert_eq!(parsed.frontmatter_status, FrontmatterStatus::Valid);
}

#[test]
fn yaml_binding_splice_changes_only_the_exact_top_level_key() {
    let source = concat!(
        "---\n",
        "Status: old\n",
        "nested:\n",
        "  Status: nested\n",
        "literal: |\n",
        "  Status: literal\n",
        "  status: literal-case\n",
        "status: before  # preserve this comment\n",
        "---\n",
        "Body",
    );

    let next =
        replace_yaml_binding_lossless(source, "status", &Value::String("done".into())).unwrap();

    assert_eq!(
        next,
        concat!(
            "---\n",
            "Status: old\n",
            "nested:\n",
            "  Status: nested\n",
            "literal: |\n",
            "  Status: literal\n",
            "  status: literal-case\n",
            "status: done  # preserve this comment\n",
            "---\n",
            "Body",
        )
    );
    let mapping = frontmatter_yaml_mapping(&next).unwrap().unwrap();
    assert_eq!(
        mapping[&Value::String("Status".into())],
        Value::String("old".into())
    );
    assert_eq!(
        mapping[&Value::String("status".into())],
        Value::String("done".into())
    );
}

#[test]
fn yaml_binding_removal_keeps_nested_mapping_and_block_scalar_bytes() {
    let source = concat!(
        "---\n",
        "status: old\n",
        "nested:\n",
        "  status: nested\n",
        "description: |\n",
        "  status: literal\n",
        "other: keep\n",
        "---\n",
        "Body",
    );
    let next = remove_yaml_binding_lossless(source, "status").unwrap();
    assert_eq!(
        next,
        concat!(
            "---\n",
            "nested:\n",
            "  status: nested\n",
            "description: |\n",
            "  status: literal\n",
            "other: keep\n",
            "---\n",
            "Body",
        )
    );
}

#[test]
fn yaml_binding_splice_respects_quoted_key_semantics_and_case() {
    let source = "---\n'Status': upper\n\"status\": lower\n---\nBody";
    let next =
        replace_yaml_binding_lossless(source, "status", &Value::String("done".into())).unwrap();

    assert_eq!(next, "---\n'Status': upper\n\"status\": done\n---\nBody");
}

#[test]
fn yaml_binding_splice_rejects_ambiguous_duplicate_top_level_keys_before_mutation() {
    let source = "---\nstatus: first\n\"status\": second\n---\nBody";
    let result = replace_yaml_binding_lossless(source, "status", &Value::String("done".into()));
    assert!(result.is_err());

    let result = remove_yaml_binding_lossless(source, "status");
    assert!(result.is_err());
}

#[test]
fn yaml_binding_splice_preserves_bom_crlf_and_block_scalar_bytes_exactly() {
    let source = concat!(
        "\u{feff}---\r\n",
        "# keep\r\n",
        "status: old\r\n",
        "description: |\r\n",
        "  status: untouched\r\n",
        "  keep: this\r\n",
        "---\r\n",
        "Body\r\n",
    );
    let next =
        replace_yaml_binding_lossless(source, "status", &Value::String("new".into())).unwrap();
    assert_eq!(
        next,
        concat!(
            "\u{feff}---\r\n",
            "# keep\r\n",
            "status: new\r\n",
            "description: |\r\n",
            "  status: untouched\r\n",
            "  keep: this\r\n",
            "---\r\n",
            "Body\r\n",
        )
    );
}

#[test]
fn yaml_binding_splice_refuses_removing_multiline_or_anchored_values() {
    let block = "---\nstatus: |\n  first\n  second\nother: keep\n---\nBody";
    assert!(remove_yaml_binding_lossless(block, "status").is_err());
    assert!(replace_yaml_binding_lossless(block, "status", &Value::String("done".into())).is_err());

    let anchored = "---\nstatus: &saved old\nother: keep\n---\nBody";
    assert!(
        replace_yaml_binding_lossless(anchored, "status", &Value::String("done".into())).is_err()
    );
}

#[test]
fn yaml_binding_splice_scans_escaped_quoted_keys_without_touching_them() {
    let source = "---\n'it''s': keep\n\"a\\\"b\": also-keep\nstatus: old\n---\nBody";
    let next =
        replace_yaml_binding_lossless(source, "status", &Value::String("done".into())).unwrap();
    assert_eq!(
        next,
        "---\n'it''s': keep\n\"a\\\"b\": also-keep\nstatus: done\n---\nBody"
    );
}

#[test]
fn yaml_binding_splice_rejects_flow_root_and_complex_top_level_keys() {
    for source in [
        "---\n{status: old}\n---\nBody",
        "---\n? [status]\n: old\n---\nBody",
    ] {
        let result = replace_yaml_binding_lossless(source, "status", &Value::String("done".into()));
        assert!(result.is_err(), "{source}");
    }
}

#[test]
fn upsert_and_remove_frontmatter_property_handles_types_and_missing_envelope() {
    let note_id = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
    // 1. Without initial frontmatter envelope
    let bare = "Just body text here.";
    let with_status =
        upsert_frontmatter_property(bare, note_id, "status", "active", "text").unwrap();
    assert!(with_status.contains("amby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV"));
    assert!(with_status.contains("status: active"));
    assert!(with_status.ends_with("Just body text here."));

    // 2. Add checkbox property
    let with_checkbox =
        upsert_frontmatter_property(&with_status, note_id, "done", "true", "checkbox").unwrap();
    assert!(with_checkbox.contains("done: true"));

    // 3. Add number property
    let with_number =
        upsert_frontmatter_property(&with_checkbox, note_id, "priority", "42", "number").unwrap();
    assert!(with_number.contains("priority: 42"));

    // 4. Add unicode property key (e.g. Russian "статус")
    let with_unicode =
        upsert_frontmatter_property(&with_number, note_id, "статус", "в_работе", "text").unwrap();
    assert!(with_unicode.contains("статус: в_работе"));

    // 5. Update existing property
    let updated =
        upsert_frontmatter_property(&with_unicode, note_id, "done", "false", "checkbox").unwrap();
    assert!(updated.contains("done: false"));

    // 6. Remove property
    let removed = remove_frontmatter_property(&updated, "done").unwrap();
    assert!(!removed.contains("done:"));
    assert!(removed.contains("priority: 42"));
    assert!(removed.contains("статус: в_работе"));
    assert!(removed.ends_with("Just body text here."));
}

#[test]
fn yaml_binding_splice_updates_and_removes_inline_relations_without_changing_neighbors() {
    let source = "\u{feff}---\r\nProject: [one, two] # keep\r\nnested:\r\n  Project: untouched\r\n---\r\nBody\r\n";
    let next = replace_yaml_binding_lossless(
        source,
        "Project",
        &Value::Sequence(vec![Value::String("three".into())]),
    )
    .unwrap();
    assert_eq!(next, source.replace("[one, two]", "[three]"));
    let removed = remove_yaml_binding_lossless(&next, "Project").unwrap();
    assert_eq!(
        removed,
        "\u{feff}---\r\nnested:\r\n  Project: untouched\r\n---\r\nBody\r\n"
    );
    let mapping = "---\nmetadata: {label: 'it''s # fine', ids: [one, two]} # trailing\nother: untouched\n---\nBody";
    assert_eq!(
        replace_yaml_binding_lossless(mapping, "metadata", &Value::String("done".into())).unwrap(),
        "---\nmetadata: done # trailing\nother: untouched\n---\nBody"
    );
    for value in [
        "[&anchor one]",
        "[*anchor]",
        "[!!str one]",
        "[one,\n  two]",
        "|",
    ] {
        let source = format!("---\nanchor: &anchor old\nProject: {value}\n---\nBody");
        assert!(
            replace_yaml_binding_lossless(&source, "Project", &Value::Sequence(vec![])).is_err(),
            "{value}"
        );
        assert!(
            remove_yaml_binding_lossless(&source, "Project").is_err(),
            "{value}"
        );
    }
    let plain = "---\nstatus: ready!\n  # indented comment\n---\nBody";
    assert_eq!(
        replace_yaml_binding_lossless(plain, "status", &Value::String("done".into())).unwrap(),
        plain.replace("ready!", "done")
    );
}

#[test]
fn yaml_plain_apostrophes_do_not_hide_comments_or_flow_anchors() {
    for value in ["Bob's note", "ready 'now", "ready \"now", "plain [text"] {
        let source = format!("---\nBob's: keep\nstatus: {value} # preserve\n---\nBody");
        let expected = "---\nBob's: keep\nstatus: done # preserve\n---\nBody";
        assert_eq!(
            replace_yaml_binding_lossless(&source, "status", &Value::String("done".into()))
                .unwrap(),
            expected
        );
    }
    let flow = "---\nstatus: [Bob's, &saved keep, Sam's] # preserve\n---\nBody";
    assert!(replace_yaml_binding_lossless(flow, "status", &Value::String("done".into())).is_err());
}

#[test]
fn a_replaced_amby_id_changes_that_line_and_nothing_else() {
    // The copy of a conflict that stays as a note of its own gets its own identity
    // (docs/sync-plan.md, Р7, "keep both"): only the value of `amby-id` changes.
    let old = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
    let new = "01BX5ZZKBKACTAV9WEVGEMMVRY";
    for (source, expected) in [
        (
            format!("---\namby-id: {old}\ntitle: Keep # this\n---\nBody\n"),
            format!("---\namby-id: {new}\ntitle: Keep # this\n---\nBody\n"),
        ),
        (
            format!("\u{feff}---\r\n# mine\r\namby-id: \"{old}\"\r\nx: 1\r\n---\r\nBody\r\n"),
            format!("\u{feff}---\r\n# mine\r\namby-id: {new}\r\nx: 1\r\n---\r\nBody\r\n"),
        ),
    ] {
        let next = with_replaced_amby_id(&source, new).unwrap();
        assert_eq!(next, expected);
        assert_eq!(parse_markdown(&next).note_id(), Some(new));
    }
}

#[test]
fn an_amby_id_is_not_replaced_when_it_cannot_be_done_without_guessing() {
    let new = "01BX5ZZKBKACTAV9WEVGEMMVRY";
    // no id at all
    assert!(with_replaced_amby_id("---\ntitle: x\n---\nBody", new).is_err());
    // no frontmatter
    assert!(with_replaced_amby_id("Just text", new).is_err());
    // an id that is not a ULID cannot be given
    assert!(with_replaced_amby_id(
        "---\namby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\n---\nBody",
        "not-a-ulid"
    )
    .is_err());
    // the id appears twice (a duplicate key): refuse, do not pick one
    assert!(with_replaced_amby_id(
        "---\namby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\namby-id: 01ARZ3NDEKTSV4RRFFQ69G5FAV\n---\nBody",
        new
    )
    .is_err());
}

#[test]
fn a_refused_change_of_the_header_says_its_kind() {
    use YamlBindingErrorKind::*;
    let id = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
    let other = "01ARZ3NDEKTSV4RRFFQ69G5FAW";
    let note = format!("---\namby-id: {id}\nold: 1\nnew: 2\n---\nBody");
    let kind = |result: Result<String, YamlBindingError>| result.unwrap_err().kind;

    assert_eq!(kind(body_with_id("Body", "not-an-id")), Identity);
    assert_eq!(kind(body_with_id(&note, other)), Identity);
    assert_eq!(
        kind(replace_body_preserving_id(&note, "Next", other)),
        Identity
    );
    assert_eq!(kind(body_with_id("---\n- a\n---\n", id)), NonMappingRoot);
    assert_eq!(
        kind(rename_yaml_key_lossless(&note, "old", "new")),
        KeyTaken
    );
    assert_eq!(kind(remove_frontmatter_property(&note, " ")), UnsafeKey);
    // The words of a key decide nothing.
    let error = rename_yaml_key_lossless(&note, "old", "new").unwrap_err();
    assert_eq!(StorageError::from(error).code, StorageErrorCode::Failed);
}

#[test]
fn a_file_that_cannot_be_kept_in_its_format_is_not_written() {
    let folder = std::env::temp_dir().join(format!("amby-format-{}", ulid::Ulid::generate()));
    fs::create_dir_all(&folder).unwrap();
    let path = folder.join("Note.md");
    fs::write(&path, [0xFF, 0xFE, 0x00]).unwrap();
    let error = atomic_write(&path, "text").unwrap_err();
    assert_eq!(error.kind, crate::file_error::FileErrorKind::Failed);
    assert_eq!(fs::read(&path).unwrap(), [0xFF, 0xFE, 0x00]);
    fs::remove_dir_all(folder).unwrap();
}

#[test]
fn a_text_with_line_breaks_is_written_on_one_line_and_read_back() {
    for eol in ["\n", "\r\n"] {
        let source = format!("---{eol}place: Kyiv # home{eol}other: 1{eol}---{eol}Body{eol}");
        for value in [
            "Lviv\nOdesa",
            "Lviv\n",
            "a: \"b\"\n- c\\d\n\n# e",
            "Львов\r\nОдесса\t'x'",
        ] {
            let next = upsert_frontmatter_property(&source, "", "place", value, "text").unwrap();
            assert_eq!(next.lines().count(), source.lines().count(), "{next}");
            assert!(next.contains(&format!(" # home{eol}other: 1{eol}---{eol}Body{eol}")));
            let read = |text: &str| {
                note_properties(text)
                    .properties
                    .iter()
                    .find(|property| property.key == "place")
                    .unwrap()
                    .value
                    .clone()
            };
            assert_eq!(read(&next), value);
            // The written value stays editable.
            let back = upsert_frontmatter_property(&next, "", "place", "Kyiv", "text").unwrap();
            assert_eq!(back, source);
        }
    }
}

#[test]
fn a_list_item_with_a_line_break_is_read_back() {
    let value = Value::Sequence(vec!["one\ntwo".into(), "it's, three".into()]);
    let next =
        replace_yaml_binding_lossless("---\nitems: [a]\n---\nBody\n", "items", &value).unwrap();
    assert_eq!(next.lines().count(), 4, "{next}");
    let (yaml, _) = split_frontmatter(&next).unwrap();
    assert_eq!(parse_yaml(yaml).unwrap()["items"], value);
    assert!(
        replace_yaml_binding_lossless(&next, "items", &Value::Sequence(vec!["a".into()])).is_ok()
    );
}
